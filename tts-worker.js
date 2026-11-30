// TORNADA T-800 — voice worker. Turns the English translation into speech with Kokoro (82M),
// so it can be played into a virtual microphone (VB-Cable) and teammates hear English.
// Its own worker: speaking must never wait behind speech recognition.

const KOKORO = "https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js";
const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";

let tts = null, loading = null;
const post = (type, data = {}, transfer = []) => self.postMessage({ type, ...data }, transfer);

async function webgpu() {
  if (/Firefox\//.test(self.navigator?.userAgent || "")) return false;
  try { return !!(self.navigator?.gpu && (await navigator.gpu.requestAdapter())); } catch { return false; }
}

async function load(forceWasm) {
  if (tts) return tts;
  if (loading) return loading;
  loading = (async () => {
    const { KokoroTTS } = await import(KOKORO);
    const files = {};
    const progress_callback = (p) => {
      if (p.status === "progress" && p.total) {
        files[p.file] = [p.loaded, p.total];
        let l = 0, t = 0;
        for (const [a, b] of Object.values(files)) { l += a; t += b; }
        post("progress", { label: "Voice", loaded: l, total: t });
      }
    };
    const gpu = !forceWasm && (await webgpu());
    try {
      tts = await KokoroTTS.from_pretrained(MODEL, { dtype: gpu ? "fp32" : "q8", device: gpu ? "webgpu" : "wasm", progress_callback });
    } catch (e) {
      if (!gpu) throw e;
      tts = await KokoroTTS.from_pretrained(MODEL, { dtype: "q8", device: "wasm", progress_callback });
    }
    post("ready", { device: gpu ? "webgpu" : "wasm" });
    return tts;
  })().finally(() => { loading = null; });
  return loading;
}

// One at a time, in order.
let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  if (data.type === "load") {
    load(data.forceWasm).catch((e) => post("error", { message: String(e?.message || e) }));
  } else if (data.type === "say") {
    queue = queue.then(async () => {
      const t0 = performance.now();
      const m = await load(data.forceWasm);
      const out = await m.generate(data.text, { voice: data.voice || "am_michael", speed: data.speed || 1.05 });
      const audio = out.audio;
      post("audio", { id: data.id, text: data.text, rate: out.sampling_rate, audio, ms: Math.round(performance.now() - t0) }, [audio.buffer]);
    }).catch((e) => post("error", { id: data.id, message: String(e?.message || e) }));
  }
};
