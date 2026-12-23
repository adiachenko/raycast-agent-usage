# Agent Usage

Personal Raycast extension (not published to the Raycast Store) showing remaining AI agent usage at a glance.

## Scope Constraints

- Keep a single at-a-glance list command (`src/check-usage.tsx`) displaying all enabled providers without selecting a specific provider.
- Show only applicable session, weekly, and monthly limits (`% left`) and time until reset (for example `in 6d 20h`). Avoid adding extra views or background polling.
- Keep other usage details, such as banked usage resets and API credits, out of scope to keep the extension simple.
- Refresh on demand when opened, using a 1-minute per-provider cache (`src/cache.ts`, `src/loader.ts`). Never cache errors.

## Provider Conventions

- Raycast launches extensions with a minimal GUI `PATH`. Resolve all CLI binaries through `src/cli.ts` rather than relying on shell `PATH`, and spawn them with `buildExecEnv`, which also supplies the missing `USER`.
- Current providers:
  - **Antigravity** (`src/providers/antigravity.ts`): Reads the Antigravity OAuth token read-only from macOS Keychain (`gemini` / `antigravity-unified`, falling back to `antigravity` or `~/.gemini/antigravity-cli/`), seeds a per-invocation temp `HOME` (no `Library/Keychains` symlink), runs `agy usage --json` with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` and `AGY_CLI_DISABLE_AUTO_UPDATE=true`, and deletes the temp `HOME` afterward (sweeping stale temp dirs and the legacy `raycast-agent-usage-agy-home` dir). Intentionally scoped to the `Gemini Models` group only.
  - **ChatGPT** (`src/providers/chatgpt.ts`): `codex app-server` JSON-RPC (`account/rateLimits/read`), splitting session, weekly, and monthly windows by `windowDurationMins` (the free plan reports a single 30-day window).
  - **Claude** (`src/providers/claude.ts`): Reads `claudeAiOauth` from `~/.claude/.credentials.json` or macOS Keychain (`Claude Code-credentials`) and calls `GET https://api.anthropic.com/api/oauth/usage` with `anthropic-beta: oauth-2025-04-20`. When the token has expired, runs `claude -p /usage --safe-mode` so the CLI renews and saves its own login, then rereads it. Never write these credentials from the extension.
  - **Grok** (`src/providers/grok.ts`): `grok usage --json` for the shared weekly xAI usage pool (uses the Grok Bot icon at `assets/providers/grok.png`).
- Visually separate providers using their official brand icons under `assets/providers/`.

## Adding a Provider

1. Add the provider ID and preference key in `src/types.ts` and `package.json`.
2. Add its brand icon under `assets/providers/`.
3. Implement a `LimitProvider` under `src/providers/` and register it in `src/providers/index.ts`.

## Verification

```bash
npm test
npm run typecheck
npm run lint
npm run build
```
