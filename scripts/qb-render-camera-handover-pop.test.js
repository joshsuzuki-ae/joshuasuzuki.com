// Bodies carried across the handover from the tape into the broadcast
// ending (qb/gfx/camera/handover-ease.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DT, PHASES, build } from "./qb-camera-plays.js";
import { PINS, pinned } from "./qb-camera-pins.js";
import { createAfter } from "../qb/fp/js/camera/replay-after.js";
import { createStateOverlay, replayViewState } from "../qb/fp/js/view.js";
import { parseClips } from "../qb/js/gameday/captured.js";
import { resolveTheme } from "../qb/js/render/teams.js";
import { createCore, describeBuilds } from "../qb/gfx/anim/core.js";
import { parseGlb } from "../qb/gfx/anim/gltf.js";
import { parseLibrary } from "../qb/gfx/anim/locomotion/library.js";
import { copy, fkOf, toWorld, P } from "../qb/gfx/anim/skeleton.js";
import { createHandover } from "../qb/gfx/camera/handover-ease.js";

const bytes = (f) => { const b = fs.readFileSync(new URL(`../qb/${f}`, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const theme = resolveTheme({ playbook: "reid", seedKey: "handover", kickoff: "day", weather: { kind: "clear" } });
const env = {
  clips: parseClips(bytes("js/gameday/assets/mocap.bin")), theme, layers: false,
  builds: describeBuilds({ receiver: await parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"))),
};
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// A sack whose tackler missed a tackle half a second earlier and is
// counted up again on the whistle.
function downed() {
  const G = pinned(PINS.downedSack), all = [...G.s.offense, ...G.s.defense], k = all.findIndex((p) => p.id === G.s.result.by);
  assert.equal(G.s.result.kind, "sack");
  const n = G.frames.length;
  for (let i = n - 30; i < n; i++) G.frames[i][k * 7 + 5] = (n - 1 - i) * DT;
  return G;
}

// Plays the last of the tape and on into the ending, as the page does.
function runOff(G, D, { ease = true, frames = 70, core = createCore(env), pause = -1 } = {}) {
  const { s, frames: tape } = G, all = [...s.offense, ...s.defense], last = tape.length - 1, ov = createStateOverlay();
  const kept = all.map((p) => [p.x, p.y, p.facing, p.vx, p.vy, p.down]);
  const put = (i, row = (k) => tape[i].subarray(k * 7, k * 7 + 6)) => all.forEach((p, k) => ([p.x, p.y, p.facing, p.vx, p.vy, p.down] = row(k)));
  let now = 1, d = null;
  for (let i = last - 36; i < last; i++) {
    put(i);
    const t = { t: (i + 1) * DT, step: i, fraction: 0, phase: PHASES[tape[i].at(-1)], holding: false, paused: false };
    d = core.update({ state: replayViewState(s, t, ov), theme, now: (now += DT), lead: 0, replay: true, tape: t, cut: i === last - 36, coach: true });
  }
  put(last, (k) => kept[k]);
  const A = createAfter(), app = {}, lp = { i: last - 1, hold: 0, paused: false, speed: 1 }, play = { last };
  A.seen(lp, play);
  Object.assign(lp, { i: last, hold: 1.2 });
  const id = s.result.by, heads = (x) => new Map([...x.info].map(([k, o]) => [k, [...o.head]]));
  let was = heads(d);
  const out = { core, z0: was.get(id)[2], first: 0, worst: 0, top: 0, track: [], still: 0 };
  for (let i = 0; i < frames; i++) {
    lp.paused = i === pause;
    A.follow(app, D, lp, play, DT, true);
    A.seen(lp, play);
    const f = { state: s, theme, now: lp.paused ? now : (now += DT), lead: 0, cut: false, ...A.extra({ coach: true }, false) };
    assert.equal(f.handover, true, "the ending asks for it");
    if (!ease) delete f.handover;
    d = core.update(f);
    assert.ok(d.loose && !d.cut);
    const h = heads(d), mine = far(was.get(id), h.get(id));
    if (!i) out.first = mine; else out.worst = Math.max(out.worst, mine);
    if (lp.paused) out.still = mine;
    out.top = Math.max(out.top, h.get(id)[2]);
    out.track.push(h.get(id));
    was = h;
  }
  out.end = out.track.at(-1)[2];
  out.man = core.men.get(s.offense.find((p) => p.pos === "WR").id);
  return out;
}

const G = downed(), D = build(G);
let eased;

test("a tackler already down stays down as the ending begins", () => {
  // On a copy of the snap of its own: the first ending shown leaves a
  // record of who beat his block, which later showings draw from.
  const H = downed(), raw = runOff(H, build(H), { ease: false });
  assert.ok(raw.z0 < 1.4, `down on the tape (${raw.z0})`);
  eased = runOff(G, D, { pause: 12 });
  assert.ok(eased.first < 0.1, `no jump on the first frame (${eased.first})`);
  assert.ok(eased.worst < 0.3, `none after it (${eased.worst})`);
  assert.ok(eased.top < eased.z0 + 0.4, `he is not stood up again (${eased.z0} to ${eased.top})`);
  assert.equal(eased.still, 0, "a paused ending holds still");
  assert.ok(far(eased.track.at(-1), raw.track.at(-1)) < 0.05, "he ends where his fall puts him");
});

test("each showing of the ending is carried across afresh", () => {
  const again = runOff(G, D, { core: eased.core, frames: 10 });
  assert.ok(again.first < 0.1 && again.worst < 0.3, `${again.first} ${again.worst}`);
});

test("a bystander put somewhere else at the handover stays where he was drawn", () => {
  const m = eased.man, pose = copy({ ...m.pose, q: m.pose.q.slice(), p: m.pose.p.slice(), c: m.pose.c.slice(), s: m.pose.s.slice() }, m.pose);
  const hips = () => toWorld(m.frame, P(m.fk, 1));
  const run = (shift, cut = false) => {
    const ease = createHandover(), F = { frame: { state: {}, deadFor: 0 }, ctx: { fallers: new Set() }, scale: 1, cut };
    Object.assign(m, { cut, eyes: false, it: { p: { vx: 0, vy: 6 } } });
    Object.assign(m.intent, { vx: 0, vy: 6 });
    Object.assign(m.frame, { x: 20, y: 40, face: 1 });
    copy(m.pose, pose); fkOf(m.sk, m.pose, m.fk);
    const seen = [hips()];
    for (let i = 0; i < 40; i++) {
      copy(m.prev, m.pose); Object.assign(m.before, m.frame);
      Object.assign(m.frame, { x: 20 + shift, y: 40 + (i + 1) * 0.1, face: 1 + i * 0.01 });
      copy(m.pose, pose); fkOf(m.sk, m.pose, m.fk);
      F.frame.deadFor = i * DT;
      ease([m], F, DT);
      seen.push(hips());
    }
    return seen.slice(1).map((h, i) => far(h, seen[i]));
  };
  assert.ok(Math.max(...run(0.7)) < 0.15, "the jump is taken up");
  assert.ok(run(0).every((v) => Math.abs(v - 0.1) < 0.01), "his own run is left alone");
  assert.ok(run(0.7, true)[0] > 0.7, "a cut is a cut");
});
