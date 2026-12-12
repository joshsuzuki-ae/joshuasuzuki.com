#!/usr/bin/env python3
"""Process the rendered voices, build the crowd and the effects, and pack
everything into MP3 sprites plus qb/audio/manifest.json.

    python3 scripts/qb-audio/build.py WORK

Needs numpy, scipy, soundfile and ffmpeg (libmp3lame). Deterministic: the
random layering is seeded, so a rebuild gives the same files.

Sprites (all mono MP3, which Chrome, Safari and iOS decode):
  sfx.mp3     radio squelch/static and field effects, loaded first
  coach.mp3   the coach's radio calls, 16 kHz 16 kbps (the radio band ends at 3.4 kHz)
  qb.mp3      the QB at the line, 16 kHz 24 kbps
  crowd.mp3   crowd beds (loops), chant and reactions
  relay.mp3   the QB relaying the call in the huddle ("r.*"), loaded first
              of the sprites below
  coach-hot.mp3, qb-hot.mp3   the voices' hotter intensity tiers ("<id>@1",
              "<id>@2"), which the engine loads after the four above

Each sprite starts with a 15 ms 1 kHz burst at MARKER seconds. Some MP3 decoders trim the
encoder delay and some don't; the runtime finds the click and shifts every
offset by the difference.
"""
import argparse
import json
import os
import subprocess

import numpy as np
import soundfile as sf
from scipy import signal

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "qb", "audio")
MARKER = 0.05
PAD = 0.08  # silence around every clip in a sprite
TAIL = 0.4  # loop tails: a copy of the loop start after its end
RNG = np.random.default_rng(1990)


# ---------- helpers ----------

def load(path, sr):
    """Any format ffmpeg reads -> mono float32 at sr."""
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"],
        check=True, capture_output=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)


def resample(x, sr_in, sr_out):
    if sr_in == sr_out:
        return x
    g = np.gcd(sr_in, sr_out)
    return signal.resample_poly(x, sr_out // g, sr_in // g)


def bp(x, sr, lo=None, hi=None, order=4):
    if lo and hi:
        sos = signal.butter(order, [lo, hi], "bandpass", fs=sr, output="sos")
    elif lo:
        sos = signal.butter(order, lo, "highpass", fs=sr, output="sos")
    else:
        sos = signal.butter(order, hi, "lowpass", fs=sr, output="sos")
    return signal.sosfilt(sos, x)


def peak_eq(x, sr, f0, gain_db, q=1.0):
    a = 10 ** (gain_db / 40)
    w = 2 * np.pi * f0 / sr
    alpha = np.sin(w) / (2 * q)
    b = [1 + alpha * a, -2 * np.cos(w), 1 - alpha * a]
    den = [1 + alpha / a, -2 * np.cos(w), 1 - alpha / a]
    return signal.lfilter(b, den, x)


def compress(x, sr, thresh_db=-24, ratio=4, attack=0.003, release=0.08):
    env = np.abs(x)
    a_att = np.exp(-1 / (attack * sr))
    a_rel = np.exp(-1 / (release * sr))
    out = np.empty_like(env)
    level = 0.0
    for i, v in enumerate(env):
        coef = a_att if v > level else a_rel
        level = coef * level + (1 - coef) * v
        out[i] = level
    db = 20 * np.log10(out + 1e-9)
    over = np.maximum(0, db - thresh_db)
    gain = 10 ** (-over * (1 - 1 / ratio) / 20)
    return x * gain


def rms_db(x):
    loud = x[np.abs(x) > 0.02 * (np.max(np.abs(x)) + 1e-9)]
    return 20 * np.log10(np.sqrt(np.mean(loud ** 2)) + 1e-9) if len(loud) else -99


def norm_rms(x, target_db, ceiling=0.95):
    x = x * 10 ** ((target_db - rms_db(x)) / 20)
    pk = np.max(np.abs(x)) + 1e-9
    return x * (ceiling / pk) if pk > ceiling else x


def fade(x, sr, fin=0.005, fout=0.02):
    x = x.copy()
    i, o = int(fin * sr), int(fout * sr)
    if i:
        x[:i] *= np.linspace(0, 1, i)
    if o:
        x[-o:] *= np.linspace(1, 0, o)
    return x


def env_exp(n, sr, decay):
    return np.exp(-np.arange(n) / (decay * sr))


def reverb_ir(sr, t60=2.2, predelay=0.03, damp=3500, early=True):
    n = int(sr * t60)
    t = np.arange(n) / sr
    noise = RNG.standard_normal(n) * 10 ** (-3 * t / t60)
    noise = bp(noise, sr, hi=damp, order=2)
    ir = np.zeros(n + int(predelay * sr))
    ir[int(predelay * sr):] = noise
    if early:
        for d, g in [(0.011, 0.6), (0.023, 0.45), (0.041, 0.35), (0.067, 0.25)]:
            ir[int(d * sr)] += g * 3
    return ir / np.sqrt(np.sum(ir ** 2))


def wet(x, sr, mix, **kw):
    r = signal.fftconvolve(x, reverb_ir(sr, **kw))[: len(x) + int(sr * kw.get("t60", 2.2))]
    dry = np.concatenate([x, np.zeros(len(r) - len(x))])
    r *= np.sqrt(np.mean(x ** 2)) / (np.sqrt(np.mean(r ** 2)) + 1e-12)
    return (1 - mix) * dry + mix * r


def loopify(x, sr, xfade=1.5):
    """Crossfade the end into the start so the result loops seamlessly."""
    n = int(xfade * sr)
    body = x[: len(x) - n].copy()
    t = np.linspace(0, np.pi / 2, n)
    body[:n] = body[:n] * np.sin(t) + x[len(x) - n:] * np.cos(t)
    return body


def stretch_rate(x, rate):
    """Tape-style speed change: pitch and tempo move together."""
    n = int(len(x) / rate)
    return np.interp(np.arange(n) * rate, np.arange(len(x)), x)


def place(dst, src, at, gain=1.0):
    i = int(at)
    if i < 0:
        src, i = src[-i:], 0
    if i >= len(dst):
        return
    j = min(len(dst), i + len(src))
    dst[i:j] += src[: j - i] * gain


# ---------- voices ----------

def tempo(x, sr, rate):
    """Faster by `rate` with the pitch kept (ffmpeg atempo)."""
    out = subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(sr), "-ac", "1", "-i", "-", "-af", f"atempo={rate}", "-f", "f32le", "-"],
        input=np.asarray(x, dtype=np.float32).tobytes(), capture_output=True, check=True,
    ).stdout
    return np.frombuffer(out, dtype=np.float32).astype(np.float64)


def coach_radio(x, sr_in, sr, rate=1.1):
    """Helmet radio: the NFL's is digital, so band-limited and compressed
    through a small speaker rather than crackly. A coordinator gets the call
    out in 3-5 s, so the words are squeezed a little more, pitch kept."""
    x = tighten(trim(tempo(resample(x, sr_in, sr), sr, rate), sr), sr, max_gap=0.06)
    x = bp(x, sr, lo=320, order=4)
    x = bp(x, sr, hi=3300, order=6)
    x = peak_eq(x, sr, 1700, 5, q=0.8)
    x = norm_rms(x, -20, ceiling=1.0)
    x = compress(x, sr, thresh_db=-28, ratio=8, attack=0.002, release=0.05)
    x = norm_rms(x, -14, ceiling=10)
    x = np.tanh(1.2 * x) / np.tanh(1.2)
    x = bp(x, sr, hi=3500, order=4)
    return norm_rms(x, -15)


def qb_shout(x, sr_in, sr, speedup=1.06):
    """Line calls: sped up ~6% (pitch rises with it, like a raised voice),
    presence boost, compression, and the open-stadium slap off the stands."""
    x = stretch_rate(x, speedup)
    x = resample(x, sr_in, sr)
    x = bp(x, sr, lo=140, order=2)
    x = peak_eq(x, sr, 3000, 6, q=0.7)
    x = peak_eq(x, sr, 250, -3, q=0.8)
    x = norm_rms(x, -20, ceiling=1.0)
    x = compress(x, sr, thresh_db=-26, ratio=5, attack=0.004, release=0.09)
    x = norm_rms(x, -13, ceiling=10)
    x = np.tanh(1.3 * x) / np.tanh(1.3)
    slap = np.zeros(len(x) + int(0.2 * sr))
    slap[: len(x)] += x
    slap[int(0.11 * sr): int(0.11 * sr) + len(x)] += 0.12 * bp(x, sr, hi=2500)
    x = wet(slap, sr, 0.10, t60=1.4, damp=3000)
    return norm_rms(trim_tail(x, sr), -14)


def qb_field(x, sr_in, sr, level=-14):
    """Calls at the line on a mic'd-up body mic: close and dry (no room), tight
    trims, an even level, the 1-4 kHz push of a voice raised over a crowd and a
    touch of drive when he shouts into it."""
    x = tighten(trim(resample(x, sr_in, sr), sr), sr)
    x = bp(x, sr, lo=150, order=2)
    x = bp(x, sr, hi=7500, order=4)
    x = peak_eq(x, sr, 2500, 3, q=0.7)
    x = peak_eq(x, sr, 300, -2, q=0.8)
    x = norm_rms(x, -20, ceiling=1.0)
    x = compress(x, sr, thresh_db=-24, ratio=4, attack=0.003, release=0.06)
    x = norm_rms(x, -16, ceiling=10)
    x = np.tanh(1.2 * x) / np.tanh(1.2)
    return norm_rms(trim(x, sr), level)


def tighten(x, sr, max_gap=0.15, floor_db=-35):
    """Shorten the pauses inside a call ("Kill! ... Kill!") to max_gap, so
    the cadence stays tight and even."""
    hop = int(0.01 * sr)
    env = np.array([np.sqrt(np.mean(x[i:i + hop] ** 2)) for i in range(0, len(x) - hop + 1, hop)])
    if not len(env):
        return x
    quiet = env < env.max() * 10 ** (floor_db / 20)
    keep, i, n = [], 0, len(quiet)
    while i < n:
        j = i
        while j < n and quiet[j] == quiet[i]:
            j += 1
        if quiet[i] and i > 0 and j < n and (j - i) * hop > max_gap * sr:
            # Keep the edges of the pause and drop its middle, crossfaded.
            half = int(max_gap * sr / 2)
            a, b = i * hop + half, j * hop - half
            keep.append(slice(i * hop, a))
            i0 = b
        else:
            i0 = i * hop
        keep.append(slice(i0, j * hop))
        i = j
    keep.append(slice(n * hop, len(x)))
    return np.concatenate([x[s] for s in keep])


def qb_huddle(x, sr_in, sr):
    """The QB relaying the call in the huddle: close and dry (no radio, no
    field mic), quick and even, a little quieter than his calls at the line."""
    x = tighten(trim(resample(x, sr_in, sr), sr), sr, max_gap=0.1)
    x = bp(x, sr, lo=110, order=2)
    x = peak_eq(x, sr, 200, 1.5, q=0.9)
    x = peak_eq(x, sr, 3200, 2, q=0.8)
    x = norm_rms(x, -20, ceiling=1.0)
    x = compress(x, sr, thresh_db=-24, ratio=3, attack=0.004, release=0.07)
    return norm_rms(trim(x, sr), -16)


def trim(x, sr, floor_db=-40):
    """Cut the silence and breath before and after a call."""
    thr = np.max(np.abs(x)) * 10 ** (floor_db / 20)
    idx = np.nonzero(np.abs(x) > thr)[0]
    if not len(idx):
        return x
    return fade(x[max(0, idx[0] - int(0.01 * sr)): idx[-1] + int(0.015 * sr)], sr, 0.003, 0.02)


def trim_tail(x, sr, floor_db=-50):
    thr = np.max(np.abs(x)) * 10 ** (floor_db / 20)
    idx = np.nonzero(np.abs(x) > thr)[0]
    return fade(x[: idx[-1] + int(0.02 * sr)] if len(idx) else x, sr, 0.003, 0.03)


# ---------- crowd ----------

def crowd_vox(work, sr, line):
    d = os.path.join(work, "crowdvox")
    out = []
    for f in sorted(os.listdir(d)):
        if f.startswith(line + "."):
            y = load(os.path.join(d, f), sr)
            idx = np.nonzero(np.abs(y) > 0.01)[0]
            if len(idx):
                out.append(y[idx[0]: idx[-1]])
    return out


def scatter(n_samples, sr, clips, count, rate=(0.85, 1.15), gain=(0.3, 1.0), times=None, distance=True):
    out = np.zeros(n_samples)
    for k in range(count):
        c = clips[RNG.integers(len(clips))]
        c = stretch_rate(c, RNG.uniform(*rate))
        if distance:
            c = bp(c, sr, hi=RNG.uniform(2500, 6000), order=2)
        at = times[k] if times is not None else RNG.uniform(-0.3, n_samples / sr)
        if at < 0:
            c = c[int(-at * sr):]
            at = 0
        place(out, c, at * sr, RNG.uniform(*gain))
    return out


def shaped_noise(n, sr, lo=250, hi=2500):
    return bp(RNG.standard_normal(n), sr, lo, hi, order=2)


def build_crowd(work, sr):
    src = os.path.join(work, "src")
    big = load(os.path.join(src, "crowd_large.wav"), sr)
    unfa = load(os.path.join(src, "crowd_unfa.flac"), sr)
    applause = load(os.path.join(src, "applause.wav"), sr)
    hurray = load(os.path.join(src, "clap_hurray.ogg"), sr)
    boo = load(os.path.join(src, "boo.wav"), sr)
    yell = crowd_vox(work, sr, "yeah") + crowd_vox(work, sr, "woo") + crowd_vox(work, sr, "letsgo") + crowd_vox(work, sr, "come")
    ohh, nooo, boos = crowd_vox(work, sr, "ohh"), crowd_vox(work, sr, "no"), crowd_vox(work, sr, "boo")
    out = {}

    # Murmur: a thousand people talking, pushed back into a big bowl.
    L = int(18 * sr)
    m = big[int(20 * sr): int(20 * sr) + L] + 0.5 * unfa[int(5 * sr): int(5 * sr) + L]
    m = bp(bp(m, sr, lo=110, order=2), sr, hi=6500, order=2)
    m = wet(m, sr, 0.45, t60=2.4)[:L]
    out["bed.murmur"] = ("loop", norm_rms(loopify(m, sr), -18))

    # Roar: recorded cheering and applause layered with ~400 synthetic fans
    # yelling, then the bowl.
    L = int(13 * sr)
    r = np.zeros(L)
    for k in range(6):
        h = stretch_rate(hurray, RNG.uniform(0.9, 1.1))
        h = np.tile(h, 3)
        st = RNG.integers(0, len(h) - L)
        r += 0.5 * h[st: st + L]
    a = np.tile(applause[int(0.5 * sr): int(5.5 * sr)], 4)
    r += 0.5 * a[:L] + 0.4 * a[int(2.1 * sr): int(2.1 * sr) + L]
    r += 0.35 * unfa[:L] / (np.sqrt(np.mean(unfa ** 2)) + 1e-9) * np.sqrt(np.mean(r ** 2))
    v = scatter(L, sr, yell, 420)
    r = r / (np.sqrt(np.mean(r ** 2)) + 1e-9) + 0.9 * v / (np.sqrt(np.mean(v ** 2)) + 1e-9)
    r += 0.5 * shaped_noise(L, sr) * (1 + 0.2 * np.sin(np.arange(L) / sr * 2 * np.pi * 0.23))
    r = wet(r, sr, 0.5, t60=2.6)[:L]
    out["bed.roar"] = ("loop", norm_rms(loopify(r, sr), -15))

    # DE-FENSE: two syllables then two stomp-claps, about 100 bpm.
    dee, fense = split_defense(crowd_vox(work, sr, "defense"), sr)
    period = 2.0
    L = int(period * 4 * sr)
    ch = np.zeros(L)
    for cyc in range(4):
        t0 = cyc * period
        for clips, at in ((dee, 0.0), (fense, 0.42)):
            for _ in range(90):
                c = stretch_rate(clips[RNG.integers(len(clips))], RNG.uniform(0.85, 1.12))
                c = bp(c, sr, hi=RNG.uniform(2500, 5000), order=2)
                place(ch, c, (t0 + at + RNG.normal(0, 0.03)) * sr, RNG.uniform(0.3, 1.0))
        for at in (1.2, 1.55):
            place(ch, crowd_clap(sr, 160, spread=0.025), (t0 + at) * sr, 3.0)
    ch = ch / (np.sqrt(np.mean(ch ** 2)) + 1e-9) + 0.25 * shaped_noise(L, sr)
    ch = wet(ch, sr, 0.45, t60=2.4)
    # Loop over the reverb tail by folding it back onto the start.
    tail = ch[L:]
    ch = ch[:L]
    ch[: len(tail)] += tail
    out["bed.chant"] = ("loop", norm_rms(ch, -15))

    # Reactions.
    def swell(seconds, attack, hold, yells, seed_gain=1.0):
        n = int(seconds * sr)
        base = np.zeros(n)
        st = RNG.integers(0, len(out["bed.roar"][1]) - n)
        base += out["bed.roar"][1][st: st + n]
        base += 0.8 * scatter(n, sr, yell, yells, times=RNG.uniform(0, attack + hold, yells)) * seed_gain
        t = np.arange(n) / sr
        e = np.minimum(1, t / attack) * np.where(t < attack + hold, 1, np.exp(-(t - attack - hold) / ((seconds - attack - hold) / 3.5)))
        return fade(base * e, sr, 0.01, 0.3)

    out["react.td"] = ("clip", norm_rms(wet(swell(8.0, 0.35, 3.2, 260), sr, 0.25)[: int(8.5 * sr)], -12))
    out["react.big"] = ("clip", norm_rms(swell(4.5, 0.25, 1.4, 150), -13))

    n = int(3.2 * sr)
    g = scatter(n, sr, ohh + nooo, 220, rate=(0.8, 1.0), times=RNG.normal(0.25, 0.08, 220).clip(0, 1))
    g = stretch_rate(g, 0.94)[:n]
    t = np.arange(n) / sr
    g *= np.minimum(1, t / 0.15) * np.exp(-np.maximum(0, t - 0.6) / 0.9)
    g += 0.25 * out["bed.murmur"][1][:n]
    out["react.groan"] = ("clip", norm_rms(fade(wet(g, sr, 0.4, t60=2.2)[:n], sr, 0.01, 0.3), -14))

    n = int(2.4 * sr)
    t = np.arange(n) / sr
    o = scatter(n, sr, ohh, 200, rate=(1.0, 1.2), times=RNG.normal(0.2, 0.06, 200).clip(0, 1))
    o *= np.minimum(1, t[:n] / 0.12) * np.exp(-np.maximum(0, t[:n] - 0.45) / 0.6)
    out["react.ooh"] = ("clip", norm_rms(fade(wet(o, sr, 0.4, t60=2.2)[:n], sr, 0.01, 0.3), -15))

    n = int(4.0 * sr)
    t = np.arange(n) / sr
    b = boo[int(0.4 * sr): int(0.4 * sr) + n]
    b = b / (np.sqrt(np.mean(b ** 2)) + 1e-9) + 0.8 * norm_scatter(scatter(n, sr, boos, 160, rate=(0.8, 1.05), times=RNG.uniform(0, 1.5, 160)))
    b *= np.minimum(1, t[:n] / 0.4) * np.exp(-np.maximum(0, t[:n] - 2.2) / 0.6)
    out["react.boo"] = ("clip", norm_rms(fade(wet(b, sr, 0.35, t60=2.2)[:n], sr, 0.05, 0.3), -15))

    n = int(3.5 * sr)
    t = np.arange(n) / sr
    ap = applause[int(0.6 * sr): int(0.6 * sr) + n] * np.exp(-np.maximum(0, t[:n] - 1.8) / 0.6)
    out["react.applause"] = ("clip", norm_rms(fade(wet(ap, sr, 0.3)[:n], sr, 0.02, 0.3), -16))
    return out


def norm_scatter(x):
    return x / (np.sqrt(np.mean(x ** 2)) + 1e-9)


def split_defense(clips, sr):
    """Each crowd voice said "Dee! Fense!": split at the gap between them."""
    dees, fenses = [], []
    for c in clips:
        e = np.convolve(np.abs(c), np.ones(int(0.02 * sr)) / int(0.02 * sr), "same")
        mid = len(c) // 4 + np.argmin(e[len(c) // 4: 3 * len(c) // 4])
        dees.append(fade(c[:mid], sr, 0.003, 0.02))
        fenses.append(fade(c[mid:], sr, 0.01, 0.03))
    return dees, fenses


# ---------- effects ----------

def clap(sr):
    n = int(0.05 * sr)
    x = bp(RNG.standard_normal(n), sr, RNG.uniform(900, 1300), RNG.uniform(2200, 3000), order=2)
    return x * env_exp(n, sr, RNG.uniform(0.006, 0.012))


def crowd_clap(sr, count, spread=0.02):
    out = np.zeros(int(0.25 * sr))
    for _ in range(count):
        place(out, clap(sr), min(max(0.05 + RNG.normal(0, spread), 0), 0.18) * sr, RNG.uniform(0.3, 1))
    return out


def thump(sr, f0=95, f1=50, dur=0.12, decay=0.035):
    n = int(dur * sr)
    t = np.arange(n) / sr
    f = f1 + (f0 - f1) * np.exp(-t / 0.03)
    return np.sin(2 * np.pi * np.cumsum(f) / sr) * env_exp(n, sr, decay)


def pad_hit(sr, heavy=1.0):
    """Shoulder pads and helmets: a low body thump, a cracked plastic shell
    (a few damped resonances) and a burst of scuffle."""
    n = int(0.35 * sr)
    out = np.zeros(n)
    for k in range(RNG.integers(2, 4)):
        at = int(RNG.uniform(0, 0.04) * sr)
        place(out, thump(sr, RNG.uniform(80, 120), RNG.uniform(40, 60), 0.18, 0.04 * heavy) * heavy, at)
        crack = np.zeros(int(0.08 * sr))
        tt = np.arange(len(crack)) / sr
        for f in RNG.uniform(600, 3400, 4):
            crack += np.sin(2 * np.pi * f * tt + RNG.uniform(0, 6)) * np.exp(-tt / RNG.uniform(0.008, 0.025))
        crack += 0.8 * bp(RNG.standard_normal(len(crack)), sr, 800, 5000, 2) * np.exp(-tt / 0.01)
        place(out, crack * RNG.uniform(0.3, 0.6), at + int(0.002 * sr))
    scuff = bp(RNG.standard_normal(n), sr, 300, 2500, 2) * np.exp(-np.arange(n) / (0.09 * sr)) * 0.15
    return fade(out + scuff, sr, 0.001, 0.05)


def build_sfx(work, sr):
    out = {}
    src = os.path.join(work, "src")
    w = load(os.path.join(src, "whistle.wav"), sr)
    start = np.argmax(np.abs(w) > 0.05 * np.max(np.abs(w)))
    w = w[max(0, start - int(0.01 * sr)):]
    out["sfx.whistle"] = norm_rms(fade(w[: int(1.3 * sr)], sr, 0.002, 0.5), -16)
    short = w[: int(0.9 * sr)].copy()
    blow_end = int(0.28 * sr)
    short[blow_end:] *= np.exp(-np.arange(len(short) - blow_end) / (0.04 * sr))
    out["sfx.whistle.short"] = norm_rms(fade(short, sr, 0.002, 0.2), -16)

    for i in range(3):
        out[f"sfx.pads.{i + 1}"] = norm_rms(wet(pad_hit(sr), sr, 0.18, t60=1.2)[: int(0.6 * sr)], -14)
    sack = np.zeros(int(1.0 * sr))
    place(sack, pad_hit(sr, 1.6), 0)
    place(sack, thump(sr, 70, 38, 0.3, 0.07) * 1.2 + 0.3 * bp(RNG.standard_normal(int(0.3 * sr)), sr, 100, 900, 2) * env_exp(int(0.3 * sr), sr, 0.05), 0.33 * sr)
    out["sfx.sack"] = norm_rms(fade(wet(sack, sr, 0.18, t60=1.2)[: int(1.0 * sr)], sr, 0.001, 0.1), -12)

    clash = np.zeros(int(0.7 * sr))
    for _ in range(9):
        place(clash, pad_hit(sr, RNG.uniform(0.5, 0.9)), RNG.uniform(0.0, 0.22) * sr, RNG.uniform(0.3, 0.7))
    out["sfx.lineclash"] = norm_rms(fade(wet(clash, sr, 0.2, t60=1.2)[: int(0.7 * sr)], sr, 0.001, 0.1), -15)

    n = int(0.12 * sr)
    t = np.arange(n) / sr
    slap = bp(RNG.standard_normal(n), sr, 900, 3500, 2) * np.exp(-t / 0.012) + 0.7 * thump(sr, 260, 160, 0.12, 0.02)
    out["sfx.snap"] = norm_rms(fade(slap, sr, 0.0005, 0.03), -16)

    n = int(0.5 * sr)
    t = np.arange(n) / sr
    whoosh = np.zeros(n)
    noise = RNG.standard_normal(n)
    for k, fc in enumerate(np.linspace(500, 1600, 8)):
        seg = slice(int(k * n / 8), int((k + 1) * n / 8))
        whoosh[seg] = bp(noise, sr, fc * 0.7, fc * 1.4, 2)[seg]
    whoosh *= np.sin(np.pi * np.clip(t / 0.45, 0, 1)) ** 2
    pop = bp(RNG.standard_normal(int(0.03 * sr)), sr, 600, 2500, 2) * env_exp(int(0.03 * sr), sr, 0.006)
    thr = np.zeros(n)
    place(thr, pop, 0, 1.2)
    thr += 0.35 * whoosh
    out["sfx.throw"] = norm_rms(fade(thr, sr, 0.0005, 0.05), -20)

    catch = thump(sr, 240, 120, 0.12, 0.025) + 0.5 * bp(RNG.standard_normal(int(0.12 * sr)), sr, 400, 1600, 2) * env_exp(int(0.12 * sr), sr, 0.012)
    out["sfx.catch"] = norm_rms(fade(catch, sr, 0.0005, 0.03), -16)

    bounce = np.zeros(int(1.0 * sr))
    for at, g in ((0.0, 1.0), (0.3, 0.55), (0.52, 0.3), (0.68, 0.15)):
        place(bounce, thump(sr, 180, 110, 0.1, 0.02) + 0.3 * bp(RNG.standard_normal(int(0.1 * sr)), sr, 300, 1200, 2) * env_exp(int(0.1 * sr), sr, 0.01), at * sr, g)
    out["sfx.bounce"] = norm_rms(fade(bounce, sr, 0.0005, 0.05), -18)

    hc = np.zeros(int(0.35 * sr))
    place(hc, crowd_clap(sr, 11, spread=0.012), 0, 1)
    out["sfx.teamclap"] = norm_rms(fade(wet(hc, sr, 0.12, t60=1.0)[: int(0.4 * sr)], sr, 0.0005, 0.05), -15)

    # Helmet radio.
    def radio_noise(n):
        x = RNG.standard_normal(n)
        return bp(bp(x, sr, lo=400), sr, hi=3200)

    n = int(0.16 * sr)
    t = np.arange(n) / sr
    so = radio_noise(n) * (0.5 + 0.5 * (t < 0.07)) * np.exp(-np.maximum(0, t - 0.07) / 0.02)
    so[: int(0.002 * sr)] += 0.9
    out["radio.open"] = norm_rms(fade(so, sr, 0.0005, 0.01), -22)
    n = int(0.22 * sr)
    t = np.arange(n) / sr
    sc = radio_noise(n) * np.exp(-t / 0.06)
    sc[: int(0.002 * sr)] -= 0.9
    out["radio.close"] = norm_rms(fade(sc, sr, 0.0005, 0.02), -20)
    n = int(0.3 * sr)
    t = np.arange(n) / sr
    cut = radio_noise(n) * 1.6 * (t < 0.09) + radio_noise(n) * 0.15 * np.exp(-t / 0.05)
    cut[: int(0.002 * sr)] += 1
    out["radio.cut"] = norm_rms(fade(cut, sr, 0.0005, 0.03), -16)

    # Static: circularly filtered so it loops with no seam, plus crackles.
    L = int(3.0 * sr)
    spec = np.fft.rfft(RNG.standard_normal(L))
    f = np.fft.rfftfreq(L, 1 / sr)
    spec *= ((f > 300) & (f < 3400)) * (1 / np.sqrt(np.maximum(f, 50) / 300))
    st = np.fft.irfft(spec, L)
    st /= np.sqrt(np.mean(st ** 2))
    for _ in range(40):
        at = RNG.integers(L)
        m = int(RNG.uniform(0.001, 0.006) * sr)
        idx = (at + np.arange(m)) % L
        st[idx] += RNG.uniform(2, 5) * RNG.standard_normal(m)
    out["radio.static"] = ("loop", norm_rms(st, -26))
    return out


# ---------- packing ----------

def pack(name, items, sr, rate):
    """items: id -> array or ("loop"|"clip", array). Writes qb/audio/<name>.mp3."""
    parts = [np.zeros(int(MARKER * sr))]
    click = np.zeros(int(PAD * sr))
    nb = int(0.015 * sr)
    click[:nb] = 0.8 * np.sin(2 * np.pi * 1000 * np.arange(nb) / sr)
    parts.append(click)
    pos = MARKER + PAD
    entries = {}
    for cid, item in items.items():
        kind, x = item if isinstance(item, tuple) else ("clip", item)
        x = np.asarray(x, dtype=np.float64)
        dur = len(x) / sr
        if kind == "loop":
            body = np.concatenate([x, x[: int(TAIL * sr)]])
            entries[cid] = {"s": round(pos, 4), "d": round(dur, 4), "loop": 1}
        else:
            body = x
            entries[cid] = {"s": round(pos, 4), "d": round(dur, 4)}
        parts.append(body)
        parts.append(np.zeros(int(PAD * sr)))
        pos += len(body) / sr + PAD
    audio = np.concatenate(parts)
    pk = np.max(np.abs(audio))
    if pk > 0.99:
        raise SystemExit(f"{name}: clips peak at {pk:.2f}")
    wav = os.path.join(WORKDIR, f"{name}.wav")
    sf.write(wav, audio.astype(np.float32), sr, subtype="PCM_16")
    mp3 = os.path.join(OUT, f"{name}.mp3")
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-i", wav, "-c:a", "libmp3lame", *(["-b:a", rate] if isinstance(rate, str) else ["-q:a", str(rate)]), "-ar", str(sr), "-ac", "1", "-map_metadata", "-1", "-id3v2_version", "0", "-write_xing", "1", mp3],
        check=True,
    )
    return {"url": f"{name}.mp3", "sr": sr, "marker": MARKER, "bytes": os.path.getsize(mp3)}, entries


WORKDIR = None


def main():
    global WORKDIR
    ap = argparse.ArgumentParser()
    ap.add_argument("work", nargs="?", default=os.path.expanduser("~/qbtts"))
    ap.add_argument("--voices", default="raw", help="raw (Kokoro, tts.py) or raw-grok (grok_tts.py)")
    ap.add_argument("--sprites", help="rebuild only these sprites (e.g. coach,coach-hot) and keep the rest of the manifest")
    args = ap.parse_args()
    WORKDIR = args.work
    grok = args.voices == "raw-grok"
    phrases = json.load(open(os.path.join(WORKDIR, "phrases.json")))
    aliases = {p["id"]: p["alias"] for p in phrases if "alias" in p}
    phrases = [p for p in phrases if "alias" not in p]
    os.makedirs(OUT, exist_ok=True)
    only = set(args.sprites.split(",")) if args.sprites else None
    manifest = {"version": 1, "sprites": {}, "clips": {}}
    if only:
        with open(os.path.join(OUT, "manifest.json")) as f:
            manifest = json.load(f)
        for name in only:
            manifest["sprites"].pop(name, None)
        manifest["clips"] = {k: v for k, v in manifest["clips"].items() if v["sprite"] not in only}
        voices = {s.split("-")[0] for s in only if s.startswith(("coach", "qb", "relay"))}
        phrases = [p for p in phrases if p["voice"] in voices]

    def add(name, items, sr, rate):
        if only and name not in only:
            return
        meta, entries = pack(name, items, sr, rate)
        manifest["sprites"][name] = meta
        for cid, e in entries.items():
            e["sprite"] = name
            manifest["clips"][cid] = e
        print(f"{name}.mp3  {meta['bytes'] / 1024:.0f} KB  {len(entries)} clips")

    if not only or "sfx" in only:
        add("sfx", build_sfx(WORKDIR, 22050), 22050, 6)
    # Tier takes go in their own sprites, which the engine loads after the rest.
    coach, qb, coach_hot, qb_hot, relay = {}, {}, {}, {}, {}
    for p in phrases:
        # Intensity tiers (grok_tts.py --tiers) are extra takes "<id>@1", "<id>@2".
        for cid in [p["id"], f"{p['id']}@1", f"{p['id']}@2"]:
            path = os.path.join(WORKDIR, args.voices, cid + ".wav")
            if cid != p["id"] and not os.path.exists(path):
                continue
            x, sr_in = sf.read(path)
            if p["voice"] == "coach":
                (coach_hot if "@" in cid else coach)[cid] = coach_radio(x, sr_in, 16000)
            elif p["voice"] == "relay":
                relay[cid] = qb_huddle(x, sr_in, 16000)
            elif grok:
                # The hotter tiers sit a little louder on the same even level.
                level = {"": -14, "1": -13.5, "2": -12.5}[cid.partition("@")[2]]
                (qb_hot if "@" in cid else qb)[cid] = qb_field(x, sr_in, 16000, level)
            else:
                qb[cid] = qb_shout(x, sr_in, 16000)
    add("coach", coach, 16000, "16k")
    add("qb", qb, 16000, "24k")
    if not only or "crowd" in only:
        add("crowd", build_crowd(WORKDIR, 22050), 22050, 7)
    if relay:
        add("relay", relay, 16000, "24k")
    if coach_hot:
        add("coach-hot", coach_hot, 16000, "16k")
    if qb_hot:
        add("qb-hot", qb_hot, 16000, "24k")
    # An alias is another name for a clip already recorded, every tier.
    for cid, target in aliases.items():
        for tier in ("", "@1", "@2"):
            if target + tier in manifest["clips"]:
                manifest["clips"][cid + tier] = manifest["clips"][target + tier]
    order = ["sfx", "coach", "qb", "crowd", "relay", "coach-hot", "qb-hot"]
    manifest["sprites"] = dict(sorted(manifest["sprites"].items(), key=lambda kv: order.index(kv[0])))
    with open(os.path.join(OUT, "manifest.json"), "w") as f:
        json.dump(manifest, f, separators=(",", ":"))
    print(f"manifest.json  {os.path.getsize(os.path.join(OUT, 'manifest.json')) / 1024:.1f} KB")


if __name__ == "__main__":
    main()
