#!/usr/bin/env python3
"""Builds the `reactions` pack: crowd answers cut from real stadium recordings.

    python3 scripts/qb-audio/fp/packs/reactions/build.py [--src DIR]

Each take is one recorded reaction, left as close to the recording as the
game allows: a high-pass, a gentle gain ride that sets the peak near half a
second and lets the tail die away inside the clip, and level matching.
Heavier treatment (darkening tails, added reverb, stacked layers) made the
clips read as sound effects, so there is none.
"""
import argparse
import json
import os
import sys

import numpy as np
from scipy import ndimage

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
import pack  # noqa: E402
from pack import dsp, lib  # noqa: E402

SR = 32000  # an MP3 frame here is a whole number of samples at 48 kHz
FRAME = 144 * 96000 // SR  # bytes in one frame at 96 kbps
TARGET = -17.55  # lands on -18 after encoding
CEILING = -3.0
FIN = 0.06  # fade in, seconds

# Sources (Freesound ids).
MISS, EXCITED, GOAL, WAVES = 829452, 829453, 829455, 829456  # 29,546 people in an open stadium
MISS3, MISS_B, OOH3, OOH_LONG = 237674, 237675, 237682, 237683  # near misses in another stadium
GOAL_B = 237679
FREEKICK = 196464  # a near miss from a free kick
OUTRAGE = 577098  # a large arena crowd upset at a missed call

# How far the loudest 3 s sat under the loudest moment in the old takes.
# Each tail is ridden down just far enough to carry the same energy.
BODY = {"react.td": -0.9, "react.big": -2.5, "react.cheer": -3.8, "react.ooh": -5.2, "react.groan": -4.3}


def take(key, t, d, r=1.0, hpf=90, fall=0.0):
    """`d` seconds of a recording from `t`, matched on its loudest moment.
    `fall` lets the pitch drift down by that fraction over the clip."""
    lead, n = 0.15, int(round(d * 100)) * (SR // 100)
    x = dsp.hp(lib.cut(key, SR, t, d * r * (1 + fall) + lead + 0.1, pre=lead), SR, hpf)
    x = x[int(lead * SR):]
    if fall:
        x = dsp.glide(x, r * (1 + fall / 2), r * (1 - fall / 2), n)
    elif r != 1.0:
        x = dsp.rate(x, r)
    x = dsp.fit(x, n)
    return x * dsp.undb(-20 - dsp.max_loudness(x, SR))


def level(x, win=0.3):
    """Smoothed K-weighted level in dB, one value per 10 ms."""
    return dsp.db(dsp.env(dsp.kweight(x, SR), SR, win)[:: SR // 100] + 1e-9)


def ride(x, g):
    return x * dsp.undb(np.interp(np.arange(len(x)), np.arange(len(g)) * (SR // 100), g))


def shape(x, attack, hold, depth, start=-14.0, lift=0.0, keep=0.5):
    """Ride the gain toward a swell, a hold and a fall of `depth` dB.
    A tail that dies faster by itself is left alone, or lifted by up to
    `lift` dB. `keep` is the share of the recording's own movement kept."""
    e = level(x)
    t = np.arange(len(e)) / 100
    d = len(x) / SR
    top = np.percentile(e[(t >= attack * 0.6) & (t <= max(hold, attack + 0.4))], 90)
    up = start * (1 - np.clip(t / attack, 0, 1)) ** 1.5
    down = -depth * np.clip((t - hold) / max(d - hold, 1e-3), 0, 1) ** 1.3
    g = up + down - (e - top)
    g = np.where(g < 0, g * (1 - keep), np.minimum(g, lift))
    return ride(x, ndimage.uniform_filter1d(g, 21, mode="nearest"))


def body(x):
    return dsp.max_loudness(x, SR, 3.0) - dsp.max_loudness(x, SR)


def fit_body(x, want, attack, hold, fout, **kw):
    """The longest hold and gentlest fall that bring the body near `want`."""
    best = None
    for h in (hold, hold * 0.85, hold * 0.7):
        for depth in (4, 8, 12, 16, 20, 25, 30):
            y = shape(x, attack, h, depth, **kw)
            err = abs(body(dsp.fade(y, SR, FIN, fout)) - want)
            if best is None or err < best[0] - 0.1:
                best = (err, y)
            if err < 0.3:
                return y
    return best[1]


def swell(x, depth=22.0, peak=2.5):
    """A build-up that climbs `depth` dB to `peak` seconds."""
    e = level(x, 0.35)
    t = np.arange(len(e)) / 100
    top = e[(t > peak - 0.3) & (t < peak + 0.15)].mean()
    want = -depth * (1 - np.clip(t / peak, 0, 1)) ** 1.1
    g = np.clip((want - (e - top)) * 0.7, -15, 5)
    return ride(x, ndimage.uniform_filter1d(g, 25, mode="nearest"))


def finish(x, fin=FIN, fout=0.8, hit=None):
    x = dsp.fade(x - x.mean(), SR, fin, fout)
    y, gr = dsp.normalize(x, SR, TARGET, ceiling=CEILING, max_gr=3.0, clip=False)
    y = dsp.fade(y, SR, 0.005, 0.03)
    y[0] = y[-1] = 0.0
    if hit is None:
        e = level(y, 0.2)
        lo, hi = 30, 80
        # The first moment within half a decibel of the loudest.
        seg = e[lo:hi + 1]
        hit = (lo + int(np.argmax(seg >= seg.max() - 0.5))) / 100
    return y, round(float(hit), 3), gr


# group: (attack, hold, fade out, lift), then takes of (source, start, length).
PLAN = {
    # The longest first: the decoder lines up on it.
    "react.td": ((0.4, 4.0, 1.8, 2), [(GOAL, 15.15, 8.0), (GOAL, 59.6, 7.2)]),
    "react.big": ((0.35, 1.8, 1.2, 3), [(WAVES, 109.95, 4.4), (EXCITED, 53.0, 4.2), (EXCITED, 34.45, 4.0)]),
    "react.cheer": ((0.3, 1.2, 0.8, 3), [(GOAL_B, 0.9, 2.6), (EXCITED, 22.3, 2.8)]),
    "react.ooh": ((0.3, 0.9, 0.7, 0), [(MISS_B, 3.65, 2.3), (OOH3, 6.15, 2.4), (FREEKICK, 5.85, 2.2)]),
    "react.groan": ((0.35, 1.1, 1.0, 2), [(MISS3, 36.15, 3.0), (OOH_LONG, 4.3, 3.3), (OUTRAGE, 11.25, 2.9)]),
}
RISES = [(MISS, 50.8), (EXCITED, 50.95), (MISS, 28.2)]


def build(bank):
    out = {}

    def add(group, x, **kw):
        n = sum(1 for k in out if k.rsplit(".", 1)[0] == group) + 1
        y, hit, gr = finish(x, **kw)
        c = {"x": y, "hit": hit}
        short = max(0.0, TARGET - dsp.max_loudness(y, SR))
        gain = round(short, 1) if short > 0.3 else 0
        if gain:
            c["gain"] = gain
        out[f"{group}.{n}"] = c
        print(f"{group}.{n:d}  {len(y) / SR:.1f}s hit {hit:.2f} body {body(y):.1f} limit {gr:.1f} dB")

    for group, ((attack, hold, fout, lift), takes) in PLAN.items():
        bank.group(group)
        for key, t, d in takes:
            if group == "react.groan":
                # A letdown sinks: a slight downward drift and a softer top.
                x = dsp.shelf(take(key, t, d, 0.96, fall=0.05), SR, 2000, -3, "high")
            else:
                x = take(key, t, d)
            add(group, fit_body(x, BODY[group], attack, hold, fout, lift=lift), fout=fout)

    bank.group("react.rise")
    for key, t in RISES:
        add("react.rise", swell(take(key, t, 2.8)), fin=0.1, fout=0.3, hit=2.5)
    return out


def drop_info(out=os.path.join(pack.OUT, "reactions")):
    """Remove the encoder's info frame. With it, decoders trim 1105 samples,
    which is half a sample off at 48 kHz; without it every slice lines up
    exactly and the game finds the start from the marker click."""
    mp3, index = os.path.join(out, "reactions.mp3"), os.path.join(out, "bank.json")
    with open(mp3, "rb") as f:
        b = f.read()
    if b"Info" not in b[:64] or len(b) % FRAME:
        raise SystemExit("unexpected MP3 layout")
    with open(mp3, "wb") as f:
        f.write(b[FRAME:])
    with open(index) as f:
        text = f.read()
    size = json.loads(text)["sprites"]["reactions"]["bytes"]
    with open(index, "w") as f:
        f.write(text.replace(f'"bytes": {size}', f'"bytes": {size - FRAME}', 1))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="/tmp/qb-audio-reactions")
    a = ap.parse_args()
    bank = pack.start(__file__, src=a.src)
    clips = build(bank)
    pack.write("reactions", clips, sr=SR, budget=1_300_000, encode=["-b:a", "96k"], subject="Crowd reactions",
               about="Crowd reactions recorded at real matches.")
    drop_info()


if __name__ == "__main__":
    main()
