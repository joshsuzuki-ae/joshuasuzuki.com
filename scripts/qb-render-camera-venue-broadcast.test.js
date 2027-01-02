// How First Person's broadcast replay fits its cameras to a venue
// (qb/gfx/camera/venue.js, venue-backdrop.js).
import test from "node:test";
import assert from "node:assert/strict";
import { DT, KEYS, PLAYS_OF, SHAPES, WORLD, played, build, shotAt, inside } from "./qb-camera-plays.js";
import { PINS, pinned } from "./qb-camera-pins.js";
import * as T from "../qb/fp/js/camera/replay-tape.js";
import * as venue from "../qb/gfx/camera/venue.js";
import { backdropOf, lightOf, look, glare, worth } from "../qb/gfx/camera/venue-backdrop.js";
import { createReplay, replayJob, SHOTS } from "../qb/gfx/camera/replay.js";
import { forwardEdit, candidates, lean } from "../qb/gfx/camera/fp-edit.js";
import { MID_X, tanHalf } from "../qb/gfx/camera/geom.js";

const { stageFor } = venue;
const KINDS = ["open", "mast", "span", "halo", "heritage", "cauldron"];
const BOWL = { hw: 39.67, hl: 74, depth: 66, top: 55 };
const NORTH = Math.PI / 2;
const DEEP = played(...PLAYS_OF.deep), BEST = played(...PLAYS_OF.best), SACK = pinned(PINS.venueSack);

// A ring of seats, low across the north end when `gap`.
function seats(gap) {
  const out = [];
  for (let i = 0; i < 240; i++) for (let r = 0; r < 8; r++) {
    const a = (i / 240) * Math.PI * 2, low = gap && Math.abs(a - NORTH) < 0.45;
    out.push({ x: MID_X + Math.cos(a) * (50 + r * 5), y: 50 + Math.sin(a) * (85 + r * 4), z: low ? 1 + r * 0.6 : 4 + r * 5.5, yaw: a, sky: 0.8 });
  }
  return out;
}
const stadium = (kind) => ({ venue: kind, bowl: BOWL, seats: seats(kind === "open"), screens: [{ at: [MID_X, 160, 38], w: 40, h: 20 }], banks: [{ at: [89, 92, 58] }] });
const worldOf = (kind, more = {}) => ({ ...WORLD, parts: { stadium: stadium(kind), theme: { homeKey: "PIT", time: "day" }, look: { id: "midday", yaw: 3.49, elev: 1.05 }, ...more } });
const cam = (c) => KEYS.map((k) => c[k]);
const own = (s) => s.v >= 3;

function seen(V, L, c, aspect) {
  return look(V, L, c.x, c.y, c.z, c.yaw, c.pitch, tanHalf(c.fov), aspect, {});
}

test("without a venue the cameras are left alone", () => {
  for (const w of [null, undefined, {}, WORLD, { parts: {} }, { parts: { stadium: { bowl: BOWL } } }, { parts: { stadium: { venue: 3 } } }]) assert.equal(stageFor(w, BEST.s), null);
  assert.equal(venue.stagingFor, undefined);
  const d = build(BEST);
  assert.ok(d.built.shots.every((s) => !own(s) && !s.drop && !s.venue));
});

test("a venue's backdrop is read once", () => {
  const st = stadium("span");
  assert.equal(backdropOf(st), backdropOf(st));
  assert.ok(backdropOf(st).real);
  assert.equal(backdropOf({ venue: "span" }).real, false);
});

test("a low view north shows open's scenery; a high one shows turf", () => {
  const w = worldOf("open"), V = backdropOf(w.parts.stadium), L = lightOf(w);
  const low = look(V, L, MID_X, 20, 3, NORTH, 0.05, 0.4, 2), high = look(V, L, MID_X, 20, 14, NORTH, -0.45, 0.2, 2);
  const south = look(V, L, MID_X, 60, 3, -NORTH, 0.05, 0.4, 2), up = look(V, L, MID_X, 20, 3, NORTH, 1.2, 0.3, 2);
  assert.ok(low.sig > 0.4 && low.built > 0.3);
  assert.equal(high.sig, 0);
  assert.equal(high.built, 0);
  assert.ok(south.sig < low.sig / 2);
  assert.ok(up.sky > 0.8 && worth(V, L, up, NORTH) < worth(V, L, low, NORTH));
  assert.ok(worth(V, L, low, NORTH) > worth(V, L, low, L.sun));
});

test("a screen or a light bank right behind the ball counts against a view", () => {
  const V = backdropOf(stadium("cauldron"));
  const night = lightOf({ staging: { sun: null }, parts: { look: { id: "night-rain" } } });
  assert.ok(night.night && night.sun === null);
  // From (MID_X, 60, 2) the screen at (MID_X, 160, 38) lies behind (MID_X, 70, 5.6).
  assert.ok(glare(V, night, MID_X, 60, 2, MID_X, 70, 5.6) > 0.9);
  assert.equal(glare(V, night, MID_X, 60, 2, MID_X + 10, 60, 5.6), 0);
  const k = 0.1, bank = [MID_X + (89 - MID_X) * k, 60 + 32 * k, 2 + 56 * k];
  assert.ok(glare(V, night, MID_X, 60, 2, ...bank) > 0.9);
});

test("the opening shot puts the venue behind the play", () => {
  const sh = SHAPES[0];
  for (const kind of ["open", "span", "heritage"]) {
    const w = worldOf(kind), V = backdropOf(w.parts.stadium), L = lightOf(w);
    const before = build(SACK, sh), after = build(SACK, sh, {}, w);
    const a = seen(V, L, before.at(0.6, sh, 0, true, {}), sh.aspect), b = seen(V, L, after.at(0.6, sh, 0, true, {}), sh.aspect);
    assert.ok(own(after.built.shots[0]), `${kind}: ${after.built.shots[0].kind}`);
    assert.ok(b.sig > a.sig + 0.3, `${kind}: ${a.sig} -> ${b.sig}`);
  }
});

test("in every venue the play stays in view and on one side of the line", () => {
  // Each play leans to one look at the throw, and only some of those are
  // the venue's own, so more plays are tried than the first two.
  const more = [["2026-12-29", "reid"], ["2026-12-30", "shanahan"], ["2027-01-01", "johnson"], ["2027-01-06", "reid"]].map(([d, b]) => played(d, b, "best"));
  const cases = [[DEEP, SHAPES[0]], [BEST, SHAPES[0]], [BEST, SHAPES[2]], [DEEP, SHAPES[3]], ...more.map((P) => [P, SHAPES[0]])];
  let placed = 0;
  cases.forEach(([P, sh], n) => {
    const kind = KINDS[n % KINDS.length], d = build(P, sh, {}, worldOf(kind)), play = T.readPlay(P.s, P.frames);
    for (const s of d.built.shots) {
      assert.ok(SHOTS[s.kind]);
      assert.ok(!s.crossed);
      if (own(s)) placed++;
    }
    for (let i = 0; i <= play.last; i += 6) {
      const t = i / 60, c = d.at(t, sh, DT, i === 0, {}), s = shotAt(d, t);
      assert.ok(cam(c).every(Number.isFinite));
      if (!own(s)) continue;
      const id = s.beat === "wide" && play.thrown && t < play.release ? play.qb : play.of(s.subject);
      assert.ok(inside(c, sh, play.px(id, i), play.py(id, i), 0.3, 0.03), `${kind} feet at ${t}`);
      assert.ok(inside(c, sh, play.px(id, i), play.py(id, i), 1.8, 0.03), `${kind} head at ${t}`);
      if (s.beat === "wide" && t >= play.release && t < play.arrive) {
        const b = play.ball(t);
        assert.ok(inside(c, sh, b.x, b.y, b.z, 0.03), `${kind} ball at ${t}`);
      }
    }
  });
  assert.ok(placed >= 3, `only ${placed} placed`);
});

// The edit now opens most throws close on the passer. These two checks of
// the venue's guard are given the wide opening on the receiver, cut just
// after the throw, that the guard was written for.
const wideOpening = (edit) => (tape, A, kit) => {
  edit(tape, A, kit);
  const [first, next] = kit.beats, to = A.relT + 0.1;
  kit.beats[0] = { type: "wide", subject: A.subject, other: A.other, key: null, ball: true, frame: kit.whole, prefer: kit.wide, want: 0.18, scale: 0.72, t0: first.t0, t1: to, aspect: first.aspect, fast: 1, slow: 1, hold: 0, ease: 1.15, width: 0.5 };
  next.t0 = to;
};

test("a quick throw stays in view when the opening cuts just after it", () => {
  const P = played("2027-02-01", "mccarthy", "best");
  const fresh = { job: (s, frames, o) => replayJob(s, frames, { ...o, recent: [], edit: wideOpening(o.edit) }) };
  const cases = [...KINDS.map((k) => [k, SHAPES[2]]), ["open", SHAPES[0]], ["mast", SHAPES[0]], ["open", SHAPES[3]], ["mast", SHAPES[3]]];
  for (const [kind, sh] of cases) {
    const d = build(P, sh, fresh, worldOf(kind)), { shots, play: A, tape } = d.built;
    const s = shots.find((x) => x.t0 <= A.relT && x.t1 > A.relT);
    assert.equal(s.beat, "wide");
    assert.ok(s.t1 - A.relT <= 0.25);
    const times = [A.relT];
    for (let t = Math.max(s.t0, A.relT - 1); t < s.t1 - 1e-6; t += DT) times.push(t);
    for (const t of times) {
      const c = d.at(t - DT, sh, 0, true, {}), where = `${kind} ${sh.aspect.toFixed(2)} at ${t.toFixed(2)}`;
      if (t <= A.relT) {
        const q = tape.P(A.qb, t);
        assert.ok(inside(c, sh, q.x, q.y, 1.1, 0), `passer in ${where}`);
      }
      if (t >= A.relT) {
        const b = tape.B(t);
        assert.ok(inside(c, sh, b.x, b.y, b.z, 0), `ball in ${where}`);
      }
    }
  }
});

test("a camera placed for the venue is dropped when its fitted view loses the throw", () => {
  const P = played("2027-01-03", "mccarthy", "best"), sh = SHAPES[0];
  // A fitted view that holds everything, then one that holds nothing.
  const opening = (area) => {
    const stage = stageFor(worldOf("open"), P.s);
    stage.fitWith(() => () => area);
    const job = (s, frames, o) => replayJob(s, frames, { ...o, stage, recent: [], edit: wideOpening(o.edit) });
    return build(P, sh, { job }, worldOf("open")).built.shots[0];
  };
  assert.ok(own(opening({ left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity })));
  assert.ok(!own(opening({ left: 0, right: 0, top: 0, bottom: 0 })));
});

test("the same moment gives the same picture however it is reached", () => {
  const w = worldOf("mast"), sh = SHAPES[0], d = build(SACK, sh, {}, w);
  const first = cam(d.at(0.8, sh, 0, true, {}));
  d.at(2.5, sh, 0, true, {});
  assert.deepEqual(cam(d.at(0.8, sh, 0, true, {})), first);
  const again = build(SACK, sh, {}, w);
  assert.deepEqual(cam(again.at(0.8, sh, 0, true, {})), first);
});

test("reduced motion keeps its still cameras", () => {
  const d = build(BEST, SHAPES[0], { calm: true }, worldOf("open"));
  assert.ok(d.built.shots.every((s) => !own(s) && !s.drop));
});

test("stand-in worlds and unknown kinds, beats and shots are tolerated", () => {
  const bare = { parts: { stadium: { venue: "open", bowl: BOWL } } };
  const odd = { staging: { sun: null, clear: null }, parts: { stadium: { venue: "toString", bowl: { hw: "x" }, seats: [null, { x: NaN }], screens: [null, {}], banks: "none" } } };
  for (const w of [bare, odd]) assert.ok(build(BEST, SHAPES[0], {}, w).built.shots.length);
  const st = stageFor(odd, BEST.s);
  assert.equal(st.cands([], {}, [], 1), null);
  assert.equal(st.lean({}, {}, null), 0);
  assert.ok(Math.abs(st.home(-1, null, null)) === 1);
  const r = createReplay(BEST.s, BEST.frames, { ...WORLD.staging, stage: stageFor(worldOf("nowhere"), BEST.s), aftermath: false });
  assert.ok(r.shots.length);
  const S = stageFor(worldOf("halo"), BEST.s);
  const made = createReplay(BEST.s, BEST.frames, { ...WORLD.staging, stage: S, aftermath: false, whistle: true, edit: forwardEdit(), cands: candidates, lean });
  const beat = { type: "mystery", subject: BEST.s.qb.id, t0: 0, t1: 1, prefer: { iso: 1 }, aspect: 2 };
  assert.equal(S.cands([["iso", 1, 0]], beat, ["iso"], 1), null);
  assert.equal(S.shot("mystery", { eye: () => [0, 0, 5], half: 3 }, { v: 7, of: beat }, {}), null);
  assert.ok(Number.isFinite(S.lean({ ...made.shots[0], kind: "mystery" }, beat, made.tape)));
  assert.equal(S.lean({ j: {}, poseAt() { throw new Error("no"); }, dur: 1, t0: 0 }, beat, made.tape), 0);
});
