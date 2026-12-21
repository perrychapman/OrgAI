# Voice conversation review

Reviewed December 21, 2026 in the Windows Electron app against [the brief](DESIGN_BRIEF.md). The working branch is `codex/voice-canvas` based on `f394d7ae`. The design uses OrgAI’s existing typography, controls and theme colors with an original instrument panel for voice.

## Findings

The old headphones control opened a small strip inside the message box. It gave no feedback about whether audio was actually playing and competed for space with the draft. In the new view, **Voice** or **View → Jarvis voice canvas** opens a silent stage. **Start conversation** is a separate action. The run’s actual transcript stays beside it in the team layout. In Chat, minimize the stage to read the thread while continuing to talk.

| Priority | Finding and resolution | Evidence |
| --- | --- | --- |
| Must fix | An interruption lost the first word of “Wait a moment” in a synthetic loopback. The gate still requires fresh speech after output is quiet. A second local check now compares the opening. A disputed instruction, a possible echo or speech lost during speaker decay returns to the draft. The same loopback retained “Wait” after the change. | [VoiceConversation](../../src/renderer/src/components/voice/VoiceConversation.tsx#L282), [playback gate](../../src/renderer/src/components/voice/playbackGate.ts), [loopback](screenshots/review-speech-loopback.png) |
| Must fix | Microphone permission can arrive after focus changes. A new capture waits for cleanup of the previous request. Pause preserves already recognized, unsent words. A new decision closes capture. | [Conversation lifecycle](../../src/renderer/src/components/voice/VoiceConversation.tsx#L35), [paused state](screenshots/review-paused.png) |
| Must fix | A 245 px stage initially overflowed horizontally by 66 px. The header now collapses its decorative mark and voice name. The recipient label takes a separate line. Measured overflow was zero across eight width and theme combinations. | [Narrow layout](../../src/renderer/src/styles/voice-canvas.css#L272), [375 px](screenshots/review-run-light-mobile-375.png) |
| Should fix | Speech preparation looked like playback. The canvas now labels preparation and follows the real mic and output analysers. The caption changes with the current phrase. The ring measures silence using the actual send threshold. | [Signal sampling](../../src/renderer/src/components/voice/voiceSignal.ts#L26), [spoken status](screenshots/review-spoken-status.png) |
| Should fix | In a short synthetic probe, the local recognizer sometimes misheard the name “Jarvis”. The three shorter commands “Run status”, “Repeat reply” and “Stop listening” retained their words across all four test voices. The buttons provide a direct alternative. | [Local command matching](../../src/renderer/src/components/voice/voiceRun.ts#L10), [preferences](screenshots/review-voice-preferences.png) |

## Interaction and sound

- The live state uses text, a mic indicator, a caption and optional motion. The sphere is decorative and hidden from accessibility APIs. App and OS motion reduction stop its animation. Start receives keyboard focus, Esc ends voice, and the panel can switch between the chart and the full voice stage without opening a new audio track.
- New packaged profiles default to Arthur at normal speed with Expressive delivery. Existing saved choices win. Nora and Miles are new synthetic references made locally with Qwen3 VoiceDesign. No recordings from a user were used. Expressive delivery changes timing based on punctuation and numbers. It does not infer how the listener feels.
- [Compare eight samples](../../release/Voice%20samples.html) from the packaged Pocket TTS worker. Each voice reads the same two lines. Listening to the candidates favored a softer Nora and a more energetic Miles. Naturalness is subjective. The samples use the worker’s native speed, before the renderer applies delivery timing.
- In the offline test, a synthesized prompt reached the active mock run as “Please check the latest changes and tell me what you find.” A second audio stream interrupted the reply, and “Wait a moment, please check the second file instead.” arrived once on the same run. Both analysers measured audio. Esc released the track.

## Verification details

[Watch the 22-second demo](../../release/Jarvis%20walkthrough.mp4). The isolated Electron window displays a mock team. Miles supplies the three synthesized commands, Whisper recognizes them, and the packaged Pocket TTS worker supplies Nora’s responses through the test harness. The recording uses the application frames and generated audio clips aligned to their observed playback times. It includes no physical microphone or desktop audio.

| Check | Result |
| --- | --- |
| TypeScript and production bundle | Passed |
| Unit suite | 19,393 passed, 231 skipped, no failures. The last interruption refinements also passed the focused 37-test renderer voice suite. The optional installation fixture stayed off. |
| Script checks | 69 passed. The two POSIX signal checks do not run on Windows. The real Windows packaged startup and shutdown check passed. |
| Voice dictation and conversation | 41 checks passed, including synthetic device permission handling, real local speech through the Electron bridge, interruption, feedback rejection and a queued follow-up |
| Canvas and work-run interaction | 38 checks passed, including pause and resume, a late device grant, an incoming decision card, failed sending, a clipped negation, end-of-playback speech and a 12-second rollover |
| Native loopback | Six checks passed using the existing development Kokoro, Whisper and Pocket TTS files |
| Canvas drawer | 53 checks passed, including the conversation, Pocket Office and Factory Floor |
| Local Windows preview | Startup and clean shutdown passed on a disposable mock profile. All 184 built main, preload and renderer files matched the archive. All four speakers passed local model and reference checks. |
| Audio comparison | Eight local clips played individually in Chrome at desktop and narrow widths. Each pair of speaker samples uses the same two prompts. |

The main session handled implementation and verification. One independent read-only review used GPT-6.2 Astra at high reasoning effort. It examined microphone ownership, draft recovery, command recognition, echo checks and accidental dispatch. It identified the late-grant race, clipped speech around playback, a recognition-block boundary, punctuation in spoken commands and status access while sending. The review and regression tests covered the fixes.

## Local build handoff

The isolated worktree retains the interrupted dependency directory. The checks used the existing dependency tree from the sibling `os-brand` worktree, which had the same lockfile. Its temporary junction was removed after testing. A second startup and shutdown check passed with the link removed. The [unpacked Windows app](../../release/win-unpacked/OrgAI.exe) runs independently of the source checkout.

The app uses the existing unsigned Windows runtime, production dependencies and pinned model files from the local `voice-interrupt` build. It contains the rebuilt main process, preload and renderer, plus the two new voice references. No installer or automatic deployment was performed.

## Remaining checks

A physical mic, real speakers in a room, a screen reader, live providers and macOS were not tested. Short overlapping speech can still be missed. A local shortcut that is misrecognized as other words can be sent as a normal turn. For sensitive instructions use the microphone beside the composer, review the draft and send manually. Ordinary hands-free messages can start work and use tokens. Voice mode continues to require manual decisions on the existing cards.

## Screenshots captured

The 375 and 768 px widths are stress tests in a disposable window below the desktop app’s normal minimum. The 1024 px and 1280 px captures show the actual two-column run. Test conversations use a mock adapter. The short speaker name “B” belongs to the simulated speech fixture.

| View | Captures |
| --- | --- |
| Run, 375 × 812 | [Light](screenshots/review-run-light-mobile-375.png) · [Dark](screenshots/review-run-dark-mobile-375.png) |
| Run, 768 × 1024 | [Light](screenshots/review-run-light-tablet-768.png) · [Dark](screenshots/review-run-dark-tablet-768.png) |
| Run, 1024 × 640 | [Light](screenshots/review-run-light-compact-1024.png) · [Dark](screenshots/review-run-dark-compact-1024.png) |
| Run, 1280 × 800 | [Light](screenshots/review-run-light-desktop-1280.png) · [Dark](screenshots/review-run-dark-desktop-1280.png) |
| Run states | [Compact](screenshots/review-compact-strip.png) · [Speaking](screenshots/review-spoken-status.png) · [Paused](screenshots/review-paused.png) |
| Chat | [Light, 1024](screenshots/review-chat-light-listening.png) · [Dark, 1600](screenshots/review-chat-dark-listening.png) · [Offline loopback](screenshots/review-speech-loopback.png) |
| Preferences | [Expressive delivery](screenshots/review-voice-preferences.png) |
| Voice samples | [Desktop](screenshots/review-samples-desktop.png) · [Narrow](screenshots/review-samples-mobile.png) |
