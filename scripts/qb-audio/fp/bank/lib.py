"""Source access, slicing and clip bookkeeping."""
import json
import os
import re

import numpy as np

import dsp

HERE = os.path.dirname(os.path.abspath(__file__))
ALLOWED = ("CC0", "Public domain")
FREE = re.compile(r"^https?://creativecommons\.org/publicdomain/(zero|mark)/1\.0/?$")


class Bank:
    def __init__(self, src_dir):
        self.src_dir = src_dir
        with open(os.path.join(HERE, "sources.json")) as f:
            self.sources = json.load(f)
        for key, s in self.sources.items():
            if s["license"] not in ALLOWED or not FREE.match(s.get("license_url", "")):
                raise SystemExit(f"{key}: license {s['license']!r} is not CC0 or public domain")
        self.cache = {}
        self.used = {}
        self.current = None

    def group(self, name):
        self.current = name

    def src(self, key, sr):
        key = str(key)
        if key not in self.sources:
            raise SystemExit(f"source {key} is not listed in sources.json")
        if self.current:
            self.used.setdefault(key, [])
            if self.current not in self.used[key]:
                self.used[key].append(self.current)
        ck = (key, sr)
        if ck not in self.cache:
            path = os.path.join(self.src_dir, key + self.sources[key].get("ext", ".mp3"))
            x = dsp.load(path, sr)
            self.cache[ck] = x - x.mean()
        return self.cache[ck]


B = None


def init(src_dir):
    global B
    B = Bank(src_dir)
    return B


PRE = 0.003  # seconds kept before an impact's onset


def cut(key, sr, t, d, pre=0.0):
    x = B.src(key, sr)
    a = int(round((t - pre) * sr))
    n = int(round(d * sr))
    pad = max(0, -a)
    seg = x[max(0, a): a + n]
    if pad:
        seg = np.concatenate([np.zeros(pad), seg])
    return dsp.fit(seg, n).copy()


def onset(key, sr, t, win=0.05):
    """Find the attack nearest t: the first point above 15% of the local peak."""
    x = B.src(key, sr)
    a = max(0, int((t - win) * sr))
    seg = np.abs(x[a: int((t + win) * sr)])
    p = int(np.argmax(seg))
    lo = max(0, p - int(0.03 * sr))
    i = lo + int(np.argmax(seg[lo: p + 1] > 0.15 * seg[p]))
    return (a + i) / sr


def single(seg, sr):
    """Stop a take before a later, separate impact in the same recording."""
    e = dsp.env(seg, sr, 0.02)
    head = int(0.07 * sr)
    if len(e) <= head:
        return seg
    pk = e[:head].max()
    floor = np.minimum.accumulate(e[int(0.02 * sr):])
    floor = np.concatenate([np.full(int(0.02 * sr), np.inf), floor])
    late = np.flatnonzero((e > 4 * floor) & (e > 0.3 * pk) & (np.arange(len(e)) > head))
    if len(late):
        k = max(head, late[0] - int(0.025 * sr))
        seg = dsp.fit(dsp.fade(seg[:k], sr, 0, 0.03), len(seg))
    return seg


def take(key, sr, t, d=0.3, r=1.0, hold=None, tau=0.05, hpf=60, lpf=None, win=0.05, pre=PRE):
    """One impact, aligned so its attack sits at `pre`, level-matched."""
    o = onset(key, sr, t, win)
    lead = 0.05  # run filters with some history
    raw = cut(key, sr, o, d * r + lead + 0.02, pre=lead + pre * r)
    if hpf:
        raw = dsp.hp(raw, sr, hpf)
    if lpf:
        raw = dsp.lp(raw, sr, lpf)
    seg = dsp.rate(raw[int(lead * sr):], r)
    seg = dsp.fit(seg, int(d * sr))
    seg = single(seg, sr)
    if hold is not None:
        seg = dsp.decay(seg, sr, hold, tau)
    seg = dsp.fade(seg, sr, min(pre, 0.002) if pre > 0 else 0.0005, min(0.06, d * 0.4))
    return seg * 0.1 / dsp.rms(dsp.kweight(seg, sr)[: int(0.05 * sr)])


def bed(key, sr, t, d, r=1.0, hpf=60, lpf=None, fin=0.01, fout=0.05, tau=None):
    """A stretch of texture, level-matched over its whole length."""
    lead = 0.05
    raw = cut(key, sr, t, d * r + lead + 0.02, pre=lead)
    if hpf:
        raw = dsp.hp(raw, sr, hpf)
    if lpf:
        raw = dsp.lp(raw, sr, lpf)
    seg = dsp.fit(dsp.rate(raw[int(lead * sr):], r), int(d * sr))
    seg = seg * 0.1 / dsp.rms(dsp.kweight(seg, sr))
    if tau:
        seg = dsp.decay(seg, sr, 0.01, tau)
    return dsp.fade(seg, sr, fin, fout)


def peak_at(key, sr, t, win=0.15):
    x = B.src(key, sr)
    a = max(0, int((t - win) * sr))
    seg = dsp.env(dsp.hp(x[a: int((t + win) * sr)], sr, 100), sr, 0.02)
    return (a + int(np.argmax(seg))) / sr
