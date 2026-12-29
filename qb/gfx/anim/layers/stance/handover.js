// Meets locomotion on the way out of the get-off. While the get-off still
// hides it, locomotion is set in step with the feet that are drawn; then
// each foot is carried over as an offset on locomotion's own stride, so
// the stride underneath is whole from the first moment.
import { clamp } from "../../locomotion/math.js";
import { sample, STRIDE } from "../../locomotion/library.js";
import { makePose, makeFK, forwardLegs } from "../../locomotion/rig.js";

const probe = { pose: makePose(), fk: makeFK() };
const known = new WeakMap();

function usable(m) {
  const a = m.anim, st = a && a.sel && a.sel.st;
  return st && a.lib && a.lib.X && a.body && a.body.feet && a.inertia ? st : null;
}
const touch = (lib, c, t, i) => lib.X[(c.at + clamp(Math.round(t / c.dt), 0, c.n - 1)) * STRIDE + 3 + i];

// Which foot a start lifts first and how its feet stand as it begins.
function startOf(lib, c) {
  let k = known.get(c);
  if (k) return k;
  const g = forwardLegs(lib.rig, sample(lib, c, 0, probe.pose), probe.fk).gp;
  k = { lead: g[44] - g[74], first: -1, at: 0.1 };
  for (let t = 0; t < Math.min(c.dur, 0.8); t += 0.02) {
    const l = touch(lib, c, t, 0), r = touch(lib, c, t, 1);
    if ((l < 0.5) !== (r < 0.5)) { k.first = l < 0.5 ? 0 : 1; k.at = t; break; }
  }
  known.set(c, k);
  return k;
}
const mirrorOf = (lib, c) => {
  const o = lib.byName[c.name.endsWith("~") ? c.name.slice(0, -1) : c.name + "~"];
  return o && o.type === "start" ? o : null;
};

// Locomotion is hidden: drop whatever it was easing out of.
function settleUnder(a) {
  a.inertia.fresh = true; a.inertia.live = 0;
  for (const F of a.body.feet) { F.seen = false; F.on = false; F.grip = false; F.step = -1; F.lift = 0; F.o.fill(0); F.ov.fill(0); F.vx = F.vz = 0; }
}

// Called in the `run` hook while the get-off hides locomotion. Picks the
// side of a start that fits `lead` (left foot ahead of the right, rig
// units) and `first` (the foot to lift first, or -1). Returns the start's
// description once locomotion has set off, true for a cycle, or null.
export function matchStart(m, lead, first, ride = false) {
  const st = usable(m), a = m.anim;
  if (!st || !st.mode || st.mode === "idle") return null;
  if (st.mode === "start" && st.c) {
    const lib = a.lib, c = st.c, o = mirrorOf(lib, c);
    let pick = c;
    if (o && st.age < 0.1) {
      const cost = (k) => Math.abs(k.lead - lead) + (first >= 0 && k.first >= 0 && k.first !== first ? 0.3 : 0);
      if (cost(startOf(lib, o)) < cost(startOf(lib, c)) - 0.02) pick = o;
    }
    if (pick !== c) { st.c = pick; st.end = Math.min(st.end, pick.dur - 0.02); st.t = Math.min(st.t, st.end); }
    // Riding it at once, skip what is left of its wind-up.
    if (ride && st.age < 0.1) st.t = Math.max(st.t, Math.min(startOf(lib, pick).at - 0.03, 0.3));
    if (st.age < 0.1) settleUnder(a);
    return startOf(lib, pick);
  }
  if (st.mode === "loco" && first >= 0 && st.age < 0.1) {
    // The foot that lifts first is about to leave the turf.
    st.phase = (first * 0.5 + 0.55) % 1;
    settleUnder(a);
  }
  return true;
}

// Gait phase (0 left touchdown, 0.5 right) of the get-off's feet, or -1.
function phaseOf(G) {
  if (G.last < 0) return -1;
  const i = G.last, f = G.feet[i];
  // A foot in the air lands at i/2; its swing fills the last part before.
  const u = f.on ? 0.55 + 0.45 * f.t : Math.min(0.5, f.rest * 2);
  return (i * 0.5 + u) % 1;
}

// Sets hidden locomotion in step with the get-off's stride. `sep` is how
// far the left foot is ahead of the right.
export function matchStride(m, G, sep) {
  const st = usable(m), a = m.anim, ph = phaseOf(G);
  if (!st || ph < 0) return;
  if (st.mode === "loco") { st.phase = ph; settleUnder(a); return; }
  if (st.mode !== "start" || !st.c) return;
  const lib = a.lib, o = mirrorOf(lib, st.c);
  let best = st.c, bt = st.t, be = 1e9;
  for (let n = 0; n < (o ? 2 : 1); n++) {
    const c = n ? o : st.c;
    for (let d = -0.25; d <= 0.25; d += 0.025) {
      const t = st.t + d;
      if (t < 0.15 || t > st.end - 0.1) continue;
      const g = forwardLegs(lib.rig, sample(lib, c, t, probe.pose), probe.fk).gp;
      let e = Math.abs(g[44] - g[74] - sep) + Math.abs(d) * 0.8;
      for (let i = 0; i < 2; i++) e += Math.abs(probe.pose.c[i] - (G.feet[i].on ? 0 : 1)) * 0.25;
      if (e < be) { be = e; best = c; bt = t; }
    }
  }
  st.c = best; st.t = bt;
  settleUnder(a);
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
      if (!down || left < 0.65 || Math.hypot(ox, oz) > 0.4 * u) { C.held[i] = false; C.span[i] = Math.max(0.05, left); }
    }
    // Worked off mostly in the air, and all of it by the end.
    if (!C.held[i]) C.r[i] = clamp(Math.min(C.r[i] - dt * (down ? 1.5 : 5), left / C.span[i]), 0, 1);
    const r = C.r[i];
    const k = r * r * (3 - 2 * r), far = Math.hypot(C.off[o], C.off[o + 2]);
    C.out[o] = C.off[o] * k; C.out[o + 2] = C.off[o + 2] * k;
    C.out[o + 1] = C.off[o + 1] * k + Math.min(0.08 * u, far * 0.3) * Math.sin(Math.PI * k);
  }
  return C.out;
}
