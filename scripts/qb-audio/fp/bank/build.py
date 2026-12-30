#!/usr/bin/env python3
"""Build the First Person sound bank (field.mp3, stadium.mp3, bank.json, CREDITS.md).

    python3 fetch.py --src WORK/src
    python3 build.py --src WORK/src --out OUT_DIR [--work WORK] [--only field|stadium]

Needs numpy, scipy, soundfile and ffmpeg with libmp3lame. Deterministic.
"""
import argparse
import json
import os
import subprocess
import tempfile

import numpy as np
import soundfile as sf

import dsp
import field
import lib
import stadium

MARKER = 0.05
PAD = 0.08  # silence around every clip in a sprite
TAIL = 0.4  # loop tails: a copy of the loop start after its end

# sprite -> (sample rate, encoder settings tried in order, byte budget)
SPRITES = {
    "field": (field.SR, [["-q:a", "2"], ["-q:a", "3"], ["-q:a", "4"], ["-q:a", "5"], ["-b:a", "96k"]], 450_000),
    "stadium": (stadium.SR, [["-b:a", "48k"], ["-abr", "1", "-b:a", "44k"], ["-abr", "1", "-b:a", "42k"], ["-b:a", "40k"]], 1_100_000),
}


def pack(name, clips, out, work):
    """clips: id -> dict(x, loop, hit). Same layout as ../../build.py pack()."""
    sr, settings, budget = SPRITES[name]
    parts = [np.zeros(int(MARKER * sr))]
    click = np.zeros(int(PAD * sr))
    nb = int(0.015 * sr)
    click[:nb] = 0.8 * np.sin(2 * np.pi * 1000 * np.arange(nb) / sr)
    parts.append(click)
    pos = len(parts[0]) + len(click)
    entries = {}
    for cid, c in clips.items():
        x = np.asarray(c["x"], dtype=np.float64)
        e = {"sprite": name, "s": round(pos / sr, 4), "d": round(len(x) / sr, 4)}
        if c.get("loop"):
            body = np.concatenate([x, x[: int(TAIL * sr)]])
            e["loop"] = 1
        else:
            body = x
            e["hit"] = c["hit"]
        entries[cid] = e
        parts += [body, np.zeros(int(PAD * sr))]
        pos += len(body) + int(PAD * sr)
    audio = np.concatenate(parts)
    if np.max(np.abs(audio)) > 0.99:
        raise SystemExit(f"{name}: clips peak at {np.max(np.abs(audio)):.2f}")
    wav = os.path.join(work, f"{name}.wav")
    sf.write(wav, audio.astype(np.float32), sr, subtype="PCM_16")
    mp3 = os.path.join(out, f"{name}.mp3")
    for s in settings:
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", wav, "-c:a", "libmp3lame", *s, "-ar", str(sr), "-ac", "1",
                        "-map_metadata", "-1", "-id3v2_version", "0", "-write_xing", "1", mp3], check=True)
        size = os.path.getsize(mp3)
        if size <= budget:
            break
    else:
        raise SystemExit(f"{name}.mp3 is {size} bytes, over the {budget} budget")
    print(f"{name}.mp3: {len(audio) / sr:.1f} s, {size} bytes, {' '.join(s)}, {size * 8 / (len(audio) / sr) / 1000:.0f} kbps average")
    return {"url": f"{name}.mp3", "sr": sr, "marker": MARKER, "bytes": size}, entries


def credits(bank, path):
    lines = ["# First Person sound bank: sources", "",
             "Every recording below is CC0 or public domain; each license was checked on the file's own page.",
             "Clips are trimmed, filtered, layered and level-matched from these recordings. Credit is not required and is given with thanks.",
             "A few clips add a quiet synthesized layer: a low thump under hitHeavy, sack and heartbeat, filtered air in slowIn and slowOut, and a generated stadium reverb on the crowd clips and the horn.",
             "No text-to-speech and none of the earlier crowd.mp3 clips are used.",
             "", "| Title | Author | License | Used for |", "|---|---|---|---|"]
    for key in sorted(bank.used, key=lambda k: (bank.sources[k]["author"].lower(), k)):
        s = bank.sources[key]
        title = s["title"].replace("|", "/").replace("[", "(").replace("]", ")")
        lines.append(f"| [{title}]({s['url']}) | {s['author']} | [{s['license']}]({s['license_url']}) | {', '.join(bank.used[key])} |")
    with open(path, "w") as f:
        f.write("\n".join(lines) + "\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True, help="folder filled by fetch.py")
    ap.add_argument("--out", required=True)
    ap.add_argument("--work", help="scratch folder for the uncompressed sprites")
    ap.add_argument("--only", choices=list(SPRITES))
    ap.add_argument("--wavs", action="store_true", help="also write each clip as a WAV in --work")
    a = ap.parse_args()
    work = a.work or tempfile.mkdtemp(prefix="fp-audio-")
    os.makedirs(a.out, exist_ok=True)
    os.makedirs(work, exist_ok=True)
    bank = lib.init(a.src)
    manifest = {"version": 1, "sprites": {}, "clips": {}}
    info = {}
    for name, mod in (("field", field), ("stadium", stadium)):
        if a.only and a.only != name:
            continue
        clips = {}
        raw = mod.build()
        done = mod.level_group({cid: mod.finish(c) for cid, c in raw.items()})
        for cid, (x, hit, gr) in done.items():
            clips[cid] = {"x": x, "hit": hit, "loop": raw[cid].get("loop", False)}
            info[cid] = {"gr": round(float(gr), 1)}
            if a.wavs:
                sf.write(os.path.join(work, f"{cid}.wav"), x.astype(np.float32), mod.SR, subtype="FLOAT")
        bank.cache.clear()
        meta, entries = pack(name, clips, a.out, work)
        manifest["sprites"][name] = meta
        manifest["clips"].update(entries)
    with open(os.path.join(a.out, "bank.json"), "w") as f:
        f.write('{"version": 1, "sprites": ' + json.dumps(manifest["sprites"]) + ', "clips": {\n')
        f.write(",\n".join(f'  "{k}": {json.dumps(v)}' for k, v in manifest["clips"].items()))
        f.write("\n}}\n")
    with open(os.path.join(work, "build-info.json"), "w") as f:
        json.dump({"clips": info, "used": bank.used}, f, indent=1)
    credits(bank, os.path.join(a.out, "CREDITS.md"))


if __name__ == "__main__":
    main()
