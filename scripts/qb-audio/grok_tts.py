#!/usr/bin/env python3
"""Render the coach and QB lines with the Grok text-to-speech API instead of
Kokoro. Writes the same files tts.py does, so build.py runs unchanged:

    node scripts/qb-audio/phrases.mjs > WORK/phrases.json
    python3 scripts/qb-audio/grok_tts.py WORK            # dry run: requests, characters, cost
    XAI_API_KEY=... python3 scripts/qb-audio/grok_tts.py WORK --live
    python3 scripts/qb-audio/build.py WORK --voices raw-grok

API: POST https://api.x.ai/v1/tts (docs.grok.com, "Text to speech"). Billed per
input character ($15 per 1M at the time of writing); the dry run counts every
character sent, tags included, and makes no network calls.

How clips are made:
- Coach words are read in batches as one comma-separated list ("Gun trips
  right, Stick, Sixty ram, ..."), so each word gets mid-call prosody, and cut
  out by the per-character timestamps (with_timestamps). Lines that end a call
  ("On two, on two.") are read on their own.
- QB lines are one request each, wrapped in <loud>/<emphasis>/<higher-pitch>
  for the shout and urgency the line needs, with an [inhale] lead-in so the
  first word starts clean; the cut starts at the first spoken character.
Stock voices only: no custom or cloned voices.
"""
import argparse
import base64
import difflib
import json
import os
import re
import sys
import time
import urllib.request

import numpy as np
import soundfile as sf

API = "https://api.x.ai/v1/tts"
PRICE_PER_CHAR = 15 / 1_000_000
SR = 24000
# Cast from the published voice descriptions; audition before a full render
# (--audition renders a few lines per candidate).
VOICES = {
    "coach": {"voice": "atlas", "speed": 1.12, "alternates": ["perseus", "orion", "zagan"]},
    "qb": {"voice": "helix", "speed": 1.08, "alternates": ["zenith", "rex", "castor"]},
}
BATCH = 24  # coach words per request
TAG = re.compile(r"<[^>]+>|\[[^\]]+\]")


def qb_markup(p):
    """Speech tags for a QB line, by what kind of line it is."""
    text = p["pre"] + p["say"] + p["post"] if p.get("say") else p["text"]
    i = p["id"]
    if i.startswith("q.break."):
        head, _, tail = text.partition("Ready")
        return f"[inhale] <emphasis>{head.strip()}</emphasis> <loud>Ready{tail}</loud>"
    if i.startswith("q.hard."):
        return f"[inhale] <loud><build-intensity>{text}</build-intensity></loud>"
    if i in ("q.hut", "q.hut.2", "q.hut.3", "q.set", "q.sethut") or i.startswith("q.cadence."):
        return f"[inhale] <loud><emphasis>{text}</emphasis></loud>"
    if i.startswith("q.mike."):
        first, _, second = text.partition("! ")
        return f"[inhale] <loud><higher-pitch>{first}!</higher-pitch></loud> [breath] <loud><emphasis>{second}</emphasis></loud>"
    if i.startswith("q.dummy."):
        return f"[inhale] <loud><fast>{text}</fast></loud>"
    return f"[inhale] <loud><higher-pitch>{text}</higher-pitch></loud>"


def plan_requests(phrases):
    """-> list of {voice, speed, text, items:[{id, say}]}. `say` is the plain
    text to cut out; None means keep the whole line."""
    reqs = []
    coach_words, coach_lines = [], []
    for p in phrases:
        if p["voice"] == "coach":
            if p.get("say") and not p["id"].startswith(("c.down.", "c.togo.")):
                coach_words.append(p)
            else:
                coach_lines.append(p)
    v = VOICES["coach"]
    for k in range(0, len(coach_words), BATCH):
        chunk = coach_words[k:k + BATCH]
        text = ", ".join(p["say"] for p in chunk) + "."
        reqs.append({"voice": v["voice"], "speed": v["speed"], "text": text, "items": [{"id": p["id"], "say": p["say"]} for p in chunk]})
    downs = [p for p in coach_lines if p["id"].startswith("c.down.")]
    togos = [p for p in coach_lines if p["id"].startswith("c.togo.")]
    if downs:
        text = ", ".join(f"{p['say']} ten" for p in downs) + "."
        reqs.append({"voice": v["voice"], "speed": v["speed"], "text": text, "items": [{"id": p["id"], "say": p["say"]} for p in downs]})
    if togos:
        text = ", ".join(f"Third and {p['say']}" for p in togos) + "."
        reqs.append({"voice": v["voice"], "speed": v["speed"], "text": text, "items": [{"id": p["id"], "say": p["say"], "after": "Third and "} for p in togos]})
    for p in coach_lines:
        if p in downs or p in togos:
            continue
        reqs.append({"voice": v["voice"], "speed": v["speed"], "text": f"<emphasis>{p['text']}</emphasis>", "items": [{"id": p["id"], "say": None}]})
    q = VOICES["qb"]
    for p in phrases:
        if p["voice"] == "qb":
            say = p["say"] if p.get("say") else None
            reqs.append({"voice": q["voice"], "speed": q["speed"], "text": qb_markup(p), "items": [{"id": p["id"], "say": say}]})
    return reqs


def call_api(req, key):
    body = json.dumps({
        "text": req["text"], "voice_id": req["voice"], "language": "en", "speed": req["speed"],
        "output_format": {"codec": "wav", "sample_rate": SR}, "with_timestamps": True,
    }).encode()
    for attempt in range(4):
        try:
            r = urllib.request.Request(API, data=body, headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
            return json.loads(urllib.request.urlopen(r, timeout=120).read())
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503) and attempt < 3:
                time.sleep(2 ** (attempt + 2))
                continue
            raise SystemExit(f"TTS error {e.code}: {e.read()[:300]!r}")


def decode_wav(b64):
    path = "/tmp/_grok_tts.wav"
    with open(path, "wb") as f:
        f.write(base64.b64decode(b64))
    a, sr = sf.read(path, dtype="float32")
    if a.ndim > 1:
        a = a.mean(1)
    if sr != SR:
        raise SystemExit(f"expected {SR} Hz, got {sr}")
    return a


def char_times(payload, plain):
    """Per-character (start, end) for `plain` (the request text without tags),
    aligned to the API's graph_chars."""
    ts = payload["audio_timestamps"]
    got = "".join(ts["graph_chars"])
    times = [None] * len(plain)
    sm = difflib.SequenceMatcher(None, plain, got, autojunk=False)
    for blk in sm.get_matching_blocks():
        for j in range(blk.size):
            times[blk.a + j] = ts["graph_times"][blk.b + j]
    return times


def span_time(times, a, b, first=True):
    rng = range(a, b) if first else range(b - 1, a - 1, -1)
    for i in rng:
        if times[i] is not None and times[i][1] > times[i][0]:
            return times[i][0] if first else times[i][1]
    return None


def fade(x, ms=6):
    n = int(SR * ms / 1000)
    x = x.copy()
    if len(x) > 2 * n:
        x[:n] *= np.linspace(0, 1, n)
        x[-n:] *= np.linspace(1, 0, n)
    return x


def cut(audio, payload, req):
    plain = TAG.sub("", req["text"])
    plain = re.sub(r"\s+", " ", plain).strip()
    times = char_times(payload, plain)
    out = {}
    pos = 0
    spans = []
    for it in req["items"]:
        if it["say"] is None:
            a, b = 0, len(plain)
        else:
            a = plain.index(it["say"], pos + len(it.get("after", "")) if it.get("after") else pos)
            b = a + len(it["say"])
        pos = b
        spans.append((a, b))
    bounds = [(span_time(times, a, b, True), span_time(times, a, b, False)) for a, b in spans]
    for k, it in enumerate(req["items"]):
        s, e = bounds[k]
        if s is None or e is None:
            raise SystemExit(f"{it['id']}: no timestamps for {it['say']!r}")
        s -= 0.03
        e += 0.06
        if k > 0 and bounds[k - 1][1] is not None:
            s = max(s, bounds[k - 1][1] + 0.01)
        if k + 1 < len(bounds) and bounds[k + 1][0] is not None:
            e = min(e, bounds[k + 1][0] - 0.01)
        out[it["id"]] = fade(audio[max(0, int(s * SR)):int(e * SR)])
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("work", nargs="?", default=os.path.expanduser("~/qbtts"))
    ap.add_argument("--live", action="store_true", help="call the API (billed); needs XAI_API_KEY")
    ap.add_argument("--only", help="regex of clip ids to render")
    ap.add_argument("--audition", action="store_true", help="render a few lines with each candidate voice")
    args = ap.parse_args()
    phrases = json.load(open(os.path.join(args.work, "phrases.json")))
    if args.only:
        phrases = [p for p in phrases if re.search(args.only, p["id"])]
    reqs = plan_requests(phrases)
    if args.audition:
        sample = [r for r in reqs if r["voice"] == VOICES["coach"]["voice"]][:1] + [r for r in reqs if r["items"][0]["id"] in ("q.mike.54", "q.hard.blue80", "q.break.two")]
        reqs = []
        for r in sample:
            role = "coach" if r["voice"] == VOICES["coach"]["voice"] else "qb"
            for v in [VOICES[role]["voice"], *VOICES[role]["alternates"]]:
                reqs.append({**r, "voice": v, "audition": True})
    chars = sum(len(r["text"]) for r in reqs)
    by_voice = {}
    for r in reqs:
        by_voice[r["voice"]] = by_voice.get(r["voice"], 0) + len(r["text"])
    print(f"{len(reqs)} requests, {sum(len(r['items']) for r in reqs)} clips, {chars:,} characters, ${chars * PRICE_PER_CHAR:.2f}")
    for v, c in sorted(by_voice.items()):
        print(f"  {v:8} {c:7,} chars  ${c * PRICE_PER_CHAR:.3f}")
    if not args.live:
        print("dry run: no API calls made (pass --live to render)")
        return
    key = os.environ.get("XAI_API_KEY")
    if not key:
        raise SystemExit("XAI_API_KEY is not set")
    out_dir = os.path.join(args.work, "audition-grok" if args.audition else "raw-grok")
    os.makedirs(out_dir, exist_ok=True)
    for n, r in enumerate(reqs, 1):
        payload = call_api(r, key)
        audio = decode_wav(payload["audio"])
        if r.get("audition"):
            sf.write(os.path.join(out_dir, f"{r['voice']}.{r['items'][0]['id']}.wav"), audio, SR)
        else:
            for cid, clip in cut(audio, payload, r).items():
                sf.write(os.path.join(out_dir, cid + ".wav"), clip, SR)
        print(f"[{n}/{len(reqs)}] {r['voice']} {r['items'][0]['id']}", file=sys.stderr)


if __name__ == "__main__":
    main()
