import os from "node:os";
import { afterEach, expect, it, vi } from "vitest";
import { buildExecEnv } from "../src/cli";

afterEach(() => {
  vi.unstubAllEnvs();
});

it("gives CLIs the macOS username when Raycast does not set USER", () => {
  vi.stubEnv("USER", undefined);

  expect(buildExecEnv().USER).toBe(os.userInfo().username);
});
