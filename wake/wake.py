"""JARVIS wake word listener.

Reads raw 16 kHz mono s16le audio on stdin and prints one line per event:

    READY               model loaded, listening for "Hey Jarvis"
    WAKE                heard the wake word; now recording the request
    UTTER <wav path>    the request, ended by ~1 s of silence
    NOSPEECH            nothing said within 5 s of the wake word
    LOG <text>          diagnostics (ignored by the mod)

Silence is judged against an adaptive noise floor tracked while idle.
"""

import argparse
import glob
import os
import sys
import time
import wave
from collections import deque

import numpy as np

RATE = 16000
FRAME = 1280  # 80 ms, what openWakeWord expects per predict()
FRAME_S = FRAME / RATE


def say(line: str) -> None:
    sys.stdout.write(line + "\n")
    sys.stdout.flush()


def load_model():
    import openwakeword
    from openwakeword.model import Model

    base = os.path.join(os.path.dirname(openwakeword.__file__), "resources", "models")
    paths = sorted(glob.glob(os.path.join(base, "hey_jarvis*.onnx")))
    try:  # openWakeWord 0.6+
        if not paths:
            from openwakeword import utils

            utils.download_models(model_names=["hey_jarvis"])
            paths = sorted(glob.glob(os.path.join(base, "hey_jarvis*.onnx")))
        return Model(wakeword_models=paths or ["hey_jarvis"], inference_framework="onnx")
    except TypeError:  # openWakeWord 0.4/0.5 (the release that installs on Python 3.12)
        if not paths:
            raise SystemExit("hey_jarvis model not found in " + base)
        return Model(wakeword_model_paths=paths)


def rms(frame: np.ndarray) -> float:
    return float(np.sqrt(np.mean(frame.astype(np.float32) ** 2))) if frame.size else 0.0


def write_wav(path: str, frames: list) -> None:
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(b"".join(f.tobytes() for f in frames))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--threshold", type=float, default=0.5)
    ap.add_argument("--out", default=os.path.expanduser("~/.jarvis/rec"))
    ap.add_argument("--silence", type=float, default=1.0, help="seconds of quiet that end a request")
    ap.add_argument("--wait", type=float, default=5.0, help="seconds to start speaking after WAKE")
    ap.add_argument("--max", type=float, default=30.0, help="longest request in seconds")
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)

    model = load_model()
    say("READY")

    floor = 300.0  # adaptive noise floor (RMS), tracked while idle
    recent = deque(maxlen=int(3 / FRAME_S))  # 3 s of idle levels
    state = "listen"
    frames: list = []
    started = False
    quiet = 0
    since_wake = 0
    cooldown = 0
    stdin = sys.stdin.buffer

    while True:
        raw = stdin.read(FRAME * 2)
        if len(raw) < FRAME * 2:
            break
        frame = np.frombuffer(raw, dtype=np.int16)
        level = rms(frame)

        if state == "listen":
            recent.append(level)
            # A low percentile ignores speech bursts, so the floor follows the room.
            floor = max(60.0, float(np.percentile(recent, 20)))
            scores = model.predict(frame)
            score = max(scores.values()) if scores else 0.0
            if cooldown > 0:
                cooldown -= 1
            elif score >= args.threshold:
                say("WAKE")
                say(f"LOG score={score:.2f} floor={floor:.0f}")
                state, frames, started, quiet, since_wake = "record", [], False, 0, 0
            continue

        # Recording the request after WAKE.
        since_wake += 1
        frames.append(frame)
        if since_wake * FRAME_S < 0.35:
            continue  # the tail of "Jarvis" and the chime
        speech_level = max(floor * 3.0, floor + 250.0)
        if level >= speech_level:
            started, quiet = True, 0
        elif started:
            quiet += 1

        done = False
        if not started and since_wake * FRAME_S >= args.wait:
            say("NOSPEECH")
            done = True
        elif started and quiet * FRAME_S >= args.silence:
            path = os.path.join(args.out, f"wake-{int(time.time() * 1000)}.wav")
            write_wav(path, frames[int(0.35 / FRAME_S):])
            say(f"UTTER {path}")
            done = True
        elif since_wake * FRAME_S >= args.max:
            path = os.path.join(args.out, f"wake-{int(time.time() * 1000)}.wav")
            write_wav(path, frames[int(0.35 / FRAME_S):])
            say(f"UTTER {path}")
            done = True

        if done:
            state, frames = "listen", []
            model.reset()
            cooldown = int(1.0 / FRAME_S)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
