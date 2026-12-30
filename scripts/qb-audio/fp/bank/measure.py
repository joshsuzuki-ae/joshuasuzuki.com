#!/usr/bin/env python3
"""Measure every clip of a built bank, decoded from the MP3s.

    python3 measure.py --bank OUT_DIR [--json report.json]
"""
import argparse
import json
import os

import numpy as np

import dsp


def read(bank):
    with open(os.path.join(bank, "bank.json")) as f:
        m = json.load(f)
    audio = {}
    for name, s in m["sprites"].items():
        x = dsp.load(os.path.join(bank, s["url"]), s["sr"])
        shift = np.argmax(np.abs(x[: int(0.6 * s["sr"])]) > 0.25) / s["sr"] - s["marker"]
        audio[name] = (x, s["sr"], shift if abs(shift) > 0.002 else 0.0)
    for cid, c in m["clips"].items():
        x, sr, shift = audio[c["sprite"]]
        a = int(round((c["s"] + shift) * sr))
        yield cid, c, x[a: a + int(round(c["d"] * sr))], sr


def seam(x, sr):
    """Level jump across the loop point and the step between the edge samples,
    each relative to what happens inside the loop."""
    w = int(0.25 * sr)
    jump = abs(dsp.db(dsp.rms(x[-w:])) - dsp.db(dsp.rms(x[:w])))
    lv = np.array([dsp.db(dsp.rms(x[i: i + w])) for i in range(0, len(x) - w, w)])
    inner = np.percentile(np.abs(np.diff(lv)), 95)
    step = abs(x[0] - x[-1])
    typical = np.percentile(np.abs(np.diff(x)), 99)
    return float(jump), float(inner), float(step / (typical + 1e-12))


def measure(c, x, sr):
    r = {"d": c["d"], "tp": dsp.true_peak(x), "dc": float(x.mean()), "centroid": dsp.centroid(x, sr),
         "loss250": dsp.hp_loss(x, sr)}
    if c.get("loop"):
        r["lufs"] = dsp.integrated(x, sr)
        r["seam_db"], r["inner_db"], r["seam_step"] = seam(x, sr)
    else:
        r["lufs"] = dsp.max_loudness(x, sr)
        r["hit"] = c["hit"]
        pk = np.abs(x).max() + 1e-12
        r["edge"] = float(dsp.db(max(np.abs(x[: int(0.0005 * sr)]).max(), np.abs(x[-int(0.003 * sr):]).max()) / pk))
        if c["sprite"] == "stadium":
            r["short"] = dsp.max_loudness(x, sr, 3.0)
    return {k: round(v, 5 if k == "dc" else 2) if k != "hit" else v for k, v in r.items()}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bank", required=True)
    ap.add_argument("--json")
    a = ap.parse_args()
    res = {cid: measure(c, x, sr) for cid, c, x, sr in read(a.bank)}
    for cid, r in res.items():
        extra = (f"seam {r['seam_db']:.1f}dB (inner p95 {r['inner_db']:.1f}) step {r['seam_step']:.2f}" if "seam_db" in r
                 else f"hit {r['hit'] * 1000:.0f}ms edge {r['edge']:.0f}dB")
        print(f"{cid:18} {r['d']:6.2f}s {r['lufs']:6.1f} LUFS {r['tp']:5.1f} dBTP loss250 {r['loss250']:4.1f} c{r['centroid']:6.0f} {extra}")
    if a.json:
        with open(a.json, "w") as f:
            json.dump(res, f, indent=1)


if __name__ == "__main__":
    main()
