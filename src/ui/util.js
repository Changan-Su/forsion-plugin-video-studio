// DOM and path helpers shared by the Studio, the exporter and the plugin entry.
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
export const dirOf = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export function joinPath(dir, rel) {
  const out = [];
  for (const part of `${dir}/${rel}`.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop(); else out.push(part);
  }
  return out.join('/');
}
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', flac: 'audio/flac', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm' };
export const mimeOf = p => MIME[(p.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';
export function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The name of a file in a project's folder: what a URL and every system take, Chinese included. */
export const mediaName = name => name.replace(/[^\w.\-一-鿿]+/g, '-').replace(/^-+|-+$/g, '') || 'media';
/** Seconds of a clip: a File being imported, or the URL of one in the vault. */
export const mediaDuration = async source => (await clipFacts(source)).seconds;
/** How long a clip is and how large its picture; 0 = it could not be read. */
export function clipFacts(source) {
  if (!source) return Promise.resolve({ seconds: 0, width: 0, height: 0 });
  return new Promise(resolve => {
    const local = typeof source !== 'string', url = local ? URL.createObjectURL(source) : source, v = document.createElement('video');
    const done = x => { clearTimeout(timer); if (local) URL.revokeObjectURL(url); v.removeAttribute('src'); resolve(x); }, none = { seconds: 0, width: 0, height: 0 };
    const timer = setTimeout(() => done(none), 8000);
    v.preload = 'metadata'; v.muted = true;
    v.onloadedmetadata = () => done({ seconds: Number.isFinite(v.duration) ? v.duration : 0, width: v.videoWidth || 0, height: v.videoHeight || 0 });
    v.onerror = () => done(none);
    v.src = url;
  });
}

// randomUUID is absent on older/insecure plugin hosts; getRandomValues is available there too.
export function randomId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16)); bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map(n => n.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
