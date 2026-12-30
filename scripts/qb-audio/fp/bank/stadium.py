"""Recipes for stadium.mp3: crowd loops, crowd reactions, horn and weather."""
import numpy as np
from scipy import ndimage

import dsp
import lib

SR = 24000

# Sources
MATCH = 611816  # 60,000 people in an open stadium
THUMPS = (93.4, 103.6, 106.7, 113.6, 121.8, 125.2, 134.2, 142.4)  # knocks on the microphone
HALL, ARENA, HALL2 = 360703, 635492, 211146  # crowds at rest
CONCERT, OUTDOOR, PARTY = 130568, 453863, 637468
CHEER, CHARGE, CHEERCLAP = 763829, 763820, 763815
RISE1, RISE2 = 763882, 763883
APPL_OUT, APPL_HALL, APPL_200, APPL_A, APPL_C = 57587, 277021, 40719, 763812, 763814
OOH, AAH, OUCH, GASP = 324890, 324896, 324897, 324895
GASP1, GASP2, GASP3, GASP4, GASP5 = 763875, 763876, 763870, 763871, 763869
SIGH, GROAN = 763880, 763877  # GROAN: skip 1-2.7 s, where one voice may say words
BOO, BOO_BIG, BOO_BIG2, BOO_SMALL = 763807, 25270, 25271, 324893
HORN, RAIN, RAIN2, GUSTS = 99630, 200272, 160699, 454092

XF = 2.0  # loop crossfade


def dethump(x, t0):
    """Replace each knock with the crowd half a second away from it."""
    w, sh = int(0.7 * SR), int(0.9 * SR)
    for th in THUMPS:
        a = int((th - 0.1 - t0) * SR)
        if a + w <= 0 or a >= len(x):
            continue
        b = a - sh if a - sh >= 0 else a + sh
        if a < 0 or a + w > len(x) or b + w > len(x):
            continue
        m = np.ones(w)
        f = int(0.1 * SR)
        m[:f] = np.linspace(0, 1, f)
        m[-f:] = np.linspace(1, 0, f)
        x[a: a + w] = x[a: a + w] * np.cos(m * np.pi / 2) + x[b: b + w] * np.sin(m * np.pi / 2)
    return x


def raw(key, t, d, r=1.0, hpf=90, lpf=None):
    lead = 0.1
    x = lib.cut(key, SR, t, d * r + lead + 0.05, pre=lead)
    if key == MATCH:
        x = dsp.hp(dethump(x, t - lead), SR, 130)
    x = dsp.hp(x, SR, hpf)
    if lpf:
        x = dsp.lp(x, SR, lpf)
    return dsp.fit(dsp.rate(x[int(lead * SR):], r), int(d * SR))


def kw(x):
    return dsp.rms(dsp.kweight(x, SR))


def tame(x, over=4.0, win=0.08):
    """Pull down single voices or claps that stick out of a bed."""
    e = dsp.env(x, SR, win)
    ref = np.median(e)
    g = np.minimum(1, (ref * dsp.undb(over)) / np.maximum(e, 1e-9)) ** 0.8
    g = ndimage.minimum_filter1d(g, int(win * SR))
    return x * ndimage.uniform_filter1d(g, int(win * SR))


def B(key, t, d, r=1.0, even=0.8, hpf=90, lpf=None, over=4.0):
    """An evened, level-matched stretch for a bed."""
    x = raw(key, t, d, r, hpf, lpf)
    x = dsp.level(x, SR, 1.5, even)
    x = tame(x, over)
    return x * 0.1 / kw(x)


def chain(d, *segs, xf=1.5):
    """Join stretches with equal-power crossfades up to length d."""
    n = int(xf * SR)
    w = np.linspace(0, np.pi / 2, n)
    out = segs[0]
    for s in segs[1:]:
        out = np.concatenate([out[:-n], out[-n:] * np.cos(w) + s[:n] * np.sin(w), s[n:]])
    assert len(out) >= int(d * SR), (len(out) / SR, d)
    return out[: int(d * SR)]


def M(d, *layers):
    return dsp.mix(int(d * SR), SR, layers)


def loop(d, *layers, wet=0.15, even=0.6, tone=None):
    x = M(d + XF, *layers)
    if tone:
        x = tone(x)
    y = dsp.loopify(x, SR, XF)
    if wet:
        y = dsp.verb_loop(y, SR, wet, 2.2)
    return dsp.level(y, SR, 2.0, even, circular=True)


def R(key, t, d, r=1.0, fin=0.08, fout=0.4, hpf=110, lpf=None, fall=0.0):
    """A reaction take, matched on its loudest moment."""
    x = raw(key, t, d, r, hpf, lpf)
    if fall:
        x = dsp.fit(dsp.glide(raw(key, t, d * 1.05, r, hpf, lpf), 1 + fall / 2, 1 - fall / 2, len(x)), len(x))
    x = x * dsp.undb(-20 - dsp.max_loudness(x, SR))
    return dsp.fade(x, SR, fin, fout)


def shape(x, attack, hold, depth=18.0):
    """Swell in, hold, then fall away by `depth` dB, slowly at first."""
    t = np.arange(len(x)) / SR
    d = len(x) / SR
    up = np.minimum(1, t / attack)
    down = dsp.undb(-depth * np.clip((t - hold) / max(d - hold, 1e-3), 0, 1) ** 1.3)
    return x * up * down


def space(x, d, wet=0.3, t60=2.2, seed=7):
    return dsp.fit(dsp.verb(x, SR, wet, t60, True, seed), int(d * SR))


def crowd(key, t, d, r=1.0, **kw_):
    """One small-crowd take with a quieter, slightly lower copy behind it."""
    return M(d, (R(key, t, d, r, **kw_), 0, 0), (R(key, t, d, r * 0.94, **kw_), 0.07, -7))


def build():
    out = {}

    def add(name, x, loop_=False, fin=0.03, fout=0.5, hit=None):
        n = sum(1 for k in out if k.rsplit(".", 1)[0] == name) + 1
        out[f"{name}.{n}"] = dict(x=x, loop=loop_, fin=fin, fout=fout, hit=hit, group=name)

    g = lib.B.group

    # ---- beds ----
    g("bed.murmur")
    soft = lambda x: dsp.shelf(dsp.eq(x, SR, 2500, -2, 0.7), SR, 4000, -4, "high")
    d = 21.0
    add("bed.murmur", loop(d, (B(HALL, 2.0, d + XF, 0.97), 0, 0), (B(MATCH, 59.0, d + XF, lpf=5000), 0, -3),
                           (B(ARENA, 10.0, d + XF, 0.95, lpf=4000), 0, -4), (B(HALL2, 2.0, d + XF, lpf=5000), 0, -6),
                           wet=0.25, tone=soft), True)
    d = 26.0
    add("bed.murmur", loop(d, (B(HALL, 27.0, d + XF), 0, 0), (chain(d + XF, B(MATCH, 503.0, 15.0, lpf=5000), B(MATCH, 400.0, 15.0, lpf=5000)), 0, -4),
                           (B(ARENA, 40.0, d + XF, lpf=4000), 0, -4), (B(HALL2, 26.0, d + XF, 0.96, lpf=5000), 0, -6),
                           wet=0.25, tone=soft), True)

    g("bed.excite")
    mid = lambda x: dsp.eq(x, SR, 300, -2, 0.8)
    d = 12.5
    add("bed.excite", loop(d, (B(MATCH, 102.5, d + XF), 0, 0), (B(MATCH, 150.0, d + XF), 0, -4),
                           (B(PARTY, 6.0, d + XF, 0.95, lpf=6000), 0, -8), wet=0.15, tone=mid), True)
    d = 14.5
    add("bed.excite", loop(d, (B(MATCH, 366.0, d + XF), 0, 0), (B(MATCH, 117.0, d + XF, 0.97), 0, -3),
                           (B(MATCH, 12.0, d + XF, 0.96), 0, -7), wet=0.15, tone=mid), True)

    g("bed.roar")
    big = lambda x: dsp.shelf(dsp.eq(x, SR, 300, -2.5, 0.8), SR, 2500, 2, "high")
    d = 12.5
    add("bed.roar", loop(d, (B(MATCH, 86.6, d + XF), 0, 0), (B(MATCH, 0.8, d + XF, 0.97), 0, -4),
                         (B(CHEER, 1.2, d + XF, 0.86, lpf=7000), 0, -6), (B(CONCERT, 1.0, d + XF), 0, -7),
                         wet=0.12, even=0.7, tone=big), True)
    d = 14.0
    add("bed.roar", loop(d, (chain(d + XF, B(MATCH, 338.2, 9.5), B(MATCH, 4.0, 9.0, 0.95)), 0, 0),
                         (B(MATCH, 87.0, d + XF, 0.94), 0, -4),
                         (B(CONCERT, 2.5, d + XF, 0.97), 0, -6),
                         (chain(d + XF, B(CHARGE, 1.2, 8.5, 0.92, lpf=7000), B(CHEER, 4.0, 9.5, 0.9, lpf=7000)), 0, -7),
                         wet=0.12, even=0.7, tone=big), True)

    # ---- celebrations ----
    g("react.td")
    for i, (d, t, t2) in enumerate([(7.5, 86.2, 0.5), (8.0, 338.0, 94.5)]):
        x = M(d, (B(MATCH, t, d, even=0.6, over=8), 0, 0), (B(MATCH, t2, d, even=0.6, over=8), 0.05, -5),
              (R(CHEER, [0.95, 5.0][i], d, 0.93), 0.0, -2),
              (R(CHARGE, [0.85, 1.5][i], d, 0.95), 0.1, -6),
              (R(OUTDOOR, [0.2, 2.0][i], d), 0.1, -7),
              (B(APPL_A, 1.0 + 2 * i, d), 0.5, -18))
        x = shape(big(x), 0.45, 3.0 + 0.4 * i, 26)
        add("react.td", space(x, d, 0.18, 2.4, 11 + i), fin=0.05, fout=2.0)

    g("react.big")
    for i, (d, t) in enumerate([(3.8, 0.4), (4.2, 88.0), (4.5, 341.5)]):
        ck, ct = [(CHEER, 0.95), (CHARGE, 0.85), (CHEER, 7.0)][i]
        x = M(d, (B(MATCH, t, d, even=0.5, over=8), 0, 0), (R(ck, ct, d, 0.95), 0.0, -2),
              (R(OUTDOOR, [0.1, 3.0, 5.5][i], d), 0.05, -6), (B(APPL_C, 3.0 + 3 * i, d), 0.25, -17))
        x = shape(big(x), 0.35, 1.4 + 0.25 * i, 20)
        add("react.big", space(x, d, 0.2, 2.2, 21 + i), fin=0.05, fout=1.2)

    g("react.cheer")
    for i, d in enumerate([2.2, 2.5, 2.7]):
        x = M(d, (R(CHEER, [0.95, 3.5, 9.0][i], d, 0.95), 0, 0),
              (R(MATCH, [122.5, 114.0, 366.0][i], d), 0, -3),
              (R(RISE2 if i == 1 else CHARGE, [3.0, 8.0, 6.0][i], d), 0.05, -6),
              (R(CHEERCLAP, [1.2, 4.0, 6.5][i], d), 0.1, -12))
        x = shape(mid(x), 0.3, 0.8 + 0.2 * i, 18)
        add("react.cheer", space(x, d, 0.2, 2.0, 31 + i), fin=0.04, fout=0.9)

    g("react.applause")
    for i, d in enumerate([2.7, 3.0, 3.2]):
        k, t = [(APPL_HALL, 0.6), (APPL_A, 0.9), (APPL_C, 0.7)][i]
        x = M(d, (R(k, t, d), 0, 0), (R(APPL_OUT, 0.1 + 1.2 * i, d), 0.03, -2),
              (R(APPL_200, 1.0 + 3 * i, d, 0.95), 0.08, -5))
        x = shape(dsp.shelf(x, SR, 5000, -3, "high"), 0.4, 1.0 + 0.2 * i, 22)
        add("react.applause", space(x, d, 0.3, 2.0, 41 + i), fin=0.06, fout=1.0)

    # ---- near misses and letdowns ----
    def under(t, d, attack=0.3, hold=0.8):
        """Recorded stadium texture that swells with the reaction."""
        return shape(B(MATCH, t, d, even=0.5, over=8, lpf=2500), attack, hold * 0.9, 20)

    g("react.ooh")
    takes = [
        (2.1, [(GASP2, 0.95, 0.95), (OOH, 11.8, 1.15), (GASP3, 0.7, 0.9), (GASP, 0.75, 0.9)]),
        (2.3, [(GASP1, 0.5, 1.0), (OOH, 1.05, 1.1), (GASP4, 0.55, 0.9), (AAH, 12.05, 0.95)]),
        (2.5, [(GASP1, 0.5, 0.93), (GASP2, 0.95, 0.88), (OOH, 11.8, 1.05), (GASP5, 0.75, 0.9)]),
    ]
    for i, (d, ts) in enumerate(takes):
        L = [(crowd(k, t, d, r, fin=0.06, fout=0.5, lpf=6000), 0.04 * j, [0, -3, -5, -7][j]) for j, (k, t, r) in enumerate(ts)]
        L.append((under([8.0, 96.0, 344.0][i], d), 0.05, -7))
        x = shape(M(d, *L), 0.2, 0.9 + 0.2 * i, 18)
        add("react.ooh", space(x, d, 0.22, 2.0, 51 + i), fin=0.04, fout=0.8)

    g("react.groan")
    takes = [
        (2.7, [(AAH, 12.05, 0.88), (SIGH, 2.9, 1.0), (OUCH, 15.3, 0.92), (GROAN, 3.9, 1.0)]),
        (3.0, [(SIGH, 0.95, 1.0), (OUCH, 7.2, 0.95), (AAH, 1.2, 0.95), (GASP2, 0.95, 0.85)]),
        (3.2, [(AAH, 5.95, 1.0), (SIGH, 1.0, 0.95), (GROAN, 2.8, 0.94), (OUCH, 11.6, 0.88)]),
    ]
    for i, (d, ts) in enumerate(takes):
        L = [(crowd(k, t, d, r, fin=0.1, fout=0.6, lpf=5000, fall=0.07), 0.05 * j, [0, -2, -4, -6][j]) for j, (k, t, r) in enumerate(ts)]
        L.append((under([14.0, 98.0, 346.0][i], d, 0.4, 1.0), 0.05, -7))
        x = shape(M(d, *L), 0.25, 1.0 + 0.2 * i, 20)
        add("react.groan", space(x, d, 0.22, 2.0, 61 + i), fin=0.05, fout=1.0)

    g("react.boo")
    for i, d in enumerate([3.2, 3.6]):
        x = M(d, (R(BOO_BIG, [15.0, 6.0][i], d, 0.97), 0, 0), (R(BOO_BIG, [18.5, 9.5][i], d, 0.93), 0.08, -4),
              (R(BOO_SMALL, 0.8, d, [1.0, 0.92][i]), 0.0, -3),
              (R(BOO, 0.8, d, 0.97) if i == 0 else R(BOO_BIG2, 5.0, d, 0.95), 0.1, -5))
        x = shape(x, 0.4, 1.6 + 0.3 * i, 18)
        add("react.boo", space(x, d, 0.2, 2.0, 71 + i), fin=0.08, fout=1.1)

    g("react.rise")
    for i, (k, t) in enumerate([(RISE1, 3.2), (RISE2, 5.5)]):
        d = 2.8
        x = M(d, (B(k, t, d, even=0.8, over=8), 0, 0), (B(MATCH, [108.0, 368.0][i], d, even=0.8, over=8), 0, -2),
              (B(CHEER, 2.0 + 5 * i, d, 0.95, even=0.8, over=8), 0, -8))
        x = space(x, d, 0.2, 2.0, 81 + i)
        u = np.clip(np.arange(len(x)) / SR / 2.5, 0, 1)
        # open up the top end as the crowd rises
        dark = dsp.lp(x, SR, 1500)
        x = dark * (1 - u) + x * u
        x = x * dsp.undb(-20 * (1 - u) ** 1.2)
        add("react.rise", x, fin=0.1, fout=0.3, hit=2.5)

    # ---- horn ----
    g("horn")
    d, hold = 2.8, 1.5
    h = dsp.fade(raw(HORN, 0.15, hold, hpf=70), SR, 0.06, 0.25)
    fifth = dsp.fade(raw(HORN, 1.5, hold, 1.5, hpf=150), SR, 0.08, 0.25)
    x = M(hold, (h * 0.1 / kw(h), 0, 0), (fifth * 0.1 / kw(fifth), 0.01, -9))
    x = dsp.harmonics(x, SR, 300, 3, 0.3)
    x = dsp.lp(dsp.eq(x, SR, 700, 3, 0.8), SR, 5000)
    add("horn", space(x, d, 0.45, 3.0, 91), fin=0.02, fout=0.9, hit=0.05)

    # ---- weather ----
    g("amb.rain")
    d = 10.5
    add("amb.rain", loop(d, (B(RAIN, 12.0, d + XF, even=0.6, hpf=150, over=10), 0, 0),
                         (B(RAIN2, 22.0, d + XF, even=0.6, hpf=150, over=10), 0, -5), wet=0,
                         tone=lambda x: dsp.shelf(x, SR, 5000, -4, "high")), True)
    g("amb.wind")
    d = 11.0
    add("amb.wind", loop(d, (B(GUSTS, 58.0, d + XF, even=0.5, hpf=110, over=8), 0, 0), wet=0, even=0.4), True)
    return out


TARGET = -19.6  # lands on -20 after low-bitrate encoding


def finish(c):
    x = np.asarray(c["x"], float)
    x = x - x.mean()
    if c["loop"]:
        x = dsp.circ(lambda y: dsp.hp(y, SR, 70), x, SR)
        x = x * dsp.undb(TARGET - dsp.integrated(x, SR))
        over = dsp.true_peak(x) + 4.0
        gr = 0.0
        if over > 0:
            gr = over
            for _ in range(3):
                x = dsp.circ(lambda y: dsp.limit(y, SR, -4.0), x, SR)
                x = x * dsp.undb(TARGET - dsp.integrated(x, SR))
            x = dsp.circ(lambda y: dsp.limit(y, SR, -4.0), x, SR)
        return x, None, gr
    x = dsp.hp(x, SR, 70)
    x = dsp.compress(x, SR, -6, 1.6, 0.01, 0.2)
    x = dsp.fade(x, SR, c["fin"], c["fout"])
    y, gr = dsp.normalize(x, SR, -17.6, ceiling=-4.0, max_gr=6, clip=False)
    y = dsp.fade(y, SR, 0.005, 0.02)
    y[0] = y[-1] = 0.0
    hit = c["hit"] if c["hit"] is not None else np.argmax(dsp.env(y, SR, 0.2)) / SR
    return y, round(float(hit), 3), gr


def level_group(done):
    return done
