#!/usr/bin/env node
import {
  checkBundledAssets,
  closeActiveMediaServer,
  launchOverlayInAntigravity,
  readDevToolsInfo,
  readState,
  writeState
} from './cdp-overlay.mjs';

const cmd = (process.argv[2] || 'status').toLowerCase();

if (cmd === 'status') {
  console.log(JSON.stringify({
    state: readState(),
    devTools: readDevToolsInfo(),
    assets: checkBundledAssets()
  }, null, 2));
} else if (cmd === 'seed-current') {
  const dtp = readDevToolsInfo();
  if (!dtp) {
    console.error('DevToolsActivePort not found.');
    process.exit(1);
  }
  const updated = writeState({ lastBrowserGuid: dtp.browserPath });
  console.log(JSON.stringify({ ok: true, seeded: updated.lastBrowserGuid }, null, 2));
} else if (cmd === 'pause') {
  console.log(JSON.stringify(writeState({ autoPlayEnabled: false }), null, 2));
} else if (cmd === 'enable') {
  console.log(JSON.stringify(writeState({ autoPlayEnabled: true }), null, 2));
} else if (cmd === 'replay') {
  const res = await launchOverlayInAntigravity({ force: true });
  console.log(JSON.stringify(res, null, 2));
  if (res.ok) {
    // Keep media server alive until the user finishes or skips (max 5 min)
    await new Promise((r) => setTimeout(r, 300000));
  }
  closeActiveMediaServer();
} else {
  console.log('Usage: node cli.mjs <status|replay|seed-current|enable|pause>');
}
