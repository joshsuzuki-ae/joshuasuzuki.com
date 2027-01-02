// A run the player skipped. What was recorded before the skip stays, and
// the stretch nobody saw is played through unseen from the play's
// recorded steps, a little each frame, on a stand-in for the state.
import { framesOf } from "../../layers/takedown/frames.js";

const SLOTS = 7, HZ = 60;
// Ticks filled a frame, seconds the fill may trail what is shown, and
// seconds filled at most.
export const FILL = { ticks: 3, ahead: 0.6, most: 10 };

// The recorded steps of finished play `s`, or null.
export function stepsOf(s, tape) {
  const rec = tape && tape.recording;
  const fr = (rec && rec.state && rec.state.offense === s.offense && rec.frames) || framesOf(s);
  if (!fr || !fr.length || !s.offense || !s.defense || !fr[0] || fr[0].length !== (s.offense.length + s.defense.length) * SLOTS + 5) return null;
  return fr;
}

// Whether the skipped stretch of `s` can be filled in: runs whose
// fall is drawn from `s.tackle` outside this recording and whose
// blocks are all in their records.
export const fillable = (s, fr) => !!fr && !!s.run && !s.throwInfo && s.physics === 2 && !!s.runFit && Array.isArray(s.blocks) && Number.isFinite(s.yacStart) && !!s.byId && !!s.qb && !!s.tackle;

// A stand-in for `s` that can be put at any recorded moment.
export function createFill(s, fr, from) {
  const real = [...s.offense, ...s.defense], byId = {};
  const men = real.map((p) => {
    const q = Object.create(p);
    q.x = p.x; q.y = p.y; q.vx = p.vx; q.vy = p.vy; q.facing = p.facing; q.down = p.down;
    // The rush's marks belong to the end of the play.
    if (p.rush) q.rush = { ...p.rush, phase: "free" };
    if (p.block) q.block = { ...p.block, engaged: false };
    if (p.screenBlock) q.screenBlock = { ...p.screenBlock, engaged: null };
    return (byId[p.id] = q);
  });
  const st = Object.create(s);
  st.offense = men.slice(0, s.offense.length); st.defense = men.slice(s.offense.length);
  st.byId = byId; st.qb = byId[s.qb.id] || s.qb;
  st.ball = { ...(s.ball || {}) }; st.result = null; st.phase = "yac"; st.t = from;
  const stop = s.tackle && Number.isFinite(s.tackle.t0) ? Math.min(s.t, s.tackle.t0) : s.t;
  let end = Math.min(Math.floor(stop * HZ) - 1, Math.round((from + FILL.most) * HZ));
  let i = Math.ceil(from * HZ - 1e-3);
  const o = men.length * SLOTS;
  return {
    state: st,
    stand: (id) => byId[id],
    stop() { end = i; },
    get done() { return i >= end || i >= fr.length; },
    // Puts the stand-in at the next tick and returns its time.
    next() {
      i++;
      const f = fr[Math.min(fr.length - 1, Math.max(0, i - 1))];
      for (let k = 0; k < men.length; k++) {
        const q = men[k], j = k * SLOTS;
        q.x = f[j]; q.y = f[j + 1]; q.facing = f[j + 2]; q.vx = f[j + 3]; q.vy = f[j + 4]; q.down = f[j + 5];
      }
      st.ball.x = f[o]; st.ball.y = f[o + 1]; st.ball.z = f[o + 2];
      st.t = i / HZ;
      return st.t;
    },
  };
}
