// A late low-risk checkdown keeps its lighter charge only until a defender
// gets to him (qb/js/sim/check-track.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { gradeSnap } from "../qb/js/sim/grading.js";
import { keyView } from "../qb/js/sim/read-ladder.js";
import { copySnap } from "../qb/js/sim/oracle-replay.js";
import { markStudied, markUnwatched } from "../qb/js/sim/unseen.js";
import { CHECK_TRACK, checkSpan, checkShut, trackCheck, awaitCheckKey } from "../qb/js/sim/check-track.js";
import { reasonOf, breakdownOf, tapeCaption, REASON_ROOM } from "../qb/fp/js/hud/result-model.js";
import { explainGrade } from "../qb/fp/js/controls/guide-grade.js";

const read = (id, route, idealT, more) => ({ id, route, idealT, value: 1, comp: 0.875, succ: 0.875, conv: 0.875, int: 0, ypa: 12, air: 12, window: 5, grade: "B", type: "bullet", ...more });

function snap(keyed = true) {
  const s = createSnap({ seed: 5200, knobs: KNOBS, los: 35, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "ucDoubles", concept: "drive", kill: "drive", coverage: "cover3", auto: true, motion: null, runCredibility: 0.6 });
  command(s, { type: "snap" });
  s.rushers = [];
  const rb = s.receivers.find((p) => p.pos === "RB"), a = s.byId[s.reads[0].id];
  const key = { bestId: a.id, clear: true, reads: [read(a.id, a.route.key, 3.2), read(rb.id, rb.route.key, 1.4, { value: 0.3, ypa: 5, air: 2, window: 6, grade: "C" })] };
  if (keyed) s.analysis = key;
  return { s, key, rd: key.reads[1] };
}
const until = (s, t) => {
  while (s.phase === "live" && !s.struggle && s.t < t) step(s);
  return s;
};
const thrown = (s, id) => {
  assert.ok(command(s, { type: "throw", id, throwType: "bullet" }));
  for (let k = 0; k < 2400 && s.phase !== "dead"; k++) step(s);
  return s;
};
const spanIn = ({ s, key, rd }) => checkSpan(s, rd, keyView(s, key));
// Looks made up for the back, one a cadence: `open(t)`.
function madeUp({ s, key, rd }, open) {
  const { from, to } = spanIn({ s, key, rd });
  const f = { ...s, checkTrack: undefined, throwQueue: null };
  for (let t = from - 0.5; t <= to + 0.3; t += 1 / 60) trackCheck(Object.assign(f, { t }), (_, only) => [{ id: rd.id, open: only(s.byId[rd.id]) ? open(t) : 9 }]);
  return f.checkTrack;
}
const at = (s, track, commandT, open = 1.2) => gradeSnap({ ...s, checkTrack: track, throwInfo: { ...s.throwInfo, commandT, readSnapshot: s.throwInfo.readSnapshot.map((x) => (x.id === s.throwInfo.targetId ? { ...x, open, depth: 2 } : x)) } });

let done;
const played = () => {
  if (!done) {
    const k = snap();
    done = { ...k, span: spanIn(k) };
    thrown(until(k.s, done.span.from + 0.5), k.rd.id);
  }
  return done;
};

test("the engine notes only the qualifying back, only over the extended stretch", () => {
  const k = snap(), span = spanIn(k);
  assert.ok(span && span.to - span.from > 0.8);
  until(k.s, span.to + 0.5);
  const [m, ...rest] = k.s.checkTrack.men;
  assert.equal(rest.length, 0);
  assert.equal(m.id, k.rd.id);
  const ts = m.seen.filter((_, i) => i % 3 === 1);
  // (One look more, before the first that counts, for the trend.)
  const first = ts[1];
  assert.ok(ts.length >= 2 && first <= span.from + 1e-6 && first > span.from - CHECK_TRACK.every - 1e-6 && ts.at(-1) <= span.to);
  for (let i = 1; i < ts.length; i++) assert.ok(Math.abs(ts[i] - ts[i - 1] - CHECK_TRACK.every) < 0.02);
  assert.deepEqual(JSON.parse(JSON.stringify(k.s.checkTrack)), k.s.checkTrack);
});

test("the picture is judged where its trend puts it as the ball leaves", () => {
  const k = played(), view = keyView(k.s, k.key), { from, to } = k.span;
  const { cut, ahead, every } = CHECK_TRACK, first = Math.floor(from / every + 1e-6);
  // Looks by their place from the first that counts (-1 is the one before it).
  const shut = (looks, rest = 1.2) => {
    const track = madeUp(k, (t) => looks[Math.round(t / every) - first + 1] ?? rest);
    const end = checkShut({ ...k.s, checkTrack: track }, k.rd, to, view);
    return end === null ? null : Math.round(end / every) - first;
  };
  const step = (0.1 / ahead) * every; // a change between looks that moves the carried picture 0.1
  assert.equal(shut([cut + 0.05, cut + 0.05, cut + 0.05]), null);
  assert.equal(shut([cut - 0.05, cut - 0.05]), 0);
  // Falling, though still over the cut; also on the first look.
  assert.equal(shut([cut + 0.05 + step, cut + 0.05 + step, cut + 0.05]), 1);
  assert.equal(shut([cut + 0.05 + step, cut + 0.05]), 0);
  // Rising from under the cut, it holds; once the rise stops there, it ends.
  assert.equal(shut([cut - 0.05 - step, cut - 0.05, cut - 0.05 + step, cut - 0.05 + 2 * step]), null);
  assert.equal(shut([cut - 0.05 - step, cut - 0.05, cut - 0.05]), 1);
  // The look before the stretch never ends it by itself.
  assert.equal(shut([0.1, 1.2]), null);
});

test("once a defender has him the lighter charge is gone for good", () => {
  const k = played(), { from, to } = k.span, mid = from + 0.5;
  const open = madeUp(k, () => 1.2);
  const blip = madeUp(k, (t) => (Math.abs(t - mid) < 0.05 ? 0.6 : 1.2));
  const closing = madeUp(k, (t) => (t < mid - 0.05 ? 1.3 : 0.9));
  assert.equal(at(k.s, open, to - 0.05).play, -0.5);
  for (const track of [blip, closing]) {
    assert.equal(at(k.s, track, mid - 0.2).play, -0.5);
    const g = at(k.s, track, to - 0.05);
    assert.equal(g.play, -1.5, g.why);
    assert.match(g.why, /^Late\. A defender had already closed on the back\. A danger play\. \S+ was the better read/);
    let prev = Infinity;
    for (let t = from - 0.3, i = 0; t < to + 0.3; t += 0.02, i++) {
      const v = at(k.s, track, t, i % 2 ? 0.2 : 1.2).play;
      assert.ok(v <= prev, `${prev} then ${v} at ${t}`);
      prev = v;
    }
  }
  // Caught or picked, the same.
  for (const result of [{ kind: "complete", catcher: k.rd.id, yards: 5, t: 6 }, { kind: "int", yards: 0, t: 6 }]) assert.equal(at({ ...k.s, result }, blip, to - 0.05).play, -1.5);
  // Switched off, or with nothing noted, as before.
  assert.equal(at(k.s, undefined, to - 0.05).play, -0.5);
  CHECK_TRACK.on = false;
  try {
    assert.equal(at(k.s, blip, to - 0.05).play, -0.5);
  } finally {
    CHECK_TRACK.on = true;
  }
});

test("only a throw a defender's closing denied says so, in both games", () => {
  const k = played(), { from, to } = k.span, shut = madeUp(k, () => 0.4), said = /closed on/;
  assert.doesNotMatch(at(k.s, madeUp(k, () => 1.2), from + 0.3).why, said);
  // Past the stretch it is late like any other throw.
  const past = at(k.s, shut, to + 0.3);
  assert.equal(past.play, -1.5);
  assert.match(past.why, /^Late\. A danger play\./);
  for (const result of [{ kind: "complete", catcher: k.rd.id, yards: 5, t: 6 }, { kind: "incomplete", why: "off target", yards: 0, t: 6 }, { kind: "int", yards: 0, t: 6 }]) {
    const s = { ...k.s, result }, grade = at(s, shut, from + 0.3);
    for (const why of [grade.why, grade.why.replace("Late.", "Late, missed the call at the line.")]) {
      const entry = { result, grade: { ...grade, why } }, r = reasonOf(s, entry);
      assert.match(r.text, /^[\d.]+ s late: a defender had already closed on the back\./);
      assert.ok(r.text.length <= REASON_ROOM && r.full.startsWith(r.text));
      const told = `${r.text} ${breakdownOf(s, entry).sections.map((x) => x.why || "").join(" ")}`;
      assert.match(told, /was the better read/);
      if (why !== grade.why) assert.match(told, /Missed protection call/);
      assert.match(tapeCaption({ title: "Catch point", text: result.kind === "complete" ? "Gain of 5." : "Off target." }, s, entry).text, said);
      assert.equal(explainGrade(entry.grade, result).id, "late-closed");
    }
  }
});

test("a spared checkdown never reads tight or covered in the film room", () => {
  const k = played(), open = madeUp(k, () => 1.2), shut = madeUp(k, () => 0.4);
  const word = (g) => g.film.find((f) => f.thrown).word;
  for (const o of [0.45, 0.1]) assert.equal(word(at(k.s, open, k.span.from + 0.3, o)), "even");
  assert.equal(word(at(k.s, open, k.span.from + 0.3, 1.2)), "open");
  assert.equal(word(at(k.s, shut, k.span.from + 0.3, 0.45)), "tight");
});

test("a key that lands late gives the same verdict", () => {
  const k = snap(), span = spanIn(k), view = keyView(k.s, k.key);
  const was = CHECK_TRACK.cut;
  CHECK_TRACK.cut = 9;
  try {
    const end = span.to;
    until(k.s, end);
    for (const land of [span.from + 0.4, 99]) {
      const w = snap(false);
      awaitCheckKey(w.s);
      until(w.s, Math.min(land, end));
      w.s.analysis = w.key;
      until(w.s, end);
      assert.notEqual(checkShut(k.s, k.rd, end, view), null);
      assert.equal(checkShut(w.s, w.rd, end, view), checkShut(k.s, k.rd, end, view));
      assert.ok(w.s.checkTrack.men[0].seen.length >= 3);
    }
  } finally {
    CHECK_TRACK.cut = was;
  }
});

test("noting it changes no outcome, survives a copy and is skipped on unwatched snaps", () => {
  const k = played(), t = k.span.from + 0.5;
  CHECK_TRACK.on = false;
  let off;
  try {
    const o = snap();
    off = thrown(until(o.s, t), o.rd.id);
  } finally {
    CHECK_TRACK.on = true;
  }
  assert.equal(off.checkTrack, undefined);
  assert.deepEqual(k.s.result, off.result);
  assert.deepEqual(k.s.throwInfo.readSnapshot, off.throwInfo.readSnapshot);
  const c = snap();
  until(c.s, k.span.from + 0.25);
  const twin = thrown(until(copySnap(c.s), t), c.rd.id);
  assert.deepEqual(twin.checkTrack, k.s.checkTrack);
  for (const mark of [markStudied, markUnwatched]) {
    const h = snap();
    mark(h.s, 20);
    until(h.s, t);
    assert.equal(h.s.checkTrack, undefined);
  }
});
