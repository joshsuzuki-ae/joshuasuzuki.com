// Meets locomotion on the way out of the get-off. While the get-off still
// hides it, locomotion's start is turned to the side the stance leads
// with; then each foot is carried over as an offset on locomotion's own
// stride, so the stride underneath is whole from the first moment.
import { clamp } from "../../locomotion/math.js";
import { sample, channel } from "../../locomotion/library.js";
import { makePose, makeFK, forwardLegs } from "../../locomotion/rig.js";
import { createPost } from "../../locomotion/post.js";
import { hypot2 } from "../../locomotion/hypot.js";

const probe = { pose: makePose(), fk: makeFK() };
const known = new WeakMap();

// Which foot a start lifts first and how its feet stand as it begins.
// `lead`: how far the left foot is ahead of the right.
function startOf(lib, c) {
  let k = known.get(c);
  if (k) return k;
  const g = forwardLegs(lib.rig, sample(lib, c, 0, probe.pose), probe.fk).gp;
  k = { lead: g[44] - g[74], first: -1, at: 0.1 };
  for (let t = 0; t < Math.min(c.dur, 0.8); t += 0.02) {
    const l = channel(lib, c, t, 3), r = channel(lib, c, t, 4);
    if ((l < 0.5) !== (r < 0.5)) { k.first = l < 0.5 ? 0 : 1; k.at = t; break; }
  }
  known.set(c, k);
  return k;
}
const mirrorOf = (lib, c) => {
  const o = lib.byName[c.name.endsWith("~") ? c.name.slice(0, -1) : c.name + "~"];
  return o && o.type === "start" && Math.abs(o.dur - c.dur) < 0.05 ? o : null;
};

// Locomotion takes no say in which foot a start leads with, so the clip
// it has just chosen is swapped for its mirror image here. This is the
// one place that reaches inside it; should its workings change shape,
// the start is left as chosen.
function chosen(a) {
  const st = a.sel && a.sel.st;
  return st && st.mode === "start" && st.c && st.c.name === a.clip && Number.isFinite(st.t) && Number.isFinite(st.end) && Number.isFinite(st.age)
    && a.inertia && a.body && Array.isArray(a.body.feet) && a.body.rig ? st : null;
}

// Locomotion is hidden: drop whatever it was easing out of and let its
// feet plant afresh. How the body leans and sinks carries on.
function settleUnder(a) {
  a.inertia.fresh = true; a.inertia.live = 0;
  a.body.feet = createPost(a.body.rig).feet;
}

// Called in the `run` hook while the get-off hides locomotion. Returns
// null until locomotion sets off, true when it goes straight into a
// cycle, or the description of the start it plays, turned to the side
// that fits `lead` (left foot ahead of the right, rig units) and `first`
// (the foot to lift first, or -1) where that can be done.
export function matchStart(m, lead, first, ride = false) {
  const a = m.anim, lib = m.lib;
  if (!a || !lib || !a.state || a.state === "idle") return null;
  const c = a.state === "start" && lib.byName[a.clip];
  if (!c) return true;
  const st = chosen(a);
  if (!st || st.age >= 0.1) return startOf(lib, c);
  const o = mirrorOf(lib, c);
  let pick = c;
  if (o) {
    const cost = (k) => Math.abs(k.lead - lead) + (first >= 0 && k.first >= 0 && k.first !== first ? 0.3 : 0);
    if (cost(startOf(lib, o)) < cost(startOf(lib, c)) - 0.02) pick = o;
  }
  if (pick !== c) { st.c = pick; st.end = Math.min(st.end, pick.dur - 0.02); st.t = Math.min(st.t, st.end); }
  // Riding it at once, skip what is left of its wind-up.
  if (ride) st.t = Math.max(st.t, Math.min(startOf(lib, pick).at - 0.03, 0.3));
  settleUnder(a);
  return startOf(lib, pick);
}

// ---- Carrying the feet over.
export const createCarry = () => ({ on: false, off: new Float64Array(6), at: new Float64Array(4), held: [false, false], r: new Float64Array(2), span: new Float64Array(2), out: new Float64Array(6), t: 0 });

// Starts carrying: `mine` and `under` are FKs in rig frame f.
export function carryFrom(C, sk, mine, under, f, downL, downR) {
  const c = Math.cos(f.face) * f.k, n = Math.sin(f.face) * f.k;
  for (let i = 0; i < 2; i++) {
    const b = sk.sides[i].foot * 3, x = mine.gp[b], z = mine.gp[b + 2];
    for (let j = 0; j < 3; j++) C.off[i * 3 + j] = mine.gp[b + j] - under.gp[b + j];
    C.at[i * 2] = f.x + z * c - x * n; C.at[i * 2 + 1] = f.y + z * n + x * c;
    C.held[i] = (i ? downR : downL) > 0.5; C.r[i] = 1; C.span[i] = 1;
  }
  C.on = true; C.t = 0;
}

// Advances the carry. `left` is the share of the handover still to go
// (1 to 0). Fills C.out with each foot's offset from the pose underneath.
export function carryOn(C, sk, under, pose, f, left, dt, u) {
  C.t += dt;
  const c = Math.cos(f.face) / f.k, n = Math.sin(f.face) / f.k;
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], b = S.foot * 3, o = i * 3, ux = under.gp[b], uy = under.gp[b + 1], uz = under.gp[b + 2];
    const down = pose.c[i] > 0.5 || uy < S.ankle + 0.04 * u;
    if (C.held[i]) {
      // A planted foot stays where it stood until the stride lifts it.
      const dx = C.at[i * 2] - f.x, dy = C.at[i * 2 + 1] - f.y;
      const ox = -dx * n + dy * c - ux, oz = dx * c + dy * n - uz;
      C.off[o] = ox; C.off[o + 2] = oz;
      if (!down || left < 0.65 || hypot2(ox, oz) > 0.4 * u) { C.held[i] = false; C.span[i] = Math.max(0.05, left); }
    }
    // Worked off mostly in the air, and all of it by the end.
    if (!C.held[i]) C.r[i] = clamp(Math.min(C.r[i] - dt * (down ? 1.5 : 5), left / C.span[i]), 0, 1);
    const r = C.r[i];
    const k = r * r * (3 - 2 * r), far = hypot2(C.off[o], C.off[o + 2]);
    C.out[o] = C.off[o] * k; C.out[o + 2] = C.off[o + 2] * k;
    C.out[o + 1] = C.off[o + 1] * k + Math.min(0.08 * u, far * 0.3) * Math.sin(Math.PI * k);
  }
  return C.out;
}
