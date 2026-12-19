# Offline voice

OrgAI runs English dictation with Whisper Tiny.en INT8 and generates speech with Kokoro English v0.19, which has eleven voices. The desktop application owns the models and the renderer owns capture and playback. Voice inference works on CPU and does not send audio, text or transcripts over the network.

Choose the microphone in a Chat or run composer and select **Install voice models**. The one-time download is about 444 MB. After setup, use the microphone to dictate and Stop recording to append words to your draft. Review the text before sending. Cancel discards the recording. Sending a message shares the text with your configured provider as usual.

Use **Voice setup** beside the microphone to choose a speaker, change speed and volume, preview the result or remove the models. Choose **Read aloud** beside a completed assistant reply to hear it. The same button stops playback.

## Installation and use

The voice installer uses only fixed HTTPS release assets from the upstream sherpa-onnx project. Each download must match its pinned SHA-256 and byte count before extraction. The service reports the total download size through `downloadBytes` and reports fractional progress through `progress`. The final portion of progress covers verification and publication. An incomplete or failed install leaves no usable model set. The installer stages files in the configured user data directory and publishes the full set by renaming a directory. The installed model directory is treated as trusted app data.

Only one install or inference job runs at a time. Cancel stops the download or terminates the active inference process. Remove waits for cleanup and deletes the model set and any staging remnants. Configure the service with a directory under the desktop app's user data path. The install uses the OS tar executable and fails if it is unavailable. GitHub's public release assets are required during install. The installed files are sufficient for inference to run offline.

Dictation accepts 16 kHz mono floating-point samples for up to 30 seconds. Speech accepts up to 400 UTF-16 code units per request at 0.7–1.4× speed and returns 24 kHz mono audio. The English pronunciation lexicon can omit unfamiliar words. The normalization model handles common forms such as dates, times and numbers.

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
