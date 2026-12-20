// Headless Chromium, bundled plugin and in-memory vault. The host closes before dispatching an action.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { serveVault } from './vault-route.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const recipe = JSON.parse(read('../spaces/forsion-video-studio/space.json')).layout;
const file = 'Videos/demo/episode-2.12.fvs.md';
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/vault/')) return serveVault(page, route, decodeURIComponent(url.pathname.slice(7)));
    if (['/host.html', '/host.js'].includes(url.pathname)) return route.fulfill({ path: new URL('./host' + url.pathname, import.meta.url).pathname });
    return route.abort();
  });
  await page.goto('http://fvs.test/host.html');
  await page.evaluate(([path, text, src, layout]) => {
    HOST.files.set(path, text);
    HOST.files.set('Videos/demo/media/unused.png', new Uint8Array([0]));
    HOST.ctx.saveData({ trusted: [path], last: null });
    HOST.enableChat();
    HOST.ctx.ui = { ...HOST.ctx.ui, icon() {}, contextMenu(...args) {
      window.menu = { items: args.at(-2), close: args.at(-1).onClose };
      return window.menu.close;
    } };
    HOST.load(src);
    HOST.space(null, layout);
  }, [file, read('../examples/episode-2.12/episode-2.12.fvs.md'), read('../main.js'), recipe]);
  const project = page.locator('.fvs-launch-row').first();
  await project.click({ button: 'right' });
  assert.ok(await page.evaluate(() => window.menu.items.some(i => i.danger)));
  const reveal = () => page.evaluate(() => {
    const action = window.menu.items.find(i => i.icon === 'folder');
    window.menu.close();
    action.run();
    return HOST.calls.reveal;
  });
  await page.locator('.fvs-launch-search input').dispatchEvent('input');
  assert.deepEqual(await reveal(), [file], 'refreshing a row preserves its project action');
  await project.locator('.fvs-launch-open').click();
  const clip = page.locator('.host-bottom .fvs-clip[data-id="years"]');
  await clip.waitFor();
  await page.locator('.fvs-bin-item[data-rel="media/unused.png"]').click({ button: 'right' });
  assert.ok(await page.evaluate(() => window.menu.items.some(i => i.danger && !i.disabled)));
  assert.deepEqual(await reveal(), [file, 'Videos/demo/media/unused.png']);
  const time = () => page.locator('.fvs-time').first().textContent();
  const before = await time();
  await clip.click({ button: 'right', position: { x: 8, y: 10 } });
  assert.equal(await time(), before);
  const quotes = await page.evaluate(() => {
    const action = window.menu.items.find(i => i.icon === 'cite');
    window.menu.close();
    action.run();
    return HOST.calls.chatQuote;
  });
  assert.deepEqual(quotes, ['episode-2.12.fvs.md › ## years · 多年来 › 14.40–17.60s']);
  // Hold the second project's asynchronous scan and try to delete through the first project's stale menu.
  await page.locator('.fvs-bin-item[data-rel="media/unused.png"]').click({ button: 'right' });
  await page.evaluate(path => {
    const next = 'Videos/other/story.fvs.md';
    HOST.files.set(next, HOST.text(path));
    HOST.ctx.saveData({ ...HOST.data, trusted: [path, next] });
    HOST.ctx.app.listFiles = () => new Promise(() => {});
    const box = document.body.appendChild(document.createElement('div'));
    HOST.reg.views.find(v => v.id === 'studio').mount(box, {
      surface: 'main', getParams: () => ({ filePath: next }), setParams() {}, onParamsChanged: () => () => {}, showInMainPanel() {},
    });
  }, file);
  await page.locator('.fvs-bin-item[data-rel="media/unused.png"]').waitFor({ state: 'detached' });
  await page.evaluate(() => { window.menu.close(); window.menu.items.find(i => i.danger).run(); });
  assert.deepEqual(await page.evaluate(() => HOST.calls.trash), []);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
