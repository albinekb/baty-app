// App-shell cache so the page opens with no signal. Models are cached by transformers.js itself
// (in its own "transformers-cache"), which this worker never touches.
// Bump VERSION when SHELL changes. Code edits don't need a bump: the shell is network-first.
const VERSION = "3";
const SHELL_CACHE = "t800-shell-v" + VERSION;
// The pinned transformers.js build (+ its onnxruntime .mjs/.wasm) from the CDN: immutable, so cache-first.
const LIB = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/";
const LIB_CACHE = "t800-lib-3.8.1";
const KEEP = [SHELL_CACHE, LIB_CACHE];
const SHELL = ["./", "index.html", "style.css", "app.js", "worker.js", "capture-worklet.js", "callouts.js", "tts-worker.js", "manifest.webmanifest", "icon.svg", "icon-180.png", "icon-512.png"];
const NET_TIMEOUT = 4000;

self.addEventListener("install", (e) => {
  // one by one: a single missing file must not fail the whole install
  e.waitUntil(caches.open(SHELL_CACHE)
    .then((c) => Promise.allSettled(SHELL.map((u) => c.add(new Request(u, { cache: "reload" })))))
    .then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  // only our own old caches; never transformers.js's model cache
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith("t800-") && !KEEP.includes(k)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || req.headers.has("range")) return;
  const url = new URL(req.url);
  if (url.href.startsWith(LIB)) { e.respondWith(cacheFirst(req)); return; }
  // cross-origin (Hugging Face models, fonts) and local test files are left to the browser
  if (url.origin !== location.origin || url.pathname.includes("/vendor/")) return;
  e.respondWith(networkFirst(req));
});

async function cacheFirst(req) {
  const cache = await caches.open(LIB_CACHE);
  const hit = await cache.match(req, { ignoreVary: true });
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) cache.put(req, r.clone()).catch(() => {});
  return r;
}

// network first, so updates land right away; cache when offline or the network hangs
async function networkFirst(req) {
  const cache = await caches.open(SHELL_CACHE);
  const net = fetch(req).then((r) => {
    if (r.ok && r.type === "basic") cache.put(req, r.clone()).catch(() => {});
    return r;
  });
  net.catch(() => {});
  try {
    return await Promise.race([net, new Promise((_, no) => setTimeout(no, NET_TIMEOUT))]);
  } catch {
    const nav = req.mode === "navigate";
    const hit = (await cache.match(req, { ignoreSearch: nav })) || (nav ? await cache.match("./") : undefined);
    return hit || net.catch(() => Response.error());
  }
}
