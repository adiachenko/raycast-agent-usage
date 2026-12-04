import os from "node:os";
import path from "node:path";
import { execJsonCommand, resolveBinary } from "../cli";
import { clampRemainingPercent } from "../format";
import { LimitProvider, LimitWindow, ProviderLimits } from "../types";

const TARGET_GROUP_NAME = "Gemini Models";
const AGY_TIMEOUT_MS = 20_000;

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

export const antigravityProvider: LimitProvider = {
  id: "antigravity",
  name: "Antigravity",
  icon: "providers/antigravity.png",
  async fetch(): Promise<ProviderLimits> {
    const binary = resolveBinary("agy", AGY_CANDIDATES);
    if (!binary) {
      throw new Error(
        "agy CLI not found. Install Antigravity CLI and sign in.",
      );
    }

    const payload = await execJsonCommand(
      binary,
      ["-p", "/usage", "--output-format", "json"],
      {
        timeoutMs: AGY_TIMEOUT_MS,
        env: { AGY_CLI_DISABLE_AUTO_UPDATE: "true" },
      },
    );

    return parseAntigravityResponse(payload);
  },
};
