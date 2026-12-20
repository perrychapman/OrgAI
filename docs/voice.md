# Offline voice

OrgAI runs English dictation with Whisper Tiny.en INT8 and generates speech with Kokoro English v0.19, which has eleven voices. The desktop application owns the models and the renderer owns capture and playback. Voice inference works on CPU and does not send audio, text or transcripts over the network.

Choose the microphone in a Chat or run composer and select **Install voice models**. The one-time download is about 444 MB. With **Live dictation** enabled, click the microphone to start. The draft shows an interim preview while you speak. Pause briefly to add a phrase. The microphone stays on through pauses and sends in the same composer. Stop finishes the current phrase. Cancel discards pending speech and keeps words already added. Leaving the composer stops capture. Nothing sends automatically. Turn off Live dictation in Voice setup to record one clip of up to 30 seconds and add it on Stop. Sending a message shares the text with your configured provider as usual.

Use **Voice setup** beside the microphone to choose a speaker, change speed and volume, preview the result or remove the models. **British assistant** selects George at 0.9× and keeps your volume. Choose **Read aloud** beside a completed assistant reply to hear it. The same button stops playback.

## Hands-free conversation

With a Chat or run open and idle, clear the draft and choose the headphones, then **Start conversation**. Speech is recognized locally. After 1.2 seconds of silence by default, OrgAI sends your words to the current provider as a normal message. This can spend tokens and trigger work with the current run permissions. Nearby voices or recognition errors can also send messages. Use ordinary dictation when you need to review text first.

The microphone is muted while waiting and speaking. Skip reply to resume listening or use Stop voice or Escape to end the session. Switching windows or receiving a decision also stops voice. Stopping voice does not retract an accepted message or stop the run.

Voice setup lets you set the pause, delivery, speaker, speed and volume. Conversational playback starts with shorter sentences. Pocket TTS speed changes playback pitch too. Prefer 1× for a natural pitch.

**Add Pocket TTS** downloads an optional 98 MB CPU model, verified separately. Select a Pocket speaker and preview it. Try Pocket · Lewis for a British male voice. The worker synthesizes a fixed example with Kokoro for each voice. No recordings from your microphone are used as references. Removing voice models removes both packs.

Pocket TTS by [Kyutai](https://huggingface.co/kyutai/pocket-tts), [ONNX export by KevinAHM](https://github.com/KevinAHM/pocket-tts-onnx-export), [quantized distribution by sherpa-onnx](https://k2-fsa.github.io/sherpa/onnx/tts/pocket.html). Weights under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), installed unchanged with the license and attribution.

## Installation and use

The installer uses fixed HTTPS releases from sherpa-onnx. It checks each download against its pinned SHA-256 and size, then verifies individual model files before publishing the set under the agent-protected `data/voice` directory. It verifies files again on first use and after file identity or metadata changes.

Only one install or inference job runs at a time. Cancel stops the download or terminates the active inference process. Remove waits for cleanup and deletes the model set and any staging remnants. Configure the service with a directory under the desktop app's user data path. The install uses the OS tar executable and fails if it is unavailable. GitHub's public release assets are required during install. The installed files are sufficient for inference to run offline.

Dictation accepts 16 kHz mono floating-point samples for up to 30 seconds per request. Live mode uses 12-second windows at most, checks for pauses after 550 ms of quiet and requests partial text about every 850 ms when the local worker is available. Recognition time varies with CPU speed. Speech accepts up to 400 UTF-16 code units per request at 0.7–1.4× speed and returns 24 kHz mono audio. The English pronunciation lexicon can omit unfamiliar words. The normalization model handles common forms such as dates, times and numbers.

## Dependencies and notices

| Component | Upstream notice |
| --- | --- |
| sherpa-onnx Node native runtime | [Apache 2.0](https://github.com/k2-fsa/sherpa-onnx/blob/master/LICENSE) |
| ONNX Runtime | [MIT](https://github.com/microsoft/onnxruntime/blob/main/LICENSE) |
| Whisper Tiny.en | [MIT](https://github.com/openai/whisper/blob/main/LICENSE) |
| Kokoro English v0.19 | [Apache 2.0 model](https://huggingface.co/hexgrad/kLegacy) |
| Misaki English pronunciations | [Apache 2.0](https://github.com/hexgrad/misaki/blob/main/LICENSE) |

sherpa-onnx 2.x uses its lexicon frontend for this model. The install selects the model, voice weights and tokens from the Kokoro archive and does not unpack the archived eSpeak data. The English text normalization FST comes from the upstream [Kokoro lexicon example](https://github.com/k2-fsa/sherpa-onnx/blob/master/python-api-examples/test-offline-tts-kokoro-en-lexicon.py).

The Electron build emits `out/main/voice-worker.js`. Keep the addon loader, platform addon and its shared libraries in `app.asar.unpacked` so the native loader can resolve the siblings from a real filesystem path. The macOS packaging config sets the microphone usage description and the hardened-runtime audio-input entitlement.

## Verification

Voice unit tests use fake model files and simulated download responses to check progress, integrity rejection, redirect restrictions, removal and cancellation. A subprocess fixture checks cancellation while the child is blocked and verifies typed-array IPC after a restart.

To test a fresh installation, set `ORGAI_VOICE_INSTALL_FIXTURE=1` for that test file. This downloads the public models into a new temporary directory and prints the path for the offline fixture. Unset the install flag before the offline test.

Build the app, set `ORGAI_VOICE_MODEL_FIXTURE` to an absolute path to an installed `voice-models-v1` directory, and run `npx vitest run src/main/voice/workerClient.test.ts` for the CPU-only fixture. It generates a sentence with two Kokoro voices and feeds the first result back into Whisper. The native fixture is skipped by default.
