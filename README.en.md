# AGY Cold-Start Intro (2K 60fps)

**English** | [简体中文](README.md)

A **zero-ASAR native CDP 2K (`2560×1440`) true 60fps six-act interactive cold-start cinematic intro plugin** for Google Antigravity.

## Highlights

- **100% Zero-ASAR & Conflict-Free**: Never touches `app.asar`, `config.json`, or React `#root`. Runs inside an isolated top-level `<iframe>` backed by an ephemeral loopback media server, coexisting cleanly with `AGY-Context (context-viewer)`.
- **Zero Idle Footprint**: Automatically turns the iframe surface transparent before the Act 6 starlight bloom so the real Antigravity workspace emerges seamlessly behind the animation, then removes the iframe and closes the ephemeral HTTP port immediately on finish or `ESC`.
- **Six-Act Two-Stage 2K 60fps Experience**:
  1. **Act 0 — Infinite Slow Lunar Stroll**: Real-time WebGL 3D perspective scrolling lunar plain + native 2K painterly rock fly-past + unhurried low-G step gait (~1.75s/step) while the distant spire and ringed planet stay locked at monumental distance.
  2. **Click #1 → Act 1 — High-Speed Approach (`2.33s` 2K 60fps)**: Cinema S-curve speed ramp (ease-in → supersonic rush → soft brake) with zero-blink handoff to the 45m ice-blue gate.
  3. **Act 2 — 3D Look-Up Gaze & Rhine Verification Ring**: Move cursor upward, drag up, or scroll up to pitch the 3D camera toward the towering monolith (`PITCH` telemetry rail), paired with an all-English Rhine Lab verification dial.
  4. **Click #2 → Acts 3 & 4 — Orbital Ascent & Double Doors**: 1.5s radial latch verification → 1.75s 60fps vertical warp shaft → heavy metallic double doors sliding open.
  5. **Acts 5 & 6 — One-Take Turnaround & Starlight Reveal**: `5.97s` 2K 60fps corridor push-in and turnaround → slender cinematic title **「欢迎来到反重力」** with gentle voiceover → golden starlight reveal straight into your live Antigravity workspace.

## Requirements

- **Node.js ≥ 22.4** (uses built-in `WebSocket`, zero npm dependencies)
- Antigravity launched with `--remote-debugging-port=0`

## Installation

- **Windows**: Run `install.bat`
- **macOS / Linux**: Run `bash install.sh`
- **Manual**: Copy this repository folder into `~/.gemini/config/plugins/agy-coldstart-intro` (`%USERPROFILE%\.gemini\config\plugins\agy-coldstart-intro` on Windows).

## Controls & MCP Tools

- Press `ESC` or click `SKIP` at any time to dismiss immediately.
- Exposed MCP tools (`agy-coldstart-intro_coldstart`):
  - `coldstart_replay` — Replay the 2K 60fps intro live inside the active Antigravity window.
  - `coldstart_status` — Inspect CDP readiness, auto-play status, and bundled asset health.
  - `coldstart_set_enabled` — Pause or resume auto-play on future cold starts.
- CLI: `node mcp/cli.mjs <status|replay|enable|pause>`
