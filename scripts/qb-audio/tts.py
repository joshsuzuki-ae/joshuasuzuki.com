#!/usr/bin/env python3
"""Render every coach and QB line with Kokoro-82M (Apache-2.0), on the CPU.

    node scripts/qb-audio/phrases.mjs > WORK/phrases.json
    python3 scripts/qb-audio/tts.py WORK

Writes WORK/raw/<id>.wav (24 kHz mono). Clips that already exist are kept, so
a rerun only renders new lines. Also renders the crowd voices build.py layers
into chants and roars (WORK/crowdvox/).
"""
import json
import os
import sys

import numpy as np
import soundfile as sf
from kokoro import KPipeline

SR = 24000
# Voice blends average Kokoro's style vectors: no real person's voice.
VOICES = {
    "coach": ("am_michael,am_onyx", 1.12),
    "qb": ("am_fenrir", 1.08),
    "relay": ("am_fenrir", 1.12),
}
CROWD_VOICES = [
    "am_michael", "am_fenrir", "am_puck", "am_onyx", "am_adam", "am_echo", "am_eric", "am_liam", "am_santa",
    "bm_george", "bm_lewis", "bm_daniel", "bm_fable",
    "af_heart", "af_bella", "af_nicole", "af_sarah", "af_sky", "af_kore", "af_aoede", "af_jessica", "af_nova", "af_river",
    "bf_emma", "bf_isabella", "bf_alice", "bf_lily",
]
CROWD_LINES = {
    "defense": "Dee! Fense!",
    "yeah": "Yeah!",
    "woo": "Woooo!",
    "letsgo": "Let's go!",
    "ohh": "Ohhh!",
    "no": "Nooo!",
    "boo": "Booo!",
    "come": "Come on!",
}


PUNCT = set(",.!?;:…—-")


def words(tokens):
    return [t for t in tokens if t.text and not set(t.text) <= PUNCT]


def render(pipe, text, voice, speed):
    parts = [audio.numpy() if hasattr(audio, "numpy") else audio for _, _, audio in pipe(text, voice=voice, speed=speed)]
    return np.concatenate(parts) if parts else np.zeros(1, dtype=np.float32)


def render_line(pipe, p, voice, speed):
    """Standalone lines end on the last word: Kokoro tends to add a vowel-like
    tail after an utterance-final consonant ("Hut" -> "Hut-uh"). Carrier lines
    keep only the `say` words, cut at the pauses around them."""
    say = p.get("say")
    text = p["pre"] + say + p["post"] if say else p["text"]
    results = list(pipe(text, voice=voice, speed=speed))
    if not say:
        out = []
        for r in results:
            a = r.audio.numpy()
            w = [t for t in words(r.tokens) if t.end_ts is not None]
            end = int((w[-1].end_ts + 0.07) * SR) if w else len(a)
            out.append(a[:end])
        return fade(np.concatenate(out))
    if len(results) != 1:
        raise SystemExit(f"{p['id']}: carrier split into {len(results)} chunks")
    r = results[0]
    a = r.audio.numpy()
    w = words(r.tokens)
    k = len(words(list(pipe.g2p(p["pre"])[1]))) if p["pre"].strip() else 0
    n = len(words(list(pipe.g2p(say)[1])))
    target = w[k:k + n]
    before = w[k - 1] if k > 0 else None
    after = w[k + n] if k + n < len(w) else None
    start = target[0].start_ts - 0.012
    if before is not None:
        start = max(start, before.end_ts + 0.015)
    end = target[-1].end_ts + 0.05
    if after is not None:
        end = min(end, after.start_ts)
    return fade(a[max(0, int(start * SR)):int(end * SR)])


def fade(a, ms=6):
    n = int(SR * ms / 1000)
    a = a.copy()
    if len(a) > 2 * n:
        a[:n] *= np.linspace(0, 1, n)
        a[-n:] *= np.linspace(1, 0, n)
    return a


def main():
    work = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser("~/qbtts")
    phrases = [p for p in json.load(open(os.path.join(work, "phrases.json"))) if "alias" not in p]
    pipe = KPipeline(lang_code="a", repo_id="hexgrad/Kokoro-82M")
    raw = os.path.join(work, "raw")
    os.makedirs(raw, exist_ok=True)
    meta_path = os.path.join(raw, "_texts.json")
    texts = json.load(open(meta_path)) if os.path.exists(meta_path) else {}
    done = 0
    for p in phrases:
        voice, speed = VOICES[p["voice"]]
        key = f"{voice}|{speed}|{json.dumps(p, sort_keys=True)}"
        dest = os.path.join(raw, p["id"] + ".wav")
        if os.path.exists(dest) and texts.get(p["id"]) == key:
            continue
        sf.write(dest, render_line(pipe, p, voice, speed), SR)
        texts[p["id"]] = key
        done += 1
    json.dump(texts, open(meta_path, "w"), indent=0)
    print(f"rendered {done} voice clips")

    vox = os.path.join(work, "crowdvox")
    os.makedirs(vox, exist_ok=True)
    n = 0
    for line, text in CROWD_LINES.items():
        for v in CROWD_VOICES:
            dest = os.path.join(vox, f"{line}.{v}.wav")
            if os.path.exists(dest):
                continue
            pipe_v = pipe if v[0] == "a" else british(work)
            sf.write(dest, render(pipe_v, text, v, 1.0), SR)
            n += 1
    print(f"rendered {n} crowd voice clips")


_brit = None


def british(work):
    global _brit
    if _brit is None:
        _brit = KPipeline(lang_code="b", repo_id="hexgrad/Kokoro-82M")
    return _brit


if __name__ == "__main__":
    main()
