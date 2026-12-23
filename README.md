# Agent Usage (Raycast Extension)

Personal macOS Raycast extension to view remaining AI agent usage at a glance.

<img src="assets/screenshot.png" alt="Check Agent Usage command listing usage limits for Claude, ChatGPT, Antigravity, and Grok" width="70%">

## What It Shows

For every enabled provider, the command displays:

- **Session, weekly, and monthly limits** (`% left` and countdown until reset, when applicable)

Other usage details, such as banked usage resets and API credits, are deliberately left out to keep the extension simple.

Data refreshes on demand when you open the command and is cached per provider for **1 minute**. Press `Cmd+R` to force a fresh check.

## Supported Providers

- **Antigravity**: Shows usage for the `Gemini Models` group via your `agy` CLI sign-in.
- **ChatGPT**: Uses your existing ChatGPT/Codex CLI sign-in. The free plan has a monthly limit instead of session and weekly ones.
- **Claude**: Shows session and weekly usage via your Claude Code CLI sign-in (`claude auth login`).
- **Grok**: Shows the shared weekly xAI usage pool via your `grok` CLI sign-in.

Providers are listed alphabetically by default. Reorder them from the Action Panel with `Cmd+Opt+Up` / `Cmd+Opt+Down` (or reset to alphabetical), and toggle individual providers in Raycast Extension Preferences (`Cmd+,` inside the command).

## Local Installation in Raycast

> **macOS only:** Provider discovery and credential lookup rely on macOS binary paths and macOS Keychain. Windows is not supported.

```bash
npm install
npm run dev
```

Running `npm run dev` once registers the extension in Raycast. After Raycast loads it, you can stop `npm run dev` (or run `npm run build` for a production bundle), and the extension stays available in Raycast under **Check Agent Usage**.
