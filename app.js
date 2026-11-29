// TORNADA T-800 — UI, audio capture and history.
const $ = (s) => document.querySelector(s);

// ---------- settings + history (per device) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem("t800:" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("t800:" + k, JSON.stringify(v)); } catch {} },
};
const cfg = Object.assign(
  { lang: "ru", size: "base", speakOut: false, speakIn: false, big: false, wasm: false, micMode: "native" },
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

function rowEl(r) {
  const li = document.createElement("li");
  const them = r.src === "en";
  li.className = "row" + (them ? " them" : "") + (r.q ? " q" : "") + (r.pending ? " pending" : "") + (r.example ? " example" : "");
  li.dataset.id = r.id;
  const who = them ? (r.channel === "type" ? "ТЕКСТ" : "КОМАНДА") : (r.channel === "type" ? "Я · ТЕКСТ" : r.channel === "phrase" ? "Я · ФРАЗА" : "Я");
  li.innerHTML = `
    <div class="row-meta"><span class="who">${who}</span><span>${LANG_TAG[r.src]}→${LANG_TAG[r.dst] || "…"}</span><span>${hhmm(r.t)}</span>
      ${r.q ? '<span class="qtag">? ВОПРОС</span>' : ""}${r.example ? '<span class="ex">пример · example</span>' : ""}</div>
    <div class="tr">${esc(r.translation || r.partial || "переводится…")}</div>
    <div class="orig">${esc(r.text || "…")}</div>
    <div class="row-btns">
      <button data-act="copy" title="Копировать перевод · Copy" aria-label="Копировать">⧉</button>
      <button data-act="speak" title="Прочитать вслух · Speak" aria-label="Прочитать вслух">🔊</button>
    </div>`;
  return li;
}
function render() {
  const feed = $("#feed");
  feed.replaceChildren(...[...rows].reverse().map(rowEl));
  $("#qCount").textContent = rows.filter((r) => r.q && !r.example).length;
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
}
function dropRow(id) {
  rows = rows.filter((r) => r.id !== id);
  document.querySelector(`.row[data-id="${id}"]`)?.remove();
}

function setNow(tag, text, busy = false) {
  $("#nowTag").textContent = tag; $("#nowText").textContent = text; $("#now").classList.toggle("busy", busy);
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
      $("#hudDevice").textContent = m.device === "webgpu" ? "WEBGPU" : "WASM";
      $("#hudDevice").classList.add("ok");
      break;
    case "progress": bar(m.label, m.loaded, m.total); break;
    case "status": setNow("ЗАГРУЗКА", { VAD: "Детектор голоса…", ASR: "Распознавание речи…", MT: "Переводчик…" }[m.text] || m.text, true); break;
    case "ready":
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
      if (m.src !== "en" && cfg.speakOut) speak(m.translation, "en");
      if (m.src === "en" && cfg.speakIn) speak(m.translation, cfg.lang);
      break;
    }
    case "drop": dropRow(m.id); break;
    case "textresult": {
      const q = isQuestion(m.text);
      upsert({ id: m.id, channel: m.channel || "type", src: m.src, dst: m.dst, text: m.text, translation: m.translation, pending: false, q, t: Date.now() });
      if (m.id === lastTypeId) showTypeOut(m.translation, m.dst);
      window.__t800?.results.push(m);
      break;
    }
    case "recap": showRecap(m); break;
    case "mtready": break;
    case "error":
      console.error("[t800]", m.message);
      toast("Ошибка: " + m.message.slice(0, 140), true);
      if (!booted) { $("#btnStart").disabled = false; pendingMic = false; setNow("ОШИБКА", m.message); }
      break;
  }
};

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
    const c = AC && new AC({ latencyHint: "interactive" });
    if (!c?.audioWorklet) {
      c?.close?.().catch(() => {});
      return Promise.reject(Object.assign(new Error("AudioWorklet unavailable"), { name: window.isSecureContext ? "NotSupportedError" : "SecureContextRequired" }));
    }
    ctx = c;
    // iOS: "interrupted" after a call, Siri or backgrounding; any later tap resumes it.
    c.addEventListener("statechange", () => {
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
function tap(c, stream, channel) {
  const src = c.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(c, "capture-16k");
  node.port.onmessage = ({ data }) => {
    // don't translate our own TTS coming back through system audio / the phone speaker
    if (speaking && (channel === "game" || MUTE_MIC_ON_TTS)) return;
    worker.postMessage({ type: "audio", channel, samples: data }, [data.buffer]);
  };
  // Keep the graph pulling on Safari without making any sound.
  const mute = c.createGain(); mute.gain.value = 0;
  src.connect(node); node.connect(mute); mute.connect(c.destination);
  return { src, node, mute };
}
function untap(n) { try { n?.src.disconnect(); n?.node.disconnect(); n?.mute.disconnect(); if (n) n.node.port.onmessage = null; } catch {} }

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
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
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
      gameNode = tap(await ctxP, stream, "game");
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
  if (!booted) { toast("Сначала нажми «Активировать» · Activate first", true); return; }
  const src = detectSrc(text);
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
  worker.postMessage({ type: "init", cfg: { lang: cfg.lang, size: cfg.size, channels: { mic: cfg.micMode, game: "en" } }, forceWasm: cfg.wasm });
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
      copy(c.en); speak(c.en, "en");
      upsert({ id: uid(), t: Date.now(), channel: "phrase", src: cfg.lang, dst: "en", text: c[cfg.lang], translation: c.en, q: c.en.endsWith("?") });
    });
    return b;
  }));
  $("#gloss").innerHTML = GLOSS.map(([en, t]) => `<dt>${esc(en)}</dt><dd>${esc(t[cfg.lang])}</dd>`).join("");
}

// settings
$("#btnSettings").addEventListener("click", () => {
  $("#diag").textContent = `WebGPU: ${"gpu" in navigator ? "есть" : "нет"} · device: ${device} · ${isIOS ? "iOS" : navigator.platform || ""} · game audio: ${canGameAudio ? "да" : "нет"}`;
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
  saveCfg(); applyCfg();
  $("#hudModel").textContent = ready ? `WHISPER ${cfg.size.toUpperCase()} · ${LANG_TAG[cfg.lang]}⇄EN` : $("#hudModel").textContent;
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


// test hook (used by the headless check; harmless otherwise)
window.__t800 = window.__t800 || {};
window.__t800.results = [];
window.__t800.feedClip = (samples, channel = "mic") => worker.postMessage({ type: "wav", channel, samples });
Object.defineProperty(window.__t800, "ready", { get: () => ready, configurable: true });
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
