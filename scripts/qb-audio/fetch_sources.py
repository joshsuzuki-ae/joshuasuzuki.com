#!/usr/bin/env python3
"""Download the recorded stadium sources (CC0 / public domain, from Wikimedia
Commons) into the work directory, with their license metadata.

    python3 scripts/qb-audio/fetch_sources.py [workdir]

The raw files are large and stay out of the repo; build.py trims and encodes
the parts the game uses.
"""
import json
import os
import re
import sys
import urllib.parse
import urllib.request

UA = "qb1-audio-build/1.0 (https://joshuasuzuki.com)"

# Commons file title -> short name used by build.py.
SOURCES = {
    "360703 eguobyte large-crowd-medium-distance-stereo.wav": "crowd_large",
    "211146 unfa another-crowd.flac": "crowd_unfa",
    "218318 splicesound referee-whistle-blow-gymnasium.wav": "whistle",
    "277021 sandermotions applause-2.wav": "applause",
    "Soundgoats - Audience Booing.wav": "boo",
    "Clapping hurray.ogg": "clap_hurray",
}
ALLOWED = ("CC0", "Public domain", "Public Domain")


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    return urllib.request.urlopen(req, timeout=60).read()


def strip(html):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", html or "")).strip()


def main():
    work = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser("~/qbtts/src")
    os.makedirs(work, exist_ok=True)
    for title, name in SOURCES.items():
        q = urllib.parse.urlencode({
            "action": "query", "format": "json", "prop": "imageinfo",
            "iiprop": "url|extmetadata", "titles": "File:" + title,
        })
        page = next(iter(json.loads(get("https://commons.wikimedia.org/w/api.php?" + q))["query"]["pages"].values()))
        info = page["imageinfo"][0]
        meta = info["extmetadata"]
        lic = strip(meta.get("LicenseShortName", {}).get("value"))
        if lic not in ALLOWED:
            raise SystemExit(f"{title}: license {lic!r} is not CC0 or public domain")
        ext = os.path.splitext(title)[1].lower()
        dest = os.path.join(work, name + ext)
        if not os.path.exists(dest):
            with open(dest, "wb") as f:
                f.write(get(info["url"]))
        record = {
            "name": name,
            "title": "File:" + title,
            "page": info["descriptionurl"],
            "license": lic,
            "artist": strip(meta.get("Artist", {}).get("value")),
            "credit": strip(meta.get("Credit", {}).get("value")),
            "description": strip(meta.get("ImageDescription", {}).get("value"))[:400],
        }
        with open(os.path.join(work, name + ".json"), "w") as f:
            json.dump(record, f, indent=1)
        print(f"{lic:14} {name:12} {record['artist'][:40]}")


if __name__ == "__main__":
    main()
