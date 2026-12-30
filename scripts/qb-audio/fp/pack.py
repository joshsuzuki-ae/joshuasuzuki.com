#!/usr/bin/env python3
"""Builds one pack of recordings for First Person (qb/fp/js/audio/packs/).

A pack's own build script lives in packs/<name>/build.py beside its
sources.json, and uses this module:

    import os, sys
    sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))
    import pack
    from pack import dsp, lib

    bank = pack.start(__file__, src="/tmp/src")   # fetches and checks sources
    clips = {"hit.1": {"x": audio, "hit": 0.004}}  # mono (n,) or stereo (n, 2)
    pack.write("pads", clips, sr=44100, budget=500_000, encode=["-q:a", "2"])

Read every recording through bank.src(), bank.stereo() or lib's helpers, so
it is credited; bank.group("hit") names what the next ones are used for.
Pass subject="Crowd sound" to write() for the credit lines it prints.

Clip keys: x, hit (seconds), loop (bool), gain (dB added at playback), and
any other plain values, which reach the game as clip.meta.

sources.json has the form of bank/sources.json. Licenses allowed: "CC0",
"Public domain" and "CC BY <version>". Freesound pages are re-checked on
download. For another host, give "page_check": a string that must appear on
the page at "url" (the license link), and the license is re-checked by it.

    python3 pack.py measure <name>     loudness, peaks, edges and seams
    python3 pack.py split <name|old> <dir> [regex]   one WAV a clip
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "bank"))
import dsp  # noqa: E402
import fetch  # noqa: E402
import lib  # noqa: E402
import measure  # noqa: E402

ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
OUT = os.path.join(ROOT, "qb", "fp", "audio")
MARKER, PAD, TAIL = 0.05, 0.08, 0.4
FREE = re.compile(r"^https?://creativecommons\.org/publicdomain/(zero|mark)/1\.0/?$")
BY = re.compile(r"^https?://creativecommons\.org/licenses/by/(2\.0|2\.5|3\.0|4\.0)/?$")
_bank = None


def allowed(url):
    return bool(FREE.match(url or "") or BY.match(url or ""))


def check(key, s):
    for k in ("title", "author", "url", "license", "license_url", "file"):
        if not s.get(k):
            raise SystemExit(f"{key}: missing {k}")
    lic = s["license"]
    if not allowed(s["license_url"]) or not (lic in ("CC0", "Public domain") or re.fullmatch(r"CC BY (2\.0|2\.5|3\.0|4\.0)", lic)):
        raise SystemExit(f"{key}: license {lic!r} ({s['license_url']}) is not CC0, public domain or CC BY")
    if bool(BY.match(s["license_url"])) != lic.startswith("CC BY"):
        raise SystemExit(f"{key}: license name and link disagree")


def download(sources, src):
    for key, s in sources.items():
        check(key, s)
    os.makedirs(src, exist_ok=True)
    for key, s in sources.items():
        dest = os.path.join(src, key + s.get("ext", ".mp3"))
        if os.path.exists(dest):
            continue
        if "freesound.org/" in s["url"]:
            lic = fetch.page_license(s["url"])
            if not allowed(lic) or lic.split("://")[1].rstrip("/") != s["license_url"].split("://")[1].rstrip("/"):
                raise SystemExit(f"{key}: {s['url']} now shows license {lic!r}")
        else:
            needle = s.get("page_check")
            if not needle or needle not in fetch.get(s["url"]).decode("utf-8", "replace"):
                raise SystemExit(f"{key}: page_check not found on {s['url']}")
        data = fetch.get(s["file"])
        with open(dest + ".part", "wb") as f:
            f.write(data)
        os.replace(dest + ".part", dest)
        print(f"{s['license']}  {key}  {s['title']}")
        time.sleep(0.5)


class PackBank(lib.Bank):
    def __init__(self, src_dir, sources):
        self.src_dir, self.sources = src_dir, sources
        self.cache, self.used, self.current = {}, {}, "pack"

    def stereo(self, key, sr):
        """The source as (n, 2)."""
        key = str(key)
        self.src(key, sr)
        return load(os.path.join(self.src_dir, key + self.sources[key].get("ext", ".mp3")), sr, 2)


def load(path, sr, channels=1):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", str(channels), "-ar", str(sr), "-f", "f32le", "-"],
                         check=True, capture_output=True).stdout
    x = np.frombuffer(raw, dtype=np.float32).astype(np.float64)
    return x.reshape(-1, channels) if channels > 1 else x


def start(script, src):
    """Fetch the pack's sources and make them the ones bank/lib.py reads."""
    global _bank
    with open(os.path.join(os.path.dirname(os.path.abspath(script)), "sources.json")) as f:
        sources = json.load(f)
    download(sources, src)
    _bank = lib.B = PackBank(src, sources)
    return _bank


def loudness(x, sr, loop=False):
    """LUFS of a clip: integrated for a loop, loudest moment otherwise. For
    stereo, the average of the two channels, so it compares with mono."""
    f = dsp.integrated if loop else dsp.max_loudness
    if np.ndim(x) == 1:
        return f(x, sr)
    return float(10 * np.log10(np.mean([10 ** (f(x[:, i], sr) / 10) for i in range(x.shape[1])])))


def credit_lines(subject="Sound"):
    """Lines for the pack's `credits` in the game, one per CC BY recording."""
    out = []
    for key in sorted(_bank.used):
        s = _bank.sources[key]
        if BY.match(s["license_url"]):
            bare = lambda u: re.sub(r"^https?://(www\.)?", "", u).rstrip("/")
            line = f"{subject}: \"{s['title']}\" by {s['author']} ({bare(s['url'])}), {s['license']} ({bare(s['license_url'])}), modified."
            line = re.sub(r"https?://(www\.)?", "", line)
            if re.search(r"Madden|\bEA\b|\bPFF\b|\.rng\b|getContext\(|eyesUp|gfx/", line):
                print(f"warning: {key} has a word the game's source may not hold: {line}")
            out.append(line)
    return out


def write(name, clips, sr=44100, budget=600_000, encode=("-q:a", "2"), about="", out=None, subject="Sound"):
    out = out or os.path.join(OUT, name)
    os.makedirs(out, exist_ok=True)
    ch = 2 if any(np.ndim(c["x"]) == 2 for c in clips.values()) else 1
    fit = (lambda x: x) if ch == 1 else (lambda x: x if np.ndim(x) == 2 else np.stack([x, x], 1))
    click = np.zeros(int(PAD * sr))
    nb = int(0.015 * sr)
    click[:nb] = 0.8 * np.sin(2 * np.pi * 1000 * np.arange(nb) / sr)
    parts = [fit(np.zeros(int(MARKER * sr))), fit(click)]
    pos = sum(len(p) for p in parts)
    entries = {}
    for cid, c in clips.items():
        if not re.fullmatch(r"[\w.]+\.\d+", cid):
            raise SystemExit(f"{cid}: name clips <group>.<n>")
        x = fit(np.asarray(c["x"], dtype=np.float64))
        e = {"sprite": name, "s": round(pos / sr, 4), "d": round(len(x) / sr, 4)}
        if c.get("loop"):
            body = np.concatenate([x, x[: int(TAIL * sr)]])
            e["loop"] = 1
        else:
            body = x
            e["hit"] = round(float(c.get("hit", 0.0)), 4)
        e.update({k: v for k, v in c.items() if k not in ("x", "hit", "loop")})
        entries[cid] = e
        parts += [body, fit(np.zeros(int(PAD * sr)))]
        pos += len(body) + int(PAD * sr)
    audio = np.concatenate(parts)
    audio = np.concatenate([audio, fit(np.zeros(max(0, sr - len(audio))))])  # short streams can't be indexed
    if not np.isfinite(audio).all() or np.max(np.abs(audio)) > 0.99:
        raise SystemExit(f"{name}: clips peak at {np.max(np.abs(audio)):.2f}")
    mp3 = os.path.join(out, f"{name}.mp3")
    with tempfile.TemporaryDirectory() as tmp:
        raw = os.path.join(tmp, "a.f32")
        audio.astype("<f4").tofile(raw)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(sr), "-ac", str(ch), "-i", raw, "-c:a", "libmp3lame",
                        *encode, "-ar", str(sr), "-ac", str(ch), "-map_metadata", "-1", "-id3v2_version", "0", "-write_xing", "1", mp3], check=True)
    size = os.path.getsize(mp3)
    if size > budget:
        raise SystemExit(f"{name}.mp3 is {size} bytes, over the {budget} budget")
    secs = len(audio) / sr
    print(f"{name}.mp3: {len(entries)} clips, {secs:.1f} s, {ch} ch, {size} bytes, {size * 8 / secs / 1000:.0f} kbps")
    meta = {"url": f"{name}.mp3", "sr": sr, "marker": MARKER, "bytes": size, "ch": ch}
    with open(os.path.join(out, "bank.json"), "w") as f:
        f.write('{"version": 1, "sprites": ' + json.dumps({name: meta}) + ', "clips": {\n')
        f.write(",\n".join(f'  "{k}": {json.dumps(v)}' for k, v in entries.items()) + "\n}}\n")
    lines = [f"# First Person sound pack: {name}", "",
             "Each license was checked on the recording's own page. Clips are trimmed, filtered, layered and level-matched from these recordings."]
    if about:
        lines += ["", about]
    if _bank and _bank.used:
        lines += ["", "| Title | Author | License | Used for |", "|---|---|---|---|"]
        for key in sorted(_bank.used, key=lambda k: (_bank.sources[k]["author"].lower(), k)):
            s = _bank.sources[key]
            title = s["title"].replace("|", "/").replace("[", "(").replace("]", ")")
            lines.append(f"| [{title}]({s['url']}) | {s['author']} | [{s['license']}]({s['license_url']}) | {', '.join(_bank.used[key])} |")
    with open(os.path.join(out, "CREDITS.md"), "w") as f:
        f.write("\n".join(lines) + "\n")
    for line in credit_lines(subject) if _bank else []:
        print("credit:", json.dumps(line))
    return entries


def read(name):
    d = OUT if name == "old" else os.path.join(OUT, name)
    with open(os.path.join(d, "bank.json")) as f:
        m = json.load(f)
    audio = {}
    for n, s in m["sprites"].items():
        x = load(os.path.join(d, s["url"]), s["sr"], s.get("ch", 1))
        first = x if x.ndim == 1 else x[:, 0]
        shift = np.argmax(np.abs(first[: int(0.6 * s["sr"])]) > 0.25) / s["sr"] - s["marker"]
        audio[n] = (x, s["sr"], shift if abs(shift) > 0.002 else 0.0)
    for cid, c in m["clips"].items():
        x, sr, shift = audio[c["sprite"]]
        a = int(round((c["s"] + shift) * sr))
        yield cid, c, x[a: a + int(round(c["d"] * sr))], sr


def main(argv):
    if argv[0] == "measure":
        for cid, c, x, sr in read(argv[1]):
            r = measure.measure(c, x if x.ndim == 1 else x[:, 0], sr)
            if x.ndim == 2:
                r["lufs"] = loudness(x, sr, bool(c.get("loop")))
            tp = max(dsp.true_peak(x[:, i]) for i in range(x.shape[1])) if x.ndim == 2 else r["tp"]
            extra = (f"seam {r['seam_db']:.1f}dB (inner p95 {r['inner_db']:.1f}) step {r['seam_step']:.2f}" if "seam_db" in r
                     else f"hit {r['hit'] * 1000:.0f}ms edge {r['edge']:.0f}dB")
            print(f"{cid:20} {r['d']:6.2f}s {r['lufs']:6.1f} LUFS (+{c.get('gain', 0)}) {tp:5.1f} dBTP loss250 {r['loss250']:4.1f} c{r['centroid']:6.0f} {extra}")
    elif argv[0] == "split":
        os.makedirs(argv[2], exist_ok=True)
        only = re.compile(argv[3] if len(argv) > 3 else ".")
        for cid, c, x, sr in read(argv[1]):
            if only.search(cid):
                ch = 1 if x.ndim == 1 else x.shape[1]
                subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(sr), "-ac", str(ch), "-i", "-", "-c:a", "pcm_s16le",
                                os.path.join(argv[2], f"{cid}.wav")], input=x.astype("<f4").tobytes(), check=True)
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
