import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  decodeAntigravityTokenPayload,
  fetchAntigravityLimits,
  parseAntigravityResponse,
  resolveAntigravityTokenSeed,
  sweepStaleAgyHomes,
} from "../src/providers/antigravity";
import { parseChatGPTResponse } from "../src/providers/chatgpt";
import {
  parseClaudeCredentials,
  parseClaudeResponse,
  resolveClaudeCredentials,
} from "../src/providers/claude";
import { parseGrokResponse } from "../src/providers/grok";

describe("parseChatGPTResponse", () => {
  it("parses weekly-only plans without inventing a session window", () => {
    const result = parseChatGPTResponse({
      id: 2,
      result: {
        rateLimits: {
          primary: {
            usedPercent: 12.6,
            windowDurationMins: 10080,
            resetsAt: 1796832688,
          },
          secondary: null,
        },
      },
    });

    expect(result).toEqual({
      session: null,
      weekly: {
        remainingPercent: 87,
        resetsAt: new Date(1796832688 * 1000).toISOString(),
      },
    });
  });

  it("maps both 5-hour session and weekly windows by duration", () => {
    const result = parseChatGPTResponse({
      id: 2,
      result: {
        rateLimits: {
          primary: {
            usedPercent: 35,
            windowDurationMins: 300,
            resetsAt: 1796240000,
          },
          secondary: {
            usedPercent: 10,
            windowDurationMins: 10080,
            resetsAt: 1796832688,
          },
        },
      },
    });

    expect(result).toEqual({
      session: {
        remainingPercent: 65,
        resetsAt: new Date(1796240000 * 1000).toISOString(),
      },
      weekly: {
        remainingPercent: 90,
        resetsAt: new Date(1796832688 * 1000).toISOString(),
      },
    });
  });

  it("reports the free plan's 30-day window as monthly instead of weekly", () => {
    const result = parseChatGPTResponse({
      id: 2,
      result: {
        rateLimits: {
          primary: {
            usedPercent: 2,
            windowDurationMins: 43200,
            resetsAt: 1799518719,
          },
          secondary: null,
        },
      },
    });

    expect(result).toEqual({
      session: null,
      weekly: null,
      monthly: {
        remainingPercent: 98,
        resetsAt: new Date(1799518719 * 1000).toISOString(),
      },
    });
  });

  it("surfaces JSON-RPC errors", () => {
    expect(() =>
      parseChatGPTResponse({
        id: 2,
        error: { code: -32000, message: "Not logged in" },
      }),
    ).toThrow("Not logged in");
  });
});

describe("parseAntigravityResponse", () => {
  it("extracts only Gemini Models session and weekly buckets", () => {
    const result = parseAntigravityResponse({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: {
          groups: [
            {
              name: "Gemini Models",
              buckets: [
                {
                  id: "gemini-weekly",
                  window: "weekly",
                  remaining_fraction: 0.6602,
                  reset_time: "2026-12-08T18:00:27Z",
                },
                {
                  id: "gemini-5h",
                  window: "5h",
                  remaining_fraction: 0.6123,
                  reset_time: "2026-12-02T20:34:43Z",
                },
              ],
            },
            {
              name: "Claude and GPT models",
              buckets: [
                {
                  id: "3p-weekly",
                  window: "weekly",
                  remaining_fraction: 0.1,
                  reset_time: "2026-12-08T18:00:27Z",
                },
              ],
            },
          ],
        },
      },
    });

    expect(result).toEqual({
      session: {
        remainingPercent: 61,
        resetsAt: "2026-12-02T20:34:43Z",
      },
      weekly: {
        remainingPercent: 66,
        resetsAt: "2026-12-08T18:00:27Z",
      },
    });
  });

  it("drops epoch placeholder reset timestamps", () => {
    const result = parseAntigravityResponse({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: {
          groups: [
            {
              name: "Gemini Models",
              buckets: [
                {
                  window: "weekly",
                  remaining_fraction: 1,
                  reset_time: "1970-01-01T00:00:00Z",
                },
              ],
            },
          ],
        },
      },
    });

    expect(result).toEqual({
      session: null,
      weekly: {
        remainingPercent: 100,
        resetsAt: null,
      },
    });
  });
});

describe("decodeAntigravityTokenPayload", () => {
  it("decodes go-keyring base64, go-keyring hex, bare hex, and raw JSON payloads", () => {
    const json = JSON.stringify({
      token: { access_token: "abc", refresh_token: "def" },
    });
    const base64Wrapped = `go-keyring-base64:${Buffer.from(json, "utf8").toString("base64")}`;
    const hexWrapped = `go-keyring-encoded:${Buffer.from(json, "utf8").toString("hex")}`;
    const bareHexOfBase64 = Buffer.from(`${base64Wrapped}\n`, "utf8").toString(
      "hex",
    );

    expect(decodeAntigravityTokenPayload(base64Wrapped)).toBe(json);
    expect(decodeAntigravityTokenPayload(hexWrapped)).toBe(json);
    expect(decodeAntigravityTokenPayload(bareHexOfBase64)).toBe(json);
    expect(decodeAntigravityTokenPayload(json)).toBe(json);
  });

  it("rejects non-JSON secrets or payloads without a token object", () => {
    expect(decodeAntigravityTokenPayload("{}")).toBeNull();
    expect(decodeAntigravityTokenPayload('{"token":null}')).toBeNull();
    expect(decodeAntigravityTokenPayload("not-json")).toBeNull();
  });
});

describe("resolveAntigravityTokenSeed", () => {
  const validJson = JSON.stringify({ token: { refresh_token: "rt" } });

  it("falls back from unified to legacy Keychain account only when not found, then to file storage", async () => {
    const seenAccounts: string[] = [];
    const legacySeed = await resolveAntigravityTokenSeed(
      async (account) => {
        seenAccounts.push(account);
        if (account === "antigravity") {
          return { status: "found", secret: validJson };
        }
        return { status: "not_found" };
      },
      () => null,
    );

    expect(seenAccounts).toEqual(["antigravity-unified", "antigravity"]);
    expect(legacySeed).toEqual({ slot: "legacy", payload: validJson });

    const fileSeed = await resolveAntigravityTokenSeed(
      async () => ({ status: "not_found" }),
      () => ({ slot: "unified", payload: validJson }),
    );
    expect(fileSeed).toEqual({ slot: "unified", payload: validJson });
  });

  it("surfaces Keychain access errors instead of falling back or reporting missing", async () => {
    const readKeychain = vi.fn().mockResolvedValue({
      status: "error",
      message: "User interaction is not allowed.",
    });

    await expect(
      resolveAntigravityTokenSeed(readKeychain, () => ({
        slot: "unified",
        payload: validJson,
      })),
    ).rejects.toThrow("Could not read Antigravity credentials from macOS Keychain");

    expect(readKeychain).toHaveBeenCalledTimes(1);
    expect(readKeychain).toHaveBeenCalledWith("antigravity-unified");
  });
});

describe("fetchAntigravityLimits", () => {
  const sampleUsagePayload = {
    status: "SUCCESS",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              {
                window: "5h",
                remaining_fraction: 0.8,
                reset_time: "2026-12-14T05:00:00Z",
              },
            ],
          },
        ],
      },
    },
  };

  it("seeds unified and legacy token files in an ephemeral isolated home without Keychains and removes it after completion", async () => {
    const tempBaseDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "agy-fetch-test-"),
    );
    const tokenJson = JSON.stringify({ token: { refresh_token: "rt" } });
    let capturedHome: string | undefined;

    try {
      const result = await fetchAntigravityLimits({
        tempBaseDir,
        resolveBinary: () => "/Applications/Gemini.app/Contents/Helpers/agy",
        resolveTokenSeed: async () => ({
          slot: "unified",
          payload: tokenJson,
        }),
        execCommand: async (_binary, args, options) => {
          expect(args).toEqual(["usage", "--json"]);
          expect(options?.env?.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBe("1");
          expect(options?.env?.AGY_CLI_DISABLE_AUTO_UPDATE).toBe("true");

          capturedHome = options?.env?.HOME;
          expect(capturedHome).toBeTruthy();
          expect(
            fs.existsSync(path.join(capturedHome!, "Library", "Keychains")),
          ).toBe(false);

          const cliDir = path.join(
            capturedHome!,
            ".gemini",
            "antigravity-cli",
          );
          expect(
            fs.readFileSync(
              path.join(cliDir, "antigravity-oauth-token-unified"),
              "utf8",
            ),
          ).toBe(tokenJson);
          expect(
            fs.existsSync(
              path.join(cliDir, "antigravity-oauth-token-unified-session"),
            ),
          ).toBe(true);
          expect(
            fs.readFileSync(
              path.join(cliDir, "antigravity-oauth-token"),
              "utf8",
            ),
          ).toBe(tokenJson);

          return sampleUsagePayload;
        },
      });

      expect(result).toEqual({
        session: {
          remainingPercent: 80,
          resetsAt: "2026-12-14T05:00:00Z",
        },
        weekly: null,
      });
      expect(fs.existsSync(capturedHome!)).toBe(false);
    } finally {
      fs.rmSync(tempBaseDir, { recursive: true, force: true });
    }
  });

  it("seeds the legacy token slot and still cleans up the ephemeral home when agy fails", async () => {
    const tempBaseDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "agy-fetch-fail-test-"),
    );
    const tokenJson = JSON.stringify({ token: { refresh_token: "rt" } });
    let capturedHome: string | undefined;

    try {
      await expect(
        fetchAntigravityLimits({
          tempBaseDir,
          resolveBinary: () => "/Applications/Gemini.app/Contents/Helpers/agy",
          resolveTokenSeed: async () => ({
            slot: "legacy",
            payload: tokenJson,
          }),
          execCommand: async (_binary, _args, options) => {
            capturedHome = options?.env?.HOME;
            const cliDir = path.join(
              capturedHome!,
              ".gemini",
              "antigravity-cli",
            );
            expect(
              fs.readFileSync(
                path.join(cliDir, "antigravity-oauth-token"),
                "utf8",
              ),
            ).toBe(tokenJson);
            expect(
              fs.existsSync(
                path.join(cliDir, "antigravity-oauth-token-unified-session"),
              ),
            ).toBe(false);
            throw new Error("agy failed");
          },
        }),
      ).rejects.toThrow("agy failed");

      expect(capturedHome).toBeTruthy();
      expect(fs.existsSync(capturedHome!)).toBe(false);
    } finally {
      fs.rmSync(tempBaseDir, { recursive: true, force: true });
    }
  });
});

describe("sweepStaleAgyHomes", () => {
  it("removes the legacy fixed home and stale ephemeral homes while preserving recent ones", () => {
    const tempBaseDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "agy-sweep-test-"),
    );
    try {
      const legacyDir = path.join(tempBaseDir, "raycast-agent-usage-agy-home");
      const staleDir = path.join(tempBaseDir, "raycast-agent-usage-agy-stale");
      const freshDir = path.join(tempBaseDir, "raycast-agent-usage-agy-fresh");
      const unrelatedDir = path.join(tempBaseDir, "other-temp-dir");

      for (const dir of [legacyDir, staleDir, freshDir, unrelatedDir]) {
        fs.mkdirSync(dir, { recursive: true });
      }

      const nowMs = Date.parse("2026-12-14T01:00:00Z");
      const staleTime = new Date(nowMs - 120_000);
      const freshTime = new Date(nowMs - 5_000);
      fs.utimesSync(staleDir, staleTime, staleTime);
      fs.utimesSync(freshDir, freshTime, freshTime);

      sweepStaleAgyHomes(tempBaseDir, nowMs, 60_000);

      expect(fs.existsSync(legacyDir)).toBe(false);
      expect(fs.existsSync(staleDir)).toBe(false);
      expect(fs.existsSync(freshDir)).toBe(true);
      expect(fs.existsSync(unrelatedDir)).toBe(true);
    } finally {
      fs.rmSync(tempBaseDir, { recursive: true, force: true });
    }
  });
});

describe("parseGrokResponse", () => {
  it("converts usedPercent into remaining weekly percentage", () => {
    const result = parseGrokResponse({
      status: "ok",
      plan: "Super",
      period: "weekly",
      usedPercent: 8.571,
      resetsAt: "2026-12-06T18:40:56Z",
    });

    expect(result).toEqual({
      session: null,
      weekly: {
        remainingPercent: 91,
        resetsAt: "2026-12-06T18:40:56Z",
      },
    });
  });

  it("rejects non-ok payloads", () => {
    expect(() =>
      parseGrokResponse({ status: "error", usedPercent: 0 }),
    ).toThrow("grok usage returned status error");
  });
});

describe("parseClaudeResponse", () => {
  it("parses five_hour session and seven_day weekly windows", () => {
    const result = parseClaudeResponse({
      five_hour: {
        utilization: 24.4,
        resets_at: "2026-12-02T23:00:00Z",
      },
      seven_day: {
        utilization: 60.6,
        resets_at: "2026-12-08T18:00:00Z",
      },
    });

    expect(result).toEqual({
      session: {
        remainingPercent: 76,
        resetsAt: "2026-12-02T23:00:00Z",
      },
      weekly: {
        remainingPercent: 39,
        resetsAt: "2026-12-08T18:00:00Z",
      },
    });
  });

  it("falls back to seven_day_oauth_apps when seven_day is absent", () => {
    const result = parseClaudeResponse({
      five_hour: null,
      seven_day: null,
      seven_day_oauth_apps: {
        utilization: 10,
        resets_at: "2026-12-08T18:00:00Z",
      },
    });

    expect(result).toEqual({
      session: null,
      weekly: {
        remainingPercent: 90,
        resetsAt: "2026-12-08T18:00:00Z",
      },
    });
  });

  it("rejects payloads with no usable windows", () => {
    expect(() =>
      parseClaudeResponse({ five_hour: null, seven_day: null }),
    ).toThrow("Claude usage response did not include any limit windows");
  });
});

describe("parseClaudeCredentials", () => {
  it("extracts claudeAiOauth accessToken and expiresAt", () => {
    expect(
      parseClaudeCredentials({
        claudeAiOauth: {
          accessToken: "sk-ant-oat01-token",
          expiresAt: 1800000000000,
        },
      }),
    ).toEqual({
      accessToken: "sk-ant-oat01-token",
      expiresAtMs: 1800000000000,
    });
  });

  it("returns null when only mcpOAuth state is present", () => {
    expect(
      parseClaudeCredentials({
        mcpOAuth: { someServer: { accessToken: "mcp-only" } },
      }),
    ).toBeNull();
  });
});

describe("resolveClaudeCredentials", () => {
  const expired = { accessToken: "old-token", expiresAtMs: 1 };
  const valid = {
    accessToken: "new-token",
    expiresAtMs: Date.parse("2999-01-01T00:00:00Z"),
  };

  it("uses the renewed login when the stored one has expired", async () => {
    let stored = expired;

    await expect(
      resolveClaudeCredentials({
        readCredentials: async () => stored,
        renewLogin: async () => {
          stored = valid;
        },
      }),
    ).resolves.toEqual(valid);
  });

  it("does not renew a login that is still valid", async () => {
    const renewLogin = vi.fn(async () => {});

    await expect(
      resolveClaudeCredentials({
        readCredentials: async () => valid,
        renewLogin,
      }),
    ).resolves.toEqual(valid);
    expect(renewLogin).not.toHaveBeenCalled();
  });

  it("reports a failed renewal when the login stays expired", async () => {
    await expect(
      resolveClaudeCredentials({
        readCredentials: async () => expired,
        renewLogin: async () => {},
      }),
    ).rejects.toThrow("Login renewal failed");
  });

  it("asks for sign-in when the CLI is signed out", async () => {
    await expect(
      resolveClaudeCredentials({ readCredentials: async () => null }),
    ).rejects.toThrow("Run `claude auth login`");
  });
});
