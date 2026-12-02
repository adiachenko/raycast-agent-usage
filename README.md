# Agent Usage (Raycast Extension)

Personal Raycast extension to view remaining AI agent usage at a glance.

## What It Shows

For every enabled provider, the command displays:

- **Session limit** (`% left` and countdown until reset, when applicable)
- **Weekly limit** (`% left` and countdown until reset, when applicable)

Data refreshes on demand when you open the command and is cached per provider for **1 minute**. Press `Cmd+R` to force a fresh check.

## Supported Providers

- **ChatGPT**: Uses your existing ChatGPT/Codex CLI sign-in.
- **Antigravity**: Shows usage for the `Gemini Models` group via your `agy` CLI sign-in.
- **Grok**: Shows the shared weekly xAI usage pool via your `grok` CLI sign-in.
- **Claude**: Shows session and weekly usage via your Claude Code sign-in.

Toggle individual providers in Raycast Extension Preferences (`Cmd+,` inside the command).

## Local Installation in Raycast

```bash
npm install
npm run dev
```

Running `npm run dev` once registers the extension in Raycast. After Raycast loads it, you can stop `npm run dev` (or run `npm run build` for a production bundle), and the extension stays available in Raycast under **Check Agent Usage**.
