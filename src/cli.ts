import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EXTRA_BIN_DIRS = [
  path.join(os.homedir(), ".local", "bin"),
  path.join(os.homedir(), ".grok", "bin"),
  "/opt/homebrew/bin",
  "/usr/local/bin",
  "/Applications/Gemini.app/Contents/Helpers",
  path.join(os.homedir(), "Applications", "Gemini.app", "Contents", "Helpers"),
  "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS",
];

function isExecutable(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function buildExecEnv(
  extra?: Record<string, string>,
): NodeJS.ProcessEnv {
  const existingPath = process.env.PATH ?? "/usr/bin:/bin:/usr/sbin:/sbin";
  const pathEntries = [
    ...EXTRA_BIN_DIRS,
    ...existingPath.split(path.delimiter).filter(Boolean),
  ];
  const uniquePath = [...new Set(pathEntries)].join(path.delimiter);

  return {
    ...process.env,
    // Raycast omits USER, which the Claude CLI needs to find its Keychain item.
    USER: os.userInfo().username,
    PATH: uniquePath,
    ...extra,
  };
}

export function resolveBinary(
  binaryName: string,
  explicitCandidates: string[] = [],
): string | null {
  for (const candidate of explicitCandidates) {
    if (isExecutable(candidate)) {
      return candidate;
    }
  }

  const searchDirs = (buildExecEnv().PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean);
  for (const dir of searchDirs) {
    const candidate = path.join(dir, binaryName);
    if (isExecutable(candidate)) {
      return candidate;
    }
  }

  return null;
}

export function execJsonCommand(
  binary: string,
  args: string[],
  options: {
    timeoutMs?: number;
    cwd?: string;
    env?: Record<string, string>;
  } = {},
): Promise<unknown> {
  const timeoutMs = options.timeoutMs ?? 15_000;

  return new Promise((resolve, reject) => {
    const child = execFile(
      binary,
      args,
      {
        cwd: options.cwd ?? os.tmpdir(),
        env: buildExecEnv(options.env),
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = stderr.trim() || error.message;
          reject(new Error(detail));
          return;
        }

        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(
            new Error(`Invalid JSON output from ${path.basename(binary)}`),
          );
        }
      },
    );
    // The Claude CLI waits 3s for piped input unless stdin is closed.
    child.stdin?.end();
  });
}
