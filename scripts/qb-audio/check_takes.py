#!/usr/bin/env python3
"""Transcribe rendered voice clips with Whisper and report which ones say
what they should. Build-time only (faster-whisper, MIT); nothing ships.

    pip install faster-whisper
    python3 scripts/qb-audio/check_takes.py WORK --only '^q\\.code\\.'

Reads WORK/phrases.json for the expected words and WORK/<voices>/<id>.wav for
the takes (tier takes "<id>@1" and "<id>@2" are checked against their base
line). Writes WORK/check-<voices>.json: per clip the expected and heard text,
the length and whether it matched, and per base line whether every take did
("clean"). Single letters are skipped: Whisper can't hear them alone.

A match compares letters only, with numbers spelled out and a few
equivalences a QB call can't tell apart ("Mike"/"mic", "'s"/"is"). Read the
mismatches: most are homophones in isolation ("Four" heard as "for"), and
the real faults are clipped or bled takes ("Sixty" heard as "six").
"""
import argparse
import glob
import json
import os
import re

import numpy as np
import soundfile as sf
from faster_whisper import WhisperModel

ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
SAME = [(r"\bmic\b", "mike"), (r"'s\b", " is"), (r"\bok\b", "okay")]


def spell(n):
    n = int(n)
    if n >= 100:
        return " ".join(spell(d) for d in str(n))
    return ONES[n] if n < 20 else TENS[n // 10] + (ONES[n % 10] if n % 10 else "")


def norm(text):
    t = text.lower().replace("-", " ")
    for a, b in SAME:
        t = re.sub(a, b, t)
    t = re.sub(r"\d+", lambda m: spell(m.group()), t)
    return re.sub(r"[^a-z]", "", t)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("work", nargs="?", default=os.path.expanduser("~/qbtts"))
    ap.add_argument("--voices", default="raw-grok")
    ap.add_argument("--only", help="regex of clip ids to check")
    ap.add_argument("--model", default="small.en")
    ap.add_argument("--out", help="report path (default WORK/check-<voices>.json); for parallel runs")
    args = ap.parse_args()
    phrases = {p["id"]: p for p in json.load(open(os.path.join(args.work, "phrases.json")))}
    model = WhisperModel(args.model, device="cpu", compute_type="int8", cpu_threads=2)
    report, clean = {}, {}
    for path in sorted(glob.glob(os.path.join(args.work, args.voices, "*.wav"))):
        cid = os.path.basename(path)[:-4]
        base = cid.split("@")[0]
        if base not in phrases or "alias" in phrases[base] or (args.only and not re.search(args.only, cid)):
            continue
        p = phrases[base]
        expected = p.get("say") or p["text"]
        a, sr = sf.read(path, dtype="float32")
        a16 = np.interp(np.arange(0, len(a), sr / 16000), np.arange(len(a)), a).astype("float32")
        pad = np.zeros(4000, "float32")
        segs, _ = model.transcribe(np.concatenate([pad, a16, pad]), language="en", beam_size=5)
        heard = " ".join(s.text for s in segs).strip()
        skip = len(norm(expected)) <= 2
        ok = skip or norm(heard) == norm(expected)
        report[cid] = {"expected": expected, "heard": heard, "seconds": round(len(a) / sr, 2), "ok": ok}
        clean[base] = clean.get(base, True) and ok
        if not ok:
            print(f"{cid:34} {len(a) / sr:5.2f}s  {expected!r} heard {heard!r}")
    out = args.out or os.path.join(args.work, f"check-{args.voices}.json")
    with open(out, "w") as f:
        json.dump({"clips": report, "clean": clean}, f, indent=1)
    bad = sum(1 for r in report.values() if not r["ok"])
    print(f"{len(report)} takes, {bad} mismatched; {sum(clean.values())}/{len(clean)} lines clean in every take -> {out}")


if __name__ == "__main__":
    main()
