// Scripted stand-ins for the simulation, shaped like what it produces.
// A scenario gives, at 60 Hz, each man's {x, y, vx, vy, yaw}, the time
// contact starts and, for blocks, how and when it ends.
import { dir, smooth, lerp, rng, hash } from "./math.js";

export const HZ = 60, STEP = 1 / HZ;
const man = (x, y, vx, vy, yaw = Math.atan2(vy, vx)) => ({ x, y, vx, vy, yaw });

// Two linemen meet 0.95 yd apart. `push` is how fast the pair travels
// toward the blocker (positive) or toward the defender (negative).
function block(name, { push = 1, sway = 0.3, dur = 3.2, end = "release", builds = ["lineman", "lineman"], at = [0, 0], heading = Math.PI / 2, seed = 1 } = {}) {
  const lead = 0.7, tail = 1.0, n = Math.round((lead + dur + tail) * HZ);
  const f = dir(heading), l = dir(heading + Math.PI / 2), R = rng(seed), ph = R() * 6;
  const a = [], b = [];
  let u = 0, v = 0;
  for (let i = 0; i < n; i++) {
    const t = i * STEP - lead;
    let vu = 0, vv = 0, gap = 0.95;
    if (t < 0) {
      gap = 0.95 - 2.2 * t;
      vu = -0.3;
    } else {
      const on = smooth(t / 0.25);
      vu = lerp(-0.3, -push * (0.75 + 0.45 * Math.sin(t * 2.1 + ph)), on) * (t > dur ? 1 - smooth((t - dur) / 0.4) : 1);
      vv = sway * Math.sin(t * 1.3 + ph * 2) * on;
    }
    const P = (s, c) => [at[0] + f[0] * s + l[0] * c, at[1] + f[1] * s + l[1] * c];
    const V = (s, c) => [f[0] * s + l[0] * c, f[1] * s + l[1] * c];
    let pa, pb, va, vb, ya = heading, yb = heading + Math.PI;
    if (t < 0) {
      pa = P(u - gap / 2,v); pb = P(u + gap / 2, v);
      va = V(vu + 1.1, 0); vb = V(vu - 1.1, 0);
    } else {
      const s = t - dur;
      let ea = 0, eb = 0, sa = 0, sb = 0, eva = 0, evb = 0;
      if (s > 0) {
        if (end === "shed") {
          const acc = 6, vel = Math.min(5, acc * s), d = s < 5 / acc ? 0.5 * acc * s * s : 0.5 * 25 / acc + 5 * (s - 5 / acc);
          eb = -d; evb = -vel; sb = 0.75 * smooth(s / 0.5); sa = -0.35 * smooth(s / 0.6); ya = heading + 0.9 * smooth(s / 0.7);
        } else { const k = smooth(s / 0.8); ea = -0.5 * k; eb = 0.5 * k; eva = -0.5 * 6 * (s / 0.8) * (1 - s / 0.8) / 0.8 * (s < 0.8); evb = -eva; }
      }
      pa = P(u - 0.475 + ea, v + sa); pb = P(u + 0.475 + eb, v + sb); va = V(vu + eva, vv); vb = V(vu + evb, vv);
    }
    a.push(man(pa[0], pa[1], va[0], va[1], ya));
    b.push(man(pb[0], pb[1], vb[0], vb[1], yb));
    u += vu * STEP; v += vv * STEP;
  }
  return { name, kind: "block", builds, a, b, start: Math.round(lead * HZ), end: Math.round((lead + dur) * HZ), outcome: end, seed };
}

// A carrier running at `speed` along `heading` is hit by a tackler coming
// from `from` radians off the carrier's heading (0 head-on, PI from behind).
function tackle(name, { kind = "tackle", from = 0.6, speed = 6.5, hit = 7.5, gap = 0.8, builds = kind === "sack" ? ["quarterback", "lineman"] : ["receiver", "receiver"], at = [0, 0], heading = Math.PI / 2, seed = 1 } = {}) {
  const lead = Math.round(0.8 * HZ), n = lead + Math.round(2.2 * HZ);
  const f = dir(heading), cv = [f[0] * speed, f[1] * speed];
  const g = dir(heading + from), bx = at[0] + g[0] * gap, by = at[1] + g[1] * gap;
  // The tackler runs at the point of contact, closing faster than the carrier runs.
  let dvx = cv[0] * 0.6 - g[0] * hit * 0.75, dvy = cv[1] * 0.6 - g[1] * hit * 0.75;
  if (speed === 0) { dvx = -g[0] * hit; dvy = -g[1] * hit; }
  const dl = Math.hypot(dvx, dvy); if (dl > 9.5) { dvx *= 9.5 / dl; dvy *= 9.5 / dl; }
  const a = [], b = [];
  for (let i = 0; i < n; i++) {
    const t = Math.min(0, i - lead) * STEP;
    a.push(man(at[0] + cv[0] * t, at[1] + cv[1] * t, cv[0], cv[1], heading));
    b.push(man(bx + dvx * t, by + dvy * t, dvx, dvy));
  }
  return { name, kind, builds, a, b, start: lead, end: Infinity, outcome: "down", seed };
}

export const SCENARIOS = {
  block: (o) => block("block", { push: 1.0, ...o }),
  drive: (o) => block("drive", { push: -1.1, sway: 0.15, seed: 4, ...o }),
  shed: (o) => block("shed", { push: 1.2, dur: 2.2, end: "shed", seed: 7, ...o }),
  tackle: (o) => tackle("tackle", { from: 0.5, speed: 6, hit: 7, ...o }),
  "tackle-side": (o) => tackle("tackle-side", { from: -1.6, speed: 7, hit: 8, seed: 2, ...o }),
  "tackle-chase": (o) => tackle("tackle-chase", { from: 2.7, speed: 7.5, hit: 6, seed: 3, ...o }),
  sack: (o) => tackle("sack", { kind: "sack", from: 0.35, speed: 0, hit: 6.5, gap: 0.7, seed: 5, ...o }),
  "sack-blind": (o) => tackle("sack-blind", { kind: "sack", from: 2.2, speed: 0, hit: 7, gap: 0.7, seed: 6, ...o }),
};

// From tools/record.mjs output.
const M = (r) => man(r[0], r[1], r[2], r[3], r[4]);
export function fromRecording(rec) {
  const out = [];
  for (const r of rec.blocks) {
    const la = r.lead.a.slice(-30), lb = r.lead.b.slice(-30), ta = r.tail.a.slice(0, 45), tb = r.tail.b.slice(0, 45);
    out.push({ name: r.key, kind: "block", builds: r.builds, a: [...la, ...r.a, ...ta].map(M), b: [...lb, ...r.b, ...tb].map(M), start: la.length, end: la.length + r.a.length, outcome: r.end, seed: hash(r.key) });
  }
  for (const r of rec.tackles) {
    const a = r.a.slice(-36).map(M), b = r.b.slice(-36).map(M), start = a.length - 1;
    for (let i = 0; i < 2.2 * HZ; i++) { a.push(a[start]); b.push(b[start]); }
    out.push({ name: r.key, kind: r.kind, builds: r.builds, a, b, start, end: Infinity, outcome: "down", seed: hash(r.key) });
  }
  return out;
}
