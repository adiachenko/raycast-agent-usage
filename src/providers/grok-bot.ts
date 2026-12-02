import os from "node:os";
import path from "node:path";
import { execJsonCommand, resolveBinary } from "../cli";
import { clampRemainingPercent } from "../format";
import { LimitProvider, LimitWindow, ProviderLimits } from "../types";

const GROK_TIMEOUT_MS = 15_000;

const GROK_CANDIDATES = [
  path.join(os.homedir(), ".local", "bin", "grok"),
  path.join(os.homedir(), ".grok", "bin", "grok"),
  "/opt/homebrew/bin/grok",
  "/usr/local/bin/grok",
];

function parseIsoTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || !value) {
    return null;
  }
  const timestampMs = Date.parse(value);
  return Number.isFinite(timestampMs) && timestampMs > 0 ? value : null;
}

export function parseGrokBotResponse(payload: unknown): ProviderLimits {
  if (typeof payload !== "object" || payload === null) {
    throw new Error("Unexpected response from grok CLI");
  }

  const record = payload as Record<string, unknown>;
  if (record.status !== "ok") {
    throw new Error(
      `grok usage returned status ${String(record.status ?? "unknown")}`,
    );
  }

  if (
    typeof record.usedPercent !== "number" ||
    !Number.isFinite(record.usedPercent)
  ) {
    throw new Error("grok usage response did not include usedPercent");
  }

  const window: LimitWindow = {
    remainingPercent: clampRemainingPercent(100 - record.usedPercent),
    resetsAt: parseIsoTimestamp(record.resetsAt),
  };

  if (record.period === "session" || record.period === "5h") {
    return { session: window, weekly: null };
  }

  return { session: null, weekly: window };
}

export const grokBotProvider: LimitProvider = {
  id: "grok-bot",
  name: "Grok Bot",
  icon: "providers/grok-bot.png",
  async fetch(): Promise<ProviderLimits> {
    const binary = resolveBinary("grok", GROK_CANDIDATES);
    if (!binary) {
      throw new Error("grok CLI not found. Install it and run `grok login`.");
    }

    const payload = await execJsonCommand(binary, ["usage", "--json"], {
      timeoutMs: GROK_TIMEOUT_MS,
    });

    return parseGrokBotResponse(payload);
  },
};
