"use strict";

// Contested catches drawn from the engine's records on snaps with solid
// bodies (qb/gfx/anim/layers/catch/contest*.js, apart-solid.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;
const VIEW = { at: [26, 20, 12], f: [0, 1, 0], r: [1, 0, 0], u: [0, 0, 1], half: 0.5, perYard: 720, pxH: 720 };
const COVERS = ["cover3", "cover1", "cover2", "cover4", "cover1Blitz", "cover6"];
const PLAYS = ["verts", "smash", "yankee", "slantFlat", "longDig", "drift"];

const M = {};
let make;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", ctl: "gfx/anim/ball.js", contest: "gfx/anim/layers/catch/contest.js",
    engine: "js/sim/engine.js", knobs: "js/sim/knobs.js", field: "js/sim/field.js", books: "js/sim/playbooks.js",
    copy: "js/sim/oracle-replay.js", body: "gfx/anim/layers/catch/body.js", solid: "js/sim/solid-read.js", tail: "fp/js/incompletion-tail.js", bodies: "js/gameday/tail-bodies.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "catch", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = () => M.core.createCore({ clips, theme: M.theme, builds, layers: ["catch"], passer: false });
});

// One throw of each kind, found afresh so that retuning the engine does
// not strand this test. Each is kept just after release.
let found = null;
// The snaps that had them when this was written go first.
const ORDER = [0, 1, 6, ...Array.from({ length: 60 }, (_, i) => i).filter((i) => ![0, 1, 6].includes(i))];
// Calls `take` with each contested throw of the kinds in `want`, from the
// `from`th snap on, until `take` says it has enough.
function search(want, take, from = 0, to = 40) {
  const { createSnap, command, step, autoThrowType, routeReady } = M.engine;
  const { PLAYBOOKS, PLAYBOOK_ORDER } = M.books;
  for (let n0 = from; n0 < to; n0++) {
    const i = ORDER[n0];
    const concept = PLAYS[i % PLAYS.length];
    const formation = PLAYBOOK_ORDER.flatMap((id) => PLAYBOOKS[id].plays).find((p) => p.concept === concept).formations[0];
    const s0 = createSnap({ seed: 4100 + i * 37, knobs: M.knobs.KNOBS, los: 30, ballX: M.field.FIELD_WIDTH / 2, dir: 1, down: 2, togo: 8, formation, concept, kill: concept, coverage: COVERS[(i + Math.floor(i / 6)) % COVERS.length], auto: true, motion: null });
    command(s0, { type: "snap" });
    while (s0.phase === "live" && !s0.tackle && s0.t < s0.drop.setTime + 0.4) step(s0);
    if (s0.phase !== "live" || s0.tackle) continue;
    for (const rd of s0.reads) {
      const r = s0.byId[rd.id];
      if (!r || !r.route || r.status === "blocking" || !routeReady(r)) continue;
      const s = M.copy.copySnap(s0, { ...s0.setup, throwSeed: i + 1 });
      if (!command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, s.byId[r.id]) })) continue;
      for (let n = 0; n < 300 && s.phase === "live" && !s.tackle; n++) step(s);
      if (s.phase !== "air" || s.ball.T < 0.7) continue;
      const kept = M.copy.copySnap(s, s.setup);
      for (let n = 0; n < 600 && s.phase === "air"; n++) step(s);
      const k = s.ballTouch, meet = s.ball.meet;
      if (!k || k.lane || !want.includes(k.kind) || !k.with || !(k.gap < 1)) continue;
      // Only the man sent up for it: now and then a second one gets there.
      if (!meet || meet.def !== (k.by === rd.id ? k.with : k.by)) continue;
      if (take({ kept, touch: k, at: n0 })) return;
    }
  }
}
function throws() {
  if (found) return found;
  found = {};
  const want = ["breakup", "contest", "catch"];
  search(want, (play) => {
    found[play.touch.kind] = play;
    want.splice(want.indexOf(play.touch.kind), 1);
    return !want.length;
  });
  assert.ok(Object.keys(found).length >= 2, `contested throws found: ${Object.keys(found)}`);
  return found;
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const world = (m, b) => {
  const f = m.frame, g = m.fk.gp, c = Math.cos(f.face) * f.k, n = Math.sin(f.face) * f.k, x = g[b * 3], z = g[b * 3 + 2];
  return [f.x + z * c - x * n, f.y + z * n + x * c, g[b * 3 + 1] * f.k];
};
// Nearest two trunks come, sampled from pelvis to neck, in figure sizes.
function trunks(a, b) {
  const line = (m) => { const p = world(m, 1), q = world(m, 5); return [0, 0.25, 0.5, 0.75, 1].map((u) => p.map((v, i) => v + (q[i] - v) * u)); };
  let low = 9;
  for (const p of line(a)) for (const q of line(b)) low = Math.min(low, dist(p, q));
  return low / a.frame.k;
}

function watch({ kept, touch }, { fps = 60, after = 0.6, extra = {}, hidden = null, each = null } = {}) {
  const s = M.copy.copySnap(kept, kept.setup), core = make(), motion = M.ctl.createBallMotion();
  const rec = s.throwInfo.targetId, def = touch.by === rec ? touch.with : touch.by;
  const end = s.ball.releaseT + s.ball.T;
  while (s.phase === "air" && end - s.t > 0.8) M.engine.step(s);
  const hide = new Set([...s.offense, ...s.defense].filter((p) => p.id !== rec && p.id !== def && Math.hypot(p.x - s.ball.target.x, p.y - s.ball.target.y) > 10).map((p) => p.id));
  if (hidden) hide.add(hidden === "def" ? def : hidden);
  const out = { core, s, rec, def, kind: "", up: 0, hand: 9, recHand: 9, low: 9, down: 0, jolt: 0, bend: 0, frame: null, joined: false };
  const dt = 1 / fps, near = (d, id, at) => { const h = d.info.get(id); return h ? Math.min(dist(h.hands[0], at), dist(h.hands[1], at)) : 9; };
  let now = 1, acc = 0, since = -1, film = null, at = null, elbows = [];
  for (let i = 0; i < 1000 && since < after; i++) {
    now += dt; acc += dt;
    while (acc > DT - 1e-9) {
      acc -= DT;
      if (film) film.step(); else M.engine.step(s);
      if (!film && s.phase === "dead") film = M.tail.createIncompleteTail(s);
    }
    const frame = { state: s, theme: M.theme, now, lead: Math.max(0, acc), cut: i === 0, hide, ...extra };
    const d = core.update(frame);
    assert.equal(core.layerErrors.length, 0, core.layerErrors[0] && String(core.layerErrors[0].err.stack));
    motion.step(frame, d, VIEW);
    for (const m of d.men) assert.ok(m.fk.gp.every(Number.isFinite), `${m.id} pose`);
    const D = d.men.find((m) => m.id === def), R = d.men.find((m) => m.id === rec), C = D && D.catcher;
    const J = C && C.mode && C.duel && C.duel.on ? C.duel : null;
    if (J) out.joined = true;
    if (D && C && C.mode) {
      const c = M.body.midOf(D.fk), e = [9, 19].map((b) => [0, 1, 2].map((k) => D.fk.gp[b * 3 + k] - c[k]));
      if (elbows.length === 2 && C.hands > 0.3 && C.live === 1 && since < 0.3) for (const i of [0, 1]) out.jolt = Math.max(out.jolt, Math.hypot(...[0, 1, 2].map((k) => e[i][k] - 2 * elbows[1][i][k] + elbows[0][i][k])));
      elbows = [...elbows.slice(-1), e];
    }
    if (s.ball.state === "air") {
      if (J) {
        at = [...J.at];
        out.bend = Math.max(out.bend, Math.hypot(at[0] - J.D.raw[0], at[1] - J.D.raw[1]));
        if (end - s.t < 0.15) out.up = Math.max(out.up, C.hands * C.live);
      }
    } else if (since < 0) {
      since = 0;
      if (J) out.kind = J.kind;
      if (at) { out.hand = near(d, def, at); out.recHand = near(d, rec, at); }
    } else {
      since += dt;
      if (C && C.mode && C.hands * C.live > 0.25) out.down = since;
    }
    if (D && R && end - s.t < 0.3 && since < 0.3) out.low = Math.min(out.low, trunks(D, R));
    out.frame = frame;
    if (each) each({ s, d, core, rec, def });
  }
  return out;
}

test("the defender's hand meets the ball and comes down again", () => {
  for (const [kind, play] of Object.entries(throws())) {
    const r = watch(play);
    assert.equal(r.s.ballTouch.kind, kind);
    assert.equal(r.kind, kind, "he plays out what the engine recorded");
    assert.ok(r.up > 0.8, `${kind}: hands ${r.up} up before the ball arrives`);
    // On a catch the receiver's hands have the ball and the defender's
    // comes in outside them.
    assert.ok(r.hand < (kind === "catch" ? 0.5 : 0.35), `${kind}: defender's hand ${r.hand} from the ball`);
    assert.ok(r.recHand < (kind === "breakup" ? 0.6 : kind === "catch" ? 0.25 : 0.4), `${kind}: receiver's hand ${r.recHand} from the ball`);
    if (kind === "catch") assert.ok(r.recHand < r.hand + 0.05, `catch: receiver's hand ${r.recHand}, defender's ${r.hand} from the ball`);
    assert.ok(r.bend < 0.46, `${kind}: ball bent ${r.bend} off its arc`);
    assert.ok(r.down < 0.5, `${kind}: hands still up ${r.down} s after`);
    assert.ok(r.jolt < 0.22, `${kind}: elbow jolted ${r.jolt}`);
    let low = r.low;
    if (kind === "catch" && low <= 0.3) {
      // About one catch in eight has the two brush past just after it.
      // Then the mean over a few more catches has to hold.
      assert.ok(low > 0.2, `${kind}: trunks ${low} apart`);
      let sum = low, n = 1;
      search(["catch"], (more) => {
        const o = watch(more, { after: 0.3 }).low;
        assert.ok(o > 0.2, `${kind}: trunks ${o} apart`);
        sum += o; n++;
        low = sum / n;
        return low > 0.3 || n === 4;
      }, play.at + 1, ORDER.length);
    }
    assert.ok(low > 0.3, `${kind}: trunks ${low} apart`);
  }
});

test("it holds at 20 fps on enlarged figures and on a held frame", () => {
  const all = throws(), play = all.contest || Object.values(all)[0];
  const r = watch(play, { fps: 20, after: 0.3, extra: { scale: 1.75, ballScale: 1.5 } });
  assert.ok(r.joined && r.kind === play.touch.kind);
  assert.ok(r.hand < 0.35 * 1.75, `enlarged: hand ${r.hand} from the ball`);
  const m = r.core.men.get(r.def), was = Array.from(m.fk.gp), x = m.frame.x;
  r.core.update({ ...r.frame, cut: false });
  assert.deepEqual(Array.from(m.fk.gp), was);
  assert.equal(m.frame.x, x);
});

test("a hidden defender is not contested, and switched off it falls back", () => {
  const play = Object.values(throws())[0];
  watch(play, { fps: 30, after: 0.2, hidden: "def", each: ({ d, core, rec, def }) => {
    assert.ok(!d.men.some((m) => m.id === def));
    const C = core.men.get(rec).catcher;
    if (C && C.mode && C.duel && C.duel.on) assert.notEqual(C.duel.other, def);
  } });
  M.contest.CONTEST.on = false;
  try { assert.equal(watch(play, { fps: 30, after: 0.1 }).joined, false); } finally { M.contest.CONTEST.on = true; }
  assert.equal(M.contest.contests({ reaches: [] }), false);
});

test("men running at each other after an incompletion stay apart", () => {
  const play = Object.values(throws()).find((p) => p.touch.kind !== "catch");
  assert.ok(play);
  const s = M.copy.copySnap(play.kept, play.kept.setup);
  for (let n = 0; n < 600 && s.phase === "air"; n++) M.engine.step(s);
  const a = s.byId[s.throwInfo.targetId], [b, c] = s.defense.filter((p) => p.pos !== "DL");
  const put = (p, x, y, vx, vy) => Object.assign(p, { x, y, vx, vy, down: 0 });
  for (const p of [...s.offense, ...s.defense]) if (p !== a && p !== b && p !== c && p !== s.qb) put(p, p.x, 5, 0, 0);
  put(a, 26, 70, 0, 6); put(b, 26.1, 71.5, 0, -6); put(c, 27.5, 70.7, -6, 0);
  const film = M.tail.createIncompleteTail(s);
  let low = 9, jump = 0, last = [a, b, c].map((p) => [p.x, p.y]);
  while (!film.done) {
    film.step();
    [a, b, c].forEach((p, i) => { jump = Math.max(jump, Math.hypot(p.x - last[i][0], p.y - last[i][1])); });
    last = [a, b, c].map((p) => [p.x, p.y]);
    for (const [p, q] of [[a, b], [a, c], [b, c]]) low = Math.min(low, Math.hypot(p.x - q.x, p.y - q.y) / M.solid.gapOf(p, q));
  }
  assert.ok(low > 0.8, `came within ${low} of touching`);
  assert.ok(jump < 0.2, `jumped ${jump} in one step`);
  assert.equal(M.bodies.createTailBodies({ ...s, solid: 0 }, []), null);
});
