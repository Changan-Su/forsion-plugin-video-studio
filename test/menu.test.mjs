import test from 'node:test';
import assert from 'node:assert/strict';
import { openMenu, closeLayer } from '../src/ui/menu.js';

function fixture() {
  const anchor = { isConnected: true, setAttribute(k, v) { this[k] = v; } };
  const ui = { icon() {}, contextMenu(...args) {
    this.args = args;
    this.rows = args.at(-2);
    this.close = args.at(-1).onClose;
    return () => { this.dismissed = true; };
  } };
  return { ui, anchor };
}

test('project menu preserves the anchor, groups, disabled hint and danger flag', () => {
  const { ui, anchor } = fixture();
  openMenu(anchor, [{ label: 'Rename', icon: 'Pencil' }, '-', { label: 'Delete', danger: true, disabled: true, hint: 'In use' }],
    { ui, label: 'Project', align: 'end' });
  assert.deepEqual(ui.args[0], { anchor, align: 'end' });
  assert.deepEqual(ui.rows[0], { section: 'Project' });
  assert.equal(ui.rows[1].icon, 'edit');
  assert.deepEqual(ui.rows[2], { separator: true });
  assert.equal(ui.rows[3].danger, true);
  assert.match(ui.rows[3].label, /In use/);
  ui.rows[3].run();
  closeLayer();
  assert.equal(anchor['aria-expanded'], 'false');
  assert.equal(ui.dismissed, true);
});

test('timeline actions keep pointer coordinates, reject changed targets and run once after host close', () => {
  for (const mode of ['pick', 'cancel', 'replaced', 'unmounted']) {
    const { ui, anchor } = fixture();
    let calls = 0;
    openMenu(anchor, [{ label: 'Quote', run() { calls++; } }], {
      ui, at: { x: 106, y: 212 }, valid: () => anchor.isConnected && mode !== 'replaced',
    });
    assert.deepEqual(ui.args.slice(0, 2), [106, 212]);
    if (mode === 'cancel') closeLayer();
    if (mode === 'unmounted') anchor.isConnected = false;
    ui.close();
    ui.rows[0].run();
    ui.rows[0].run();
    assert.equal(calls, mode === 'pick' ? 1 : 0);
  }
});
