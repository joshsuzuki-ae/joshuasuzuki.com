# QB1 audio

Pre-rendered voices, crowd and effects for `/qb/`, played by
`qb/js/audio/engine.js`. Sources and licenses: [SOURCES.md](./SOURCES.md).

About 1.5 MB in four MP3 sprites (mono; Chrome, Safari and iOS all decode
MP3). Nothing loads until `load()`: the compatibility wrapper in
`qb/js/ui/audio.js` starts it on the first tap or key after the page is up.
Decoding runs off the main thread, and playback is scheduled on the Web Audio
clock.

## Wiring it in

`index.html`'s CSP has `default-src 'none'` and no `connect-src`, which
blocks the `fetch` for the sprites. Add `connect-src 'self'` (and
`media-src 'self'` for safety) to the meta CSP.

`main.js` keeps working unchanged through `createAudio()` in
`qb/js/ui/audio.js`: `situation`, `hush`, `roar`, `groan`, `snap`, `pop`,
`catchThud`, `hit`, `whistle`, `tick` and `say(barkText)` map onto the engine.
Move to the API below to get the radio call, the QB's line calls and the
home/away crowd.

## API

```js
import { createAudio } from "./ui/audio.js"; // or createGameAudio from ./audio/engine.js
const audio = createAudio({ base: "/qb/audio/" });

audio.load();                  // after the menu; resolves when all sprites are in
audio.unlock();                // in a tap/key handler (iOS needs a gesture)
audio.setEnabled(on); audio.setVolume({ master, radio, voice, crowd, sfx });

// Coach on the helmet radio. `call` is the game's call tokens (state.call) or
// a plain string with commas between parts, from any playbook:
//   "12 Tight Right, Shift to Bunch, Y Orbit, 6-Jet Long Dig"
audio.callDuration(call, { down, togo });  // seconds, synchronous; equals playCall's duration
                                           // (before the manifest loads: an estimate, ~10% short)
const c = audio.playCall(call, { down, togo, goal, cutoffAfter });
c.duration;   // seconds from squelch open to squelch close: pace the call phase by this
c.missing;    // words with no clip (skipped); empty for every playbook term
await c.ended;  // "done" | "cut" | "stopped" | "skipped" (audio not loaded)
audio.cutRadio();  // the 15-second cutoff: the coach drops out mid-word
// cutoffAfter: seconds into the call when the radio cuts by itself.

// QB at the line. Each returns the clip's length in seconds (0 if not loaded).
audio.qb.mike(54);           // "Fifty-four's the Mike! Fifty-four!"
audio.qb.slide(-1);          // "Lion! Lion!" (1: "Ram! Ram!")
audio.qb.kill("Four Verts"); // "Kill! Kill! Four verts! Four verts!" (any game or playbook concept)
audio.qb.check("Smash");     // audible: "Check! Check! Smash! Smash!"
audio.qb.maxProtect(true);   // "Max! Max! Everybody stay in!" / false: "Base! Base!"
audio.qb.dummy(text?);       // the engine's dummy-call bark, or a random one
audio.qb.hardCount(text?);   // "Blue eighty! Blue eighty! HUT!" ...
audio.qb.hut({ first });     // first: "Set, hut!" / "Green nineteen, set hut!"; then "Hut!"
audio.qb.set(); audio.qb.spike();
audio.qb.breakHuddle(2);     // "On two, on two. Ready... break!" + team clap (1, 2, 3, "silent")
audio.qb.bark(text);         // any engine bark string it knows; 0 if it isn't a spoken line

// Crowd. Most of the building roots for the home team.
audio.setSituation({
  down, togo, offenseHome,   // offenseHome false: road game, the defense's crowd
  phase,                     // "huddle" (call coming in) | "line" | "live" | "dead"
  redZone, lateClose,        // extra juice
  noise,                     // the difficulty's crowdNoise knob, 0..1
});
audio.react(kind);  // td, bigPlay, firstDown, complete, incomplete, sack, int,
                    // fumble, penaltyOffense, penaltyDefense; picks cheer or
                    // groan by who is home, swells the bed, then settles

// Field
audio.sfx(name);    // whistle, whistleShort, snap, throw, catch, hit, sack,
                    // lineClash, bounce, teamClap, tick
```

While the coach is talking, the crowd is ducked and muffled (it's outside the
helmet). Road third and fourth downs bring the DE-FENSE chant during the call
phase and a roar at the line; the home offense gets a quiet building at the
line.

## Audition

Serve the repo root (`python3 -m http.server 8000`) and open
`/scripts/qb-audio/demo.html`: one road third down, from the radio call to
the whistle.

## Regenerating

```sh
# once: Python venv with kokoro, soundfile, scipy; ffmpeg; espeak-ng
python3 -m venv ~/qbtts/venv
~/qbtts/venv/bin/pip install --extra-index-url https://download.pytorch.org/whl/cpu torch "kokoro>=0.9.4" soundfile numpy scipy
sudo apt-get install -y espeak-ng ffmpeg

python3 scripts/qb-audio/fetch_sources.py ~/qbtts/src
node scripts/qb-audio/phrases.mjs > ~/qbtts/phrases.json   # fails if any call word lacks a clip
~/qbtts/venv/bin/python scripts/qb-audio/tts.py ~/qbtts      # about 3 min on 8 CPUs; reruns render only new lines
~/qbtts/venv/bin/python scripts/qb-audio/build.py ~/qbtts    # writes qb/audio/*.mp3 and manifest.json
```

### Grok voices (optional, billed)

`scripts/qb-audio/grok_tts.py` renders the same clips with the Grok
text-to-speech API (stock voices: coach `atlas`, QB `helix`; alternates in the
script). Coach words are read as comma-separated lists and cut by the API's
character timestamps. QB lines are wrapped in `<loud>`, `<emphasis>`,
`<higher-pitch>` and `<build-intensity>`, with an `[inhale]` lead-in. Without
`--live` it only prints the requests, characters and cost. A full render is
about 12,000 characters (about $0.18 at $15 per 1M).

```sh
python3 scripts/qb-audio/grok_tts.py ~/qbtts                        # dry run
XAI_API_KEY=... python3 scripts/qb-audio/grok_tts.py ~/qbtts --live --audition   # candidate voices
XAI_API_KEY=... python3 scripts/qb-audio/grok_tts.py ~/qbtts --live
python3 scripts/qb-audio/build.py ~/qbtts --voices raw-grok
```

Update SOURCES.md if the shipped voices change.

New play-call terms go in the vocabulary lists in `phrases.mjs`; new example
calls go in `scripts/qb-audio/playbooks.mjs`, which the test checks.
