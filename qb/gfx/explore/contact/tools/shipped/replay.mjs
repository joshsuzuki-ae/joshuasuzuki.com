// Re-simulates a recorded snap exactly as tools/record.mjs played it, and
// finds where each recording sits in that replay.
import fs from "node:fs";
import assert from "node:assert/strict";
import { DT, command, step, createSnap, autoThrowType } from "../../../../../js/sim/engine.js";
import { KNOBS } from "../../../../../js/sim/knobs.js";
import { createGame, snapSetup } from "../../../../../js/sim/game.js";

export { DT };
const dir = new URL("../../../../../data/first-snaps/", import.meta.url);
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const row = (p) => [r4(p.x), r4(p.y), r4(p.vx || 0), r4(p.vy || 0), r4(p.facing)];
// The checked-in recordings were rounded again, to three decimals.
function tolerance(recs) {
  let dp = 0;
  for (const r of recs) for (const v of r.a) for (const x of v) dp = Math.max(dp, (String(x).split(".")[1] || "").length);
  return dp >= 4 ? 0 : 0.51 * 10 ** -Math.max(dp, 3);
}

const days = new Map();
// "2027-01-03/reid/0/throw", with "/o_C|d_MIKE" after it for a block.
export const snapKey = (key) => key.split("/").slice(0, 4).join("/");

// The same engagements record.mjs took, kept here so this tool does not
// follow later edits to sim-adapter.js.
function blocksNow(s) {
  const out = [], used = new Set();
  if (s.phase !== "live" && s.phase !== "air" && s.phase !== "yac") return out;
  const add = (a, b) => {
    if (!a || !b || used.has(a.id) || used.has(b.id)) return;
    used.add(a.id); used.add(b.id);
    out.push(`${a.id}|${b.id}`);
  };
  for (const b of s.defense) {
    const r = b.rush;
    if (r && r.phase === "engaged" && r.blockerId) {
      const a = s.byId[r.blockerId];
      if (a && a.block && a.block.engaged) add(a, b);
    }
  }
  for (const a of s.offense) if (a.screenBlock && a.screenBlock.engaged) add(a, s.byId[a.screenBlock.engaged]);
  return out;
}

export function createReplay(key) {
  const [date, name, idx, mode] = key.split("/");
  assert(mode === "throw" || mode === "hold", `${key}: not a record.mjs key`);
  if (!days.has(date)) days.set(date, fs.readFileSync(new URL(`${date}.json`, dir), "utf8"));
  const book = JSON.parse(days.get(date)).books[name];
  assert(book && book.scenarios[+idx], `${key}: no such snap`);
  const game = createGame("daily", KNOBS, { dateKey: date, prebuilt: book, playbook: name });
  const sc = book.scenarios[+idx];
  const s = createSnap({ ...snapSetup(game, sc), playClock: 20 });
  s.analysis = sc.analysis;
  command(s, { type: "set" });
  const reads = sc.analysis.reads || [];
  const read = reads.find((r) => r.id === sc.analysis.bestId) || reads[0];
  let wait = 0, thrown = false, i = 0;
  return {
    s, game, book: name,
    get done() { return i >= 60 * 25 || s.phase === "dead"; },
    // One turn of record.mjs's loop.
    step() {
      i++;
      if (s.phase === "presnap") {
        const before = wait;
        wait += DT;
        if (wait >= 2 && Math.floor((wait - 2) / 0.45) !== Math.floor((before - 2) / 0.45)) command(s, { type: "hut" });
      } else if (mode === "throw" && read && !thrown && s.phase === "live" && s.t >= read.idealT - 1e-6) {
        thrown = true;
        command(s, { type: "throw", id: read.id, throwType: autoThrowType(s, s.byId[read.id]) });
      }
      step(s);
    },
  };
}

// Plays the snap without drawing, asserts every recorded sample is what the
// simulation gives, and returns for each recording the index (in steps since
// the snap) of its first recorded sample.
export function locate(key, recs) {
  const R = createReplay(key), s = R.s;
  const ids = new Set(recs.flatMap((r) => r.ids));
  for (const id of ids) assert(s.byId[id], `${key}: no player ${id}`);
  const hist = new Map([...ids].map((id) => [id, []])), spans = [], open = new Map();
  while (!R.done) {
    R.step();
    if (s.phase === "presnap") continue;
    for (const id of ids) hist.get(id).push(row(s.byId[id]));
    const n = hist.values().next().value.length - 1;
    const now = new Set(s.phase !== "dead" ? blocksNow(s) : []);
    for (const k of now) if (!open.has(k)) open.set(k, { k, from: n, t0: r4(s.t) });
    for (const [k, o] of open) if (!now.has(k)) { open.delete(k); spans.push({ ...o, len: n - o.from }); }
  }
  const total = hist.values().next().value.length;
  const tol = tolerance(recs), near = (a, b) => Math.abs(a - b) <= tol;
  const same = (a, b) => a.length === b.length && a.every((v, i) => near(v, b[i]));
  const check = (r, rows, id, from, what) => {
    const h = hist.get(id);
    samples += rows.length;
    rows.forEach((v, j) => {
      const got = h[from + j];
      if (!got || !same(v, got)) assert.fail(`${r.key}: replayed ${what} of ${id} differs at sample ${j}: recorded ${v}, replayed ${got}`);
    });
  };
  const at = new Map();
  let samples = 0;
  for (const r of recs) {
    if (!r.lead) {
      assert.equal(s.phase, "dead", `${r.key}: the replay did not reach the whistle`);
      assert.equal(s.result.kind === "sack" ? "sack" : "tackle", r.kind, `${r.key}: the replay ended in ${s.result.kind}`);
      const from = total - r.a.length;
      check(r, r.a, r.ids[0], from, "path"); check(r, r.b, r.ids[1], from, "path");
      at.set(r, from);
      continue;
    }
    const span = spans.find((o) => o.k === r.ids.join("|") && near(o.t0, r.t0) && o.len === r.a.length);
    assert(span, `${r.key}: the replay has no such block`);
    for (const [k, w] of ["a", "b"].entries()) {
      check(r, r[w], r.ids[k], span.from, "path");
      check(r, r.lead[w], r.ids[k], span.from - r.lead[w].length, "lead");
      check(r, r.tail[w], r.ids[k], span.from + span.len, "tail");
    }
    at.set(r, span.from);
  }
  return { at, total, samples };
}

// Lines a scenario from fromRecording() up with its recording: returns the
// replay index of scenario frame 0.
export function align(sc, r, from) {
  // Blocks' recorded samples begin at sc.start; tackles end there.
  const off = r.lead ? from - sc.start : from + r.a.length - 1 - sc.start;
  const first = r.lead ? r.a[0] : r.a[r.a.length - 1], m = sc.a[sc.start];
  assert(first[0] === m.x && first[1] === m.y, `${r.key}: fromRecording() no longer starts contact where this tool expects`);
  return off;
}
