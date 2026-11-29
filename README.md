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

## Models

| Job | Model | Download |
|---|---|---|
| Voice detection | `onnx-community/silero-vad` | 2 MB |
| Speech, fast (default) | `onnx-community/whisper-base` | ≈ 77 MB (q8) |
| Speech, accurate (PC) | `onnx-community/whisper-small` | ≈ 250 MB (q8) |
| RU → EN, EN → RU | `Xenova/opus-mt-ru-en`, `Xenova/opus-mt-en-ru` | ≈ 110 MB each |
| UK → EN, EN → UK | `Xenova/opus-mt-uk-en`, `Xenova/opus-mt-en-uk` | ≈ 110 MB each |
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
