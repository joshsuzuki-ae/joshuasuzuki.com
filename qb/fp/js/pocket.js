// The scramble as first person presents it: one press opens a choice, the
// game drops into slow motion while the player picks, and the HUD shows what
// he can do next. What each move does to the play is the engine's scramble
// option; this file only decides when to ask and how fast time runs.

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

// What he can do with his feet right now, for the HUD and the keys. The
// engine has the last word (its commands return false when a move is off).
export function pocketMoves(s) {
  const none = { climb: false, escape: false, run: false, plant: false, slide: false };
  if (!s || s.phase !== "live" || s.ball.state !== "held" || !s.setup.scramble) return none;
  if (s.qbRunner) return { ...none, slide: s.qb.y > s.los };
  const ready = s.t >= s.drop.setTime * 0.6 && !s.blind && !s.drop.option && !s.drop.run && !(s.drop.rpo && s.t < s.drop.mesh);
  if (!ready) return none;
  if (s.tucked) return none;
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
