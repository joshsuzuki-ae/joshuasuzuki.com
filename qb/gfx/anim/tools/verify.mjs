// Plays recorded snaps through the animation layer and checks the poses:
// live play, the view from the quarterback's eyes, held frames, and replay
// tapes played, held and scrubbed.
//   HARNESS=<dir> node --no-warnings tools/verify.mjs [--n 60] [--from 0] [--to 60] [--scale 1] [--ball 1.5] [--out r.json]
// MODEL=<glb> checks another character; CONTACT=<dir> fills the contact slot
// with the contact exploration's director.
import fs from "node:fs";
import path from "node:path";
import { setup, imp, bytes, here } from "./load.mjs";
import { parseGlb } from "../gltf.js";
import { P, Q, NB, makeFK, fkOf, toWorld } from "../skeleton.js";
import { adoptDirector, localOf, worldOf } from "../contact.js";
import { createSeating } from "../ball.js";
import { releaseLag, isFlip } from "../../../js/gameday/motion.js";
import { dist, qv } from "../vec.js";

const T = await setup();
const CM = 91.44, DT = 1 / 60;
const only = T.flag("--only", "live,eyes,tape,contact");
const scale = +T.flag("--scale", 1);
const snaps = T.snaps.slice(+T.flag("--from", 0), +T.flag("--to", 1e9));

let contact = null;
if (process.env.CONTACT) {
  const at = (f) => imp(path.join(process.env.CONTACT, f));
  const [d, rig, ap, loco] = await Promise.all(["director.js", "rig.js", "approaches/index.js", "loco.js"].map(at));
  if (ap.init) await ap.init();
  const clips = loco.loadClips((await parseGlb(bytes(here("../../render/assets/characters/animations.glb")), false)).clips);
  contact = () => adoptDirector({ ...rig, createDirector: d.createDirector }, ap.APPROACHES[ap.DEFAULT], clips);
}

class Stat {
  v = new Float32Array(1024); n = 0;
  add(x) { if (this.n === this.v.length) { const w = new Float32Array(this.n * 2); w.set(this.v); this.v = w; } this.v[this.n++] = x; }
  out(d = 2) {
    const s = this.v.slice(0, this.n).sort(), q = (p) => (s.length ? +s[Math.min(s.length - 1, (p * s.length) | 0)].toFixed(d) : null);
    return { n: s.length, mean: s.length ? +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(d) : null, p50: q(0.5), p99: q(0.99), min: q(0), max: q(1) };
  }
}
const fails = [], worst = [], loose = new Set();
const fail = (what) => { if (fails.length < 40) fails.push(what); fail.n = (fail.n || 0) + 1; };
const stats = {}, S = (k) => (stats[k] ||= new Stat()), count = {}, C = (k, n = 1) => (count[k] = (count[k] || 0) + n);

const JOINTS = [1, -1, 5, 6, 12, 13, 14, 15, 22, 23, 24, 25, 8, 9, 10, 18, 19, 20];
function joints(m, out, o) {
  const g = m.fk.gp, f = m.frame, c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k;
  const l = qv(Q(m.fk, 1), [1, 0, 0]);
  out[o++] = f.x; out[o++] = f.y; out[o++] = f.face - Math.atan2(l[2], l[0]);
  for (const b of JOINTS) {
    const x = b < 0 ? (g[24] + g[54]) / 2 : g[b * 3], y = b < 0 ? (g[25] + g[55]) / 2 : g[b * 3 + 1], z = b < 0 ? (g[26] + g[56]) / 2 : g[b * 3 + 2];
    out[o++] = f.x + z * c - x * s; out[o++] = f.y + z * s + x * c; out[o++] = y * f.k;
  }
}
const PROBE = [4, 6, 13, 23, 14, 24, 10, 20];
const probes = (m) => PROBE.map((b) => toWorld(m.frame, P(m.fk, b)));
const srcProbes = (J) => [J.chest, J.head, J.legs[0].knee, J.legs[1].knee, J.legs[0].ankle, J.legs[1].ankle, J.arms[0].hand, J.arms[1].hand].map((v) => [v[0], v[1], v[2]]);
const jerk = (h, i) => { const [a, b, c] = h; return Math.hypot(...[0, 1, 2].map((k) => c[i][k] - 2 * b[i][k] + a[i][k])) * CM; };
const chk = makeFK();

function check(d, where, hist, stage) {
  for (const m of d.men) {
    const I = m.intent, tag = `${where} ${m.id} ${I.key}/${I.kind}`;
    let bad = false;
    for (let i = 0; i < 84; i++) if (!Number.isFinite(m.fk.gp[i])) bad = true;
    if (bad) { fail(`non-finite pose ${tag}`); continue; }
    for (let b = 1; b < NB; b++) { const q = m.pose.q, o = b * 4, n = Math.hypot(q[o], q[o + 1], q[o + 2], q[o + 3]); if (!(Math.abs(n - 1) < 5e-3)) { fail(`rotation length ${n} bone ${b} ${tag}`); break; } }
    if ((check.n = (check.n || 0) + 1) % 37 === 0) {
      fkOf(m.sk, m.pose, chk);
      for (let i = 3; i < 81; i++) if (Math.abs(chk.gp[i] - m.fk.gp[i]) > 4e-3) { fail(`stale skeleton bone ${(i / 3) | 0} ${tag}`); break; }
    }
    const now = probes(m), info = d.info.get(m.id);
    const away = Math.hypot(now[0][0] - m.frame.x, now[0][1] - m.frame.y);
    if (away > 6) fail(`body ${away.toFixed(1)} yd from its root ${tag}`);
    if (stage !== "contact" && !I.eyes) {
      const S0 = m.sk.sides[0], low = Math.min(now[4][2], now[5][2]);
      if (low < 0) C("ankleBelowTurf");
      if (I.down && now[1][2] < 0.6 && Math.abs(m.it.J.spine[2]) < 0.4) {
        S("lying.headCm").add(now[1][2] * CM); S("lying.pelvisCm").add(toWorld(m.frame, P(m.fk, 1))[2] * CM);
        S("lying.lowestFootCm").add(low * CM);
        S("lying.sourceLowestFootCm").add(Math.min(m.it.J.legs[0].ankle[2], m.it.J.legs[1].ankle[2]) * CM);
      } else if (!I.down && I.kind !== "dive" && m.wL === 0 && !I.stance && I.speed < 0.3) S("standing.lowerAnkleOverRestCm").add((low - S0.ankle * m.frame.k) * CM);
    }
    // Grip: distance from ball to right palm.
    if (I.ball.held && m.grip.on === 1 && !m.cut) {
      const gap = dist(info.ball, info.hands[1]);
      S(`${stage}.ballToRightPalm/ballLength`).add(gap / info.ballSize);
      if (gap > info.ballSize * 0.6) { C(`${stage}.ballLoose:${I.kind}`); if (loose.size < 12) loose.add(`${tag} ${m.grip.style}`); }
      if (m.grip.tuck > 0.95) S(`${stage}.ballToLeftPalm/ballLength`).add(dist(info.ball, info.hands[0]) / info.ballSize);
      if (I.eyes) S("eyes.ballFromEyeYd").add(dist(info.ball, info.eye));
      C(`grip.${m.grip.style}`);
    } else if (I.ball.on && !I.ball.style) fail(`no grip ${tag}`);
    else if (I.ball.held && !m.cut) {
      C(`${stage}.heldFramesSettling`);
    }
    if (I.eyes) {
      for (let i = 0; i < 2; i++) S("eyes.handFromSourceCm").add(dist(info.hands[i], m.it.J.arms[i].hand) * CM);
      S("eyes.nearestJointToEyeCm").add(Math.min(...now.slice(6).concat([8, 9, 18, 19].map((b) => toWorld(m.frame, P(m.fk, b)))).map((v) => dist(v, info.eye))) * CM);
    }
    C(`${stage}.frames`);
    if (m.owned > 0) C(`${stage}.ownedFrames`);
    if (m.pass && m.pass.on) C(`${stage}.throwClipFrames`);
    if (m.qb && m.qb.on) { C(`${stage}.qb.${m.qb.mode}`); if (I.eyes) fail(`qb motion in first person ${tag}`); }
    if (stage === "live" && d.play.phase !== "presnap" && d.play.phase !== "dead") {
      C("live.playFrames"); if (m.wL === 1) C("live.onLocomotion"); else if (m.wL > 0) C("live.blending");
      C(`why.${I.why || "locomotion"}`);
    }
    let h = hist.get(m.id);
    if (!h || m.cut || d.cut || !d.dt) { if (!h || m.cut || d.cut) hist.set(m.id, (h = { a: [], b: [], mixing: 0, was: m.legs })); }
    if (d.dt && (d.play.tapeHeld || (Math.abs(d.dt - DT) > 1e-3 && Math.abs(d.dt - DT / 2) > 1e-3))) { h.a = []; h.b = []; }
    else if (d.dt) {
      if (h.dt !== d.dt) { h.a = []; h.b = []; h.dt = d.dt; }
      h.a.push(now); h.b.push(srcProbes(m.it.J));
      if (h.a.length > 3) { h.a.shift(); h.b.shift(); }
      const mixing = m.wL > 0 && m.wL < 1;
      h.mixing = mixing ? 3 : Math.max(0, h.mixing - 1);
      if (h.a.length === 3) {
        const grp = `${stage}.${m.owned || m.leaving ? "contact" : m.qb && m.qb.on && m.qb.w === 1 ? "qb" : h.mixing || (m.qb && m.qb.on) ? "blend" : m.wL === 1 ? "locomotion" : "bridge"}`;
        let body = jerk(h.a, 0), limb = 0, li = 4, srcLimb = 0;
        for (let i = 2; i < 8; i++) { const j = jerk(h.a, i); if (j > limb) { limb = j; li = i; } srcLimb = Math.max(srcLimb, jerk(h.b, i)); }
        S(`${grp}.bodyJerkCm`).add(body); S(`${grp}.limbJerkCm`).add(limb); S(`${grp}.sourceLimbJerkCm`).add(srcLimb);
        if (limb > 12) { C(`${grp}.limbPops12`); if (srcLimb > 8) C(`${grp}.limbPops12.inSource`); }
        if (body > 4.6) { C(`${grp}.bodyPops`); if (jerk(h.b, 0) > 3) C(`${grp}.bodyPops.inSource`); }
        const extra = Math.max(limb - srcLimb, (body - jerk(h.b, 0)) * 3);
        if (extra > 14) worst.push({ extra: +extra.toFixed(0), limb: +limb.toFixed(0), srcLimb: +srcLimb.toFixed(0), body: +body.toFixed(1), srcBody: +jerk(h.b, 0).toFixed(1), bone: li, at: `${stage} ${tag} ${d.play.phase} why=${I.why} wL=${m.wL.toFixed(2)} was=${h.tag}` });
      }
      h.tag = `${I.key}/${I.kind}`;
    }
  }
}

// The seated ball, with a stand-in for the game's own ball.
function seater() {
  const seat = createSeating(); let last = null;
  return (d, where) => {
    const s = d.play, b = s.ball, hi = d.holder && d.info.get(d.holder.id), pose = { nose: [0, 1, 0], lace: [0, 0, 1] };
    let key = b.state, held = null, wind = 0, at = [b.x || 0, b.y || 0, b.z || 0];
    const m = d.holder && d.men.find((x) => x.id === d.holder.id), passer = b.state === "air" && s.throwInfo ? d.info.get(s.qb.id) : null;
    if (m && m.intent.ball.held) { key = `hold:${m.id}`; held = { at: hi.ball, pose: hi.ballPose }; at = hi.ball; }
    else if (passer && passer.ballPose && !isFlip(s)) { const lag = releaseLag(b), t = s.t - b.releaseT + d.lead; if (lag > 0 && t < lag) { key = "wind"; wind = t / lag; held = { at: passer.ball, pose: passer.ballPose }; } }
    const out = seat.step({ key, game: { at, pose, size: 0.3 }, held, wind, caught: b.state === "carried", dt: d.dt, cut: d.cut });
    if (out && ![...out.at, ...out.pose.nose, ...out.pose.lace].every(Number.isFinite)) fail(`bad ball ${where}`);
    if (last && out && last.key === key && key.startsWith("hold:") && !d.cut && d.dt) S("live.heldBallStepCm").add(dist(last.at, out.at) * CM);
    last = out ? { key, at: out.at.slice() } : null;
  };
}
const snapOf = (d) => new Map(d.men.map((m) => [m.id, Float64Array.from(probes(m).flat())]));
const moved = (a, d) => { let w = 0, who = ""; for (const m of d.men) { const A = a.get(m.id); if (!A) continue; probes(m).flat().forEach((v, i) => { const e = Math.abs(v - A[i]) * CM; if (e > w) { w = e; who = `${m.id} ${m.intent.key}/${m.intent.kind}`; } }); } return { w, who }; };

const metrics = T.createMetrics({ fps: 60 }), base = T.createMetrics({ fps: 60 });

metrics.setFloor("layer", { ankle: T.builds.receiver.sk.sides[0].ankle, toe: T.builds.receiver.sk.sides[0].ball });

function run(s, stage) {
  const sim = T.sim(s), core = T.core(s, stage === "contact" ? { contact: contact() } : {}), hist = new Map(), ball = seater();
  const keep = stage === "live", J = keep && new Float32Array(s.frames * 22 * 57), tape = [];
  let now = 0;
  for (let i = 0; i < s.frames + (keep ? 240 : 0); i++) {
    const st = sim.advance();
    now += DT;
    if (keep && st.phase !== "presnap" && (tape.length === 0 || tape.at(-1).phase !== "dead")) tape.push({ phase: st.phase, ball: [st.ball.x, st.ball.y, st.ball.z].map((v) => v ?? 0), p: [...st.offense, ...st.defense].map((p) => [p.x, p.y, p.facing, p.vx, p.vy, p.down > 0 ? p.down : 0]) });
    const f = { state: st, now, cut: i === 0, scale, ballScale: stage === "eyes" ? scale : +T.flag("--ball", 1.5) * scale, eyes: stage === "eyes" ? st.qb.id : undefined };
    const d = core.update(f);
    check(d, `${s.id}:${i}`, hist, stage);
    if (keep && d.loose) { C("after.frames"); if (d.cut || d.men.some((m) => m.cut)) fail(`cut while playing on past the whistle ${s.id}:${i}`); }
    if (stage === "eyes" && !d.info.get(st.qb.id)) fail(`no eye ${s.id}:${i}`);
    if (keep) {
      ball(d, `${s.id}:${i}`);
      if (i < s.frames) d.men.forEach((m, j) => joints(m, J, (i * 22 + j) * 57));
    }
    // Pause the game for a few frames, outside the pass the benchmark reads.
    if (stage === (only.includes("eyes") ? "eyes" : "live")) {
      if (i % 67 === 60 && d.play.phase !== "presnap" && !d.loose) {
        const a = snapOf(d);
        for (let k = 0; k < 4; k++) { now += DT; const e = core.update({ ...f, now, cut: false }); if (e.dt) fail(`held frame moved time ${s.id}:${i}`); }
        const { w, who } = moved(a, core.update({ ...f, now, cut: false }));
        S("hold.liveDriftCm").add(w); if (w > 3) C(`hold.liveDrift:${who.split(" ")[1]}`);
      }
    }
  }
  if (keep) {
    const { paths, joints: BJ } = T.load(s.id, { joints: true }), K = s.players.map((p) => core.men.get(p.id).frame.k);
    for (let i = 0; i < s.frames * 22; i++) if (Math.abs(paths[i * 10] - J[i * 57]) > 0.01) C("corpusMismatch");
    metrics.addSnap(s, paths, J, K);
    if (BJ) base.addSnap(s, paths, BJ, s.players.map((p) => p.k));
  }
  return { sim, core, tape, now };
}

function scrub(s, { sim, core, tape, now }) {
  if (tape.length < 40 || tape.at(-1).phase !== "dead") { C("tape.skipped"); return; }
  const st = sim.state, men = [...st.offense, ...st.defense], N = tape.length - 1, hist = new Map();
  let seed = s.frames;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const draw = (x, holding = false, cut = false) => {
    x = Math.max(0, Math.min(N, x));
    const i = Math.floor(x), t = tape[i];
    men.forEach((p, j) => ([p.x, p.y, p.facing, p.vx, p.vy, p.down] = t.p[j]));
    [st.ball.x, st.ball.y, st.ball.z] = t.ball;
    now += DT;
    const d = core.update({ state: st, now, replay: true, cut, scale, tape: { t: (x + 1) * DT, step: i, fraction: i < N ? x - i : 0, phase: t.phase, holding } });
    check(d, `${s.id}@${x.toFixed(1)}`, hist, "tape");
    return d;
  };
  const hold = (x) => {
    const a = snapOf(draw(x, true));
    let d; for (let k = 0; k < 8; k++) d = draw(x, true);
    const { w, who } = moved(a, d);
    S("hold.tapeDriftCm").add(w); if (w > 3) C(`hold.tapeDrift:${who.split(" ")[1]}`);
  };
  C("tape.snaps");
  draw(0);
  let x = 0;
  const play = (n, rate) => { for (let k = 0; k < n; k++) { x = Math.min(N, x + rate); draw(x); } };
  // Half speed through the whole play.
  for (; x < N;) { x = Math.min(N, x + 0.5); draw(x); if (x % 45 === 20) hold(x); }
  hold(N);
  for (let k = 0; k < 6; k++) {
    x = Math.floor(rnd() * (N - 20)) + rnd();
    draw(x, k % 2 === 0); C("scrub.jumps");
    if (k % 2 === 0) hold(x);
    play(15, 1);
    // Drag backwards, then forwards in small steps.
    for (let j = 0; j < 8; j++) { x = Math.max(0, x - 2.3); const d = draw(x, true); C("scrub.drags"); if (x > 0 && !d.cut) fail(`rewind not a cut ${s.id}`); }
    for (let j = 0; j < 6; j++) { x = Math.min(N, x + 5.5); draw(x, true); C("scrub.drags"); }
    hold(x);
    play(10, 1);
    // The same moment twice comes out the same.
    const at = Math.min(N - 1, 10 + Math.floor(rnd() * (N - 12)));
    let d = draw(at, true, true);
    const a = snapOf(d), src = new Map(d.men.map((m) => [m.id, Float64Array.from(srcProbes(m.it.J).flat())]));
    x = at; play(5, 1);
    d = draw(at, true, true);
    // Where the game's own figure comes out the same, so does the pose.
    // Runners wholly on locomotion do not depend on that figure.
    let runner = 0, shown = 0;
    for (const m of d.men) {
      const A = a.get(m.id), B = src.get(m.id);
      let e0 = 0, e1 = 0;
      probes(m).flat().forEach((v, i) => (e0 = Math.max(e0, Math.abs(v - A[i]) * CM)));
      srcProbes(m.it.J).flat().forEach((v, i) => (e1 = Math.max(e1, Math.abs(v - B[i]) * CM)));
      shown = Math.max(shown, e1);
      if (m.wT === 1 && m.arm === 0) { C("scrub.repeatRunners"); runner = Math.max(runner, e0); continue; }
      if (e1 > 0.01) { C("scrub.repeatSourceDiffers"); continue; }
      C("scrub.repeatOthers"); runner = Math.max(runner, e0);
    }
    S("scrub.repeatDiffCm").add(runner); S("scrub.repeatSourceDiffCm").add(shown);
    x = at;
    C("scrub.jumps", 2);
  }
  // Leave the tape.
  now += DT;
  men.forEach((p, j) => ([p.x, p.y, p.facing, p.vx, p.vy, p.down] = tape[N].p[j]));
  check(core.update({ state: st, now, scale }), `${s.id}:back`, new Map(), "tape");
}

// Skipping ahead to the whistle is a cut, and the slot hands poses through
// unchanged in both of its forms.
function slotCheck(s) {
  const sim = T.sim(s), log = [];
  // A stand-in for the contact module: its Pose only wraps the local form.
  const mods = {
    Pose: class {}, toLocal: (P) => ({ ...P.L }),
    fromLocal: (P, L, r, yaw) => (P.L = { rot: Float32Array.from(L.rot), pelvis: L.pelvis, socket: L.socket, x: r[0], y: r[1], yaw }),
  };
  const inner = adoptDirector(mods, null, null, {
    replays: true, make: () => ({}),
    step: (o, v, poseOf) => new Map(v.list.map((m) => [m.id, poseOf(m.id)])),
  });
  const core = T.core(s, { contact: { reset: inner.reset, update: (v) => (log.push({ phase: v.state.phase, cut: v.cut, replay: v.replay, dt: v.dt, rewound: v.rewound, tape: !!v.tape }), inner.update(v)) } });
  for (let i = 0; i < s.frames; i++) {
    const st = sim.advance(), f = { state: st, now: (i + 1) / 60, cut: i === 0 };
    const n = log.length, d = core.update(f), a = new Map();
    for (const m of d.men) if (!m.grip.on) a.set(m.id, Float64Array.from(probes({ frame: m.frame, fk: fkOf(m.sk, m.base, chk) }).flat()));
    if (d.men.some((m) => m.owned === 1)) C("slot.roundTrips");
    if (moved(a, d).w > 0.05) { fail(`slot changed a pose handed through ${s.id}:${i}`); break; }
    if (d.cut || d.dt) if (log.length !== n + 1 || log[n].cut !== d.cut) { fail(`slot missed a frame ${s.id}:${i}`); break; }
  }
  const st = sim.state;
  inner.reset();
  core.update({ state: st, now: 100, replay: true, tape: { t: 40 / 60, step: 39, fraction: 0, phase: "live" } });
  core.update({ state: st, now: 100.016, replay: true, tape: { t: 41 / 60, step: 40, fraction: 0, phase: "live" } });
  core.update({ state: st, now: 100.033, replay: true, tape: { t: 20 / 60, step: 19, fraction: 0, phase: "live", holding: true } });
  const [x, y, z] = log.slice(-3);
  if (!(x.cut && x.replay && x.tape && !y.cut && y.dt > 0 && z.cut && z.rewound)) fail(`slot replay frames wrong ${s.id}`);
  const m = core.men.values().next().value, L = localOf(m.base, m.frame);
  if (L.rot.length !== 112 || !worldOf(m, 1).every(Number.isFinite)) fail("slot helpers");
  const sim2 = T.sim(s), c2 = T.core(s);
  let t = null, i = 0;
  for (; !t || t.phase === "presnap" || t.t < 0.3; i++) { t = sim2.advance(); c2.update({ state: t, now: (i + 1) / 60, cut: i === 0 }); }
  while (t.phase !== "dead" && i++ < 5000) t = sim2.advance();
  if (!(t.incompleteTail && t.incompleteTail.active) && !c2.update({ state: t, now: 50 }).cut) fail(`skip to the end is no cut ${s.id}`);
}

if (snaps[0] && only.includes("contact")) slotCheck(snaps[0]);
for (const s of snaps) {
  const r = only.includes("live") || only.includes("tape") ? run(s, "live") : null;
  if (only.includes("tape")) scrub(s, r);
  if (only.includes("eyes")) run(s, "eyes");
  if (contact && only.includes("contact")) run(s, "contact");
  if (process.env.QUIET !== "1") console.error(s.id, s.frames);
}
worst.sort((a, b) => b.extra - a.extra);
const by = {}; for (const w of worst) { const k = w.at.split(" ").filter((_, i) => [0, 3, 5].includes(i)).join(" "); by[k] = (by[k] || 0) + 1; }
const res = {
  snaps: snaps.length, failures: fail.n || 0, fails, loose: [...loose],
  count: Object.fromEntries(Object.entries(count).sort()), stats: Object.fromEntries(Object.keys(stats).sort().map((k) => [k, stats[k].out()])),
  metrics: metrics.report().overall, baseline: base.report().overall,
  extraPopsBy: Object.fromEntries(Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 25)), worst: worst.slice(0, 30),
};
if (T.flag("--out")) fs.writeFileSync(T.flag("--out"), JSON.stringify(res, null, 1));
console.log(JSON.stringify({ ...res, stats: undefined, metrics: undefined, baseline: undefined }, null, 1));
for (const [k, v] of Object.entries(res.stats)) console.log(k.padEnd(40), JSON.stringify(v));
process.exitCode = res.failures ? 1 : 0;
