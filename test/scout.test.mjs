import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { demoWindow, inside, moments, repeatedRanges, sourceWindows } from '../src/cli/scout.js';
import { scoutEvidence } from '../scripts/lib/scout-evidence.mjs';
import { parseProject } from '../src/lib/project.js';

const solid = n => Buffer.alloc(144 * 90 * 3, n);

test('a demo follows the last held result, dropping setup, a flash, long idle time and a reset', () => {
  const opening = solid(245), setup = solid(20), result = solid(140);
  const frames = [...Array(8).fill(opening), ...Array(16).fill(setup), ...Array(28).fill(result),
    solid(0), result, ...Array(8).fill(opening)];
  assert.deepEqual(demoWindow(frames, .25, frames.length / 4, 4.5), { start: 3, at: 6, end: 7.5, returns: false });
  assert.equal(demoWindow([opening, setup, ...Array(8).fill(opening)], .25, 2.5, 3), undefined);
  assert.equal(demoWindow([opening, setup, setup, ...Array(8).fill(opening)], .25, 2.75, 3)?.returns, true);
  assert.equal(demoWindow(Array(50).fill(opening), .25, 12.5, 5), undefined);
  assert.equal(demoWindow([opening], .25, .04, 10), undefined);
  assert.equal(demoWindow(frames, 5, frames.length * 5, 2), undefined);
});

test('a demo includes a held local change and leaves a truncated last transition out', () => {
  const start = solid(235), panel = Buffer.from(start);
  for (let y = 40; y < 57; y++) panel.fill(45, (144 * y + 4) * 3, (144 * y + 22) * 3);
  const frames = [...Array(5).fill(start), ...Array(6).fill(panel), solid(5), solid(5)];
  assert.deepEqual(demoWindow(frames, .25, 3.2, 7), { start: 0, at: 1.25, end: 2.75, returns: false });
});

test('quiet footage has context, a single flash loses to the held result and small controls get a crop', () => {
  const quiet = solid(245);
  assert.deepEqual(moments([quiet]).map(m => m.index), [0]);
  assert.deepEqual(moments(Array(60).fill(quiet)).map(m => m.index), [0, 59]);
  const menu = Buffer.from(quiet);
  for (let y = 52; y < 62; y++) menu.fill(40, (144 * y + 114) * 3, (144 * y + 126) * 3);
  const input = [...Array(27).fill(quiet), solid(0), ...Array(33).fill(quiet), ...Array(19).fill(menu)];
  const result = moments(input);
  const full = result.filter(m => !m.point).map(m => m.index);
  assert.ok(!full.includes(27));
  assert.ok(full.includes(61) && full.at(-1) === 79);
  const zoom = result.find(m => m.index === 61 && m.point);
  assert.ok(zoom.point[0] > .65 && zoom.point[1] > .4);
});

test('sampling stays bounded, chronological and includes late changes', () => {
  const input = Array.from({ length: 720 }, (_, i) => solid(Math.floor(i / 7) % 2 ? 45 : 230));
  const result = moments(input);
  const full = result.filter(m => !m.point).map(m => m.index);
  assert.ok(result.length <= 24);
  assert.deepEqual(full, [...new Set(full)].sort((a, b) => a - b));
  assert.ok(full[0] === 0 && full.at(-1) === 719 && full.some(n => n > 620 && n < 719));
});

const fence = '```';
function scene(id, at, dur, trim = 0, attrs = '', src = 'demo.mp4') {
  return ['## ' + id, fence + 'fvs', JSON.stringify({ length: dur, in: trim }), fence, fence + 'html',
    '<video src="' + src + '" data-clip-in="' + at + '" ' + attrs + '></video>', fence, ''].join('\n');
}
function project(...scenes) {
  return [fence + 'fvs', '{"fvs":1,"title":"Demo","fps":30,"width":320,"height":180}', fence, ...scenes].join('\n');
}

test('repeat warnings use source time and trim after splits, excluding loops and touching endpoints', () => {
  const p = parseProject(project(scene('title', 1, 3, 2), scene('cut', 1, 2, 5), scene('elsewhere', 4, 2, 0, '', 'other.mp4'),
    scene('cycle', 3, 5, 0, 'loop'), scene('short', 7.75, 1)));
  assert.equal(sourceWindows(p).length, 4);
  assert.deepEqual(repeatedRanges(sourceWindows(p)), []);
  const q = parseProject(project(scene('one', 0, 4), scene('two', 3, 2, .5, '', './demo.mp4')));
  assert.deepEqual(repeatedRanges(sourceWindows(q)), [{ src: 'demo.mp4', first: 'one', second: 'two', start: 3.5, end: 4 }]);
  const alias = parseProject(project(scene('one', 0, 2, 0, '', 'media/./demo.mp4'), scene('two', 1, 2, 0, '', 'media/demo.mp4')));
  assert.equal(repeatedRanges(sourceWindows(alias)).length, 1);
});

test('selected frames stay inside the exclusive cut and include the last available picture', () => {
  const pts = Array.from({ length: 25 }, (_, i) => i / 25);
  assert.equal(inside(pts, 0, .4, .364), .36);
  assert.equal(inside(pts, .96, 1, .998), .96);
  assert.equal(inside([0, .1, .36, .45, .98], .12, .45, .14), .36);
  assert.equal(inside([0, .1, .5], .12, .45, .38), .1);
  assert.equal(inside(pts, 5 / 30, 6 / 30, .19), .16);
  assert.throws(() => inside([.5], .12, .45, .38));
});

test('scout receipts require successful generation and later viewing of the same sheet and intervals', () => {
  const sheet = '/tmp/fvs-scout-abc/sheet-1.png';
  const ev = {
    tools: [{ id: 'c', name: 'run_bash', args: 'node ../.fvs-tools/fvs.mjs scout media/*.mp4', order: 0 },
      { id: 'i', name: 'view_image', args: JSON.stringify({ path: sheet }), order: 2 }],
    results: [{ id: 'c', order: 1, result: 'stdout:\nmedia/demo.mp4 · full · 3 s · sampling step 0.25 s · source frames: 0 1\nshot · media/demo.mp4 · source 1–2.5 s\nView ' + sheet },
      { id: 'i', order: 3, result: 'Loaded image ' + sheet }],
  };
  const seen = scoutEvidence(ev);
  assert.equal(seen.count, 1);
  assert.ok(seen.sources.has('media/demo.mp4'));
  assert.equal(seen.demos.size, 0);
  const demo = structuredClone(ev);
  demo.results[0].result = 'media/test.mp4 · full · demo candidate 1–3 s · picture settles near 2 s.\nView ' + sheet;
  assert.ok(scoutEvidence(demo).demos.has('media/test.mp4'));
  assert.equal(scoutEvidence(demo).sources.size, 0);
  for (const original of [ev, demo]) {
    const partial = structuredClone(original);
    partial.results[0].result = original.results[0].result.replace(' · full · ', ' · range 1–3 s · ');
    const checked = scoutEvidence(partial);
    assert.equal(checked.sources.size + checked.demos.size, 0);
  }
  demo.tools[1].order = 0;
  assert.equal(scoutEvidence(demo).demos.size, 0);
  assert.ok(seen.has({ id: 'shot', src: 'media/demo.mp4', start: 1, end: 2.5 }));
  assert.ok(!seen.has({ id: 'shot', src: 'media/demo.mp4', start: 1.1, end: 2.5 }));
  assert.ok(!seen.has({ id: 'shot', src: 'media/demo.mp4', start: 1.0004, end: 2.5 }));
  for (const r of ev.results) {
    r.isError = true;
    assert.equal(scoutEvidence(ev).count, 0);
    r.isError = false;
  }
  ev.tools[1].args = JSON.stringify({ path: sheet + 'other' });
  assert.equal(scoutEvidence(ev).count, 0);
});

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(root, 'tools/fvs.mjs');
const ff = process.env.FFMPEG || 'ffmpeg';
const skip = [ff, process.env.FFPROBE || 'ffprobe'].some(cmd => spawnSync(cmd, ['-version']).status !== 0);
test('scout inspects real local footage and selected windows without overwriting sheets or the project', { skip }, t => {
  const cwd = mkdtempSync(join(tmpdir(), 'fvs-scout-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', env: { ...process.env, TMPDIR: cwd, TEMP: cwd, TMP: cwd } });
  assert.equal(spawnSync(ff, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=3', '-c:v', 'libx264', 'demo.mp4'], { cwd }).status, 0);
  const text = project(scene('one', 0, 1.5), scene('two', .75, 1.25, .25));
  const file = join(cwd, 'test.fvs.md');
  writeFileSync(file, text);
  const check = run('check', 'test.fvs.md');
  assert.equal(check.status, 0);
  assert.match(check.stderr, /Repeated source range.*1\.000–1\.500/);
  const a = run('scout', 'demo.mp4', '--from', '1', '--to', '2.5');
  if (/needs a browser driver|Could not start a Chromium/.test(a.stderr)) return t.skip('needs Chromium and Playwright');
  const b = run('scout', 'test.fvs.md');
  for (const run of [a, b]) assert.equal(run.status, 0, run.stderr);
  assert.match(a.stdout, /source frames: 1 /);
  assert.match(b.stdout, /two · demo.mp4 · source 1–2.25/);
  writeFileSync(join(cwd, 'last.fvs.md'), project(scene('last', 2.96, .04)));
  const tail = run('scout', 'last.fvs.md');
  assert.equal(tail.status, 0, tail.stderr);
  writeFileSync(join(cwd, 'short.fvs.md'), project(scene('short', 5 / 30, 1 / 30)));
  const short = run('scout', 'short.fvs.md');
  assert.equal(short.status, 0, short.stderr);
  assert.match(short.stdout, /source 0.1666666666/);
  writeFileSync(join(cwd, 'loop.fvs.md'), project(scene('loop', 0, 1, 0, 'loop')));
  assert.notEqual(run('scout', 'loop.fvs.md').status, 0);
  const paths = [a, b].map(r => r.stdout.match(/^View (.*\.png)$/m)[1]);
  assert.notEqual(paths[0], paths[1]);
  for (const path of paths) assert.equal(readFileSync(path).toString('ascii', 1, 4), 'PNG');
  assert.equal(readFileSync(file, 'utf8'), text);
  assert.notEqual(run('scout', 'demo.mp4', '--from', '2', '--to', '4').status, 0);
  assert.notEqual(run('scout', '../demo.mp4').status, 0);
  assert.notEqual(run('scout', 'demo.mp4', '--demo', '0').status, 0);
  assert.notEqual(run('scout', 'test.fvs.md', '--demo', '6').status, 0);
  const edit = spawnSync(ff, ['-v', 'error', '-f', 'lavfi', '-i', 'color=white:s=320x180:r=25:d=4',
    '-vf', "drawbox=x=40:y=50:w=40:h=55:c=black:t=fill:enable='gte(t,2)'", '-c:v', 'libx264', 'held.mp4'], { cwd });
  assert.equal(edit.status, 0);
  const demo = run('scout', 'held.mp4', '--from', '1', '--demo', '2.25');
  assert.equal(demo.status, 0, demo.stderr);
  assert.match(demo.stdout, /held.mp4 · range 1–4 s · demo candidate 1–2.75 s · picture settles near 2 s · 320×180/);
  assert.equal(demo.stdout.match(/^View /gm).length, 2);
});
