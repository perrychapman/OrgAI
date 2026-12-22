"""Prepare or verify the optional Windows Studio pack from trusted local files."""
import argparse
import hashlib
from importlib.metadata import version
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys


def check(path, digest):
    if not path.is_file() or path.is_symlink() or path.is_junction():
        raise ValueError(f"Expected a regular file at {path}")
    with path.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != digest:
            raise ValueError(f"Unexpected file at {path}")


def offline(event, _):
    if event in {"socket.connect", "socket.bind", "socket.getaddrinfo"}:
        raise RuntimeError("Studio verification is offline.")


def verify_packages(pack, requirements):
    sys.addaudithook(offline)
    sys.path.append(str(pack / "packages"))
    checks = requirements.read_text("utf8").splitlines() + ["faster-qwen3-tts==0.3.2"]
    for item in checks:
        package, expected = item.split("==")
        if version(package) != expected:
            raise RuntimeError(f"Unexpected version of {package}")
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_IMPLICIT_TOKEN="1")
    import torch
    from faster_qwen3_tts import FasterQwen3TTS

    if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported():
        raise RuntimeError("Studio needs a compatible CUDA GPU.")
    print("Studio runtime verified on", torch.cuda.get_device_name(0))


def cache_imports(pack):
    # The interactive worker uses -I -B -S. Compile only already imported
    # package files with checked source hashes so future startups can read
    # them without changing system Python or writing on each launch.
    import importlib.util
    import py_compile
    from qwen_tts.inference.qwen3_tts_model import VoiceClonePromptItem
    from faster_qwen3_tts.talker_graph import TalkerGraph
    from faster_qwen3_tts.predictor_graph import PredictorGraph
    packages = (pack / "packages").resolve(strict=True)
    paths = {Path(path) for mod in list(sys.modules.values())
             if (path := getattr(mod, "__file__", None)) and path.endswith(".py")}
    count = 0
    for file in sorted(paths):
        if not file.is_relative_to(packages) or not file.resolve().is_relative_to(packages):
            continue
        target = Path(importlib.util.cache_from_source(str(file)))
        if not target.resolve().is_relative_to(packages) or target.is_symlink():
            raise ValueError("Unexpected Studio cache path.")
        py_compile.compile(str(file), cfile=str(target), doraise=True,
                           invalidation_mode=py_compile.PycInvalidationMode.CHECKED_HASH)
        count += 1
    print("Prepared Studio import cache for", count, "modules.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--verify-only", action="store_true", help="check an existing pack")
    action.add_argument("--cache-imports", action="store_true", help="verify an existing pack and cache its imports")
    parser.add_argument("--model", type=Path, help="verified Qwen3-TTS 12Hz 1.7B Base directory")
    parser.add_argument("--wheel", type=Path, help="faster-qwen3-tts 0.3.2 wheel")
    args = parser.parse_args()
    if sys.platform != "win32" or not sys.flags.isolated or not sys.flags.no_site:
        parser.error("Run with the Windows Python 3.12 interpreter and -I -B -S.")
    python = Path(Path(os.environ["SystemRoot"]).anchor) / "Python312/python.exe"
    if Path(sys.executable) != python:
        parser.error(f"Use {python}")
    check(python, "4d6f5f81a4bca11191c4c7c6b43632694d0a4ce74e068619d8fdc161d469859a")
    root = Path(__file__).resolve().parents[2]
    requirements = root / "scripts/voice-studio/requirements.txt"
    assets = json.loads((root / "src/main/voice/studioModel.json").read_text("utf8"))
    pack = Path(os.environ["LOCALAPPDATA"]) / "OrgAI-Voice/Studio-v2"
    if not pack.is_absolute() or any(p.is_symlink() or p.is_junction() for p in (pack, pack.parent)):
        raise ValueError("Studio needs an ordinary local directory.")
    if not args.verify_only and not args.cache_imports:
        if not args.model or not args.wheel:
            parser.error("Supply --model and --wheel to prepare an offline pack.")
        if pack.exists():
            raise FileExistsError(f"Studio already exists at {pack}. Use --verify-only to check it.")
        if args.wheel.name != "faster_qwen3_tts-0.3.2-py3-none-any.whl":
            raise ValueError("Expected the pinned Studio accelerator wheel.")
        check(args.wheel, "b17b2839d56cb178f5c382d85214ae62852b5728830bfeda066e6a15c832a364")
        for item in assets:
            check(args.model / item["path"], item["sha256"])
        uv = shutil.which("uv.exe")
        if not uv:
            raise RuntimeError("The local uv package manager is required for preparation.")
        pack.mkdir(parents=True)
        subprocess.run([
            uv, "pip", "install", "--offline", "--no-deps", "--torch-backend", "cu128",
            "--python", python, "--target", pack / "packages", "-r", requirements, args.wheel.resolve()
        ], check=True)
        for item in assets:
            target = pack / "model" / item["path"]
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(args.model / item["path"], target)
    for item in assets:
        check(pack / "model" / item["path"], item["sha256"])
    verify_packages(pack, requirements)
    if not args.verify_only:
        cache_imports(pack)
    marker = pack / "READY"
    if not args.verify_only and not args.cache_imports:
        marker.write_text("qwen-base-1.7b-v2", "utf8")
    if marker.read_text("utf8").strip() != "qwen-base-1.7b-v2":
        raise RuntimeError("Studio registration is incomplete.")
    print(pack)


if __name__ == "__main__":
    main()
