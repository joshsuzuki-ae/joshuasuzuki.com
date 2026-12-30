#!/usr/bin/env python3
"""Builds the pads pack: tackles, sacks and line contact.

    python3 scripts/qb-audio/fp/packs/pads/build.py [--src DIR] [--out DIR]

No clean recording of real football pads colliding was found, so each clip
layers a heavy dropped sack and a punching bag for the bodies, short pad
cracks cut from a speech-free gap of a real practice, an outdoor hockey
check for the gear, and cloth and grappling for the tail. Layers are staggered a few milliseconds apart, as two bodies meet,
which fills out the impact without hard clipping.
"""
import argparse
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
import pack  # noqa: E402
from pack import dsp, lib  # noqa: E402

SR = 44100
PRE = 0.003

HEAVY, BAG = 232358, 53985
PRACTICE, CHECK, HELMET, RATTLE = 322927, 450716, 816987, 340609
GRAPPLE, FABRIC, HEAVYFAB = 852049, 852785, 830150

# Onsets in seconds. The long take at 7.378 is a double impact.
HEAVIES = [0.521, 1.229, 2.143, 4.619, 5.812, 6.532, 3.728, 2.987]
LONG = 7.378
# Punching bag: (onset, seconds usable before the next knock in the recording).
SMACKS = [(45.541, 0.6), (56.862, 0.45), (47.942, 0.28), (63.201, 0.6), (55.318, 0.6), (0.184, 0.2), (51.074, 0.6)]
THUDS = [(80.02, 0.7), (78.171, 0.7), (79.115, 0.7), (76.457, 0.7), (80.904, 0.7), (77.276, 0.7), (47.03, 0.7), (6.841, 0.2)]
# Pad hits in the practice recording between 4.8 and 5.16 s; talking resumes near 5.35 s.
CRACKS = [(4.835, 0.09), (4.930, 0.11), (5.045, 0.11)]
# The hockey check, before the stick falls.
CHECKS = [(1.212, 0.36), (1.236, 0.34), (1.372, 0.22), (1.436, 0.16)]
RATTLES = [0.89, 2.92, 3.60, 4.98, 6.50, 2.28, 5.71]
CLOTHS = [1.88, 5.5, 7.65, 9.6, 11.25, 13.35, 3.35]
GRABS = [1.38, 0.8, 3.35, 3.66, 7.78, 6.1, 7.15, 8.9]
HEAVYCLOTHS = [2.75, 0.1, 12.1, 8.1, 11.4, 6.45]


def level(x, win=0.05):
    """Scale so the loudest `win` seconds sit at 0.1 RMS, K-weighted."""
    k = dsp.kweight(x, SR)
    return x * 0.1 / (dsp.env(k, SR, win).max() + 1e-9)


def cut(key, t, d, r=1.0, hpf=60, lpf=None, hold=None, tau=0.08, use=None, fin=0.002, pre=PRE):
    """`d` seconds from onset `t`, played at speed `r`. `use` caps how much
    of the recording is read, so a later event in it never leaks in."""
    span = min(d * r, use) if use else d * r
    lead = 0.05
    raw = lib.cut(key, SR, t, span + lead + 0.02, pre=lead + pre * r)
    if hpf:
        raw = dsp.hp(raw, SR, hpf)
    if lpf:
        raw = dsp.lp(raw, SR, lpf)
    seg = dsp.rate(raw[int(lead * SR):], r)[: int(span / r * SR)]
    if hold is not None:
        seg = dsp.decay(seg, SR, hold, tau)
    seg = dsp.fade(seg, SR, fin, min(0.08, len(seg) / SR * 0.4))
    return dsp.fit(level(seg), int(d * SR))


def heavy(i, d=0.45, r=1.0, hold=0.08, tau=0.09, **kw):
    return cut(HEAVY, HEAVIES[i % len(HEAVIES)], d, r, hold=hold, tau=tau, use=0.6, **kw)


def smack(i, d=0.4, r=1.0, hold=0.06, tau=0.07, **kw):
    t, use = SMACKS[i % len(SMACKS)]
    return cut(BAG, t, d, r, hold=hold, tau=tau, use=use, **kw)


def thud(i, d=0.45, r=1.0, hold=0.08, tau=0.08, **kw):
    t, use = THUDS[i % len(THUDS)]
    return cut(BAG, t, d, r, hold=hold, tau=tau, use=use, **kw)


def pads(i, r=1.0, hpf=450, lpf=8000):
    """One real pad crack, gated short so the practice's background stays out."""
    t, use = CRACKS[i % len(CRACKS)]
    return cut(PRACTICE, t, 0.12, r, hpf=hpf, lpf=lpf, hold=0.025, tau=0.02, use=use)


def check(i, d=0.3, r=1.0, hold=0.08, tau=0.06, hpf=200, lpf=7000):
    t, use = CHECKS[i % len(CHECKS)]
    return cut(CHECK, t, d, r, hpf=hpf, lpf=lpf, hold=hold, tau=tau, use=use, fin=0.004)


def helmet(r=1.0, d=0.25, hold=0.05, tau=0.05, hpf=120, lpf=4000):
    return cut(HELMET, 0.108, d, r, hpf=hpf, lpf=lpf, hold=hold, tau=tau)


def rattle(i, d=0.3, r=1.2, hold=0.06, tau=0.08, hpf=400, lpf=6000):
    return cut(RATTLE, lib.onset(RATTLE, SR, RATTLES[i % len(RATTLES)]), d, r, hpf=hpf, lpf=lpf, hold=hold, tau=tau, use=0.4)


def texture(key, t, d, tau=0.15, r=1.0, hpf=250, lpf=7000, fin=0.015):
    """Cloth or struggle that dies away after the impact."""
    x = lib.bed(key, SR, t, d, r=r, hpf=hpf, lpf=lpf, fin=fin, fout=d * 0.5)
    x = dsp.limit(x, SR, dsp.db(dsp.rms(x)) + 14, release=0.02)
    return dsp.decay(x, SR, 0.03, tau)


def cloth(i, d, tau=0.15, **kw):
    return texture(FABRIC, CLOTHS[i % len(CLOTHS)], d, tau, **kw)


def drag(i, d, tau=0.2, **kw):
    """Steady heavy cloth, so every take's tail lasts about as long."""
    kw.setdefault("hpf", 300)
    return texture(HEAVYFAB, HEAVYCLOTHS[i % len(HEAVYCLOTHS)], d, tau, **kw)


def grab(i, d, tau=0.15, **kw):
    kw.setdefault("hpf", 150)
    return texture(GRAPPLE, GRABS[i % len(GRABS)], d, tau, **kw)


def mix(d, *layers):
    return dsp.mix(int(d * SR), SR, layers)


def crack(i, r=1.0, d=0.16):
    """Pads meeting: a real crack over the slap of a punching bag."""
    return level(mix(d, (pads(i, r), 0, 0),
                     (smack(i + 2, d, r * 1.05, hold=0.025, tau=0.03, hpf=700), 0.002, -4)))


def inside(x):
    """Heard from inside a helmet: less air on top, more of the shell's
    midrange. Broad EQ only, so nothing rings."""
    x = dsp.shelf(x, SR, 4000, -3, "high")
    x = dsp.eq(x, SR, 600, 1.5, 1.0)
    return dsp.lp(x, SR, 9000)


# group -> (least and most dB lost through 250 Hz, most sustain, peak-to-loudness aimed for)
SHAPE = {
    "hitLight": (1.0, 1.8, 0.4, 19.5),
    "hit": (2.3, 3.2, 0.5, 17.5),
    "hitHeavy": (3.1, 4.0, 0.5, 17.0),
    "sack": (3.2, 4.2, 0.5, 17.0),
    "clash": (1.8, 3.0, 0.3, 19.0),
    "scuffle": (0.5, 2.5, 0.45, 19.5),
}
TARGET, CEILING, MAX_LIMIT = -20.0, -3.0, 2.5
TRIM = {"hit": 0.5}  # dB added per group to sit where the old clips sat in the mix


def recipes():
    out = {}
    g = lib.B.group

    def add(name, x, fout=None):
        n = sum(1 for k in out if k.rsplit(".", 1)[0] == name) + 1
        out[f"{name}.{n}"] = (x, fout)

    g("hit")
    for i in range(6):
        d = 0.5
        lag = [0.018, 0.026, 0.014, 0.03, 0.022, 0.016][i]
        x = mix(d,
                (heavy(i, d, hold=0.09, tau=0.1), 0, 0),
                (smack(i, d, 0.95), 0.004, -9),
                (thud(i, d, 0.95, hold=0.09, tau=0.09), lag, -3),
                (heavy(i + 3, 0.3, 1.04, hold=0.05, tau=0.06, hpf=150), lag + 0.025, -8),
                (crack(i, [1.0, 0.96, 1.04, 1.08, 0.93, 1.02][i]), 0, 2),
                (pads(i + 1, 1.06), lag + 0.01, -9),
                (check(i, 0.3, 1.0 + 0.04 * (i // 4 + i % 2), hpf=300), 0.006, -4),
                (smack(i + 3, 0.2, 1.05, hold=0.03, tau=0.04, hpf=200), 0.12 + 0.012 * i, -15),
                (rattle(i), 0.05, -17),
                (grab(i, 0.46, 0.24), 0.03, -16),
                (drag(i, 0.46, 0.22), 0.03, -17),
                (cloth(i, 0.47, 0.24), 0.02, -16))
        add("hit", x)

    g("hitHeavy")
    for i in range(4):
        d = 0.62
        lag = [0.022, 0.03, 0.018, 0.026][i]
        x = mix(d,
                (heavy([1, 4, 0, 2][i], d, 0.9, hold=0.12, tau=0.12), 0, 0),
                (cut(HEAVY, LONG, d, [0.92, 0.86, 0.97, 0.9][i], hold=0.08, tau=0.12, use=0.7), 0.008, -5),
                (thud(i, d, 0.88, hold=0.12, tau=0.11), lag, -3),
                (smack([1, 0, 3, 4][i], d, 0.9, hold=0.08, tau=0.09), 0.003, -7),
                (crack(i + 1, 0.94, 0.2), 0, 4),
                (crack(i + 2, 1.0), 0.012, -2),
                (check(i % 2, 0.4, 0.95 + 0.03 * i, hold=0.14, tau=0.08, hpf=250), 0.004, -6),
                (pads(i + 2, 1.0), 0.07 + 0.01 * i, -11),
                (heavy(i + 5, 0.3, 1.0, hold=0.04, tau=0.05, hpf=120), 0.15 + 0.015 * i, -13),
                (rattle(i + 2, 0.4, 1.1, hold=0.08, tau=0.1), 0.06, -16),
                (grab(i + 3, 0.58, 0.3), 0.03, -15),
                (drag(i + 2, 0.58, 0.28), 0.03, -16),
                (cloth(i + 2, 0.58, 0.3), 0.02, -16))
        add("hitHeavy", x)

    g("sack")
    for i in range(4):
        d = 0.6
        lag = [0.02, 0.028, 0.016, 0.024][i]
        x = mix(d,
                (heavy([4, 0, 5, 1][i], d, 0.88, hold=0.13, tau=0.13), 0, 0),
                (thud([2, 3, 1, 4][i], d, 0.86, hold=0.13, tau=0.12), lag, -2),
                (cut(HEAVY, LONG, d, [0.86, 0.92, 0.83, 0.89][i], hold=0.14, tau=0.15, use=0.7), 0.01, -5),
                (helmet([0.9, 0.82, 0.97, 0.86][i], 0.3, hold=0.06, tau=0.06), 0.002, -2),
                (crack(i + 2, 0.92, 0.2), 0.003, 0),
                (check(i % 3, 0.35, 0.9 + 0.03 * i, hold=0.12, tau=0.08, hpf=200, lpf=5000), 0.008, -3),
                (helmet(1.05 + 0.04 * i, 0.15, hold=0.02, tau=0.03, hpf=250), 0.12 + 0.02 * i, -14),
                (rattle(i + 4, 0.45, 1.0, hold=0.1, tau=0.12, hpf=250, lpf=4500), 0.07, -16),
                (drag(i, 0.56, 0.28, hpf=200, lpf=5000), 0.03, -16),
                (grab(i + 5, 0.55, 0.26, lpf=4500), 0.04, -17))
        add("sack", inside(x), 0.25)

    g("clash")
    dice = np.random.default_rng(23)
    for i in range(4):
        d = 0.85 + 0.04 * (i % 3)
        L = [(heavy(i + 2, 0.5), 0, 0), (crack(i), 0, 1), (thud(i, 0.5), 0.006, -3),
             (check(i % 2, 0.4, 1.0, hold=0.2, tau=0.1, hpf=250), 0.01, -7),
             (cut(PRACTICE, 4.835, 0.34, 1.0 + 0.04 * i, hpf=450, lpf=8000, hold=0.26, tau=0.04, use=0.32), 0.03 + 0.02 * i, -8)]
        t = 0.0
        for j in range(1, 11):
            t += dice.uniform(0.02, 0.055)
            gain = -3 - 1.2 * j + dice.uniform(-1.5, 1.5)
            k = i * 3 + j
            body = smack(k, 0.25, dice.uniform(0.9, 1.1)) if j % 2 else heavy(k, 0.25, dice.uniform(0.92, 1.12), hpf=90)
            L.append((body, t, gain))
            L.append((pads(k, dice.uniform(0.92, 1.12)), t + 0.003, gain - 3))
        L.append((grab([1, 3, 5, 7][i], 0.8, 0.4, fin=0.03), 0.05, -11))
        L.append((cloth(i + 1, 0.8, 0.4, fin=0.03), 0.06, -13))
        L.append((rattle(i + 1, 0.4, 1.15, hold=0.1, tau=0.12), 0.15, -18))
        add("clash", mix(d, *L), 0.25)

    g("hitLight")
    for i in range(5):
        d = 0.34
        x = mix(d,
                (heavy([4, 3, 0, 1, 5][i], d, 1.08, hold=0.06, tau=0.06, hpf=150), 0, 0),
                (smack([1, 0, 4, 6, 3][i], d, 1.05, hold=0.05, tau=0.05, hpf=150), 0.006, -6),
                (heavy([2, 6, 7, 0, 3][i], 0.25, 1.12, hold=0.04, tau=0.05, hpf=200), 0.025 + 0.005 * i, -7),
                (cut(GRAPPLE, 0.274, 0.25, 0.95 + 0.04 * i, hpf=150, hold=0.07, tau=0.05), 0.012, -8),
                (pads(i, 1.08 + 0.03 * (i % 2)), 0, -6),
                (check(i, 0.2, 1.08, hold=0.05, tau=0.04, hpf=400), 0.005, -10),
                (rattle(i + 3, 0.2, 1.3, hold=0.04, tau=0.05), 0.04, -18),
                (cloth(i + 4, 0.32, 0.12), 0.01, -16))
        add("hitLight", x)

    g("scuffle")
    for i in range(4):
        d = 0.5 + 0.03 * i
        tt = np.arange(int(d * SR)) / (d * SR)
        shape = (1 - tt) ** 1.4
        L = [(lib.bed(GRAPPLE, SR, [0.80, 3.66, 6.10, 8.90][i], d, hpf=150, fin=0.01, fout=0.12) * shape, 0, 0),
             (lib.bed(FABRIC, SR, CLOTHS[i + 1], d, hpf=250, lpf=7000, fin=0.015, fout=0.12) * shape, 0, -4),
             (smack(i + 2, 0.2, 1.05, hold=0.03, tau=0.04, hpf=150), 0, -4)]
        t = 0.0
        for j in range(4):
            L.append((pads(i + j, dice.uniform(1.0, 1.15)), t, -4 - 3 * j))
            if j:
                L.append((smack(i + j + 3, 0.15, 1.1, hold=0.02, tau=0.03, hpf=180), t + 0.004, -9 - 3 * j))
            t += dice.uniform(0.06, 0.11)
        L.append((rattle(i + 5, 0.25, 1.35, hold=0.06, tau=0.06), 0.08, -14))
        add("scuffle", mix(d, *L), 0.12)
    return out


def plr(x):
    return dsp.true_peak(x) - dsp.max_loudness(x, SR)


def finish(group, x, fout=None):
    """Balance, gently thicken and level one clip. Returns (audio, gain dB, dB limited)."""
    lo, hi, most, goal = SHAPE[group]
    x = dsp.hp(x - x.mean(), SR, 60)
    x = dsp.balance(x, SR, hi, min_loss=lo, max_boost=6)
    x = dsp.compress(x, SR, -10, 2.0, 0.003, 0.06)
    y = x
    for step in range(1, 9):
        if plr(y) <= goal + MAX_LIMIT:
            break
        s = most * step / 8
        y = dsp.sustain(x, SR, s, 4 + 12 * s)
    x = dsp.balance(dsp.hp(y, SR, 55), SR, hi + 0.3, min_loss=lo - 0.2, max_boost=4.5)
    e = dsp.env(x, SR, 0.01)
    last = np.flatnonzero(e > e.max() * dsp.undb(-55))[-1]
    x = x[: max(int(0.3 * SR), min(len(x), last + int(0.03 * SR)))]
    d = len(x) / SR
    x = dsp.fade(x, SR, 0.002, min(fout or 0.2, d * 0.4))
    y, gr = dsp.normalize(x, SR, TARGET, ceiling=CEILING, max_gr=MAX_LIMIT, clip=False)
    y = dsp.fade(y, SR, 0.001, 0.01)
    y[0] = y[-1] = 0.0
    return y, TARGET - dsp.max_loudness(y, SR) + TRIM.get(group, 0.0), gr


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="/tmp/src")
    ap.add_argument("--out")
    a = ap.parse_args()
    pack.start(__file__, src=a.src)
    clips = {}
    for cid, (x, fout) in recipes().items():
        y, gain, gr = finish(cid.rsplit(".", 1)[0], x, fout)
        clips[cid] = {"x": y, "hit": 0.004, "gain": round(float(gain), 1)}
        print(f"{cid:12} limited {gr:.1f} dB, gain {gain:+.1f} dB")
    pack.write("pads", clips, sr=SR, budget=400_000, encode=["-q:a", "2"], subject="Tackle sounds", out=a.out,
               about="Built by scripts/qb-audio/fp/packs/pads/build.py.")


if __name__ == "__main__":
    main()
