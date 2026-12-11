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
- Coach words are read in batches as one list with a [pause] between them,
  cut at the silences. Normal tier: <emphasis> at 1.5x, a coordinator's
  rhythmic, inflected read; hot tier: exclaimed under <loud>. build.py
  squeezes them a little more (pitch kept) and puts them on a digital radio.
- The QB relays the coach's call in the huddle in his own voice: the coach's
  vocabulary as "r.*" clips, no tags at 1.5x (quick, conversational, close);
  build.py keeps them dry (qb_huddle).
- QB lines at the line (Sirius): spoken over the crowd, so louder and higher
  than his huddle voice. Normal tier: clipped with periods under <loud>; hot
  tier: exclaimed, a real shout; max tier (hard counts, cadence, huts) adds
  <emphasis>. build.py trims them tight and puts them on a close body mic.
Stock voices only: no custom or cloned voices.
"""
import argparse
import base64
import difflib
import hashlib
import json
import os
import re
import sys
import time
import urllib.request

import numpy as np
import soundfile as sf

from build import qb_field

API = "https://api.x.ai/v1/tts"
PRICE_PER_CHAR = 15 / 1_000_000
SR = 24000
# Cast from two auditions (media/qb-game/grok-voice-audition*.mp4 in the
# Project store); --audition renders the tiers for every candidate.
VOICES = {
    "coach": {"voice": "atlas", "alternates": ["perseus", "zagan"]},
    "qb": {"voice": "sirius", "alternates": ["rex", "castor"]},
    # The QB relaying the coach's call in the huddle: the QB's voice, quick,
    # firm and close (no tags), the coach's vocabulary as "r.*" clips.
    "relay": {"voice": "sirius", "alternates": []},
}
# Speed per tier (the API allows 0.7 to 1.5). The coach has no tier 2: the
# hard count and the last-second snap are the QB's.
# Tuned against how the real thing sounds (written references and speech
# research; no game or broadcast audio): a coordinator reads the call in
# 3-5 s, rhythmic and inflected, not shouted; the QB rattles it off in the
# huddle at a conversational pitch; at the line he speaks over the crowd,
# louder and higher (Lombard effect), and shouts on the hot downs.
SPEED = {"coach": {0: 1.5, 1: 1.5}, "qb": {0: 1.15, 1: 1.15, 2: 1.2}, "relay": {0: 1.5}}
QB_TAGS = {0: ("loud",), 1: ("loud",), 2: ("loud", "emphasis")}
QB_BATCH = 12  # QB lines per request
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


def coach_markup(parts, tier, sep=", "):
    """A list of call parts read as one coach transmission. Three nested tags
    with <build-intensity> get read aloud by some voices ("Build in six")."""
    text = sep.join(parts) + "."
    return wrap(text, "emphasis") if tier == 0 else wrap(exclaim(text), "loud")


# Between words read in a batch to be cut apart: at speed a bare comma often
# runs on ("Deuce, Stack"), leaving no silence to cut in.
BATCH_SEP = ", [pause] "


def coach_line(text, tier):
    """A line that ends a call ("On two, on two."), read on its own."""
    return wrap(text, "emphasis") if tier == 0 else wrap(exclaim(text), "loud")


def qb_line(p, tier=0):
    """A QB line as a cadence bark: clipped with periods for tier 0, exclaimed
    for the hotter tiers. Tags are added by qb_markup or the batch."""
    text = p["say"] if p.get("say") else p["text"]
    text = re.sub(r"\b[A-Z]{2,}\b", lambda m: m.group().capitalize(), text)  # "HUT!" is still just "Hut!"
    if tier == 0:
        return re.sub(r"(?<!\.)!", ".", text)
    return exclaim(text)


def qb_markup(p, tier=0):
    return wrap(qb_line(p, tier), *QB_TAGS[tier])


def relay_markup(parts, sep=", "):
    return sep.join(parts) + "."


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
            reqs.append({**c, "text": coach_markup([p["say"] for p in chunk], tier, BATCH_SEP), "items": [{"id": tier_id(p["id"], tier), "say": p["say"]} for p in chunk]})
        if downs:
            reqs.append({**c, "text": coach_markup([f"{p['say']} ten" for p in downs], tier, BATCH_SEP), "items": [{"id": tier_id(p["id"], tier), "say": p["say"]} for p in downs]})
        if togos:
            reqs.append({**c, "text": coach_markup([f"Third and {p['say']}" for p in togos], tier, BATCH_SEP), "items": [{"id": tier_id(p["id"], tier), "say": p["say"], "after": "Third and "} for p in togos]})
        for p in coach_lines:
            if p in downs or p in togos:
                continue
            reqs.append({**c, "text": coach_line(p["text"], tier), "items": [{"id": tier_id(p["id"], tier), "say": None}]})
    if 0 in tiers:
        words = [p for p in phrases if p["voice"] == "relay" and p.get("say")]
        r = {"voice": voices["relay"], "speed": SPEED["relay"][0], "tier": 0}
        for k in range(0, len(words), BATCH):
            chunk = words[k:k + BATCH]
            reqs.append({**r, "text": relay_markup([p["say"] for p in chunk], BATCH_SEP), "items": [{"id": p["id"], "say": p["say"]} for p in chunk]})
        for p in phrases:
            if p["voice"] == "relay" and not p.get("say"):
                reqs.append({**r, "text": p["text"], "items": [{"id": p["id"], "say": None}]})
    for tier in [t for t in tiers if t in SPEED["qb"]]:
        lines = [p for p in phrases if p["voice"] == "qb" and (tier < 2 or MAX_LINES.match(p["id"]))]
        for k in range(0, len(lines), QB_BATCH):
            chunk = lines[k:k + QB_BATCH]
            says = [qb_line(p, tier) for p in chunk]
            reqs.append({"voice": voices["qb"], "speed": SPEED["qb"][tier], "tier": tier, "text": wrap(" [pause] ".join(says), *QB_TAGS[tier]), "items": [{"id": tier_id(p["id"], tier), "say": s} for p, s in zip(chunk, says)]})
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


def char_times(payload, text):
    """Per-character (start, end) for `text` (the request text, tags
    included), aligned to the API's graph_chars, which mirror it."""
    ts = payload["audio_timestamps"]
    got = "".join(ts["graph_chars"])
    times = [None] * len(text)
    sm = difflib.SequenceMatcher(None, text, got, autojunk=False)
    for blk in sm.get_matching_blocks():
        for j in range(blk.size):
            times[blk.a + j] = ts["graph_times"][blk.b + j]
    return times


def fade(x, ms=6):
    n = int(SR * ms / 1000)
    x = x.copy()
    if len(x) > 2 * n:
        x[:n] *= np.linspace(0, 1, n)
        x[-n:] *= np.linspace(1, 0, n)
    return x


def trim_silence(x, floor_db=-45, lead=0.02, tail=0.04):
    hop = int(0.005 * SR)
    if len(x) < 2 * hop:
        return x
    env = np.array([np.sqrt(np.mean(x[i:i + hop] ** 2)) for i in range(0, max(1, len(x) - hop), hop)])
    if not len(env) or env.max() <= 0:
        return x
    on = np.nonzero(env > env.max() * 10 ** (floor_db / 20))[0]
    return x[max(0, on[0] * hop - int(lead * SR)): min(len(x), (on[-1] + 1) * hop + int(tail * SR))]


SEP = set(" ,.!?")


class NoTimestamps(Exception):
    pass


def cut(audio, payload, req, lenient=False):
    """Cut each item out of one read, in the middle of the silent gap between
    words. The timestamps only say roughly where each pause is: a
    multi-syllable word's time sits on its first letter, an opening tag soaks
    up the first word's, and a single letter's sound runs on into the comma
    after it. lenient: keep a clip that comes out implausibly short, with a
    warning."""
    text = req["text"]
    masked = TAG.sub(lambda m: "\0" * len(m.group()), text)
    times = char_times(payload, text)
    n = len(audio)
    hop = int(0.01 * SR)
    env = np.array([np.sqrt(np.mean(audio[i:i + hop] ** 2)) for i in range(0, n, hop)])
    db = 20 * np.log10(env / (env.max() + 1e-12) + 1e-9)
    gaps, run = [], None  # silent runs of 20 ms or more, in seconds
    for i, quiet in enumerate(db < -38):
        if quiet and run is None:
            run = i
        elif not quiet and run is not None:
            if i - run >= 2:
                gaps.append((run * hop / SR, i * hop / SR))
            run = None

    def pause(i, step):
        """The (start, end) seconds of the run of separators from i on."""
        span = []
        while 0 <= i < len(text) and (masked[i] in SEP or masked[i] == "\0"):
            if masked[i] in SEP and times[i] is not None:
                span += times[i]
            i += step
        return (min(span), max(span)) if span else None

    def boundary(p):
        near = [g for g in gaps if g[1] > p[0] - 0.12 and g[0] < p[1] + 0.12]
        if near:
            mid = (p[0] + p[1]) / 2
            g = min(near, key=lambda g: abs((g[0] + g[1]) / 2 - mid))
            return int((g[0] + g[1]) / 2 * SR)
        lo, hi = int(max(0, p[0] - 0.03) * SR), int(min(n / SR, p[1] + 0.03) * SR)
        return lo + int(np.argmin(np.abs(audio[lo:hi]))) if hi > lo else lo

    out = {}
    pos = 0
    for it in req["items"]:
        if it["say"] is None:
            a, b = 0, len(text)
        else:
            a = masked.index(it["say"], pos + len(it.get("after", "")) if it.get("after") else pos)
            b = a + len(it["say"])
        pos = b
        before, after = pause(a - 1, -1), pause(b, 1)
        s = boundary(before) if before and it["say"] is not None and a > 0 else 0
        e = boundary(after) if after and it["say"] is not None and b < len(text) else n
        if e <= s:
            s, e = int(before[0] * SR) if before else 0, int(after[1] * SR) if after else n
        clip = trim_silence(audio[s:e])
        if it["say"] is not None and len(clip) / SR < 0.06 + 0.015 * len(it["say"]):
            if not lenient:
                raise NoTimestamps(f"{it['id']}: {len(clip) / SR:.2f}s is too short for {it['say']!r}")
            print(f"warning: {it['id']} is only {len(clip) / SR:.2f}s; listen to it", file=sys.stderr)
        out[it["id"]] = fade(clip)
    return out


# Third audition: the QB as a firm, even cadence bark with few or no tags.
# Each voice reads all the calls in one request, so the voice and level stay
# even, and they're cut apart by the timestamps.
CADENCE = [("set", "Set"), ("hut", "Hut"), ("blue80", "Blue eighty"), ("mike54", "Mike is fifty-four"), ("kill", "Kill, kill"), ("break", "Ready, break")]
CADENCE_STYLES = {
    "plain": (1.1, lambda calls: " [pause] ".join(f"{c}!" for c in calls)),
    "clipped": (1.05, lambda calls: wrap(" [pause] ".join(f"{c}." for c in calls), "emphasis")),
}


def redo_requests(phrases, ids):
    """Each listed clip read on its own and kept whole: for the few words a
    batch cut mangles (a number cut out of "Third and eighteen", a word that
    bled into its neighbor)."""
    by_id = {p["id"]: p for p in phrases}
    reqs = []
    for cid in ids:
        base, _, t = cid.partition("@")
        tier, p = int(t or 0), by_id[base]
        role = p["voice"]
        if role == "coach":
            text = coach_markup([p["say"]], tier) if p.get("say") else coach_line(p["text"], tier)
        elif role == "relay":
            text = relay_markup([p["say"]]) if p.get("say") else p["text"]
        else:
            text = qb_markup(p, tier)
        reqs.append({"voice": VOICES[role]["voice"], "speed": SPEED[role][tier], "tier": tier, "text": text, "items": [{"id": cid, "say": None}]})
    return reqs


def cadence_requests(voices):
    reqs = []
    for v in voices:
        for style, (speed, text) in CADENCE_STYLES.items():
            items = [{"id": f"{v}.{style}.{cid}", "say": say} for cid, say in CADENCE]
            reqs.append({"voice": v, "speed": speed, "text": text([say for _, say in CADENCE]), "label": f"cadence.{style}", "items": items})
    return reqs


def read(r, key, cache, fresh=False):
    """One API read, kept in `cache` (audio and timestamps) so cuts can be
    redone without paying again. fresh: read again and replace the kept one."""
    h = hashlib.sha1(json.dumps([r["voice"], r["speed"], r["text"]]).encode()).hexdigest()[:16]
    path = os.path.join(cache, h + ".json")
    if os.path.exists(path) and not fresh:
        with open(path) as f:
            return json.load(f)
    payload = call_api(r, key)
    with open(path, "w") as f:
        json.dump(payload, f)
    return payload


def render(r, key, cache, lenient_after=2):
    """-> clips. Rereads a request whose cut fails, then keeps the last take."""
    for attempt in range(lenient_after + 1):
        payload = read(r, key, cache, fresh=attempt > 0)
        try:
            return cut(decode_wav(payload["audio"]), payload, r, lenient=attempt == lenient_after)
        except NoTimestamps as e:
            print(f"retrying: {e}", file=sys.stderr)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("work", nargs="?", default=os.path.expanduser("~/qbtts"))
    ap.add_argument("--live", action="store_true", help="call the API (billed); needs XAI_API_KEY")
    ap.add_argument("--only", help="regex of clip ids to render")
    ap.add_argument("--audition", action="store_true", help="render the tiers with each candidate voice")
    ap.add_argument("--tiers", default="0", help="intensity tiers to render, e.g. 0,1,2 (coach stops at 1)")
    ap.add_argument("--cadence", help="QB cadence audition with these voices, e.g. castor,rex")
    ap.add_argument("--redo", help="clip ids to read again one by one, e.g. c.togo.18,c.60@1 (replaces them)")
    args = ap.parse_args()
    # An alias reuses another clip (build.py points its manifest entry there).
    phrases = [p for p in json.load(open(os.path.join(args.work, "phrases.json"))) if "alias" not in p]
    if args.cadence:
        reqs = cadence_requests(args.cadence.split(","))
    elif args.redo:
        reqs = redo_requests(phrases, args.redo.split(","))
    elif args.audition:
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
    out_dir = os.path.join(args.work, "audition-grok-cadence" if args.cadence else "audition-grok-tiers" if args.audition else "raw-grok")
    cache = os.path.join(out_dir, "_reads")
    os.makedirs(cache, exist_ok=True)
    for n, r in enumerate(reqs, 1):
        if args.audition:
            payload = call_api(r, key)
            sf.write(os.path.join(out_dir, f"{r['voice']}.{r['label']}.wav"), decode_wav(payload["audio"]), SR)
        elif not args.redo and all(os.path.exists(os.path.join(out_dir, it["id"] + ".wav")) for it in r["items"]):
            continue  # rendered by an earlier run
        else:
            clips = render(r, key, cache)
            for cid, clip in clips.items():
                sf.write(os.path.join(out_dir, cid + ".wav"), clip, SR)
                if args.cadence:
                    sf.write(os.path.join(out_dir, cid + ".field.wav"), qb_field(clip, SR, 16000).astype(np.float32), 16000)
        print(f"[{n}/{len(reqs)}] {r['voice']} {r.get('label') or r['items'][0]['id']}", file=sys.stderr)
    if args.audition:
        with open(os.path.join(out_dir, "audition.json"), "w") as f:
            json.dump([{k: r[k] for k in ("voice", "label", "tier", "speed", "text")} for r in reqs], f, indent=1)


if __name__ == "__main__":
    main()
