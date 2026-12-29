import { whoFalls, wonBy } from "../../js/gameday/motion.js";
import { replayJob } from "../camera/replay.js";
import { crowdCheer, RESTING_CHEER } from "../render/follow.js";

// The directed instant replay QB1 offers after a big play on the new
// renderer. It is apart from the teach tape: the players stand on the
// tape's frames only while a replay frame is drawn, and the game's state
// is put back exactly as it was after each one.

// Fewer recorded steps than this make no replay.
export const SHORTEST = 30;
// Seconds of live picture past the whistle before a replay cuts in.
// Entering one ends the recording of contact, and blocks still letting go
// would end abruptly in it.
export const AFTER = 1;
const AHEAD = 0.6; // seconds past the whistle before building ahead of time
const TAIL = 0.35; // seconds the last frame stays up
const SLOTS = 7;
const KEYS = ["x", "y", "facing", "vx", "vy", "down"];
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// The same rule as createReplay().notable, known at the whistle.
export function notable(s) {
  const r = s && s.result;
  if (!r || s.phase !== "dead" || r.kind === "delay" || s.runAwaitingFilm) return false;
  return !!r.td || r.kind === "int" || r.kind === "sack" || (r.yards || 0) >= 15;
}

// How loud the crowd was at this play's whistle: the game's cheer
// (js/app/snap-flow.js) and the home crowd's own, as live play shows them.
export function cheerFor(s, theme) {
  const r = s.result;
  const cheer = crowdCheer({ cheer: r.td ? 1 : r.kind === "complete" && r.yards > 15 ? 0.6 : 0, won: wonBy(s), road: !!(theme && theme.road) });
  return cheer > RESTING_CHEER ? cheer : 0;
}

export const fits = (s, frames) => notable(s) && !!frames && frames.length >= SHORTEST && frames[0].length === (s.offense.length + s.defense.length) * SLOTS + 5;

// Runs draw() with frame f on the players.
export function onFrame(s, f, draw) {
  const all = [...s.offense, ...s.defense], b = s.ball;
  const kept = all.map((p) => [KEYS.map((k) => p[k]), has(p, "down"), p.screenBlock ? p.screenBlock.engaged : undefined]);
  const ball = [b.x, b.y, b.z], had = has(s, "_replayBallAir"), air = s._replayBallAir;
  const o = all.length * SLOTS;
  try {
    for (let i = 0; i < all.length; i++) {
      const p = all[i], k = i * SLOTS;
      for (let j = 0; j < 6; j++) p[KEYS[j]] = f[k + j];
      if (p.screenBlock) p.screenBlock.engaged = f[k + 6] >= 0 && all[f[k + 6]] ? all[f[k + 6]].id : null;
    }
    b.x = f[o]; b.y = f[o + 1]; b.z = f[o + 2];
    s._replayBallAir = f[o + 3] === 1;
    return draw();
  } finally {
    all.forEach((p, i) => {
      const [was, down, engaged] = kept[i];
      for (let j = 0; j < 6; j++) p[KEYS[j]] = was[j];
      if (!down) delete p.down;
      if (p.screenBlock) p.screenBlock.engaged = engaged;
    });
    [b.x, b.y, b.z] = ball;
    if (had) s._replayBallAir = air; else delete s._replayBallAir;
  }
}

// world: { staging(), fall(state, scale) }. clock: milliseconds.
// budget: milliseconds a frame spent building ahead of time.
export function createReplays(world, { steady = false, budget = 3, clock = () => performance.now(), job = replayJob } = {}) {
  let R = null;      // this play's replay, being built or built
  let on = null;     // while one is asked for or showing
  let recent = [];

  const drop = () => { R = null; on = null; };
  const stale = (aspect) => !R.none && (!R.shaped || Math.abs(R.aspect - aspect) > 0.02);
  const give = (err) => {
    console.warn("[gfx] the replay could not be made.", err);
    R.job = null; R.replay = null; R.none = true;
  };

  function begin(aspect, read) {
    R.aspect = aspect;
    R.shaped = true;
    R.replay = null;
    try {
      if (read && R.fall === undefined) R.fall = world.fall(R.s, R.scale) || null;
      R.job = job(R.s, R.frames, { ...world.staging(), aspect, scale: R.scale, fall: R.fall || null, recent, steady });
    } catch (err) { give(err); }
  }
  function work(ms) {
    if (!R || !R.job) return;
    const end = clock() + ms;
    try {
      for (;;) {
        const r = R.job.next();
        if (r.done) { R.replay = r.value || null; R.job = null; R.none = !r.value; return; }
        if (clock() >= end) return;
      }
    } catch (err) { give(err); }
  }
  function roll(now, theme) {
    Object.assign(on, { rolling: true, now, fallers: whoFalls(R.s), theme, cheer: cheerFor(R.s, theme) });
    recent = [...R.replay.shots.map((x) => x.kind), ...recent].slice(0, 4);
  }

  return {
    // Every live frame past the whistle. `whole` says the play was animated here from its snap on.
    watch(s, frames, { now, aspect, scale, whole, busy }) {
      if (R && (R.s !== s || R.frames !== frames)) drop();
      if (!fits(s, frames)) return;
      if (!R) {
        // Reading where the fallen lie ends the recording, so that waits
        // until a replay is asked for.
        const lies = whole && whoFalls(s).size > 0;
        R = { s, frames, at: now, scale, aspect, shaped: false, fall: lies ? undefined : null, job: null, replay: null, none: false };
      }
      if (on || busy || R.fall === undefined || now - R.at < AHEAD) return;
      if (stale(aspect)) return begin(aspect, false);
      work(budget);
    },
    offered: (s, frames) => fits(s, frames) && !(R && R.s === s && R.none),
    get playing() { return !!on; },
    get rolling() { return !!(on && on.rolling); },
    get state() { return R && R.s; },
    get built() { return R && R.replay; },
    start(s) {
      if (!R || R.s !== s || on || R.none) return false;
      on = { t: 0, now: 0, cut: true, tail: 0, rolling: false, theme: null };
      return true;
    },
    // Whether a replay had been on screen.
    stop() {
      const was = !!(on && on.rolling);
      on = null;
      return was;
    },
    drop,
    // One frame on. Returns what to draw, or null while it waits or once
    // it has ended.
    next(dt, now, { theme, aspect }) {
      if (!on) return null;
      if (!on.rolling) {
        if (now - R.at < AFTER && now >= R.at) return null;
        if (stale(aspect)) begin(aspect, true);
        work(budget * 6);
        if (R.none) { on = null; return null; }
        if (!R.replay) return null;
        roll(now, theme);
      }
      const step = on.cut ? 0 : dt;
      on.t += step;
      const at = R.replay.sample(on.t);
      if (at.done && (on.tail += step) > TAIL) { on = null; return null; }
      on.now += step * at.speed;
      const frame = {
        state: at.view.state, replay: at.view.replay, tape: at.view.tape && { ...at.view.tape },
        now: on.now, lead: 0, cut: on.cut || at.pose.cut, scale: R.scale, ballScale: 1.1 * R.scale,
        focus: at.pose.focus, lines: false, cheer: at.after > 0 ? on.cheer : 0, coach: true, art: null, vision: null, huddle: false,
        theme: on.theme,
        ...(at.after > 0 ? { contactReplay: true, fallers: on.fallers, deadFor: at.after } : null),
      };
      on.cut = false;
      const { s, frames } = R, shown = frames[at.tape.step];
      return { frame, pose: { ...at.pose }, label: at.label, share: Math.min(1, on.t / (R.replay.duration || 1)), place: (draw) => onFrame(s, shown, draw) };
    },
  };
}
