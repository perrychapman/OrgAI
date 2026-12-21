# Background noise in Voice Conversation

Hands-free capture requests Chromium echo cancellation and noise suppression, then applies the existing 80 Hz high-pass. For supported local voice packs, a separate Silero speech activity detector supplies timing for the start, ending pause and interruption checks. It receives 16 kHz mono PCM while the conversation microphone is active. Whisper receives the original processed PCM, including up to three seconds of pre-roll to retain quiet openings. Ordinary dictation uses its existing capture and timing path. [WebRTC Audio Processing Module](https://webrtc.googlesource.com/src/+/refs/heads/main/modules/audio_processing/g3doc/audio_processing_module.md) · [Capture and Streams constraints](https://www.w3.org/TR/mediacapture-streams/#dom-mediatrackconstraintset-echocancellation)

During playback, the gate can compare candidate microphone audio with up to 700 ms of actual rendered output after the app's volume control. It checks delayed copies of the output and can reuse a previously verified echo path. A frame vetoes a pause only if the fitted waveform accounts for at least 95% of its energy and the remaining signal is quiet both across the frame and in shorter windows. It uses the actual output waveform even when playback speed changes. Unexplained sound can still request a pause. [Web Audio analyser time-domain snapshots](https://www.w3.org/TR/webaudio/#dom-analysernode-getfloattimedomaindata) · [Normalized cross-correlation and acoustic echo during double talk](https://www.microsoft.com/en-us/research/wp-content/uploads/2016/02/icme2007.pdf)

The gate waits for the speaker and room to settle and for the capture worklet to flush. A repeatedly verified long playback delay can extend the settling time. The detector resets after the last pre-flush frame, so it takes fresh speech evidence to keep playback interrupted. Up to three seconds of microphone overlap stay local for an independent check of the opening words. When potentially voiced coverage was lost, OrgAI can ask for the full request again. If a short independent sound appears during the pause and ends before fresh speech can be verified, the same local clarification is available. That path forwards no captured frames to transcription and makes no request to the provider. Capture stops if the detector fails or falls behind.

The detector separates speech from many household sounds. Nearby conversations and a TV can contain intelligible speech, so they can start or extend a turn. Headphones reduce microphone pickup of OrgAI's own playback. A mic close to the speaker improves the signal relative to nearby voices. Browser echo cancellation effectiveness depends on output route, device and room. [RFC 7874 acoustic echo cancellation](https://www.rfc-editor.org/rfc/rfc7874.html#section-5)

## Reproducing the offline evaluation

Run the file-based test using Node 22.15 or later, FFmpeg and the project's existing `sherpa-onnx-node` dependency. Pass the fixture directories explicitly. Use `--asr <tiny.en model directory>` to score the full WAV mixes through the same local Whisper configuration as the packaged application. Use `--verbose` to see individual false starts and misses. `--playback-only` restricts the evaluation to playback interruption scenarios. The script does not open an audio device, contact a provider or play the WAVs.

```powershell
node e2e/voice-noise.mjs --fixtures "$env:LOCALAPPDATA/OrgAI-VoiceLab/noise-eval" --speech "$env:TEMP/orgai-voice-research/jarvis-dialogue" --model "$env:LOCALAPPDATA/OrgAI-VoiceLab/noise-eval/silero_vad.onnx"
```

The fixture names below match the arguments used for the Windows evaluation. The evaluation recordings remain in the local fixture directory and stay out of the application release.

| Fixture | Local files and attribution |
| --- | --- |
| OrgAI-generated English | `Daniel-0.wav`, `Heart-1.wav`, `eng2-Daniel-4.wav`, `eng2-Heart-4.wav`; `Emma-2.wav` is the competing-speech and TV proxy. |
| Box fan | `fan-copper.ogg`, Ranch9613, CC0. [AT&T copper fan small box](https://commons.wikimedia.org/wiki/File:AT%26T_copper_fan_small_box.ogg) |
| Piano | `music.ogg`, Nieb, public-domain recording. [C. P. E. Bach, Solfeggietto](https://commons.wikimedia.org/wiki/File:Carl_Philipp_Emanuel_Bach_-_Solfeggietto.ogg) |
| Keyboard | `1-137-A-32.wav` by Anton and `1-53501-A-32.wav` by jennypendel. [ESC-50 clip attributions and dataset license](https://github.com/karolpiczak/ESC-50/blob/33c8ce9eb2cf0b1c2f8bcf322eb349b6be34dbb6/LICENSE) |
| Vacuum | `1-100210-A-36.wav` by joshfeed and `1-19840-A-36.wav` by fogma. [ESC-50 clip attributions and dataset license](https://github.com/karolpiczak/ESC-50/blob/33c8ce9eb2cf0b1c2f8bcf322eb349b6be34dbb6/LICENSE) |
| Washing machine | `1-21896-A-35.wav` by ulcered and `1-23996-A-35.wav` by acclivity. [ESC-50 clip attributions and dataset license](https://github.com/karolpiczak/ESC-50/blob/33c8ce9eb2cf0b1c2f8bcf322eb349b6be34dbb6/LICENSE) |

The 643,854-byte 16 kHz Silero ONNX export has SHA-256 `9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6`, matching GitHub's release-asset digest. Silero's reference model is MIT-licensed and Sherpa-ONNX is Apache-2.0. RNNoise offers a BSD-3-Clause neural suppressor that changes the audio signal. It was researched and stays outside the shipped VAD path. [Pinned Sherpa asset](https://api.github.com/repos/k2-fsa/sherpa-onnx/releases/assets/271935959) · [Sherpa Silero model variants](https://k2-fsa.github.io/sherpa/onnx/vad/silero-vad.html) · [Silero license](https://github.com/snakers4/silero-vad/blob/master/LICENSE) · [Sherpa license](https://github.com/k2-fsa/sherpa-onnx/blob/master/LICENSE) · [RNNoise license](https://github.com/xiph/rnnoise/blob/main/COPYING)

## Windows results

Each reset skips the device's initial digital silence below 0.00001 absolute amplitude in the detection stream only. All pauses after the first signal remain intact. The separate recognition stream always retains the unaltered audio. The first Electron loopback exposed a false speech trigger after two all-zero frames and a fan starting abruptly. The startup case below includes four fan levels and ten initial offsets.

The detector used a 0.50 probability threshold, 64 ms minimum speech, 128 ms minimum silence, and one CPU thread. The test streamed each stimulus in the same 64 ms frames as the worklet. It applies an 80 Hz high-pass and measures the level of the interfering signal during the speech interval. Each SNR row includes four English clips over eight noises at both zero lead-in and a one-second background lead-in.

| Scenario | Fixed RMS | Silero |
| --- | ---: | ---: |
| Non-speech alone, false starts | 20/24 | 0/24 |
| Fan starting after digital silence, false starts | 30/40 | 0/40 |
| TV speech proxy alone, false starts | 3/3 | 3/3 |
| Clean speech at −46 dBFS, detected | 2/4 | 4/4 |
| Clean speech at −52 dBFS, detected | 0/4 | 4/4 |
| Speech over noise at +15 dB SNR, starts during speech | 63/64 | 64/64 |
| Speech over noise at +5 dB SNR, starts during speech | 36/64 | 64/64 |
| Speech over noise at 0 dB SNR, starts during speech | 36/64 | 62/64 |
| Speech over noise at −5 dB SNR, starts during speech | 32/64 | 45/64 |
| Median start latency at +5 dB SNR | 192 ms | 216 ms |

Fixed RMS triggered prematurely in 1, 28, 28 and 32 of the respective SNR cases. Silero triggered prematurely in zero of these cases. At every competing-speech SNR, Silero started on the TV proxy in all four lead-in trials before the intended speaker began. Detection of speech without speaker attribution cannot resolve that case.

Silero averaged 0.164 ms of native inference per 64 ms frame over 28,481 frames, excluding capture, renderer and worker communication latency. An earlier test saw a 2.56-second delay for quiet speech at −52 dBFS. The same four quiet fixtures took at most 576 ms after the startup fix. The renderer retains three seconds of listening pre-roll for delayed detections.

The installed Tiny English Whisper model preserved “can't” in all 30 trials with fan, keyboard, vacuum, washer or piano at +15, +5 and 0 dB SNR. It did so in 6 of 10 trials at −5 dB. The competing TV phrase displaced the negation in all 6 trials at +5, 0 and −5 dB. These were full synthetic speech and recorded-noise mixtures passed directly into Whisper, bypassing Chromium AEC and noise suppression. They measure recognition limits with those inputs. Live room acoustics and human speech remain unmeasured by this script.

## Playback reference results

The test supplies actual rendered synthetic speech to the renderer's gate at 48 kHz. The simulated mic includes 48 ms and 176 ms paths, a variant with fractional timing and coloration, and a route with 512 ms and 526 ms paths. The comparison uses the same fresh-speech checks in both columns. Times are measured from scripted user onset or sum the playback pauses without a confirmed interruption.

| Scenario | Silero alone | Silero with rendered output reference |
| --- | --- | --- |
| Echo only | 6 pauses, 4,608 ms total | No pause |
| Colored echo | 6 pauses, 4,608 ms total | 2 pauses, 1,536 ms total |
| 512–526 ms echo | Falsely confirmed an interruption | Resumed after one probe, no confirmation |
| Sustained user with echo and fan | Confirmed at 192 ms | Confirmed at 192 ms |
| Quiet user at −43 dBFS, echo, no fan | Confirmed at 192 ms after an echo-triggered pause | Confirmed at 768 ms |
| Quiet user at −43 dBFS, echo and −39 dBFS fan | Missed | Missed |
| 450 ms user clip | Confirmed at 192 ms after an echo-triggered pause | Asked for a repeat at 832 ms, with no confirmed turn |
| Sustained user with 512–526 ms echo | Falsely confirmed before user onset | Confirmed at 832 ms |

The reference path did not reduce pauses in the echo-plus-fan test or distinguish the external TV voice. It did not produce a spurious local clarification in the non-speech tests. A new loud source distinct from output can still prompt a repeat if it resembles a clipped interruption. The simulated reference gate, including snapshot creation, took 0.459 ms median and 2.558 ms at the 95th percentile over 583 frames. Live room measurements remain necessary to characterize Bluetooth routes, driver processing, reverberation and microphones. The software test models residual echo at capture and does not measure how much echo Chromium removes in a real room.

The clipped-opening regressions exercise a quiet first word followed by 2.56 seconds of delayed speech detection, an opening that ages out, and an opening as playback ends naturally. The renderer compares a retained first word in an independent transcription or asks for the whole request when coverage is uncertain. In a separate local Whisper probe, the full synthetic “Don't … ship the build” waveform contained a recognized negation in 7 of 8 cases across −35 to −50 dBFS lead-word levels. Suffix-only recognition omitted the negation in every case. A −50 dBFS Heart sample lost the negation even with its full waveform, which illustrates the limit of retaining quieter audio.

A follow-up with longer output delays and steady background noise found four simulated echo cases that passed the acoustic gate. The separate local recognition and text checks sent all four to clarification and dispatched zero run messages. A residual suppression experiment reduced pauses only when it was given the exact echo path. In the same trials it reduced detection of quiet speech over a fan from 9 of 18 to 5 of 18. Estimating the path in a noisy room recovered little of the benefit. The app keeps the more conservative comparison and the independent transcript check.
