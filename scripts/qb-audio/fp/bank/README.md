# First Person sound bank

Builds `field.mp3`, `stadium.mp3`, `bank.json` and `CREDITS.md` from CC0 recordings.

```sh
python3 fetch.py --src /tmp/fp-audio/src
python3 build.py --src /tmp/fp-audio/src --out ../../../../qb/fp/audio --work /tmp/fp-audio/work
python3 measure.py --bank ../../../../qb/fp/audio --json /tmp/fp-audio/measure.json
python3 sheet.py --bank ../../../../qb/fp/audio --old ../../../../qb/audio --png /tmp/fp-audio/sheet.png
```

Needs numpy, scipy, soundfile and ffmpeg with libmp3lame. `sheet.py` also needs matplotlib. Keep the downloaded recordings and the work folder outside the repo.

| File | Purpose |
|---|---|
| `sources.json` | Every recording used, with its page, license and download URL |
| `fetch.py` | Downloads the recordings after re-checking the license on each page; stops on anything but CC0 or public domain |
| `build.py` | Renders, packs and encodes the sprites and writes `bank.json` and `CREDITS.md` |
| `field.py`, `stadium.py` | The recipe for each clip |
| `lib.py` | Source loading, license check and slicing |
| `dsp.py` | Filters, dynamics, loudness and reverb |
| `measure.py` | Loudness, true peak, edges and loop seams, measured on the decoded MP3s |
| `sheet.py` | Spectrogram comparison with the previous clips |

All random choices use fixed seeds, so a rebuild with the same tool versions is identical.
