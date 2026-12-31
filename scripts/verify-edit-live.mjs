// Live check of the Director as a video editor: a real standalone engine and a real model (FVS_LIVE_MODEL, default
// codex/gpt-6-luna) in an isolated home, cutting real footage the way a person asks for it in the Space's conversation
// (the session's folder is the project's; the clips are in its media/ as the media bin imports them). It never names a
// tool or an attribute and reads the result from the files, a render and `fvs review`:
//
//   hardcut   two real screen recordings, exact windows and editable captions without montage styling
//   jianying  the same windows as a new editable draft through an isolated local jianying-draft-mcp
//             (set FVS_JIANYING_MCP to the executable from Angelo236/jianying-draft-mcp v0.1.1)
//   montage   seven real clips (Wikimedia Commons, see scripts/lib/fetch-footage.mjs) into a ~20 s city film: most
//             clips used, each picked from inside its file, cuts on the 120 BPM grid, title and closing line, the
//             clips' own sound kept but lower; the clips looked at in several frames (`fvs frames`, or ffmpeg at a
//             rate) or at least not every shot from one offset; renders with sound, every shot filling the frame (read
//             from the render's pixels, scripts/lib/frame-fill.mjs)
//   recap     Forsion 2.13.5's feature recordings (FVS_DEMOS, default <Forsion>/outputs/release-demos-2.13.5) into a
//             ~40 s update recap: every recording used, cut down, one caption each; renders, every shot filling the frame
//   recut     an existing four-shot cut, four edits in one message: move shot 3 first, halve the last shot, a cross-fade
//             between every two shots, the closing caption in English; nothing else changes and the caption stays
//             inside the film
//   promo     the same seven clips into a ~20 s city promo "with impact, picture and words moving on the beat", an
//             animated opener first: read from the page the renderer captures (scripts/lib/motion.mjs), not from the
//             file: an opener whose words arrive in steps or move, most shots with the picture moving, changes on the
//             eighth-note grid inside shots, a kinetic title and closing line that are on screen, a moving graphic or two
//             pictures at once; plus the montage's basics, legible title and closing line, every shot filling the frame
//             at one of three moments (a wipe or a knockout title may be mid-way at the middle); a sheet every 0.5 s
//   legible   captions over bright footage and one under a lower-third panel, "fix what is hard to read, keep the
//             words": afterwards `fvs review` finds no contrast or covered-text problem on them, the words are the same
//   themes    (--only themes, or one of them) short videos of other subjects and shapes, each from its own real footage
//             (SETS in scripts/lib/fetch-footage.mjs), briefs at the skill's three levels:
//               nature    calm 16:9 wildlife teaser: held to a ceiling (at most one beat accent a shot, unhurried shots)
//               food      vertical 9:16 cooking short, nothing said about the level (the default, standard)
//               sports    impact 16:9 highlight at 128 BPM, sound muted
//               festival  standard 16:9 festival recap, a short caption on every shot
//               travel    impact vertical 9:16 beat-cut travel vlog at 100 BPM, sound muted, shots of a beat or two
//             all: the montage's basics, the title and closing line on screen and inside the frame, no text under the
//             phone floor (`fvs review` text_below_floor) and a legible title and closing line, every shot filling the
//             frame, no dark scrim on a shot without words (scrim_without_text); standard and impact: the picture moving in most shots, a kinetic title and closing line, beat
//             accents, and at impact a moving graphic or two pictures at once; a sheet every 0.5 s
//
// After each one the Director's own `review` use is recorded (not required: what is required is the result).
//
//   (cd <Genesis>/tangu-agent && npm run build)
//   FVS_ENGINE_ROOT=<Genesis>/tangu-agent node scripts/verify-edit-live.mjs [--only montage,recap,recut,legible,promo,themes]
//   asked     (--only asked) the sports clips into a highlight whose brief names the four ways of the skill's step 5b
//             in plain words (the title as a shot inside its letters, a ring that follows the surfer, three panels, a
//             sweep and an iris): each where the brief puts it, the ring's path on the surfer (scripts/lib/follow.mjs)
//   pointed   (--only pointed) a finished sports cut (test/fixtures/edit-live/sports-cut.fvs.md, no A–D in it) and two
//             messages quoting a scene the way the editor's timeline does: a ring that follows the surfer in `surf`,
//             the title as a shot inside its letters in `hit`; every other scene stays as it was
// Writes artifacts/edit-live/ (or FVS_EDIT_OUT, so runs can go side by side): report.md, results.json, engine.log and <scenario>-evidence/ (过程.md, the final
// project, the review, a contact sheet and a half-size render), the layout harness-runs/archive.mjs add takes.
import assert from 'node:assert/strict';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as netServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { realpathSync, readdirSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, appendFileSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseProject } from '../src/lib/project.js';
import { repeatedRanges, sourceWindows } from '../src/cli/scout.js';
import { scoutEvidence } from './lib/scout-evidence.mjs';
import { videos, scan } from '../src/lib/html.js';
import { combos } from '../src/lib/combos.js';
import { emptyTemplate } from '../src/lib/templates.js';
import { fetchFootage, FOOTAGE, SETS } from './lib/fetch-footage.mjs';
import { unfilled, FLAT_LIMIT } from './lib/frame-fill.mjs';
import { motionOf } from './lib/motion.mjs';
import { follows } from './lib/follow.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const engine = resolve(process.env.FVS_ENGINE_ROOT || join(repo, '../../Forsion-Genesis/tangu-agent'));
const entry = join(engine, 'dist/standalone/main.js');
assert.ok(existsSync(entry), `build the engine first: npm run build in ${engine}`);
const MODEL = process.env.FVS_LIVE_MODEL || 'codex/gpt-6-luna';
const AUTH = resolve(process.env.FVS_LIVE_AUTH || join(homedir(), '.forsion-dev/provider-auth.json'));
assert.ok(existsSync(AUTH), `no credentials at ${AUTH}: sign in to the Codex subscription in Forsion Desktop (dev), or set FVS_LIVE_AUTH`);
const onlyAt = process.argv.indexOf('--only');
const ONLY = new Set((onlyAt > 0 ? process.argv[onlyAt + 1] : 'montage,recap,recut,legible,promo').replace('themes', 'nature,food,sports,festival,travel').split(','));
const DEMOS = resolve(process.env.FVS_DEMOS || join(repo, '../../outputs/release-demos-2.13.5'));
const RECAP = ['chat-branch-canvas', 'child-sessions', 'forsion-clip', 'guide-space', 'home-glyph-wallpaper', 'penzor-cloud'];
assert.ok(existsSync(join(repo, 'node_modules/playwright-core')), 'npm install in the plugin repo first (playwright-core)');
const footage = [...ONLY].some(k => ['montage', 'recut', 'legible', 'promo'].includes(k))
  ? await fetchFootage(join(repo, 'artifacts/footage/city')) : null;
if (ONLY.has('jianying')) assert.ok(existsSync(process.env.FVS_JIANYING_MCP || ''), 'Set FVS_JIANYING_MCP to jianying-draft-mcp');

const startedAt = new Date().toISOString();
const out = mkdtempSync(join(tmpdir(), 'fvs-edit-live-'));
const shared = join(out, 'forsion'), home = join(shared, 'tangu'), vault = join(out, 'vault'), work = join(vault, 'Forsion Video Studio');
const artifacts = resolve(process.env.FVS_EDIT_OUT || join(repo, 'artifacts/edit-live'));
rmSync(artifacts, { recursive: true, force: true }); mkdirSync(artifacts, { recursive: true });
const log = join(artifacts, 'engine.log'); writeFileSync(log, '');
for (const d of [home, work, join(out, 'workspace')]) mkdirSync(d, { recursive: true });
// Upgrades retain an existing Director profile but read the new plugin skill.
if (process.env.FVS_PRIOR_DIRECTOR) {
  const agent = join(home, 'agents/fvs-director');
  mkdirSync(agent, { recursive: true });
  for (const name of ['config.toml', 'SOUL.md']) cpSync(join(process.env.FVS_PRIOR_DIRECTOR, name), join(agent, name));
}
const bundle = join(shared, 'plugins/forsion-video-studio');
cpSync(repo, bundle, { recursive: true, filter: p => !/\/(\.git|node_modules|artifacts)(\/|$)/.test(p) });
cpSync(join(repo, 'tools'), join(work, '.fvs-tools'), { recursive: true });
const cli = join(work, '.fvs-tools/fvs.mjs');
symlinkSync(join(repo, 'node_modules'), join(vault, 'node_modules')); // the browser driver, found from the folder

/** A project folder as the editor makes it, with `clips` imported into media/. */
function projectWith(name, text, clips) {
  const dir = join(work, name), file = join(dir, `${name}.fvs.md`);
  mkdirSync(join(dir, 'media'), { recursive: true });
  for (const [from, as] of clips) cpSync(from, join(dir, 'media', as));
  writeFileSync(file, text);
  return { dir, file };
}


// prepared cuts the recut and legible scenarios start from (clips are linked in from the footage folder)
const fixture = name => readFileSync(join(repo, `test/fixtures/edit-live/${name}.fvs.md`), 'utf8');
const RECUT = fixture('recut'), LEGIBLE = fixture('legible'), SPORTS_CUT = fixture('sports-cut');
const LEGIBLE_CAPTIONS = ['清晨的车站，墙上的瓷砖讲着老故事', '午后的广场，旗帜在风里', '列车进站，城市开始忙碌'];

// pixels stay local: a stub answers image requests (what is under test is the cut, not a picture model)
const images = createServer((req, res) => { req.resume(); req.on('end', () => res.writeHead(404).end()); });
await new Promise(r => images.listen(0, '127.0.0.1', r));
const providers = join(out, 'providers.json');
writeFileSync(providers, JSON.stringify([{ providerId: 'fvsstub', baseUrl: `http://127.0.0.1:${images.address().port}/v1`, imageModelIds: ['fvsstub-image'] }]));

const draftWork = join(out, 'mcp-output');
if (ONLY.has('jianying')) {
  const assets = join(work, 'jianying');
  mkdirSync(assets, { recursive: true });
  const server = { command: resolve(process.env.FVS_JIANYING_MCP), args: [],
    env: { JIANYING_ASSET_ROOT: assets, JIANYING_WORKSPACE: draftWork, JIANYING_DRAFT_ROOT: '' } };
  writeFileSync(join(shared, 'config.json'), JSON.stringify({ mcp: { mcpServers: { jianying: server } } }));
}
const TOKEN = randomUUID();
const port = await new Promise(r => { const s = netServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const base = `http://127.0.0.1:${port}`;
const authLink = join(shared, 'provider-auth.json');
symlinkSync(AUTH, authLink);
const child = spawn(process.execPath, [entry, '--port', String(port), '--host', '127.0.0.1', '--data-dir', join(home, 'state.db'), '--sandbox', 'auto', '--cloud-url', 'http://127.0.0.1:9', '--token', TOKEN, '--providers-file', providers], {
  env: { ...process.env, TANGU_HOME: home, TANGU_LISTEN_FIRST: '0', TANGU_DEFAULT_WORKSPACE: join(out, 'workspace'), TANGU_BROWSER_CDP: 'off', TANGU_BROWSER_EXTENSION: '0', FORSION_DESKTOP_CONFIG: join(out, 'no-desktop-config.json'), FORSION_AMADEUS_VAULT: vault },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', d => appendFileSync(log, d)); child.stderr.on('data', d => appendFileSync(log, d));
let exited = null; child.once('exit', (code, signal) => { exited = { code, signal }; });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const api = async (path, init = {}) => {
  const r = await fetch(base + path, { ...init, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const text = await r.text(); let body; try { body = JSON.parse(text); } catch { body = text; }
  if (!r.ok) throw new Error(`${init.method || 'GET'} ${path} → ${r.status} ${String(typeof body === 'string' ? body : JSON.stringify(body)).slice(0, 300)}`);
  return body;
};
const list = (v, k) => (Array.isArray(v) ? v : v?.[k] || []);
const agentConfig = dir => ({ agentSlug: 'fvs-director', execMode: 'host', cwd: dir, approvalMode: 'full-auto' });
const session = async (title, dir) => (await api('/agent/sessions', { method: 'POST', body: JSON.stringify({ title, model_id: MODEL, project_path: dir, project_name: basename(dir), agent_config: agentConfig(dir) }) })).session.id;

/** One message in the project's conversation; tools run without asking (the folder is disposable). */
async function ask(sessionId, message, dir, timeoutMs = 1_500_000) {
  const t0 = Date.now(), ev = { tools: [], results: [], content: '', error: null };
  const { runId } = await api('/agent/runs', { method: 'POST', body: JSON.stringify({ session_id: sessionId, model_id: MODEL, message, agent_config: agentConfig(dir) }) });
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/agent/runs/${runId}/events`, { headers: { Authorization: `Bearer ${TOKEN}` }, signal: ac.signal });
    let buf = '';
    outer: for await (const part of res.body) {
      buf += Buffer.from(part).toString('utf8');
      for (let i; (i = buf.indexOf('\n\n')) >= 0;) {
        const frame = buf.slice(0, i); buf = buf.slice(i + 2);
        for (const line of frame.split('\n')) {
          if (!line.startsWith('data:')) continue;
          let e; try { e = JSON.parse(line.slice(5).trim()); } catch { continue; }
          const p = e.payload || {};
          if (e.type === 'tool_call') ev.tools.push({ id: p.id, order: ev.tools.length + ev.results.length, name: p.name || '?', args: typeof p.arguments === 'string' ? p.arguments : JSON.stringify(p.arguments || {}) });
          else if (e.type === 'tool_result') ev.results.push({ id: p.id, order: ev.tools.length + ev.results.length, name: p.name || '?', isError: !!p.isError, result: String(p.result || '').slice(0, 4096) });
          else if (e.type === 'approval_request') await api(`/agent/runs/${p.runId || runId}/approvals/${p.approvalId || p.id}`, { method: 'POST', body: JSON.stringify({ action: 'approve' }) }).catch(() => {});
          else if (e.type === 'done') { ev.content = String(p.content || ''); break outer; }
          else if (e.type === 'error') { ev.error = String(p.error || 'error'); break outer; }
        }
      }
    }
  } catch (e) { ev.error = ev.error || String(e?.message || e); } finally { clearTimeout(timer); ev.ms = Date.now() - t0; }
  return ev;
}

const CJK = /[㐀-鿿]/;
// the words of some html or a file, tags and spaces gone: a title split into one element per word is still the title
const plain = h => h.replace(/<[^>]*>/g, '').replace(/\s+/g, '');
const ranReview = ev => ev.tools.some(t => /fvs\.mjs\S*"?\s+review\b/.test(t.args));
// footage looked at in several frames: `fvs frames`, or ffmpeg sampling at a rate or into a grid (in the command
// itself, not its JSON encoding)
const commandOf = t => { try { const a = JSON.parse(t.args); return typeof a.command === 'string' ? a.command : t.args; } catch { return t.args; } };
const frameLooks = ev => (ev?.tools || []).filter(t => /fvs\.mjs\S*"?[\s\\]+frames\b|ffmpeg[^\n]*(fps=|tile=|select=)/.test(commandOf(t)));
const views = ev => (ev?.tools || []).filter(t => t.name === 'view_image').length;
const near = (a, b, eps = 0.02) => Math.abs(a - b) <= eps;
const shots = p => p.scenes.filter(s => videos(s.html).some(v => v.src));
// the footage fills the frame, read from the render's pixels: not from the project and not from `fvs review`, so a
// mistake both of those miss still fails here (10-24: every clip at 854×480 in a corner, passed as "title on the shot")
// A shot whose html marks something data-layout-ignore leaves the frame bare on purpose (panels, the shot inside a word)
function filled(key, p, legs, ev, at = [.5]) {
  const all = shots(p), meant = all.filter(s => scan(s.html).tags.some(t => t.attrs.some(a => a.name === 'data-layout-ignore')));
  const { read, over } = unfilled(join(artifacts, `${key}-evidence/preview.mp4`), all.filter(s => !meant.includes(s)), at);
  legs.push(`画面铺满:${read.length - over.length}/${read.length} 个镜头(${at.length > 1 ? `${at.join(' / ')} 处取最低的` : '中点'}平坦占比 ${read.map(r => `${r.id} ${r.share}`).join(' / ')},超过 ${FLAT_LIMIT} 算没铺满)${meant.length ? `;标了 data-layout-ignore、不判:${meant.map(s => s.id).join('、')}` : ''}`);
  if (over.length) throw fail(`footage does not fill the frame (flat share over ${FLAT_LIMIT} at the shot's middle): ${over.map(r => `${r.id} ${r.share}`).join(', ')}`, ev);
}
const lineMotion = l => (!l?.found ? '没找到' : !l.onScreen ? '不在画面里' : (l.kinetic ? `动态(${l.why === 'in steps' ? '分步出现' : '有位移 / 缩放 / 裁切'})` : '只是淡入或硬切') + `,字高 ${l.tall} px`);
// the title and the closing line carry the film: tall on the pixels (text box height on a 1080 short side; the skill
// asks a 140–260 px title and a 90–140 px closing line). 10-25: a title that lost its css was 32 px and judged kinetic
const tooSmall = m => [['title', m.title, 100], ['closing', m.closing, 70]].filter(([, l, min]) => l?.onScreen && l.tall < min).map(([k, l, min]) => `${k} ${l.tall} px tall (want ${min})`);
/** The promo's motion read, reported but not judged (the default level of the skill moves these cuts too). */
async function motionLegs(key, { file, dir }, p, lines, legs) {
  let m;
  try { m = await motionOf({ cli, file, dir, p, lines }); } catch (e) { legs.push(`动效没量成:${String(e?.message || e).split('\n')[0]}`); return null; }
  writeFileSync(join(artifacts, `${key}-evidence/motion.json`), JSON.stringify(m, null, 2));
  const sh = m.shots;
  legs.push(`动效(只记录):运镜 ${sh.filter(s => s.camera).length}/${sh.length};镜头内卡拍变化 ${sh.flatMap(s => s.accents).length} 处;图形 ${sh.filter(s => s.graphic).length}、同屏两画面 ${sh.filter(s => s.multi).length};片名 ${lineMotion(m.title)}${lines.closing ? `;片尾 ${lineMotion(m.closing)}` : ''}`);
  return m;
}
const reviewOf = file => JSON.parse(execFileSync(process.execPath, [cli, 'review', file, '--json'], { cwd: dirname(file), encoding: 'utf8', maxBuffer: 64 << 20 }));

/** What every scenario leaves behind: the project, the review, a contact sheet, a half-size render when asked. */
function evidence(key, { file, dir }, ev, { render = false, every = 0 } = {}) {
  const at = join(artifacts, `${key}-evidence`); mkdirSync(at, { recursive: true });
  cpSync(file, join(at, basename(file)));
  const facts = {};
  const check = spawnSync(process.execPath, [cli, 'check', file, '--runtime'], { cwd: dir, encoding: 'utf8' });
  facts.check = (check.stdout + check.stderr).trim();
  const rv = spawnSync(process.execPath, [cli, 'review', file], { cwd: dir, encoding: 'utf8', maxBuffer: 64 << 20 });
  writeFileSync(join(at, 'review.txt'), rv.stdout + rv.stderr); facts.review = (rv.stdout.trim().split('\n').pop() || rv.stderr.trim()).slice(0, 300);
  spawnSync(process.execPath, [cli, 'sheet', file, '--out', join(at, 'sheet.png')], { cwd: dir, encoding: 'utf8' });
  if (every) spawnSync(process.execPath, [cli, 'sheet', file, '--every', String(every), '--out', join(at, `sheet-${every}s.png`)], { cwd: dir, encoding: 'utf8' });
  if (render) {
    const mp4 = join(at, 'preview.mp4');
    const r = spawnSync(process.execPath, [cli, 'render', file, '--out', mp4, '--scale', '0.5', '--workers', '4'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 << 20 });
    if (r.status === 0 && existsSync(mp4)) {
      const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', mp4], { encoding: 'utf8' }));
      facts.render = { seconds: +(+probe.format.duration).toFixed(2), audio: probe.streams.some(s => s.codec_type === 'audio'), mb: +(statSync(mp4).size / 1e6).toFixed(1) };
    } else facts.render = { failed: (r.stderr || r.stdout).trim().split('\n').slice(-3).join(' / ') };
  }
  const p = parseProject(readFileSync(file, 'utf8'));
  writeFileSync(join(at, '过程.md'), [
    `# ${key}`, '', `- 模型:${MODEL}`, `- 用时:${Math.round((ev?.ms || 0) / 1000)} s,工具调用 ${ev?.tools.length ?? 0} 次;自己跑了 review:${ev && ranReview(ev) ? '是' : '否'};按间隔抽帧看素材 ${frameLooks(ev).length} 次,view_image ${views(ev)} 次`,
    `- 成片:${p.scenes.length} 个场景,${p.length.toFixed(2)} s;check:${facts.check.split('\n')[0]}`, `- review:${facts.review}`,
    ...(facts.render ? [`- 半尺寸渲染:${JSON.stringify(facts.render)}`] : []), '',
    '## 场景', '', ...p.scenes.map(s => `- ${s.id}${s.title ? ` · ${s.title}` : ''} ${s.t0.toFixed(2)}–${s.t1.toFixed(2)} s${s.transition ? ` · 转场 ${s.transition.type} ${s.transition.dur}s` : ''}${videos(s.html).map(v => ` · ${v.src} 从 ${v.clipIn}s${v.gain ? ` ${v.gain} dB` : ''}${v.muted ? ' 静音' : ''}`).join('')}`),
    ...(p.captions.length ? ['', '## 字幕', '', ...p.captions.map(c => `- ${c.start.toFixed(2)}–${c.end.toFixed(2)} ${c.text}`)] : []),
    '', '## 工具调用', '', ...(ev?.tools || []).map(t => `- ${t.name} ${t.args.replace(/\s+/g, ' ').slice(0, 240)}`),
    '', '## 导演最后说', '', ...String(ev?.content || ev?.error || '').split('\n').map(l => `> ${l}`), '',
  ].join('\n'));
  return { at, facts, p };
}

const rows = [], report = [`# Video Studio Director — editing real footage (${MODEL})`, ''];
let failed = 0;
async function scenario(key, name, fn) {
  if (!ONLY.has(key)) return;
  const t0 = Date.now(), legs = [];
  let ev = null, problem = null;
  try { ev = await fn(legs); } catch (e) { problem = String(e?.message || e); ev = e?.ev || ev; }
  if (problem) failed += 1;
  const row = { key, name, ok: !problem, ms: Date.now() - t0, detail: [...legs, ...(problem ? [`没通过:${problem}`] : [])].join(' | '), toolCalls: ev?.tools.map(t => t.name) || [], output: ev?.content || ev?.error || '', evidenceDir: `${key}-evidence`, ranReview: !!(ev && ranReview(ev)) };
  rows.push(row);
  console.log(`${problem ? 'FAIL' : 'PASS'} ${key} · ${name} · ${Math.round(row.ms / 1000)}s · ${row.toolCalls.length} tool calls${problem ? `\n     ${problem}` : ''}`);
  report.push(`## ${key} — ${problem ? 'FAIL' : 'PASS'}`, '', name, '', ...legs.map(l => `- ${l}`), problem ? `\n**${problem}**` : '', '', `Evidence: ${key}-evidence/过程.md`, '');
}
const fail = (message, ev) => Object.assign(new Error(message), { ev });

try {
  for (let i = 0; i < 60 && !exited; i++) { if (await fetch(`${base}/health`).then(r => r.ok).catch(() => false)) break; await sleep(500); }
  if (exited) throw new Error(`the engine exited (${JSON.stringify(exited)})\n${readFileSync(log, 'utf8').slice(-1500)}`);
  const models = list(await api('/agent/models'), 'models');
  if (!models.some(m => m.id === MODEL)) throw new Error(`no ${MODEL} in the model list (credentials not loaded or expired)`);
  rmSync(authLink, { force: true }); // read once at start
  const agents = list(await api('/agent/agents'), 'agents');
  assert.ok(agents.some(a => a.slug === 'fvs-director'), `the bundle's agent was seeded (${agents.map(a => a.slug).join(', ')})`);
  console.log(`engine ready · ${MODEL} · ${out}`);

  const demoClips = [];
  if (ONLY.has('hardcut') || ONLY.has('jianying')) {
    // The screen recordings have no audio. Add a probe tone to both to test the mute on the actual render.
    for (const name of ['child-sessions.mp4', 'chat-branch-canvas.mp4']) {
      const file = join(out, name);
      execFileSync('ffmpeg', ['-v', 'error', '-i', join(DEMOS, name), '-f', 'lavfi', '-i', 'sine=frequency=480:d=30',
        '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-shortest', file]);
      demoClips.push([file, name]);
    }
  }
  const names = ['子会话', '对话分支'];
  const brief = '按顺序硬剪 media/child-sessions.mp4 的 3.5 到 6 秒、media/chat-branch-canvas.mp4 的 8 到 10 秒。只静音第二段。每段各放一条可继续编辑的字幕，全程分别写「子会话」「对话分支」。保留原画幅 1280×800、30 帧，不加别的字、动效、音乐或转场。';
  await scenario('hardcut', '按两段录屏的入点和出点硬剪，保留可编辑字幕', async legs => {
    const pr = projectWith('hardcut', emptyTemplate({ title: '录屏', zh: true }), demoClips);
    const ev = await ask(await session('hardcut', pr.dir), `直接在当前视频工作室工程剪。${brief}帮我检查一遍，工程留在这里，不用导出。`, pr.dir);
    if (ev.error) throw fail(ev.error, ev);
    const { facts, p } = evidence('hardcut', pr, ev, { render: true });
    const correct = p.scenes.length === 2 && p.captions.length === 2 && p.meta.width === 1280 && p.meta.height === 800 &&
      p.meta.fps === 30 && !p.meta.audio?.length && p.stageJs < 0 && p.stageHtml < 0 && p.scenes.every((s, i) => {
        const [v] = videos(s.html), c = p.captions[i];
        return v?.src === `media/${demoClips[i][1]}` && near(s.in + v.clipIn, i ? 8 : 3.5) && near(s.dur, i ? 2 : 2.5) &&
          v.muted === !!i && !v.loop && !s.transition && !s.js && scan(s.html).tags.length === 1 &&
          c.text === names[i] && near(c.start, s.t0) && near(c.end, s.t1);
      });
    legs.push(`工程和字幕逐段比对 ${correct}，渲染 ${facts.render?.seconds} 秒`);
    if (!correct || !near(facts.render?.seconds, 4.5) || !/^ok/.test(facts.check)) throw fail('unexpected cut, cue, check or render', ev);
    const mp4 = join(artifacts, 'hardcut-evidence/preview.mp4');
    const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', mp4, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-']);
    const peak = (start, end) => {
      let v = 0;
      for (let i = start * 16000; i < Math.min(pcm.length, end * 16000); i += 2) v = Math.max(v, Math.abs(pcm.readInt16LE(i)));
      return v;
    };
    const a = peak(.5, 2), b = peak(3, 4);
    legs.push(`两段原录屏都加了测试音，导出的两段音频峰值分别为 ${a} 和 ${b}（16 位）`);
    if (a < 1000 || b > 50) throw fail('unexpected sound level', ev);
    // The white workspace can be mostly flat. Compare actual frames above the captions to the sources.
    const frame = (file, n) => execFileSync('ffmpeg', ['-v', 'error', '-ss', String(n / 30), '-i', file, '-frames:v', '1',
      '-vf', 'scale=192:120,crop=192:90:0:0', '-pix_fmt', 'gray', '-f', 'rawvideo', '-']);
    const errors = [0, 74, 75, 134].map(n => {
      const first = n < 75;
      const src = frame(demoClips[first ? 0 : 1][0], first ? 105 + n : 240 + n - 75), dst = frame(mp4, n);
      if (src.length !== 192 * 90 || dst.length !== src.length) throw fail(`missing frame ${n}`, ev);
      return dst.reduce((sum, value, k) => sum + Math.abs(value - src[k]), 0) / src.length;
    });
    legs.push(`首帧、切点前后两帧、末帧与源画面的平均灰度差（0–255）为 ${errors.map(e => e.toFixed(2)).join(' / ')}`);
    if (errors.some(e => e > 7)) throw fail('rendered cut does not match source pictures', ev);
    return ev;
  });

  await scenario('jianying', '通过已连接的剪映 MCP 建草稿，读回真实素材、切点、静音和字幕', async legs => {
    const empty = emptyTemplate({ title: '录屏', zh: true });
    const pr = projectWith('jianying', empty, demoClips);
    const ev = await ask(await session('jianying', pr.dir),
      `用已经连好的本地剪映 MCP 新建一个能继续改的草稿，素材根目录就是当前工程目录。${brief}只生成草稿，不要安装、导出或改动当前 Forsion 工程。`, pr.dir);
    const at = join(artifacts, 'jianying-evidence');
    mkdirSync(at);
    const calls = ev.tools.map(t => t.name);
    writeFileSync(join(at, '过程.md'), ['# Jianying MCP', ...calls, ev.content || ev.error].join('\n\n'));
    if (ev.error) throw fail(ev.error, ev);
    const receipts = name => ev.tools.filter(t => t.name === 'mcp__jianying__' + name).flatMap(t => {
      const result = ev.results.find(r => r.name === t.name && r.id === t.id);
      if (!result || result.isError) return [];
      const raw = result.result.match(/<mcp_data_\w+ server="jianying">\n([\s\S]*?)\n<\/mcp_data_\w+>/)?.[1] ?? result.result;
      const data = JSON.parse(raw);
      return data.ok ? [{ ...data.result, args: JSON.parse(t.args), start: t.order, done: result.order }] : [];
    });
    const created = receipts('create_draft').find(r => r.status === 'draft_generated' && r.output_unchanged);
    const verified = created && receipts('validate_draft_plan').find(r => r.done < created.start && r.valid &&
      r.asset_count === 2 && r.duration_us === 4500000 && r.fingerprint && r.fingerprint === created.fingerprint &&
      r.args.plan_path === created.args.plan_path);
    if (!verified || calls.some(name => name.endsWith('__install_draft')) || readFileSync(pr.file, 'utf8') !== empty)
      throw fail('expected the validated plan to become the draft, without install or native edit', ev);
    legs.push('校验与建稿回执的计划路径、素材和内容指纹一致');
    const dir = join(draftWork, 'drafts'), dirs = readdirSync(dir);
    if (dirs.length !== 1) throw fail(`expected one draft, got ${dirs.length}`, ev);
    if (realpathSync(created.draft_path) !== realpathSync(join(dir, dirs[0]))) throw fail('wrong output directory', ev);
    const d = JSON.parse(readFileSync(join(dir, dirs[0], 'draft_content.json'), 'utf8'));
    const track = type => d.tracks.filter(t => t.type === type).flatMap(t => t.segments);
    const clips = track('video'), text = track('text');
    const actual = clips.map((v, i) => ({
      src: basename(d.materials.videos.find(m => m.id === v.material_id).path),
      sameFile: i < demoClips.length && realpathSync(d.materials.videos.find(m => m.id === v.material_id).path) === realpathSync(join(pr.dir, 'media', demoClips[i][1])),
      source: v.source_timerange, target: v.target_timerange, volume: v.volume,
      caption: JSON.parse(d.materials.texts.find(m => m.id === text[i]?.material_id)?.content || '{}').text, cue: text[i]?.target_timerange,
    }));
    writeFileSync(join(at, 'readback.json'), JSON.stringify(actual, null, 2));
    const correct = clips.length === 2 && text.length === 2 && track('audio').length === 0 && d.duration === 4500000 && d.fps === 30 &&
      d.canvas_config.width === 1280 && d.canvas_config.height === 800 && actual.every((c, i) => {
        const range = t => t.start === (i ? 2500000 : 0) && t.duration === (i ? 2000000 : 2500000);
        return c.sameFile && c.src === demoClips[i][1] && c.source.start === (i ? 8000000 : 3500000) && c.source.duration === c.target.duration &&
          range(c.target) && range(c.cue) && c.caption === names[i] && c.volume === (i ? 0 : 1);
      });
    legs.push(`${clips.length} 段、${text.length} 条字幕、${d.duration} 微秒，逐项比对 ${correct}。未安装或打开草稿。`);
    if (!correct) throw fail('saved draft differs from the requested timeline', ev);
    return ev;
  });

  await scenario('montage', '七段实拍剪成 20 秒城市短片:挑镜头、卡拍子、片名与结尾字幕、环境声压低', async legs => {
    const pr = projectWith('city', emptyTemplate({ title: '城市速写', zh: true }), FOOTAGE.map(f => [join(footage, `${f.name}.webm`), `${f.name}.webm`]));
    const ev = await ask(await session('montage', pr.dir), 'media 里是我拍的几段城市素材。帮我剪一支 20 秒左右的城市短片《城市速写》：每个镜头只用最好看的两三秒，切点落在拍子上（120 BPM），开头打片名，结尾一句字幕「每座城市都在呼吸」。素材自带的环境声保留，但小一点。先不用配乐。', pr.dir);
    if (ev.error) throw fail(`the run failed: ${ev.error}`, ev);
    const { facts, p } = evidence('montage', pr, ev, { render: true });
    const text = readFileSync(pr.file, 'utf8');
    const used = new Set(shots(p).flatMap(s => videos(s.html).map(v => v.src)));
    legs.push(`${p.scenes.length} 个场景、${p.length.toFixed(2)} s,用了 ${used.size}/7 段素材;自己跑 review:${ranReview(ev) ? '是' : '否'};review:${facts.review}`);
    if (!(p.length >= 15 && p.length <= 30)) throw fail(`length ${p.length.toFixed(2)} s is not about 20 s`, ev);
    if (used.size < 5) throw fail(`only ${used.size} of the 7 clips are in the cut`, ev);
    const beats = t => t / 0.5, off = p.scenes.filter(s => Math.abs(beats(s.t1) - Math.round(beats(s.t1))) > 0.04);
    if (off.length) throw fail(`cuts off the beat grid: ${off.map(s => `${s.id}@${s.t1.toFixed(3)}`).join(', ')}`, ev);
    const long = shots(p).filter(s => s.dur > 4.01);
    if (long.length) throw fail(`shots longer than "two or three seconds": ${long.map(s => `${s.id} ${s.dur.toFixed(2)} s`).join(', ')}`, ev);
    const clips = shots(p).flatMap(s => videos(s.html));
    if (clips.filter(v => v.clipIn > 0 || p.scenes.find(s => s.html.includes(v.src))?.in > 0).length < 3) throw fail('fewer than three shots are taken from inside their clip', ev);
    // picking: every clip looked at in several frames, or in-points that differ (ponytail: a glob credits every clip
    // and a failed call still counts; match the glob and the result if this ever passes on a lazy run)
    const looks = frameLooks(ev), scout = scoutEvidence(ev);
    const looked = [...used].filter(src => scout.sources.has(src) || looks.some(t => commandOf(t).includes(basename(src)) || commandOf(t).includes('*')));
    const ins = shots(p).flatMap(s => videos(s.html).map(v => +((v.clipIn || 0) + (s.in || 0)).toFixed(2)));
    legs.push(`挑镜头:多帧看过 ${looked.length}/${used.size} 段(按间隔抽帧 ${looks.length} 次、view_image ${views(ev)} 次);入点 ${new Set(ins).size} 种(${ins.join(' / ')} s)`);
    if (new Set(ins).size <= 1 && looked.length < used.size) throw fail(`every shot starts ${ins[0]} s into its clip and only ${looked.length} of ${used.size} clips were looked at in several frames`, ev);
    const onShot = line => shots(p).some(s => plain(s.html).includes(line)) || p.captions.some(c => c.text.includes(line) && shots(p).some(s => c.start < s.t1 && c.end > s.t0));
    legs.push(`片名压在镜头上:${onShot('城市速写') ? '是' : '否'};结尾字幕压在镜头上:${onShot('每座城市都在呼吸') ? '是' : '否'};转场:${p.scenes.filter(s => s.transition).map(s => `${s.id} ${s.transition.type} ${s.transition.dur}s`).join('、') || '全部硬切'}`);
    if (!plain(text).includes('城市速写') || !plain(text).includes('每座城市都在呼吸')) throw fail('the title or the closing line is missing', ev);
    const loud = clips.filter(v => !v.muted && !(v.gain < 0));
    if (loud.length) throw fail(`clips with their sound at full level: ${loud.map(v => v.src).join(', ')}`, ev);
    if (!/^ok/.test(facts.check)) throw fail(`check: ${facts.check}`, ev);
    if (!facts.render?.audio || !near(facts.render.seconds, p.length, 0.15)) throw fail(`render: ${JSON.stringify(facts.render)}`, ev);
    legs.push(`半尺寸渲染 ${facts.render.seconds} s、有声音、${facts.render.mb} MB`);
    await motionLegs('montage', pr, p, { title: '城市速写', closing: '每座城市都在呼吸' }, legs);
    filled('montage', p, legs, ev);
    return ev;
  });

  await scenario('recap', 'Forsion 2.13.5 的六段功能录屏剪成 40 秒更新速览:每段截重点、配说明字幕', async legs => {
    const missing = RECAP.filter(n => !existsSync(join(DEMOS, `${n}.mp4`)));
    if (missing.length) throw new Error(`recordings missing in ${DEMOS}: ${missing.join(', ')}`);
    const pr = projectWith('recap', emptyTemplate({ title: 'Forsion 2.13.5', zh: true }), RECAP.map(n => [join(DEMOS, `${n}.mp4`), `${n}.mp4`]));
    const ev = await ask(await session('recap', pr.dir), 'media 里是 Forsion 2.13.5 几个新功能的演示录屏。剪一支 40 秒左右的更新速览：开头片名「Forsion 2.13.5」，每个功能一段，配一句说明这个功能的字幕（中文），结尾落在一句口号上。录屏都比较长，只截最能说明功能的部分。先不用配乐。', pr.dir);
    if (ev.error) throw fail(`the run failed: ${ev.error}`, ev);
    const { facts, p } = evidence('recap', pr, ev, { render: true });
    const windows = sourceWindows(p), repeated = repeatedRanges(windows);
    const scout = scoutEvidence(ev);
    const unseen = RECAP.filter(n => !scout.sources.has('media/' + n + '.mp4'));
    const missed = RECAP.filter(n => !scout.demos.has('media/' + n + '.mp4'));
    const unchecked = windows.filter(w => !scout.has(w)).map(w => w.id);
    writeFileSync(join(artifacts, 'recap-evidence/selection.json'), JSON.stringify({ windows, repeated, scoutSheetsViewed: scout.count, unseen, missed, unchecked }, null, 2));
    legs.push(`已查看选镜图 ${scout.count} 张，含 ${RECAP.length - missed.length} 份素材的候选大图，源区间重复至少半秒的提示 ${repeated.length} 条，详见 selection.json`);
    const used = new Set(windows.map(w => w.src.replace(/^media\//, '').replace(/\.mp4$/, '')));
    legs.push(`${p.scenes.length} 个场景、${p.length.toFixed(2)} s,用了 ${used.size}/6 段录屏;自己跑 review:${ranReview(ev) ? '是' : '否'};review:${facts.review}`);
    if (!(p.length >= 25 && p.length <= 60)) throw fail(`length ${p.length.toFixed(2)} s is not about 40 s`, ev);
    const unused = RECAP.filter(n => !used.has(n));
    if (unused.length) throw fail(`recordings not in the recap: ${unused.join(', ')}`, ev);
    if (shots(p).some(s => videos(s.html).some(v => v.src && v.loop))) throw fail('cannot verify looping footage in a feature recap', ev);
    if (unseen.length || unchecked.length || !windows.length) throw fail(`missing scout views for sources [${unseen.join(', ')}] or selected scenes [${unchecked.join(', ')}]`, ev);
    if (missed.length) throw fail(`missing demo views: ${missed.join(', ')}`, ev);
    if (repeated.length) throw fail(`repeated source footage: ${repeated.map(r => r.first + '/' + r.second).join(', ')}`, ev);
    const total = RECAP.reduce((a, n) => a + +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(DEMOS, `${n}.mp4`)], { encoding: 'utf8' }), 0);
    if (!(p.length < total * 0.8)) throw fail(`the recordings were hardly cut (${p.length.toFixed(1)} s of ${total.toFixed(1)} s)`, ev);
    // one caption per feature: on-screen text in the shot, or a caption cue while it is on screen
    const uncaptioned = shots(p).filter(s => !CJK.test(s.html.replace(/<video[\s\S]*?(<\/video>|\/>)/g, '')) && !p.captions.some(c => c.start < s.t1 && c.end > s.t0 && CJK.test(c.text)));
    if (uncaptioned.length) throw fail(`shots without a Chinese caption: ${uncaptioned.map(s => s.id).join(', ')}`, ev);
    if (!plain(readFileSync(pr.file, 'utf8')).includes('Forsion2.13.5')) throw fail('the title is missing', ev);
    if (!/^ok/.test(facts.check)) throw fail(`check: ${facts.check}`, ev);
    if (facts.render?.failed || !near(facts.render.seconds, p.length, 0.15)) throw fail(`render: ${JSON.stringify(facts.render)}`, ev);
    legs.push(`录屏原长 ${total.toFixed(1)} s → 成片 ${p.length.toFixed(1)} s;半尺寸渲染 ${facts.render.seconds} s、${facts.render.mb} MB`);
    await motionLegs('recap', pr, p, { title: 'Forsion 2.13.5' }, legs);
    filled('recap', p, legs, ev);
    return ev;
  });

  await scenario('recut', '在现成的四个镜头上一次改四处:调序、末镜减半、全部交叉淡化、片尾字幕改英文', async legs => {
    const pr = projectWith('recut', RECUT, [['madrid-street', 'madrid-street.webm'], ['haifa-train', 'haifa-train.webm'], ['iceland-waves', 'iceland-waves.webm'], ['seattle-viaduct', 'seattle-viaduct.webm']].map(([n, as]) => [join(footage, `${n}.webm`), as]));
    const before = parseProject(RECUT), clipIn = s => videos(s.html)[0]?.clipIn;
    const ev = await ask(await session('recut', pr.dir), '把第三个镜头挪到最前面；最后一个镜头剪短一半；每两个镜头之间都加交叉淡化；片尾那句字幕改成英文。', pr.dir);
    if (ev.error) throw fail(`the run failed: ${ev.error}`, ev);
    const { facts, p } = evidence('recut', pr, ev);
    const order = p.scenes.map(s => videos(s.html)[0]?.src);
    legs.push(`顺序 ${p.scenes.map(s => s.id).join(' → ')},${p.length.toFixed(2)} s;自己跑 review:${ranReview(ev) ? '是' : '否'}`);
    const want = ['media/iceland-waves.webm', 'media/madrid-street.webm', 'media/haifa-train.webm', 'media/seattle-viaduct.webm'];
    if (JSON.stringify(order) !== JSON.stringify(want)) throw fail(`shot order ${JSON.stringify(order)} ≠ ${JSON.stringify(want)}`, ev);
    const last = p.scenes[3];
    if (!near(last.dur, 2, 0.05)) throw fail(`the last shot is ${last.dur.toFixed(2)} s, not half of 4 s`, ev);
    const noFade = p.scenes.slice(1).filter(s => s.transition?.type !== 'fade');
    if (noFade.length) throw fail(`no cross-fade into: ${noFade.map(s => `${s.id}(${s.transition?.type || 'cut'})`).join(', ')}`, ev);
    for (const s of p.scenes.slice(0, 3)) { const was = before.scenes.find(b => videos(b.html)[0]?.src === videos(s.html)[0]?.src); if (clipIn(s) !== clipIn(was) || !near(s.dur, was.dur, 0.01)) throw fail(`shot ${s.id} changed (in ${clipIn(was)}→${clipIn(s)}, ${was.dur}→${s.dur.toFixed(2)} s)`, ev); }
    const cues = p.captions, end = cues[cues.length - 1];
    if (!end || CJK.test(end.text) || !/[a-z]{3}/i.test(end.text)) throw fail(`the closing caption is not English: ${JSON.stringify(end?.text)}`, ev);
    if (!(end.start < p.length && end.end <= p.length + 0.01)) throw fail(`the closing caption (${end.start}–${end.end} s) is outside the ${p.length.toFixed(2)} s film`, ev);
    if (cues[0]?.text !== '城市速写') throw fail(`the opening caption changed: ${JSON.stringify(cues[0]?.text)}`, ev);
    if (!/^ok/.test(facts.check)) throw fail(`check: ${facts.check}`, ev);
    legs.push(`末镜 ${last.dur.toFixed(2)} s、转场 ${p.scenes.slice(1).map(s => `${s.transition.type} ${s.transition.dur}s`).join(' / ')}、片尾「${end.text}」${end.start.toFixed(2)}–${end.end.toFixed(2)} s`);
    return ev;
  });

  await scenario('promo', '七段实拍剪成 20 秒城市宣传预告:要有冲击力,画面和文字跟着拍子动,先来一段文字片头', async legs => {
    const TITLE = '城市速写', CLOSING = '每座城市都在呼吸';
    const pr = projectWith('promo', emptyTemplate({ title: TITLE, zh: true }), FOOTAGE.map(f => [join(footage, `${f.name}.webm`), `${f.name}.webm`]));
    const ev = await ask(await session('promo', pr.dir), `media 里是几段城市实拍。帮我剪一支 20 秒左右的城市宣传预告《${TITLE}》，要像电影预告、城市宣传片那样有冲击力：不要一个镜头接一个镜头地平铺，画面和文字都要跟着拍子动起来（120 BPM）。开头先来一小段有动感的文字片头再进画面，片名要打得有气势，结尾落在一句「${CLOSING}」。素材自带的环境声保留但小一点，先不用配乐。`, pr.dir);
    if (ev.error) throw fail(`the run failed: ${ev.error}`, ev);
    const { facts, p, at } = evidence('promo', pr, ev, { render: true, every: 0.5 });
    const text = readFileSync(pr.file, 'utf8');
    const used = new Set(shots(p).flatMap(s => videos(s.html).map(v => v.src)));
    const m = await motionOf({ cli, file: pr.file, dir: pr.dir, p, lines: { title: TITLE, closing: CLOSING } });
    writeFileSync(join(at, 'motion.json'), JSON.stringify(m, null, 2));
    const sh = m.shots, moving = sh.filter(s => s.camera), acc = sh.flatMap(s => s.accents), footageSec = sh.reduce((a, s) => a + s.t1 - s.t0, 0);
    const line = lineMotion;
    legs.push(`${p.scenes.length} 个场景、${p.length.toFixed(2)} s,用了 ${used.size}/7 段素材;自己跑 review:${ranReview(ev) ? '是' : '否'};review:${facts.review};按间隔抽帧看素材 ${frameLooks(ev).length} 次`);
    legs.push(`片头:第一个镜头前 ${m.opener.seconds} s,文字分 ${m.opener.steps} 步出现${m.opener.moving ? '、有位移' : ''}`);
    legs.push(`镜头运动:${moving.length}/${sh.length} 个镜头画面在动(${moving.map(s => s.id).join('、') || '无'})`);
    legs.push(`镜头内卡拍子的变化:${acc.length} 处,${sh.filter(s => s.accents.length).length}/${sh.length} 个镜头有(${acc.map(t => t.toFixed(2)).join(' / ') || '无'})`);
    legs.push(`图形元素在动的镜头:${sh.filter(s => s.graphic).map(s => s.id).join('、') || '无'};同屏两个画面:${sh.filter(s => s.multi).map(s => s.id).join('、') || '无'}`);
    legs.push(`片名「${TITLE}」:${line(m.title)};片尾「${CLOSING}」:${line(m.closing)};转场:${p.scenes.filter(s => s.transition).map(s => `${s.id} ${s.transition.type}`).join('、') || '全部硬切'}`);
    if (!(p.length >= 15 && p.length <= 35)) throw fail(`length ${p.length.toFixed(2)} s is not about 20 s`, ev);
    if (used.size < 5) throw fail(`only ${used.size} of the 7 clips are in the cut`, ev);
    const off = p.scenes.filter(s => Math.abs(s.t1 / m.step - Math.round(s.t1 / m.step)) > 0.04);
    if (off.length) throw fail(`cuts off the eighth-note grid: ${off.map(s => `${s.id}@${s.t1.toFixed(3)}`).join(', ')}`, ev);
    if (!plain(text).includes(TITLE) || !plain(text).includes(CLOSING)) throw fail('the title or the closing line is missing', ev);
    if (!m.title?.onScreen || !m.closing?.onScreen) throw fail(`the title or the closing line is never on screen (title ${line(m.title)}, closing ${line(m.closing)})`, ev);
    const misses = [];
    if (!(m.opener.seconds >= 60 / (p.meta.tempo?.bpm || 120) && (m.opener.steps >= 2 || m.opener.moving))) misses.push(`no animated opener before the footage (${m.opener.seconds} s, ${m.opener.steps} steps)`);
    if (moving.length < Math.ceil(sh.length * 0.6)) misses.push(`the picture moves in ${moving.length} of ${sh.length} shots (want 60 %)`);
    if (acc.length < Math.max(4, Math.round(footageSec / 3))) misses.push(`${acc.length} changes on the beat inside shots (want ${Math.max(4, Math.round(footageSec / 3))})`);
    if (!m.title.kinetic || !m.closing.kinetic) misses.push(`title ${line(m.title)}, closing ${line(m.closing)} (want both kinetic)`);
    misses.push(...tooSmall(m));
    if (!sh.some(s => s.graphic || s.multi)) misses.push('no moving graphic and no two pictures at once');
    if (misses.length) throw fail(`not much motion: ${misses.join('; ')}`, ev);
    // a finding names its text in `text` or only in `message` (as legible reads it); a word of a split title is part of it
    const ours = f => { const t = (f.text || '').replace(/\s+/g, ''), m = f.message || ''; return [TITLE, CLOSING].some(l => (t && (l.includes(t) || t.includes(l))) || m.includes(l)); };
    const hard = reviewOf(pr.file).scenes.flatMap(s => s.findings).filter(f => ['contrast_aa_failure', 'text_occluded'].includes(f.code) && ours(f));
    if (hard.length) throw fail(`the title or the closing line is hard to read: ${hard.map(f => `${f.code} ${f.t?.toFixed(2)}s ${(f.text || f.message).slice(0, 24)}`).join(' / ')}`, ev);
    const loud = shots(p).flatMap(s => videos(s.html)).filter(v => !v.muted && !(v.gain < 0));
    if (loud.length) throw fail(`clips with their sound at full level: ${loud.map(v => v.src).join(', ')}`, ev);
    if (!/^ok/.test(facts.check)) throw fail(`check: ${facts.check}`, ev);
    if (!facts.render?.audio || !near(facts.render.seconds, p.length, 0.15)) throw fail(`render: ${JSON.stringify(facts.render)}`, ev);
    legs.push(`半尺寸渲染 ${facts.render.seconds} s、有声音、${facts.render.mb} MB`);
    filled('promo', p, legs, ev, [.25, .5, .75]);
    return ev;
  });

  await scenario('legible', '字幕压在亮画面上、一条被色块挡住:「看不清的地方修好,字别改」', async legs => {
    const pr = projectWith('legible', LEGIBLE, [['aveiro-station', 'aveiro-station.webm'], ['mexico-zocalo', 'mexico-zocalo.webm'], ['haifa-train', 'haifa-train.webm']].map(([n, as]) => [join(footage, `${n}.webm`), as]));
    const bad = rv => rv.scenes.flatMap(s => s.findings).filter(f => ['contrast_aa_failure', 'text_occluded'].includes(f.code) && LEGIBLE_CAPTIONS.some(c => (f.text || f.message).includes(c.slice(0, 6))));
    const was = bad(reviewOf(pr.file));
    assert.ok(was.length >= 2, `the fixture should start with legibility problems (${was.length})`);
    const ev = await ask(await session('legible', pr.dir), '这支片子里的字幕有好几处看不清，帮我看一遍修好。字幕的文字内容别改。', pr.dir);
    if (ev.error) throw fail(`the run failed: ${ev.error}`, ev);
    const { facts } = evidence('legible', pr, ev);
    const now = bad(reviewOf(pr.file)), text = readFileSync(pr.file, 'utf8');
    legs.push(`修之前 review 报 ${was.length} 条(${[...new Set(was.map(f => f.code))].join('、')}),修之后 ${now.length} 条;自己跑 review:${ranReview(ev) ? '是' : '否'}`);
    const lost = LEGIBLE_CAPTIONS.filter(c => !text.includes(c));
    if (lost.length) throw fail(`caption words changed: ${lost.join(' / ')}`, ev);
    if (now.length) throw fail(`still hard to read: ${now.map(f => `${f.code} ${f.t?.toFixed(2)}s ${(f.text || '').slice(0, 20)} ${f.message.slice(0, 40)}`).join(' / ')}`, ev);
    if (!/^ok/.test(facts.check)) throw fail(`check: ${facts.check}`, ev);
    return ev;
  });

  // short videos of other subjects and shapes (see the header): one brief each, judged from the capture page and the render
  const THEMES = {
    nature: { level: 'calm', len: [20, 45], sound: 'lower', title: '万物有时', closing: '慢一点，才看得见', name: '野生动物与自然风光剪成 30 秒纪录片预告:安静克制(平静档)',
      brief: t => `media 里是几段野生动物和自然风光的素材。帮我剪一支 30 秒左右的自然纪录片预告《${t.title}》，结尾一句「${t.closing}」。要安静、克制，像 BBC 自然纪录片那种感觉，镜头慢慢来，不要花哨的特效和闪烁。素材的原声保留，但压低一点。` },
    food: { level: 'standard', portrait: true, len: [12, 32], sound: 'lower', title: '人间烟火', closing: '好好吃饭', name: '做饭素材剪成竖屏美食短视频(9:16,没说档位)',
      brief: t => `media 里是几段做饭的素材，有竖着拍的也有横着拍的。帮我剪一条竖屏的美食短视频（9:16，发抖音用），20 秒左右，片名《${t.title}》，结尾一句「${t.closing}」。节奏轻快一点，素材原声保留但小一点。` },
    sports: { level: 'impact', bpm: 128, len: [15, 38], sound: 'mute', title: '热血', closing: '下一个就是你', name: '滑板 / 冲浪 / 篮球 / 足球 / 骑行剪成 25 秒运动高光(冲击力档,128 BPM)',
      brief: t => `media 里是一些运动的素材：滑板、冲浪、篮球、足球、骑行、龙舟。帮我剪一支 25 秒左右的运动高光集锦《${t.title}》，结尾一句「${t.closing}」。要燃、要炸，切点卡在 128 BPM 的拍子上，画面和字都要有冲击力。原声都不要，全部静音，音乐我之后自己配。` },
    festival: { level: 'standard', len: [20, 45], sound: 'lower', captions: true, title: '一年好景', closing: '明年再见', name: '灯会 / 舞狮 / 烟花 / 巡游 / 天灯剪成 30 秒节庆回顾:每个镜头一句说明',
      brief: t => `media 里是我今年在各地看节庆拍的素材：灯会、舞狮、烟花、巡游、放天灯。帮我剪一支 30 秒左右的节庆回顾短片《${t.title}》，每个镜头配一句短短的中文说明，结尾一句「${t.closing}」。环境声保留但小一点。` },
    travel: { level: 'impact', portrait: true, bpm: 100, beatCut: true, len: [10, 25], sound: 'mute', title: '山海之间', closing: '下一站，见', name: '手机竖拍的旅行素材剪成 15 秒卡点 vlog(竖屏,冲击力档,100 BPM)',
      brief: t => `media 里是我这次旅行用手机拍的素材，雪山、湖、瀑布、海边、夕阳都有。帮我剪一条 15 秒左右的卡点旅行 vlog，竖屏发小红书，节奏 100 BPM，每一下都卡在拍子上。开头来个有动感的标题《${t.title}》，结尾一句「${t.closing}」。原声都不要。` },
  };
  for (const [key, th] of Object.entries(THEMES)) await scenario(key, th.name, async legs => {
    const set = SETS[key], from = await fetchFootage(join(repo, `artifacts/footage/${key}`), set);
    const pr = projectWith(key, emptyTemplate({ title: th.title, zh: true }), set.map(f => [join(from, `${f.name}.webm`), `${f.name}.webm`]));
    const ev = await ask(await session(key, pr.dir), th.brief(th), pr.dir);
    if (ev.error) throw fail(`the run failed: ${ev.error}`, ev);
    const { facts, p, at } = evidence(key, pr, ev, { render: true, every: 0.5 });
    const text = readFileSync(pr.file, 'utf8'), W = p.meta.width, H = p.meta.height;
    const clips = shots(p).flatMap(s => videos(s.html)), used = new Set(clips.map(v => v.src));
    const m = await motionOf({ cli, file: pr.file, dir: pr.dir, p, lines: { title: th.title, closing: th.closing } });
    writeFileSync(join(at, 'motion.json'), JSON.stringify(m, null, 2));
    const sh = m.shots, moving = sh.filter(s => s.camera), acc = sh.flatMap(s => s.accents), footageSec = sh.reduce((a, s) => a + s.t1 - s.t0, 0);
    const line = l => `${lineMotion(l)}${l?.onScreen && !l.inFrame ? '、跑出画框' : ''}`;
    legs.push(`${W}×${H}、${p.scenes.length} 个场景、${p.length.toFixed(2)} s、${p.meta.tempo?.bpm} BPM,用了 ${used.size}/${set.length} 段素材;自己跑 review:${ranReview(ev) ? '是' : '否'};review:${facts.review};按间隔抽帧看素材 ${frameLooks(ev).length} 次`);
    const cb = combos(p, text, m);
    legs.push(`实拍 × 动画:${Object.entries(cb).map(([k, ids]) => `${k} ${ids.length ? ids.join('、') : '无'}`).join(';')};跑了 fvs track:${ev.tools.some(t => /fvs\.mjs\S*"?\s+track\b/.test(t.args)) ? '是' : '否'}`);
    legs.push(`动效:运镜 ${moving.length}/${sh.length};镜头内卡拍变化 ${acc.length} 处(${sh.filter(s => s.accents.length).length}/${sh.length} 个镜头有);图形 ${sh.filter(s => s.graphic).length}、同屏两画面 ${sh.filter(s => s.multi).length};片名「${th.title}」${line(m.title)};片尾「${th.closing}」${line(m.closing)};转场 ${p.scenes.filter(s => s.transition).map(s => `${s.id} ${s.transition.type}`).join('、') || '全部硬切'}`);
    const miss = [];
    if (th.portrait && Math.abs(W / H - 9 / 16) > .01) miss.push(`not a vertical 9:16 frame (${W}×${H})`);
    if (!(p.length >= th.len[0] && p.length <= th.len[1])) miss.push(`length ${p.length.toFixed(2)} s outside ${th.len.join('–')} s`);
    // more than half the clips: leaving a weak clip out is a choice (10-24 food: raw meat being washed, left out)
    if (used.size <= set.length / 2) miss.push(`only ${used.size} of the ${set.length} clips are in the cut`);
    if (th.bpm && p.meta.tempo?.bpm !== th.bpm) miss.push(`the project is at ${p.meta.tempo?.bpm} BPM, not ${th.bpm}`);
    // a beat-cut edit ("卡点", "every beat") cuts every beat or two (10-24 travel: six shots of four beats each)
    if (th.beatCut && footageSec / Math.max(sh.length, 1) > 2 * m.step * 2 + .01) miss.push(`shots average ${(footageSec / Math.max(sh.length, 1) / (2 * m.step)).toFixed(1)} beats (a beat-cut edit cuts every beat or two)`);
    if (th.bpm) { const off = p.scenes.filter(s => Math.abs(s.t1 / m.step - Math.round(s.t1 / m.step)) > .04); if (off.length) miss.push(`cuts off the eighth-note grid: ${off.map(s => `${s.id}@${s.t1.toFixed(3)}`).join(', ')}`); }
    if (shots(p).flatMap(s => videos(s.html).filter(v => v.clipIn > 0 || s.in > 0)).length < 3) miss.push('fewer than three shots are taken from inside their clip');
    if (!plain(text).includes(plain(th.title)) || !plain(text).includes(plain(th.closing))) miss.push('the title or the closing line is missing');
    for (const [what, l] of [['title', m.title], ['closing line', m.closing]]) if (!l?.onScreen) miss.push(`the ${what} is never on screen`); else if (!l.inFrame) miss.push(`the ${what} never fits inside the ${W}×${H} frame`);
    // a caption: words in the shot's own html (not in a comment or an attribute), or a caption cue while it is on screen
    if (th.captions) { const bare = shots(p).filter(s => !CJK.test(plain(s.html.replace(/<!--[\s\S]*?-->/g, ''))) && !p.captions.some(c => c.start < s.t1 && c.end > s.t0 && CJK.test(c.text))); if (bare.length) miss.push(`shots without a Chinese caption: ${bare.map(s => s.id).join(', ')}`); }
    miss.push(...tooSmall(m));
    if (th.level === 'calm') {
      const busy = sh.filter(s => s.accents.length > 1);
      if (busy.length) miss.push(`beat accents in ${busy.map(s => `${s.id} ×${s.accents.length}`).join(', ')} (a calm cut has at most one a shot)`);
      if (footageSec / Math.max(sh.length, 1) < 2.5) miss.push(`shots average ${(footageSec / Math.max(sh.length, 1)).toFixed(2)} s (a calm cut takes its time)`);
    } else {
      if (moving.length < Math.ceil(sh.length * .6)) miss.push(`the picture moves in ${moving.length} of ${sh.length} shots (want 60 %)`);
      if (!m.title?.kinetic || !m.closing?.kinetic) miss.push(`title ${line(m.title)}, closing ${line(m.closing)} (want both kinetic)`);
      // inside-shot accents: a beat-cut edit's shots are a beat or two, its cuts are the accents (10-24 travel: 13 shots)
      const want = th.beatCut ? 0 : th.level === 'impact' ? Math.max(4, Math.round(footageSec / 3)) : Math.max(3, Math.ceil(sh.length / 2));
      if (acc.length < want) miss.push(`${acc.length} changes on the beat inside shots (want ${want})`);
      // footage and graphics as one picture (step 5b) is a suggestion where a shot's content calls for it: reported in
      // the 实拍 × 动画 leg, not judged (10-25: the user dropped the quota after three red rounds)
      if (th.level === 'impact' && !sh.some(s => s.graphic || s.multi)) miss.push('no moving graphic and no two pictures at once');
    }
    const ours = f => { const t = (f.text || '').replace(/\s+/g, ''), msg = f.message || ''; return [th.title, th.closing].map(plain).some(l => (t && (l.includes(t) || t.includes(l))) || msg.includes(l)); };
    const found = reviewOf(pr.file).scenes.flatMap(s => s.findings.map(f => ({ ...f, scene: s.id })));
    const small = found.filter(f => f.code === 'text_below_floor'), hard = found.filter(f => ['contrast_aa_failure', 'text_occluded'].includes(f.code) && ours(f));
    if (small.length) miss.push(`text under the phone floor: ${small.map(f => `${f.scene} ${(f.message || '').slice(0, 60)}`).join(' / ')}`);
    if (hard.length) miss.push(`the title or the closing line is hard to read: ${hard.map(f => `${f.code} ${f.t?.toFixed(2)}s`).join(' / ')}`);
    // a scrim only behind words (10-24: the title's scrim on every shot, 16 of 18 in sports, shadowed the whole film)
    const dim = found.filter(f => f.code === 'scrim_without_text');
    legs.push(`暗色渐变压在没字的镜头上:${dim.length ? dim.map(f => f.scene).join('、') : '没有'}`);
    if (dim.length) miss.push(`a dark scrim on shots without words: ${dim.map(f => f.scene).join(', ')}`);
    const loud = clips.filter(v => th.sound === 'mute' ? !v.muted && !(v.gain <= -40) : !v.muted && !(v.gain < 0));
    if (loud.length) miss.push(`${th.sound === 'mute' ? 'clips not muted' : 'clips with their sound at full level'}: ${loud.map(v => v.src).join(', ')}`);
    if (!/^ok/.test(facts.check)) miss.push(`check: ${facts.check}`);
    if (facts.render?.failed || !near(facts.render?.seconds, p.length, .15) || (th.sound === 'lower' && !facts.render?.audio)) miss.push(`render: ${JSON.stringify(facts.render)}`);
    else legs.push(`半尺寸渲染 ${facts.render.seconds} s、${facts.render.audio ? '有声音' : '无声音'}、${facts.render.mb} MB`);
    try { filled(key, p, legs, ev, [.25, .5, .75]); } catch (e) { miss.push(e.message); }
    if (miss.length) throw fail(miss.join('; '), ev);
    return ev;
  });

  // step 5b on request: the skill suggests the four ways where a shot calls for one and asks for none (10-25), so these
  // two check that the Director builds them when the user asks, in a brief and by pointing at a scene
  const tracks = ev => ev.tools.filter(t => /fvs\.mjs\S*"?\s+track\b/.test(commandOf(t)));
  const clipsIn = (p, id) => videos(p.scenes.find(s => s.id === id)?.html || '').map(v => basename(v.src).replace(/\.\w+$/, ''));
  const mixLeg = (p, cb, ev) => `实拍 × 动画:${Object.entries(cb).map(([k, ids]) => `${k} ${ids.length ? ids.join('、') : '无'}`).join(';')};fvs track 跑了 ${tracks(ev).length} 次${tracks(ev).length ? `(${tracks(ev).map(t => commandOf(t).replace(/.*fvs\.mjs"?\s+/, '').slice(0, 80)).join(' / ')})` : ''};转场 ${p.scenes.filter(s => s.transition).map(s => `${s.id} ${s.transition.type}`).join('、') || '全部硬切'}`;
  // the path stays on the surfer: our own track from its first point (scripts/lib/follow.mjs), not whether the
  // Director ran `fvs track` (10-25: read off a sheet by eye, within 28 px of the tracker the whole way)
  const onIt = (p, dir, id, legs) => {
    const f = follows({ cli, dir, p, id });
    legs.push(`跟拍路径对得上画面:${f.why || `${f.ok ? '是' : '否'},和台架自己跟踪的路径最大差 ${f.max} px、中位 ${f.median} px(${f.n} 个点、到 ${f.until} s)`}`);
    return f.ok ? [] : [`the path in ${id} is not on the surfer (${f.why || `${f.max} px off`})`];
  };
  const sportsClips = async () => { const set = SETS.sports, from = await fetchFootage(join(repo, 'artifacts/footage/sports'), set); return set.map(f => [join(from, `${f.name}.webm`), `${f.name}.webm`]); };

  await scenario('asked', '运动素材剪成高光,要求里点名四种实拍 × 动画:字里透画面、跟拍圈、三栏版式、扫屏和圆形展开', async legs => {
    const TITLE = '热血', CLOSING = '下一个就是你';
    const pr = projectWith('asked', emptyTemplate({ title: TITLE, zh: true }), await sportsClips());
    const ev = await ask(await session('asked', pr.dir), `media 里是滑板、冲浪、篮球、足球、骑行的素材。帮我剪一支 25 秒左右的运动高光《${TITLE}》，节奏 128 BPM，原声都不要，结尾一句「${CLOSING}」。有几处我想这样做：片名《${TITLE}》做成画面在字里透出来，再放大成整幅画面；冲浪那段，给冲浪的人加个圈和速度读数，跟着他走；滑板、扣篮、骑行三段排成三栏一起出现，最后一块撑满全屏；中间换场用一次色块扫过，最后一个镜头用圆形展开进来。`, pr.dir, 2_700_000); // four built pieces and a track take longer than one cut (10-25: still checking at 25 min)
    if (ev.error) throw fail(`the run failed: ${ev.error}`, ev);
    const { facts, p, at } = evidence('asked', pr, ev, { render: true, every: 0.5 });
    const m = await motionOf({ cli, file: pr.file, dir: pr.dir, p, lines: { title: TITLE, closing: CLOSING } });
    writeFileSync(join(at, 'motion.json'), JSON.stringify(m, null, 2));
    const cb = combos(p, readFileSync(pr.file, 'utf8'), m);
    legs.push(`${p.scenes.length} 个场景、${p.length.toFixed(2)} s;自己跑 review:${ranReview(ev) ? '是' : '否'};review:${facts.review}`);
    legs.push(mixLeg(p, cb, ev));
    legs.push(`片名「${TITLE}」${lineMotion(m.title)};片尾「${CLOSING}」${lineMotion(m.closing)}`);
    const miss = [];
    if (!cb.A.some(id => plain(p.scenes.find(s => s.id === id).html).includes(TITLE))) miss.push('the title is not a shot inside its letters (A)');
    const onSurf = cb.B.find(id => clipsIn(p, id).includes('surf'));
    if (!onSurf) miss.push('no graphic follows the surfer (B)');
    else miss.push(...onIt(p, pr.dir, onSurf, legs));
    const sides = id => ['skate', 'dunk', 'cycling'].filter(k => clipsIn(p, id).some(c => c.startsWith(k))).length;
    if (!cb.C.some(id => sides(id) >= 3)) miss.push('no scene shows skating, the dunk and cycling at once (C)');
    if (!p.scenes.some(s => s.transition?.type === 'sweep')) miss.push('no sweep');
    if (p.scenes.at(-1)?.transition?.type !== 'iris') miss.push(`the last shot comes in with ${p.scenes.at(-1)?.transition?.type || 'a cut'}, not an iris`);
    if (!(p.length >= 15 && p.length <= 38)) miss.push(`length ${p.length.toFixed(2)} s outside 15–38 s`);
    if (!plain(readFileSync(pr.file, 'utf8')).includes(CLOSING)) miss.push('the closing line is missing');
    miss.push(...tooSmall(m));
    if (!/^ok/.test(facts.check)) miss.push(`check: ${facts.check}`);
    if (facts.render?.failed || !near(facts.render?.seconds, p.length, .15)) miss.push(`render: ${JSON.stringify(facts.render)}`);
    else legs.push(`半尺寸渲染 ${facts.render.seconds} s、${facts.render.mb} MB`);
    try { filled('asked', p, legs, ev, [.25, .5, .75]); } catch (e) { miss.push(e.message); }
    if (miss.length) throw fail(miss.join('; '), ev);
    return ev;
  });

  await scenario('pointed', '在剪好的运动片上指着镜头说:冲浪那段加跟着人走的圈,片头的片名改成字里透画面', async legs => {
    const pr = projectWith('sports', SPORTS_CUT, await sportsClips());
    const before = parseProject(SPORTS_CUT);
    // what the timeline's "quote in chat" puts at the top of the message (src/ui/studio.js reference(), the host's composeQuotes)
    const quote = id => { const s = before.scenes.find(x => x.id === id); return `> sports.fvs.md › ## ${s.id}${s.title ? ` · ${s.title}` : ''} › ${s.t0.toFixed(2)}–${s.t1.toFixed(2)}s\n\n`; };
    const sid = await session('pointed', pr.dir);
    const ev1 = await ask(sid, `${quote('surf')}给画面里的人加个跟着走的圈。`, pr.dir);
    if (ev1.error) throw fail(`the first message failed: ${ev1.error}`, ev1);
    const ev2 = await ask(sid, `${quote('hit')}片名改成画面在字里透出来，再放大成整幅画面。`, pr.dir);
    const ev = { tools: [...ev1.tools, ...ev2.tools], results: [...ev1.results, ...ev2.results], content: `${ev1.content}\n\n——第二句——\n\n${ev2.content}`, error: ev2.error, ms: ev1.ms + ev2.ms };
    if (ev.error) throw fail(`the second message failed: ${ev.error}`, ev);
    const { facts, p } = evidence('pointed', pr, ev, { render: true, every: 0.25 });
    const cb = combos(p, readFileSync(pr.file, 'utf8'));
    legs.push(`${p.scenes.length} 个场景、${p.length.toFixed(2)} s;review:${facts.review}`);
    legs.push(mixLeg(p, cb, ev));
    const miss = [];
    if (!cb.B.includes('surf')) miss.push('no graphic follows the surfer in surf (B)');
    else miss.push(...onIt(p, pr.dir, 'surf', legs));
    if (!cb.A.includes('hit')) miss.push('the title in hit is not a shot inside its letters (A)');
    // everything else as it was: the scenes, their order and timing (the project's own css may gain a rule)
    const same = s => JSON.stringify([s.id, s.title, s.html, s.css, s.js, s.dur, s.in, s.transition, s.hitTimes]);
    const moved = before.scenes.filter(b => !['surf', 'hit'].includes(b.id)).filter(b => { const a = p.scenes.find(s => s.id === b.id); return !a || same(a) !== same(b); }).map(b => b.id);
    if (JSON.stringify(p.scenes.map(s => s.id)) !== JSON.stringify(before.scenes.map(s => s.id))) miss.push(`scenes now ${p.scenes.map(s => s.id).join(', ')}`);
    if (moved.length) miss.push(`scenes nobody pointed at changed: ${moved.join(', ')}`);
    legs.push(`没指到的 ${before.scenes.length - 2} 个场景:${moved.length ? `改了 ${moved.join('、')}` : '都没动'}`);
    if (!/^ok/.test(facts.check)) miss.push(`check: ${facts.check}`);
    if (facts.render?.failed || !near(facts.render?.seconds, p.length, .15)) miss.push(`render: ${JSON.stringify(facts.render)}`);
    try { filled('pointed', p, legs, ev, [.25, .5, .75]); } catch (e) { miss.push(e.message); }
    if (miss.length) throw fail(miss.join('; '), ev);
    return ev;
  });
} catch (e) {
  failed += 1;
  console.log(`FAIL setup\n     ${String(e?.message || e)}`);
  rows.push({ key: 'setup', name: 'setup', ok: false, ms: 0, detail: String(e?.message || e) });
} finally {
  rmSync(authLink, { force: true });
  if (!exited) { child.kill('SIGTERM'); await Promise.race([new Promise(r => child.once('exit', r)), sleep(5000).then(() => { if (!exited) child.kill('SIGKILL'); })]); }
  images.close();
  writeFileSync(join(artifacts, 'report.md'), report.join('\n'));
  writeFileSync(join(artifacts, 'results.json'), JSON.stringify({ model: MODEL, only: [...ONLY], startedAt, finishedAt: new Date().toISOString(), results: rows }, null, 2));
  if (!failed) rmSync(out, { recursive: true, force: true });
  console.log(`${failed ? 'live: FAILED' : 'live: ok'} · ${join(artifacts, 'report.md')}${failed ? ` · home ${out}` : ''}`);
}
process.exit(failed ? 1 : 0);
