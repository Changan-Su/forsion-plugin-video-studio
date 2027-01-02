import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, symlinkSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { compileCuts, timeline, mediaProbe } from '../src/cli/cuts.js';
import { parseProject, splitScene } from '../src/lib/project.js';
import { audioSegments } from '../src/lib/compile.js';
import { videos } from '../src/lib/html.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const clip = { src: 'one.mp4', from: 1, to: 2 };
const probe = () => ({ width: 320, height: 180, video: 5, audio: 5 });
const compile = data => compileCuts({ clips: [clip], ...data }, probe);
const jy = data => timeline(compile(data), probe, true);

test('consecutive boundaries at 30 fps stay identical after conversion to microseconds', () => {
  const n = 3000;
  const r = jy({ clips: Array.from({ length: n }, () => ({ ...clip, to: 1 + 1 / 30, caption: '测试' })) });
  assert.deepEqual(r.assets, [{ id: 'v1', path: 'one.mp4' }]);
  let end = 0;
  for (const [i, c] of r.main.entries()) {
    assert.equal(c.source_start_us, 1e6);
    assert.equal(c.target_start_us, end);
    assert.equal(c.duration_us, r.captions[i].duration_us);
    assert.equal(c.target_start_us, r.captions[i].target_start_us);
    end += c.duration_us;
  }
  assert.equal(end, 100e6);
});

test('bad ranges, typos, invalid audio and captions fail before a draft can be produced', () => {
  for (const patch of [{ to: 5.1 }, { to: 1.001 }, { from: -1 }, { to: '2' }, { mute: 'false' },
    { in: 2 }, { gain: NaN }, { caption: ' ' }, { to: null }]) {
    assert.throws(() => compile({ clips: [{ ...clip, ...patch }] }));
  }
  const c = { start: 0, end: .6, text: 'first' };
  assert.throws(() => compile({ captions: [c, { ...c, start: .5, end: .9 }] }), /overlapping/);
  assert.throws(() => compile({ captions: [{ ...c, end: 2 }] }), /inside/);
  assert.throws(() => compile({ audio: [{ src: 'voice.wav', in: 4, dur: 2 }] }), /audio 1/);
  for (const audio of [{ at: .9999999 }, { dur: .0000001 }, { in: 4.9999999 }]) {
    assert.throws(() => compile({ audio: [{ src: 'voice.wav', ...audio }] }), /microsecond/);
  }
  assert.throws(() => compile({ fps: Infinity }), /fps/);
  assert.throws(() => compile({ width: 0 }), /width/);
  assert.throws(() => compile({ clips: [] }), /one clip/);
});

test('a separate audio track is preserved in the timeline and cannot disappear in a Jianying plan', () => {
  const c = compile({ audio: [{ src: 'voice.wav', at: .25, in: 2, dur: 1, mute: true }] });
  assert.deepEqual(timeline(c, probe).audio, [{ src: 'voice.wav', target_start_us: 250000, source_start_us: 2000000, duration_us: 750000, volume: 0 }]);
  assert.throws(() => timeline(c, probe, true), /separate audio/);
  assert.throws(() => jy({ width: 720, height: 1280 }), /aspect ratio/);
  assert.throws(() => jy({ title: 'NUL' }), /name/);
  assert.throws(() => jy({ fps: 29.97 }), /fps/);
  assert.throws(() => jy({ clips: [{ ...clip, gain: 7 }] }), /volume/);
  const m = jy({ clips: [{ ...clip, gain: -6 }, { ...clip, mute: true }] }).main;
  assert.ok(Math.abs(m[0].volume - .5012) < .0001);
  assert.equal(m[1].volume, 0);
});

test('source paths cannot leave the project or request network resources', t => {
  const folder = mkdtempSync(join(tmpdir(), 'fvs-paths-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const read = mediaProbe(folder);
  for (const src of ['../out.mp4', '/usr/test.mp4', 'C:/test.mp4', 'https://example.org/a.mp4', '\\\\host\\path.mp4', 'a\nb.mp4', 'a.m3u8']) {
    assert.throws(() => read(src), /relative media/);
  }
  if (process.platform !== 'win32') {
    symlinkSync(join(root, 'package.json'), join(folder, 'external.mp4'));
    assert.throws(() => read('external.mp4'), /Not a project file/);
  }
});

const ffmpeg = process.env.FFMPEG || 'ffmpeg';
const skip = ![ffmpeg, process.env.FFPROBE || 'ffprobe'].every(bin => spawnSync(bin, ['-version']).status === 0);
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'fvs-cuts-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const input = '实拍 01.mp4';
  const ff = (...args) => {
    const r = spawnSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=3',
      ...args], { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  const run = (...args) => spawnSync(process.execPath, [join(root, 'tools/fvs.mjs'), ...args], { cwd, encoding: 'utf8' });
  const ok = (...args) => { const r = run(...args); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  ff('-f', 'lavfi', '-i', 'sine=frequency=480:d=3', '-af', "volume=enable='between(t,1,2)':volume=0", '-c:v', 'libx264', '-c:a', 'aac', input);
  return { cwd, input, run, ok, ff };
}

test('built CLI round-trips a real cut through an editor split and never overwrites existing files', { skip }, t => {
  const { cwd, input, run, ok } = fixture(t);
  const list = { title: '演示', clips: [{ src: input, from: .2, to: 1.2, caption: '标题' }, { src: input, from: 2, to: 3, mute: true }] };
  const write = plan => writeFileSync(join(cwd, 'shots.json'), JSON.stringify(plan));
  write(list);
  ok('cuts', 'shots.json', '--format', 'fvs', '--out', 'new.fvs.md');
  const text = readFileSync(join(cwd, 'new.fvs.md'), 'utf8');
  const p = parseProject(text);
  assert.deepEqual(p.errors, []);
  assert.equal(p.length, 2);
  assert.equal(p.captions[0].text, '标题');
  assert.equal(videos(p.scenes[1].html)[0].muted, true);
  assert.equal(audioSegments(p).length, 1);
  assert.equal(audioSegments(p)[0].in, .2);
  const edit = splitScene(text, 'shot1', .5, 'rest');
  writeFileSync(join(cwd, 'edit.fvs.md'), edit);
  const j = JSON.parse(ok('cuts', 'edit.fvs.md', '--format', 'jianying'));
  assert.deepEqual(j.main.map(c => [c.source_start_us, c.target_start_us, c.duration_us, c.volume]),
    [[200000, 0, 500000, 1], [700000, 500000, 500000, 1], [2000000, 1000000, 1000000, 0]]);
  assert.deepEqual(j.captions, [{ text: '标题', target_start_us: 0, duration_us: 1000000 }]);
  assert.equal(readFileSync(join(cwd, 'edit.fvs.md'), 'utf8'), edit);
  write({ ...list, audio: [{ src: input, at: .2, in: .8, dur: .5, gain: -9, role: 'voice' }] });
  const voice = parseProject(ok('cuts', 'shots.json', '--format', 'fvs')).meta.audio[0];
  assert.deepEqual(voice, { src: input, at: .2, in: .8, dur: .5, gain: -9, role: 'voice', mute: false });
  const collision = run('cuts', 'shots.json', '--format', 'fvs', '--out', 'new.fvs.md', '--force');
  assert.notEqual(collision.status, 0);
  assert.match(collision.stderr, /EEXIST/);
  assert.equal(readFileSync(join(cwd, 'new.fvs.md'), 'utf8'), text);
  write({ ...list, clips: [...list.clips, { src: input, from: 2.5, to: 4.5 }] });
  assert.match(run('cuts', 'shots.json', '--format', 'jianying', '--out', 'bad.json').stderr, /clip 3.*2.5–4.5/);
  assert.equal(existsSync(join(cwd, 'bad.json')), false);
  for (const html of ['<video loop ', '<p>overlay</p><video ', '<video data-gain="oops" ']) {
    writeFileSync(join(cwd, 'complex.fvs.md'), text.replace('<video ', html));
    assert.notEqual(run('cuts', 'complex.fvs.md', '--format', 'jianying').status, 0);
  }
});

test('pause detection keeps a margin, leaves short gaps alone and refuses missing or silent sound', { skip }, t => {
  const { input, ok, run, ff } = fixture(t);
  const { clips } = JSON.parse(ok('pauses', input));
  assert.equal(clips.length, 2);
  assert.equal(clips[0].from, 0);
  assert.ok(clips[0].to >= 1.19 && clips[0].to <= 1.27, String(clips[0].to));
  assert.ok(clips[1].from >= 1.73 && clips[1].from <= 1.84, String(clips[1].from));
  assert.equal(clips[1].to, 3);
  assert.equal(JSON.parse(ok('pauses', input, '--min', '1.4')).clips.length, 1);
  ff('-an', 'none.mp4');
  ff('-f', 'lavfi', '-i', 'anullsrc=d=3', '-c:a', 'aac', 'quiet.mp4');
  assert.match(run('pauses', 'none.mp4').stderr, /synchronized audio/);
  assert.match(run('pauses', 'quiet.mp4').stderr, /No usable sound/);
  assert.match(run('pauses', input, '--pad', '1').stderr, /pad/);
});
