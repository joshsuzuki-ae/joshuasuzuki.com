#!/usr/bin/env python3
"""Download the recordings listed in sources.json, re-checking each license on
the file's own page. Anything that is not CC0 or public domain stops the fetch.

    python3 fetch.py --src WORK/src

The raw files stay out of the repo; build.py reads them from the same folder.
"""
import argparse
import json
import os
import re
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
UA = "qb1-audio-build/1.0 (https://joshuasuzuki.com)"
ALLOWED = ("CC0", "Public domain")
FREE = re.compile(r"^https?://creativecommons\.org/publicdomain/(zero|mark)/1\.0/?$")


def get(url):
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code != 429 or attempt == 3:
                raise
            time.sleep(20 * (attempt + 1))


def check(key, s):
    if s.get("license") not in ALLOWED or not FREE.match(s.get("license_url", "")):
        raise SystemExit(f"{key}: license {s.get('license')!r} is not CC0 or public domain")


def page_license(url):
    html = get(url).decode("utf-8", "replace")
    for tag in re.findall(r"<a\b[^>]*>", html):
        if 'title="Go to the full license text"' in tag:
            m = re.search(r'href="([^"]+)"', tag)
            return m.group(1) if m else ""
    return ""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True, help="folder to download into")
    ap.add_argument("--sources", default=os.path.join(HERE, "sources.json"))
    a = ap.parse_args()
    with open(a.sources) as f:
        sources = json.load(f)
    for key, s in sources.items():
        check(key, s)
    os.makedirs(a.src, exist_ok=True)
    for key, s in sources.items():
        dest = os.path.join(a.src, key + s.get("ext", ".mp3"))
        if os.path.exists(dest):
            continue
        lic = page_license(s["url"])
        if not FREE.match(lic):
            raise SystemExit(f"{key}: {s['url']} now shows license {lic!r}, not CC0 or public domain")
        data = get(s["file"])
        with open(dest + ".part", "wb") as f:
            f.write(data)
        os.replace(dest + ".part", dest)
        print(f"{s['license']}  {key}  {s['title']}")
        time.sleep(0.5)


if __name__ == "__main__":
    main()
