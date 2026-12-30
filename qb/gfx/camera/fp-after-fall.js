// The All-22 replay opens on the fall that ended the play and records it
// a little at a time (anim/aftermath.js). The broadcast edit waits for
// that recording before it is built, and helps it along a few ticks a
// frame, so its last shot can be aimed where the bodies come to rest.
import { castOf, onFrame, shownFall, shownView, SPAN } from "./fp-after-drift.js";

const HURRY = 4; // ms a frame: a build given more than this is waited on
const OWN = 0.25; // seconds of the fall left to the replay's own recording
const CALLS = 90; // frames the build waits at most
const STEPS = 80; // slices of the recording at most, two ticks each

// Returns null when there is nothing to wait for, else `wait(ms)`, asked
// before each slice of the build: true holds the build back this frame.
export function waitForFall(world, s, frames, { calm, clock }) {
  const pl = world && world.parts && world.parts.players, core = pl && pl.core;
  if (calm || !core || !core.aftermath || !core.contact || typeof core.contact.paceFall !== "function") return null;
  const last = frames[frames.length - 1], need = s.t + SPAN;
  let seen = false, over = false, calls = 0, steps = 0, at = null, still = 0;
  const done = () => { over = true; return false; };

  function wait(ms) {
    const slot = core.contact, rec = slot && slot.recording, d = pl.frame, f = shownFall(core, s);
    if (!d || !d.ctx || !d.play || d.play.offense !== s.offense) return done();
    if (!seen) {
      if (!f || !rec || rec.deadAt === null || rec.deadAt === undefined || Math.abs(rec.deadAt - s.t) > 0.1 || rec.end >= need) return done();
      if (!castOf(s, last).fallers.size) return done();
      seen = true;
    }
    // What is left, if anything, is finished when the fall is read.
    if (!rec || rec.end >= need || ++calls > CALLS || steps >= STEPS) return done();
    if (f) {
      still = f.deadFor === at ? still + 1 : 0;
      at = f.deadFor;
    }
    // Chosen early, paused or left: go on at once.
    const prompt = ms > HURRY || !f || still > 1;
    // Carried straight on from live play, the fall is still being made.
    if (f && !f.contactReplay) return prompt ? done() : true;
    if (!f && !d.ctx.replay) return done();
    if (!prompt && rec.end < s.t + OWN) return true;

    const view = f ? shownView(core, d, f) : { state: s, live: s, frame: { pacedFall: true }, dt: 0, scale: rec.scale || 1, cut: true, replay: true, deadFor: 0.02, get: () => null };
    const budget = prompt ? Math.max(ms, 4) : ms, most = prompt ? 16 : 6, from = clock();
    let moved = true;
    onFrame(s, last, () => {
      for (let n = 0; n < most && rec.end < need && steps < STEPS; n++, steps++) {
        const was = rec.end;
        slot.update(view);
        if (!(rec.end > was)) { moved = false; break; }
        if (clock() - from >= budget) break;
      }
    });
    return moved ? true : done();
  }
  return (ms) => {
    if (over) return false;
    try { return wait(ms); } catch (err) {
      console.warn("[gfx] could not wait for the recorded fall:", err);
      return done();
    }
  };
}
