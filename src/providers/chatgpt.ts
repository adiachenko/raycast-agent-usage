import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { buildExecEnv, resolveBinary } from "../cli";
import { clampRemainingPercent } from "../format";
import { LimitProvider, LimitWindow, ProviderLimits } from "../types";

const MINUTES_PER_DAY = 1440;
const RPC_TIMEOUT_MS = 15_000;

const CODEX_CANDIDATES = [
  "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
  "/opt/homebrew/bin/codex",
  "/usr/local/bin/codex",
  path.join(os.homedir(), ".local", "bin", "codex"),
];

interface RawCodexWindow {
  usedPercent?: unknown;
  windowDurationMins?: unknown;
  resetsAt?: unknown;
}

function parseWindow(
  raw: unknown,
): { kind: "session" | "weekly"; window: LimitWindow } | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }

  const candidate = raw as RawCodexWindow;
  if (
    typeof candidate.usedPercent !== "number" ||
    !Number.isFinite(candidate.usedPercent)
  ) {
    return null;
  }
  if (
    typeof candidate.windowDurationMins !== "number" ||
    !Number.isFinite(candidate.windowDurationMins)
  ) {
    return null;
  }

  const resetsAt =
    typeof candidate.resetsAt === "number" &&
    Number.isFinite(candidate.resetsAt) &&
    candidate.resetsAt > 0
      ? new Date(candidate.resetsAt * 1000).toISOString()
      : null;

  return {
    kind: candidate.windowDurationMins < MINUTES_PER_DAY ? "session" : "weekly",
    window: {
      remainingPercent: clampRemainingPercent(100 - candidate.usedPercent),
      resetsAt,
    },
  };
}

export function parseChatGPTResponse(payload: unknown): ProviderLimits {
  if (typeof payload !== "object" || payload === null) {
    throw new Error("Unexpected response from Codex CLI");
  }

  const record = payload as Record<string, unknown>;
  if (typeof record.error === "object" && record.error !== null) {
    const message = (record.error as Record<string, unknown>).message;
    throw new Error(
      typeof message === "string" ? message : "Codex CLI returned an error",
    );
  }

  const result = record.result as Record<string, unknown> | undefined;
  const rateLimits = result?.rateLimits as Record<string, unknown> | undefined;
  if (!rateLimits) {
    throw new Error("Codex CLI response did not include rate limits");
  }

  let session: LimitWindow | null = null;
  let weekly: LimitWindow | null = null;

  for (const rawWindow of [rateLimits.primary, rateLimits.secondary]) {
    const parsed = parseWindow(rawWindow);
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
    throw new Error("Codex CLI returned no rate limit windows");
  }

  return { session, weekly };
}

function queryCodexAppServer(binary: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ["app-server"], {
      cwd: os.tmpdir(),
      env: buildExecEnv(),
      stdio: ["pipe", "pipe", "pipe"],
    });

    let settled = false;
    let stdoutBuffer = "";
    let stderrBuffer = "";

    const finish = (callback: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      child.kill();
      callback();
    };

    const timer = setTimeout(() => {
      finish(() => reject(new Error("Timed out waiting for Codex CLI")));
    }, RPC_TIMEOUT_MS);

    child.on("error", (error) => {
      finish(() => reject(error));
    });

    child.on("exit", (code) => {
      if (!settled) {
        const detail =
          stderrBuffer.trim() ||
          `Codex CLI exited with code ${code ?? "unknown"}`;
        finish(() => reject(new Error(detail)));
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderrBuffer += chunk.toString();
    });

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBuffer += chunk.toString();
      const lines = stdoutBuffer.split("\n");
      stdoutBuffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) {
          continue;
        }

        let message: Record<string, unknown>;
        try {
          message = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          continue;
        }

        if (message.id === 1) {
          if (typeof message.error === "object" && message.error !== null) {
            const errorMsg = (message.error as Record<string, unknown>).message;
            finish(() =>
              reject(
                new Error(
                  typeof errorMsg === "string"
                    ? errorMsg
                    : "Codex CLI initialize failed",
                ),
              ),
            );
            return;
          }
          child.stdin.write(
            `${JSON.stringify({
              jsonrpc: "2.0",
              id: 2,
              method: "account/rateLimits/read",
              params: {},
            })}\n`,
          );
        } else if (message.id === 2) {
          finish(() => resolve(message));
          return;
        }
      }
    });

    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          clientInfo: { name: "raycast-agent-usage", version: "1.0.0" },
        },
      })}\n`,
    );
  });
}

export const chatgptProvider: LimitProvider = {
  id: "chatgpt",
  name: "ChatGPT",
  icon: "providers/chatgpt.png",
  async fetch(): Promise<ProviderLimits> {
    const binary = resolveBinary("codex", CODEX_CANDIDATES);
    if (!binary) {
      throw new Error(
        "Codex CLI not found. Install ChatGPT or Codex CLI and sign in.",
      );
    }

    const payload = await queryCodexAppServer(binary);
    return parseChatGPTResponse(payload);
  },
};
