#!/usr/bin/env python3
"""Render the coach and QB lines with the Grok text-to-speech API instead of
Kokoro. Writes the same files tts.py does, so build.py runs unchanged:

    node scripts/qb-audio/phrases.mjs > WORK/phrases.json
    python3 scripts/qb-audio/grok_tts.py WORK            # dry run: requests, characters, cost
    XAI_API_KEY=... python3 scripts/qb-audio/grok_tts.py WORK --live --tiers 0,1,2
    python3 scripts/qb-audio/build.py WORK --voices raw-grok

API: POST https://api.x.ai/v1/tts (docs.grok.com, "Text to speech"). Billed per
input character ($15 per 1M at the time of writing); the dry run counts every
character sent, tags included, and makes no network calls.

Intensity tiers (qb/js/audio/plan.js picks one per snap): 0 normal (early
downs), 1 hot (third and fourth down, red zone, two-minute, hurry-up), 2 max
(hard count, last-second snap; QB only). Tier 0 is the plain clip id; tiers 1
and 2 are written as "<id>@1" and "<id>@2", and the engine falls back to the
next lower tier when one is missing.

How clips are made:
- Coach words are read in batches as one list ("Gun trips right, Stick, Sixty
  ram, ..."), so each word gets mid-call prosody, and cut out by the
  per-character timestamps (with_timestamps). Lines that end a call ("On two,
  on two.") are read on their own. Hotter tiers read faster, louder and with
  exclamations: urgent and clipped on the headset.
- QB lines are one request each, shouted over a loud stadium: every phrase in
  <loud>, a [breath] between phrases, then <higher-pitch>, <build-intensity>
  and <fast> as the tier rises. An [inhale] lead-in keeps the first word clean;
  the cut starts at the first spoken character.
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
# Cast from two auditions (media/qb-game/grok-voice-audition*.mp4 in the
# Project store); --audition renders the tiers for every candidate.
VOICES = {
    "coach": {"voice": "atlas", "alternates": ["perseus", "zagan"]},
    "qb": {"voice": "castor", "alternates": ["zenith", "helix"]},
}
# Speed per tier (the API allows 0.7 to 1.5). The coach has no tier 2: the
# hard count and the last-second snap are the QB's.
SPEED = {"coach": {0: 1.25, 1: 1.35}, "qb": {0: 1.15, 1: 1.22, 2: 1.3}}
# Tier 2 is only ever played on the snap: hard counts, the cadence and huts.
MAX_LINES = re.compile(r"q\.(hard\.|cadence\.|hut|set)")
BATCH = 24  # coach words per request
TAG = re.compile(r"<[^>]+>|\[[^\]]+\]")
SENTENCE = re.compile(r"(?<=[!?.])\s+")


def tier_id(cid, tier):
    return cid if tier == 0 else f"{cid}@{tier}"


def wrap(text, *tags):
    for t in reversed(tags):
        text = f"<{t}>{text}</{t}>"
    return text


def exclaim(text):
    """"On two, on two." -> "On two! On two!": short, clipped phrases."""
    text = re.sub(r",\s+", "! ", text.strip())
    text = re.sub(r"(?<!\.)\.(?!\.)", "!", text)
    text = re.sub(r"! (\w)", lambda m: "! " + m.group(1).upper(), text)
    return text if text[-1] in "!?." else text + "!"


def coach_markup(parts, tier):
    """A list of call parts read as one coach transmission. Three nested tags
    with <build-intensity> get read aloud by some voices ("Build in six")."""
    text = ", ".join(parts) + "."
    return wrap(text, "loud") if tier == 0 else wrap(exclaim(text), "loud", "fast")


def coach_line(text, tier):
    """A line that ends a call ("On two, on two."), read on its own."""
    return wrap(text, "loud", "emphasis") if tier == 0 else wrap(exclaim(text), "loud", "emphasis")


def qb_markup(p, tier=0):
    """Speech tags for a QB line: a shout over the crowd, hotter by tier. Lines
    cut out of a carrier sentence (`say`) keep their text as written."""
    if p.get("say"):
        return f"[inhale] {wrap(p['pre'] + p['say'] + p['post'], 'loud', 'emphasis')}"
    text = p["text"]
    if tier >= 1:
        text = exclaim(text)
    if tier == 2:
        # The last word is the snap: "HUT!", "BREAK!".
        text = re.sub(r"(?<![\w-])(\w+)([!.?]*)$", lambda m: m.group(1).upper() + (m.group(2) or "!"), text)
    tags = {0: ("loud", "emphasis"), 1: ("loud", "higher-pitch", "emphasis"), 2: ("loud", "build-intensity", "higher-pitch", "fast")}[tier]
    phrases = [s for s in SENTENCE.split(text) if s]
    return "[inhale] " + " [breath] ".join(wrap(s, *tags) for s in phrases)


def plan_requests(phrases, tiers=(0,), voices=None):
    """-> list of {voice, speed, text, items:[{id, say}]}. `say` is the plain
    text to cut out; None means keep the whole line."""
    voices = voices or {r: VOICES[r]["voice"] for r in VOICES}
    reqs = []
    coach_words, coach_lines = [], []
    for p in phrases:
        if p["voice"] == "coach":
            if p.get("say") and not p["id"].startswith(("c.down.", "c.togo.")):
                coach_words.append(p)
            else:
                coach_lines.append(p)
    downs = [p for p in coach_lines if p["id"].startswith("c.down.")]
    togos = [p for p in coach_lines if p["id"].startswith("c.togo.")]
    for tier in [t for t in tiers if t in SPEED["coach"]]:
        c = {"voice": voices["coach"], "speed": SPEED["coach"][tier], "tier": tier}
        for k in range(0, len(coach_words), BATCH):
            chunk = coach_words[k:k + BATCH]
            reqs.append({**c, "text": coach_markup([p["say"] for p in chunk], tier), "items": [{"id": tier_id(p["id"], tier), "say": p["say"]} for p in chunk]})
        if downs:
            reqs.append({**c, "text": coach_markup([f"{p['say']} ten" for p in downs], tier), "items": [{"id": tier_id(p["id"], tier), "say": p["say"]} for p in downs]})
        if togos:
            reqs.append({**c, "text": coach_markup([f"Third and {p['say']}" for p in togos], tier), "items": [{"id": tier_id(p["id"], tier), "say": p["say"], "after": "Third and "} for p in togos]})
        for p in coach_lines:
            if p in downs or p in togos:
                continue
            reqs.append({**c, "text": coach_line(p["text"], tier), "items": [{"id": tier_id(p["id"], tier), "say": None}]})
    for tier in [t for t in tiers if t in SPEED["qb"]]:
        for p in phrases:
            if p["voice"] == "qb" and (tier < 2 or MAX_LINES.match(p["id"])):
                say = p["say"] if p.get("say") else None
                reqs.append({"voice": voices["qb"], "speed": SPEED["qb"][tier], "tier": tier, "text": qb_markup(p, tier), "items": [{"id": tier_id(p["id"], tier), "say": say}]})
    return reqs


# A third-down call, read whole (not cut from batches) so the audition hears
# the tier's delivery over a real call.
AUDITION_CALL = ["Third and six", "Gun trips right", "Z jet", "Sixty ram", "Stick", "On two, on two"]
AUDITION_QB = {"q.mike.54": (0, 1), "q.break.two": (0, 1), "q.hard.blue80": (2,), "q.sethut": (2,)}


def audition_requests(phrases):
    """Each candidate voice reads the coach call at tiers 0 and 1 and the QB
    lines at the tiers they're used in; the script's first coach batch is read
    at tier 0 too, against the earlier audition's untiered read of it."""
    by_id = {p["id"]: p for p in phrases}
    first_batch = plan_requests(phrases, (0,))[0]
    reqs = []
    for v in [VOICES["coach"]["voice"], *VOICES["coach"]["alternates"]]:
        for tier in (0, 1):
            reqs.append({"voice": v, "speed": SPEED["coach"][tier], "tier": tier, "text": coach_markup(AUDITION_CALL, tier), "label": f"coach.call@{tier}"})
        reqs.append({**first_batch, "voice": v, "label": "coach.batch1@0"})
    for v in [VOICES["qb"]["voice"], *VOICES["qb"]["alternates"]]:
        for cid, tiers in AUDITION_QB.items():
            for tier in tiers:
                reqs.append({"voice": v, "speed": SPEED["qb"][tier], "tier": tier, "text": qb_markup(by_id[cid], tier), "label": f"{cid}@{tier}"})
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
    ap.add_argument("--audition", action="store_true", help="render the tiers with each candidate voice")
    ap.add_argument("--tiers", default="0", help="intensity tiers to render, e.g. 0,1,2 (coach stops at 1)")
    args = ap.parse_args()
    phrases = json.load(open(os.path.join(args.work, "phrases.json")))
    if args.audition:
        reqs = audition_requests(phrases)
    else:
        if args.only:
            phrases = [p for p in phrases if re.search(args.only, p["id"])]
        reqs = plan_requests(phrases, tuple(int(t) for t in args.tiers.split(",")))
    chars = sum(len(r["text"]) for r in reqs)
    by_voice = {}
    for r in reqs:
        by_voice[r["voice"]] = by_voice.get(r["voice"], 0) + len(r["text"])
    print(f"{len(reqs)} requests, {sum(len(r.get('items', [1])) for r in reqs)} clips, {chars:,} characters, ${chars * PRICE_PER_CHAR:.2f}")
    for v, c in sorted(by_voice.items()):
        print(f"  {v:8} {c:7,} chars  ${c * PRICE_PER_CHAR:.3f}")
    if not args.live:
        print("dry run: no API calls made (pass --live to render)")
        return
    key = os.environ.get("XAI_API_KEY")
    if not key:
        raise SystemExit("XAI_API_KEY is not set")
    out_dir = os.path.join(args.work, "audition-grok-tiers" if args.audition else "raw-grok")
    os.makedirs(out_dir, exist_ok=True)
    for n, r in enumerate(reqs, 1):
        payload = call_api(r, key)
        audio = decode_wav(payload["audio"])
        if args.audition:
            sf.write(os.path.join(out_dir, f"{r['voice']}.{r['label']}.wav"), audio, SR)
        else:
            for cid, clip in cut(audio, payload, r).items():
                sf.write(os.path.join(out_dir, cid + ".wav"), clip, SR)
        print(f"[{n}/{len(reqs)}] {r['voice']} {r.get('label') or r['items'][0]['id']}", file=sys.stderr)
    if args.audition:
        with open(os.path.join(out_dir, "audition.json"), "w") as f:
            json.dump([{k: r[k] for k in ("voice", "label", "tier", "speed", "text")} for r in reqs], f, indent=1)


if __name__ == "__main__":
    main()
