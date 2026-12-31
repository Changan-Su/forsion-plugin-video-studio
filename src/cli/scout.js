// A visual index for the Director. Changes tell us where to look. The person or model
// reading the sheet decides what the footage shows and which result matters to the brief.
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { videos } from '../lib/html.js';
import { inputTypes, mediaProbe } from './cuts.js';

const W = 144, H = 90, bytes = W * H * 3;
const time = t => +t.toFixed(3);
const escape = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// A progress bar, small menu or a change of selection can matter more than a whole-page scroll.
// Measure both the full frame and the busiest small region. Limit the effect of isolated pixels.
function change(prev, next) {
  const tiles = new Float32Array(12 * 9);
  let sum = 0;
  for (let y = 0, k = 0; y < H; y++) for (let x = 0; x < W; x++, k += 3) {
    const delta = Math.max(Math.abs(prev[k] - next[k]), Math.abs(prev[k + 1] - next[k + 1]), Math.abs(prev[k + 2] - next[k + 2]));
    const d = Math.max(0, Math.min(60, delta - 5));
    sum += d;
    tiles[Math.floor(y / 10) * 12 + Math.floor(x / 12)] += d;
  }
  let peak = 0, point;
  for (let i = 0; i < tiles.length; i++) {
    if (i % 12 === 11 || i >= 96) continue;
    const local = (tiles[i] + tiles[i + 1] + tiles[i + 12] + tiles[i + 13]) / 480;
    if (local > peak) {
      peak = local;
      point = [(i % 12 + 1) / 12, (Math.floor(i / 12) + 1) / 9];
    }
  }
  const mean = sum / (W * H);
  return { weight: Math.sqrt(mean) + Math.sqrt(peak) * .6, local: peak / (.15 + mean), point };
}

// Preserve context across the entire file. Within each time band sample the onset of a
// change and its settled state. Suppress flashes that immediately return to the same frame.
export function moments(frames) {
  if (!frames.length) throw Error('No picture samples');
  const last = frames.length - 1;
  const chosen = new Set([0, last]), details = [];
  const bands = Math.min(9, Math.ceil(last / 4));
  for (let n = 0; n < bands; n++) {
    const a = 1 + Math.floor(n * last / bands), b = Math.floor((n + 1) * last / bands);
    let best = a, score = 0;
    for (let i = a; i <= b; i++) {
      const next = Math.min(last, i + 1);
      const c = change(frames[i - 1], frames[i]);
      const held = change(frames[i - 1], frames[next]).weight;
      const sustained = Math.min(held, c.weight);
      if (sustained > score) { best = i; score = sustained; }
      if (c.local > 5 && sustained > 1) details.push({ index: i, rank: sustained * c.local, point: c.point });
    }
    if (score < .5) {
      // A static end state still deserves a look. Avoid rows of identical frames.
      if (change(frames[0], frames[b]).weight > .5 && b < last && change(frames[b], frames[b + 1]).weight > .5) chosen.add(b);
      continue;
    }
    chosen.add(best);
    chosen.add(Math.min(last, best + Math.max(1, Math.round((b - a + 1) / 2))));
  }
  const close = [];
  for (const d of details.sort((a, b) => b.rank - a.rank)) {
    if (close.every(x => Math.abs(x.index - d.index) >= Math.max(2, last / 20))) close.push(d);
    if (close.length === 4) break;
  }
  return [...[...chosen].sort((a, b) => a - b).map(index => ({ index })), ...close.sort((a, b) => a.index - b.index)];
}

// A demo often ends with a lot of still time, a return to the initial screen or a cut
// while scrolling. Work back from a sustained change. The full index remains available
// for comparing alternatives and for recognizing a result that looks like the opening.
export function demoWindow(frames, step, duration, budget) {
  const arrivals = [];
  let boundary = duration;
  for (let i = frames.length - 2; i >= 1; i--) {
    const before = frames[i - 1], at = i * step;
    const jump = Math.min(change(before, frames[i]).weight, change(before, frames[i + 1]).weight);
    if (jump < 1.5) continue;
    if (i > 1 && change(frames[i - 2], frames[i]).weight < .5) continue;
    if (boundary - at >= Math.max(1, 2 * step) && step <= budget / 3) {
      const end = Math.min(boundary, at + Math.min(1.5, budget / 3));
      const held = frames[Math.min(frames.length - 1, i + Math.floor((end - at) / (2 * step)))];
      const opening = change(frames[0], held).weight;
      // Compare across the entire animation, not just the last step of a closing panel.
      const previous = frames[Math.max(0, i - Math.ceil(.75 / step))];
      const distance = Math.max(jump, change(previous, held).weight);
      if (change(before, held).weight >= 1.5) {
        arrivals.push({ start: Math.max(0, end - budget), at, end, returns: opening < distance * .35 });
      }
    }
    boundary = at;
  }
  return arrivals.find(a => !a.returns) || arrivals[0];
}

// Scene playback uses clipIn + the scene's trim, including after an editor split.
// Exclude loops and simultaneous layers from the repeat warning.
export function sourceWindows(p) {
  return p.scenes.flatMap(s => videos(s.html).filter(v => v.src && !v.loop).map(v => {
    const start = v.clipIn + s.in;
    return { id: s.id, src: v.src.split('/').filter(part => part !== '.').join('/'), start, end: start + s.dur };
  }));
}

export function repeatedRanges(windows) {
  const furthest = new Map(), repeated = [];
  for (const w of [...windows].sort((a, b) => a.start - b.start)) {
    const prev = furthest.get(w.src);
    if (prev && prev.id !== w.id && Math.min(prev.end, w.end) - w.start >= .5 - 1e-6) {
      repeated.push({ src: w.src, first: prev.id, second: w.id, start: w.start, end: Math.min(prev.end, w.end) });
    }
    if (!prev || prev.end < w.end) furthest.set(w.src, w);
  }
  return repeated;
}

function read(ff, file, start, args, limit) {
  const r = spawnSync(ff, ['-nostdin', '-v', 'error', '-xerror', ...inputTypes, '-seek_timestamp', '1',
    '-ss', (start + file.videoStart).toFixed(6), '-i', file.path,
    '-map', '0:V:0', '-an', ...args, 'pipe:1'], { timeout: 120000, maxBuffer: limit });
  if (r.status !== 0 || !r.stdout?.length) throw Error(`Cannot read picture at ${start} s in ${file.path}: ${r.error?.message || r.stderr?.toString().trim() || 'no frame'}`);
  return r.stdout;
}

function sample(ff, file, from, to, budget) {
  if (!Number.isFinite(file.video) || !Number.isFinite(from) || !(from >= 0 && from < to && to <= file.video))
    throw Error(`Choose a range within the video (0–${file.video} s)`);
  const step = Math.max(.25, (to - from) / 720);
  const data = read(ff, file, from, ['-t', String(to - from), '-vf', `fps=1/${step}:round=up,scale=${W}:${H}`,
    '-frames:v', '720', '-f', 'rawvideo', '-pix_fmt', 'rgb24'], 722 * bytes);
  const frames = [];
  for (let i = 0; i + bytes <= data.length; i += bytes) frames.push(data.subarray(i, i + bytes));
  const picks = moments(frames).map(({ index, point }) => ({ file, at: from + index * step, point })).filter(p => p.at < to);
  const candidate = budget && demoWindow(frames, step, to - from, budget);
  return { picks, step, candidate };
}

// Input seeking rounds up to the next picture. Snap to actual presentation timestamps first,
// otherwise the last sample can show the next shot or miss a one-frame cut at EOF.
function timestamps(file) {
  if (!file.pts) {
    const r = spawnSync(process.env.FFPROBE || 'ffprobe', ['-v', 'error', ...inputTypes, '-select_streams', 'V:0',
      '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file.path],
    { encoding: 'utf8', maxBuffer: 24 << 20, timeout: 60000 });
    if (r.status !== 0) throw Error(`Cannot index ${file.path}: ${r.error?.message || r.stderr}`);
    file.pts = r.stdout.split('\n').map(s => parseFloat(s) - file.videoStart).filter(Number.isFinite).sort((a, b) => a - b);
  }
  return file.pts;
}

export function inside(pts, start, end, target) {
  const lower = t => {
    let lo = 0, hi = pts.length;
    while (lo < hi) {
      const m = Math.floor((lo + hi) / 2);
      if (pts[m] < t) lo = m + 1; else hi = m;
    }
    return lo;
  };
  const first = lower(start - 1e-6), limit = lower(end - 1e-6);
  if (!limit) throw Error(`No picture available before ${end} s`);
  // A short edit can lie entirely between two source timestamps. The previous
  // picture is still on screen until the next timestamp, including for VFR.
  if (limit === first) return pts[limit - 1];
  return pts[Math.max(first, Math.min(limit, lower(target + 1e-6)) - 1)];
}

function picture(ff, { file, at, point }, large) {
  const filters = [];
  if (point) {
    const offset = n => Math.min(.6, Math.max(0, n - .2));
    filters.push(`crop=iw*0.4:ih*0.4:iw*${offset(point[0])}:ih*${offset(point[1])}`);
  }
  const size = large ? '672:420' : '384:260';
  filters.push(`scale=${size}:force_original_aspect_ratio=decrease`, 'setsar=1', `pad=${size}:(ow-iw)/2:(oh-ih)/2:color=0x111111`);
  return read(ff, file, at, ['-frames:v', '1', '-vf', filters.join(','), '-q:v', '2', '-f', 'image2pipe', '-c:v', 'mjpeg'], 4 << 20).toString('base64');
}

export async function scout(files, flags, project, { ff, sheet, log }) {
  if (!files.length) throw Error('Use scout <project.fvs.md> or scout <local video files…> [--from seconds --to seconds]');
  if (flags.from === true || flags.to === true) throw Error('Supply a number of seconds after --from and --to');
  const budget = Number(flags.demo);
  if (flags.demo !== undefined && (project || flags.demo === true || !Number.isFinite(budget) || budget <= 0))
    throw Error('Use --demo <seconds per shot> with source files only');
  const probe = mediaProbe(project?.dir || '.');
  const dir = mkdtempSync(join(tmpdir(), 'fvs-scout-'));
  let count = 0;
  async function show(picks, name, large = false) {
    const path = join(dir, `sheet-${++count}.png`);
    const labels = picks.map(p => `${escape((p.id || name).slice(0, 32))} · ${time(p.at)} s${p.point ? ' · DETAIL' : ''}`);
    await sheet(picks.map(p => picture(ff, p, large)), labels, path, large);
    log(`View ${path}`);
  }
  if (project) {
    if (flags.from !== undefined || flags.to !== undefined) throw Error('Pass a source file to inspect a time range');
    const windows = sourceWindows(project.p);
    if (!windows.length) throw Error('No non-looping video clips to inspect');
    log('Selected source frames only. Rows follow scene order. Check transitions, overlays and framing separately on the rendered sheet.');
    for (let i = 0; i < windows.length; i += 5) {
      const picks = windows.slice(i, i + 5).flatMap(w => {
        const file = probe(w.src);
        if (!(w.end <= file.video + 1e-6)) throw Error(`${w.id}: check the source duration before selecting`);
        log(`${w.id} · ${w.src} · source ${w.start}–${w.end} s`);
        return [0, .33, .66, .91].map(f => ({
          id: w.id, file, at: inside(timestamps(file), w.start, w.end, w.start + f * (w.end - w.start)),
        }));
      });
      await show(picks, '');
    }
    return;
  }
  for (const src of files) {
    const file = probe(src);
    const from = Number(flags.from ?? 0), to = Number(flags.to ?? file.video);
    const { picks, step, candidate } = sample(ff, file, from, to, budget);
    const span = from === 0 && to === file.video ? 'full' : `range ${from}–${to} s`;
    for (const pick of picks) pick.at = inside(timestamps(file), from, to, pick.at);
    if (candidate) {
      const start = from + candidate.start, end = Math.min(to, from + candidate.end);
      const points = [['RESULT?', .94], ['START', 0], ['ACTION?', .17], ['NEXT', .34], ['THEN', .57], ['THEN', .78]];
      log(`${src} · ${span} · demo candidate ${time(start)}–${Math.floor(end * 1000) / 1000} s · picture settles near ${time(from + candidate.at)} s · ${file.width}×${file.height}. Check the result first.`);
      await show(points.map(([id, f]) => ({
        id, file, at: inside(timestamps(file), start, end, start + f * (end - start)),
      })), '', true);
    } else if (budget) log(`${src} · no clear held change at this sampling rate. Inspect the index before choosing.`);
    log(`${src} · ${span} · ${time(file.video)} s · sampling step ${time(step)} s · source frames: ${picks.filter(p => !p.point).map(p => time(p.at)).join(' ')}`);
    await show(picks, basename(src));
  }
  if (budget) log('Compare each candidate with the full index. Trace the visible result back to what caused it. Keep both. Reject setup, loading or a reset when a completed task is visible.');
  log('DETAIL enlarges local changes. Changes alone do not rank a shot.');
}
