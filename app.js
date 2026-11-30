// TORNADA T-800 — UI, audio capture and history.
import { MAPS } from "./callouts.js";
const $ = (s) => document.querySelector(s);
const APP_VERSION = "2.0";

// ---------- settings + history (per device) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem("t800:" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("t800:" + k, JSON.stringify(v)); } catch {} },
};
const cfg = Object.assign(
  {
    lang: "ru", size: "base", speakOut: false, speakIn: false, big: false, wasm: false, micMode: "native",
    mt: "fast", hints: true, noise: true, log: true, map: "Mirage",
    voiceOut: false, voice: "am_michael", sink: "", voiceMe: false, micId: "", name: "", linkCode: "",
  },
  store.get("cfg", {}),
);
// rows saved mid-translation would show "переводится…" forever after a reload
let rows = (Array.isArray(store.get("rows", [])) ? store.get("rows", []) : []).filter((r) => r && r.id && !r.pending);
const saveCfg = () => store.set("cfg", cfg);
const saveRows = () => store.set("rows", rows.slice(-300));

const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isMobile = isIOS || /Android|Mobi/i.test(navigator.userAgent);
// Only Chromium (Chrome/Edge) hands system audio to getDisplayMedia. Firefox and desktop Safari show the
// picker but never give audio, so on those the button stays and explains instead.
const isChromium = /Chrome\/|Chromium\/|Edg\//.test(navigator.userAgent) && !/Firefox\//.test(navigator.userAgent);
const hasDisplayMedia = !!navigator.mediaDevices?.getDisplayMedia && !isMobile;
const canGameAudio = hasDisplayMedia && isChromium;
// crypto.randomUUID is missing on plain-http LAN addresses (and iOS < 15.4)
const uid = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const LANG_TAG = { ru: "RU", uk: "UA", en: "EN" };
const VOICE_LANG = { ru: "ru-RU", uk: "uk-UA", en: "en-US" };

// ---------- test log ----------
// Everything that matters for judging a real match: load times, each line with its timings, drops, errors.
// Stays on this device until someone taps "Save log".
const LOG_MAX = 3000;
let tlog = store.get("log", []);
if (!Array.isArray(tlog)) tlog = [];
let logSaveT;
function logEv(kind, data = {}) {
  if (cfg.log === false) return;
  tlog.push({ t: Date.now(), kind, ...data });
  if (tlog.length > LOG_MAX) tlog = tlog.slice(-LOG_MAX);
  clearTimeout(logSaveT); logSaveT = setTimeout(() => store.set("log", tlog), 1500);
  const c = document.getElementById("logCount"); if (c) c.textContent = tlog.length;
}
const median = (a) => { a = a.filter(Number.isFinite).sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; };
const p90 = (a) => { a = a.filter(Number.isFinite).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * 0.9))] : null; };
function logReport() {
  const res = tlog.filter((e) => e.kind === "result");
  const by = (ch) => res.filter((e) => e.channel === ch);
  const stats = (list) => ({
    lines: list.length,
    median_total_ms: median(list.map((e) => e.total)), p90_total_ms: p90(list.map((e) => e.total)),
    median_asr_ms: median(list.map((e) => e.ms?.asr)), median_mt_ms: median(list.map((e) => e.ms?.mt)),
    median_audio_ms: median(list.map((e) => e.ms?.audio)),
  });
  const count = (k) => tlog.filter((e) => e.kind === k).length;
  return {
    app: "TORNADA T-800", version: APP_VERSION, exported: new Date().toISOString(),
    env: { ua: navigator.userAgent, device, webgpu: "gpu" in navigator, ios: isIOS, gameAudio: canGameAudio, overlay: "documentPictureInPicture" in window },
    cfg: { ...cfg, linkCode: cfg.linkCode ? "set" : "" },
    summary: {
      mic: stats(by("mic")), game: stats(by("game")),
      ai_translations: res.filter((e) => e.by === "ai").length,
      dropped: count("drop"), errors: count("error"), marked_bad: tlog.filter((e) => e.kind === "bad" && e.on).length,
      tts: count("tts"), link_in: count("link-in"),
      load_ms: Object.fromEntries(tlog.filter((e) => e.kind === "load").map((e) => [e.what, e.ms])),
    },
    events: tlog,
  };
}
async function saveLog() {
  const name = `t800-log-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.json`;
  const blob = new Blob([JSON.stringify(logReport(), null, 1)], { type: "application/json" });
  // iPhone: the share sheet (AirDrop, Messages, Files); PC: a normal download
  if (isMobile && navigator.canShare) {
    const file = new File([blob], name, { type: "application/json" });
    if (navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === "AbortError") return; } }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- quick callouts ----------
const CALLOUTS = [
  { en: "Rush B!", ru: "Раш Б!", uk: "Раш Б!" },
  { en: "Going A.", ru: "Идём на А.", uk: "Йдемо на А." },
  { en: "I need help!", ru: "Мне нужна помощь!", uk: "Мені потрібна допомога!" },
  { en: "One enemy left, he's low.", ru: "Остался один, он лоу.", uk: "Залишився один, він лоу." },
  { en: "Enemy on B site.", ru: "Враг на пленте Б.", uk: "Ворог на плентi Б." },
  { en: "Bomb planted.", ru: "Бомба заложена.", uk: "Бомбу закладено." },
  { en: "I'm defusing, cover me!", ru: "Дефьюжу, прикрой!", uk: "Дефʼюжу, прикрий!" },
  { en: "Save this round.", ru: "Сейвим этот раунд.", uk: "Сейвимо цей раунд." },
  { en: "Eco round, don't buy.", ru: "Эко, не покупаем.", uk: "Еко, не купуємо." },
  { en: "Can you drop me a gun?", ru: "Скинешь мне оружие?", uk: "Скинеш мені зброю?" },
  { en: "Flash in!", ru: "Кидаю флешку!", uk: "Кидаю флешку!" },
  { en: "Smoke mid.", ru: "Смок на мид.", uk: "Смок на мід." },
  { en: "Nice shot!", ru: "Отличный выстрел!", uk: "Чудовий постріл!" },
  { en: "Sorry, my mistake.", ru: "Извините, моя ошибка.", uk: "Вибачте, моя помилка." },
  { en: "Wait for me.", ru: "Подождите меня.", uk: "Зачекайте мене." },
  { en: "Good game, thanks!", ru: "Хорошая игра, спасибо!", uk: "Гарна гра, дякую!" },
  { en: "I'll be back.", ru: "Я вернусь.", uk: "Я повернусь." },
];
const GLOSS = [
  ["rotate", { ru: "перейти на другой плент", uk: "перейти на інший плент" }],
  ["eco / save", { ru: "не покупать / сохранить оружие", uk: "не купувати / зберегти зброю" }],
  ["force buy", { ru: "покупать всё, что можно", uk: "купувати все, що можна" }],
  ["lurk", { ru: "тихо играть одному в тылу", uk: "тихо грати одному в тилу" }],
  ["lit / one HP", { ru: "сильно ранен, почти мёртв", uk: "сильно поранений, майже мертвий" }],
  ["stack B", { ru: "все идём защищать Б", uk: "всі захищаємо Б" }],
  ["entry", { ru: "кто заходит первым", uk: "хто заходить першим" }],
  ["trade", { ru: "добить врага, который убил тиммейта", uk: "добити ворога, що вбив тімейта" }],
  ["retake", { ru: "отбить плент после установки бомбы", uk: "відбити плент після закладання бомби" }],
  ["hostages (cs_office)", { ru: "заложники — их надо вывести", uk: "заручники — їх треба вивести" }],
];

// ---------- UI helpers ----------
let toastT;
function toast(msg, err = false) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false; t.classList.toggle("err", err);
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), err ? 5000 : 1600);
}
// quiet: an automatic copy outside a tap. Safari and Firefox refuse those; that's fine, the ⧉ button is right there.
async function copy(text, quiet = false) {
  if (!text) return false;
  try { await navigator.clipboard.writeText(text); toast("Скопировано · Copied"); return true; }
  catch {
    if (quiet) return false;
    const prev = document.activeElement;
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px";
    document.body.append(ta); ta.select(); ta.setSelectionRange(0, text.length); // iOS ignores select() alone
    let ok = false;
    try { ok = document.execCommand("copy"); } catch {}
    ta.remove(); prev?.focus?.({ preventScroll: true });
    toast(ok ? "Скопировано · Copied" : "Не удалось скопировать · Copy failed", !ok);
    return ok;
  }
}
let speaking = 0, ttsUnlocked = false;
// iOS only lets speechSynthesis talk on its own after it has spoken once inside a tap.
function unlockSpeech() {
  if (ttsUnlocked || !("speechSynthesis" in window)) return;
  ttsUnlocked = true;
  try { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; speechSynthesis.speak(u); } catch {}
}
function speak(text, lang) {
  if (!("speechSynthesis" in window) || !text) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = VOICE_LANG[lang];
  const v = speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith(lang === "uk" ? "uk" : lang));
  if (v) u.voice = v;
  u.rate = 1.02;
  speaking++;
  let done = false;
  // short tail so the end of our own voice coming back through the speakers is still ignored
  const end = () => { if (done) return; done = true; setTimeout(() => { speaking = Math.max(0, speaking - 1); }, 300); };
  u.onend = u.onerror = end;
  setTimeout(end, 3000 + text.length * 150); // Chrome and Safari sometimes never fire onend; don't stay muted forever
  speechSynthesis.speak(u);
}
const isQuestion = (s) => /[?？]\s*$/.test(s) ||
  /^(что|где|когда|как|почему|зачем|кто|сколько|какой|какая|куда|можно|можешь|ты|вы|есть ли|що|де|коли|як|чому|хто|скільки|який|куди|чи|можна|можеш|what|where|when|how|why|who|which|can|could|do|does|did|are|is|will|should|anyone)\b/i.test(s.trim());
const hhmm = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function whoOf(r) {
  if (r.channel === "link") return (r.from || "ДРУГ").toUpperCase();
  if (r.src === "en") return r.channel === "type" ? "ТЕКСТ" : "КОМАНДА";
  return r.channel === "type" ? "Я · ТЕКСТ" : r.channel === "phrase" ? "Я · ФРАЗА" : "Я";
}
function rowEl(r) {
  const li = document.createElement("li");
  const them = r.src === "en";
  const who = whoOf(r);
  li.className = "row" + (them ? " them" : "") + (r.q ? " q" : "") + (r.pending ? " pending" : "") + (r.example ? " example" : "") + (r.bad ? " bad" : "");
  li.dataset.id = r.id;
  li.innerHTML = `
    <div class="row-meta"><span class="who">${who}</span><span>${LANG_TAG[r.src]}→${LANG_TAG[r.dst] || "…"}</span><span>${hhmm(r.t)}</span>
      ${r.q ? '<span class="qtag">? ВОПРОС</span>' : ""}${r.example ? '<span class="ex">пример · example</span>' : ""}</div>
    <div class="tr">${esc(r.translation || r.partial || "переводится…")}</div>
    <div class="orig">${esc(r.text || "…")}</div>
    <div class="row-btns">
      <button data-act="copy" title="Копировать перевод · Copy" aria-label="Копировать">⧉</button>
      <button data-act="speak" title="Прочитать вслух · Speak" aria-label="Прочитать вслух">🔊</button>
      ${r.example ? "" : `<button data-act="bad" class="${r.bad ? "on" : ""}" title="Плохой перевод · Bad translation (goes in the test log)" aria-label="Плохой перевод">👎</button>`}
    </div>`;
  return li;
}
function render() {
  const feed = $("#feed");
  feed.replaceChildren(...[...rows].reverse().map(rowEl));
  $("#qCount").textContent = rows.filter((r) => r.q && !r.example).length;
  renderOverlay();
}
function upsert(r) {
  // the example rows go away the first time a real one arrives
  if (!r.example && rows.some((x) => x.example)) { rows = rows.filter((x) => !x.example); render(); }
  const i = rows.findIndex((x) => x.id === r.id);
  if (i >= 0) rows[i] = { ...rows[i], ...r }; else rows.push({ t: Date.now(), ...r });
  const full = rows.find((x) => x.id === r.id);
  const old = document.querySelector(`.row[data-id="${r.id}"]`);
  const el = rowEl(full);
  if (old) old.replaceWith(el); else { el.classList.add("fresh"); $("#feed").prepend(el); }
  $("#qCount").textContent = rows.filter((x) => x.q && !x.example).length;
  if (!full.pending) saveRows();
  renderOverlay();
}
function dropRow(id) {
  rows = rows.filter((r) => r.id !== id);
  document.querySelector(`.row[data-id="${id}"]`)?.remove();
  renderOverlay();
}

function setNow(tag, text, busy = false) {
  $("#nowTag").textContent = tag; $("#nowText").textContent = text; $("#now").classList.toggle("busy", busy);
  renderOverlay();
}

// ---------- worker ----------
const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
let ready = false, booted = false, device = "—";
const bars = new Map();
function bar(label, loaded, total) {
  let b = bars.get(label);
  if (!b) {
    b = document.createElement("div"); b.className = "bar";
    b.innerHTML = `<span>${esc(label)}</span><span class="track"><span class="fill"></span></span><span class="n"></span>`;
    $("#bars").append(b); bars.set(label, b); $("#bars").hidden = false;
  }
  const pct = total ? Math.min(100, (loaded / total) * 100) : 0;
  b.querySelector(".fill").style.width = pct + "%";
  b.querySelector(".n").textContent = `${(loaded / 1e6).toFixed(0)}/${(total / 1e6).toFixed(0)} MB`;
  b.classList.toggle("done", pct >= 99.9);
}

worker.onmessage = ({ data: m }) => {
  switch (m.type) {
    case "device":
      device = m.device;
      logEv("device", { device: m.device, fallback: m.fallback });
      $("#hudDevice").textContent = m.device === "webgpu" ? "WEBGPU" : "WASM";
      $("#hudDevice").classList.add("ok");
      break;
    case "progress": bar(m.label, m.loaded, m.total); break;
    case "status": setNow("ЗАГРУЗКА", { VAD: "Детектор голоса…", ASR: "Распознавание речи…", MT: "Переводчик…" }[m.text] || m.text, true); break;
    case "ready":
      if (!booted) logEv("ready", { ms: Math.round(performance.now() - bootT0) });
      ready = true; booted = true;
      $("#hudModel").textContent = `WHISPER ${cfg.size.toUpperCase()} · ${LANG_TAG[cfg.lang]}⇄EN`;
      $("#hudModel").classList.add("ok");
      $("#boot").hidden = true; $("#controls").hidden = false;
      setNow("ONLINE", "Система в сети. Нажми «Я ГОВОРЮ» и говори. · Tap the mic and talk.");
      if (pendingMic) { pendingMic = false; toggleMic(true); }
      break;
    case "speech": {
      const btn = m.channel === "mic" ? $("#btnMic") : $("#btnGame");
      btn.classList.toggle("talking", m.on);
      if (m.on) setNow(m.channel === "mic" ? "СЛЫШУ" : "КОМАНДА", "…", true);
      else speechEnd[m.channel] = performance.now();
      renderOverlay();
      break;
    }
    case "level": {
      const el = m.channel === "mic" ? $("#micMeter") : $("#gameMeter");
      el.style.width = Math.round(Math.min(1, m.p) * 100) + "%";
      break;
    }
    case "partial": {
      const src = srcFor(m.channel);
      upsert({ id: m.id, t: Date.now(), channel: m.channel, src, dst: src === "en" ? cfg.lang : "en", text: m.text, partial: "", pending: true, q: false });
      setNow("СЛЫШУ", m.text, true);
      break;
    }
    case "transcript": {
      const src = m.src;
      upsert({ id: m.id, t: rows.find((r) => r.id === m.id)?.t || Date.now(), channel: m.channel, src, dst: src === "en" ? cfg.lang : "en", text: m.text, pending: true, q: isQuestion(m.text) });
      setNow("ПЕРЕВОЖУ", m.text, true);
      break;
    }
    case "result": {
      const q = isQuestion(m.text) || isQuestion(m.translation);
      upsert({ id: m.id, channel: m.channel, src: m.src, dst: m.dst, text: m.text, translation: m.translation, pending: false, q, ms: m.ms });
      setNow(m.src === "en" ? "КОМАНДА" : "EN", m.translation);
      window.__t800?.results.push(m);
      const total = speechEnd[m.channel] ? Math.round(performance.now() - speechEnd[m.channel]) : null;
      logEv("result", { id: m.id, channel: m.channel, src: m.src, dst: m.dst, text: m.text, translation: m.translation, by: m.by, ms: m.ms, total });
      if (m.src !== "en") mine(rows.find((r) => r.id === m.id));
      if (m.src === "en" && cfg.speakIn) speak(m.translation, cfg.lang);
      break;
    }
    case "drop": dropRow(m.id); logEv("drop", { channel: m.channel }); break;
    case "textresult": {
      const q = isQuestion(m.text);
      upsert({ id: m.id, channel: m.channel || "type", from: m.from, src: m.src, dst: m.dst, text: m.text, translation: m.translation, pending: false, q, t: Date.now() });
      if (m.id === lastTypeId) showTypeOut(m.translation, m.dst);
      window.__t800?.results.push(m);
      logEv("text", { channel: m.channel || "type", src: m.src, text: m.text, translation: m.translation, by: m.by, ms: m.ms });
      if (m.channel !== "link") { if (m.src !== "en") mine(rows.find((r) => r.id === m.id)); else linkSendRow(rows.find((r) => r.id === m.id)); }
      break;
    }
    case "log": logEv(m.kind, { message: m.message, what: m.what, ms: m.ms }); break;
    case "aiready": logEv("ai-ready", { ms: m.ms }); toast("ИИ-переводчик готов · AI translator ready"); break;
    case "aifail": logEv("ai-fail", { message: m.message }); toast("ИИ-переводчик не загрузился, работает быстрый · AI translator failed, using the fast one", true); break;
    case "recap": showRecap(m); break;
    case "mtready": break;
    case "error":
      console.error("[t800]", m.message);
      logEv("error", { message: m.message });
      toast("Ошибка: " + m.message.slice(0, 140), true);
      if (!booted) { $("#btnStart").disabled = false; pendingMic = false; setNow("ОШИБКА", m.message); }
      break;
  }
};

const speechEnd = {};
let bootT0 = 0;
// A line Baty said or typed in his own language: voice it in English, send it to the linked friend.
function mine(r) {
  if (!r || !r.translation) return;
  if (cfg.voiceOut) sayOut(r.translation, r.channel);
  else if (cfg.speakOut) speak(r.translation, "en");
  linkSendRow(r);
}

const srcFor = (channel) => (channel === "game" ? "en" : cfg.micMode === "en" ? "en" : cfg.lang);

// ---------- audio ----------
let ctx = null, ctxReady = null, micNode = null, micStream = null, gameNode = null, gameStream = null, pendingMic = false;
let micBusy = false, gameBusy = false;
const isOn = (id) => $(id).dataset.on === "true";
const listening = () => isOn("#btnMic") || isOn("#btnGame");
// resume() outside a tap can stay pending forever on iOS, so never await it.
function resumeCtx() { if (ctx && ctx.state !== "running" && ctx.state !== "closed") ctx.resume().catch(() => {}); }
// Creates and resumes the context synchronously (so iOS sees it inside the tap), then loads the worklet.
function audioCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    // Desktop: 48 kHz so the RNNoise filter can run. Phones: whatever the hardware wants (iOS is picky).
    let c = null;
    try { c = AC && new AC(isMobile ? { latencyHint: "interactive" } : { latencyHint: "interactive", sampleRate: 48000 }); }
    catch { c = AC && new AC({ latencyHint: "interactive" }); }
    if (!c?.audioWorklet) {
      c?.close?.().catch(() => {});
      return Promise.reject(Object.assign(new Error("AudioWorklet unavailable"), { name: window.isSecureContext ? "NotSupportedError" : "SecureContextRequired" }));
    }
    ctx = c;
    // iOS: "interrupted" after a call, Siri or backgrounding; any later tap resumes it.
    c.addEventListener("statechange", () => {
      logEv("audio-state", { state: c.state });
      if (c.state !== "running" && c.state !== "closed" && listening() && document.visibilityState === "visible")
        toast("Звук на паузе — коснись экрана · Tap anywhere to resume", true);
    });
    ctxReady = c.audioWorklet.addModule(new URL("./capture-worklet.js", import.meta.url).href).then(() => c, (e) => {
      if (ctx === c) { ctx = ctxReady = null; c.close().catch(() => {}); }
      throw e;
    });
  }
  resumeCtx();
  return ctxReady;
}
for (const ev of ["touchend", "click", "keydown"]) document.addEventListener(ev, resumeCtx, { capture: true, passive: true });

const MUTE_MIC_ON_TTS = isMobile; // a phone's mic hears its own speaker
// RNNoise (from Jitsi/Discord-style noise suppression) as an AudioWorklet. Desktop only, loaded on first use.
const NS = "https://cdn.jsdelivr.net/npm/@sapphi-red/web-noise-suppressor@0.3.5/dist/";
let noiseP = null;
function loadNoise(c) {
  if (!noiseP) noiseP = (async () => {
    const lib = await import(NS + "index.min.js");
    const wasm = await lib.loadRnnoise({ url: NS + "rnnoise.wasm", simdUrl: NS + "rnnoise_simd.wasm" });
    await c.audioWorklet.addModule(NS + "rnnoise/workletProcessor.js");
    return { lib, wasm };
  })().catch((e) => { logEv("noise-fail", { message: String(e?.message || e) }); noiseP = null; return null; });
  return noiseP;
}

function tap(c, stream, channel, noise = null) {
  const src = c.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(c, "capture-16k");
  const extra = [];
  let head = src;
  if (channel === "game") {
    // Team voice lives in roughly 150 Hz to 4 kHz; cut the bass of explosions and the hiss of footsteps.
    const hp = c.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 150;
    const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 4200;
    head.connect(hp); hp.connect(lp); head = lp; extra.push(hp, lp);
    if (noise && c.sampleRate === 48000) {
      try {
        const rn = new noise.lib.RnnoiseWorkletNode(c, { maxChannels: 1, wasmBinary: noise.wasm });
        head.connect(rn); head = rn; extra.push(rn);
      } catch (e) { logEv("noise-fail", { message: String(e?.message || e) }); }
    }
  }
  node.port.onmessage = ({ data }) => {
    // don't translate our own TTS coming back through system audio / the phone speaker
    if (speaking && (channel === "game" || MUTE_MIC_ON_TTS)) return;
    worker.postMessage({ type: "audio", channel, samples: data }, [data.buffer]);
  };
  // Keep the graph pulling on Safari without making any sound.
  const mute = c.createGain(); mute.gain.value = 0;
  head.connect(node); node.connect(mute); mute.connect(c.destination);
  return { src, node, mute, extra };
}
function untap(n) {
  try {
    n?.src.disconnect(); n?.node.disconnect(); n?.mute.disconnect(); if (n) n.node.port.onmessage = null;
    for (const x of n?.extra || []) { x.disconnect(); x.destroy?.(); }
  } catch {}
}

function micError(e) {
  switch (e?.name) {
    case "NotAllowedError": case "SecurityError": return "Нет доступа к микрофону. Разреши его в настройках браузера. · Allow the microphone";
    case "NotFoundError": case "OverconstrainedError": return "Микрофон не найден · No microphone found";
    case "NotReadableError": case "AbortError": return "Микрофон занят другой программой · Mic is busy in another app";
    case "SecureContextRequired": return "Нужен HTTPS (или localhost) для микрофона · Open over HTTPS";
    default: return "Не удалось включить микрофон · " + (e?.name || e);
  }
}
async function toggleMic(force) {
  const on = force ?? !isOn("#btnMic");
  if (!booted) { pendingMic = on; return; } // models still loading: start once they're ready
  if (on === isOn("#btnMic") || micBusy) return;
  if (on) {
    micBusy = true;
    const ctxP = audioCtx(); // before any await: still inside the tap
    ctxP.catch(() => {});
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("no getUserMedia"), { name: "SecureContextRequired" });
      const want = (id) => ({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, ...(id ? { deviceId: { exact: id } } : {}) } });
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia(want(cfg.micId)); }
      catch (e) { if (!cfg.micId || (e.name !== "OverconstrainedError" && e.name !== "NotFoundError")) throw e; stream = await navigator.mediaDevices.getUserMedia(want("")); }
      // If Windows' default mic is the VB-Cable (set up for the game), we would only hear our own English voice.
      if (!cfg.micId && VIRTUAL.test(stream.getAudioTracks()[0]?.label || "")) {
        const real = (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications" && !VIRTUAL.test(d.label));
        if (real) { stream.getTracks().forEach((t) => t.stop()); stream = await navigator.mediaDevices.getUserMedia(want(real.deviceId)); }
      }
      logEv("mic-on", { label: stream.getAudioTracks()[0]?.label, rate: ctx?.sampleRate });
      micStream = stream;
      micNode = tap(await ctxP, stream, "mic");
      // iOS can take the mic away (phone call, another app); reflect it instead of showing "on" while deaf
      stream.getAudioTracks()[0]?.addEventListener("ended", () => { if (micStream === stream) toggleMic(false); });
      worker.postMessage({ type: "config", cfg: { channels: { mic: cfg.micMode } } });
      wake(true);
    } catch (e) {
      untap(micNode); micStream?.getTracks().forEach((t) => t.stop());
      micNode = micStream = null;
      toast(micError(e), true);
      return;
    } finally { micBusy = false; }
  } else {
    worker.postMessage({ type: "flush", channel: "mic" });
    untap(micNode); micStream?.getTracks().forEach((t) => t.stop());
    micNode = micStream = null;
    $("#micMeter").style.width = "0%"; $("#btnMic").classList.remove("talking");
  }
  $("#btnMic").dataset.on = String(on);
  listeningUI();
}
async function toggleGame() {
  const on = !isOn("#btnGame");
  if (on && !canGameAudio) {
    toast("Звук игры захватывают только Chrome и Edge на Windows. Здесь — режим «Слушаю» с микрофоном. · Game audio needs Chrome/Edge", true);
    return;
  }
  if (gameBusy) return;
  if (on) {
    gameBusy = true;
    const ctxP = audioCtx(); ctxP.catch(() => {});
    let stream = null;
    try {
      // getDisplayMedia must be called straight from the click. System audio only comes with "Entire screen"
      // on Windows, so hint the picker there; a window share has no audio, a tab share gives that tab's audio.
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: "monitor" },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false },
        systemAudio: "include", selfBrowserSurface: "exclude", surfaceSwitching: "exclude", monitorTypeSurfaces: "include",
      });
      const surface = stream.getVideoTracks()[0]?.getSettings?.().displaySurface;
      if (!stream.getAudioTracks().length) {
        stream.getTracks().forEach((t) => t.stop());
        toast("Звук не выбран. Выбери «Весь экран» и включи «Системный звук». · Pick 'Entire screen' and tick 'Share system audio'.", true);
        return;
      }
      // we only need the audio; dropping the video track keeps the audio track alive in Chromium
      stream.getVideoTracks().forEach((t) => t.stop());
      if (surface === "browser") toast("Это звук вкладки, а не игры. Для CS2 выбери «Весь экран». · That's tab audio, not the game.");
      const track = stream.getAudioTracks()[0];
      gameStream = stream;
      track.addEventListener("ended", () => { if (gameStream === stream && isOn("#btnGame")) toggleGame(); });
      const c = await ctxP;
      const noise = cfg.noise ? await loadNoise(c) : null;
      gameNode = tap(c, stream, "game", noise);
      logEv("game-on", { surface, noise: !!noise && c.sampleRate === 48000, rate: c.sampleRate });
      wake(true);
    } catch (e) {
      untap(gameNode); stream?.getTracks().forEach((t) => t.stop());
      gameNode = gameStream = null;
      if (e.name !== "NotAllowedError" && e.name !== "AbortError") toast("Не удалось захватить звук игры · " + e.name, true);
      return;
    } finally { gameBusy = false; }
  } else {
    worker.postMessage({ type: "flush", channel: "game" });
    untap(gameNode); gameStream?.getTracks().forEach((t) => t.stop());
    gameNode = gameStream = null;
    $("#gameMeter").style.width = "0%"; $("#btnGame").classList.remove("talking");
  }
  $("#btnGame").dataset.on = String(on);
  listeningUI();
}
function listeningUI() {
  const any = listening();
  document.body.classList.toggle("listening", any);
  if (!any) wake(false);
  renderOverlay();
}
let lock = null;
async function wake(on) {
  try {
    if (on && !lock && "wakeLock" in navigator && document.visibilityState === "visible") { lock = await navigator.wakeLock.request("screen"); lock.addEventListener("release", () => (lock = null)); }
    if (!on && lock) { const l = lock; lock = null; await l.release(); }
  } catch {}
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  resumeCtx();
  if (listening()) wake(true);
});

// ---------- mic mode ----------
function micModeUI() {
  const L = LANG_TAG[cfg.lang];
  $("#modeNative").classList.toggle("on", cfg.micMode === "native");
  $("#modeEn").classList.toggle("on", cfg.micMode === "en");
  $("#modeNative small").textContent = `${L}→EN`;
  $("#modeEn small").textContent = `EN→${L}`;
  $("#micLabel").textContent = cfg.micMode === "en" ? "СЛУШАЮ" : "Я ГОВОРЮ";
  $("#micSub").textContent = cfg.micMode === "en" ? `микрофон слышит команду · EN → ${L}` : `микрофон · ${L} → EN`;
  $("#btnGame small").textContent = `звук игры · EN → ${L}`;
}
function setMicMode(mode) {
  if (cfg.micMode === mode) return;
  cfg.micMode = mode; saveCfg(); micModeUI();
  // Close the utterance in progress with the old mode (a reset would leave its row stuck on "переводится…"),
  // then switch; the worker handles both in order.
  worker.postMessage({ type: "flush", channel: "mic" });
  worker.postMessage({ type: "config", cfg: { channels: { mic: mode } } });
}

// ---------- typing ----------
let lastTypeId = null;
function detectSrc(text) {
  const cyr = (text.match(/[Ѐ-ӿ]/g) || []).length;
  const lat = (text.match(/[A-Za-z]/g) || []).length;
  if (cyr > lat) return /[іїєґІЇЄҐ]/.test(text) ? "uk" : /[ыэъЫЭЪё]/.test(text) ? "ru" : cfg.lang;
  return "en";
}
function translateText(text, channel = "type") {
  text = text.trim();
  if (!text) return;
  const src = detectSrc(text);
  if (!booted) {
    // No models here (e.g. a friend's phone): the linked device translates it.
    if (link?.ok) {
      linkSend({ kind: "say", text, src });
      upsert({ id: uid(), t: Date.now(), channel: "type", src, dst: src === "en" ? "ru" : "en", text, translation: "→ отправлено другу · sent", pending: false, q: isQuestion(text) });
      $("#typeIn").value = "";
      return;
    }
    toast("Сначала нажми «Активировать» · Activate first", true); return;
  }
  const dst = src === "en" ? cfg.lang : "en";
  const id = uid();
  lastTypeId = id;
  upsert({ id, t: Date.now(), channel, src, dst, text, pending: true, q: isQuestion(text) });
  worker.postMessage({ type: "text", id, text, src, dst });
}
function showTypeOut(text, lang) {
  const o = $("#typeOut");
  o.hidden = false;
  o.innerHTML = `<div class="tr">${esc(text)}</div><div class="row-btns" style="grid-row:auto;flex-direction:row"><button type="button" data-act="copy">⧉</button><button type="button" data-act="speak">🔊</button></div>`;
  o.dataset.text = text; o.dataset.lang = lang;
  if (lang === "en") copy(text, true); // not inside a tap: Safari/Firefox refuse silently, the ⧉ button still works
}

// ---------- recap ----------
function showRecap(m) {
  const r = $("#recap");
  r.hidden = false;
  const items = (m.native || "").replace(/([.!?])\s+/g, "$1\n").split(/\n+/).map((s) => s.replace(/^[-*•\d.]+\s*/, "").trim()).filter(Boolean);
  r.innerHTML = `<h3>ИТОГ · RECAP</h3><ul>${items.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` + (m.en && m.en !== m.native ? `<div class="en">${esc(m.en)}</div>` : "");
  $("#btnRecap").disabled = false;
}
function recap() {
  const real = rows.filter((r) => !r.example && !r.pending && r.translation);
  if (!real.length) { toast("История пуста · Nothing to recap"); return; }
  const qs = real.filter((r) => r.q).slice(-8);
  // Instant recap: the open questions, in Baty's language.
  const nat = (r) => (r.src === "en" ? r.translation : r.text);
  const quick = qs.length ? qs.map((r) => `${r.src === "en" ? "Команда" : "Я"}: ${nat(r)}`).join("\n") : "Вопросов не было.";
  $("#recap").hidden = false;
  $("#recap").innerHTML = `<h3>ВОПРОСЫ · QUESTIONS</h3><ul>${quick.split("\n").map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` +
    (device === "webgpu" ? `<div class="en">ИИ-итог загружается (≈ 480 MB один раз)… · AI recap loading…</div>` : `<div class="en">ИИ-итог нужен WebGPU (Chrome/Edge или Safari 26). · AI recap needs WebGPU.</div>`);
  if (device === "webgpu") {
    $("#btnRecap").disabled = true;
    worker.postMessage({ type: "recap", rows: real.map((r) => ({ who: r.src === "en" ? "Teammate" : "Me", en: r.src === "en" ? r.text : r.translation })) });
  }
}

// ---------- wiring ----------
function applyCfg() {
  document.documentElement.classList.toggle("big", cfg.big);
  document.querySelectorAll('input[name=lang]').forEach((i) => (i.checked = i.value === cfg.lang));
  document.querySelectorAll('input[name=size]').forEach((i) => (i.checked = i.value === cfg.size));
  $("#optSpeak").checked = cfg.speakOut; $("#optSpeakIn").checked = cfg.speakIn; $("#optBig").checked = cfg.big; $("#optWasm").checked = cfg.wasm;
  document.querySelectorAll('input[name=mt]').forEach((i) => (i.checked = i.value === cfg.mt));
  $("#optHints").checked = cfg.hints; $("#optNoise").checked = cfg.noise; $("#optLog").checked = cfg.log;
  $("#optVoiceOut").checked = cfg.voiceOut; $("#optVoiceMe").checked = cfg.voiceMe; $("#voiceName").value = cfg.voice;
  if (pip) pip.document.body.classList.toggle("big", cfg.big);
  $("#startSize").textContent = `Activate · первый запуск скачает ≈ ${cfg.size === "small" ? 470 : 300} MB, потом всё из кэша`;
  micModeUI();
}

$("#btnStart").addEventListener("click", () => {
  $("#btnStart").disabled = true;
  $("#bootLines").insertAdjacentHTML("beforeend", `<p class="live-line">&gt; Загрузка моделей… Hasta la vista, языковой барьер.</p>`);
  // iOS: the AudioContext and speechSynthesis must first be started inside a tap; this is the one we get.
  audioCtx().catch(() => {});
  unlockSpeech();
  pendingMic = !window.__t800?.noMic;
  bootT0 = performance.now();
  logEv("boot", { version: APP_VERSION, ua: navigator.userAgent, cfg: { lang: cfg.lang, size: cfg.size, mt: cfg.mt, voiceOut: cfg.voiceOut } });
  worker.postMessage({ type: "init", cfg: { lang: cfg.lang, size: cfg.size, mt: cfg.mt, hints: cfg.hints, channels: { mic: cfg.micMode, game: "en" } }, forceWasm: cfg.wasm });
  if (cfg.voiceOut) ttsWorker();
});
$("#btnMic").addEventListener("click", () => toggleMic());
$("#btnGame").addEventListener("click", toggleGame);
$("#btnGame").hidden = !hasDisplayMedia; // on Firefox it stays and explains why it can't
$("#modeNative").addEventListener("click", () => setMicMode("native"));
$("#modeEn").addEventListener("click", () => setMicMode("en"));

$("#feed").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-act]"); if (!b) return;
  const r = rows.find((x) => x.id === b.closest(".row").dataset.id); if (!r) return;
  if (b.dataset.act === "copy") copy(r.translation || r.text);
  else if (b.dataset.act === "bad") {
    r.bad = !r.bad; saveRows(); upsert({ id: r.id });
    logEv("bad", { on: r.bad, channel: r.channel, src: r.src, text: r.text, translation: r.translation });
    if (r.bad) toast("Отмечено в тест-логе · Marked in the test log");
  } else if (r.dst === "en" && cfg.voiceOut) sayOut(r.translation, "replay");
  else speak(r.translation, r.dst);
});
$("#typeOut").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-act]"); if (!b) return;
  const o = $("#typeOut");
  if (b.dataset.act === "copy") copy(o.dataset.text); else speak(o.dataset.text, o.dataset.lang);
});
$("#typeForm").addEventListener("submit", (e) => { e.preventDefault(); translateText($("#typeIn").value); });
$("#typeIn").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); translateText($("#typeIn").value); } });

document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
  $("#feed").classList.toggle("only-q", b.dataset.tab === "q");
}));
$("#btnRecap").addEventListener("click", recap);
$("#btnCopyAll").addEventListener("click", () => {
  const real = rows.filter((r) => !r.example && r.translation);
  copy(real.map((r) => `[${hhmm(r.t)}] ${r.src === "en" ? "Team" : "Baty"}: ${r.text}\n        → ${r.translation}`).join("\n"));
});
let clearArmed = false, clearT;
// only the leading text changes; the <small>Clear</small> stays
function clearLabel(text) {
  const b = $("#btnClear");
  let n = [...b.childNodes].find((x) => x.nodeType === Node.TEXT_NODE && x.textContent.trim());
  if (!n) { n = document.createTextNode(""); b.prepend(n); }
  n.textContent = text;
}
$("#btnClear").addEventListener("click", () => {
  clearTimeout(clearT);
  if (!clearArmed) { clearArmed = true; clearLabel("Точно? "); clearT = setTimeout(() => { clearArmed = false; clearLabel("Очистить "); }, 3000); return; }
  clearArmed = false; clearLabel("Очистить ");
  rows = []; saveRows(); render(); $("#recap").hidden = true;
  $("#typeOut").hidden = true; lastTypeId = null;
});

// callouts: instant, no model needed
const chips = $("#chips");
function renderChips() {
  chips.replaceChildren(...CALLOUTS.map((c) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "chip";
    b.innerHTML = `<b>${esc(c[cfg.lang])}</b><small>${esc(c.en)}</small>`;
    b.addEventListener("click", () => {
      copy(c.en);
      const r = { id: uid(), t: Date.now(), channel: "phrase", src: cfg.lang, dst: "en", text: c[cfg.lang], translation: c.en, q: c.en.endsWith("?") };
      upsert(r);
      logEv("phrase", { text: c.en });
      if (cfg.voiceOut) sayOut(c.en, "phrase"); else speak(c.en, "en");
      linkSendRow(r);
    });
    return b;
  }));
  $("#gloss").innerHTML = GLOSS.map(([en, t]) => `<dt>${esc(en)}</dt><dd>${esc(t[cfg.lang])}</dd>`).join("");
  renderMaps();
}
function renderMaps() {
  if (!MAPS[cfg.map]) cfg.map = "Mirage";
  $("#maps").replaceChildren(...Object.keys(MAPS).map((m) => {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = m; b.classList.toggle("on", m === cfg.map);
    b.addEventListener("click", () => { cfg.map = m; saveCfg(); renderMaps(); });
    return b;
  }));
  const i = cfg.lang === "uk" ? 2 : 1;
  $("#mapGloss").innerHTML = MAPS[cfg.map].map((t) => `<dt>${esc(t[0])}</dt><dd>${esc(t[i])}</dd>`).join("");
}

// settings
$("#btnSettings").addEventListener("click", () => {
  $("#diag").textContent = `v${APP_VERSION} · WebGPU: ${"gpu" in navigator ? "есть" : "нет"} · device: ${device} · ${isIOS ? "iOS" : navigator.platform || ""} · game audio: ${canGameAudio ? "да" : "нет"} · overlay: ${"documentPictureInPicture" in window ? "да" : "нет"}`;
  $("#logCount").textContent = tlog.length;
  fillDevices();
  const d = $("#settings");
  if (d.showModal) d.showModal(); else d.setAttribute("open", ""); // <dialog> needs iOS 15.4+
});
$("#settings").addEventListener("change", (e) => {
  const t = e.target;
  if (t.name === "lang") { cfg.lang = t.value; worker.postMessage({ type: "config", cfg: { lang: cfg.lang } }); renderChips(); }
  if (t.name === "size") { cfg.size = t.value; if (booted) { ready = false; setNow("ЗАГРУЗКА", "Меняю модель речи…", true); } worker.postMessage({ type: "config", cfg: { size: cfg.size } }); }
  if (t.id === "optSpeak") { cfg.speakOut = t.checked; if (t.checked) unlockSpeech(); }
  if (t.id === "optSpeakIn") { cfg.speakIn = t.checked; if (t.checked) unlockSpeech(); }
  if (t.id === "optBig") cfg.big = t.checked;
  if (t.id === "optWasm") { cfg.wasm = t.checked; toast("Перезагрузи страницу · Reload to apply"); }
  if (t.name === "mt") {
    cfg.mt = t.value;
    if (cfg.mt === "ai" && device !== "webgpu" && booted) toast("ИИ-переводчику нужна видеокарта (WebGPU) · AI translator needs WebGPU", true);
    else if (cfg.mt === "ai" && booted) toast("Загружаю ИИ-переводчик (≈ 760 MB)… · Loading AI translator");
    worker.postMessage({ type: "config", cfg: { mt: cfg.mt } });
  }
  if (t.id === "optHints") { cfg.hints = t.checked; worker.postMessage({ type: "config", cfg: { hints: cfg.hints } }); }
  if (t.id === "optNoise") { cfg.noise = t.checked; if (isOn("#btnGame")) toast("Перезапусти «Команду» · Restart Team audio to apply"); }
  if (t.id === "optLog") cfg.log = t.checked;
  if (t.id === "micDevice") { cfg.micId = t.value; if (isOn("#btnMic")) { saveCfg(); toggleMic(false).then(() => toggleMic(true)); } }
  if (t.id === "optVoiceOut") {
    cfg.voiceOut = t.checked;
    if (t.checked) { ttsWorker(); sinkCtx(cfg.sink).catch(() => {}); if (!cfg.sink) toast("Выбери «CABLE Input» в поле «Куда» · Pick CABLE Input as the output", true); }
  }
  if (t.id === "voiceSink") { cfg.sink = t.value; sinkCtx(cfg.sink).catch((e) => toast("Не удалось выбрать выход · " + e.name, true)); }
  if (t.id === "voiceName") cfg.voice = t.value;
  if (t.id === "optVoiceMe") cfg.voiceMe = t.checked;
  saveCfg(); applyCfg();
  $("#hudModel").textContent = ready ? `WHISPER ${cfg.size.toUpperCase()} · ${LANG_TAG[cfg.lang]}⇄EN` : $("#hudModel").textContent;
});

// ---------- overlay: an always-on-top window over CS2 (Chrome/Edge, Document Picture-in-Picture) ----------
// CS2 must run in "Fullscreen Windowed" (or windowed); exclusive fullscreen hides every other window.
let pip = null;
async function openOverlay() {
  if (pip) { pip.close(); return; }
  try {
    pip = await window.documentPictureInPicture.requestWindow({ width: 460, height: 300 });
  } catch (e) {
    toast("Оверлей не открылся · Overlay failed: " + (e?.name || e), true);
    return;
  }
  const d = pip.document;
  for (const l of document.querySelectorAll('link[rel="stylesheet"], link[rel="preconnect"]')) d.head.append(l.cloneNode());
  d.title = "T-800";
  d.body.className = "pip" + (cfg.big ? " big" : "");
  d.body.innerHTML = `<div class="pip-top"><button class="pip-mic" id="pMic"><i></i><span id="pMicT"></span></button><span class="pip-tag" id="pTag"></span></div>
    <div class="pip-now" id="pNow"></div><ol class="pip-feed" id="pFeed"></ol>`;
  d.getElementById("pMic").addEventListener("click", () => { if (booted) toggleMic(); else toast("Сначала нажми «Активировать» · Activate first", true); });
  d.getElementById("pFeed").addEventListener("click", async (e) => {
    const li = e.target.closest("li[data-id]"); if (!li) return;
    const r = rows.find((x) => x.id === li.dataset.id);
    if (!r?.translation) return;
    try { await pip.navigator.clipboard.writeText(r.translation); li.animate([{ opacity: .4 }, { opacity: 1 }], 300); } catch {}
  });
  pip.addEventListener("pagehide", () => { pip = null; $("#btnOverlay").classList.remove("on"); logEv("overlay", { on: false }); });
  $("#btnOverlay").classList.add("on");
  logEv("overlay", { on: true });
  renderOverlay();
}
function renderOverlay() {
  if (!pip) return;
  const d = pip.document;
  const mic = d.getElementById("pMic"); if (!mic) return;
  const on = isOn("#btnMic");
  mic.classList.toggle("on", on);
  mic.classList.toggle("talking", $("#btnMic").classList.contains("talking"));
  d.getElementById("pMicT").textContent = on ? (cfg.micMode === "en" ? "СЛУШАЮ" : "Я ГОВОРЮ") : "МИКРОФОН ВЫКЛ";
  d.getElementById("pTag").textContent = (isOn("#btnGame") ? "КОМАНДА ◉ " : "") + (link?.ok ? "🔗 " : "") + $("#nowTag").textContent;
  d.getElementById("pNow").textContent = $("#now").classList.contains("busy") ? $("#nowText").textContent : "";
  const last = rows.filter((r) => !r.example).slice(-4).reverse();
  d.getElementById("pFeed").innerHTML = last.map((r) => `<li data-id="${esc(r.id)}" class="${r.src === "en" ? "them" : ""}${r.q ? " q" : ""}">
    <div class="tr">${esc(r.translation || r.partial || "…")}</div><div class="orig"><span class="who">${esc(whoOf(r))}</span>${esc(r.text || "")}</div></li>`).join("");
}

// ---------- English voice into the game (Kokoro TTS → a chosen output, e.g. VB-Cable) ----------
const VIRTUAL = /CABLE|VB-Audio|Voicemeeter|Virtual/i;
let ttsW = null;
function ttsWorker() {
  if (ttsW) return ttsW;
  ttsW = new Worker(new URL("./tts-worker.js", import.meta.url), { type: "module" });
  ttsW.onmessage = async ({ data: m }) => {
    if (m.type === "progress") { $("#voiceInfo").textContent = `Голос загружается · ${(m.loaded / 1e6).toFixed(0)}/${(m.total / 1e6).toFixed(0)} MB`; }
    else if (m.type === "ready") { $("#voiceInfo").textContent = "Голос готов · Voice ready (" + m.device + ")"; logEv("tts-ready", { device: m.device }); }
    else if (m.type === "error") { logEv("tts-error", { message: m.message }); toast("Голос: ошибка · Voice error: " + m.message.slice(0, 100), true); }
    else if (m.type === "audio") {
      try {
        const dur = await playOn(cfg.sink, m.audio, m.rate);
        // the game-audio capture would hear our own voice if it comes out of the speakers
        if (cfg.voiceMe || !cfg.sink) { if (cfg.sink) await playOn("", m.audio, m.rate); speaking++; setTimeout(() => (speaking = Math.max(0, speaking - 1)), dur + 300); }
        logEv("tts", { text: m.text, gen_ms: m.ms, dur_ms: Math.round(dur), sink: cfg.sink ? "chosen" : "default" });
      } catch (e) { logEv("tts-error", { message: String(e?.message || e) }); toast("Не удалось воспроизвести голос · " + (e?.name || e), true); }
    }
  };
  ttsW.postMessage({ type: "load", forceWasm: cfg.wasm });
  return ttsW;
}
function sayOut(text, why) {
  if (!text) return;
  ttsWorker().postMessage({ type: "say", id: uid(), text, voice: cfg.voice, forceWasm: cfg.wasm });
  logEv("tts-req", { why });
}
const outCtx = new Map(); // sinkId -> AudioContext
const playEnd = new Map();
async function sinkCtx(sinkId = "") {
  let c = outCtx.get(sinkId);
  if (!c) {
    c = new AudioContext({ latencyHint: "interactive" });
    if (sinkId) {
      if (!c.setSinkId) { c.close(); throw Object.assign(new Error("setSinkId unsupported"), { name: "NotSupportedError" }); }
      await c.setSinkId(sinkId);
    }
    outCtx.set(sinkId, c);
  }
  if (c.state !== "running") c.resume().catch(() => {});
  return c;
}
// Queue on that output so lines never talk over each other. Returns ms until this clip ends.
async function playOn(sinkId, audio, rate) {
  const c = await sinkCtx(sinkId);
  const buf = c.createBuffer(1, audio.length, rate);
  buf.copyToChannel(audio, 0);
  const s = c.createBufferSource();
  s.buffer = buf; s.connect(c.destination);
  const at = Math.max(c.currentTime + 0.02, playEnd.get(sinkId) || 0);
  s.start(at);
  playEnd.set(sinkId, at + buf.duration);
  return (at - c.currentTime + buf.duration) * 1000;
}
async function fillDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  let list = [];
  try { list = await navigator.mediaDevices.enumerateDevices(); } catch { return; }
  const outs = list.filter((d) => d.kind === "audiooutput" && d.deviceId !== "default" && d.deviceId !== "communications");
  const ins = list.filter((d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications");
  const canSink = "setSinkId" in AudioContext.prototype;
  $("#voiceSet").hidden = isMobile;
  const sink = $("#voiceSink");
  if (!canSink) {
    sink.innerHTML = `<option value="">Этот браузер не умеет выбирать выход · needs Chrome/Edge 110+</option>`;
  } else if (!outs.some((d) => d.label)) {
    sink.innerHTML = `<option value="">Сначала включи микрофон · turn on the mic first to see devices</option>`;
  } else {
    // first time: pick the VB-Cable by itself
    if (!cfg.sink) { const cable = outs.find((d) => /CABLE Input/i.test(d.label)) || outs.find((d) => VIRTUAL.test(d.label)); if (cable) { cfg.sink = cable.deviceId; saveCfg(); } }
    sink.innerHTML = `<option value="">Колонки по умолчанию · Default speakers</option>` +
      outs.map((d) => `<option value="${esc(d.deviceId)}">${esc(d.label || "Output")}${VIRTUAL.test(d.label) ? " ★" : ""}</option>`).join("");
    sink.value = outs.some((d) => d.deviceId === cfg.sink) ? cfg.sink : "";
    $("#voiceInfo").textContent ||= outs.some((d) => VIRTUAL.test(d.label)) ? "" : "VB-Cable не найден · VB-Cable not installed";
  }
  const mic = $("#micDevice");
  mic.innerHTML = `<option value="">По умолчанию · Default</option>` + ins.map((d) => `<option value="${esc(d.deviceId)}">${esc(d.label || "Mic")}${VIRTUAL.test(d.label) ? " (virtual)" : ""}</option>`).join("");
  mic.value = ins.some((d) => d.deviceId === cfg.micId) ? cfg.micId : "";
}

// ---------- live link with a friend (text only, end-to-end encrypted, over the free ntfy.sh relay) ----------
// Both devices derive the same topic and AES key from the shared code; the relay only ever sees ciphertext.
const RELAY = "https://ntfy.sh";
const CODE_ABC = "abcdefghjkmnpqrstuvwxyz23456789";
let link = null; // { code, topic, key, ws, ok, peer, sid, retry }
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const normCode = (s) => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const fmtCode = (c) => c.match(/.{1,4}/g).join("-");
function newCode() {
  const r = crypto.getRandomValues(new Uint8Array(12));
  return [...r].map((x) => CODE_ABC[x % CODE_ABC.length]).join("");
}
async function linkKeys(code) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode("t800-topic:" + code)));
  const topic = "t800_" + [...h.slice(0, 16)].map((x) => x.toString(16).padStart(2, "0")).join("");
  const base = await crypto.subtle.importKey("raw", enc.encode(code), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: enc.encode("tornada-t800-link"), iterations: 150000, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  return { topic, key };
}
async function linkStart(code) {
  code = normCode(code);
  if (code.length < 10) { toast("Код слишком короткий · Code too short", true); return; }
  linkStop(true);
  if (!crypto.subtle) { toast("Нужен HTTPS · Needs HTTPS", true); return; }
  const { topic, key } = await linkKeys(code);
  link = { code, topic, key, ws: null, ok: false, peer: "", sid: uid(), retry: 0 };
  cfg.linkCode = code; saveCfg();
  linkConnect();
  linkUI();
}
function linkConnect() {
  const L = link; if (!L) return;
  // since=2m: pick up a "hello" sent just before we connected (only hellos are kept by the relay)
  const ws = new WebSocket(RELAY.replace(/^http/, "ws") + "/" + L.topic + "/ws?since=2m");
  L.ws = ws;
  ws.onopen = () => {
    L.ok = true; L.retry = 0; linkUI(); logEv("link", { state: "open" });
    // say hello until the friend answers (they may open the page a bit later)
    let n = 0;
    const hello = () => { if (link !== L || L.peerSeen || !L.ok || n++ > 12) return; linkSend({ kind: "hello" }); setTimeout(hello, 10000); };
    hello();
  };
  ws.onmessage = async (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.event !== "message" || !m.message) return;
    try {
      const raw = unb64(m.message);
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12) }, L.key, raw.slice(12));
      linkReceive(JSON.parse(dec.decode(plain)));
    } catch { /* not ours, or a wrong code */ }
  };
  ws.onclose = () => {
    if (link !== L) return;
    L.ok = false; linkUI();
    const wait = Math.min(30000, 1000 * 2 ** L.retry++);
    setTimeout(() => { if (link === L) linkConnect(); }, wait);
  };
}
function linkStop(silent) {
  if (!link) return;
  const L = link; link = null;
  try { L.ws?.close(); } catch {}
  if (!silent) { cfg.linkCode = ""; saveCfg(); logEv("link", { state: "off" }); }
  linkUI();
}
async function linkSend(obj) {
  const L = link; if (!L?.ok) return;
  const body = JSON.stringify({ ...obj, sid: L.sid, name: cfg.name || "", t: Date.now() }).slice(0, 2500);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, L.key, enc.encode(body)));
  const all = new Uint8Array(12 + ct.length); all.set(iv); all.set(ct, 12);
  try {
    const r = await fetch(`${RELAY}/${L.topic}`, { method: "POST", body: b64(all), headers: obj.kind === "hello" ? { Firebase: "no" } : { Cache: "no", Firebase: "no" } });
    if (!r.ok) logEv("link-error", { status: r.status });
  } catch (e) { logEv("link-error", { message: String(e?.message || e) }); }
}
function linkSendRow(r) {
  if (!link?.ok || !r || !r.translation || r.channel === "link") return;
  linkSend({ kind: "row", id: r.id, text: r.text, translation: r.translation, src: r.src, dst: r.dst, q: !!r.q });
}
function linkReceive(m) {
  if (!link || m.sid === link.sid) return;
  if (m.kind === "hello" && Date.now() - (m.t || 0) > 150000) return;
  const name = (m.name || "").slice(0, 20);
  if (name && name !== link.peer) { link.peer = name; linkUI(); }
  if (m.kind === "hello") { if (!link.peerSeen) toast(`🔗 ${name || "Друг"} на связи · connected`); link.peerSeen = true; linkSend({ kind: "hi" }); linkUI(); return; }
  if (m.kind === "hi") { if (!link.peerSeen) toast(`🔗 ${name || "Друг"} на связи · connected`); link.peerSeen = true; linkUI(); return; }
  if (m.kind === "row") {
    upsert({ id: "L" + String(m.id).slice(0, 40), t: Date.now(), channel: "link", from: name, src: m.src, dst: m.dst, text: String(m.text || "").slice(0, 1000), translation: String(m.translation || "").slice(0, 1000), q: !!m.q });
    setNow(name || "ДРУГ", m.src === "en" ? m.translation : m.text);
    logEv("link-in", { what: "row" });
    if (cfg.speakIn && m.src === "en") speak(m.translation, cfg.lang);
  } else if (m.kind === "say") {
    // a friend without models typed something: translate it here and show it as theirs
    const text = String(m.text || "").slice(0, 1000);
    logEv("link-in", { what: "say" });
    if (!booted) { upsert({ id: uid(), t: Date.now(), channel: "link", from: name, src: m.src, dst: m.src, text, translation: text }); return; }
    const src = detectSrc(text), dst = src === "en" ? cfg.lang : "en";
    const id = uid();
    upsert({ id, t: Date.now(), channel: "link", from: name, src, dst, text, pending: true, q: isQuestion(text) });
    worker.postMessage({ type: "text", id, text, src, dst, channel: "link", from: name });
  }
}
function linkUI() {
  const on = !!link;
  $("#linkOff").hidden = on; $("#linkOn").hidden = !on;
  $("#btnLink").classList.toggle("on", !!link?.ok);
  if (on) {
    $("#linkCode").textContent = fmtCode(link.code);
    $("#linkStatus").textContent = link.ok
      ? (link.peerSeen ? `На связи с ${link.peer || "другом"} · connected` : "Жду друга… Отправь ему ссылку или код · waiting for your friend")
      : "Подключаюсь… · connecting";
  }
  renderOverlay();
}
const linkUrl = () => `${location.origin}${location.pathname}#link=${fmtCode(link.code)}`;

$("#btnLink").addEventListener("click", () => {
  $("#linkName").value = cfg.name || "";
  linkUI();
  const d = $("#linkDlg");
  if (d.showModal) d.showModal(); else d.setAttribute("open", "");
});
$("#linkName").addEventListener("change", () => { cfg.name = $("#linkName").value.trim().slice(0, 20); saveCfg(); if (link?.ok) linkSend({ kind: "hi" }); });
$("#btnLinkNew").addEventListener("click", async () => { await linkStart(newCode()); copy(linkUrl()); });
$("#btnLinkJoin").addEventListener("click", () => linkStart($("#linkJoin").value));
$("#linkJoin").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); linkStart($("#linkJoin").value); } });
$("#btnLinkCopy").addEventListener("click", () => link && copy(linkUrl()));
$("#btnLinkOff").addEventListener("click", () => linkStop(false));

$("#btnOverlay").hidden = !("documentPictureInPicture" in window);
$("#btnOverlay").addEventListener("click", openOverlay);
$("#btnLogSave").addEventListener("click", saveLog);
$("#btnLogClear").addEventListener("click", () => { tlog = []; store.set("log", tlog); $("#logCount").textContent = "0"; toast("Лог очищен · Log cleared"); });
$("#btnVoiceTest").addEventListener("click", () => {
  sinkCtx(cfg.sink).catch(() => {}); // inside the tap, so the output may start
  sayOut("Rush B, no stop. I'll be back.", "test");
});

// first visit: show what the feed looks like, clearly marked as examples
if (!rows.length) {
  const now = Date.now();
  rows = [
    { id: "ex1", t: now - 60000, channel: "mic", src: "ru", dst: "en", text: "Где бомба?", translation: "Where is the bomb?", q: true, example: true },
    { id: "ex2", t: now - 40000, channel: "game", src: "en", dst: "ru", text: "It's on B, rotate now.", translation: "Она на Б, переходи сейчас.", q: false, example: true },
  ];
}
if ("speechSynthesis" in window) speechSynthesis.getVoices();
applyCfg(); renderChips(); render();


// a shared link (#link=xxxx-xxxx-xxxx) or the saved code reconnects by itself
function linkFromHash() {
  const m = location.hash.match(/link=([a-z0-9-]+)/i);
  if (!m) return false;
  history.replaceState(null, "", location.pathname + location.search);
  linkStart(m[1]);
  return true;
}
window.addEventListener("hashchange", linkFromHash);
if (!linkFromHash() && cfg.linkCode) linkStart(cfg.linkCode);

// test hook (used by the headless check; harmless otherwise)
window.__t800 = window.__t800 || {};
window.__t800.results = [];
window.__t800.feedClip = (samples, channel = "mic") => worker.postMessage({ type: "wav", channel, samples });
Object.defineProperty(window.__t800, "ready", { get: () => ready, configurable: true });
Object.assign(window.__t800, { cfgWorker: (c) => worker.postMessage({ type: "config", cfg: c }), loadNoise: (c) => loadNoise(c), sayOut, logReport, linkStart, link: () => link, renderOverlay, tts: () => ttsW });
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
