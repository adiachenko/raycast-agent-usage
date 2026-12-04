# Agent Usage (Raycast Extension)

Personal macOS Raycast extension to view remaining AI agent usage at a glance.

> **macOS only:** Provider discovery and credential lookup rely on macOS binary paths and macOS Keychain. Windows is not supported.

## What It Shows

For every enabled provider, the command displays:

- **Session limit** (`% left` and countdown until reset, when applicable)
- **Weekly limit** (`% left` and countdown until reset, when applicable)

Data refreshes on demand when you open the command and is cached per provider for **1 minute**. Press `Cmd+R` to force a fresh check.

## Supported Providers

- **Antigravity**: Shows usage for the `Gemini Models` group via your `agy` CLI sign-in.
- **ChatGPT**: Uses your existing ChatGPT/Codex CLI sign-in.
- **Claude**: Shows session and weekly usage via your Claude Code sign-in.
- **Grok**: Shows the shared weekly xAI usage pool via your `grok` CLI sign-in.

Providers are listed alphabetically by default. Reorder them from the Action Panel with `Cmd+Opt+Up` / `Cmd+Opt+Down` (or reset to alphabetical), and toggle individual providers in Raycast Extension Preferences (`Cmd+,` inside the command).

## Local Installation in Raycast

```bash
npm install
npm run dev
```

Running `npm run dev` once registers the extension in Raycast. After Raycast loads it, you can stop `npm run dev` (or run `npm run build` for a production bundle), and the extension stays available in Raycast under **Check Agent Usage**.

## Known Issues

- **Antigravity may ask you to sign in again after closing the app:** Because `agy` and Antigravity share the same macOS Keychain entry, concurrent token refreshes can delete the shared credential ([google-antigravity/antigravity-cli#1959](https://github.com/google-antigravity/antigravity-cli/issues/1959)). Until this is fixed in `agy`, keeping Antigravity open avoids re-authenticating (since its active session stays in memory), or you can disable Antigravity in Extension Preferences (`Cmd+,`).
