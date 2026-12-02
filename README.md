# Agent Usage (Raycast Extension)

Personal Raycast extension to view remaining AI agent usage at a glance.

## What It Shows

For every enabled provider, the command displays:

- **Session limit** (`% left` and countdown until reset, when applicable)
- **Weekly limit** (`% left` and countdown until reset, when applicable)

Data refreshes on demand when you open the command and is cached per provider for **1 minute**. Press `Cmd+R` to force a fresh check.

## Supported Providers

| Provider | Data source | Notes |
| --- | --- | --- |
| **ChatGPT** | `codex app-server` (`account/rateLimits/read`) | Uses your existing ChatGPT/Codex CLI sign-in |
| **Antigravity** | `agy -p /usage --output-format json` | Shows the `Gemini Models` group |
| **Grok Bot** | `grok usage --json` | Reads the shared weekly xAI usage pool |

Toggle individual providers in Raycast Extension Preferences (`Cmd+,` inside the command).

## Local Installation in Raycast

```bash
npm install
npm run dev
```

Running `npm run dev` once registers the extension in Raycast. After Raycast loads it, you can stop `npm run dev` (or run `npm run build` for a production bundle), and the extension stays available in Raycast under **Check Agent Usage**.

## Development

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

## Adding Future Providers (e.g. Claude)

1. Add the new ID to `ProviderId` and `ExtensionPreferences` in `src/types.ts`.
2. Add its brand icon under `assets/providers/`.
3. Implement a `LimitProvider` module under `src/providers/`.
4. Register it in `src/providers/index.ts` and add its checkbox preference in `package.json`.
