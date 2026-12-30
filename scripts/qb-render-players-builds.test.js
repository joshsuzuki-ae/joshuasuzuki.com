"use strict";

// Builds by position (qb/gfx/players/pieces/builds.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const POWER = "builds_power";
const LEAN = { w: 0.93, belly: 0.04, thigh: 0.93 }, LINE = { w: 1.23, belly: 0.85, thigh: 1.32 };
const GROUPS = { EDGE: ["EDGE", "LE"], LB: ["LB", "MIKE"], TE: ["TE", "Y"], RB: ["RB", "RB"], WR: ["WR", "Z"], CB: ["CB", "LCB"], SS: ["S", "SS"], NT: ["DL", "RDT"], DT3: ["DL", "LDT"], OG: ["OL", "LG"] };

let B, L, D, src;
test.before(async () => {
  B = await load("gfx/players/pieces/builds.js");
  L = await load("js/gameday/looks.js");
  D = await load("gfx/players/dress.js");
  const b = fs.readFileSync(path.join(qb, "gfx/players/assets/players.bin"));
  src = await (await load("gfx/players/pack.js")).readPack(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
});

const sample = (g, kind = "lean", n = 120) => Array.from({ length: n }, (_, i) => {
  const b = L.buildOf({ id: `p${i}`, pos: GROUPS[g][0], label: GROUPS[g][1] }, "KC");
  assert.equal(b.group, g);
  return B.shapeOf(kind, b, kind === "lean" ? LEAN : LINE);
});
const mean = (a, k) => a.reduce((s, v) => s + v[k], 0) / a.length;

test("heavier positions take more of the muscular build", () => {
  const p = Object.fromEntries(["WR", "CB", "SS", "RB", "TE", "LB", "EDGE"].map((g) => [g, mean(sample(g), POWER)]));
  assert.equal(p.WR, 0); assert.equal(p.CB, 0);
  assert.ok(p.SS > 0.1 && p.SS < p.RB && p.RB < p.TE && p.TE < p.LB && p.LB < p.EDGE, JSON.stringify(p));
  assert.ok(mean(sample("RB"), "thigh") > mean(sample("TE"), "thigh") + 0.3, "backs carry their weight in the legs");
  assert.ok(mean(sample("NT", "line"), "belly") > mean(sample("DT3", "line"), "belly") + 0.5);
});

test("shapes stay in range and vary inside every group", () => {
  for (const g of Object.keys(GROUPS)) for (const kind of ["lean", "line"]) {
    const a = sample(g, kind);
    for (const s of a) for (const [k, v] of Object.entries(s)) assert.ok(v >= -1 && v <= 1, `${g} ${k} ${v}`);
    if ((kind === "line") === ["NT", "DT3", "OG"].includes(g)) assert.ok(new Set(a.map((s) => s.bulk.toFixed(2))).size > 20, `${g} ${kind} varies`);
  }
  for (const g of ["EDGE", "LB", "TE"]) assert.ok(sample(g).every((s) => s.bulk < 0.98), `${g} bulk is not pinned`);
});

test("a pack without these shapes keeps its own", () => {
  const look = { shape: { bulk: 0.5, belly: 0, thigh: 0.2 } };
  B.default.look(look, { B: { base: LEAN }, head: { drivers: ["none", "bulk"] }, p: { id: "a", pos: "LB" }, uni: {} });
  B.default.look(look, { B: { base: LEAN, builds: "lean" }, head: { drivers: ["none", "bulk"] }, p: { id: "a", pos: "LB" }, uni: {} });
  assert.deepEqual(look.shape, { bulk: 0.5, belly: 0, thigh: 0.2 });
});

test("the packed shapes leave wrists and ankles alone", () => {
  const { head, A } = src;
  const own = Object.entries(head.bodies).filter(([, b]) => b.builds === "lean" || b.builds === "line");
  // A pack built before these shapes has none to check.
  const mine = new Set(["bulk", "belly", "thigh", POWER].map((n) => head.drivers.indexOf(n)));
  const k = head.morphScale / 32767;
  for (const [name, b] of own) {
    const piece = head.pieces[`${name}/body`];
    assert.ok(piece.d.includes(POWER), name);
    let most = 0;
    for (const v of new Set(A.index.subarray(piece.r[0], piece.r[0] + piece.r[1]))) {
      const c = A.info[v * 4 + 3];
      if (!c || c >= 254) continue;
      const y = head.lo[1] + (A.pos[v * 3 + 1] / 65535) * (head.hi[1] - head.lo[1]);
      const bone = head.bones[A.joints[v * 4]].name;
      for (let e = A.morphAt[v]; e < A.morphAt[v] + c; e++) {
        if (!mine.has(A.morph[e * 7 + 3])) continue;
        const d = Math.hypot(A.morph[e * 7], A.morph[e * 7 + 1], A.morph[e * 7 + 2]) * k;
        most = Math.max(most, d);
        if (y < 0.17 || /^(hand|foot)_/.test(bone)) assert.ok(d < 0.002, `${name} moves ${d} at ${bone}`);
      }
    }
    assert.ok(most > 0.02 && most < 0.08, `${name} moves up to ${most}`);
    if (b.builds === "lean") {
      const look = D.lookOf(head, { id: "d_MIKE", pos: "LB", num: 54 }, { team: "KC" });
      if (look.body === name) assert.ok(look.shape[POWER] > 0.4);
    }
  }
});
