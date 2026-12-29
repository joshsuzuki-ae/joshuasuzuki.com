// Drives the director from a live snap at an uneven frame rate and checks
// that the simulation ends exactly as it does without it.
//   node qb/gfx/explore/contact/tools/live.mjs [approach]
import fs from "node:fs";
import assert from "node:assert/strict";
import { clips as load } from "./load.mjs";
import { DT, command, step, createSnap, autoThrowType } from "../../../../js/sim/engine.js";
import { KNOBS } from "../../../../js/sim/knobs.js";
import { createGame, snapSetup } from "../../../../js/sim/game.js";
import { createDirector } from "../director.js";
import { createLoco } from "../loco.js";
import { buildOf } from "../sim-adapter.js";
import { APPROACHES, DEFAULT, init } from "../approaches/index.js";

const clips = await load();
if (init) await init();
const approach = APPROACHES[process.argv[2] || DEFAULT];
const date = "2027-01-01", book = JSON.parse(fs.readFileSync(new URL(`../../../../data/first-snaps/${date}.json`, import.meta.url))).books.shanahan;

function snap(withContact, mode) {
  const game = createGame("daily", KNOBS, { dateKey: date, prebuilt: book, playbook: "shanahan" }), sc = book.scenarios[0];
  const s = createSnap({ ...snapSetup(game, sc), playClock: 20 });
  s.analysis = sc.analysis; command(s, { type: "set" });
  const reads = sc.analysis.reads || [], read = reads.find((r) => r.id === sc.analysis.bestId) || reads[0];
  const men = new Map([...s.offense, ...s.defense].map((p) => [p.id, createLoco(clips, buildOf(p))]));
  const dir = withContact && createDirector(approach, { clips });
  let wait = 0, thrown = false, most = 0, dead = 0, ms = 0, n = 0, acc = 0, steps = 0, carrierDown = null;
  const kinds = new Set();
  while (dead < 2.5 && steps < 60 * 30) {
    const dt = [1 / 60, 1 / 50, 1 / 120][n++ % 3];
    for (acc += dt; acc >= DT; acc -= DT) {
      if (s.phase === "dead") { dead += DT; continue; }
      if (s.phase === "presnap") { const b = wait; wait += DT; if (wait >= 2 && Math.floor((wait - 2) / 0.45) !== Math.floor((b - 2) / 0.45)) command(s, { type: "hut" }); }
      else if (mode === "throw" && read && !thrown && s.phase === "live" && s.t >= read.idealT - 1e-6) { thrown = true; command(s, { type: "throw", id: read.id, throwType: autoThrowType(s, s.byId[read.id]) }); }
      step(s); steps++;
    }
    if (!dir || s.phase === "presnap") continue;
    const poseOf = (id) => { const p = s.byId[id]; return men.get(id).update({ x: p.x, y: p.y, vx: p.vx || 0, vy: p.vy || 0, yaw: p.facing }, dt); };
    const t0 = performance.now();
    const shown = dir.update(dt, s, poseOf);
    ms = Math.max(ms, performance.now() - t0);
    most = Math.max(most, dir.pairs.size);
    for (const P of shown.values()) assert(P.p.every((v) => v.every(Number.isFinite)));
    for (const o of dir.pairs.values()) { kinds.add(o.kind); if (o.kind !== "block") carrierDown = o.c.poses[0].p[1][2]; }
  }
  if (dir) { console.log({ mode, result: s.result && s.result.kind, kinds: [...kinds], mostPairs: most, worstFrameMs: +ms.toFixed(1), carrierHips: carrierDown && +carrierDown.toFixed(2) }); dir.reset(); }
  return JSON.stringify([s.result, [...s.offense, ...s.defense].map((p) => [p.x, p.y])]);
}
for (const mode of ["hold", "throw"]) assert.equal(snap(true, mode), snap(false, mode));
console.log("simulation unchanged");
