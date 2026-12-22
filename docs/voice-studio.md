# Studio v2 voice guide

Open **Voice Assistant → Voice preferences → Voice & audio** and click the speaker's name. **Short sample** is a quick introduction. Select **Long reply → Preview voice** to hear a complete three-paragraph answer. Paste up to 2,000 characters of your own text. You can stop, choose a different voice and compare the same passage. The preview never opens the microphone.

With a local Studio v2 pack, the picker offers six voices. New profiles start with Jasper. A saved available voice stays selected. **Choose a voice** appears when a previously saved speaker is unavailable. The choice is explicit so the narrator cannot silently change after a restart. A machine without the optional pack shows six CPU voices instead.

| Voice | Speaker | Accent | Character |
| --- | --- | --- | --- |
| Jasper | Male | American | Low and measured |
| Aiden | Male | American | Bright and conversational |
| Daniel | Male | British | Warm and composed |
| Eva | Female | American | Lively and friendly |
| Sohee | Female | American | Soft and thoughtful |
| Isabella | Female | British | Clear and relaxed |

Choose a voice by its name and shape. Jasper has amber contours, Aiden has blue orbits and Daniel has cyan waves. Eva has a coral bloom, Sohee has a jade spiral and Isabella has violet loops. The shape responds to your microphone and spoken replies. It also identifies the speaker with motion paused.

## Apple silicon

Use the **arm64** build of OrgAI on macOS 14 or newer. The app includes six built-in voices and English speech recognition. Studio also needs an Apple GPU with Metal support. A virtual Mac without that support keeps the six built-in voices. To use the same six Studio profiles as Windows, open **Voice Assistant → Voice preferences → Voice & audio → Studio for Apple silicon**. Choose **Download** and allow about 4.5 GB of free space. OrgAI checks the two model files before activating them. Choose a speaker and try **Long reply**, then start a conversation. The first use of the microphone requires permission from macOS.

Studio uses the app's native arm64 helper, the [qwentts.cpp engine](https://github.com/ServeurpersoCom/qwentts.cpp/tree/6fae92914045cd83364d2845ceaa0f7969727319) and [Qwen3-TTS 1.7B Base BF16 weights](https://huggingface.co/Serveurperso/Qwen3-TTS-GGUF). Speech is generated on the Mac. You can cancel a download or remove the pack in the same pane. The app keeps its bundled voices. No Python environment, separate voice service or API key is required.

Answer permission requests and questions on the card. Voice Assistant can tell you a decision is pending without speaking its contents. Your microphone stays active for local controls, and the conversation resumes after the last card closes and you pause. Stopping the mic remains final until you start it again.

## Getting started sooner

In **Voice & audio**, choose **Startup options** beside the preview to set when Voice Assistant prepares live speech. All three options leave the microphone off. A loaded model uses about 4–5 GB of GPU memory.

- **When I open New run** is the default. Opening a supported draft starts one background load. If you stay in text, the model unloads after four idle minutes.
- **Only when I use voice** waits for a voice surface or a playback request.
- **Keep Studio ready** loads the model when OrgAI opens and keeps it in GPU memory while the app is open. Existing startup opt-ins carry over.

The greeting and stock Expressive previews use prepared audio during startup. The long example switches to live synthesis once Studio is ready. Custom passages and changes to their pronunciation always use the live model. The selected speaker stays fixed throughout the session.

You can give an instruction immediately. With spoken progress enabled, Voice Assistant acknowledges an accepted request if Studio is still loading. An unusually slow start can get one more spoken update based on the current run. The first answer is still read when the engine is ready. If loading fails, check the GPU and reopen Voice preferences. Muted sessions can keep listening.

## How the voice stays consistent

[ChatGPT Voice](https://help.openai.com/en/articles/20001274-chatgpt-voice) can use a [full-duplex voice model](https://openai.com/index/introducing-gpt-live/) to carry a conversation while other models work. OrgAI uses local speech recognition, the current run and a local audio generator. The microphone and playback can overlap, but the run still receives text. The local voices do not use ChatGPT's audio models or imitate its specific speakers.

- The [Qwen3-TTS Base model](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base) receives the same fixed speaker features, audio tokens and transcript for each paragraph. Timbre, reference timing and pronunciation cues stay available even after an interruption. The profiles in `build/studio-voices.safetensors` derive from synthetic performances. Jasper, Aiden, Eva and Sohee use [VoiceDesign](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign) and [CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice). Daniel and Isabella use synthetic British English performances from the bundled [Kokoro v1 voices](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md). User recordings are never used for voice matching or personalization.
- The app feeds related sentences together. Long text breaks at paragraphs and sentence or clause boundaries. At ordinary speed the waveform retains its original pitch. Other speeds use [waveform similarity overlap-add](https://www.mdpi.com/2076-3417/6/2/57) continuously across packets within a phrase. The renderer bounds excessive near-silence, keeps a short pre-roll for soft starts and applies one gradual gain adjustment per answer.
- The worker uses [faster-qwen3-tts](https://github.com/andimarafioti/faster-qwen3-tts) and returns up to 480 ms of mono 24 kHz audio at a time. It evaluates the generated opening against the selected profile before playback. Weak matches can use up to three blocks of context. Each of at most two retries uses that same speaker. Three rejected takes give an error without playing the failed take. The check covers the opening. Mid-sentence timbre, accent and prosody can still vary.
- The worker uses private pipes with offline model loading and pinned weights. It receives the requested text, speaker ID and delivery. There is no exposed voice enrollment, arbitrary model path, remote synthesis service or microphone audio in the process. Each new request replaces superseded work in the queue. Cancelling a turn stops scheduled output. Late audio is ignored. The worker exits after four minutes without activity or an open Studio surface's keepalive.
- **Talk to start** enables hands-free sending under the current run permissions. In shared spaces, **Require a name first** applies an address check to transcribed text, without identifying the speaker. When Voice Assistant cannot verify the first words of an interruption, it can ask for a fresh request verbally.

## Listening and continuity checks

The evaluation compared a three-paragraph preview and a separate 200-word, six-paragraph answer for each voice. It included short confirmations, interruptions, status lines, initials and corrections. Two offline speaker encoders, [3D-Speaker CAM++ and ERes2Net](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models), measured cosine similarity between generated passages. Additional checks compared 3.2-second windows with the other paragraphs by the same speaker. This follows the principle of [evaluating long-form audio in context](https://arxiv.org/abs/1909.03965) and [checking local changes over time](https://arxiv.org/abs/2609.16989). These measurements are diagnostic. They do not measure human preference or prove identity.

| Speaker | 200-word sample | Mean pairwise similarity | First to last | Mean similarity to other voices |
| --- | ---: | ---: | ---: | ---: |
| Jasper | 58.1 s | .844 | .845 | .185 |
| Aiden | 57.8 s | .894 | .900 | .186 |
| Daniel | 59.3 s | .907 | .910 | .094 |
| Eva | 56.9 s | .850 | .864 | .237 |
| Sohee | 57.8 s | .885 | .901 | .269 |
| Isabella | 60.5 s | .913 | .910 | .251 |

Across the six minute-long readings, both encoders matched every 3.2-second window to its intended voice. That is 168 overlapping windows per encoder, sampled every two seconds. The comparison used separate run-update and initials readings as references for each of the six speakers.

All 36 generated paragraphs were checked with a separate local Whisper Small.en recognizer. After normalizing punctuation, case and “forty” versus “40”, 35 paragraphs matched the intended words. One Sohee reading was recognized as “bill” for “build.” All 102 shipped Studio clips, including the six long previews, matched their intended wording under the same check. No physical microphone or human listening panel was used. Check the transcript for exact figures and important decisions.

The local Windows RTX 3060 (12 GB VRAM) generated the 36 paragraphs at an average 0.59 seconds per second of audio. The median time to the first packet was 389 ms, and the 95th percentile was 501 ms. These exclude loading, microphone pauses, recognition, the run provider and output buffering. Checks on uncertain openings sometimes require a longer wait.

On this machine a fresh worker took 22.8 seconds in the original trial. The final loader started in 15.3 seconds with recently used files, and bound the verified weights directly to the model. Fourteen before-and-after recordings matched sample for sample, including one short prompt and one paragraph per speaker. Reusing the loaded weights reduced the GPU memory that PyTorch held after warm-up from 7.4 GiB in an intermediate prototype to about 4.2 GiB. Memory pressure, disk activity and a first launch after a reboot can extend startup to a minute or more.

The comparative trials also included Kokoro, Pocket, [Supertonic 3](https://huggingface.co/Supertone/supertonic-3), [Chatterbox Turbo](https://huggingface.co/ResembleAI/chatterbox-turbo) and [Spero-1 adapters](https://arxiv.org/abs/2612.08475) on local Qwen Base. The Spero adapter trial used a local single-stream decoder, so it cannot establish how the complete upstream service performs. The model and profile choice prioritized clean audio, speaker consistency and streaming on this machine.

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

## Windows preparation and verification

On Windows, Studio runs on x64 with a local CUDA pack. The Setup and portable executables contain the speech client, fixed synthetic profiles, prepared clips and bundled CPU voices. They do not install Python, CUDA, GPU dependencies or Qwen weights. The optional pack lives in `%LOCALAPPDATA%\OrgAI-Voice\Studio-v2`. The host checks a pinned system CPython 3.12.10 executable, pack marker, file types and model sizes. The worker checks SHA-256 digests before using any model files. The installed Python libraries must come from a trusted local cache. Use a CUDA-capable machine compatible with torch 2.8.0+cu128.

The preparation helper uses only local inputs and an existing uv cache. It refuses to overwrite an existing pack. Use the 11 assets in `src/main/voice/studioModel.json` from [revision fd4b2543](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base/tree/fd4b254389122332181a7c3db7f27e918eec64e3), the pinned [accelerator wheel](https://pypi.org/project/faster-qwen3-tts/0.3.2/), and the exact cached requirements. Verification of an existing pack does not install anything.

```powershell
C:\Python312\python.exe -I -B -S -X utf8 scripts/voice-studio/prepare.py --model $modelDirectory --wheel $acceleratorWheel
C:\Python312\python.exe -I -B -S -X utf8 scripts/voice-studio/prepare.py --verify-only
```

New packs include a local cache of imported Python modules. For an existing pack, run `C:\Python312\python.exe -I -B -S -X utf8 scripts/voice-studio/prepare.py --cache-imports` to verify it and create the cache inside the pack. Python checks the source hash before reusing a cached module. After checking every pinned model digest, it copies the speech weights to the GPU while the remaining libraries import. The cache is optional. No system Python packages are changed.

For a development walkthrough, use the local fixture directories from [Voice verification](voice.md#verification). Place the detector under `voice-models-v1/silero-vad/silero_vad.onnx`. Set `ORGAI_VOICE_STUDIO=1` for the Studio path in `node e2e/voice-loopback.mjs`. Set `ORGAI_VOICE_BACKGROUND` to a short fan recording for the shared-room variant. These checks use a disposable mock run with a generated audio source, real speech processing and muted test-window output. They cannot establish physical microphone quality, Bluetooth behavior or whether the operating system is routing sound to the intended speakers.
