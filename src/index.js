/**
 * A session-scoped, bounded prefetch queue for short media clips.
 * Callers own the playlist, authorization, playback and fallback.
 */
const MiB = 1024 * 1024;
function integer(value, name, min, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(name + ' must be an integer in [' + min + ', ' + max + ']');
  }
  return value;
}
function mediaURL(input) {
  if (typeof input !== 'string') throw new TypeError('Expected absolute media URL');
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new TypeError('Expected absolute HTTP(S) URL without credentials or fragment');
  }
  return url.href;
}
function audioType(header) {
  const type = (header || '').split(';')[0].trim().toLowerCase();
  return type && (type.startsWith('audio/') || ['application/octet-stream', 'binary/octet-stream'].includes(type)) ? type : null;
}

/**
 * @param {object} [options] Limits, in bytes and milliseconds. Native Fetch/URL/Blob by default.
 * @returns {object} {warm, get, peek, close, stats}
 */
export function createMediaPrefetch(options = {}) {
  const {
    concurrency = 3, lookahead = 16, maxBytes = 48 * MiB,
    maxItemBytes = 6 * MiB, timeoutMs = 18000,
    fetcher = globalThis.fetch?.bind(globalThis),
    objectURLs = globalThis.URL,
  } = options;
  integer(concurrency, 'concurrency', 1, 32);
  integer(lookahead, 'lookahead', 1, 512);
  integer(maxBytes, 'maxBytes', 1);
  integer(maxItemBytes, 'maxItemBytes', 1, maxBytes);
  integer(timeoutMs, 'timeoutMs', 1, 2147483647);
  if (typeof fetcher !== 'function' || typeof objectURLs?.createObjectURL !== 'function' ||
      typeof objectURLs?.revokeObjectURL !== 'function') throw new TypeError('Fetch and object URLs are required');
  const entries = new Map();
  const running = new Set();
  let bytes = 0, closed = false, upcoming = [], disabled = false;

  function discard(key) {
    const entry = entries.get(key);
    if (!entry) return;
    entries.delete(key);
    entry.cancelled = true;
    entry.controller.abort();
    if (entry.objectURL) {
      objectURLs.revokeObjectURL(entry.objectURL);
      bytes -= entry.size;
      entry.objectURL = null;
    }
  }

  async function load(entry) {
    const signal = entry.controller.signal;
    let timer, reader, response, received = 0;
    try {
      timer = setTimeout(() => entry.controller.abort(), timeoutMs);
      response = await fetcher(entry.key, {
        signal, mode: 'cors', credentials: 'omit', cache: 'no-store',
        referrerPolicy: 'no-referrer', redirect: 'error',
      });
      if (signal.aborted || closed || entry.cancelled || !response.ok ||
          response.type === 'opaque') return null;
      const type = audioType(response.headers.get('content-type'));
      if (!type) return null;
      const length = Number(response.headers.get('content-length') || 0);
      if (length > maxItemBytes || !response.body?.getReader) return null;
      reader = response.body.getReader();
      const parts = [];
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > maxItemBytes || signal.aborted || closed || entry.cancelled) return null;
        parts.push(value);
      }
      if (!received || signal.aborted || closed || entry.cancelled ||
          entries.get(entry.key) !== entry || bytes + received > maxBytes) return null;
      const blob = new Blob(parts, {type});
      entry.objectURL = objectURLs.createObjectURL(blob);
      entry.size = received;
      bytes += received;
      return entry.objectURL;
    } catch (error) {
      // A transport failure (including CORS) stops speculative downloads for this
      // session. The caller can play the original URL; no provider substitution.
      if (!signal.aborted && !closed && !entry.cancelled && error instanceof TypeError) {
        disabled = true;
        for (const [key, other] of entries) {
          if (other !== entry && !other.objectURL) discard(key);
        }
      }
      return null;
    } finally {
      clearTimeout(timer);
      if (reader) {
        try { await reader.cancel(); } catch {}
        try { reader.releaseLock(); } catch {}
      } else if (response?.body) {
        try { await response.body.cancel(); } catch {}
      }
    }
  }

  function pump() {
    if (closed || disabled) return;
    for (const key of upcoming) {
      if (running.size >= concurrency || bytes + (running.size + 1) * maxItemBytes > maxBytes) break;
      if (entries.has(key)) continue;
      const entry = {key, controller: new AbortController(), objectURL: null, size: 0, cancelled: false, promise: null};
      entries.set(key, entry);
      running.add(entry);
      entry.promise = load(entry).finally(() => {
        running.delete(entry);
        pump();
      });
    }
  }

  /**
   * Replace the nearest-first lookahead. Existing URLs in retain are kept
   * but never newly fetched. Evicted URLs are aborted/revoked.
   */
  function warm(urls, {retain = []} = {}) {
    if (closed) return;
    if (!Array.isArray(urls) || !Array.isArray(retain)) throw new TypeError('Expected URL arrays');
    const next = [...new Set(urls.map(mediaURL))].slice(0, lookahead);
    const keep = new Set([...next, ...retain.map(mediaURL).slice(0, lookahead)]);
    upcoming = next;
    for (const key of entries.keys()) if (!keep.has(key)) discard(key);
    pump();
  }

  function peek(url) {
    return entries.get(mediaURL(url))?.objectURL || null;
  }

  /** Wait only for an already-started entry; otherwise return null immediately. */
  async function get(url) {
    const entry = entries.get(mediaURL(url));
    if (!entry) return null;
    await entry.promise;
    return entries.get(entry.key) === entry && !entry.cancelled && !closed ? entry.objectURL : null;
  }

  function close() {
    if (closed) return;
    closed = true;
    upcoming = [];
    for (const key of entries.keys()) discard(key);
  }

  function stats() {
    return Object.freeze({cachedBytes: bytes, active: running.size, entries: entries.size,
      upcoming: upcoming.length, reservedBytes: running.size * maxItemBytes, closed, disabled});
  }
  return Object.freeze({warm, get, peek, close, stats});
}
