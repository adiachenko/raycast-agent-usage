import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execJsonCommand, resolveBinary } from "../cli";
import { clampRemainingPercent } from "../format";
import { LimitProvider, LimitWindow, ProviderLimits } from "../types";

const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const CLAUDE_OAUTH_BETA_HEADER = "oauth-2025-04-20";
const CLAUDE_KEYCHAIN_SERVICE = "Claude Code-credentials";
const FETCH_TIMEOUT_MS = 15_000;
// Killing the CLI before it saves a renewed login can sign the user out.
const RENEW_TIMEOUT_MS = 30_000;

interface ClaudeCredentials {
  accessToken: string;
  expiresAtMs: number | null;
}

interface ClaudeCredentialsDeps {
  readCredentials?: () => Promise<ClaudeCredentials | null>;
  renewLogin?: () => Promise<void>;
}

interface RawClaudeWindow {
  utilization?: unknown;
  resets_at?: unknown;
}

function parseIsoTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || !value) {
    return null;
  }
  const timestampMs = Date.parse(value);
  return Number.isFinite(timestampMs) && timestampMs > 0 ? value : null;
}

function parseWindow(raw: unknown): LimitWindow | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }

  const candidate = raw as RawClaudeWindow;
  if (
    typeof candidate.utilization !== "number" ||
    !Number.isFinite(candidate.utilization)
  ) {
    return null;
  }

  return {
    remainingPercent: clampRemainingPercent(100 - candidate.utilization),
    resetsAt: parseIsoTimestamp(candidate.resets_at),
  };
}

export function parseClaudeCredentials(raw: unknown): ClaudeCredentials | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }

  const oauth = (raw as Record<string, unknown>).claudeAiOauth;
  if (typeof oauth !== "object" || oauth === null) {
    return null;
  }

  const record = oauth as Record<string, unknown>;
  if (typeof record.accessToken !== "string" || !record.accessToken.trim()) {
    return null;
  }

  const expiresAtMs =
    typeof record.expiresAt === "number" && Number.isFinite(record.expiresAt)
      ? record.expiresAt
      : null;

  return {
    accessToken: record.accessToken.trim(),
    expiresAtMs,
  };
}

export function parseClaudeResponse(payload: unknown): ProviderLimits {
  if (typeof payload !== "object" || payload === null) {
    throw new Error("Unexpected response from Claude usage API");
  }

  const record = payload as Record<string, unknown>;
  const session = parseWindow(record.five_hour);
  const weekly =
    parseWindow(record.seven_day) ?? parseWindow(record.seven_day_oauth_apps);

  if (!session && !weekly) {
    throw new Error("Claude usage response did not include any limit windows");
  }

  return { session, weekly };
}

function readCredentialsFromFile(): ClaudeCredentials | null {
  const configDir =
    process.env.CLAUDE_CONFIG_DIR?.trim() || path.join(os.homedir(), ".claude");
  const credentialsPath = path.join(configDir, ".credentials.json");

  try {
    const content = fs.readFileSync(credentialsPath, "utf8");
    return parseClaudeCredentials(JSON.parse(content));
  } catch {
    return null;
  }
}

function readCredentialsFromKeychain(): Promise<ClaudeCredentials | null> {
  return new Promise((resolve) => {
    execFile(
      "/usr/bin/security",
      ["find-generic-password", "-s", CLAUDE_KEYCHAIN_SERVICE, "-w"],
      { timeout: 5_000 },
      (error, stdout) => {
        if (error || !stdout.trim()) {
          resolve(null);
          return;
        }
        try {
          resolve(parseClaudeCredentials(JSON.parse(stdout.trim())));
        } catch {
          resolve(null);
        }
      },
    );
  });
}

async function readStoredCredentials(): Promise<ClaudeCredentials | null> {
  return readCredentialsFromFile() ?? (await readCredentialsFromKeychain());
}

// `/usage` needs a valid token, so the CLI renews and saves the login first. It
// makes no model call. `auth status` does not renew, and `doctor` can exit unsaved.
async function renewLoginWithCli(): Promise<void> {
  const binary = resolveBinary("claude");
  if (!binary) {
    throw new Error("Claude login expired and the `claude` CLI was not found.");
  }

  try {
    await execJsonCommand(
      binary,
      [
        "-p",
        "/usage",
        "--safe-mode",
        "--no-session-persistence",
        "--output-format",
        "json",
      ],
      { timeoutMs: RENEW_TIMEOUT_MS },
    );
  } catch {
    // The stored credentials show whether the renewal worked.
  }
}

function isExpired(credentials: ClaudeCredentials): boolean {
  return (
    credentials.expiresAtMs !== null && credentials.expiresAtMs <= Date.now()
  );
}

export async function resolveClaudeCredentials(
  deps: ClaudeCredentialsDeps = {},
): Promise<ClaudeCredentials> {
  const readCredentials = deps.readCredentials ?? readStoredCredentials;
  const renewLogin = deps.renewLogin ?? renewLoginWithCli;

  let credentials = await readCredentials();
  if (credentials && isExpired(credentials)) {
    await renewLogin();
    credentials = await readCredentials();
  }

  if (!credentials) {
    throw new Error(
      "Claude Code CLI is signed out. Run `claude auth login` in a terminal.",
    );
  }

  if (isExpired(credentials)) {
    throw new Error(
      "Login renewal failed. Go online or run `claude auth login`.",
    );
  }

  return credentials;
}

export const claudeProvider: LimitProvider = {
  id: "claude",
  name: "Claude",
  icon: "providers/claude.png",
  async fetch(): Promise<ProviderLimits> {
    const credentials = await resolveClaudeCredentials();

    const response = await fetch(CLAUDE_USAGE_URL, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${credentials.accessToken}`,
        Accept: "application/json",
        "anthropic-beta": CLAUDE_OAUTH_BETA_HEADER,
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (response.status === 401) {
      throw new Error(
        "Claude login was rejected. Run `claude auth login` in a terminal.",
      );
    }

    if (response.status === 429) {
      throw new Error("Claude usage API rate limited. Try again shortly.");
    }

    if (!response.ok) {
      throw new Error(`Claude usage API returned HTTP ${response.status}`);
    }

    const payload: unknown = await response.json();
    return parseClaudeResponse(payload);
  },
};
