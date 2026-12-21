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
sys.path.append(str(pack / "packages"))
jobs = queue.Queue(maxsize=2)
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


# Check the weights while importing the local runtime. Generation cannot start
# until both finish, including after a restart from idle.
with ThreadPoolExecutor(max_workers=1) as pool:
    checked = pool.submit(verify_model)
    import numpy as np
    import torch
    from faster_qwen3_tts import FasterQwen3TTS
    if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported():
        raise RuntimeError("Studio needs a compatible CUDA GPU.")
    checked.result()

model = FasterQwen3TTS.from_pretrained(
    str(model_dir), device="cuda", dtype=torch.bfloat16, attn_implementation="sdpa",
    max_seq_len=1024, local_files_only=True
)
model.warmup()
voices = {400: "aiden", 401: "ryan", 402: "sohee", 403: "vivian"}


def render(job):
    torch.manual_seed(24607)
    tempo = "steady, fairly brisk"
    delivery = job["delivery"]
    if delivery == "expressive":
        style = ("Conversational American English. Sound friendly and focused. "
                 f"Keep a {tempo} conversational pace. Take a short beat between "
                 "thoughts, and let the question rise naturally.")
    elif delivery == "steady":
        style = f"Plain American English, a {tempo} pace. Even, calm and clear."
    else:
        style = f"Speak conversational American English to one person at a {tempo} pace. Warm and matter of fact."
    speech = job["text"]
    limit = min(700, max(62, len(speech) * 2 + 20))
    chunks = model.generate_custom_voice_streaming(
        text=speech, language="English", speaker=voices[job["speaker"]],
        instruct=style, temperature=.73, top_k=40, top_p=.94,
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


# Prime the codec as well as the talker. No recorded audio or user text.
warm = render({"id": 0, "speaker": 400, "text": "Hello.", "delivery": "expressive"})
next(warm)
warm.close()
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
    except Exception:
        # Do not forward model exceptions or text to logs or other windows.
        emit("failed", current)
