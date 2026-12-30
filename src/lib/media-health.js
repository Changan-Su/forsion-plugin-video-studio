// Fast, read-only media preflight for a project. It uses the host's file index so an export
// never has to read a whole video or audio file just to discover a missing reference.
import { assetRefs, audioTracks, isRelativeUrl } from './compile.js';
import { cssBlocks, stageHtml } from './project.js';

const clean = value => String(value ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
const pathClean = value => {
  const out = [];
  for (const part of clean(value).split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop(); else out.push(part);
  }
  return out.join('/');
};
const relative = value => {
  const src = clean(value);
  return isRelativeUrl(src) ? pathClean(src) : null;
};

/** Return project-relative media paths referenced by markup, styles, settings and audio tracks. */
export function mediaRefs(project) {
  const refs = new Set();
  const add = value => { const rel = relative(value); if (rel) refs.add(rel); };
  for (const ref of assetRefs(stageHtml(project), cssBlocks(project).join('\n'))) add(ref);
  for (const ref of Array.isArray(project?.meta?.assets) ? project.meta.assets : project?.meta?.assets ? [project.meta.assets] : []) add(ref);
  for (const scene of project?.scenes || []) {
    for (const ref of assetRefs(scene.html || '', scene.css || '')) add(ref);
  }
  for (const track of audioTracks(project?.meta || {})) add(track.src);
  return [...refs];
}

/**
 * Compare references with a host file listing. `listed` is null/undefined when the host cannot
 * provide an index. In that case the result is `unknown` and callers should keep the operation usable.
 */
export function mediaHealth(project, projectPath = '', listed) {
  const refs = mediaRefs(project);
  if (!Array.isArray(listed)) return { refs, missing: [], available: [], unknown: true };
  const files = new Set(listed.map(pathClean));
  const dir = pathClean(projectPath).split('/').slice(0, -1).join('/');
  const available = [], missing = [];
  for (const ref of refs) {
    const full = pathClean(dir ? `${dir}/${ref}` : ref);
    (files.has(full) ? available : missing).push(ref);
  }
  return { refs, missing, available, unknown: false };
}

