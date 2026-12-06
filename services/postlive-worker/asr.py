"""CPU-only full-recording ASR. Input is a server-generated manifest on stdin."""
import hashlib
import json
import os
import re
import sys
from pathlib import Path
from typing import Iterator

def emit(value: dict) -> None:
    print(json.dumps(value, ensure_ascii=False), flush=True)

def groups(chunks: list[dict], root: Path) -> Iterator[tuple[float, float, bytes]]:
    block = bytearray()
    start = None
    end = None
    for chunk in chunks:
        path = (root / chunk["recording"] / (str(chunk["seq"]) + ".pcm")).resolve()
        if not path.is_relative_to(root):
            raise ValueError("invalid_audio_path")
        raw = path.read_bytes()
        if len(raw) != chunk["samples"] * 2 or hashlib.sha256(raw).hexdigest() != chunk["sha256"]:
            raise ValueError("audio_integrity")
        at = float(chunk["start_ms"])
        if block and (abs(at - end) > 2 or len(block) + len(raw) > 16000 * 2 * 60):
            yield start, end, bytes(block)
            # Chunks remain independent across gaps. Never delete silence from the timeline.
            block = bytearray()
            start = None
        if start is None:
            start = at
        block.extend(raw)
        end = at + chunk["samples"] / 16
    if block:
        yield start, end, bytes(block)


def vosk_main(request: dict, root: Path, model_path: Path) -> None:
    from vosk import Model, KaldiRecognizer, SetLogLevel
    SetLogLevel(-1)
    model = Model(str(model_path))
    recognizer = None
    origin = 0
    previous_end = None
    processed = 0

    def publish(raw: str, audio_end: float) -> None:
        result = json.loads(raw)
        words = result.get("result", [])
        if not words:
            return
        content = re.sub(r"(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])", "", result.get("text", "")).strip()
        if not content:
            return
        times = [{"start": round(origin + w["start"] * 1000),
                  "end": round(origin + w["end"] * 1000),
                  "word": w["word"]} for w in words]
        # Vosk estimates on 30 ms frames. At EOF its last frame can straddle
        # the last PCM sample. Only trim that frame, never bridge a recording gap.
        limit = round(audio_end)
        if limit < times[-1]["end"] <= limit + 30:
            times = [w for w in times if w["start"] < limit]
            if not times:
                return
            for word in times:
                word["end"] = min(word["end"], limit)
            if len(times) != len(words):
                content = re.sub(r"(?<=[㐀-鿿])\s+(?=[㐀-鿿])", "",
                                 " ".join(w["word"] for w in times)).strip()
        emit({"type": "segment",
              "start_ms": times[0]["start"], "end_ms": times[-1]["end"],
              "text": content, "words": times,
              "quality": {"unclear": sum(w.get("conf", 0) for w in words)/len(words) < 0.6,
                          "timestamp": "estimated", "engine": "vosk"}})

    for chunk in request["chunks"]:
        path = (root / chunk["recording"] / (str(chunk["seq"]) + ".pcm")).resolve()
        if not path.is_relative_to(root):
            raise ValueError("invalid_audio_path")
        raw = path.read_bytes()
        if len(raw) != chunk["samples"]*2 or hashlib.sha256(raw).hexdigest() != chunk["sha256"]:
            raise ValueError("audio_integrity")
        at = float(chunk["start_ms"])
        if recognizer is None or abs(at - previous_end) > 2:
            if recognizer is not None:
                publish(recognizer.FinalResult(), previous_end)
            origin = at
            recognizer = KaldiRecognizer(model, 16000)
            recognizer.SetWords(True)
        for offset in range(0, len(raw), 8000):
            if recognizer.AcceptWaveform(raw[offset:offset+8000]):
                publish(recognizer.Result(), at + min(offset + 8000, len(raw)) / 32)
        previous_end = at + chunk["samples"]/16
        processed += len(raw)/32
        emit({"type": "progress", "processedMs": round(processed)})
    if recognizer is not None:
        publish(recognizer.FinalResult(), previous_end)
    emit({"type": "complete", "processedMs": round(processed)})


def main() -> None:
    request = json.load(sys.stdin)
    root = Path(os.environ["TIDE_POSTLIVE_DATA"]).resolve()
    model_path = Path(os.environ["TIDE_ASR_MODEL"]).resolve()
    if os.environ.get("TIDE_ASR_ENGINE") == "vosk":
        return vosk_main(request, root, model_path)
    import numpy as np
    from faster_whisper import WhisperModel
    if not (model_path / "model.bin").is_file():
        raise ValueError("asr_model_not_installed")
    model = WhisperModel(str(model_path), device="cpu", compute_type="int8",
                         cpu_threads=int(os.environ.get("TIDE_ASR_THREADS", "4")),
                         num_workers=1, local_files_only=True)
    done = 0
    for start, end, raw in groups(request["chunks"], root):
        audio = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
        segments, _ = model.transcribe(audio, language=request.get("language", "zh"),
                                      beam_size=3, word_timestamps=True, vad_filter=True,
                                      condition_on_previous_text=False)
        for segment in segments:
            content = re.sub(r"(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])", "", segment.text).strip()
            if not content:
                continue
            left = max(start, start + segment.start * 1000)
            right = min(end, start + segment.end * 1000)
            if right <= left:
                continue
            words = [{"start": round(start + w.start * 1000),
                      "end": round(start + w.end * 1000), "word": w.word}
                     for w in (segment.words or [])]
            emit({"type": "segment", "start_ms": round(left), "end_ms": round(right),
                  "text": content, "words": words,
                  "quality": {"unclear": segment.avg_logprob < -1,
                              "timestamp": "estimated", "engine": "faster-whisper"}})
        done += len(raw) / 32
        emit({"type": "progress", "processedMs": round(done)})
    emit({"type": "complete", "processedMs": round(done)})

if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # No source text, credentials or filesystem paths in routine logs.
        emit({"type": "error", "code": type(error).__name__})
        sys.exit(1)
