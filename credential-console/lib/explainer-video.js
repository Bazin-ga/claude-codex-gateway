import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { baseHeaders } from './http.js';

/**
 * The short explainer videos shown on the Administration tab, one per page
 * language. Silent, captioned, about a megabyte each; nothing in them names an
 * account, since /assets/ is served without a session.
 *
 * Streamed from disk with byte ranges: Safari will not play a <video> whose
 * server ignores Range, and a phone seeking through it should not have to
 * download the whole file first.
 */
const ROOT = new URL('../assets/', import.meta.url);

function describe(name, type) {
  try {
    const path = fileURLToPath(new URL(name, ROOT));
    const body = readFileSync(path);
    const sha256 = createHash('sha256').update(body).digest('hex');
    // The digest in the query makes a new video a new URL, so the old one can
    // be cached for good.
    return { path, type, size: body.length, sha256, url: `/assets/${name}?v=${sha256.slice(0, 12)}` };
  } catch {
    return null;
  }
}

/**
 * The files of one video, best first: H.264 plays everywhere that matters,
 * and VP9 covers the browsers built without it.
 */
function sources(stem) {
  return Object.freeze([
    describe(`${stem}.mp4`, 'video/mp4'),
    describe(`${stem}.webm`, 'video/webm'),
  ].filter(Boolean));
}

/** The expiring-quota explainer's files by language. */
export const EXPIRING_QUOTA_EXPLAINER = Object.freeze({
  zh: sources('expiring-quota-explainer-zh'),
  en: sources('expiring-quota-explainer-en'),
});

/** The video file an /assets/ path names, or null. */
export function explainerForPath(path) {
  for (const files of Object.values(EXPIRING_QUOTA_EXPLAINER)) {
    for (const file of files) {
      if (path === file.url.split('?')[0]) return file;
    }
  }
  return null;
}

/**
 * The byte range a Range header asks for, as `{ start, end }` (inclusive);
 * null for no usable range — absent, several ranges, or another unit — which
 * is answered with the whole file; 'unsatisfiable' for one outside the file.
 */
export function requestedRange(header, size) {
  if (typeof header !== 'string') return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === '' && match[2] === '')) return null;
  let start;
  let end;
  if (match[1] === '') {
    // A suffix: the last N bytes.
    const length = Number(match[2]);
    if (length === 0) return 'unsatisfiable';
    start = Math.max(0, size - length);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) {
    return 'unsatisfiable';
  }
  return { start, end };
}

/** Answer a GET or HEAD for one of the videos. */
export function sendExplainer(req, res, video) {
  const headers = {
    ...baseHeaders(),
    'Content-Type': video.type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=31536000, immutable',
    ETag: `"${video.sha256}"`,
  };
  const range = requestedRange(req.headers.range, video.size);
  if (range === 'unsatisfiable') {
    res.writeHead(416, { ...headers, 'Content-Range': `bytes */${video.size}`, 'Content-Length': 0 });
    res.end();
    return;
  }
  const { start, end } = range ?? { start: 0, end: video.size - 1 };
  res.writeHead(range ? 206 : 200, {
    ...headers,
    ...(range ? { 'Content-Range': `bytes ${start}-${end}/${video.size}` } : {}),
    'Content-Length': end - start + 1,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = createReadStream(video.path, { start, end });
  stream.once('error', () => res.destroy());
  res.once('close', () => stream.destroy());
  stream.pipe(res);
}
