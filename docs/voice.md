# Offline voice

OrgAI automatically requests microphone noise suppression and echo cancellation. Live capture filters low rumble and ignores isolated digital impulses surrounded by silence when detecting pauses. Dictation removes common sound captions. Results vary by device. Physical clicks can still be picked up, and music can delay pause detection. Nearby voices and lyrics can be transcribed and sent. Use draft dictation in noisy rooms.

OrgAI runs English dictation with Whisper Tiny.en INT8 and generates speech with Pocket TTS using four synthetic voices. The desktop application owns the models and the renderer owns capture and playback. Voice inference works on CPU and does not send audio, text or transcripts over the network.

Choose the microphone in Chat or a run to dictate. Voice is built into packaged OrgAI. Live dictation previews words and adds phrases to the draft on a pause. Send manually. Stop finishes the phrase. Cancel discards pending speech and keeps committed phrases. Turn off Live dictation in Voice preferences to record one clip of up to 30 seconds.

Choose **Read aloud** beside a completed assistant reply. The same button stops playback. Packaged builds start with Arthur at 1× and Expressive delivery. Saved choices take precedence.

## Hands-free conversation

In an existing Chat or an open run, go to the lead’s conversation and clear the draft. Choose **Voice** beside the microphone, or open **View → Jarvis voice canvas** in a run. Opening the canvas leaves the microphone off. Choose the settings icon to preview a voice.

Select **Start conversation** to turn on hands-free sending. After 1.2 seconds of silence by default, OrgAI sends your transcribed words to the run’s current provider. This can spend tokens and trigger work with the current permissions. Recognition mistakes or nearby voices can send unintended messages. Use the ordinary dictation microphone to review words before sending.

The canvas follows the mic as you speak, marks the pause before sending and shows the phrase being played. Its motion control and the app’s Reduce motion setting keep the drawing still. Minimize the canvas to see the chart or chat while you talk. Expand the compact controls to return.

| What you want | What to do |
| --- | --- |
| Hear local progress | Say “Run status” or “Jarvis, status”. The answer uses agent counts and plan steps. |
| Hear the latest reply | Say “Repeat reply” or “Jarvis, repeat that”. |
| Cut in | Start speaking, say “Skip reply” or press **Skip reply**. The written response stays in the run. |
| Control spoken replies | Say “Mute replies” or “Unmute replies”, or use the speaker button. |
| Pause | Say “Pause microphone” or use the mic-off button. Resume explicitly. Unsent words return to your draft for review. |
| Leave voice mode | Say “Stop listening”, press **Stop voice** or press Esc. The run can keep working. |

Recognized shortcuts stay local. Other speech becomes a message. Short commands work best without a name. For immediate control, use the buttons. The microphone stays on while the team works or speaks. Follow-ups can combine and wait for the current turn to finish. Switching windows, opening a decision or typing ends hands-free capture. After three minutes waiting for a reply, voice stops. Leaving voice cannot retract an accepted message.

Headphones help reduce feedback. When you speak over a reply, OrgAI pauses output and waits for continued speech. It can check the opening against up to 384 ms of overlapping sound held temporarily in memory. A conflicting instruction, possible echo or uncertain start goes to the editable draft. A short interjection can still be missed. Check the draft and the run transcript before relying on a correction.

Voice preferences control the pause length, delivery, speaker, speed and volume. **Expressive** varies pace and spacing around questions, emphasis and numbers. **Conversational** groups short sentences. **Steady** uses longer passages. Pocket playback speed changes preserve pitch.

The packaged app uses fixed Arthur, Ivy, Nora and Miles references generated with [Qwen3 VoiceDesign](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign). It ships no Qwen or Kokoro weights. Pocket generates each reply locally without Qwen emotion instructions. Only development builds use Kokoro for reference audio. Microphone input is never a voice reference.

The small mic beside an AI request, schedule, question or decision adds words to the draft. Review the text and submit explicitly. Hands-free sending works in an existing open conversation. Playback pauses briefly to distinguish speaker sound from continued speech. If an interruption closely repeats playback, voice stops with the uncertain words in a draft.

Pocket TTS by [Kyutai](https://huggingface.co/kyutai/pocket-tts), [ONNX export by KevinAHM](https://github.com/KevinAHM/pocket-tts-onnx-export), [quantized distribution by sherpa-onnx](https://k2-fsa.github.io/sherpa/onnx/tts/pocket.html). Weights under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), installed unchanged with the license and attribution.

## Installation and use

Electron Builder runs scripts/bundle-voice.cjs before signing. The hook uses the existing verified stores to cache pinned releases under node_modules/.cache/orgai-models, copies only listed members and markers to resources/voice and checks the copies again. A fresh packaging machine needs network access and OS tar. The app verifies bundled files on first use and after metadata changes. No extra download or copy is needed on the user’s machine.

Unpackaged development builds retain installation and removal for testing under data/voice. Packaged builds refuse both operations and leave previous downloads untouched. Updates ship models with the application.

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

Build the app, set `ORGAI_VOICE_MODEL_FIXTURE` to an absolute path to a local development `voice-models-v1` directory that includes Kokoro and Whisper, and run `npm test -- src/main/voice/workerClient.test.ts` for the CPU-only fixture. It generates a sentence with two Kokoro voices and feeds the first result back into Whisper. The native fixture is skipped by default.

Run `node e2e/voice-canvas.mjs` for a mock work run with synthetic input and output. Set `ORGAI_VOICE_LAYOUT=1` for both themes, narrow views and longer interruption checks. With the existing development fixture above, `node e2e/voice-loopback.mjs` sends synthesized speech through the AudioWorklet, Whisper, a mock chat and local speech playback. It uses a sibling `voice-pocket-v1` when present. It never fetches models or uses a physical microphone.
