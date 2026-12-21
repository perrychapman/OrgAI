# Offline voice

OrgAI automatically requests microphone noise suppression and echo cancellation. Live capture filters low rumble and ignores isolated digital impulses surrounded by silence when detecting pauses. Dictation removes common sound captions. Results vary by device. Physical clicks can still be picked up, and music can delay pause detection. Nearby voices and lyrics can be transcribed and sent. Use draft dictation in noisy rooms.

OrgAI recognizes English with Whisper Tiny.en INT8. The local Windows voice build includes seven full-precision Kokoro v1 neural voices and four classic Pocket TTS voices. Recognition and synthesis run on the CPU. Audio stays on this device. Requests you send as text, including transcribed speech, use the run’s configured provider.

Choose the microphone in Chat or a run to dictate. Voice is built into packaged OrgAI. Live dictation previews words and adds phrases to the draft on a pause. Send manually. Stop finishes the phrase. Cancel discards pending speech and keeps committed phrases. Turn off Live dictation in Voice preferences to record one clip of up to 30 seconds.

Choose **Read aloud** beside a completed assistant reply. The same button stops playback. With the neural pack available, the default is Daniel at 1× with Expressive delivery. An earlier Arthur, Ivy, Nora or Miles selection maps to Daniel, Emma, Heart or Michael respectively. Choosing a voice in the new preferences saves that choice, including a classic voice. Volume, speed and delivery are retained.

## Start in Jarvis

1. In a configured project, select **Open Jarvis** from **Home** or **Live → New run**. Opening the canvas leaves the microphone off and starts no work.
2. Choose **Test speaker**. No sound? Open **Voice preferences**, check the application volume and **Audio output**, then preview again. OrgAI lists the devices available to it. Select **System default** if you disconnected a headset. Check the Windows volume mixer if the app is silent. OrgAI does not change system audio settings.
3. In **Voice preferences**, edit **Try a line**, then choose **Preview voice** or try the next named voice. The neural voices are Daniel, Heart, Emma, Michael, George, Isabella and Puck. Voice generation can take a few seconds on first use.
4. Choose **Team** to see delegation, or **Ask one assistant** for a single recipient. Check the run settings before speaking. With an empty draft, **Talk to start** activates the mic and normally plays a greeting. Your first request starts the run after the selected pause. The same provider, planning, permission, spending and approval checks apply to spoken and typed tasks.
5. To keep the mic off, type a task and choose **Start in Jarvis** or **Ask in Jarvis**. Switch **Read replies aloud** off before starting if you prefer silence. **Hear last reply** works without opening the mic.

The center is the orchestrator. Subagents appear only when the run delegates work. Each line connects a report to its actual manager, including nested teams. Select a node for its activity or result. The subagent count opens the complete roster when space is tight. Inspecting a report leaves the conversation addressed to the lead.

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

Recognized shortcuts stay local. Other speech becomes a message. Short commands work best without a name. For immediate control, use the buttons. The microphone stays on while the team works or speaks. Follow-ups can combine and wait for the current turn to finish. Switching windows, opening a decision or typing ends hands-free capture. After three minutes waiting without new transcript activity or playback, voice stops. Leaving voice cannot retract an accepted message.

Headphones help reduce feedback. If background noise keeps interrupting answers, turn off **Talk to interrupt** and use **Skip reply**. When you speak over a reply, OrgAI pauses output and waits for continued speech. It can check the opening against up to 384 ms of overlapping sound held temporarily in memory. A conflicting instruction, possible echo or uncertain start goes to the editable draft. A short interjection can still be missed. Check the draft and the run transcript before relying on a correction.

Voice preferences control the pause length, delivery, speaker, speed and volume. **Expressive** varies pace and spacing around questions, emphasis and numbers. **Conversational** groups short sentences. **Steady** uses longer passages. Pocket playback speed changes preserve pitch.

The classic voices use fixed Arthur, Ivy, Nora and Miles references generated with [Qwen3 VoiceDesign](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign). Pocket generates those replies locally. The neural voices synthesize English directly with Kokoro v1 at the requested pace and use separate British and American pronunciation lists. Microphone input is never a voice reference.

The small mic beside an AI request, schedule, question or decision adds words to the draft. Review the text and submit explicitly. Playback pauses briefly to distinguish speaker sound from continued speech. If an interruption closely repeats playback, voice stops with the uncertain words in a draft.

Pocket TTS by [Kyutai](https://huggingface.co/kyutai/pocket-tts), [ONNX export by KevinAHM](https://github.com/KevinAHM/pocket-tts-onnx-export), [quantized distribution by sherpa-onnx](https://k2-fsa.github.io/sherpa/onnx/tts/pocket.html). Weights under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), installed unchanged with the license and attribution.

## Installation and use

Electron Builder runs scripts/bundle-voice.cjs before signing. The hook uses the existing verified stores to cache pinned releases under node_modules/.cache/orgai-models, copies only listed members and markers to resources/voice and checks the copies again. A fresh packaging machine needs network access and OS tar. The app verifies bundled files on first use and after metadata changes. No extra download or copy is needed on the user’s machine.

The additional neural pack is local-only. Prepare it from an existing Kokoro v1 directory containing the full model.onnx, voices.bin, tokens.txt, both English lexicons and LICENSE. Run the local vite-node entry with `--config vitest.config.ts scripts/stage-voice.ts -- --prepare-natural <directory> <english_tn.fst>` using the pinned English normalization file. Preparation and packaging verify the pinned bytes. Packaging adds the two small OrgAI pronunciation lists alongside the original assets. If the optional cache is absent, packaging retains classic voices. A corrupt pack fails staging. Setting `npm_config_offline=true` makes staging fail if the required base caches are missing.

Unpackaged development builds retain installation and removal for testing under data/voice. Packaged builds refuse both operations and leave previous downloads untouched. Updates ship models with the application.

Dictation accepts 16 kHz mono floating-point samples for up to 30 seconds per request. Live mode uses 12-second windows at most, checks for pauses after 550 ms of quiet and requests partial text about every 850 ms when the local worker is available. Recognition time varies with CPU speed. Speech accepts up to 400 UTF-16 code units per request at 0.7–1.4× speed and returns 24 kHz mono audio. Unrecognized English words can be spelled aloud. Names, code, non-English speech and accented speech may be mispronounced or misheard. The normalization model handles common forms such as dates, times and numbers.

## Dependencies and notices

| Component | Upstream notice |
| --- | --- |
| sherpa-onnx Node native runtime | [Apache 2.0](https://github.com/k2-fsa/sherpa-onnx/blob/master/LICENSE) |
| ONNX Runtime | [MIT](https://github.com/microsoft/onnxruntime/blob/main/LICENSE) |
| Whisper Tiny.en | [MIT](https://github.com/openai/whisper/blob/main/LICENSE) |
| Kokoro v1.0 | [Apache 2.0 model](https://huggingface.co/hexgrad/Kokoro-82M) |
| Kokoro English v0.19 | [Apache 2.0 model](https://huggingface.co/hexgrad/kLegacy) |
| Misaki English pronunciations | [Apache 2.0](https://github.com/hexgrad/misaki/blob/main/LICENSE) |

sherpa-onnx 2.x uses its lexicon frontend for this model. The install selects the model, voice weights and tokens from the Kokoro archive and does not unpack the archived eSpeak data. The English text normalization FST comes from the upstream [Kokoro lexicon example](https://github.com/k2-fsa/sherpa-onnx/blob/master/python-api-examples/test-offline-tts-kokoro-en-lexicon.py).

The Electron build emits `out/main/voice-worker.js`. Keep the addon loader, platform addon and its shared libraries in `app.asar.unpacked` so the native loader can resolve the siblings from a real filesystem path. The macOS packaging config sets the microphone usage description and the hardened-runtime audio-input entitlement.

## Verification

Voice unit tests use fake model files and simulated download responses to check progress, integrity rejection, redirect restrictions, removal and cancellation. A subprocess fixture checks cancellation while the child is blocked and verifies typed-array IPC after a restart.

To test a fresh installation, set `ORGAI_VOICE_INSTALL_FIXTURE=1` for that test file. This downloads the public models into a new temporary directory and prints the path for the offline fixture. Unset the install flag before the offline test.

Build the app, set `ORGAI_VOICE_MODEL_FIXTURE` to an absolute path to a local development `voice-models-v1` directory that includes Kokoro and Whisper, and run `npm test -- src/main/voice/workerClient.test.ts` for the CPU-only fixture. It generates a sentence with two Kokoro voices and feeds the first result back into Whisper. The native fixture is skipped by default.

Run `node e2e/voice-canvas.mjs` for a mock work run with synthetic input and output. Set `ORGAI_VOICE_LAYOUT=1` for both themes, narrow views and longer interruption checks. With the existing development fixture above, `node e2e/voice-loopback.mjs` sends synthesized speech through the AudioWorklet, Whisper, a mock chat and local speech playback. It uses a sibling `voice-pocket-v1` when present. It never fetches models or uses a physical microphone.

Run `node e2e/voice-orchestrator.mjs` for Home, a fresh spoken team run, two levels of reporting, timed playback, a typed start and a rejected duplicate submission. By default the test uses synthetic audio doubles and a mock adapter. To exercise the actual neural voices, set both `ORGAI_VOICE_MODEL_FIXTURE` to the existing development pack and `ORGAI_VOICE_NATURAL_FIXTURE` to a staged voice-natural-v1 directory including the OrgAI lexicons. The same pair selects neural voices in `e2e/voice-loopback.mjs`. These checks use virtual input and muted test windows. They cannot verify physical speakers, microphone quality or room echo.
