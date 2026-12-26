// Files another plugin hands over (ctx.handoff, hosts after 2.15.15): a new project in its own folder with the files in
// `media/`, on the timeline in the order they came. The host copies them and makes the folder; this only says where each
// goes and writes the project last, so a copy that breaks off leaves no project behind.
//
// What a sender offers: receiver 'video-project', `title`, and data { width, height, seconds: [per file] } — all optional.
// Without a size the project takes the shape of the first clip: a clip made from a picture has the shape of that picture,
// whatever it was ordered at.
import { clipFacts, mediaName } from './util.js';
import { KIND } from './studio.js';
import { folderPath } from './workspace.js';
import { emptyTemplate } from '../lib/templates.js';
import { mediaScene } from '../lib/scene-templates.js';
import { freeId, insertScene, parseProject, setProjectMeta } from '../lib/project.js';

const EXT = '.fvs.md';
const side = n => (Number.isInteger(n) && n >= 16 && n <= 7680 ? n : 0);
/** A canvas of this shape, 1080 on its short side. */
const canvasOf = ({ width, height }) => { const k = 1080 / Math.min(width, height), even = n => 2 * Math.round((n * k) / 2); return { width: side(even(width)), height: side(even(height)) }; };
/** Windows gives these names to devices, with any ending. */
const portable = name => (/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i.test(name) ? `_${name}` : name);
/** A title as a folder name every system takes. Cut by whole characters; half of one cannot be written into a URL. */
const folderName = title => portable([...String(title || '').replace(/[\p{Cf}\ud800-\udfff]/gu, '').replace(/[\/\\:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, 60).join('').replace(/^[.\s]+|[.\s]+$/g, ''));
/** The name of one file, without a dot in front: hidden files are not taken. */
const stemOf = name => portable(mediaName(name).replace(/^[.\-]+/, '') || 'media');
/** A length to put on the timeline, or 0. */
const length = n => (Number(n) >= 0.05 && Number(n) <= 86400 ? Number(n) : 0);

/** o: { app, t, folder: the folder typed last on the create page }. The new project's path. */
export async function projectFrom(delivery, { app, t, folder }) {
  const kinds = delivery.files.map(f => KIND(f.name));
  if (!kinds.length || kinds.some(k => !['video', 'image', 'audio'].includes(k))) throw new Error('only clips, pictures and sound can go into a video project');
  const { path, name } = await delivery.newFolder((typeof folder === 'string' && folderPath(folder)) || app.workFolder?.() || 'Forsion Video Studio', folderName(delivery.title) || t('default-name'));
  const taken = new Set(), saved = [];
  for (const [i, f] of delivery.files.entries()) {
    const dot = f.name.lastIndexOf('.'), stem = stemOf(f.name.slice(0, dot)), dir = kinds[i] === 'audio' ? 'audio' : 'media';
    let rel = '';
    for (let k = 1; !rel || taken.has(rel.toLowerCase()); k++) rel = `${dir}/${k === 1 ? stem : `${stem}-${k}`}${f.name.slice(dot)}`;
    taken.add(rel.toLowerCase());
    await delivery.save(i, rel);
    saved.push(rel);
  }
  const data = delivery.data && typeof delivery.data === 'object' ? delivery.data : {};
  const said = Array.isArray(data.seconds) ? data.seconds : [];
  // read from the copies: what a clip was ordered at and what it came out as differ by a few frames
  const facts = await Promise.all(saved.map((rel, i) => (kinds[i] === 'video' ? clipFacts(app.assetUrl?.(`${path}/${rel}`)) : null)));
  const seconds = facts.map((f, i) => length(f?.seconds) || length(said[i]) || 5);
  const first = facts.find(f => f?.width && f.height), asked = { width: side(data.width), height: side(data.height) };
  const { width, height } = asked.width && asked.height ? asked : first ? canvasOf(first) : { width: 0, height: 0 }, audio = saved.filter((_, i) => kinds[i] === 'audio');
  let src = setProjectMeta(emptyTemplate({ title: name, zh: !t.en() }), {
    ...(width && height ? { width, height } : {}),
    ...(audio.length ? { audio: audio.map((rel, i) => ({ src: rel, role: i ? 'track' : 'score' })) } : {}),
  });
  for (const [i, rel] of saved.entries()) {
    if (kinds[i] === 'audio') continue;
    const p = parseProject(src);
    src = insertScene(src, null, mediaScene({ id: freeId(p, kinds[i] === 'video' ? 'clip' : 'picture'), title: delivery.files[i].title, src: rel, kind: kinds[i], seconds: seconds[i], tempo: p.tempo }));
  }
  return delivery.finish(`${name}${EXT}`, src);
}
