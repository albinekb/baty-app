// TORNADA T-800 — model worker.
// Runs every model off the main thread: Silero VAD, Whisper speech-to-text,
// Opus-MT translation and an optional small LLM for the match recap.

const CDN = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js";

let T; // transformers module
async function lib() {
  if (T) return T;
  // A local copy in ./vendor/ wins (used for offline testing); otherwise the pinned CDN build.
  try {
    T = await import("./vendor/transformers.min.js");
    T.env.backends.onnx.wasm.wasmPaths = new URL("./vendor/", self.location.href).href;
  } catch {
    T = await import(CDN);
  }
  T.env.allowLocalModels = false;
  return T;
}

const SAMPLE_RATE = 16000;
const VAD_CHUNK = 512; // Silero wants 512 samples at 16 kHz (32 ms)
const SPEECH_THRESHOLD = 0.35;
const EXIT_THRESHOLD = 0.15;
const MIN_SILENCE_SAMPLES = Math.round(0.55 * SAMPLE_RATE);
const MIN_SPEECH_SAMPLES = Math.round(0.25 * SAMPLE_RATE);
const PAD_SAMPLES = Math.round(0.12 * SAMPLE_RATE);
const MAX_SPEECH_SAMPLES = 12 * SAMPLE_RATE; // force a cut so long talk still shows up
const PARTIAL_EVERY = Math.round(1.2 * SAMPLE_RATE);

const WHISPER = {
  base: "onnx-community/whisper-base",
  small: "onnx-community/whisper-small",
};
const MT = {
  "ru-en": "Xenova/opus-mt-ru-en",
  "en-ru": "Xenova/opus-mt-en-ru",
  "uk-en": "Xenova/opus-mt-uk-en",
  "en-uk": "Xenova/opus-mt-en-uk",
};
const WHISPER_LANG = { ru: "russian", uk: "ukrainian", en: "english" };

// Whisper invents these on silence, keyboard clicks and gunfire.
const HALLUCINATIONS = [
  /субтитр/i, /продолжение следует/i, /редактор субтитров/i, /dimatorzok/i, /спасибо за просмотр/i,
  /подписывайтесь/i, /дякую за перегляд/i, /субтитрувальниця/i, /thanks? (you )?for watching/i,
  /please subscribe/i, /^\s*\[.*\]\s*$/, /^\s*\(.*\)\s*$/, /^[\s.,!?…-]*$/, /amara\.org/i,
];

let device = "wasm";
let vadModel = null;
let asr = null, asrKey = "";
const mt = new Map(); // key -> pipeline
let llm = null;

const uid = () => (self.crypto?.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const post = (type, data = {}) => self.postMessage({ type, ...data });

async function detectDevice() {
  // Firefox's WebGPU is still young; WASM is the safe path there.
  if (/Firefox\//.test(self.navigator?.userAgent || "")) return "wasm";
  try {
    if (self.navigator?.gpu) {
      const a = await navigator.gpu.requestAdapter();
      if (a) return "webgpu";
    }
  } catch {}
  return "wasm";
}

function progress(label) {
  const files = {};
  return (p) => {
    if (p.status === "progress" && p.total) {
      files[p.file] = [p.loaded, p.total];
      let l = 0, t = 0;
      for (const [a, b] of Object.values(files)) { l += a; t += b; }
      post("progress", { label, loaded: l, total: t });
    }
  };
}

async function loadVAD() {
  if (vadModel) return;
  const { AutoModel } = await lib();
  vadModel = await AutoModel.from_pretrained("onnx-community/silero-vad", {
    config: { model_type: "custom" },
    dtype: "fp32",
    device: "wasm", // tiny; keep it off the GPU queue
    progress_callback: progress("VAD"),
  });
}

async function loadASR(size) {
  const key = size;
  if (asr && asrKey === key) return;
  const { pipeline } = await lib();
  const old = asr;
  const dtype = device === "webgpu"
    ? { encoder_model: "fp32", decoder_model_merged: "q4" }
    : { encoder_model: "q8", decoder_model_merged: "q8" };
  if (device === "webgpu" && size === "small") dtype.encoder_model = "fp16";
  let next;
  try {
    next = await pipeline("automatic-speech-recognition", WHISPER[size], {
      device, dtype, progress_callback: progress("Whisper " + size),
    });
  } catch (e) {
    if (device !== "webgpu") throw e;
    // Some GPUs/drivers fail to build the WebGPU session; retry on the CPU.
    device = "wasm";
    post("device", { device, fallback: String(e?.message || e) });
    next = await pipeline("automatic-speech-recognition", WHISPER[size], {
      device, dtype: { encoder_model: "q8", decoder_model_merged: "q8" }, progress_callback: progress("Whisper " + size),
    });
  }
  asr = next;
  asrKey = key;
  if (old && old !== next) { try { await old.dispose(); } catch {} }
}

async function loadMT(pair) {
  if (mt.has(pair)) return mt.get(pair);
  const { pipeline } = await lib();
  // Marian models are small and decode token by token; WASM is the reliable path everywhere.
  const p = await pipeline("translation", MT[pair], {
    device: "wasm", dtype: "q8", progress_callback: progress("Translator " + pair),
  });
  mt.set(pair, p);
  return p;
}

// ---- VAD state, one per audio channel ("mic" and "game") -------------------
class Channel {
  constructor(id) {
    this.id = id;
    this.reset();
  }
  reset() {
    this.state = null;
    this.carry = new Float32Array(0);
    this.speech = [];
    this.speechLen = 0;
    this.prev = []; // pre-roll chunks
    this.silence = 0;
    this.active = false;
    this.sinceRun = 0;
    this.uttId = null;
    this.busyPartial = false;
  }
}
const channels = { mic: new Channel("mic"), game: new Channel("game") };

async function vadProb(ch, chunk) {
  const { Tensor } = T;
  if (!ch.state) ch.state = new Tensor("float32", new Float32Array(2 * 1 * 128), [2, 1, 128]);
  const sr = new Tensor("int64", [SAMPLE_RATE], []);
  const input = new Tensor("float32", chunk, [1, chunk.length]);
  const out = await vadModel({ input, sr, state: ch.state });
  ch.state = out.stateN;
  return out.output.data[0];
}

function concat(chunks, len) {
  const out = new Float32Array(len);
  let o = 0;
  for (const c of chunks) {
    if (o >= len) break;
    const part = o + c.length > len ? c.subarray(0, len - o) : c;
    out.set(part, o); o += part.length;
  }
  return out;
}

// Serialize model work so two channels never fight over the same session.
let queue = Promise.resolve();
const enqueue = (fn) => (queue = queue.then(fn).catch((e) => post("error", { message: String(e?.message || e) })));

const feeds = {};
let cfg = { lang: "ru", size: "base", channels: { mic: "native", game: "en" } };

async function feed(chId, samples) {
  const ch = channels[chId];
  let buf = samples;
  if (ch.carry.length) { buf = new Float32Array(ch.carry.length + samples.length); buf.set(ch.carry); buf.set(samples, ch.carry.length); }
  let i = 0;
  for (; i + VAD_CHUNK <= buf.length; i += VAD_CHUNK) {
    const chunk = buf.slice(i, i + VAD_CHUNK);
    const p = await vadProb(ch, chunk);
    const speaking = p > SPEECH_THRESHOLD || (ch.active && p > EXIT_THRESHOLD);
    if (chId === "mic" || chId === "game") post("level", { channel: chId, p });
    if (speaking) {
      if (!ch.active) {
        ch.active = true;
        ch.speech = [...ch.prev];
        ch.speechLen = ch.prev.reduce((a, c) => a + c.length, 0);
        post("speech", { channel: chId, on: true });
      }
      ch.silence = 0;
      ch.speech.push(chunk); ch.speechLen += chunk.length; ch.sinceRun += chunk.length;
    } else if (ch.active) {
      ch.silence += chunk.length;
      ch.speech.push(chunk); ch.speechLen += chunk.length; ch.sinceRun += chunk.length;
      if (ch.silence >= MIN_SILENCE_SAMPLES) finish(ch, false);
    } else {
      ch.prev.push(chunk);
      let pl = ch.prev.reduce((a, c) => a + c.length, 0);
      while (pl > PAD_SAMPLES) pl -= ch.prev.shift().length;
    }
    if (ch.active && ch.speechLen >= MAX_SPEECH_SAMPLES) finish(ch, true);
    else if (device === "webgpu" && ch.active && ch.sinceRun >= PARTIAL_EVERY && !ch.busyPartial) partial(ch);
  }
  ch.carry = buf.slice(i);
}

function sourceLang(chId) {
  const mode = cfg.channels[chId];
  return mode === "en" ? "en" : cfg.lang;
}

function partial(ch) {
  ch.sinceRun = 0;
  ch.busyPartial = true;
  const audio = concat(ch.speech, ch.speechLen);
  const id = ch.uttId || (ch.uttId = uid());
  enqueue(async () => {
    try {
      if (!ch.active || ch.uttId !== id) return;
      const text = await transcribe(audio, sourceLang(ch.id));
      if (text && ch.uttId === id) post("partial", { channel: ch.id, id, text });
    } finally { ch.busyPartial = false; }
  });
}

function finish(ch, forced) {
  const audio = concat(ch.speech, ch.speechLen - (forced ? 0 : Math.max(0, ch.silence - PAD_SAMPLES)));
  const id = ch.uttId || uid();
  ch.active = false; ch.speech = []; ch.speechLen = 0; ch.silence = 0; ch.prev = []; ch.uttId = null; ch.sinceRun = 0;
  post("speech", { channel: ch.id, on: false });
  if (audio.length < MIN_SPEECH_SAMPLES) { post("drop", { channel: ch.id, id }); return; }
  const src = sourceLang(ch.id);
  enqueue(() => utterance(ch.id, id, audio, src));
}

async function transcribe(audio, lang) {
  const out = await asr(audio, { language: WHISPER_LANG[lang], task: "transcribe", max_new_tokens: 96 });
  let text = (out.text || "").trim();
  if (HALLUCINATIONS.some((r) => r.test(text))) text = "";
  return text.replace(/\s+/g, " ");
}

async function translate(text, src, dst) {
  const pair = `${src}-${dst}`;
  const p = await loadMT(pair);
  // Translate sentence by sentence; Marian degrades on long run-ons.
  const parts = text.match(/[^.!?…]+[.!?…]*\s*/g) || [text];
  const outs = [];
  for (const part of parts) {
    const s = part.trim();
    if (!s) continue;
    const r = await p(s, { max_new_tokens: 160 });
    outs.push(r[0].translation_text.trim());
  }
  return outs.join(" ");
}

async function utterance(chId, id, audio, src) {
  const t0 = performance.now();
  const text = await transcribe(audio, src);
  if (!text) { post("drop", { channel: chId, id }); return; }
  const dst = src === "en" ? cfg.lang : "en";
  post("transcript", { channel: chId, id, text, src });
  const t1 = performance.now();
  const translation = await translate(text, src, dst);
  post("result", {
    channel: chId, id, text, translation, src, dst,
    ms: { asr: Math.round(t1 - t0), mt: Math.round(performance.now() - t1), audio: Math.round(audio.length / 16) },
  });
}

async function recap(rows, lang) {
  const { pipeline } = await lib();
  if (!llm) {
    llm = await pipeline("text-generation", "onnx-community/Qwen2.5-0.5B-Instruct", {
      device: "webgpu", dtype: "q4f16", progress_callback: progress("Recap AI"),
    });
  }
  const langName = { ru: "Russian", uk: "Ukrainian", en: "English" }[lang];
  const log = rows.slice(-40).map((r) => `- ${r.who}: ${r.en}`).join("\n");
  const messages = [
    { role: "system", content: "You summarize Counter-Strike 2 team voice chat. Be short and concrete." },
    { role: "user", content: `Chat log:\n${log}\n\nWrite 3 short bullet points in English: what the team said, and any open questions.` },
  ];
  const out = await llm(messages, { max_new_tokens: 160, do_sample: false });
  let en = out[0].generated_text.at(-1).content.trim();
  let native = lang === "en" ? en : await translate(en.replace(/^[-*•]\s*/gm, "").split("\n").filter(Boolean).join(". "), "en", lang);
  return { en, native };
}

self.onmessage = async ({ data }) => {
  const { type } = data;
  try {
    if (type === "init") {
      cfg = { ...cfg, ...data.cfg };
      await lib();
      device = data.forceWasm ? "wasm" : await detectDevice();
      post("device", { device });
      post("status", { text: "VAD" });
      await loadVAD();
      post("status", { text: "ASR" });
      await loadASR(cfg.size);
      post("status", { text: "MT" });
      // Load what the active channels need: native→en first, en→native on demand.
      await loadMT(`${cfg.lang}-en`);
      post("ready", { device });
      enqueue(() => loadMT(`en-${cfg.lang}`).then(() => post("mtready", { pair: `en-${cfg.lang}` })));
    } else if (type === "config") {
      const prev = cfg;
      cfg = { ...cfg, ...data.cfg, channels: { ...cfg.channels, ...(data.cfg.channels || {}) } };
      if (prev.size !== cfg.size && asr) enqueue(async () => { post("status", { text: "ASR" }); await loadASR(cfg.size); post("ready", { device }); });
      if (prev.lang !== cfg.lang && asr) enqueue(async () => { await loadMT(`${cfg.lang}-en`); await loadMT(`en-${cfg.lang}`); post("ready", { device }); });
    } else if (type === "audio") {
      if (!asr || !vadModel) return;
      const c = data.channel;
      feeds[c] = (feeds[c] || Promise.resolve()).then(() => feed(c, data.samples)).catch((e) => post("error", { message: String(e?.message || e) }));
    } else if (type === "flush") {
      const ch = channels[data.channel];
      if (ch?.active) finish(ch, true);
    } else if (type === "reset") {
      channels[data.channel]?.reset();
    } else if (type === "text") {
      enqueue(async () => {
        const translation = await translate(data.text, data.src, data.dst);
        post("textresult", { id: data.id, text: data.text, translation, src: data.src, dst: data.dst });
      });
    } else if (type === "recap") {
      enqueue(async () => {
        const r = await recap(data.rows, cfg.lang);
        post("recap", r);
      });
    } else if (type === "wav") {
      // Test hook: push a whole clip through the same VAD path.
      const ch = data.channel || "mic";
      const s = data.samples;
      feeds[ch] = (feeds[ch] || Promise.resolve()).then(async () => {
        for (let i = 0; i < s.length; i += 4096) await feed(ch, s.slice(i, i + 4096));
        await feed(ch, new Float32Array(SAMPLE_RATE)); // trailing silence closes the utterance
        if (channels[ch].active) finish(channels[ch], true);
      }).catch((e) => post("error", { message: String(e?.message || e) }));
    }
  } catch (e) {
    post("error", { message: String(e?.message || e) });
  }
};
