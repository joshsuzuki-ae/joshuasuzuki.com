// Teammates whose routes finish side by side are set apart at the snap
// (route-order.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command } from "../qb/js/sim/engine.js";
import { ORDER } from "../qb/js/sim/route-order.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";

const knobs = { ...KNOBS, rushTime: 50 };
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function snap(o = {}) {
  const s = createSnap({ seed: 7, knobs, los: 30, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunBunch", concept: "spacing", kill: "verts", coverage: "cover3", auto: true, motion: null, ...o });
  command(s, { type: "snap" });
  return s;
}
const lastLeg = (r) => r.route.run.legs[r.route.run.legs.length - 1];
const endOf = (r) => ({ x: lastLeg(r).bx, y: lastLeg(r).by });

test("two hitches out of a bunch finish apart on every snap", () => {
  for (let seed = 1; seed <= 90; seed++) {
    const s = snap({ seed });
    const d = gap(endOf(s.byId.o_Z), endOf(s.byId.o_H));
    assert.ok(d >= ORDER.spot - 0.05, `seed ${seed}: finish ${d.toFixed(2)} yd apart`);
  }
});

test("a man settling out of a stop drifts away from the teammate beside him", () => {
  for (const seed of [28, 58, 67, 72]) {
    const s = snap({ seed });
    const a = lastLeg(s.byId.o_Z);
    const b = lastLeg(s.byId.o_H);
    assert.ok(a.back && b.back, `seed ${seed}: both settle`);
    assert.ok((a.bx - a.ax) * (a.ax - b.ax) > 0 && (b.bx - b.ax) * (b.ax - a.ax) > 0, `seed ${seed}: they drift apart`);
  }
});

test("finishes on other concepts keep their distance too", () => {
  const plays = [["paBoot", "aceTwins"], ["stick", "gunTrips"], ["yCross", "gunTrey"], ["spacing", "iPro"]];
  for (const [concept, formation] of plays) {
    for (let seed = 1; seed <= 8; seed++) {
      const s = snap({ seed, concept, formation, coverage: seed % 2 ? "cover1" : "cover3", dir: seed % 3 ? 1 : -1 });
      const ends = s.receivers.filter((r) => r.route && r.route.run).map(lastLeg).filter((L) => L.end && L.d0 + L.l <= 42).map((L) => ({ x: L.bx, y: L.by }));
      for (let i = 0; i < ends.length; i++) {
        for (let j = i + 1; j < ends.length; j++) {
          const d = gap(ends[i], ends[j]);
          assert.ok(d >= ORDER.spot - 0.05, `${concept}@${formation} seed ${seed}: finish ${d.toFixed(2)} yd apart`);
        }
      }
    }
  }
});
