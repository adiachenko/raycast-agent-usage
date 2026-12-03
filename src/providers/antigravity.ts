import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { execJsonCommand, resolveBinary } from "../cli";
import { clampRemainingPercent } from "../format";
import { LimitProvider, LimitWindow, ProviderLimits } from "../types";

const TARGET_GROUP_NAME = "Gemini Models";
const AGY_TIMEOUT_MS = 20_000;
const KEYCHAIN_SERVICE = "gemini";
const KEYCHAIN_ACCOUNT = "antigravity";
const KEYCHAIN_TIMEOUT_MS = 5_000;
// agy refreshes OAuth tokens proactively at <= 5 minutes remaining; stay clear
// of that window so agy never refreshes or writes back to the shared Keychain item.
const TOKEN_REFRESH_BUFFER_MS = 6 * 60 * 1000;
const GO_KEYRING_BASE64_PREFIX = "go-keyring-base64:";
const GO_KEYRING_HEX_PREFIX = "go-keyring-encoded:";

const AGY_CANDIDATES = [
  "/Applications/Gemini.app/Contents/Helpers/agy",
  path.join(
    os.homedir(),
    "Applications",
    "Gemini.app",
    "Contents",
    "Helpers",
    "agy",
  ),
  "/opt/homebrew/bin/agy",
  "/usr/local/bin/agy",
  path.join(os.homedir(), ".local", "bin", "agy"),
];

interface RawBucket {
  window?: unknown;
  remaining_fraction?: unknown;
  reset_time?: unknown;
}

interface RawGroup {
  name?: unknown;
  buckets?: unknown;
}

function parseIsoTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || !value) {
    return null;
  }
  const timestampMs = Date.parse(value);
  return Number.isFinite(timestampMs) && timestampMs > 0 ? value : null;
}

function parseBucket(
  raw: unknown,
): { kind: "session" | "weekly"; window: LimitWindow } | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }

  const bucket = raw as RawBucket;
  if (
    typeof bucket.remaining_fraction !== "number" ||
    !Number.isFinite(bucket.remaining_fraction)
  ) {
    return null;
  }

  let kind: "session" | "weekly";
  if (bucket.window === "5h") {
    kind = "session";
  } else if (bucket.window === "weekly") {
    kind = "weekly";
  } else {
    return null;
  }

  return {
    kind,
    window: {
      remainingPercent: clampRemainingPercent(bucket.remaining_fraction * 100),
      resetsAt: parseIsoTimestamp(bucket.reset_time),
    },
  };
}

export function parseAntigravityResponse(payload: unknown): ProviderLimits {
  if (typeof payload !== "object" || payload === null) {
    throw new Error("Unexpected response from agy CLI");
  }

  const record = payload as Record<string, unknown>;
  if (record.status !== "SUCCESS") {
    throw new Error(
      `Antigravity usage command returned status ${String(record.status ?? "unknown")}`,
    );
  }

  const command = record.command as Record<string, unknown> | undefined;
  const data = command?.data as Record<string, unknown> | undefined;
  const groups = Array.isArray(data?.groups) ? (data.groups as RawGroup[]) : [];

  const geminiGroup = groups.find((group) => group?.name === TARGET_GROUP_NAME);
  if (!geminiGroup || !Array.isArray(geminiGroup.buckets)) {
    throw new Error(`Antigravity usage did not include "${TARGET_GROUP_NAME}"`);
  }

  let session: LimitWindow | null = null;
  let weekly: LimitWindow | null = null;

  for (const rawBucket of geminiGroup.buckets) {
    const parsed = parseBucket(rawBucket);
    if (!parsed) {
      continue;
    }
    if (parsed.kind === "session") {
      session = parsed.window;
    } else {
      weekly = parsed.window;
    }
  }

  if (!session && !weekly) {
    throw new Error("Antigravity returned no limit buckets for Gemini Models");
  }

  return { session, weekly };
}

function decodeKeyringSecret(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith(GO_KEYRING_BASE64_PREFIX)) {
    return Buffer.from(
      trimmed.slice(GO_KEYRING_BASE64_PREFIX.length),
      "base64",
    ).toString("utf8");
  }
  if (trimmed.startsWith(GO_KEYRING_HEX_PREFIX)) {
    return Buffer.from(
      trimmed.slice(GO_KEYRING_HEX_PREFIX.length),
      "hex",
    ).toString("utf8");
  }
  return trimmed;
}

export function parseAntigravityTokenExpiryMs(
  rawSecret: string,
): number | null {
  try {
    const payload: unknown = JSON.parse(decodeKeyringSecret(rawSecret));
    if (typeof payload !== "object" || payload === null) {
      return null;
    }

    const token = (payload as Record<string, unknown>).token;
    if (typeof token !== "object" || token === null) {
      return null;
    }

    const expiry = (token as Record<string, unknown>).expiry;
    if (typeof expiry !== "string" || !expiry) {
      return null;
    }

    const expiryMs = Date.parse(expiry);
    return Number.isFinite(expiryMs) && expiryMs > 0 ? expiryMs : null;
  } catch {
    return null;
  }
}

function readAntigravityTokenExpiryFromKeychain(): Promise<number | null> {
  return new Promise((resolve) => {
    execFile(
      "/usr/bin/security",
      [
        "find-generic-password",
        "-s",
        KEYCHAIN_SERVICE,
        "-a",
        KEYCHAIN_ACCOUNT,
        "-w",
      ],
      { timeout: KEYCHAIN_TIMEOUT_MS },
      (error, stdout) => {
        if (error || !stdout.trim()) {
          resolve(null);
          return;
        }
        resolve(parseAntigravityTokenExpiryMs(stdout));
      },
    );
  });
}

export interface AntigravityFetchDeps {
  resolveBinary?: () => string | null;
  readTokenExpiryMs?: () => Promise<number | null>;
  execCommand?: typeof execJsonCommand;
  nowMs?: number;
}

export async function fetchAntigravityLimits(
  deps: AntigravityFetchDeps = {},
): Promise<ProviderLimits> {
  const binary = deps.resolveBinary
    ? deps.resolveBinary()
    : resolveBinary("agy", AGY_CANDIDATES);
  if (!binary) {
    throw new Error("agy CLI not found. Install Antigravity CLI and sign in.");
  }

  const expiryMs = await (deps.readTokenExpiryMs
    ? deps.readTokenExpiryMs()
    : readAntigravityTokenExpiryFromKeychain());
  if (expiryMs === null) {
    throw new Error(
      "Antigravity credentials not found. Sign in to Antigravity first.",
    );
  }

  const nowMs = deps.nowMs ?? Date.now();
  if (expiryMs - nowMs <= TOKEN_REFRESH_BUFFER_MS) {
    throw new Error(
      "Antigravity session expired. Open Antigravity to refresh.",
    );
  }

  const execCommand = deps.execCommand ?? execJsonCommand;
  const payload = await execCommand(
    binary,
    ["-p", "/usage", "--output-format", "json"],
    {
      timeoutMs: AGY_TIMEOUT_MS,
      env: { AGY_CLI_DISABLE_AUTO_UPDATE: "true" },
    },
  );

  return parseAntigravityResponse(payload);
}

export const antigravityProvider: LimitProvider = {
  id: "antigravity",
  name: "Antigravity",
  icon: "providers/antigravity.png",
  fetch: () => fetchAntigravityLimits(),
};
