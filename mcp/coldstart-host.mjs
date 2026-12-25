#!/usr/bin/env node
/**
 * Native Zero-ASAR Antigravity Cold-Start Intro MCP Stdio Host
 * - Supports both Content-Length framed and newline-delimited JSON-RPC stdio
 * - Auto-launched by Antigravity when plugin is enabled via mcp_config.json
 * - Detects a fresh Antigravity cold start via DevToolsActivePort browser GUID
 *   and displays the 2K 60fps six-act intro once per launch inside an isolated iframe
 * - Cleanly shuts down when stdin closes (plugin disabled or Antigravity exits)
 */

import {
  checkBundledAssets,
  closeActiveMediaServer,
  launchOverlayInAntigravity,
  readDevToolsInfo,
  readState,
  writeState
} from './cdp-overlay.mjs';

const SERVER_INFO = { name: 'agy-coldstart-intro', version: '1.0.0' };
const PROTOCOL_VERSION = '2024-11-05';

const TOOLS = [
  {
    name: 'coldstart_status',
    description: 'Inspect the zero-ASAR 2K 60fps cold-start intro plugin status, CDP readiness, auto-play setting, last launch GUID, and bundled asset integrity.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'coldstart_replay',
    description: 'Immediately play the 2K 60fps six-act interactive cold-start intro inside the active Antigravity window. Press ESC or click SKIP anytime to exit immediately.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'coldstart_set_enabled',
    description: 'Enable or pause automatic cold-start intro playback on future Antigravity launches without uninstalling the plugin.',
    inputSchema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean', description: 'true to auto-play on each cold start, false to pause auto-play.' }
      },
      required: ['enabled'],
      additionalProperties: false
    }
  }
];

function sendMessage(msg, useContentLength) {
  const body = JSON.stringify(msg);
  if (useContentLength) {
    const header = `Content-Length: ${Buffer.byteLength(body, 'utf8')}\r\n\r\n`;
    process.stdout.write(header + body);
  } else {
    process.stdout.write(`${body}\n`);
  }
}

async function handleToolCall(name, args) {
  if (name === 'coldstart_status') {
    const state = readState();
    const dtp = readDevToolsInfo();
    const assets = checkBundledAssets();
    const data = {
      plugin: SERVER_INFO,
      autoPlayEnabled: state.autoPlayEnabled,
      playCount: state.playCount,
      lastPlayedAt: state.lastPlayedAt,
      lastBrowserGuid: state.lastBrowserGuid,
      currentDevTools: dtp ? { port: dtp.port, browserPath: dtp.browserPath } : null,
      assets
    };
    return {
      content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
      structuredContent: data,
      isError: false
    };
  }

  if (name === 'coldstart_replay') {
    const res = await launchOverlayInAntigravity({ force: true });
    return {
      content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
      structuredContent: res,
      isError: !res.ok
    };
  }

  if (name === 'coldstart_set_enabled') {
    const enabled = Boolean(args?.enabled);
    const updated = writeState({ autoPlayEnabled: enabled });
    const data = {
      ok: true,
      autoPlayEnabled: updated.autoPlayEnabled,
      message: enabled ? 'Cold-start auto-play enabled.' : 'Cold-start auto-play paused.'
    };
    return {
      content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
      structuredContent: data,
      isError: false
    };
  }

  return {
    content: [{ type: 'text', text: `Unknown tool: ${name}` }],
    isError: true
  };
}

async function handleRequest(req, useContentLength) {
  const { id, method, params } = req || {};
  if (!method) return;

  try {
    if (method === 'initialize') {
      sendMessage({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO
        }
      }, useContentLength);
      return;
    }

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return;
    }

    if (method === 'ping') {
      sendMessage({ jsonrpc: '2.0', id, result: {} }, useContentLength);
      return;
    }

    if (method === 'tools/list') {
      sendMessage({ jsonrpc: '2.0', id, result: { tools: TOOLS } }, useContentLength);
      return;
    }

    if (method === 'tools/call') {
      const result = await handleToolCall(params?.name, params?.arguments || {});
      sendMessage({ jsonrpc: '2.0', id, result }, useContentLength);
      return;
    }

    if (id !== undefined) {
      sendMessage({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` }
      }, useContentLength);
    }
  } catch (err) {
    if (id !== undefined) {
      sendMessage({
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: err?.message || 'Internal error' }
      }, useContentLength);
    }
  }
}

// Auto-trigger once per genuine cold start (new DevToolsActivePort browser GUID)
async function tryAutoColdStart() {
  const maxAttempts = 24;
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const state = readState();
      if (!state.autoPlayEnabled) return;
      const dtp = readDevToolsInfo();
      if (!dtp) {
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      if (state.lastBrowserGuid && state.lastBrowserGuid === dtp.browserPath) {
        return;
      }
      const res = await launchOverlayInAntigravity({ force: false });
      if (res.ok || res.reason === 'ALREADY_PLAYED_THIS_LAUNCH' || res.reason === 'AUTOPLAY_PAUSED') {
        return;
      }
    } catch {
      // Retry while Electron workbench finishes settling
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

let buffer = Buffer.alloc(0);

function processBuffer() {
  while (buffer.length > 0) {
    const preview = buffer.slice(0, Math.min(buffer.length, 64)).toString('utf8');
    if (/^Content-Length:/i.test(preview)) {
      const sepIdx = buffer.indexOf('\r\n\r\n');
      if (sepIdx === -1) return;
      const header = buffer.slice(0, sepIdx).toString('utf8');
      const lenMatch = header.match(/Content-Length:\s*(\d+)/i);
      if (!lenMatch) {
        buffer = buffer.slice(sepIdx + 4);
        continue;
      }
      const bodyLen = Number.parseInt(lenMatch[1], 10);
      const totalLen = sepIdx + 4 + bodyLen;
      if (buffer.length < totalLen) return;
      const bodyText = buffer.slice(sepIdx + 4, totalLen).toString('utf8');
      buffer = buffer.slice(totalLen);
      try {
        void handleRequest(JSON.parse(bodyText), true);
      } catch (err) {
        process.stderr.write(`[agy-coldstart-intro] parse error: ${err.message}\n`);
      }
    } else {
      const nlIdx = buffer.indexOf('\n');
      if (nlIdx === -1) return;
      const line = buffer.slice(0, nlIdx).toString('utf8').trim();
      buffer = buffer.slice(nlIdx + 1);
      if (!line) continue;
      try {
        void handleRequest(JSON.parse(line), false);
      } catch (err) {
        process.stderr.write(`[agy-coldstart-intro] parse error: ${err.message}\n`);
      }
    }
  }
}

process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  processBuffer();
});

process.stdin.on('error', (err) => {
  process.stderr.write(`[agy-coldstart-intro] stdin error: ${err.message}\n`);
});

function shutdown() {
  closeActiveMediaServer();
  process.exit(0);
}

process.stdin.on('end', shutdown);
process.stdin.on('close', shutdown);
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

setTimeout(() => {
  void tryAutoColdStart();
}, 400).unref?.();
