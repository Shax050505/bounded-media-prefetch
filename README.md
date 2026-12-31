# Bounded Media Prefetch

A small, dependency-free ES module that prepares a limited number of upcoming audio clips in memory. Built from an actual playback latency problem in a mobile web application, rather than a general streaming framework.

[Русский README](README.ru.md)

**Status:** 0.1.0 initial release. MIT licensed by ZARAFA. No npm publication, external adoption or performance claim.

## Why use it?
When a lesson, guided exercise or audiobook consists of many short recordings, downloading the next clip only after the current one ends can cause a network gap. Starting the first clip directly and preparing the closest future clips can reduce that delay. A bounded, cancellable queue avoids the cost of downloading an entire playlist and can be discarded when the user stops or changes item.

- Closest future items first, deduplicated.
- Configurable lookahead, parallelism, per-item bytes and total cached payload.
- Streaming size checks; no unbounded `response.blob()` fallback.
- Cancels out-of-window requests and revokes unused object URLs.
- Session memory only; no database, service worker, telemetry or persistent cache.
- If prefetch fails (for example CORS), the caller can try the **same** original URL. No provider substitution, no automatic retry storm.

## Run locally
Requires Node.js 20+ (tested with Node 24).
No dependencies, no npm install needed. In the extracted directory:
```sh
npm test
npm run example
```
The example imports the package by its declared name, uses a real loopback HTTP server, and verifies request count and Blob bytes. Synthetic bytes, no recordings. For a functional browser example (Python 3 standard library only):
```sh
python3 examples/serve-browser.py
```
Open http://127.0.0.1:8790/examples/browser.html and click Start. It uses three generated silent test WAVs, not music or third-party media. Stop revokes cached URLs. Example serves only on loopback.

## Integrate
Copy the module into your app (or use this package's local path). In the browser:
```js
import {createMediaPrefetch} from './src/index.js';

const queue = createMediaPrefetch({
  concurrency: 3,
  lookahead: 16,
  maxBytes: 48 * 1024 * 1024,
  maxItemBytes: 6 * 1024 * 1024,
  timeoutMs: 18000
});

// Construct absolute, authorized URLs in your application.
const playlist = ['/media/one.mp3', '/media/two.mp3', '/media/three.mp3']
  .map(path => new URL(path, location.href).href);
const player = document.querySelector('audio');
player.src = playlist[0]; // first playback starts directly
// In a user-initiated handler:
const started = player.play();
queue.warm(playlist.slice(1));
await started;

// When the first clip ends (check your own session/generation after await):
const prepared = await queue.get(playlist[1]);
player.src = prepared || playlist[1]; // only the original URL as fallback
queue.warm(playlist.slice(2), {retain: [playlist[1]]});
await player.play();

// On stop / playlist change: detach media BEFORE releasing the queue.
player.pause();
player.removeAttribute('src');
player.load();
queue.close();
```
For a full playable example with race checks and same-URL fallback, see examples/browser.html. The library does not control HTMLMediaElement, errors, pause, authorization or state of your application. Call `close()` on every session end; create a fresh queue for new playlist/account/selection. Do not retain object URLs after eviction or close.

## API

| Method | Contract |
|---|---|
| `createMediaPrefetch(options)` | New independent session. Validates positive integer limits. Optional `fetcher` and `objectURLs` adapters support deterministic tests. |
| `warm(urls,{retain=[]})` | Replaces nearest-first lookahead, up to 16 by default; duplicate normalized URLs ignored. Existing retained entries (up to lookahead) stay, but retain never initiates fetch. Out-of-window entries abort/revoke. |
| `await get(url)` | Waits for an entry **already started**, then returns a usable object URL or null. It does not enqueue a request; null is also returned for evicted, failed, unstarted or closed entries. |
| `peek(url)` | Ready object URL or null; no waiting. |
| `stats()` | Frozen snapshot: cachedBytes, active, entries, upcoming, reservedBytes, closed, disabled. |
| `close()` | Idempotent. Aborts all requests, clears entries, revokes URLs. Active count can remain until Fetch settles. No more warm requests after close. |

Default caps: three concurrent fetches, 16 future URLs, 48 MiB cached payload, 6 MiB per clip, 18 seconds per fetch/read. All active requests reserve maxItemBytes (including those being cancelled) before new ones start. The limit concerns retained payload and reservation accounting, not total browser heap, decoder buffers or transient Blob copies. A custom fetch adapter must honor AbortSignal; it is not force-killed. Buffering long assets is not the intended use case. Tune limits for mobile data and devices.

URLs must be absolute HTTP(S), without embedded credentials or fragments; the caller must authorize them. Fetch uses cors, credentials omit, cache no-store, referrer no-referrer, redirects rejected. It accepts audio/* and octet-stream payload types, rejects missing/other types, and does not verify codecs. It cannot guarantee that your broader app/service worker/proxy does not store data or that a native player will accept a Blob. A transport TypeError disables new speculation for the session; existing successful cached clips remain usable if retained. HTTP/size/type errors result in entry-level null without retry until evicted. Direct playback may succeed when prefetch is blocked, but that is not guaranteed.

Do not run server-side with arbitrary remote URLs. This is not a security sandbox, DRM bypass, media licensing tool, downloader, or general-purpose persistence cache. It never grants rights to recordings. Use only media you are authorized to play and prefetch.

## Project direction
Potential future work: real device benchmark harness with synthetic audio; configurable retry policy with bounded backoff; optional network-condition-aware lookahead; typed API declarations. Each must preserve cancellation, privacy and budgets. No commitments or fabricated usage metrics.

## License and dependencies
See [NOTICE](NOTICE.md) and [LICENSE](LICENSE). Copyright © 2026 ZARAFA. MIT licensed. No runtime or test package dependencies; standard Web APIs, Node tests and optional Python example. Contributions and security reporting are described in [CONTRIBUTING](CONTRIBUTING.md) and [SECURITY](SECURITY.md).
