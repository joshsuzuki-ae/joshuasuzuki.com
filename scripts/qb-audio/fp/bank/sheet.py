#!/usr/bin/env python3
"""Spectrogram contact sheet comparing the previous clips with the new bank.

    python3 sheet.py --bank OUT_DIR --old qb/audio --png sheet.png
"""
import argparse
import json
import os

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from scipy import signal

import dsp
import measure


def panel(ax, wax, x, sr, title, fmax=12000, span=None):
    nper = 512 if len(x) < sr * 1.5 else 1024
    nper = min(nper, len(x))
    f, t, S = signal.spectrogram(x, sr, nperseg=nper, noverlap=nper * 7 // 8 if len(x) < 3 * sr else nper // 2, nfft=max(2048, nper))
    D = 10 * np.log10(S + 1e-14)
    keep = (f >= 50) & (f <= fmax)
    ax.pcolormesh(t, f[keep], D[keep], vmin=D.max() - 60, vmax=D.max(), shading="auto", cmap="magma", rasterized=True)
    ax.axhline(250, color="cyan", lw=0.5, ls="--", alpha=0.8)
    ax.set_yscale("log")
    ax.set_ylim(50, fmax)
    ax.set_yticks([100, 250, 1000, 4000])
    ax.set_yticklabels(["100", "250", "1k", "4k"], fontsize=6)
    ax.minorticks_off()
    ax.tick_params(labelsize=6, labelbottom=False, length=2)
    ax.set_title(title, fontsize=7.5)
    # peak envelope of the waveform underneath
    n = min(400, len(x))
    k = len(x) // n
    blocks = (x[: n * k] / (np.abs(x).max() + 1e-9)).reshape(n, k)
    tt = (np.arange(n) + 0.5) * k / sr
    wax.fill_between(tt, blocks.min(axis=1), blocks.max(axis=1), color="#2a6f97", lw=0.3)
    wax.set_ylim(-1.05, 1.05)
    wax.set_yticks([])
    wax.tick_params(labelsize=6, length=2)
    for a_ in (ax, wax):
        a_.set_xlim(0, span or len(x) / sr)
        a_.set_facecolor("#eeeeee")


def sheet(items, path, cols=6, title=None, w=2.6, h=1.9):
    """items: list of (title, array, sr) or (title, array, sr, span)."""
    rows = int(np.ceil(len(items) / cols))
    fig = plt.figure(figsize=(cols * w, rows * h + 0.4))
    grid = fig.add_gridspec(rows, cols, left=0.03, right=0.99, top=1 - 0.75 / (rows * h), bottom=0.25 / (rows * h),
                            wspace=0.16, hspace=0.42)
    for i, (name, x, sr, *span) in enumerate(items):
        sub = grid[i // cols, i % cols].subgridspec(2, 1, height_ratios=[3, 1], hspace=0.05)
        panel(fig.add_subplot(sub[0]), fig.add_subplot(sub[1]), x, sr, name, min(12000, sr / 2), *span)
    if title:
        fig.suptitle(title, fontsize=12, y=1 - 0.1 / (rows * h))
    fig.savefig(path, dpi=100)
    plt.close(fig)


PAIRS = [("sfx.snap", "snap.1"), ("sfx.throw", "throw.1"), ("sfx.catch", "catch.1"), ("sfx.bounce", "bounce.1"),
         ("sfx.pads.1", "hit.1"), ("sfx.sack", "sack.1"), ("sfx.lineclash", "clash.1"), ("sfx.teamclap", "clap.1"),
         ("sfx.whistle.short", "whistle.1"), ("sfx.whistle", "whistleLong.1"),
         ("bed.murmur", "bed.murmur.1"), ("bed.roar", "bed.roar.1"), ("react.td", "react.td.1"),
         ("react.big", "react.big.1"), ("react.ooh", "react.ooh.1"), ("react.groan", "react.groan.1"),
         ("react.boo", "react.boo.1"), ("react.applause", "react.applause.1")]
EXTRA = ["hitHeavy.1", "bodyfall.1", "kick.1", "scuffle.1", "step.1", "stepSnow.1", "breath.1", "heartbeat.1",
         "slowIn.1", "bed.excite.1", "react.rise.1", "horn.1"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bank", required=True)
    ap.add_argument("--old", required=True, help="folder with the previous manifest.json and sprites")
    ap.add_argument("--png", required=True)
    a = ap.parse_args()
    new = {cid: (x, sr) for cid, _, x, sr in measure.read(a.bank)}
    with open(os.path.join(a.old, "manifest.json")) as f:
        m = json.load(f)
    sprites = {}

    def label(prefix, name, x, sr):
        return f"{prefix} {name} ({len(x) / sr:.2f} s)\ncentroid {dsp.centroid(x, sr):.0f} Hz, loss {abs(dsp.hp_loss(x, sr)):.1f} dB"

    items = []
    for o, n in PAIRS:
        c = m["clips"][o]
        s = m["sprites"][c["sprite"]]
        if c["sprite"] not in sprites:
            sprites[c["sprite"]] = dsp.load(os.path.join(a.old, s["url"]), s["sr"])
        sr = s["sr"]
        x = sprites[c["sprite"]][int(c["s"] * sr): int((c["s"] + c["d"]) * sr)]
        span = max(len(x) / sr, len(new[n][0]) / new[n][1])
        items += [(label("OLD", o, x, sr), x, sr, span), (label("NEW", n, *new[n]), *new[n], span)]
    items += [(label("NEW", n, *new[n]), *new[n]) for n in EXTRA]
    sheet(items, a.png, cols=6, w=3.2, h=2.5,
          title="Old (left of each pair) and new sounds on a shared time axis. Dashed line: 250 Hz. Loss: loudness lost through a 250 Hz high-pass. Last two rows: new sounds only.")


if __name__ == "__main__":
    main()
