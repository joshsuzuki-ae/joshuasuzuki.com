# QB1 audio

Pre-rendered voices, crowd and effects for QB1, played by
`qb/js/audio/engine.js`. Sources and licenses: [SOURCES.md](./SOURCES.md).

About 1.4 MB in four MP3 sprites (mono; Chrome, Safari and iOS all decode
MP3). `load()` resolves once the four are decoded and then fetches, in the
background, the QB's huddle relay in `relay.mp3` (about 0.9 MB) and the
voices' hotter intensity tiers in `coach-hot.mp3` and `qb-hot.mp3` (about
1 MB); until the hot ones arrive, every line plays its normal take. Nothing loads until `load()`: the compatibility wrapper in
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
const audio = createAudio();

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

// QB in the huddle: he relays the coach's call in his own voice (Sirius),
// close and dry with the crowd still around him, before breakHuddle().
// Same `call` as playCall, same vocabulary.
audio.relayDuration(call);     // seconds, synchronous; equals playRelay's duration
                               // (before the manifest loads: an estimate)
const r = audio.playRelay(call);
r.duration; r.missing;         // as playCall; r.played is false until relay.mp3 decodes
await r.ended;                 // "done" | "cut" | "stopped" | "skipped"
r.cut(); audio.cutRelay();     // break the huddle early: he stops mid-word
audio.relaying;                // true while he's talking
audio.qb.relayCall(tokens, { count, down, togo });  // the hook sound-wiring.js registers:
                               // relayTokens' call words only (count and "Ready, break!"
                               // stay qb.breakHuddle's), no down and distance;
                               // -> { duration, stop } (duration 0 if nothing plays)

// QB at the line. Each returns the clip's length in seconds (0 if not loaded).
audio.qb.mike(54);           // "Fifty-four's the Mike! Fifty-four!"
audio.qb.slide(-1);          // "Lion! Lion!" (1: "Ram! Ram!")
// He never names the coming play at the line: a kill is the kill word, an
// audible or a dummy call is a code (dummies are the playbook's spare codes).
audio.qb.killWord("Can");   // "Can, can!": the playbook's kill word (qb/js/sim/audible-codes.js)
audio.qb.code("Denver");     // "Denver! Denver!": an audible in the playbook's code; 0 if not recorded
audio.qb.maxProtect(true);   // "Max! Max! Everybody stay in!" / false: "Base! Base!"
audio.qb.hardCount(text?);   // "Blue eighty! Blue eighty! HUT!" ...
audio.qb.hut();              // a short "Hut!", so it lands with the snap
audio.qb.leadIn();           // "Green nineteen" / "Blue eighty", said at the line beforehand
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

// Lifecycle and mix
audio.setPaused(true);  // holds voices and audio timers until setPaused(false)
audio.setFocus(1);      // 0..1: at 1 the crowd dips 6 dB behind a 1.2 kHz low-pass
// A call asked for while its clips download waits up to 2.5 s for them;
// its duration is then a Promise of the wait plus the call.
// wireSound(events, audio, { catchOnYac, getState, getMood }) returns
// { situationCue(kind) }: "whistle", "spike", "kneel", "punt", "kickGood",
// "patGood", "kickMissed", "recovered", "won", "lost".
```

Voices come in intensity tiers, picked from the situation for each call and
line: 0 normal (first and second down), 1 hot (third and fourth down, red
zone, goal to go, two-minute, hurry-up, late and close) and 2 max (hard counts,
and any snap with the play clock at 3 or less). `setSituation` takes
`redZone`, `twoMinute`, `hurryUp`, `lastSecond` and `playClock` for this;
`playCall(call, { tier })` overrides it, and `audio.tier` reads it. A tier with
no take of a clip falls back to the next lower one (the coach has no tier 2).

While the coach is talking, the crowd is ducked and muffled (it's outside the
helmet). Road third and fourth downs bring the DE-FENSE chant during the call
phase and a roar at the line; the home offense gets a quiet building at the
line.

## First Person

`qb/fp/js/audio/` wraps this engine for First Person through the optional
`host` argument of `createGameAudio`. QB1 passes none and is unchanged.

- `index.js` unlocks sound ahead of the press that starts a game, holds the
  first call until it can be heard (`call-gate.js`; more than a second late,
  the call is joined where its captions are), retries failed downloads and
  picks the mix for each state of the game.
- `mixer.js` is the mixing desk: volumes, scenes (pause, slow motion, replay),
  one compressor and a soft ceiling.
- `ui.js` is the small surface for menus: `fpAudio.cue(name)`,
  `getVolume`/`setVolume`, `createControls()`. Without an import, use
  `window.fpAudio`, a `fp-audio-cue` CustomEvent, or `data-audio-cue` on a control.
- `synth.js` draws the interface and transition sounds; `menu-cues.js` picks
  one for controls that name none.
- `voice-cache.js` keeps the voice sprites compressed and decodes clips as
  they are needed, holding about a minute of them. `ahead.js` lists what a
  down is likely to need. A browser whose decoder can't cut MP3s this way
  decodes the sprites whole. `scripts/qb-audio/fp/slices.mjs` compares every
  clip decoded alone with the whole sprite.
- First Person has its own recorded field, crowd and weather in
  `qb/fp/audio/` (sources in `CREDITS.md` there, built by
  `scripts/qb-audio/fp/bank/`). `bank.js` loads the two sprites after the
  first call's clips and decodes crowd reactions as needed. `director.js`
  reads each play off the simulation and keeps its cues for the replay,
  `field.js` and `space.js` place them around the listener, `crowd.js` runs
  the beds and reactions and `ambience.js` the weather. `stage.js` joins them
  to the game. `wireSound`'s `ownsPlay` option hands it the play; until a
  sprite is in, or if one fails, the shared sounds stand in.
- Packs (`qb/fp/js/audio/packs/`) replace or add groups of those sounds.
  Each is built by `scripts/qb-audio/fp/packs/<name>/build.py` with
  `scripts/qb-audio/fp/pack.py` into `qb/fp/audio/<name>/`. A CC BY
  recording in a pack is credited in the game.

`?audiolog` prints each cue to the console; `window.fpAudio.log` keeps the
latest. `PUPPETEER=<path to puppeteer-core> node scripts/qb-audio/fp/bench.mjs`
renders scenarios offline and measures them (`--shared` for the bare engine).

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

### Grok voices (billed)

The coach ships with the Grok text-to-speech API's stock voice Atlas and the
QB with Sirius, every tier (`tts.py` and Kokoro are the free fallback).
`scripts/qb-audio/grok_tts.py` renders the clips, in a delivery tuned
against how the real thing sounds (written references and speech research,
no game audio): a coordinator gets a call out in 3-5 s, rhythmic and
inflected, over a digital radio; the QB rattles it off in the huddle; at the
line he talks over the crowd, louder and higher, and shouts on hot downs.
Words are read in batches of 24 with a `[pause]` between them (at speed a
bare comma runs on, "Deuce, Stack", and leaves nothing to cut in) and cut in
the middle of the silent gap nearest each pause in the API's character
timestamps; the timestamps alone are too rough to cut by. Every read is kept
in `<work>/<out>/_reads/`, so recutting costs nothing, and a rerun skips
clips already on disk.

| Voice | Tier 0 | Tier 1 | Tier 2 | Processing (`build.py`) |
|---|---|---|---|---|
| Coach (Atlas) | `<emphasis>`, 1.5x | exclaimed, `<loud>`, 1.5x | none | `coach_radio`: 10% faster with the pitch kept, digital radio |
| QB at the line (Sirius) | periods, `<loud>`, 1.15x | exclaimed, `<loud>`, 1.15x | snap lines, `<loud><emphasis>`, 1.2x | `qb_field`: close dry body mic, inner pauses 150 ms |
| QB relay in the huddle (Sirius) | no tags, 1.5x | | | `qb_huddle`: close and dry, a little quieter |

Without `--live` it only prints the requests, characters and cost: all of it,
every tier, is about 37,600 characters (about $0.56 at $15 per 1M).
`build.py` packs the tier takes into `coach-hot.mp3` and `qb-hot.mp3`; the
test caps the first load at 1.7 MB and the hot sprites separately.

```sh
python3 scripts/qb-audio/grok_tts.py ~/qbtts                        # dry run
XAI_API_KEY=... python3 scripts/qb-audio/grok_tts.py ~/qbtts --live --audition   # candidate voices, every tier
XAI_API_KEY=... python3 scripts/qb-audio/grok_tts.py ~/qbtts --live --cadence castor,rex   # QB cadence calls, raw and field-mic
XAI_API_KEY=... python3 scripts/qb-audio/grok_tts.py ~/qbtts --live --tiers 0,1,2
XAI_API_KEY=... python3 scripts/qb-audio/grok_tts.py ~/qbtts --live --redo c.togo.8,q.hut@2   # re-read clips one by one
python3 scripts/qb-audio/build.py ~/qbtts --voices raw-grok
```

`--sprites` rebuilds only the named sprites and keeps the rest of the
manifest, so one voice can change without the other's sources.

`scripts/qb-audio/check_takes.py WORK --only REGEX` transcribes the takes
with Whisper (faster-whisper, build time only) and writes
`WORK/check-raw-grok.json`: per take what was heard, and per line whether
every tier came out clean. Use it to pick which audible code candidates stay
in `audible-codes.js`.

Some voices read a tag aloud when three are nested with `<build-intensity>`
("Build in six"); transcribe an audition before trusting new markup.

Update SOURCES.md if the shipped voices change.

New play-call terms go in the vocabulary lists in `phrases.mjs`; new example
calls go in `scripts/qb-audio/playbooks.mjs`, which the test checks.
