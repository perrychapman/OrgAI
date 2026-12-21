# Local Studio voices

Open **Jarvis → Voice preferences → Voice & audio**. Click the current speaker’s name. On a prepared Windows machine, **Studio voices · local GPU** offers Aiden, Ryan, Sohee and Vivian. Aiden starts a fresh profile. Saved voices still win. Try the same line with different speakers, then try a question, a technical name and a longer answer.

The preview and **Test speaker** work without opening a microphone. **Talk to start** explicitly turns on hands-free sending. Choose a close microphone under **Conversation**. When **Say “Jarvis” first** is on, begin each request and correction with “Jarvis” or “Hey Jarvis”. This is a transcript filter within an active session. It cannot verify the speaker.

## What runs locally

- The shipped CPU voices, Whisper recognition and the Silero speech detector work independently of Studio. A separate local pack supplies the GPU runtime and [Qwen3-TTS 12Hz 1.7B CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice) with [faster-qwen3-tts](https://github.com/andimarafioti/faster-qwen3-tts). Only the four named stock speakers can be requested. There is no speaker enrollment or cloning.
- Opening the conversation or Voice preferences with Studio selected starts the local model. **Keep Studio ready** is off by default. When enabled it loads the voice when OrgAI opens and keeps the GPU model in memory while the app is open. The microphone stays off. The canvas and voice picker indicate warm-up. Fixed greetings, preview text and short clarifications are prepared in the same voices. A live session can announce the first delay once. If the GPU cannot start or a pending turn has to wait another 12 seconds, an available CPU voice can take over. When Studio finishes warming up, the next complete utterance returns to the selected voice. Preferences stay intact.
- Each Studio process verifies its model weights, primes both neural networks, and serves one utterance at a time. It uses private standard input and output pipes, with no server port. Words stay out of the process arguments. The local script uses offline loading and blocks socket connections. It never receives microphone audio. The window can send only a voice, text, delivery and speed through the desktop bridge. The run provider receives submitted text under the usual run permissions.
- Playback uses 24 kHz mono speech. A six-frame codec block contains up to 480 ms of audio. Web Audio schedules the blocks against one clock, after the selected output and volume are applied. A suspected interruption suspends the clock. Confirmed cancellation drops queued audio and rejects late packets while preserving the loaded model. Pausing the microphone, switching windows or handling a decision cannot open it again. The GPU worker exits after four minutes without use or a keepalive from an open Studio surface or the startup setting.
- **Expressive**, **Conversational** and **Steady** control generation and phrasing. Speed is applied to the actual waveform. At 1× it is unchanged. Otherwise a [waveform similarity overlap-add algorithm](https://www.mdpi.com/2076-3417/6/2/57) joins pitch-aligned frames across buffer boundaries. Strong speed changes can color the sound.

## Listening and timing

The comparison used the same short status, correction and technical sentence, then longer updates and interruptions. Separate listening, wording and timing checks follow the distinctions in [Clark et al. on context in long-form evaluation](https://arxiv.org/abs/1909.03965) and [TTSDS](https://arxiv.org/abs/2407.12707). All test voices were generated locally. No human listening panel participated. A recognizer can also make its own mistakes.

| Engine tested | Local observation |
| --- | --- |
| Kokoro v1 and Pocket TTS | Existing offline choices. Kokoro is fast on CPU. Short adjacent statements can sound run together. |
| [Supertonic 3](https://huggingface.co/Supertone/supertonic-3) | CPU F4 separated the thoughts clearly. The three eight-step samples took 0.94–1.81 s to synthesize with another 0.4–0.6 s of low-level lead-in. |
| [Chatterbox Turbo](https://huggingface.co/ResembleAI/chatterbox-turbo) | The stock, watermarked English voice had natural pauses. Loading and the first full clip took 17.73 s and 20.80 s. Warm complete clips took 0.91–2.32 s. Some consonants were ambiguous. |
| Qwen3 CustomVoice | The stock voices gave audible changes in emphasis on questions and corrections. The unaccelerated model was too slow for conversation here. The accelerated path produced speech faster than playback after warm-up. |

On a Windows RTX 3060 with 12 GB VRAM, 36 warmed turns across four speakers had a median first PCM packet of 301 ms and a 95th percentile of 324 ms. Total generation time divided by total speech duration was 0.54. This measures worker output. The microphone pause, recognition, provider response, buffering, leading silence and audio device introduce additional delay before the listener hears a reply. First load varied with system load. Two in-app tests measured about 25 and 59 seconds and a model trial used about 4.2 GiB of allocated GPU memory. Contended hardware can take longer or cause gaps.

A separate loudness pass measured 68 generated lines with FFmpeg. Using only the opening sound to choose one gain produced a 1.51 LU standard deviation in integrated loudness. Calibrating against a speaker-specific reference level and adjusting gradually over the phrase reduced it to 0.83 LU on these lines. The loudest measured true peak in this simulation was −1.1 dBTP. These checks cover synthetic samples before the operating system mixer.

The standard preview, greetings and repeat questions were checked with a separate local recognizer. A speed-instruction experiment changed the length in the wrong direction and one accelerated reading lost its final sentences. The released playback path changes duration after generation. The engine is still generative. Check the original transcript for precise numbers and consequential decisions.

## Noise and recognition

The [noise evaluation](voice-noise.md) includes noise-only, speech-over-noise, delayed playback, short interjections and leading-negation tests. The following comparison used the same 50 English clips across two generated speakers, including eight TV-speech mixtures. It tested how often a recognizer retained “can't” or an equivalent. Median times are per full test clip on CPU, including any additional filter. Runs were local and load varied.

| Recognition path | Negation retained / 50 | TV subset / 8 | Median processing |
| --- | ---: | ---: | ---: |
| Whisper Tiny.en | 40 | 2 | 256 ms |
| Whisper Base.en | 37 | 2 | 432 ms |
| Whisper Small.en | 42 | 2 | 1,392 ms |
| Tiny.en with DPDFNet-2 | 40 | 2 | 966 ms |
| Tiny.en with DPDFNet-8 | 39 | 3 | 2,164 ms |
| Tiny.en with VoxLock | 39 | 6 | 1,645 ms |

The [Whisper variants](https://github.com/openai/whisper), [DPDFNet](https://github.com/ceva-ip/DPDFNet) and [VoxLock](https://k2-fsa.github.io/sherpa/onnx/speech-enhancement/voxlock.html) were compared offline. VoxLock used a different synthetic utterance of the intended voice for its reference. These alternatives increased latency or missed additional quiet words. Only Tiny.en is used by the app. The hands-free path does not perform speaker identification. TV speech and very noisy rooms remain difficult.

## Offline preparation and verification

Studio is a local Windows x64 test option. The Setup and portable executables contain the speech client, static synthetic clips and bundled CPU voices. They do not install Python, CUDA, GPU dependencies or Qwen weights. The optional pack lives in `%LOCALAPPDATA%\OrgAI-Voice\Studio-v1`. The host checks a pinned system CPython 3.12.10 executable, pack marker, file types and model sizes. The worker checks SHA-256 digests before using any model files. The installed Python libraries must come from a trusted local cache. Use a CUDA-capable machine compatible with torch 2.8.0+cu128.

The preparation helper uses only local inputs and an existing uv cache. It refuses to overwrite an existing pack. Use the 11 assets in `src/main/voice/studioModel.json` from [revision 0c0e3051](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice/tree/0c0e3051f131929182e2c023b9537f8b1c68adfe), the pinned [accelerator wheel](https://pypi.org/project/faster-qwen3-tts/0.3.2/), and the exact cached requirements. Verification of an existing pack does not install anything.

```powershell
C:\Python312\python.exe -I -B -S -X utf8 scripts/voice-studio/prepare.py --model $modelDirectory --wheel $acceleratorWheel
C:\Python312\python.exe -I -B -S -X utf8 scripts/voice-studio/prepare.py --verify-only
```

For a development walkthrough, use the local fixture directories from [Voice verification](voice.md#verification). Place the detector under `voice-models-v1/silero-vad/silero_vad.onnx`. Set `ORGAI_VOICE_STUDIO=1` for the Studio path in `node e2e/voice-loopback.mjs`. Set `ORGAI_VOICE_BACKGROUND` to a short fan recording for the shared-room variant. These checks use a disposable mock run with a generated audio source, real speech processing and muted test-window output. They cannot establish physical microphone quality, Bluetooth behavior or whether the operating system is routing sound to the intended speakers.
