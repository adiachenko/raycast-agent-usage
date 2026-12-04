import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseAntigravityResponse,
  prepareIsolatedAgyHome,
} from "../src/providers/antigravity";
import { parseChatGPTResponse } from "../src/providers/chatgpt";
import {
  parseClaudeCredentials,
  parseClaudeResponse,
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

describe("prepareIsolatedAgyHome", () => {
  it("creates an isolated home with a Library/Keychains symlink idempotently", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-home-test-"));
    try {
      const realHome = path.join(root, "real-home");
      const realKeychains = path.join(realHome, "Library", "Keychains");
      const isolatedHome = path.join(root, "isolated-home");
      fs.mkdirSync(realKeychains, { recursive: true });

      expect(prepareIsolatedAgyHome(realHome, isolatedHome)).toBe(isolatedHome);
      // Calling a second time reuses the existing symlink cleanly.
      expect(prepareIsolatedAgyHome(realHome, isolatedHome)).toBe(isolatedHome);

      const linkPath = path.join(isolatedHome, "Library", "Keychains");
      expect(fs.lstatSync(linkPath).isSymbolicLink()).toBe(true);
      expect(fs.readlinkSync(linkPath)).toBe(realKeychains);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("replaces a stale symlink or pre-existing directory at Library/Keychains", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-home-test-"));
    try {
      const realHome = path.join(root, "real-home");
      const realKeychains = path.join(realHome, "Library", "Keychains");
      const isolatedHome = path.join(root, "isolated-home");
      const linkPath = path.join(isolatedHome, "Library", "Keychains");
      fs.mkdirSync(realKeychains, { recursive: true });
      fs.mkdirSync(linkPath, { recursive: true });

      prepareIsolatedAgyHome(realHome, isolatedHome);
      expect(fs.lstatSync(linkPath).isSymbolicLink()).toBe(true);
      expect(fs.readlinkSync(linkPath)).toBe(realKeychains);

      fs.unlinkSync(linkPath);
      fs.symlinkSync(path.join(root, "missing-target"), linkPath, "dir");

      prepareIsolatedAgyHome(realHome, isolatedHome);
      expect(fs.readlinkSync(linkPath)).toBe(realKeychains);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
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
