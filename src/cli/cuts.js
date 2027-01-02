// A cut list describes source windows in seconds. Only the compiled timeline has target times.
// Keep frames as integers until the output boundary. Rounding each shot in µs leaves gaps at 30 fps.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { audioTracks } from '../lib/compile.js';
import { scan, videos } from '../lib/html.js';
import { parseProject, sceneSection, setCaptions, stageHtml, stageJs } from '../lib/project.js';

function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}
function fields(obj, keys, where) {
  requireValue(obj && typeof obj === 'object' && !Array.isArray(obj), `${where}: expected an object`);
  for (const key of Object.keys(obj)) requireValue(keys.includes(key), `${where}: unknown field "${key}"`);
}
const seconds = x => Number.isFinite(x) && x >= 0;
const us = t => Math.round(t * 1e6);
const fullFrame = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain';

// Only probe local media under the document's directory. A plan can come from another person.
export const inputTypes = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,ogg,wav,aac,mp3,flac'];
export function mediaProbe(dir) {
  const root = realpathSync(dir), cache = new Map();
  return src => {
    if (cache.has(src)) return cache.get(src);
    requireValue(typeof src === 'string' && src.trim() === src && !/[\\:*?"<>|#%&\x00-\x1f]/.test(src) &&
      src.split('/').every(p => p && p !== '..') && /\.(mp4|m4v|mov|mkv|webm|avi|ogg|ogv|wav|aac|mp3|m4a|flac|opus)$/i.test(src),
    `Use a relative media path with forward slashes inside the project: ${src}`);
    const path = realpathSync(join(root, src)), rel = relative(root, path);
    requireValue(!rel.startsWith('..' + sep) && !rel.includes(':') && statSync(path).isFile(), `Not a project file: ${src}`);
    const r = spawnSync(process.env.FFPROBE || 'ffprobe', ['-v', 'error', ...inputTypes,
      '-show_streams', '-show_format', '-of', 'json', path], { encoding: 'utf8', timeout: 30000 });
    requireValue(!r.error && r.status === 0, `Cannot probe ${src}: ${r.error?.message || r.stderr?.trim() || 'check ffprobe or FFPROBE'}`);
    const { streams, format } = JSON.parse(r.stdout);
    const video = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
    const audio = streams.filter(s => s.codec_type === 'audio');
    const rotation = Number(video?.side_data_list?.find(d => d.rotation != null)?.rotation ?? video?.tags?.rotate ?? 0);
    const [width, height] = Math.abs(rotation) % 180 === 90 ? [video.height, video.width] : [video?.width, video?.height];
    // A long soundtrack can extend the container past the last picture. Matroska often stores
    // individual track end times in tags rather than stream.duration.
    const duration = stream => {
      if (!stream) return undefined;
      if (Number(stream.duration) > 0) return Number(stream.duration);
      const m = /^(\d+):(\d+):([\d.]+)$/.exec(stream.tags?.DURATION);
      if (m) return +m[1] * 3600 + +m[2] * 60 + +m[3] - Number(stream.start_time || 0);
      return streams.length === 1 ? Number(format.duration) : NaN;
    };
    const facts = { path, width, height, video: duration(video), videoStart: Number(video?.start_time || 0), audio: duration(audio[0]), tracks: audio.length,
      offset: Number(audio[0]?.start_time || 0) - Number(video?.start_time || 0) };
    cache.set(src, facts);
    return facts;
  };
}

function sound(c, label) {
  const { gain = 0, mute = false } = c;
  requireValue(typeof mute === 'boolean' && Number.isFinite(gain) && gain >= -120 && gain <= 24,
    `${label}: mute must be boolean and gain in dB from -120 to 24`);
  return { gain, mute };
}

export function compileCuts(plan, probe, project = null) {
  fields(plan, ['title', 'width', 'height', 'fps', 'clips', 'captions', 'audio'], 'cut list');
  const { title = 'Rough cut', fps = 30, clips, captions = [], audio = [] } = plan;
  requireValue(typeof title === 'string' && title.trim() && !/[\x00-\x1f]/.test(title), 'Expected a single-line title');
  requireValue(Number.isFinite(fps) && fps >= 1 && fps <= 120, 'Expected 1–120 fps');
  requireValue(Array.isArray(clips) && clips.length > 0, 'Expected at least one clip');
  requireValue(Array.isArray(captions) && Array.isArray(audio), 'captions and audio must be arrays');
  const frame = s => Math.round(s * fps);
  const cues = [];
  let cursor = 0;
  const shots = clips.map((clip, i) => {
    const label = project?.scenes[i].id || `clip ${i + 1}`;
    fields(clip, ['src', 'from', 'to', 'mute', 'gain', 'caption'], label);
    const { src, from = 0, to } = clip;
    const file = probe(src);
    requireValue(Number.isFinite(file.video) && file.video > 0, `${label}: no measurable video in ${src}`);
    requireValue(seconds(from) && seconds(to) && from < to && us(to) <= us(file.video),
      `${label}: ${src} needs 0 ≤ from < to ≤ ${file.video} s, got ${from}–${to}`);
    const source = frame(from), start = cursor;
    // Existing scenes share a boundary. For a new cut, select complete frames within the file.
    const last = Math.floor((file.video + 1e-6) * fps);
    cursor = project ? frame(project.scenes[i].t1) : start + Math.min(frame(to), last) - source;
    requireValue(cursor > start && source + cursor - start <= last, `${label}: select at least one full frame inside ${src}`);
    if (clip.caption !== undefined) cues.push({ start: start / fps, end: cursor / fps, text: clip.caption });
    return { src, source, start, end: cursor, ...sound(clip, label) };
  });
  const first = probe(shots[0].src);
  const { width = first.width, height = first.height } = plan;
  requireValue((plan.width === undefined) === (plan.height === undefined) &&
    [width, height].every(x => Number.isInteger(x) && x >= 2 && x <= 7680), 'Use both width and height in pixels (2–7680)');
  let previous = 0;
  const subtitles = cues.concat(captions).map((c, i) => {
    const label = `caption ${i + 1}`;
    fields(c, ['start', 'end', 'text'], label);
    const { text } = c, start = frame(c.start), end = frame(c.end);
    requireValue(typeof text === 'string' && text.trim() && !/\n\s*\n|\r/.test(text), `${label}: use nonempty text without blank lines`);
    requireValue(seconds(c.start) && seconds(c.end) && start >= previous && end > start && end <= cursor,
      `${label}: captions must be ordered, non-overlapping and inside the cut (${cursor / fps} s)`);
    previous = end;
    return { start, end, text };
  });
  const tracks = audio.map((a, i) => {
    const label = `audio ${i + 1}`;
    fields(a, ['src', 'at', 'in', 'dur', 'gain', 'mute', 'role', 'id'], label);
    const { src, at = 0, in: from = 0, dur } = a;
    const length = probe(src).audio;
    requireValue(Number.isFinite(length) && seconds(at) && at < cursor / fps && seconds(from) && from < length &&
      (dur == null || (Number.isFinite(dur) && dur > 0 && us(from + dur) <= us(length))), `${label}: check ${src}, in, dur and at against the file and cut`);
    requireValue(us(at) < us(cursor / fps) && us(dur ?? length - from) > 0, `${label}: no audio left at microsecond precision`);
    return { ...a, ...sound(a, label), at, in: from };
  });
  return { title, width, height, fps, shots, subtitles, tracks, frames: cursor };
}

function projectCuts(p) {
  const problem = p.errors.find(e => e.level === 'error' || e.captions);
  requireValue(!problem, problem?.message);
  requireValue(!stageJs(p).trim() && !stageHtml(p).trim(), 'Stage content cannot be transferred as hard cuts');
  const clips = p.scenes.map(s => {
    const [v] = videos(s.html), { tags, texts } = scan(s.html);
    requireValue(v && tags.length === 1 && !texts.length && !v.loop && !s.transition && !s.js.trim() && !s.css.trim(),
      `${s.id}: expected one plain video without loops, transitions or overlays`);
    const tag = tags[0];
    requireValue(!tag.attrs.some(a => /^data-(in|out|fx|seq)/.test(a.name)), `${s.id}: timed elements cannot be transferred as hard cuts`);
    for (const k of ['data-clip-in', 'data-gain']) {
      const value = tag.attr(k);
      requireValue(value === undefined || (value.trim() && Number.isFinite(+value) && (k === 'data-gain' || +value >= 0)), `${s.id}: invalid ${k}`);
    }
    const from = v.clipIn + s.in;
    return { src: v.src, from, to: from + s.dur, gain: v.gain, mute: v.muted };
  });
  const audio = audioTracks(p.meta);
  const raw = p.meta.audio == null ? [] : [].concat(p.meta.audio);
  requireValue(audio.length === raw.length && raw.every(a => typeof a === 'string' ||
    ((a.at == null || seconds(a.at)) && (a.gain == null || Number.isFinite(a.gain)) && (a.mute == null || typeof a.mute === 'boolean'))),
  'Cannot transfer malformed project audio. Check src, at, gain and mute.');
  return { title: p.meta.title, width: +p.meta.width, height: +p.meta.height, fps: +p.meta.fps, clips,
    captions: p.captions.map(({ start, end, text }) => ({ start, end, text })), audio };
}

function studio({ title, width, height, fps, shots, subtitles, tracks }) {
  const meta = { fvs: 1, title, width, height, fps, audio: tracks };
  const header = `\`\`\`fvs\n${JSON.stringify(meta, null, 2)}\n\`\`\`\n\n`;
  const scenes = shots.map(({ src, source, start, end, mute, gain }, i) => sceneSection({
    id: `shot${i + 1}`, title: src.split('/').pop(), meta: { length: (end - start) / fps, hits: [0] },
    html: `<video src="${src}" data-clip-in="${source / fps}" data-gain="${gain}"${mute ? ' muted' : ''} style="${fullFrame}"></video>`,
  }));
  // SRT has millisecond precision. Rounding up would leave the preceding cue on screen for the cut frame.
  const cueTime = frame => Math.floor(frame * 1000 / fps) / 1000;
  return setCaptions(header + scenes.join('\n'), subtitles.map(c => ({ ...c, start: cueTime(c.start), end: cueTime(c.end) })));
}

export function timeline(cut, probe, jianying = false) {
  const { title, width, height, fps, shots, subtitles, tracks, frames } = cut;
  const time = frame => us(frame / fps);
  const range = (start, end) => ({ target_start_us: time(start), duration_us: time(end) - time(start) });
  const volume = a => a.mute ? 0 : 10 ** (a.gain / 20);
  const assets = [...new Set(shots.map(c => c.src))].map((path, i) => ({ id: `v${i + 1}`, path }));
  const ids = new Map(assets.map(a => [a.path, a.id]));
  const main = shots.map(c => {
    const span = range(c.start, c.end);
    const latest = us(probe(c.src).video) - span.duration_us;
    // The same number of frames can differ by 1 µs at different positions. Do not overshoot EOF.
    const source = Math.min(time(c.source), latest);
    requireValue(source >= 0 && time(c.source) - source <= 1, `${c.src}: shorten the last cut by one frame`);
    return { asset_id: ids.get(c.src), source_start_us: source, ...span, volume: volume(c) };
  });
  const captions = subtitles.map(c => ({ text: c.text, ...range(c.start, c.end) }));
  const data = { name: title, width, height, fps, assets, main, captions };
  if (!jianying) return { ...data, assets: assets.map(a => ({ ...a, has_audio: probe(a.path).tracks > 0 })), duration_us: time(frames), audio: tracks.map(a => ({ src: a.src,
    source_start_us: us(a.in), target_start_us: us(a.at), duration_us: Math.min(us(a.dur ?? probe(a.src).audio - a.in), time(frames) - us(a.at)), volume: volume(a) })) };

  // Angelo236/jianying-draft-mcp schema 1.0. Never omit an independent track to make validation pass.
  requireValue(!tracks.length, 'Jianying schema 1.0 cannot carry separate audio tracks. Use timeline with an audio-capable MCP.');
  requireValue([24, 25, 30, 50, 60].includes(fps) && Math.min(width, height) >= 64, 'Jianying needs 24, 25, 30, 50 or 60 fps and dimensions ≥64');
  requireValue(/^[\p{L}\p{N}_ .-]{1,64}$/u.test(title) && !/^\.|[ .]$|^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(title),
    'Use a short draft name with letters, numbers, spaces, underscores or hyphens');
  requireValue(main.length <= 5000 && assets.length <= 200 && time(frames) <= 10800e6 && captions.length <= 5000 &&
    captions.every(c => c.text.length <= 1000) && main.every(c => c.volume <= 2), 'Jianying plan exceeds the draft size, caption or volume limits');
  for (const { path } of assets) {
    const file = probe(path);
    requireValue(path.length <= 1024 && Math.abs(file.width / file.height - width / height) <= .01,
      `${path}: Jianying needs media with the canvas aspect ratio. Check the framing before converting.`);
  }
  return { schema_version: '1.0', ...data, overlays: [] };
}

export function cuts(file, format = 'timeline') {
  requireValue(file && ['timeline', 'fvs', 'jianying'].includes(format), 'Use cuts <file.json|file.fvs.md> --format timeline|fvs|jianying');
  const text = readFileSync(file, 'utf8'), probe = mediaProbe(dirname(file));
  const project = /\.fvs\.md$/i.test(file) ? parseProject(text) : null;
  requireValue(!project || format !== 'fvs', 'Edit the existing project directly. Only a cut list can start a new project.');
  const cut = compileCuts(project ? projectCuts(project) : JSON.parse(text), probe, project);
  if (format === 'fvs') return studio(cut);
  if (project) console.error('Cut timing, volume and subtitle text only. CSS, framing and subtitle styling stay in the original project.');
  const data = JSON.stringify(timeline(cut, probe, format === 'jianying'), null, 2) + '\n';
  requireValue(format !== 'jianying' || Buffer.byteLength(data) <= 4 * 1024 * 1024, 'Jianying plans must fit in 4 MiB');
  return data;
}

export function outputCut(data, dir, out, project = false) {
  if (out === undefined) return process.stdout.write(data);
  requireValue(typeof out === 'string' && (project ? /\.fvs\.md$/i : /\.json$/i).test(out) &&
    realpathSync(dirname(out)) === realpathSync(dir), 'Use a new file beside the input (.fvs.md for a project, .json for a plan)');
  writeFileSync(out, data, { flag: 'wx' });
  console.log(resolve(out));
}


// Keep short breaths. Round the edges outwards so quantization never takes another syllable.
export function pauses(src, flags, ffmpeg) {
  const file = mediaProbe('.')(src);
  const option = (key, fallback) => flags[key] === undefined ? fallback : typeof flags[key] === 'string' ? Number(flags[key]) : NaN;
  const fps = option('fps', 30), db = option('db', -35), min = option('min', .8), pad = option('pad', .2);
  requireValue(fps >= 1 && fps <= 120 && db >= -90 && db < 0 && min >= .1 && Number.isFinite(min) && pad >= 0 && pad * 2 < min,
    'Use 1–120 fps, -90 ≤ db < 0, min ≥ 0.1 seconds and 0 ≤ pad < min/2');
  requireValue(file.video > 0 && file.tracks === 1 && file.audio > 0 && Math.abs(file.offset) <= 1 / fps,
    'Pause detection needs a video with one synchronized audio track');
  const r = spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-nostats', '-xerror', ...inputTypes, '-i', file.path,
    '-map', '0:a:0', '-af', `asetpts=PTS-STARTPTS,silencedetect=noise=${db}dB:d=${min}`, '-f', 'null', '-'],
  { encoding: 'utf8', maxBuffer: 16 << 20, timeout: 300000 });
  requireValue(!r.error && r.status === 0, `Cannot analyse ${src}: ${r.error?.message || r.stderr.slice(-250)}`);
  const clips = [], last = Math.floor((file.video + 1e-6) * fps);
  let start = 0, quiet = null;
  for (const [, kind, value] of r.stderr.matchAll(/^\[silencedetect[^\]]*\]\s+silence_(start|end): ([\d.e+-]+)/gm)) {
    const t = Number(value);
    if (kind === 'start') { quiet = t; continue; }
    if (quiet === null) continue;
    const stop = quiet === 0 ? 0 : Math.ceil((quiet + pad) * fps);
    const resume = t >= file.video - 1e-6 ? last : Math.floor((t - pad) * fps);
    if (resume > stop && resume <= last && stop >= start) {
      if (stop > start) clips.push({ src, from: start / fps, to: stop / fps });
      start = resume;
    }
    quiet = null;
  }
  if (start < last) clips.push({ src, from: start / fps, to: last / fps });
  requireValue(clips.length, 'No usable sound detected. Check the track or lower --db before cutting.');
  return JSON.stringify({ fps, clips }, null, 2) + '\n';
}
