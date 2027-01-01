// The scramble as first person presents it: one press opens a choice, the
// game drops into slow motion while the player picks, and the HUD shows what
// he can do next. What each move does to the play is the engine's scramble
// option; this file only decides when to ask and how fast time runs.

import { freeOn, freeReady } from "../../js/sim/free-scramble.js";

export const SLOW = 0.2; // how fast the game runs while he's choosing
const CHOOSE_FOR = 2.6; // real seconds before the choice closes by itself

export function createPocket() {
  return { mode: "play", scale: 1, left: 0, used: false, slow: false, openedAt: null };
}

// Opens the choice. The first time in a snap it comes with slow motion.
// `at` is the play's time at the press: his decision to leave is timed there
// (decidedAt), not when the slow motion lets him move.
export function openChoice(p, at = null) {
  if (p.mode === "choose") return false;
  p.mode = "choose";
  p.left = CHOOSE_FOR;
  p.slow = !p.used;
  p.used = true;
  p.openedAt = at;
  return true;
}

// Closed again at once with nothing picked, as by a double tap: the slow
// motion is kept for the next opening, once a snap.
const FUMBLE = 0.35; // real seconds
export function backOut(p) {
  if (p.mode === "choose" && p.slow && !p.refunded && CHOOSE_FOR - p.left < FUMBLE) {
    p.used = false;
    p.refunded = true;
  }
  closeChoice(p);
}

export function closeChoice(p) {
  p.mode = "play";
  p.left = 0;
  p.openedAt = null;
}

// When he decided to leave the pocket, for the engine's escape and run
// commands: the press that opened the choice he is making, or undefined for a
// move made straight away (the engine then times it at the move).
export function decidedAt(p) {
  return p.mode === "choose" && p.openedAt !== null ? p.openedAt : undefined;
}

// Each frame: ease the time scale, and close a choice nobody made. Returns
// true when it closed by itself.
export function tickPocket(p, dtReal) {
  const target = p.mode === "choose" && p.slow ? SLOW : 1;
  p.scale += (target - p.scale) * (1 - Math.exp(-dtReal * 16));
  if (Math.abs(p.scale - target) < 0.005) p.scale = target;
  if (p.mode !== "choose") return false;
  p.left -= dtReal;
  if (p.left > 0) return false;
  closeChoice(p);
  return true;
}

// Whose way out of the pocket it was, by snap. An assisted escape or run
// called for before he left makes the exit the assist's, unless he steers
// himself again first.
const exits = new WeakMap();

// An assisted escape or run was taken (`helped`), or he steers himself.
export function noteFeet(s, helped) {
  if (!freeOn(s) || s.scramble) return;
  const e = exits.get(s);
  if (e) e.helped = helped;
  else if (helped) exits.set(s, { helped, own: null });
}

// Whether he left the pocket under his own steering. From there the
// scramble button tucks the ball.
export function ownExit(s) {
  if (!freeOn(s) || !s.free || !s.free.left || !s.scramble) return false;
  const e = exits.get(s);
  if (e && e.own !== null) return e.own;
  const own = !(e && e.helped) && !s.escapeDir && !s.tucked && !s.optionKeep && !(s.scramble.t0 < s.free.since);
  exits.set(s, { helped: false, own });
  return own;
}

// What he can do with his feet right now, for the HUD and the keys. The
// engine has the last word (its commands return false when a move is off).
export function pocketMoves(s) {
  const none = { climb: false, escape: false, run: false, plant: false, slide: false };
  if (!s || s.phase !== "live" || s.ball.state !== "held" || !s.setup.scramble) return none;
  if (s.tackle && s.t >= s.tackle.t0) return none;
  // A runner he has steered can slide behind the line too, once he has crossed it.
  const own = !!s.free && ownExit(s);
  if (s.qbRunner) return { ...none, slide: s.qb.y > s.los || (!!s.steered && s.crossedAt !== undefined) };
  const ready = s.t >= s.drop.setTime * 0.6 && !s.blind && !s.drop.option && !s.drop.run && !(s.drop.rpo && s.t < s.drop.mesh);
  if (!ready) return none;
  if (s.tucked) return none;
  if (own) return { ...none, run: true };
  const out = !!(s.scramble || s.escapeDir);
  const booting = !!(s.drop.boot && !s.scramble && !s.bootPlanted && s.t < s.drop.setTime + 1.8);
  return {
    climb: !out && !booting && s.qb.y <= s.los - 2.5,
    escape: !s.escapeDir && !booting,
    run: true,
    plant: !!(s.escapeDir || booting),
    slide: false,
  };
}

// Whether continuous WASD movement is open on this tick: gated past the early
// dropback and clear of play-action blind frames, called runs, and pre-mesh
// RPO/option handoffs (once kept or past the line, full open-field steering).
export function canManualMove(s) {
  if (!s || s.phase !== "live" || !s.ball || s.ball.state !== "held" || !s.setup || !s.setup.scramble) return false;
  if (s.tackle && s.t >= s.tackle.t0) return false;
  if (s.qbRunner) return true;
  if (freeOn(s)) return freeReady(s);
  if (!s.drop) return true;
  if (s.drop.run) return false;
  if (s.drop.option) return !!s.optionKeep;
  if (s.drop.rpo && !s.qbPulled && s.t < s.drop.mesh) return false;
  return s.t >= (s.drop.setTime || 0) * 0.6 && !s.blind;
}

export const PULL_FROM = 0.25; // seconds after the snap from which steering pulls on an RPO

// Whether steering held now pulls the ball from an RPO's mesh. The engine
// does the pulling; his feet are his after the mesh.
export function canPull(s) {
  if (!freeOn(s) || s.phase !== "live" || !s.ball || s.ball.state !== "held") return false;
  const d = s.drop;
  return !!d && !!d.rpo && !d.run && !s.qbPulled && s.t >= PULL_FROM && s.t < d.mesh;
}

// A WASD key going down. Only a fresh press counts: the repeats of a key held
// from before the snap, or let go of for a pocket move, don't take him back.
export function pressWasd(held, dir, repeat = false) {
  if (!repeat) held[dir] = true;
}

// Normalized 8-way field-relative vector from held WASD keys (+y downfield,
// +x right sideline). Opposite keys cancel cleanly to zero.
export function wasdVector(held) {
  if (!held) return { x: 0, y: 0 };
  const x = (held.right ? 1 : 0) - (held.left ? 1 : 0);
  const y = (held.up ? 1 : 0) - (held.down ? 1 : 0);
  if (!x && !y) return { x: 0, y: 0 };
  const inv = x && y ? Math.SQRT1_2 : 1;
  return { x: x * inv, y: y * inv };
}
