# TORNADA T-800

Voice translator for CS2 voice chat: **Русский / Українська ⇄ English**, running entirely in the browser. Built for Baty and Team Tornadas.

Nothing is sent to a server. Speech recognition, voice detection and translation run on the device with [transformers.js](https://github.com/huggingface/transformers.js) (WebGPU when available, WebAssembly otherwise). The internet is only needed the first time, to download the models; after that they come from the browser cache.

## What it does

- **Я ГОВОРЮ / I speak**: listens to the microphone, detects when you talk (Silero VAD), transcribes Russian or Ukrainian (Whisper) and translates it to English (Opus-MT). One tap copies the English for the CS2 chat, or it can be read aloud.
- **КОМАНДА / Team** (Chrome or Edge on Windows): captures the game's sound and translates teammates' English into Russian or Ukrainian. Pick "Entire screen" and tick "Share system audio".
- **Слушаю / Listening** (iPhone): the phone's microphone hears the team from the PC speakers and translates English into Russian or Ukrainian.
- **Type**: write in either language. The direction is detected from the alphabet.
- **Quick callouts**: common CS2 phrases, translated instantly with no model needed, plus a glossary of team slang.
- **History**: every line is kept on the device. Questions get a tag and their own tab. **Recap** lists the open questions, and on WebGPU devices a small AI model (Qwen2.5 0.5B) writes a short summary.

### New in 2.0

- **Overlay** (Chrome/Edge on PC): a small always-on-top window with the mic button and the last lines, over CS2. Run CS2 in *Fullscreen Windowed*; exclusive fullscreen hides every other window. Click a line to copy it.
- **English voice into the game**: Baty's translation is spoken by Kokoro (a small TTS model) into a chosen output. Install the free [VB-Cable](https://vb-audio.com/Cable/), pick **CABLE Input** under Settings → English voice, and set **CABLE Output** as the microphone in Windows/CS2/Discord with open mic. If Windows' default mic is the cable, the app picks the real mic by itself (or choose it under Settings → Mic).
- **Link** (🔗): pair two devices with a code. Each side's lines show up on the other, and a device without models (Albs's phone) can type English that the other device translates. Only text goes out, AES-GCM encrypted with a key from the code, through the free [ntfy.sh](https://ntfy.sh) relay; audio never leaves the device.
- **AI translator** (PC with WebGPU): Gemma 3 1B, told about CS2 slang and callouts. Falls back to Opus-MT on any error or if a line takes over 8 s.
- **Cleaner team audio**: a voice band filter on game audio, RNNoise noise suppression (desktop), a stricter voice detector on that channel, and more junk lines filtered.
- **CS2 callouts**: Whisper gets a short hint of callouts and slang; slang is turned into plain words before the fast translator and its literal guesses are swapped back to team words afterwards; map callouts per map in the side panel.
- **Test log**: Settings → Test log keeps load times, every line with timings, drops, errors and 👎 marks on this device. *Save log* downloads it (PC) or opens the share sheet (iPhone).

## Models

| Job | Model | Download |
|---|---|---|
| Voice detection | `onnx-community/silero-vad` | 2 MB |
| Speech, fast (default) | `onnx-community/whisper-base` | ≈ 77 MB (q8) |
| Speech, accurate (PC) | `onnx-community/whisper-small` | ≈ 250 MB (q8) |
| RU → EN, EN → RU | `Xenova/opus-mt-ru-en`, `Xenova/opus-mt-en-ru` | ≈ 110 MB each |
| UK → EN, EN → UK | `Xenova/opus-mt-uk-en`, `Xenova/opus-mt-en-uk` | ≈ 110 MB each |
| AI translator (optional, WebGPU) | `onnx-community/gemma-3-1b-it-ONNX-GQA` | ≈ 760 MB (q4f16) |
| English voice (optional) | `onnx-community/Kokoro-82M-v1.0-ONNX` | ≈ 90 MB (q8) / 330 MB (WebGPU fp32) |
| Noise filter (PC) | RNNoise via `@sapphi-red/web-noise-suppressor` | < 1 MB |
| Recap (optional, WebGPU) | `onnx-community/Qwen2.5-0.5B-Instruct` | ≈ 480 MB (q4f16) |

## Install on iPhone

Open the site in Safari, tap **Share → Add to Home Screen**. Open it from the home screen and tap **АКТИВИРОВАТЬ** once while on Wi-Fi.

## Run locally

It is a static site with no build step:

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

The microphone needs `https://` or `localhost`.

## Deploy

GitHub Pages: Settings → Pages → Deploy from a branch → `main` / root.
