#!/usr/bin/env python3
"""Builds the `bed` pack: the stadium's steady sound, from real stadiums.

    python3 scripts/qb-audio/fp/packs/bed/build.py [--src DIR]

Each loop mixes one stretch of a recorded stadium crowd with a stretch of
another stadium, and the two seats of a bed share no audio. A slow gain ride
removes long drifts and keeps a couple of decibels of the crowd's own
movement. A broad, circular EQ moves
each loop part of the way to one shared tone per bed, which leaves room for
voices between 2 and 4 kHz.
"""
import argparse
import json
import os
import sys

import numpy as np
from scipy import ndimage, signal

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
import pack  # noqa: E402
from pack import dsp, lib  # noqa: E402

SR = 32000  # an MP3 frame here is a whole number of samples at 48 kHz
KBPS = 80
FRAME = 144 * KBPS * 1000 // SR  # bytes in one MP3 frame
TARGET = -19.55  # lands on -20 after encoding
CEILING = -3.0
XF = 2.5  # crossfade at the loop point, seconds
JOIN = 2.0  # crossfade between joined stretches
HOP = SR // 100

# Sources (Freesound ids).
AMBIENCE, GOAL, WAVES = 829454, 829455, 829456  # 29,546 people in an open stadium in Hamburg
HEERENVEEN = 34351  # the ambience of a Dutch stadium
BRAZIL = 611816  # 60,000 people in an open stadium in Belo Horizonte
KNOCKS = (93.4, 106.7, 113.6, 121.8)  # knocks on the microphone in BRAZIL inside the stretches used

# Tone of each bed: share of the energy in each octave, in dB.
OCTAVES = [160, 350, 700, 1400, 2800, 5600, 10500]
TONE = {
    "bed.murmur": [-11.5, -5.5, -3.3, -8.0, -15.0, -26.0, -36.0],
    "bed.excite": [-16.0, -9.5, -3.0, -4.8, -13.5, -22.5, -33.0],
    "bed.roar": [-22.0, -13.5, -3.0, -4.2, -12.0, -21.5, -35.0],
}
# How far each bed moves toward that tone.
PULL = {"bed.murmur": 0.75, "bed.excite": 0.75, "bed.roar": 0.4}
EDGES = [80, 250, 500, 1000, 2000, 4000, 8000, 14000]
# Decibels between the quieter and louder moments (10th to 90th percentile).
MOVE = {"bed.murmur": 2.0, "bed.excite": 2.4, "bed.roar": 1.8}


def n_(d):
    return int(round(d * 100)) * HOP


def level(x, win, circular=False):
    """Smoothed K-weighted level in dB, one value per 10 ms."""
    k = dsp.kweight(x, SR)
    p = ndimage.uniform_filter1d(k * k, int(win * SR), mode="wrap" if circular else "nearest")
    return 10 * np.log10(np.maximum(p[::HOP], 1e-14))


def ride(x, g):
    return x * dsp.undb(np.interp(np.arange(len(x)), np.arange(len(g)) * HOP, g))


def spread(e):
    return np.percentile(e, 90) - np.percentile(e, 10)


def tame(x, over=5.0, win=0.06):
    """Pull down single claps or knocks that stick out."""
    e = dsp.env(x, SR, win)
    ref = ndimage.uniform_filter1d(e, SR, mode="nearest")
    g = np.minimum(1, (ref * dsp.undb(over)) / np.maximum(e, 1e-9)) ** 0.8
    g = ndimage.minimum_filter1d(g, int(win * SR))
    return x * ndimage.uniform_filter1d(g, int(win * SR))


def mend(x, t0):
    """Cover each knock with the crowd just before it."""
    w, back, f = int(0.7 * SR), int(0.9 * SR), int(0.1 * SR)
    m = np.ones(w)
    m[:f], m[-f:] = np.linspace(0, 1, f), np.linspace(1, 0, f)
    m *= np.pi / 2
    for k in KNOCKS:
        a = int((k - 0.1 - t0) * SR)
        if a + w <= 0 or a >= len(x):
            continue
        assert a >= back and a + w <= len(x), k
        x[a: a + w] = x[a: a + w] * np.cos(m) + x[a - back: a - back + w] * np.sin(m)
    return x


def hush(x, over=6.0, most=14.0):
    """Soften brief whistles and single shouts: narrow tones that stand out
    both from the frequencies beside them and from the seconds around them."""
    f, _, z = signal.stft(x, SR, nperseg=1024, noverlap=768)
    band = (f > 1100) & (f < 5000)
    p = ndimage.uniform_filter1d(np.abs(z[band]) ** 2, 9, axis=1)
    lv = 10 * np.log10(p + 1e-14)
    beside = ndimage.median_filter(lv, size=(21, 1), mode="nearest")
    around = ndimage.median_filter(lv[:, ::4], size=(1, 41), mode="nearest").repeat(4, 1)[:, : lv.shape[1]]
    g = np.clip(np.minimum(lv - beside, lv - around) - over, 0, most)
    g = ndimage.uniform_filter(ndimage.maximum_filter(g, (3, 7)), (3, 7))
    z[band] *= dsp.undb(-g)
    return dsp.fit(signal.istft(z, SR, nperseg=1024, noverlap=768)[1], len(x))


def cut(key, t, d):
    """`d` seconds of a recording from `t`, most of its long drift taken out."""
    lead = 0.2
    x = lib.cut(key, SR, t, d + lead + 0.1, pre=lead)
    if key == BRAZIL:
        x = mend(np.array(x, dtype=float), t - lead)
    x = dsp.fit(dsp.hp(x, SR, 100)[int(lead * SR):], n_(d))
    if key == HEERENVEEN:
        x = hush(x)
    e = level(x, min(6.0, d / 2))
    x = ride(x, np.clip(-(e - np.median(e)) * 0.7, -10, 10))
    x = tame(x)
    return x * 0.1 / dsp.rms(dsp.kweight(x, SR))


def chain(d, *segs):
    """Join stretches (key, start, length) up to length d."""
    n = n_(JOIN)
    w = np.linspace(0, np.pi / 2, n)
    out = cut(*segs[0])
    for s in segs[1:]:
        y = cut(*s)
        out = np.concatenate([out[:-n], out[-n:] * np.cos(w) + y[:n] * np.sin(w), y[n:]])
    assert len(out) >= n_(d), (len(out) / SR, d)
    return out[: n_(d)]


def tone(x, want, amount=0.75, most=6.0):
    """Move a loop's octave balance toward `want`, circularly."""
    f, p = signal.welch(x, SR, nperseg=4096)
    have = np.array([10 * np.log10(p[(f >= a) & (f < b)].sum() / p.sum() + 1e-12) for a, b in zip(EDGES, EDGES[1:])])
    g = np.clip((np.array(want) - have) * amount, -most, most)
    bins = np.fft.rfftfreq(len(x), 1 / SR)
    curve = np.interp(np.log(np.maximum(bins, 20)), np.log(OCTAVES), g)
    curve = ndimage.uniform_filter1d(curve, max(1, len(x) // SR * 40))
    return np.fft.irfft(np.fft.rfft(x) * dsp.undb(curve), len(x))


def breathe(x, want):
    """Scale the loop's movement so its spread is about `want` dB."""
    for _ in range(3):
        e = level(x, 1.0, True)
        e = e - e.mean()
        k = min(1.8, want / max(spread(e), 1e-3))
        if abs(k - 1) < 0.05:
            break
        g = np.clip(e * (k - 1), -8, 8)
        x = ride(x, ndimage.uniform_filter1d(g, 30, mode="wrap"))
    # Hold the loudest swells down a little further, so no moment jumps out.
    e = level(x, 0.4, True)
    g = np.minimum(0, (np.median(e) + want) - e) * 0.7
    return ride(x, ndimage.uniform_filter1d(g, 15, mode="wrap"))


def seam(x):
    """Turn the loop so its join falls where the level is steadiest."""
    e = level(x, 0.5, True)
    before, after = np.roll(e, 25), np.roll(e, -25)
    cost = np.abs(before - after) + 0.5 * np.abs(e - np.median(e))
    return np.roll(x, -int(np.argmin(cost)) * HOP)


def loop(group, d, lead, under, under_db=-6.0):
    full = d + XF
    a = chain(full, *lead)
    b = chain(full, *under)
    x = dsp.loopify(a + b * dsp.undb(under_db), SR, XF)
    x = tone(x, TONE[group], PULL[group])
    x = breathe(x, MOVE[group])
    x = seam(x - x.mean())
    y = x * dsp.undb(TARGET - dsp.integrated(x, SR))
    gr = max(0.0, dsp.true_peak(y) - CEILING)
    if gr > 0:
        y = dsp.circ(lambda z: dsp.limit(z, SR, CEILING), y, SR)
        y = y * dsp.undb(min(0.0, CEILING - dsp.true_peak(y)))
    return y, gr


# group: [(length, lead stretches, stretches of the other stadium, their level)]
PLAN = {
    # The longest first. 118 s in all: decoded at 32 kHz that is under 6 MB
    # more than the old 100.5 s at 24 kHz.
    "bed.murmur": [
        (29.0, [(HEERENVEEN, 237.0, 31.5)], [(WAVES, 163.0, 31.5)], -5.0),
        (24.5, [(HEERENVEEN, 200.0, 12.0), (HEERENVEEN, 12.5, 10.5), (HEERENVEEN, 183.0, 8.5)], [(WAVES, 205.0, 27.0)], -5.0),
    ],
    "bed.excite": [
        (18.5, [(AMBIENCE, 327.8, 21.0)], [(BRAZIL, 366.0, 21.0)], -6.0),
        (15.5, [(WAVES, 26.0, 18.0)], [(BRAZIL, 104.8, 18.0)], -6.0),
    ],
    "bed.roar": [
        (16.5, [(GOAL, 15.8, 12.0), (GOAL, 2.0, 9.0)], [(BRAZIL, 86.6, 15.0), (BRAZIL, 338.5, 6.0)], -1.0),
        (14.0, [(GOAL, 38.5, 11.0), (AMBIENCE, 298.5, 7.5)], [(BRAZIL, 0.8, 16.5)], -3.0),
    ],
}


def build(bank):
    out = {}
    for group, loops in PLAN.items():
        bank.group(group)
        for i, (d, lead, under, under_db) in enumerate(loops, 1):
            y, gr = loop(group, d, lead, under, under_db)
            out[f"{group}.{i}"] = {"x": y, "loop": True}
            print(f"{group}.{i}  {d:.1f}s move {spread(level(y, 1.0, True)):.1f} dB limit {gr:.1f} dB")
    return out


def drop_info(out=os.path.join(pack.OUT, "bed")):
    """Remove the encoder's info frame. With it, decoders trim 1105 samples,
    which is half a sample off at 48 kHz; without it every slice lines up
    exactly and the game finds the start from the marker click."""
    mp3, index = os.path.join(out, "bed.mp3"), os.path.join(out, "bank.json")
    with open(mp3, "rb") as f:
        b = f.read()
    if b"Info" not in b[:64] or len(b) % FRAME:
        raise SystemExit("unexpected MP3 layout")
    with open(mp3, "wb") as f:
        f.write(b[FRAME:])
    with open(index) as f:
        text = f.read()
    size = json.loads(text)["sprites"]["bed"]["bytes"]
    with open(index, "w") as f:
        f.write(text.replace(f'"bytes": {size}', f'"bytes": {size - FRAME}', 1))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="/tmp/qb-audio-bed")
    a = ap.parse_args()
    bank = pack.start(__file__, src=a.src)
    clips = build(bank)
    pack.write("bed", clips, sr=SR, budget=1_300_000, encode=["-b:a", f"{KBPS}k"], subject="Stadium crowd",
               about="The steady sound of crowds recorded at real matches.")
    drop_info()


if __name__ == "__main__":
    main()
