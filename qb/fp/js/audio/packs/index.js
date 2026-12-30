// Sets of recordings that take the place of, or add to, the clips in
// qb/fp/audio/bank.json. Each pack is built by scripts/qb-audio/fp/pack.py
// into qb/fp/audio/<name>/ and described in ./<name>.js:
//
//   name      the pack, and its sprite's name in its bank.json
//   kind      "field" (decoded whole, with the field sounds), "stadium"
//             (decoded by the clip, with the crowd) or "ui" (decoded whole;
//             clips "ui.<cue>.1" stand in for the drawn interface cues)
//   index     () => the literal address of ../../../audio/<name>/bank.json
//             relative to the pack file, or null while the pack is empty
//   sprite    () => the same for ../../../audio/<name>/<name>.mp3
//   lazy      overrides whether clips are decoded one at a time
//   resident  (clip) => whether a lazy clip stays decoded
//   sounds    changes to SOUNDS in ../field.js, by group; a group the old
//             bank lacks needs `or`, the group to play without the pack
//   choose    (name, cue, { s, game }) => another group to play for a sound
//             of a play, or nothing. `cue` is the director's cue; `s` the play.
//             The log keeps `name` and adds the choice as `as`.
//   levels    dB for an interface cue played from this pack
//   credits   lines for the game's credits, "Subject: who", with addresses written bare
//
// A group in a pack replaces that group's takes in the old bank. If the pack
// fails to load, the old takes stay.
import pads from "./pads.js";
import ball from "./ball.js";
import reactions from "./reactions.js";
import bed from "./bed.js";
import ui from "./interface.js";

export const PACKS = [pads, ball, reactions, bed, ui];
export const filled = (packs = PACKS) => packs.filter((p) => p.index && p.sprite);
export const merged = (key, packs = PACKS) => Object.assign({}, ...packs.map((p) => p[key] || {}));
export const packCredits = (packs = PACKS) => [...new Set(filled(packs).flatMap((p) => p.credits || []))];
