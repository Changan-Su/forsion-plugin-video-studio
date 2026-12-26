// Files another plugin hands over (ctx.handoff): a new project with them in order. The host makes the folder and copies;
// here it is a fake that keeps what it was asked. Drives the built main.js like data-unreadable.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseProject } from '../src/lib/project.js';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(process.env.FVS_MAIN ? resolve(process.env.FVS_MAIN) : join(here, '..', 'main.js'), 'utf8');

/** lengths: seconds a clip reports by its library path; one that is not listed cannot be read. size: of every picture. */
function boot({ saved = null, lengths = {}, size = [0, 0], handoff = true, locale = 'zh' } = {}) {
  const got = { receivers: [], saves: [], views: [], commands: [] };
  globalThis.document = { createElement: () => ({ removeAttribute() {}, set src(url) { queueMicrotask(() => { this.duration = lengths[url]; [this.videoWidth, this.videoHeight] = size; if (url in lengths) this.onloadedmetadata(); else this.onerror(); }); } }) };
  let data = saved;
  const ctx = {
    getLocale: () => locale,
    app: { workFolder: () => 'Plugins/forsion-video-studio', readFile: async () => null, listFiles: async () => [], writeFile: async () => { throw new Error('the project must go through finish'); }, assetUrl: p => p, vaultRoot: () => '/vault' },
    loadData: async () => data, saveData: async d => { data = d; got.saves.push(d); },
    registerFileType: () => true, registerFileCreator() {}, registerCommand: c => got.commands.push(c.id), registerSlashItem() {}, registerEmbedRenderer() {}, registerView() {}, registerListSource() {},
    openView: v => got.views.push(v), notify() {},
    ...(handoff ? { handoff: { receive: r => got.receivers.push(r) } } : {}),
  };
  new Function('ctx', src)(ctx);
  return got;
}
function delivery(files, over = {}) {
  const log = [];
  return { log, from: { id: 'x', name: 'X' }, title: '潮汐预告短片', files,
    newFolder: async (parent, name) => { log.push(['folder', parent, name]); return { path: `${parent}/${name} 2`, name: `${name} 2` }; }, // the name was taken
    save: async (i, path) => { log.push(['save', i, path]); return { path, bytes: 1 }; },
    finish: async (name, text) => { log.push(['finish', name]); log.text = text; return `Plugins/forsion-video-studio/潮汐预告短片 2/${name}`; }, ...over };
}
const shots = [{ title: '海面', name: '海面.mp4' }, { title: '展厅', name: '展厅.mp4' }];
const dir = 'Plugins/forsion-video-studio/潮汐预告短片 2';

test('clips become scenes in the order given, at their real length, in the frame asked for; the project comes last', async () => {
  const b = boot({ lengths: { [`${dir}/media/海面.mp4`]: 5.04, [`${dir}/media/展厅.mp4`]: 7 } }), d = delivery(shots, { data: { width: 1080, height: 1920, seconds: [5, 5] } });
  assert.deepEqual(b.receivers.map(r => r.id), ['video-project']);
  await b.receivers[0].open(d);
  assert.deepEqual(d.log.map(x => [...x]), [['folder', 'Plugins/forsion-video-studio', '潮汐预告短片'], ['save', 0, 'media/海面.mp4'], ['save', 1, 'media/展厅.mp4'], ['finish', '潮汐预告短片 2.fvs.md']]);
  const p = parseProject(d.log.text);
  assert.deepEqual([p.errors, p.meta.title, p.meta.width, p.meta.height], [[], '潮汐预告短片 2', 1080, 1920]);
  assert.deepEqual(p.scenes.map(s => [s.id, s.title, s.t0, +(s.t1 - s.t0).toFixed(2)]), [['clip', '海面', 0, 5.04], ['clip-2', '展厅', 5.04, 7]]);
  assert.match(d.log.text, /<video src="media\/海面\.mp4"/);
  assert.deepEqual(b.views, ['studio'], 'the new project is opened');
  assert.deepEqual(b.saves.at(-1).trusted ?? b.saves.find(s => s.trusted)?.trusted, [`${dir}/潮汐预告短片 2.fvs.md`]);
});
test('no size asked for: the shape of the first clip that can be read', async () => {
  for (const [size, canvas] of [[[720, 1280], [1080, 1920]], [[1280, 720], [1920, 1080]], [[1470, 630], [2520, 1080]], [[720, 720], [1080, 1080]], [[4000, 100], [1920, 1080]]]) {
    const b = boot({ lengths: { [`${dir}/media/展厅.mp4`]: 7 }, size }), d = delivery(shots);
    await b.receivers[0].open(d);
    const p = parseProject(d.log.text);
    assert.deepEqual([p.errors, p.meta.width, p.meta.height], [[], ...canvas], String(size));
  }
});
test('names that a file system or a URL would refuse still make a project', async () => {
  const files = ['《...然后》', '- .5 倍速', 'CON', 'nul.a', '🎬', '海\u200b面'].map(title => ({ title, name: `${title}.mp4` }));
  const b = boot(), d = delivery(files, { title: `${'长'.repeat(59)}🎬🎬尾巴`, data: { seconds: [1e30, 0.0001, 'x', 7] } });
  await b.receivers[0].open(d);
  assert.deepEqual(d.log.slice(1, -1).map(x => x[2]), ['media/然后.mp4', 'media/5-倍速.mp4', 'media/_CON.mp4', 'media/_nul.a.mp4', 'media/media.mp4', 'media/海-面.mp4']);
  assert.equal(d.log[0][2], `${'长'.repeat(59)}🎬`);
  const p = parseProject(d.log.text);
  assert.deepEqual([p.errors, p.scenes.map(s => +(s.t1 - s.t0).toFixed(2))], [[], [5, 5, 5, 7, 5, 5]]);
  for (const [title, name] of [['aux', '_aux'], ['\u200b\u200b', '新视频'], ['half \ud83c', 'half']]) { const e = delivery(shots, { title }); await b.receivers[0].open(e); assert.equal(e.log[0][2], name); }
});
test('two of one name, odd names, a picture and a sound; a clip that cannot be read keeps the length it was ordered at', async () => {
  const b = boot({ locale: 'en' }), d = delivery([{ title: 'A/B: "one"', name: 'A/B: "one".mp4' }, { title: 'a b one', name: 'a b one.MP4' }, { title: 'Cover', name: '.cover.png' }, { title: 'Score', name: 'score.mp3' }], { title: ' ..Tide: 1/2 ', data: { width: 3, height: 1e9, seconds: [6] } });
  await b.receivers[0].open(d);
  assert.deepEqual(d.log.map(x => x.at(-1)), ['Tide 1 2', 'media/A-B-one.mp4', 'media/a-b-one-2.MP4', 'media/cover.png', 'audio/score.mp3', 'Tide 1 2 2.fvs.md']);
  const p = parseProject(d.log.text);
  assert.deepEqual([p.errors, p.meta.width, p.meta.height, p.meta.audio.map(a => [a.src, a.role])], [[], 1920, 1080, [['audio/score.mp3', 'score']]]);
  assert.deepEqual(p.scenes.map(s => [s.id, +(s.t1 - s.t0).toFixed(2)]).slice(0, 2), [['clip', 6], ['clip-2', 5]]);
  assert.equal(p.scenes[2].id, 'picture');
});
test('the folder typed on the create page is used; one that is not a folder of the library is not', async () => {
  for (const [folder, want] of [['Films/2026', 'Films/2026'], ['/Users/me', 'Plugins/forsion-video-studio']]) {
    const b = boot({ saved: { folder } }), d = delivery(shots);
    await b.receivers[0].open(d);
    assert.equal(d.log[0][1], want);
  }
});
test('a copy that breaks off writes no project; a file that is not media starts nothing', async () => {
  const b = boot(), d = delivery(shots, { save: async i => { if (i) throw new Error('full'); } });
  await assert.rejects(b.receivers[0].open(d), /full/);
  assert.equal(d.log.text, undefined);
  const odd = delivery([{ title: 'x', name: 'x.exe' }]);
  await assert.rejects(b.receivers[0].open(odd));
  assert.deepEqual([odd.log, b.views, b.saves], [[], [], []]);
});
test('older hosts have no handoff: the plugin starts as before; it is no command an agent could run', () => {
  assert.deepEqual(boot({ handoff: false }).receivers, []);
  assert.deepEqual(boot().commands, boot({ handoff: false }).commands);
});
