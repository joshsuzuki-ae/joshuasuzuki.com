"""Recipes for field.mp3: dry, close one-shots layered from recordings."""
import numpy as np

import dsp
import lib

SR = 44100

# group -> (target LUFS, kind, max loss through 250 Hz high-pass)
GROUPS = {
    "snap": (-20, "impact", 4.5), "snapUnder": (-20, "impact", 5), "throw": (-20, "move", 5),
    "lob": (-20, "move", 5), "catch": (-20, "impact", 4), "tip": (-20, "impact", 4),
    "bounce": (-20, "impact", 5), "handoff": (-20, "impact", 5), "kick": (-20, "impact", 5),
    "hit": (-20, "impact", 4.5), "hitHeavy": (-20, "impact", 5), "hitLight": (-20, "impact", 4.5),
    "clash": (-20, "impact", 4.5), "scuffle": (-20, "move", 4.5), "sack": (-20, "impact", 5.5),
    "bodyfall": (-20, "impact", 5.5), "slide": (-20, "move", 5), "step": (-24, "step", 5),
    "stepWet": (-24, "step", 5), "stepSnow": (-24, "step", 5), "plant": (-20, "impact", 5),
    "gear": (-24, "move", 5), "breath": (-24, "move", 5), "whistle": (-20, "tone", 6),
    "whistleLong": (-20, "tone", 6), "clap": (-20, "impact", 5), "heartbeat": (-20, "soft", 9),
    "slowIn": (-22, "move", 5), "slowOut": (-22, "move", 5), "whoosh": (-22, "move", 5),
}

# Sources
PALM, PUNCHBALL, GLOVE, GLOVE2, SLAP, PAT = 94647, 444743, 164525, 164526, 425254, 445673
LEATHER, BAG, FLESH = 549930, 616953, 241950
HELMET, PAD, BIN, COOLER, BUCKET, CRACK, CRACK2, CRACK3, BOX, RATTLE = 816987, 619816, 801822, 240326, 451327, 369106, 369092, 369107, 556263, 340609
GRAPPLE, FABRIC, HEAVYFAB = 852049, 852785, 830150
JACKET, CLOTH, STICK, SWISH = 495390, 555307, 181263, 427823
KICK, BOUNCE, GRASSBALL, GRASSKICK = 555042, 378355, 650976, 788268
GRASS, TALLGRASS, MUD, SNOW, WETGRASS, SCUFF, DIRT = 556042, 559082, 548384, 613849, 48248, 530467, 537275
FALL1, FALL2, FALL3, FALL4, FALL5 = 389665, 841851, 390353, 504626, 346695
BREATH, WHISTLE, CLAPS, HEART, WIND = 427365, 568995, 399666, 670465, 344887


def T(key, t, d=0.3, **kw):
    return lib.take(key, SR, t, d, **kw)


def S(key, t, d, **kw):
    return lib.bed(key, SR, t, d, **kw)


def X(key, t, d, tau=0.08, **kw):
    """Texture that dies away after an impact."""
    kw.setdefault("fin", 0.005)
    kw.setdefault("fout", d * 0.5)
    return lib.bed(key, SR, t, d, tau=tau, **kw)


def M(d, *layers):
    return dsp.mix(int(d * SR), SR, layers)


def swing(key, t, d, at, **kw):
    """A whoosh whose peak lands `at` seconds into the clip."""
    r = kw.get("r", 1.0)
    p = lib.peak_at(key, SR, t)
    return S(key, p - at * r, d, **kw)


def thump(f0=110, f1=60, d=0.2, tau=0.05):
    """Quiet synthesized weight under the heaviest impacts."""
    t = np.arange(int(d * SR)) / SR
    f = f1 + (f0 - f1) * np.exp(-t / 0.03)
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / tau) * np.minimum(1, t / 0.002)
    x = np.tanh(2.5 * x)
    return dsp.fade(x * 0.1 / dsp.rms(dsp.kweight(x, SR)[: int(0.05 * SR)]), SR, 0.001, 0.05)


def shell(x, amount=0.35):
    """Short comb resonances of a helmet shell (a few ms, not a room)."""
    y = x.copy()
    for ms, g in ((1.3, 0.5), (2.1, 0.35), (3.4, 0.25)):
        n = int(ms / 1000 * SR)
        y[n:] += amount * g * 2 * x[:-n]
    return dsp.eq(y, SR, 650, 3, 1.5)


def clack(i, r=1.0, d=0.16):
    """Plastic shell contact: several hard-plastic recordings, tails cut short."""
    opts = [
        (HELMET, 0.11, 1.0), (COOLER, 0.07, 1.1), (BIN, 0.11, 1.15), (CRACK, 0.04, 0.9),
        (BUCKET, 0.20, 1.0), (BIN, 2.29, 1.2), (CRACK2, 0.01, 0.85), (BOX, 9.09, 1.0),
        (CRACK3, 0.01, 0.95), (BOX, 7.12, 1.05), (BOX, 22.23, 1.0), (BIN, 6.40, 1.25),
    ]
    k, t, r0 = opts[i % len(opts)]
    return T(k, t, d, r=r * r0, hold=0.03, tau=0.03, hpf=250, lpf=7000)


def body(i, r=1.0, d=0.28, hold=0.06, tau=0.05):
    ts = [6.62, 7.75, 13.55, 31.61, 32.44, 5.58, 16.94, 14.07, 34.02, 8.97, 36.29, 19.76]
    return T(LEATHER, ts[i % len(ts)], d, r=r, hold=hold, tau=tau)


def weight(i, r=0.9, d=0.3, hold=0.06, tau=0.06):
    ts = [2.54, 9.15, 0.54, 16.36, 5.96, 11.30, 22.55, 24.30, 20.08, 25.96]
    return T(BAG, ts[i % len(ts)], d, r=r, hold=hold, tau=tau)


def build():
    out = {}

    def add(name, x, fin=None, fout=None, hit=None):
        n = sum(1 for k in out if k.rsplit(".", 1)[0] == name) + 1
        out[f"{name}.{n}"] = dict(x=x, fin=fin, fout=fout, hit=hit, group=name)

    g = lib.B.group

    # ---- ball handling ----
    g("snap")
    for i, (p, s, q, b) in enumerate([(0.34, 13.76, 5.83, 9.65), (13.14, 28.33, 4.45, 8.97), (1.40, 14.84, 6.76, 11.69)]):
        d = 0.22
        x = M(d, (T(PALM, p, d, hold=0.06, tau=0.05, hpf=100), 0, 0),
              (T(PUNCHBALL, q, d, hold=0.06, tau=0.05, hpf=120), 0, -2),
              (T(LEATHER, b, d, r=1.1, hold=0.08, tau=0.05, hpf=150), 0.001, -2),
              (T(BAG, [26.98, 35.30, 33.85][i], d, r=1.2, hold=0.07, tau=0.05, hpf=200), 0.002, -5),
              (T(SLAP, s, 0.12, r=0.85, hold=0.02, tau=0.025, lpf=6000), 0, -8),
              (T(GLOVE, 0.12, 0.1, r=0.8 + 0.05 * i, hold=0.02, tau=0.02), 0.001, -8))
        add("snap", dsp.eq(x, SR, 1800, 3, 0.8))

    g("snapUnder")
    for p, s, c, b in [(15.42, 1.03, 3.6, 26.61), (14.52, 2.89, 13.35, 24.73)]:
        d = 0.22
        x = M(d, (T(PALM, p, d, r=0.95, hold=0.06, tau=0.05, hpf=100, lpf=3500), 0, 0),
              (T(LEATHER, b, d, r=1.1, hold=0.04, tau=0.04, hpf=150, lpf=3000), 0.001, -4),
              (T(PAT, s, 0.12, r=0.85, hold=0.02, tau=0.03, lpf=3000), 0, -7),
              (X(CLOTH, c, d, 0.05, hpf=250), 0.005, -16))
        add("snapUnder", dsp.lp(x, SR, 4500))

    g("throw")
    for i, (j, w, p) in enumerate([(6.43, 5.32, 6.93), (1.63, 6.47, 11.89), (4.19, 2.04, 3.50)]):
        d, at = 0.32 + 0.02 * i, 0.08
        tt = np.arange(int(d * SR)) / SR
        shape = np.where(tt < at, 0.15 + 0.85 * (tt / at) ** 2, np.exp(-(tt - at) / 0.09))
        air_ = M(d, (swing(JACKET, j, d, at, r=1.15, hpf=180, lpf=9000), 0, 0),
                 (swing(STICK, w, d, at, r=1.1, hpf=200), 0, -1)) * shape
        x = M(d, (air_, 0, 0),
              (T(PALM, p, 0.1, r=1.2, hold=0.015, tau=0.02, hpf=200), at, -5),
              (T(PAT, [1.03, 0.11, 4.98][i], 0.08, r=1.1, hold=0.01, tau=0.015, hpf=400), at + 0.002, -11))
        add("throw", x, 0.015, 0.1, at)

    g("lob")
    for i, (j, c) in enumerate([(3.05, 2.12), (0.21, 0.47)]):
        d, at = 0.5, 0.17
        tt = np.arange(int(d * SR)) / SR
        shape = np.where(tt < at, (tt / at) ** 1.5, np.exp(-(tt - at) / 0.13))
        x = M(d, (swing(JACKET, j, d, at, r=0.8, hpf=150, lpf=5000), 0, 0),
              (swing(SWISH, 0.21, d, at, r=0.75 + 0.06 * i, hpf=200, lpf=4000), 0, -3),
              (swing(CLOTH, c, d, at, hpf=200, lpf=6000), 0, -8)) * shape
        add("lob", x, 0.03, 0.15, at)

    g("catch")
    for i, (p, q, b, s) in enumerate([(0.34, 5.83, 6.62, 14.84), (20.00, 4.45, 7.75, 13.76),
                                      (13.14, 6.76, 13.55, 28.33), (21.94, 0.46, 5.58, 31.20)]):
        d = 0.28
        x = M(d, (T(PUNCHBALL, q, d, hold=0.08, tau=0.06, hpf=110), 0, 0),
              (T(PALM, p, d, r=1.05, hold=0.07, tau=0.05, hpf=120), 0, -2),
              (T(LEATHER, b, d, r=1.05, hold=0.1, tau=0.07, hpf=130), 0.002, -1),
              (T(BAG, [22.55, 24.30, 25.96, 20.08][i], d, r=1.15, hold=0.09, tau=0.06, hpf=180), 0.003, -4),
              (T(SLAP, s, 0.14, r=0.8, hold=0.025, tau=0.03, lpf=6500), 0, -7),
              (T(GLOVE2 if i % 2 else GLOVE, 0.27 if i % 2 else 0.12, 0.14, r=0.85, hold=0.03, tau=0.03, lpf=6000), 0.001, -8))
        add("catch", dsp.eq(dsp.eq(x, SR, 900, 2.5, 0.9), SR, 2500, 3, 0.8))

    g("tip")
    for i, (p, s, r) in enumerate([(2.89, 5.44, 1.0), (4.12, 10.34, 0.92)]):
        d = 0.18
        x = M(d, (T(PAT, p, d, r=r, hold=0.04, tau=0.03, hpf=200), 0, 0),
              (T(SLAP, s, d, r=0.8, hold=0.03, tau=0.03, lpf=7000), 0, -6),
              (T(PUNCHBALL, [6.76, 5.83][i], d, r=1.25 * r, hold=0.04, tau=0.03, hpf=250), 0, -4),
              (T(LEATHER, [38.09, 19.76][i], 0.12, r=1.3, hold=0.05, tau=0.03, hpf=300), 0.001, -3),
              (T(BAG, [35.30, 75.53][i], 0.12, r=1.35, hold=0.05, tau=0.03, hpf=350), 0.002, -4))
        add("tip", x)

    g("bounce")
    for i, (b, gb, k, gr) in enumerate([(1.28, 0.87, 30.66, 35.26), (2.51, 1.24, 8.73, 36.83),
                                        (3.67, 0.87, 30.66, 38.44), (4.85, 1.24, 24.89, 41.45)]):
        d = 0.24
        x = M(d, (T(BOUNCE, b, d, r=0.85 + 0.04 * i, hold=0.04, tau=0.04, hpf=100, lpf=2500), 0, -2),
              (T(GRASSBALL, gb, 0.2, r=[0.9, 0.9, 1.02, 1.0][i], hold=0.06, tau=0.05, hpf=100, lpf=4000), 0, 0),
              (T(GRASSKICK, k, d, r=[1.1, 1.1, 1.2, 1.1][i], hold=0.04, tau=0.04, hpf=120, lpf=3000), 0, -4),
              (T(GRASS, gr, d, hold=0.04, tau=0.04, hpf=400, lpf=5000), 0.004, -14))
        add("bounce", dsp.shelf(x, SR, 3000, -4, "high"))

    g("handoff")
    for b, p, c in [(25.63, 9.79, 4.75), (27.52, 0.34, 2.05)]:
        d = 0.26
        x = M(d, (T(LEATHER, b, d, r=0.95, hold=0.07, tau=0.05, hpf=100, lpf=3500), 0, 0),
              (T(PALM, p, d, hold=0.05, tau=0.04, hpf=120, lpf=3500), 0, -3),
              (X(CLOTH, c, d, 0.06, hpf=250), 0.005, -15))
        add("handoff", x)

    g("kick")
    for i, (k, b) in enumerate([(34.78, 1.28), (8.73, 2.51)]):
        d = 0.28
        x = M(d, (T(KICK, 0.07, d, r=0.95 - 0.07 * i, hold=0.08, tau=0.06, hpf=90), 0, 0),
              (T(GRASSKICK, k, d, hold=0.05, tau=0.05, hpf=100, lpf=4000), 0, -4),
              (T(BOUNCE, b, d, r=0.8, hold=0.05, tau=0.05, hpf=120, lpf=4000), 0.001, -5),
              (body(i + 3, 1.0, d), 0.002, -5))
        add("kick", x)

    # ---- contact ----
    g("hit")
    for i in range(5):
        d = 0.32
        x = M(d, (body(i), 0, 0), (weight(i), 0.002, -4),
              (clack(i), 0, -2), (clack(i + 5, 1.08), 0.012 + 0.004 * i, -8),
              (T(RATTLE, [0.89, 2.92, 3.60, 4.98, 6.50][i], 0.2, r=1.3, hold=0.04, tau=0.05, hpf=300), 0.05, -14),
              (X(FABRIC, [0.38, 3.45, 7.5, 9.6, 10.5][i], 0.28, 0.07, hpf=300), 0.01, -16))
        add("hit", x)

    g("hitHeavy")
    for i in range(3):
        d = 0.45
        x = M(d, (body(i + 3, 0.88, 0.4, 0.1, 0.08), 0, 0), (weight(i, 0.8, 0.42, 0.1, 0.09), 0.002, -1),
              (weight(i + 6, 0.9, 0.4, 0.1, 0.08), 0.004, -4),
              (clack([3, 0, 6][i], 0.9, 0.2), 0, -1), (clack([2, 4, 1][i], 0.95, 0.2), 0.01, -5),
              (clack(7 + i, 1.0), 0.03, -9),
              (thump(130, 70, 0.3, 0.07), 0.002, -9),
              (T(RATTLE, [0.89, 2.28, 5.71][i], 0.3, r=1.2, hold=0.06, tau=0.07, hpf=250), 0.06, -13),
              (X(FABRIC, [11.3, 7.5, 9.6][i], 0.4, 0.1, hpf=250), 0.02, -15))
        add("hitHeavy", x)

    g("hitLight")
    for i, (gr, f) in enumerate([(0.29, 0.15), (4.49, 3.20), (6.13, 5.73), (3.97, 9.01), (7.17, 12.68)]):
        d = 0.22
        x = M(d, (T(GRAPPLE, gr, d, hold=0.07, tau=0.05, hpf=130), 0, 0),
              (T(FLESH, f, d, hold=0.05, tau=0.04, hpf=130), 0, -4),
              (clack(i + 4, 1.12, 0.12), 0.003, -8),
              (X(FABRIC, [2.75, 4.9, 5.95, 13.45, 7.95][i], 0.2, 0.06, hpf=300), 0.01, -14))
        add("hitLight", x)

    g("clash")
    rng = np.random.default_rng(11)
    for i in range(3):
        d = 0.72 + 0.05 * i
        L = [(body(i), 0, 0), (clack(i), 0, -2), (weight(i + 2), 0.002, -3)]
        t = 0.0
        for j in range(1, 11):
            t += rng.uniform(0.025, 0.06)
            gain = -3 - 1.3 * j + rng.uniform(-1.5, 1.5)
            L.append((body(i * 3 + j, rng.uniform(0.9, 1.12), 0.22), t, gain))
            L.append((clack(i * 5 + j, rng.uniform(0.92, 1.15), 0.12), t + 0.003, gain - 2))
        L.append((X(GRAPPLE, [3.6, 6.1, 0.8][i], 0.65, 0.35, hpf=200, fin=0.02), 0.05, -12))
        L.append((X(FABRIC, [7.5, 9.6, 11.3][i], 0.65, 0.35, hpf=300, fin=0.03), 0.06, -14))
        add("clash", M(d, *L), fout=0.2)

    g("scuffle")
    for i, (gr, fb) in enumerate([(0.80, 7.5), (3.66, 9.6), (6.10, 11.3), (8.90, 5.9)]):
        d = 0.42 + 0.03 * i
        tt = np.arange(int(d * SR)) / (d * SR)
        shape = (1 - tt) ** 1.6
        L = [(S(GRAPPLE, gr, d, hpf=150, fin=0.01, fout=0.12) * shape, 0, 0),
             (S(FABRIC, fb, d, hpf=250, fin=0.015, fout=0.12) * shape, 0, -4)]
        t = 0.005
        for j in range(4):
            L.append((clack(i * 4 + j + 2, rng.uniform(1.0, 1.25), 0.1), t, -3 - 3 * j))
            t += rng.uniform(0.06, 0.11)
        L.append((T(GRAPPLE, [0.29, 3.69, 6.13, 8.92][i], 0.2, hold=0.05, tau=0.05, hpf=150), 0.003, -2))
        L.append((T(RATTLE, [2.28, 5.71, 1.50, 4.17][i], 0.25, r=1.4, hold=0.06, tau=0.06, hpf=300), 0.08, -10))
        add("scuffle", M(d, *L), 0.003, 0.12, 0.008)

    g("sack")
    for i in range(3):
        d = 0.6
        knock = T(HELMET, 0.11, 0.25, r=[0.85, 0.78, 0.92][i], hold=0.05, tau=0.05, hpf=150, lpf=4000)
        x = M(d, (body([3, 1, 4][i], 0.82, 0.55, 0.14, 0.14), 0, 0), (weight(i, 0.75, 0.58, 0.15, 0.16), 0.002, 0),
              (weight(i + 6, 0.85, 0.55, 0.14, 0.14), 0.003, -3),
              (knock, 0.004, 0), (clack([1, 2, 4][i], 0.85, 0.2), 0.006, -5),
              (clack([7, 9, 10][i], 0.9, 0.15), 0.07 + 0.015 * i, -11),
              (T(HELMET, 0.11, 0.15, r=1.0 + 0.05 * i, hold=0.02, tau=0.03, hpf=250, lpf=3500), 0.13 + 0.02 * i, -15),
              (thump(120, 65, 0.55, 0.13), 0.002, -8),
              (T(RATTLE, [0.89, 2.92, 4.98][i], 0.45, r=1.0, hold=0.12, tau=0.14, hpf=200, lpf=3500), 0.08, -12),
              (X(HEAVYFAB, [2.84, 14.45, 16.25][i], 0.55, 0.25, hpf=200, lpf=4000, fin=0.02), 0.04, -12))
        add("sack", dsp.lp(shell(x, 0.4), SR, 6000), fout=0.25)

    # ---- ground ----
    g("bodyfall")
    falls = [(FALL1, 0.55), (FALL2, 0.78), (FALL3, 0.19), (FALL4, 0.45)]
    for i, (k, t) in enumerate(falls):
        d = 0.42
        x = M(d, (T(k, t, d, hold=0.12, tau=0.1, hpf=70), 0, 0),
              (weight(i + 6, 0.8, 0.4, 0.1, 0.08), 0.002, -3),
              (T(FALL5, 0.67, 0.3, r=0.95 + 0.03 * i, hold=0.08, tau=0.06, hpf=80), 0.003, -8),
              (T(GRASS, [43.24, 45.01, 46.77, 39.96][i], 0.35, r=0.9, hold=0.08, tau=0.08, hpf=200, lpf=7000), 0.005, -7),
              (body(i + 5, 0.8, 0.2), 0.11 + 0.02 * i, -13),
              (clack(i + 1, 0.95, 0.12), 0.02, -14),
              (X(TALLGRASS, [0.1, 2.1, 5.8, 11.8][i], 0.35, 0.1, r=0.8, hpf=400, lpf=6000), 0.02, -20))
        add("bodyfall", x, fout=0.15)

    g("slide")
    for i in range(2):
        d = 0.62
        n = int(d * SR)
        tt = np.arange(n) / n
        shape = np.minimum(1, tt / 0.06) * np.exp(-4.5 * tt)
        sm = lambda y: dsp.limit(y, SR, dsp.db(dsp.rms(y)) + 9, release=0.02)
        a = sm(S(SCUFF, [62.55, 40.1][i], d, hpf=200, lpf=8000))
        b = sm(S(TALLGRASS, [1.9, 11.6][i], d, r=0.75, hpf=300, lpf=7000))
        c = sm(S(DIRT, [16.0, 19.0][i], d, r=0.9, hpf=150, lpf=5000))
        e = sm(S(GRASS, [52.3, 48.8][i], d, r=0.8, hpf=200, lpf=7000))
        x = M(d, (a, 0, 0), (b, 0, -4), (c, 0, -6), (e, 0, -5)) * shape
        x = x + M(d, (T(FALL3, 0.19, 0.2, r=0.9 + 0.1 * i, hold=0.04, tau=0.05, hpf=100), 0.01, -8))
        add("slide", x, 0.01, 0.3, 0.04)

    # ---- feet ----
    g("step")
    for i, t in enumerate([41.45, 23.95, 36.83, 28.00, 28.42, 28.96, 38.44, 35.26]):
        d = 0.2
        x = M(d, (T(GRASS, t, d, hold=0.07, tau=0.05, hpf=90, lpf=9000, win=0.06, pre=0.005), 0, 0),
              (T(GRASS, [62.59, 63.63, 61.70, 65.59][i % 4], 0.15, r=0.95 + 0.03 * (i // 4), hold=0.04, tau=0.04, hpf=150, lpf=8000), 0.003, -8),
              (T(PAD, [0.54, 1.02, 1.58, 2.05][i % 4], 0.1, r=1.3, hold=0.02, tau=0.02, hpf=100), 0.003, -13))
        add("step", x, 0.003, 0.07)

    g("stepWet")
    for i, t in enumerate([7.73, 8.66, 9.52, 12.13, 13.10]):
        d = 0.24
        x = M(d, (T(MUD, t, d, hold=0.1, tau=0.06, hpf=90, lpf=6000, pre=0.005), 0, 0),
              (T(WETGRASS, [0.61, 1.55, 3.63, 4.70, 5.19][i], 0.15, hold=0.05, tau=0.04, hpf=200, lpf=5000), 0.01, -9),
              (T(GRASS, [22.23, 23.95, 28.00, 28.42, 28.96][i], 0.18, hold=0.06, tau=0.05, hpf=100, lpf=5000), 0.003, -7))
        add("stepWet", dsp.shelf(x, SR, 2500, -4, "high"), 0.003, 0.08)

    g("stepSnow")
    for t in [1.01, 1.91, 2.77, 3.67, 7.43]:
        d = 0.32
        x = S(SNOW, t - 0.005, d, r=1.1, hpf=90, lpf=10000, fin=0.005, fout=0.1)
        add("stepSnow", dsp.decay(x, SR, 0.08, 0.12), 0.005, 0.1)

    g("plant")
    for i, (t, s) in enumerate([(45.01, 66.47), (43.24, 62.59), (46.77, 67.34)]):
        d = 0.28
        x = M(d, (T(GRASS, t, d, hold=0.1, tau=0.07, hpf=80, lpf=9000), 0, 0),
              (T(GRASS, s, d, hold=0.1, tau=0.07, hpf=120, lpf=9000), 0.01, -4),
              (T(FALL3, 0.19, 0.2, r=1.0 + 0.06 * i, hold=0.04, tau=0.04, hpf=90), 0, -6),
              (X(SCUFF, [40.14, 48.13, 23.70][i], 0.22, 0.07, hpf=300, lpf=7000), 0.03, -14))
        add("plant", x)

    g("gear")
    for i, t in enumerate([12.95, 14.4, 15.5, 16.25]):
        d = 0.28
        tt = np.arange(int(d * SR)) / (d * SR)
        shape = np.sin(np.pi * tt ** 0.7) ** 1.2
        x = M(d, (S(CLOTH, t, d, hpf=200, lpf=8000), 0, 0),
              (S(FABRIC, [1.8, 2.0, 7.7, 10.0][i], d, hpf=250, lpf=7000), 0, -6),
              (clack(i + 7, 1.2, 0.08), 0.06 + 0.02 * i, -14),
              (T(RATTLE, [1.50, 4.17, 2.28, 5.71][i], 0.12, r=1.5, hold=0.02, tau=0.03, hpf=400, lpf=5000), 0.12, -16)) * shape
        add("gear", x, 0.02, 0.08)

    # ---- the QB ----
    g("breath")
    for t, d in [(0.15, 0.62), (1.24, 0.58), (3.98, 0.58), (6.69, 0.58)]:
        x = S(BREATH, t, d, r=0.97, hpf=140, lpf=6500, fin=0.04, fout=0.2)
        x = dsp.eq(shell(x, 0.3), SR, 3000, -2.5, 1.0)
        add("breath", x, 0.04, 0.2)

    # ---- whistle ----
    def whistle(t, d, r=0.94):
        x = S(WHISTLE, t, d, r=r, hpf=900, lpf=9000, fin=0.004, fout=0.08)
        x = dsp.eq(x, SR, 3200, -6, 1.0)
        x = dsp.shelf(x, SR, 5000, -5, "high")
        return x

    def shorten(t, src_d, d, r=1.0):
        """Keep the real attack and release, drop some of the steady middle."""
        x = whistle(t, src_d, r)
        n, xf = int(d * SR), int(0.03 * SR)
        head = int(n * 0.55)
        tail = x[len(x) - (n - head):]
        w = np.linspace(0, np.pi / 2, xf)
        mid = x[head: head + xf] * np.cos(w) + tail[:xf] * np.sin(w)
        return np.concatenate([x[:head], mid, tail[xf:]])

    g("whistle")
    add("whistle", shorten(0.765, 0.62, 0.38), 0.004, 0.09)
    add("whistle", shorten(9.475, 0.58, 0.32, 0.92), 0.004, 0.09)
    add("whistle", shorten(6.90, 0.65, 0.42, 0.96), 0.012, 0.09)
    g("whistleLong")
    add("whistleLong", whistle(12.715, 1.02), 0.004, 0.12)
    add("whistleLong", whistle(3.685, 1.02), 0.004, 0.12)

    # ---- huddle ----
    g("clap")
    claps = [0.62, 0.86, 1.12, 1.37, 1.61, 1.84, 2.07, 2.29, 2.54, 2.78, 3.03, 3.51, 4.01, 4.24]
    for i in range(2):
        rng2 = np.random.default_rng(100 + i)
        d = 0.26
        L = []
        order = rng2.permutation(len(claps))[:11]
        for j, c in enumerate(order):
            at = 0.0 if j < 2 else abs(rng2.normal(0.008, 0.008))
            L.append((T(CLAPS, claps[c], 0.2, r=rng2.uniform(0.85, 1.12), hold=0.06, tau=0.05, hpf=150, lpf=9000, win=0.03),
                      min(at, 0.035), 0 if j < 2 else rng2.uniform(-4, 0)))
        add("clap", M(d, *L))

    # ---- slow motion and replay ----
    g("heartbeat")
    for t in [1.09, 3.17]:
        d = 0.52
        x = lib.cut(HEART, SR, t - 0.005, d)
        x = dsp.hp(x, SR, 45)
        # a soft, low pulse under each beat rounds off the gated recording
        e = dsp.env(x, SR, 0.01)
        a1 = int(np.argmax(e[: int(0.15 * SR)]))
        a2 = int(0.2 * SR) + int(np.argmax(e[int(0.2 * SR):]))
        x = dsp.npk(x)
        for a, lvl in ((a1, -6), (a2, -10)):
            p = thump(85, 55, 0.34, 0.07)
            i0 = max(0, a - int(0.01 * SR))
            seg = p[: len(x) - i0]
            x[i0: i0 + len(seg)] += dsp.npk(seg) * dsp.undb(lvl)
        x = dsp.harmonics(x, SR, 160, 5, 1.1)
        x = dsp.shelf(dsp.lp(x, SR, 900), SR, 120, -3)
        add("heartbeat", x, 0.004, 0.08)

    def air(d, t, r0, r1, f0, f1, seed):
        n = int(d * SR)
        src = dsp.glide(lib.cut(WIND, SR, t, d * 2.2), r0, r1, n)
        src = dsp.fit(src, n)
        rng3 = np.random.default_rng(seed)
        noise = dsp.lp(rng3.standard_normal(n), SR, 3000)
        x = dsp.nrms(dsp.hp(src, SR, 120)) + 0.35 * dsp.nrms(noise)
        # crossfade between fixed bands to sweep the colour
        bands = np.geomspace(min(f0, f1), max(f0, f1), 6)
        pos = np.geomspace(f0, f1, n)
        y = np.zeros(n)
        for f in bands:
            b = dsp.nrms(dsp.bp(x, SR, f * 0.6, f * 1.8))
            w = np.maximum(0, 1 - np.abs(np.log(pos / f)) / np.log(bands[1] / bands[0]))
            y += b * w
        return y

    g("slowIn")
    d = 0.62
    tt = np.arange(int(d * SR)) / (d * SR)
    y = air(d, 3.0, 1.6, 0.6, 3000, 350, 5) * np.minimum(1, tt / 0.12) * (1 - tt) ** 1.2
    add("slowIn", y, 0.03, 0.15)
    g("slowOut")
    y = air(d, 8.0, 0.6, 1.6, 350, 3000, 6) * tt ** 1.3 * np.minimum(1, (1 - tt) / 0.15)
    add("slowOut", y, 0.05, 0.08)

    g("whoosh")
    for i, (k, t, r, lvl) in enumerate([(SWISH, 0.21, 0.9, 0), (SWISH, 0.21, 0.75, -2)]):
        d, at = 0.5, 0.2
        tt = np.arange(int(d * SR)) / (d * SR)
        shape = np.where(tt < 0.4, (tt / 0.4) ** 2, ((1 - tt) / 0.6) ** 1.6)
        x = M(d, (swing(k, t, d, at, r=r, hpf=200, lpf=6000, fin=0.05, fout=0.2), 0, lvl),
              (S(WIND, 5.0 + 4 * i, d, r=1.5, hpf=300, lpf=5000) * shape, 0, -2))
        add("whoosh", x, 0.04, 0.15, at)

    return out


# least low end kept (dB lost through 250 Hz) so heavy sounds keep their weight
FLOOR = {"hit": 1.8, "hitHeavy": 2.8, "sack": 3.2, "bodyfall": 3.0, "kick": 2.2, "bounce": 2.0,
         "handoff": 2.5, "catch": 1.5, "snap": 1.5, "clash": 1.8, "plant": 1.2}


def finish(c):
    """Clean, balance and level one clip. Returns (audio, hit seconds, gain reduction)."""
    target, kind, loss = GROUPS[c["group"]]
    floor = FLOOR.get(c["group"], 0.0)
    x = np.asarray(c["x"], float)
    x = x - x.mean()
    if kind != "soft":
        x = dsp.hp(x, SR, 65)
    if kind in ("impact", "step"):
        if dsp.hp_loss(x, SR) > loss + 2:
            x = dsp.harmonics(x, SR, 220, 4, 0.2)
        x = dsp.balance(x, SR, loss, min_loss=floor)
        x = dsp.compress(x, SR, -12, 2.5, 0.002, 0.04)
        x = dsp.densify(x, SR, target)
        x = dsp.hp(x, SR, 55)
        x = dsp.balance(x, SR, loss + 0.5)
    elif kind == "move":
        x = dsp.balance(x, SR, loss)
        x = dsp.compress(x, SR, -14, 2.5, 0.005, 0.08)
        x = dsp.densify(x, SR, target, strength=0.6)
    if kind in ("impact", "step") and c["group"] not in ("clash", "sack"):
        # drop dead air after the tail
        e = dsp.env(x, SR, 0.01)
        last = np.flatnonzero(e > e.max() * dsp.undb(-50))[-1]
        x = x[: max(int(0.12 * SR), min(len(x), last + int(0.02 * SR)))]
    d = len(x) / SR
    fin = c["fin"] if c["fin"] is not None else 0.002
    fout = c["fout"] if c["fout"] is not None else min(0.12, d * 0.4)
    x = dsp.fade(x, SR, fin, fout)
    y, gr = dsp.normalize(x, SR, target, ceiling=-3.5, max_gr=7)
    y = dsp.fade(y, SR, 0.001, 0.01)
    y[0] = y[-1] = 0.0
    hit = c["hit"]
    if hit is None:
        a = np.abs(y)
        if kind == "impact":
            ref = a[: int(0.03 * SR)].max()
            hit = min(np.argmax(a > 0.5 * ref) / SR, 0.01)
        elif kind in ("step", "soft", "tone"):
            hit = np.argmax(a > 0.5 * a.max()) / SR
        else:
            hit = np.argmax(dsp.env(y, SR, 0.02)) / SR
    return y, round(float(hit), 4), gr


def level_group(done):
    """Where a very short transient cannot reach the target, bring its whole
    group to one shared level (no lower than 4 dB under target)."""
    groups = {}
    for cid, (y, _, _) in done.items():
        groups.setdefault(cid.rsplit(".", 1)[0], []).append(cid)
    for name, ids in groups.items():
        lv = {i: dsp.max_loudness(done[i][0], SR) for i in ids}
        goal = max(min(lv.values()), GROUPS[name][0] - 4)
        for i in ids:
            if lv[i] > goal + 0.3:
                y, hit, gr = done[i]
                done[i] = (y * dsp.undb(goal - lv[i]), hit, gr)
    return done
