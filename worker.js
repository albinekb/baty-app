// TORNADA T-800 — model worker.
// Runs every model off the main thread: Silero VAD, Whisper speech-to-text,
// Opus-MT translation and an optional small LLM for the match recap.

import { ASR_HINT, plainSlang, fixTerms, fixHeard, glossaryFor } from "./callouts.js";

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
// Game audio is full of gunfire and footsteps; it has to sound more like a voice before we cut it out.
const SPEECH_THRESHOLD = { mic: 0.35, game: 0.5 };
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
  /please subscribe/i, /^\s*(you|uh+|um+|hmm+|oh|ah|bye|okay|thank you)[.!?]*\s*$/i, /^\s*\[.*\]\s*$/, /^\s*\(.*\)\s*$/, /^[\s.,!?…-]*$/, /amara\.org/i,
];

let device = "wasm";
let vadModel = null;
let asr = null, asrKey = "";
const mt = new Map(); // key -> pipeline
let llm = null;
let tr = null; // AI translator (Gemma 3 1B, WebGPU)
const TR_MODEL = "onnx-community/gemma-3-1b-it-ONNX-GQA";
let hintsOk = true; // switched off for good if prompted decoding ever fails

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
    const speaking = p > (SPEECH_THRESHOLD[chId] ?? 0.35) || (ch.active && p > EXIT_THRESHOLD);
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

// Whisper with a short "previous text" of CS2 words, so callouts like "banana" or "апсы" come out right.
async function hinted(audio, lang) {
  const { processor, model, tokenizer } = asr;
  const id = (t) => tokenizer.model.tokens_to_ids.get(t);
  const prompt = tokenizer.encode(" " + ASR_HINT[lang], { add_special_tokens: false });
  const start = [id("<|startofprev|>"), ...prompt, id("<|startoftranscript|>"), id(`<|${lang}|>`), id("<|transcribe|>"), id("<|notimestamps|>")];
  if (start.some((x) => x == null)) throw new Error("whisper tokens missing");
  const inputs = await processor(audio);
  const out = await model.generate({ ...inputs, decoder_input_ids: start, max_new_tokens: 96 });
  const ids = out.tolist()[0].slice(start.length).map(Number);
  return tokenizer.decode(ids, { skip_special_tokens: true });
}

// Whisper sometimes just repeats the hint on noise.
function echoesHint(text, lang) {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  if (words.length < 4) return false;
  const hint = new Set(ASR_HINT[lang].toLowerCase().match(/[\p{L}\p{N}]+/gu));
  return words.filter((w) => hint.has(w)).length / words.length > 0.6;
}

async function transcribe(audio, lang) {
  let text = null;
  if (cfg.hints !== false && hintsOk) {
    try {
      text = await hinted(audio, lang);
      if (echoesHint(text, lang)) text = "";
    } catch (e) {
      hintsOk = false;
      post("log", { kind: "hints-off", message: String(e?.message || e) });
    }
  }
  if (text == null) {
    const out = await asr(audio, { language: WHISPER_LANG[lang], task: "transcribe", max_new_tokens: 96 });
    text = out.text || "";
  }
  text = text.trim();
  if (HALLUCINATIONS.some((r) => r.test(text))) text = "";
  return fixHeard(text.replace(/\s+/g, " "), lang);
}

// Loaded beside the queue (not in it) so speech keeps flowing through the basic translator meanwhile.
let trLoading = null;
function startAI() {
  if (tr || trLoading || device !== "webgpu") return;
  const t0 = performance.now();
  trLoading = loadTranslatorAI()
    .then(() => post("aiready", { ms: Math.round(performance.now() - t0) }))
    .catch((e) => post("aifail", { message: String(e?.message || e) }))
    .finally(() => { trLoading = null; });
}
async function loadTranslatorAI() {
  if (tr) return tr;
  const { pipeline } = await lib();
  tr = await pipeline("text-generation", TR_MODEL, {
    device: "webgpu", dtype: "q4f16", progress_callback: progress("AI translator"),
  });
  return tr;
}

const LANG_NAME = { ru: "Russian", uk: "Ukrainian", en: "English" };
async function translateAI(text, src, dst) {
  const gen = await loadTranslatorAI();
  const messages = [{
    role: "user",
    content: `You translate Counter-Strike 2 team voice chat from ${LANG_NAME[src]} to ${LANG_NAME[dst]}. ` +
      `Write it the way a gamer would say it: short and natural. Keep map callouts and game words as the team says them. ` +
      `Team words (English = ${LANG_NAME[src === "en" ? dst : src]}): ${glossaryFor(src === "en" ? dst : src)}.\n` +
      `Reply with the translation only, no quotes, no notes.\n\n${text}`,
  }];
  const out = await gen(messages, { max_new_tokens: 120, do_sample: false });
  let s = out[0].generated_text.at(-1).content.trim();
  s = s.split("\n").find((l) => l.trim())?.trim() || "";
  s = s.replace(/^["«“']+|["»”']+$/g, "").replace(/^(translation|перевод|переклад)\s*:\s*/i, "");
  if (!s) throw new Error("empty AI translation");
  return s;
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

async function translate(text, src, dst) {
  if (cfg.mt === "ai" && tr) {
    try { return { text: await withTimeout(translateAI(text, src, dst), 8000), by: "ai" }; }
    catch (e) { post("log", { kind: "ai-fallback", message: String(e?.message || e) }); }
  }
  return { text: await translateMT(text, src, dst), by: "mt" };
}

async function translateMT(text, src, dst) {
  const pair = `${src}-${dst}`;
  const p = await loadMT(pair);
  const source = text;
  if (cfg.slang !== false) text = plainSlang(text, src);
  // Translate sentence by sentence; Marian degrades on long run-ons.
  const parts = text.match(/[^.!?…]+[.!?…]*\s*/g) || [text];
  const outs = [];
  for (const part of parts) {
    const s = part.trim();
    if (!s) continue;
    const r = await p(s, { max_new_tokens: 160 });
    outs.push(r[0].translation_text.trim());
  }
  const out = outs.join(" ");
  return cfg.slang !== false ? fixTerms(source, out, dst) : out;
}

async function utterance(chId, id, audio, src) {
  const t0 = performance.now();
  const text = await transcribe(audio, src);
  if (!text) { post("drop", { channel: chId, id }); return; }
  const dst = src === "en" ? cfg.lang : "en";
  post("transcript", { channel: chId, id, text, src });
  const t1 = performance.now();
  const { text: translation, by } = await translate(text, src, dst);
  post("result", {
    channel: chId, id, text, translation, src, dst, by,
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
  let native = lang === "en" ? en : await translateMT(en.replace(/^[-*•]\s*/gm, "").split("\n").filter(Boolean).join(". "), "en", lang);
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
      const timed = async (what, fn) => { const t0 = performance.now(); await fn(); post("log", { kind: "load", what, ms: Math.round(performance.now() - t0) }); };
      post("status", { text: "VAD" });
      await timed("vad", loadVAD);
      post("status", { text: "ASR" });
      await timed("whisper-" + cfg.size, () => loadASR(cfg.size));
      post("status", { text: "MT" });
      // Load what the active channels need: native→en first, en→native on demand.
      await timed(`mt-${cfg.lang}-en`, () => loadMT(`${cfg.lang}-en`));
      post("ready", { device });
      if (cfg.mt === "ai") startAI();
      enqueue(() => loadMT(`en-${cfg.lang}`).then(() => post("mtready", { pair: `en-${cfg.lang}` })));
    } else if (type === "config") {
      const prev = cfg;
      cfg = { ...cfg, ...data.cfg, channels: { ...cfg.channels, ...(data.cfg.channels || {}) } };
      if (prev.size !== cfg.size && asr) enqueue(async () => { post("status", { text: "ASR" }); await loadASR(cfg.size); post("ready", { device }); });
      if (cfg.mt === "ai" && asr) startAI();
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
        const t0 = performance.now();
        const { text: translation, by } = await translate(data.text, data.src, data.dst);
        post("textresult", { id: data.id, channel: data.channel, from: data.from, text: data.text, translation, src: data.src, dst: data.dst, by, ms: { mt: Math.round(performance.now() - t0) } });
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
