"""OrgAI's optional local Studio voices. The parent owns the private stdio pipes."""
import base64
import hashlib
import json
import os
from pathlib import Path
import queue
import sys
import threading
from concurrent.futures import ThreadPoolExecutor


def offline(event, _):
    if event in {"socket.connect", "socket.getaddrinfo", "socket.bind"}:
        raise RuntimeError("Studio synthesis is local only.")


sys.addaudithook(offline)
# Only the protocol writes to stdout. Libraries may print while importing.
out = sys.stdout.buffer
sys.stdout = sys.stderr
pack = Path(sys.argv[1])
# Recheck at launch because the desktop's availability result is cached.
for directory in (pack.parent, pack, pack / "packages", pack / "model", pack / "model" / "speech_tokenizer"):
    if directory.is_symlink() or directory.is_junction() or not directory.is_dir():
        raise RuntimeError("Unexpected Studio directory.")
sys.path.append(str(pack / "packages"))
jobs = queue.Queue(maxsize=1)
latest = 0


def emit(kind, job=0, data=None):
    line = json.dumps([kind, job, data], separators=(",", ":"))
    out.write(line.encode("ascii") + b"\n")
    out.flush()


def read_commands():
    global latest
    try:
        while True:
            line = sys.stdin.buffer.readline(8193)
            if not line or len(line) > 8192:
                break
            request = json.loads(line)
            number = request["id"]
            if request.get("cancel"):
                if number == latest:
                    latest = 0
            else:
                latest = number
                # A fast sequence of Stop / Preview can arrive while the GPU is
                # finishing a cancelled block. Only the newest job has a listener.
                try:
                    jobs.get_nowait()
                except queue.Empty:
                    pass
                jobs.put_nowait(request)
    finally:
        # Detect parent loss even while a generation is in progress.
        os._exit(0)


model_dir = pack / "model"


def verify_model():
    for item in json.loads(sys.argv[2]):
        with (model_dir / item["path"]).open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != item["sha256"]:
                raise RuntimeError("Voice assets changed.")


# The speech checkpoint must be verified before any tensor is opened. Copy its
# tensors to the GPU while the main thread imports the model implementation.
def stage_parameters():
    checked.result()
    if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported():
        raise RuntimeError("Studio needs a compatible CUDA GPU.")
    state = {}
    with safe_open(str(model_dir / "model.safetensors"), framework="pt", device="cpu") as weights:
        for key in weights.keys():
            state[key] = weights.get_tensor(key).to("cuda", non_blocking=True)
    torch.cuda.synchronize()
    return state


with ThreadPoolExecutor(max_workers=2) as pool:
    checked = pool.submit(verify_model)
    import numpy as np
    import torch
    from safetensors import safe_open
    on_device = pool.submit(stage_parameters)
    from faster_qwen3_tts import FasterQwen3TTS
    from faster_qwen3_tts.talker_graph import TalkerGraph
    from faster_qwen3_tts.predictor_graph import PredictorGraph
    from qwen_tts.inference.qwen3_tts_tokenizer import Qwen3TTSTokenizer
    from qwen_tts.inference.qwen3_tts_model import VoiceClonePromptItem, Qwen3TTSModel
    from qwen_tts.core.models import Qwen3TTSConfig, Qwen3TTSForConditionalGeneration, Qwen3TTSProcessor
    from transformers import Qwen2TokenizerFast
    from accelerate import init_empty_weights


def assemble(state):
    # The pinned directory loader would reserve a second checkpoint-sized
    # CUDA pool. Create just the module structure and bind every verified
    # tensor in place. Keep the non-persistent rotary buffers initialized.
    cfg = Qwen3TTSConfig.from_pretrained(str(model_dir), local_files_only=True)
    options = dict(dtype=torch.bfloat16, attn_implementation="sdpa")
    with init_empty_weights(include_buffers=False):
        net = Qwen3TTSForConditionalGeneration._from_config(cfg, **options)
    net.load_state_dict(state, strict=True, assign=True)
    net.eval().to("cuda")
    codec = Qwen3TTSTokenizer.from_pretrained(
        str(model_dir / "speech_tokenizer"), device_map="cuda", local_files_only=True, **options
    )
    net.load_speech_tokenizer(codec)
    defaults = json.loads((model_dir / "generation_config.json").read_text("utf8"))
    net.load_generate_config(defaults)
    processor = Qwen3TTSProcessor(Qwen2TokenizerFast.from_pretrained(
        str(model_dir), fix_mistral_regex=True, local_files_only=True
    ))
    base = Qwen3TTSModel(model=net, processor=processor, generate_defaults=defaults)
    predictor = net.talker.code_predictor
    predict = PredictorGraph(
        predictor, predictor.model.config, cfg.talker_config.hidden_size,
        device="cuda", dtype=torch.bfloat16, do_sample=True, top_k=50, temperature=.9
    )
    talk = TalkerGraph(net.talker.model, cfg.talker_config,
                       device="cuda", dtype=torch.bfloat16, max_seq_len=1024)
    return FasterQwen3TTS(base, predict, talk, device="cuda", dtype=torch.bfloat16, max_seq_len=1024)


model = assemble(on_device.result())
del on_device
model.warmup()


# All profiles come from the fixed synthetic performances shipped with
# this build. No user audio, run data, or renderer-provided files are accepted.
def read_profiles():
    path = Path(sys.argv[3])
    with path.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != sys.argv[4]:
            raise RuntimeError("Studio profiles changed.")
    result = {}
    with safe_open(str(path), framework="pt", device="cpu") as data:
        words = data.metadata()
        for speaker in json.loads(sys.argv[5]):
            key = str(speaker)
            embeddings = data.get_tensor(key + ".speaker")
            codes = data.get_tensor(key + ".codes")
            if embeddings.shape != (2048,) or codes.ndim != 2 or codes.shape[1] != 16 or not 12 <= len(codes) <= 160:
                raise RuntimeError("Invalid Studio profile.")
            result[speaker] = [VoiceClonePromptItem(
                ref_code=codes.to("cuda", dtype=torch.long),
                ref_spk_embedding=embeddings.to("cuda", dtype=torch.bfloat16),
                x_vector_only_mode=False, icl_mode=True, ref_text=words[key],
            )]
    return result


voices = read_profiles()
profiles = torch.nn.functional.normalize(torch.stack([
    item[0].ref_spk_embedding for item in voices.values()
]).float(), dim=-1)


@torch.inference_mode()
def mismatch(samples, speaker, *, opening):
    # This sees only generated speech. These margins are specific to the
    # pinned encoder and its six synthetic reference performances.
    if len(samples) < 4800 or np.max(np.abs(samples)) < .01:
        return False
    estimate = model.model.model.extract_speaker_embedding(samples, 24000).float().flatten()
    scores = profiles @ torch.nn.functional.normalize(estimate, dim=0)
    own = scores[list(voices).index(speaker)].item()
    other = scores.max().item() - own
    if opening:
        return other > .001 or (len(samples) >= 9600 and own < .942)
    # Use extra speech to resolve a weak short vowel. A very clear margin
    # for our own profile outweighs a low absolute score on a brief sound.
    floor = .963 if len(samples) >= 32000 else .956
    return other > .002 or (len(samples) >= 22000 and own < floor and other > -.008)


class UnstableVoice(Exception):
    pass


def synthesize(job, attempt):
    # Give the talker identical reference audio tokens, timing and speaker
    # features on every paragraph. Delivery never changes the reference.
    torch.manual_seed((24607, 7301, 311)[attempt])
    temperature = {"expressive": .64, "conversational": .60, "steady": .55}[job["delivery"]]
    speech = job["text"]
    limit = min(700, max(62, len(speech) * 2 + 20))
    chunks = model.generate_voice_clone_streaming(
        text=speech, language="English", voice_clone_prompt=voices[job["speaker"]],
        non_streaming_mode=attempt != 2, temperature=temperature if not attempt else .58,
        top_k=40, top_p=.94,
        chunk_size=6, max_new_tokens=limit
    )
    try:
        total = 0
        for wave, rate, _ in chunks:
            if job["id"] != latest:
                return
            samples = np.asarray(wave, dtype="<f4").reshape(-1)
            if rate != 24000 or len(samples) > 11520 or not np.isfinite(samples).all():
                raise ValueError()
            if len(samples):
                total += len(samples)
                yield samples
        if not total or total >= (limit - 1) * 1920:
            raise ValueError()
    finally:
        chunks.close()


def render(job):
    # Keep the ordinary path to one 480 ms block. A weak opening gets more
    # context before we decide. Never release a rejected take or replay a
    # prefix after sound has started. Retries always use the same profile.
    for attempt in range(3):
        if latest != job["id"]:
            return
        stream = synthesize(job, attempt)
        try:
            held = []
            for block in stream:
                if latest != job["id"]:
                    return
                held.append(block)
                prefix = block if len(held) == 1 else np.concatenate(held)
                if not mismatch(prefix, job["speaker"], opening=len(held) == 1):
                    for accepted in held:
                        if latest != job["id"]:
                            return
                        yield accepted
                    yield from stream
                    return
                if len(held) >= 3:
                    break
        finally:
            stream.close()
    raise UnstableVoice()


# Prime the codec as well as the talker. No recorded audio or user text.
warm_voice = next(iter(voices))
warm = synthesize({"id": 0, "speaker": warm_voice, "text": "Hello.", "delivery": "expressive"}, 0)
mismatch(next(warm), warm_voice, opening=True)
warm.close()
# Release transient codec workspaces before an idle New run holds the model.
torch.cuda.empty_cache()
# Import and initialize native libraries before blocking on a Windows CRT pipe.
threading.Thread(target=read_commands, daemon=True).start()
emit("ready")
while True:
    task = jobs.get()
    current = task["id"]
    if current != latest:
        continue
    try:
        for pcm in render(task):
            emit("pcm", current, base64.b64encode(pcm.tobytes()).decode("ascii"))
        if current == latest:
            emit("done", current)
    except UnstableVoice:
        emit("unstable", current)
    except Exception:
        # Do not forward model exceptions or text to logs or other windows.
        emit("failed", current)
