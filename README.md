# Agent Usage (Raycast Extension)

Personal macOS Raycast extension to view remaining AI agent usage at a glance.

<img src="assets/screenshot.png" alt="Check Agent Usage command listing usage limits for Claude, ChatGPT, Antigravity, and Grok" width="70%">

## What It Shows

For every enabled provider, it displays:

- **Session, weekly, or monthly limits** where applicable (with `% left` and countdown until reset)

Other usage details, such as banked usage resets and API credits, are deliberately left out to keep the extension simple.

Data refreshes automatically when you view usage and is cached for **1 minute**. Press `Cmd+R` to force a fresh check.

## Supported Providers

- **Antigravity**: Shows usage for the `Gemini Models` group via your `agy` CLI sign-in.
- **ChatGPT**: Uses your existing ChatGPT/Codex CLI sign-in.
- **Claude**: Shows session and weekly usage via your Claude Code CLI sign-in (`claude auth login`).
- **Grok**: Shows the shared weekly xAI usage pool via your `grok` CLI sign-in.

Providers are listed alphabetically by default. Reorder them from the Action Panel with `Cmd+Opt+Up` / `Cmd+Opt+Down` (or reset to alphabetical), and toggle individual providers in Raycast Extension Preferences.

## Local Installation in Raycast

> **macOS only:** Provider discovery and credential lookup rely on macOS binary paths and macOS Keychain.

```bash
npm install
npm run dev
```

Running `npm run dev` once registers the extension in Raycast. After Raycast loads it, you can stop `npm run dev` (or run `npm run build` for a production bundle), and the extension stays available under **Check Agent Usage**.
