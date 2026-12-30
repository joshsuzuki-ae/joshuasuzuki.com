#!/usr/bin/env python3
"""Builds the ball pack (qb/fp/audio/ball/): kicks, punts and bounces.

    python3 scripts/qb-audio/fp/packs/ball/build.py [--src /tmp/src] [--wavs DIR] [--out DIR]
"""
import argparse
import json
import os
import sys

import numpy as np
import soundfile as sf
from scipy import ndimage, signal

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
import pack  # noqa: E402
from pack import dsp, lib  # noqa: E402

SR = 44100
PRE = 0.003

FG = "456706"       # two real field goal kicks, outdoors
PUNT = "94172"      # four real punts, recorded too hot
PUNCH = "444743"    # a football punched by hand
PALM = "94647"      # a football tossed and caught in the hands
LEATHER = "549930"  # a leather football wrapped in a shirt
TURF = "545679"     # landings on grass
GRASS = "430555"    # something dropped and bouncing on grass
BLADES = "556042"   # boots in grass, for the rustle

# group -> (LUFS heard, most loss through 250 Hz, least loss, most peak over loudness)
GROUPS = {
    "kick": (-20.5, 4.2, 2.5, 19.5),
    "punt": (-20.3, 4.6, 3.0, 19.5),
    "bounce": (-20.2, 4.6, 3.0, 21.0),
    "bounceSoft": (-21.4, 4.6, 2.8, 21.0),
}
CEILING = -3.0
MAX_GR = 3.0


def level(x, win=0.05):
    return x * 0.1 / dsp.rms(dsp.kweight(x, SR)[: int(win * SR)])


def attack(x, lo=0, hi=None, frac=0.2):
    seg = np.abs(x[lo:hi])
    p = int(np.argmax(seg))
    a = max(0, p - int(0.025 * SR))
    return lo + a + int(np.argmax(seg[a: p + 1] > frac * seg[p]))


def shape(x, o, d, r=1.0, hold=None, tau=0.05):
    """Cut `d` seconds so the attack at sample `o` sits PRE into the clip."""
    a = o - int(PRE * r * SR)
    n = int(d * r * SR) + 64
    seg = np.concatenate([np.zeros(max(0, -a)), x[max(0, a): a + n]])
    seg = dsp.fit(dsp.rate(seg, r), int(d * SR))
    seg = lib.single(seg, SR)
    if hold is not None:
        seg = dsp.decay(seg, SR, hold, tau)
    return level(dsp.fade(seg, SR, 0.002, min(0.05, d * 0.4)))


def T(key, t, d=0.25, r=1.0, hold=None, tau=0.05, hpf=70, lpf=None, win=0.04):
    lead = 0.1
    raw = lib.cut(key, SR, t, lead + d * r + 0.1, pre=lead)
    raw = dsp.hp(raw, SR, hpf)
    if lpf:
        raw = dsp.lp(raw, SR, lpf)
    o = attack(raw, int((lead - win) * SR), int((lead + win) * SR))
    return shape(raw, o, d, r, hold, tau)


def denoise(x, noise, over=1.8, floor=0.06, n=1024):
    """Take a steady background out of a short stretch."""
    hop = dict(nperseg=n, noverlap=n * 7 // 8)
    prof = np.mean(np.abs(signal.stft(noise, SR, **hop)[2]), axis=1, keepdims=True)
    Z = signal.stft(x, SR, **hop)[2]
    g = np.clip(1 - over * prof / (np.abs(Z) + 1e-12), floor, 1)
    g = ndimage.uniform_filter(g, (3, 3))
    return signal.istft(Z * g, SR, **hop)[1][: len(x)]


def field_goal(which, d, r=1.0):
    """One of the two real field goal kicks, cleared of the crowd around it."""
    x = lib.B.src(FG, SR)
    cut = lambda a, b: x[int(a * SR): int(b * SR)]
    if which == 0:
        # A voice ends as the foot lands: clear its tones out of the mids.
        y = denoise(cut(0.16, 0.56), cut(0.0, 0.25), 2.5, 0.02)
        y = denoise(y, cut(0.40, 0.55), 1.5, 0.1)
        o = attack(dsp.bp(y, SR, 80, 400), int(0.07 * SR), int(0.14 * SR))
        y = dsp.eq(dsp.eq(y, SR, 770, -12, 3), SR, 1540, -8, 3)
    else:
        y = denoise(cut(9.29, 9.66), np.concatenate([cut(8.8, 9.37), cut(9.52, 9.64)]), 1.8, 0.06)
        o = attack(dsp.bp(y, SR, 80, 400), int(0.07 * SR), int(0.14 * SR))
    y = dsp.hp(y, SR, 70)
    return shape(y, o, d, r, 0.08, 0.055)


def punt(t, d, r=1.0):
    """A real punt. The microphone overloaded, so its edges are smoothed and
    the top end is turned down."""
    lead = 0.1
    raw = lib.cut(PUNT, SR, t, lead + d + 0.1, pre=lead)
    raw = ndimage.median_filter(raw, 5)  # the crackle on the clipped edges
    raw = dsp.shelf(dsp.lp(dsp.hp(raw, SR, 75), SR, 3000), SR, 1200, -6, "high")
    o = attack(raw, int((lead - 0.04) * SR), int((lead + 0.04) * SR))
    return shape(raw, o, d, r, 0.07, 0.055)


def stack(d, *layers):
    """Mix layers, turning each to the polarity that adds to the first."""
    n = int(d * SR)
    out = dsp.mix(n, SR, [layers[0]])
    for x, at, g in layers[1:]:
        one = dsp.mix(n, SR, [(x, at, g)])
        k = int(0.04 * SR)
        if np.dot(dsp.lp(out[:k], SR, 300), dsp.lp(one[:k], SR, 300)) < 0:
            one = -one
        out = out + one
    return out


def thicken(x):
    """Fill in the mids and hold the body of a kick a little longer."""
    return dsp.sustain(dsp.eq(x, SR, 700, 3, 0.8), SR, 0.3, 6)


def build():
    out = {}

    def add(group, x):
        n = sum(1 for k in out if k.startswith(group + ".")) + 1
        out[f"{group}.{n}"] = x

    g = lib.B.group

    # Place kick: the real strike leads, a second real kick gives each take
    # its own body, and a struck football adds a little snap.
    g("kick")
    for w, r, t, q, s, lag in [(1, 1.0, 0.63, 5.83, -8, 0.002), (0, 0.97, 3.68, 6.76, -7, 0.004),
                               (1, 0.91, 5.74, 4.45, -8, 0.005), (0, 1.09, 1.97, 0.46, -7, 0.003)]:
        d = 0.26
        snap = T(PUNCH, q, 0.18, r=1.05 * r, hold=0.04, tau=0.035, hpf=150, lpf=8000)
        layers = [(field_goal(w, d, r), 0, 0), (punt(t, d), lag, -5), (snap, 0, s)]
        if w == 0:  # the mids the voice covered come from the other strike
            layers.append((dsp.bp(field_goal(1, d, r * 0.97), SR, 450, 2500), 0.001, -3))
        add("kick", thicken(dsp.eq(stack(d, *layers), SR, 2200, 2, 0.8)))

    # Punt: rounder and deeper. Each take is its own real punt, with the
    # cleaner top of the field goal recording over it.
    g("punt")
    for t, q, r in [(0.63, 4.45, 1.0), (3.68, 5.83, 1.0), (5.74, 6.76, 0.97), (1.97, 0.46, 1.03)]:
        d = 0.26
        x = stack(d, (punt(t, d, r), 0, 0),
                  (dsp.lp(dsp.hp(field_goal(1, d, 0.92 * r), SR, 300), SR, 6000), 0.001, -4),
                  (T(PUNCH, q, 0.18, r=0.95, hold=0.04, tau=0.035, hpf=250, lpf=6000), 0, -9))
        add("punt", thicken(x))

    # Bounce: a football's dull body and the turf under it. Two takes catch
    # the nose and then the side of the ball.
    g("bounce")
    rustle = [35.26, 36.83, 38.44, 41.45, 36.83]
    for i, (p, b, t, r, dbl) in enumerate([(3.50, 27.52, 4.00, 1.0, 0), (13.14, 24.72, 16.47, 1.07, 0.022),
                                           (1.40, 21.01, 32.99, 0.94, 0), (21.94, 16.53, 42.86, 1.12, 0.03),
                                           (15.42, 8.96, 9.80, 1.02, 0)]):
        d = 0.22
        layers = [(T(PALM, p, d, r=r, hold=0.05, tau=0.04, hpf=90, lpf=5000), 0, 0),
                  (T(LEATHER, b, d, r=r * 1.08, hold=0.05, tau=0.04, hpf=150, lpf=4000), 0.002, -4),
                  (T(TURF, t, d, r=0.9 + 0.05 * i, hold=0.05, tau=0.04, hpf=200, lpf=6000), 0.003, -2),
                  (T(GRASS, 0.32, d, r=0.9 + 0.06 * i, hold=0.05, tau=0.04, hpf=120, lpf=4000), 0.004, -7),
                  (T(BLADES, rustle[i], 0.2, r=1.1 if i == 4 else 1.0, hold=0.05, tau=0.05, hpf=400, lpf=6000), 0.004, -8)]
        if dbl:
            layers.append((T(PALM, [14.08, 20.73][i // 2], 0.12, r=r * 1.12, hold=0.02, tau=0.025, hpf=140, lpf=3000), dbl, -7))
        add("bounce", stack(d, *layers))

    # Later bounces: lighter, shorter, more turf than ball.
    g("bounceSoft")
    for i, (p, b, t, r) in enumerate([(8.02, 10.78, 7.50, 1.08), (14.51, 28.80, 22.64, 0.98), (11.89, 9.65, 38.97, 1.18)]):
        d = 0.17
        add("bounceSoft", stack(d, (T(PALM, p, d, r=r, hold=0.035, tau=0.03, hpf=120, lpf=4000), 0, -1),
                                (T(LEATHER, b, d, r=r * 1.12, hold=0.035, tau=0.03, hpf=170, lpf=3000), 0.002, -6),
                                (T(TURF, t, d, r=1.0 + 0.05 * i, hold=0.035, tau=0.03, hpf=240, lpf=5000), 0.003, 0),
                                (T(BLADES, rustle[3 - i], 0.16, r=1.15, hold=0.035, tau=0.035, hpf=500, lpf=5500), 0.004, -9)))
    return out


plr = lambda x: dsp.true_peak(x) - dsp.max_loudness(x, SR)


def allpass(x, f, q=0.7):
    w = 2 * np.pi * f / SR
    al, c = np.sin(w) / (2 * q), np.cos(w)
    return signal.lfilter([1 - al, -2 * c, 1 + al], [1 + al, -2 * c, 1 - al], x)


def rotate(x):
    """Spread a lopsided peak with all-pass filters, which leave the spectrum alone."""
    best, score = x, plr(x) - 0.3
    for f in (150, 250, 400, 700, 1200, 2000):
        y = x
        for n in range(4):
            y = allpass(y, f)
            if n != 2 and (v := plr(y)) < score:
                best, score = y, v
    return best


def finish(x, group):
    _, loss, floor, most = GROUPS[group]
    x = dsp.hp(x - x.mean(), SR, 70)
    if dsp.hp_loss(x, SR) > loss + 1.5:
        x = dsp.harmonics(x, SR, 200, 3, 0.15)
    x = dsp.balance(x, SR, loss, min_loss=floor, max_cut=18)
    x = rotate(x)
    # Lift the body behind the attack only as far as the mix has room for.
    base = x
    for k in range(1, 11):
        if plr(x) <= most + MAX_GR * 0.6:
            break
        x = dsp.sustain(base, SR, 0.05 * k, 1.0 * k)
    x = dsp.balance(dsp.hp(x, SR, 65), SR, loss + 0.3)
    e = dsp.env(x, SR, 0.01)
    last = np.flatnonzero(e > e.max() * dsp.undb(-48))[-1]
    x = x[: max(int(0.12 * SR), min(len(x), last + int(0.02 * SR)))]
    return dsp.fade(x, SR, 0.002, min(0.08, len(x) / SR * 0.4))


def store(x, goal):
    """Level to `goal` with at most MAX_GR dB taken off the peak."""
    x = x * dsp.undb(goal - dsp.max_loudness(x, SR))
    over = dsp.true_peak(x) - CEILING
    if over <= 0:
        return x, 0.0
    y, gr = dsp.normalize(x, SR, goal, ceiling=CEILING, max_gr=MAX_GR)
    return y * dsp.undb(min(goal - dsp.max_loudness(y, SR), CEILING + 0.3 - dsp.true_peak(y))), float(gr)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="/tmp/fp-ball-src")
    ap.add_argument("--wavs")
    ap.add_argument("--out")
    a = ap.parse_args()
    pack.start(__file__, src=a.src)
    raw = build()
    clips, info = {}, {}
    for group, (heard, *_rest) in GROUPS.items():
        done = {k: finish(v, group) for k, v in raw.items() if k.split(".")[0] == group}
        if not done:
            continue
        # One stored level for the group; the rest is added at playback.
        reach = min(CEILING - plr(v) + MAX_GR * 0.8 for v in done.values())
        goal = min(heard, np.floor(reach * 2) / 2)
        for k, v in done.items():
            y, gr = store(v, goal)
            y = dsp.fade(y, SR, 0.001, 0.01)
            y[0] = y[-1] = 0.0
            gain = round(heard - dsp.max_loudness(y, SR), 1)
            amp = np.abs(y)
            hit = float(np.clip(np.argmax(amp > 0.5 * amp[: int(0.03 * SR)].max()) / SR, 0.002, 0.005))
            clips[k] = {"x": y, "hit": round(hit, 4)}
            if abs(gain) >= 0.1:
                clips[k]["gain"] = gain
            info[k] = {"gr": round(gr, 1), "gain": gain, "plr": round(plr(y), 1)}
            print(f"{k:14} {len(y) / SR:.2f}s stored {dsp.max_loudness(y, SR):.1f} gain {gain:+.1f} gr {gr:.1f} plr {plr(y):.1f} "
                  f"loss {dsp.hp_loss(y, SR):.1f} c {dsp.centroid(y, SR):.0f}")
    if a.wavs:
        os.makedirs(a.wavs, exist_ok=True)
        for k, c in clips.items():
            sf.write(os.path.join(a.wavs, f"{k}.wav"), c["x"].astype(np.float32), SR, subtype="FLOAT")
        with open(os.path.join(a.wavs, "info.json"), "w") as f:
            json.dump(info, f, indent=1)
    pack.write("ball", clips, sr=SR, budget=300_000, encode=["-q:a", "2"], out=a.out, subject="Football kicks")


if __name__ == "__main__":
    main()
