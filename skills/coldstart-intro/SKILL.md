---
name: coldstart-intro
description: Control and replay the local zero-ASAR 2K 60fps interactive cold-start cinematic intro inside Antigravity (replay on demand, inspect status/CDP readiness, enable or pause auto-play on next cold launch). Use when the user asks to replay, test, check, pause, or resume the Antigravity cold-start animation.
---

# AGY Cold-Start Intro (`agy-coldstart-intro`)

This native Antigravity plugin delivers the 2K (`2560×1440`) 60fps six-act interactive cold-start sequence over the real Antigravity window using a zero-ASAR CDP isolated `<iframe>` overlay.

## Available MCP Tools (`agy-coldstart-intro_coldstart`)

- `coldstart_status` — Inspect CDP availability (`DevToolsActivePort`), auto-play toggle state, last played Antigravity launch GUID, and bundled 2K 60fps asset health.
- `coldstart_replay` — Immediately launch the full 2K 60fps interactive intro right inside the active Antigravity window (press `Esc` or click `SKIP` at any time to dismiss immediately).
- `coldstart_set_enabled` — Enable or pause automatic playback on future Antigravity cold starts (`enabled: true | false`) without disabling the plugin itself.

## Guardrails

- Never modifies `app.asar`, `config.json`, or any other plugin's DOM/state (fully isolated top-level `<iframe>` removed completely on finish/skip).
- Plays at most once per Antigravity process launch (tracked via `DevToolsActivePort` browser GUID).
- Requires Antigravity to be launched with `--remote-debugging-port=0` (already configured on desktop/Start Menu shortcuts alongside `context-viewer`).
