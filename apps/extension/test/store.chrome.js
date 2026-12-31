// Check the verified archive in a fresh, offline Chrome profile. Never start a device link.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require(resolve(process.env.WIKIMF_NODE_MODULES ||
  resolve(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules'), 'playwright'));
const root = fileURLToPath(new URL('../', import.meta.url));
const { version } = require('../package.json');
const zip = join(root, 'dist-store', 'wikimf-chrome-' + version + '.zip');
execFileSync('python', [join(root, 'package_store.py'), '--check', zip], { stdio: 'inherit' });
await mkdir(join(root, '.browser-tests'), { recursive: true });
const tmp = await mkdtemp(join(root, '.browser-tests/store-'));
const path = join(tmp, 'extension');
execFileSync('python', ['-m', 'zipfile', '-e', zip, path]);
const context = await chromium.launchPersistentContext(join(tmp, 'profile'), {
  executablePath: process.env.WIKIMF_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true, offline: true, ignoreDefaultArgs: ['--disable-extensions'],
  args: ['--enable-unsafe-extension-debugging', '--host-resolver-rules=MAP * ~NOTFOUND'],
});
try {
  const cdp = await context.browser().newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path });
  const popup = await context.newPage();
  await popup.goto('chrome-extension://' + id + '/popup.html');
  const home = 'https://wikimf.yurufuwasystem.dev';
  await popup.waitForFunction(() => document.getElementById('dashboard').hasAttribute('href'));
  assert.equal(await popup.locator('#dashboard').getAttribute('href'), home + '/app');
  const state = await popup.evaluate(async () => {
    const config = await import('./config.js');
    const status = await chrome.runtime.sendMessage({ type: 'status' });
    return { version: chrome.runtime.getManifest().version, api: config.API_ORIGIN,
      dashboard: config.DASHBOARD_ORIGIN, linked: status.linked, recording: status.recording,
      enabled: status.recording_enabled, queued: status.queued };
  });
  assert.deepEqual(state, { version, api: home, dashboard: home, linked: false, recording: false, enabled: false, queued: 0 });
  assert.ok(await popup.locator('#pair').isVisible());
  assert.ok(await popup.locator('#recording').isHidden());
  console.log('Offline Chrome Web Store smoke passed', version);
} finally {
  await context.close();
}
