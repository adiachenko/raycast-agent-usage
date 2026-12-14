import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execJsonCommand, resolveBinary } from "../cli";
import { clampRemainingPercent } from "../format";
import { LimitProvider, LimitWindow, ProviderLimits } from "../types";

const TARGET_GROUP_NAME = "Gemini Models";
const AGY_TIMEOUT_MS = 20_000;
const KEYCHAIN_TIMEOUT_MS = 5_000;
const KEYCHAIN_SERVICE = "gemini";
const KEYCHAIN_UNIFIED_ACCOUNT = "antigravity-unified";
const KEYCHAIN_LEGACY_ACCOUNT = "antigravity";
// macOS /usr/bin/security returns exit code 44 (errSecItemNotFound) when missing.
const SECURITY_ITEM_NOT_FOUND_CODE = 44;

const GO_KEYRING_BASE64_PREFIX = "go-keyring-base64:";
const GO_KEYRING_HEX_PREFIX = "go-keyring-encoded:";

const LEGACY_ISOLATED_HOME_NAME = "raycast-agent-usage-agy-home";
const ISOLATED_HOME_PREFIX = "raycast-agent-usage-agy-";
const STALE_ISOLATED_HOME_MS = 60_000;

const UNIFIED_TOKEN_FILENAME = "antigravity-oauth-token-unified";
const UNIFIED_SESSION_FLAG_FILENAME = "antigravity-oauth-token-unified-session";
const LEGACY_TOKEN_FILENAME = "antigravity-oauth-token";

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

export type AntigravityTokenSlot = "unified" | "legacy";

export interface AntigravityTokenSeed {
  slot: AntigravityTokenSlot;
  payload: string;
}

type KeychainLookupResult =
  | { status: "found"; secret: string }
  | { status: "not_found" }
  | { status: "error"; message: string };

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

function decodeRawSecret(raw: string): string {
  let value = raw.trim();
  // macOS security -w outputs bare hex when a secret contains non-ASCII or newlines.
  if (/^[0-9a-fA-F]+$/.test(value) && value.length % 2 === 0) {
    value = Buffer.from(value, "hex").toString("utf8").trim();
  }
  if (value.startsWith(GO_KEYRING_BASE64_PREFIX)) {
    return Buffer.from(
      value.slice(GO_KEYRING_BASE64_PREFIX.length),
      "base64",
    ).toString("utf8");
  }
  if (value.startsWith(GO_KEYRING_HEX_PREFIX)) {
    return Buffer.from(
      value.slice(GO_KEYRING_HEX_PREFIX.length),
      "hex",
    ).toString("utf8");
  }
  return value;
}

export function decodeAntigravityTokenPayload(
  rawSecret: string,
): string | null {
  const decoded = decodeRawSecret(rawSecret).trim();
  if (!decoded) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(decoded);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    const token = (parsed as Record<string, unknown>).token;
    if (typeof token !== "object" || token === null) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function readKeychainAccount(account: string): Promise<KeychainLookupResult> {
  return new Promise((resolve) => {
    execFile(
      "/usr/bin/security",
      ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account, "-w"],
      { timeout: KEYCHAIN_TIMEOUT_MS },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ status: "found", secret: stdout });
          return;
        }
        if (error.code === SECURITY_ITEM_NOT_FOUND_CODE) {
          resolve({ status: "not_found" });
          return;
        }
        const detail = stderr.trim() || error.message;
        resolve({ status: "error", message: detail });
      },
    );
  });
}

function readTokenSeedFromFile(
  realHomeDir = os.homedir(),
): AntigravityTokenSeed | null {
  const cliDir = path.join(realHomeDir, ".gemini", "antigravity-cli");
  const unifiedFlagPath = path.join(cliDir, UNIFIED_SESSION_FLAG_FILENAME);
  const unifiedTokenPath = path.join(cliDir, UNIFIED_TOKEN_FILENAME);

  if (fs.existsSync(unifiedFlagPath)) {
    try {
      const payload = decodeAntigravityTokenPayload(
        fs.readFileSync(unifiedTokenPath, "utf8"),
      );
      if (payload) {
        return { slot: "unified", payload };
      }
    } catch {
      // Fall through to legacy file slot.
    }
  }

  try {
    const payload = decodeAntigravityTokenPayload(
      fs.readFileSync(path.join(cliDir, LEGACY_TOKEN_FILENAME), "utf8"),
    );
    return payload ? { slot: "legacy", payload } : null;
  } catch {
    return null;
  }
}

export async function resolveAntigravityTokenSeed(
  readKeychain: (
    account: string,
  ) => Promise<KeychainLookupResult> = readKeychainAccount,
  readFallbackFile: () => AntigravityTokenSeed | null = readTokenSeedFromFile,
): Promise<AntigravityTokenSeed> {
  const accounts: Array<{ account: string; slot: AntigravityTokenSlot }> = [
    { account: KEYCHAIN_UNIFIED_ACCOUNT, slot: "unified" },
    { account: KEYCHAIN_LEGACY_ACCOUNT, slot: "legacy" },
  ];

  for (const { account, slot } of accounts) {
    const result = await readKeychain(account);
    if (result.status === "error") {
      throw new Error(
        `Could not read Antigravity credentials from macOS Keychain: ${result.message}`,
      );
    }
    if (result.status === "found") {
      const payload = decodeAntigravityTokenPayload(result.secret);
      if (payload) {
        return { slot, payload };
      }
    }
  }

  const fileSeed = readFallbackFile();
  if (fileSeed) {
    return fileSeed;
  }

  throw new Error(
    "Antigravity credentials not found. Sign in to Antigravity first.",
  );
}

export function createEphemeralAgyHome(
  seed: AntigravityTokenSeed,
  tempBaseDir = os.tmpdir(),
): string {
  const isolatedHome = fs.mkdtempSync(
    path.join(tempBaseDir, ISOLATED_HOME_PREFIX),
  );
  fs.chmodSync(isolatedHome, 0o700);

  const cliDir = path.join(isolatedHome, ".gemini", "antigravity-cli");
  fs.mkdirSync(cliDir, { recursive: true, mode: 0o700 });

  // Always seed the legacy file too: older bundled agy builds (e.g. restored
  // by Gemini.app updates) only check antigravity-oauth-token even for unified
  // token payloads.
  fs.writeFileSync(path.join(cliDir, LEGACY_TOKEN_FILENAME), seed.payload, {
    mode: 0o600,
  });

  if (seed.slot === "unified") {
    fs.writeFileSync(path.join(cliDir, UNIFIED_TOKEN_FILENAME), seed.payload, {
      mode: 0o600,
    });
    fs.writeFileSync(path.join(cliDir, UNIFIED_SESSION_FLAG_FILENAME), "", {
      mode: 0o600,
    });
  }

  return isolatedHome;
}

export function sweepStaleAgyHomes(
  tempBaseDir = os.tmpdir(),
  nowMs = Date.now(),
  maxAgeMs = STALE_ISOLATED_HOME_MS,
): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(tempBaseDir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const isLegacyDir = entry.name === LEGACY_ISOLATED_HOME_NAME;
    const isEphemeralDir = entry.name.startsWith(ISOLATED_HOME_PREFIX);
    if (!isLegacyDir && !isEphemeralDir) {
      continue;
    }

    const fullPath = path.join(tempBaseDir, entry.name);
    try {
      if (!isLegacyDir) {
        const stat = fs.lstatSync(fullPath);
        if (nowMs - stat.mtimeMs < maxAgeMs) {
          continue;
        }
      }
      fs.rmSync(fullPath, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup of abandoned temp directories.
    }
  }
}

export interface AntigravityFetchDeps {
  resolveBinary?: () => string | null;
  resolveTokenSeed?: () => Promise<AntigravityTokenSeed>;
  execCommand?: typeof execJsonCommand;
  tempBaseDir?: string;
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

  const tempBaseDir = deps.tempBaseDir ?? os.tmpdir();
  sweepStaleAgyHomes(tempBaseDir);

  const seed = await (deps.resolveTokenSeed
    ? deps.resolveTokenSeed()
    : resolveAntigravityTokenSeed());

  const isolatedHome = createEphemeralAgyHome(seed, tempBaseDir);
  try {
    const execCommand = deps.execCommand ?? execJsonCommand;
    // AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 with no Library/Keychains symlink keeps
    // agy off macOS Keychain so token refreshes cannot hit antigravity-cli#1959.
    const payload = await execCommand(binary, ["usage", "--json"], {
      timeoutMs: AGY_TIMEOUT_MS,
      env: {
        AGY_CLI_DISABLE_AUTO_UPDATE: "true",
        AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
        HOME: isolatedHome,
      },
    });
    return parseAntigravityResponse(payload);
  } finally {
    fs.rmSync(isolatedHome, { recursive: true, force: true });
  }
}

export const antigravityProvider: LimitProvider = {
  id: "antigravity",
  name: "Antigravity",
  icon: "providers/antigravity.png",
  fetch: () => fetchAntigravityLimits(),
};
