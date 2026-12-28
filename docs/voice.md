# Offline voice

Voice Assistant requests microphone noise suppression and echo cancellation. **Filter background noise** uses a bundled speech detector to ignore many fans, clicks and appliances. A local comparison with the playback signal helps prevent Voice Assistant from interrupting itself. Nearby conversations and TV speech can still be transcribed. Try **Require a name first**, a headset mic or draft dictation in a shared room. See the [noise and interruption evaluation](voice-noise.md).

OrgAI recognizes English with Whisper Tiny.en INT8. The voice menu has six speakers. A configured local [Studio v2](voice-studio.md) runtime provides Jasper, Aiden, Daniel, Eva, Sohee and Isabella. A CPU-only installation offers Daniel, Michael, Puck, Heart, Bella and Isabella. Both menus group three male voices and three female voices. Daniel and Isabella speak British English. Audio stays on this device. Requests you submit as text, including transcribed speech, use the run’s configured provider.

Choose the microphone in Chat or a run to dictate. Voice is built into packaged OrgAI. Live dictation previews words and adds phrases to the draft on a pause. Send manually. Stop finishes the phrase. Cancel discards pending speech and keeps committed phrases. Turn off Live dictation in Voice preferences to record one clip of up to 30 seconds.

Choose **Read aloud** beside a completed assistant reply. The same button stops playback. A fresh profile starts with Jasper when Studio is installed or Daniel with the CPU voices. Both use Expressive delivery at 1×. The app keeps the same voice through a conversation, including warm-up and corrections. If a recent saved voice is no longer offered, choose an available voice before starting. Volume, speed and delivery are retained.

## Start with Voice Assistant

Each name has a distinct shape, color and motion. Look for the same shape in the voice picker, sample player and center of the run. Daniel and Isabella keep their shapes across voice packs. Pausing motion keeps the speaker recognizable. The branches show live agents and their reporting lines.

1. In a configured project, select **Open Voice Assistant** from **Home** or **Live → New run**. Opening the canvas leaves the microphone off and starts no work.
2. Choose **Test speaker**. No sound? Open **Voice preferences**, check the application volume and **Audio output**, then preview again. OrgAI lists the devices available to it. Select **System default** if you disconnected a headset. Check the Windows volume mixer if the app is silent. OrgAI does not change system audio settings.
3. In **Voice preferences**, select **Voice & audio** and choose a speaker’s name. **Long reply** lets you compare voices on an editable three-paragraph sample. Studio prepares speech in the background when you open **New run**. **Studio startup** also offers **Only when I use voice** and **Keep Studio ready**. The latter loads the model when OrgAI opens. Studio can play the stock Expressive previews and greeting during loading. The CPU engine also has prepared greetings and short previews at the default Expressive speed. Edited text and custom pronunciations use live synthesis.
4. Choose **Team** to see delegation, or **Ask one assistant** for a single recipient. Check the run settings before speaking. With an empty draft, **Talk to start** activates the mic and normally plays a greeting. Your first request starts the run after the selected pause. The same provider, planning, permission, spending and approval checks apply to spoken and typed tasks.
5. To keep the mic off, type a task and choose **Start with Voice Assistant** or **Ask with Voice Assistant**. Switch **Read replies aloud** off before starting if you prefer silence. **Hear last reply** works without opening the mic.

The center is the orchestrator. Subagents appear only when the run delegates work. Each line connects a report to its actual manager, including nested teams. Select a node for its activity or result. The subagent count opens the complete roster when space is tight. Inspecting a report leaves the conversation addressed to the lead.

## Voice preferences

- **Voice & audio** lets you compare voices on the same line. The preview orb follows playback. Set speed, volume, delivery and your output device here.
- **Conversation** controls the microphone, noise filter, spoken feedback, interruptions, pause timing and draft dictation. If the selected microphone disconnects, choose a new one or System default. The app will not silently open another input.
- **Require a name first** is optional. With Daniel selected, start each request, correction or command with “Daniel” or “Hey Daniel”. The name follows your selected voice. If recognition often misses the name, choose **Listen for → Voice Assistant** for a fixed phrase. Only the selected phrase counts. “Pause microphone” and “Stop listening” also work without the name. This local text check runs only inside a conversation you started. It does not detect who spoke. Other voices may still pause playback, and speech that mentions the name can still be mistaken for a request.
- **Pronunciations** lets you teach the assistant up to 24 local spellings. Put the actual term in **Written as**, enter how it should sound in **Say it like**, then use the speaker beside the pair to listen. Match capitalization. Only the spoken copy changes. These hints do not train speech recognition or change text sent to the provider.
- **Voice commands** lists examples you can use while speaking. The microphone stays off during previews.

If the selected Studio voice is still loading, the answer can appear in the canvas before you hear it. You can read it right away or wait for that voice to finish preparing. For frequent conversations, **Voice & audio → Studio startup → Keep Studio ready** starts loading the model when you open OrgAI.

The English speech pass distinguishes punctuation in names, titles, letter-by-letter abbreviations, times, version numbers, units and ordinary sentences. It also keeps name initials together when choosing where to pause. Some names, ambiguous abbreviations and text in other languages can still sound wrong. Use the preview and a local pronunciation if needed.

## Follow a long run

A **run** is a saved record of the work, including the messages, plan and agents. A **session** keeps the conversation going across requests. Each request and its response make up a **turn**. When the lead is idle, you can send a follow-up in the same run. **End session** stops live work. Continuing from History can start a linked run in the same conversation. **Stop voice** only closes voice mode.

For example, suppose you leave a team comparing supplier bids. When you come back, open **Voice Assistant** in the live run.

1. Choose **Catch me up** to hear current progress and the lead’s latest update for this turn. The microphone stays off. The canvas shows how many steps are done, how many are blocked and how many specialists are working.
2. Turn on **Read replies aloud** to follow new replies with the microphone off. Joining an existing run skips past messages. Keep the app in front. Switching away stops playback and turns off automatic reading.
3. Choose **Start conversation** if you want to talk. Ask “What’s blocked?” or “What’s next?” to check the plan locally. Ready steps use the same dependencies as the Plan tab. A ready step is eligible to start, with no guarantee about when it will run.
4. Say “Compare the delivery dates, too” to give the lead more work. If the team is busy, the words appear as a queued follow-up. Choose **Cancel follow-up** or say “Never mind” before the turn ends to clear the queue. Once sent, the request belongs to the run.

To hear more of a long answer, choose **Read next part** or say “Keep reading”. Each request advances one passage. **Repeat reply** starts again with the main points. **Hear last reply** plays the longer version with the microphone off. Playback controls and recognized status questions never start a provider turn. A longer question such as “What’s next for the supplier contract?” goes to the lead.

## Hands-free conversation

In an existing Chat or an open run, go to the lead’s conversation and clear the draft. Choose **Voice** beside the microphone, or open **View → Voice Assistant** in a run. Opening the canvas leaves the microphone off. Choose the settings icon to preview a voice.

Select **Start conversation** to turn on hands-free sending. OrgAI sends your transcribed words to the run’s current provider after a pause. New profiles default to **Natural pauses**. A local preview helps the app wait about 0.7 seconds after a complete thought, or up to 1.8 seconds after a hesitation or unfinished sentence. The final transcription uses the full recorded phrase. Existing fixed timings are preserved. Change **Send after** in Voice preferences at any time while the mic is off. This can spend tokens and trigger work with the current permissions. Recognition mistakes or nearby voices can send unintended messages. Use the ordinary dictation microphone to review words before sending.

The canvas follows the mic as you speak, marks the pause before sending and shows the phrase being played. Its motion control and the app’s Reduce motion setting keep the drawing still. Minimize the canvas to see the chart or chat while you talk. Expand the compact controls to return.

| What you want | What to do |
| --- | --- |
| Hear local progress | Say “How’s it going?”, “Any updates?” or “Run status”. The answer uses current team and plan activity. |
| Rejoin the work | Say “Catch me up” or “What did I miss?” for a recap of the active run. |
| Check the plan | Ask “What’s blocked?”, “Who’s working?” or “What’s next?” |
| Change update frequency | Say “Quiet updates” or “Resume updates” for this conversation. **Progress updates** sets the default in Voice preferences. |
| Hear the latest answer | Say “Repeat reply” for the main points, “Read the next part” for another section or “Read full reply” for the longer version. |
| Clear queued speech | Say “Cancel follow-up” while it’s waiting to send. |
| Cut in | Start speaking, say “Skip reply” or press **Skip reply**. The written response stays in the run. |
| Control spoken replies | Say “Mute replies” or “Unmute replies”, or use the speaker button. |
| Pause | Say “Pause microphone” or use the mic-off button. Resume explicitly. Clear, unsent words can return to the draft. An uncertain interruption is discarded. |
| Leave voice mode | Say “Stop listening”, press **Stop voice** or press Esc. The run can keep working. |

Recognized shortcuts stay local. Other speech becomes a message. When the address control is off, you can use short commands without a name. For immediate control, use the buttons. The microphone stays on while the team works or speaks. Follow-ups can combine and wait for the current turn to finish. Switching windows or typing ends hands-free capture. An open decision restricts speech to local controls. After three minutes waiting for a reply without transcript activity, streaming text, plan changes or playback, voice stops. Leaving voice cannot retract an accepted message.

Headphones help reduce feedback. If background noise keeps interrupting answers, turn off **Talk to interrupt** and use **Skip reply**. When you interrupt a reply, playback pauses and the microphone listens for sustained speech. The detector can keep up to three seconds of overlapping microphone audio for a separate local check of the first words. If the overlap sounds like a brief interruption but no fresh speech is available, Voice Assistant can ask you to repeat the full request. A quiet interjection can still be missed.

If the beginning is uncertain or may be an echo, Voice Assistant asks you to repeat the request. The original words are discarded. Speak the whole correction or say **Never mind** to drop it. You can do both without touching the keyboard or mouse. An acknowledgement like “yes, do it” cannot approve a discarded instruction. The microphone stays on and other team replies wait until the clarification is resolved. Muting spoken replies leaves the prompt visible and the microphone live.

## Listening without watching

Starting with Voice Assistant asks the lead for a short spoken answer first, including important caveats or decisions. It can put details below that paragraph. Spoken follow-ups use the same guidance in Claude and Codex. This changes the presentation for the conversation without editing saved team instructions, the original user prompt, knowledge lookup or the approval path.

Voice Assistant can start on a stable, complete sentence of visible lead text while the rest streams. A later revision can differ from what you heard. The final reply stays on screen. For longer answers, OrgAI selects complete sentences from the lead’s reply on this device. It prioritizes the answer, restrictions, blockers and a closing question. Additional qualifications come first when you ask for the next part. Automatic speech leaves out most commands, long paths and code. It can miss context or details in complex prose or tables. Use **Read full reply** or the transcript when precision matters.

During longer turns Voice Assistant can give a brief spoken update based on the actual roster, plan, active tool type or blocker. It allows time for an answer first, spaces updates apart, and avoids repeating the same state. It makes no extra provider requests for local status. If an approval or question appears, Voice Assistant can announce it without reading out the card. The mic stays on for local controls such as “Stop listening”. Answer the card in OrgAI. Speech during the decision cannot authorize a tool, send a message or become a draft. Voice Assistant clears unfinished speech, waits for the last card to close and listens again after a full pause. If you explicitly stop or pause, closing a card leaves the mic off.

Voice preferences control the pause length, delivery, speaker, speed and volume. **Expressive** varies pace and spacing around questions, emphasis and numbers. **Conversational** groups short sentences. **Steady** uses longer passages. Pocket playback speed changes preserve pitch.

The CPU backend retains legacy Pocket references for compatibility. A release exposes a single six-voice collection at a time. Studio uses fixed, synthetic reference features for each speaker. It never records a personal voice to construct the profiles.

The small mic beside an AI request, schedule, question or decision adds words to the draft. Review the text and submit explicitly.

Pocket TTS by [Kyutai](https://huggingface.co/kyutai/pocket-tts), [ONNX export by KevinAHM](https://github.com/KevinAHM/pocket-tts-onnx-export), [quantized distribution by sherpa-onnx](https://k2-fsa.github.io/sherpa/onnx/tts/pocket.html). Weights under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), installed unchanged with the license and attribution.

## Installation and use

Electron Builder runs scripts/bundle-voice.cjs before signing. The hook uses the existing verified stores to cache pinned releases under node_modules/.cache/orgai-models, copies only listed members and markers to resources/voice and checks the copies again. A fresh packaging machine needs network access and OS tar. The app verifies bundled files on first use and after metadata changes. The bundled CPU voices and speech detector need no separate installation. On Apple silicon with macOS 14 or later, download the optional [Studio pack](voice-studio.md#apple-silicon) in Voice preferences. Windows Studio uses a separately prepared local pack.

Apple silicon builds stage six Kokoro v1 voices from a verified cache or fetch the pinned files at package time. Other builds can use the same cache. Prepare it from an existing Kokoro v1 directory containing the full model.onnx, voices.bin, tokens.txt, both English lexicons and LICENSE. Run the local vite-node entry with `--config vitest.config.ts scripts/stage-voice.ts -- --prepare-natural <directory> <english_tn.fst>` using the pinned English normalization file. Preparation and packaging verify the pinned bytes. Packaging adds the two small OrgAI pronunciation lists alongside the original assets. Outside the native Apple silicon build, packaging retains classic voices if this cache is absent. A corrupt pack fails staging. Setting `npm_config_offline=true` makes staging fail if the required base caches are missing.

Unpackaged development builds retain installation and removal for testing under data/voice. The base voices in a packaged build update with the application. Removing an optional Studio download on Mac leaves those base voices intact.

Dictation accepts 16 kHz mono floating-point samples for up to 30 seconds per request. Live mode uses 12-second windows at most, checks for pauses after 550 ms of quiet and requests partial text about every 850 ms when the local worker is available. Recognition time varies with CPU speed. Speech accepts up to 400 UTF-16 code units per request at 0.7–1.4× speed and returns 24 kHz mono audio. Unrecognized English words can be spelled aloud. Names, code, non-English speech and accented speech may be mispronounced or misheard. The normalization model handles common forms such as dates, times and numbers.

Four fixed clarification questions and two card notices are prepared in each neural voice for Expressive delivery at 1×. These short, bundled Opus clips contain no user audio or project content. Other settings, unavailable clips and decoder errors use live local synthesis. To regenerate the clips from verified assets, use the local vite-node entry with `--config vitest.config.ts scripts/render-voice-cues.ts <resources/voice>` after compiling the worker, with FFmpeg and libopus available. This optional authoring step is separate from normal builds.

## Dependencies and notices

| Component | Upstream notice |
| --- | --- |
| sherpa-onnx Node native runtime | [Apache 2.0](https://github.com/k2-fsa/sherpa-onnx/blob/master/LICENSE) |
| ONNX Runtime | [MIT](https://github.com/microsoft/onnxruntime/blob/main/LICENSE) |
| Silero VAD | [MIT](https://github.com/snakers4/silero-vad/blob/master/LICENSE) |
| Qwen3-TTS Base | [Apache 2.0 model](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base) |
| Whisper Tiny.en | [MIT](https://github.com/openai/whisper/blob/main/LICENSE) |
| Kokoro v1.0 | [Apache 2.0 model](https://huggingface.co/hexgrad/Kokoro-82M) |
| Kokoro English v0.19 | [Apache 2.0 model](https://huggingface.co/hexgrad/kLegacy) |
| Misaki English pronunciations | [Apache 2.0](https://github.com/hexgrad/misaki/blob/main/LICENSE) |

sherpa-onnx 2.x uses its lexicon frontend for this model. The install selects the model, voice weights and tokens from the Kokoro archive and does not unpack the archived eSpeak data. The English text normalization FST comes from the upstream [Kokoro lexicon example](https://github.com/k2-fsa/sherpa-onnx/blob/master/python-api-examples/test-offline-tts-kokoro-en-lexicon.py).

The Electron build emits `out/main/voice-worker.js` and `out/main/voice-activity.js`. Keep the addon loader, platform addon and its shared libraries in `app.asar.unpacked` so the native loader can resolve the siblings from a real filesystem path. The macOS packaging config sets the microphone usage description and the hardened-runtime audio-input entitlement.

## Verification

Voice unit tests use fake model files and simulated download responses to check progress, integrity rejection, redirect restrictions, removal and cancellation. A subprocess fixture checks cancellation while the child is blocked and verifies typed-array IPC after a restart.

To test a fresh installation, set `ORGAI_VOICE_INSTALL_FIXTURE=1` for that test file. This downloads the public models into a new temporary directory and prints the path for the offline fixture. Unset the install flag before the offline test.

Build the app, set `ORGAI_VOICE_MODEL_FIXTURE` to an absolute path to a local development `voice-models-v1` directory that includes Kokoro and Whisper, and run `npm test -- src/main/voice/workerClient.test.ts` for the CPU-only fixture. It generates a sentence with two Kokoro voices and feeds the first result back into Whisper. The native fixture is skipped by default.

Run `node e2e/voice-canvas.mjs` for a mock work run with synthetic input and output. Set `ORGAI_VOICE_LAYOUT=1` for both themes, narrow views and longer interruption checks. With the existing development fixture above, `node e2e/voice-loopback.mjs` sends synthesized speech through the AudioWorklet, Whisper, a mock chat and local speech playback. It uses a sibling `voice-pocket-v1` when present. It never fetches models or uses a physical microphone.

Run `node e2e/voice-startup.mjs` to hold Studio at the loading step and check the prepared British preview, greeting, acknowledgements and delivery of the actual reply on spoken and typed turns.

Run `node e2e/voice-orchestrator.mjs` for Home, a fresh spoken team run, two levels of reporting, early speech, spoken activity, hands-free clarification, a typed start and a rejected duplicate submission. By default the test uses synthetic audio doubles and a mock adapter. To exercise the actual neural voices, set both `ORGAI_VOICE_MODEL_FIXTURE` to the existing development pack and `ORGAI_VOICE_NATURAL_FIXTURE` to a staged voice-natural-v1 directory including the OrgAI lexicons. The same pair selects neural voices in `e2e/voice-loopback.mjs`. These checks use virtual input and muted test windows. They cannot verify physical speakers, microphone quality or room echo.
