# Voice conversation and preferences

The preferences dialog follows the app’s Appearance and Project Models layouts. The setting cards, right-aligned controls, segmented choices and grouped picker use the same kit as those screens. The preview uses the Jarvis drawing and the actual output analyser. It never opens a microphone.

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| Medium | VoiceSetup.tsx:113 | Playback and microphone options ran together in a narrow form. | [Voice & audio](screenshots/01-dark-sound.png), [Conversation](screenshots/03-dark-conversation.png), Pronunciations and Voice commands have separate sections. | Grouping keeps the most common controls visible. |
| Medium | VoiceSetup.tsx:139 | A small dropdown was separate from the preview action. | Speaker identity, a reactive orb, an editable line, preview and comparison share the [preview panel](screenshots/06-light-sound.png). | Playback has an immediate visible response. |
| Medium | VoiceSettingsPanes.tsx:117 | A text box required special syntax. | [Paired fields](screenshots/04-dark-pronunciations.png) support listening to, editing or removing a single term. | Labels show the exact spelling and pronunciation. |
| Medium | VoiceSettingsPanes.tsx:106 | Voice commands were buried in explanatory text. | [Example phrases and their effects](screenshots/05-dark-commands.png) are scannable. | Users can see which actions stay local. |
| Low | voice.css:249 | The picker clipped Daniel to two letters at one width. | The [grouped speaker menu](screenshots/07-light-picker.png) and trigger show full names. | Width follows the selected name with a separate chevron. |

## Hands-free interaction

The local walkthrough used the built renderer, neural voices, speech recognition, a simulated mic stream and six reports from the mock provider. The first complete thought was audible before the longer response finished streaming. The detailed command and file path remained in the transcript. A [spoken progress update](screenshots/orchestrator-10-progress.png) referred to the actual agents. When speech overlapped, Jarvis [asked for a repeat](screenshots/orchestrator-12-clarification.png) without saving an uncertain instruction or sending it to the provider.

## Verification

The hidden Electron walkthrough covered all four sections in dark and light, desktop and 1024 × 640, keyboard speaker choice, hovering the trigger, switching speaker during playback, persisting settings, comparing voices, removing a pronunciation, and the Done and Escape exits. The dialog entrance was exercised at 10% animation speed. The main audio pane fit at both sizes. No controls extended past the viewport. Separate checks exercised interruption, mic release and reduced canvas motion.

Not verified with physical microphones, speakers, a screen reader, real provider latency or a live paid run. The clip timings describe the test machine, not a guarantee for another device.

Approve
