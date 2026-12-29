// Records real engagements, tackles and sacks from the simulation. Reads
// only; the simulation is untouched.
//   node qb/gfx/explore/contact/tools/record.mjs out.json [days]
import fs from "node:fs";
import { DT, command, step, createSnap, autoThrowType } from "../../../../js/sim/engine.js";
import { KNOBS } from "../../../../js/sim/knobs.js";
import { createGame, snapSetup } from "../../../../js/sim/game.js";
import { buildOf, findBlocks, findTackle } from "../sim-adapter.js";

const dir = new URL("../../../../data/first-snaps/", import.meta.url);
const days = Number(process.argv[3] || 3);
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const row = (p) => [r4(p.x), r4(p.y), r4(p.vx || 0), r4(p.vy || 0), r4(p.facing)];
const out = { blocks: [], tackles: [] };

for (const file of fs.readdirSync(dir).sort().slice(0, days)) {
  const date = file.replace(".json", "");
  const books = JSON.parse(fs.readFileSync(new URL(file, dir))).books;
  for (const name of Object.keys(books)) {
    const book = books[name];
    const game = createGame("daily", KNOBS, { dateKey: date, prebuilt: book, playbook: name });
    book.scenarios.forEach((sc, si) => {
      for (const mode of ["throw", "hold"]) {
        const s = createSnap({ ...snapSetup(game, sc), playClock: 20 });
        s.analysis = sc.analysis;
        command(s, { type: "set" });
        const reads = sc.analysis.reads || [];
        const read = reads.find((r) => r.id === sc.analysis.bestId) || reads[0];
        let wait = 0, thrown = false;
        const hist = new Map(), open = new Map();
        const key = `${date}/${name}/${si}/${mode}`;
        const close = (k) => {
          const b = open.get(k);
          open.delete(k);
          if (b.a.length > 45 && mode === "hold") {
            const d = s.byId[b.ids[1]];
            b.end = d.rush && d.rush.phase === "free" && d.rush.engagedT >= d.rush.winT ? "shed" : "release";
            const ha = hist.get(b.ids[0]), hb = hist.get(b.ids[1]);
            b.lead = { a: ha.slice(-b.a.length - 1 - 60, -b.a.length - 1), b: hb.slice(-b.b.length - 1 - 60, -b.b.length - 1) };
            b.tailFrom = ha.length - 1;
            out.blocks.push(b);
          }
        };
        for (let i = 0; i < 60 * 25 && s.phase !== "dead"; i++) {
          if (s.phase === "presnap") {
            const before = wait;
            wait += DT;
            if (wait >= 2 && Math.floor((wait - 2) / 0.45) !== Math.floor((before - 2) / 0.45)) command(s, { type: "hut" });
          } else if (mode === "throw" && read && !thrown && s.phase === "live" && s.t >= read.idealT - 1e-6) {
            thrown = true;
            command(s, { type: "throw", id: read.id, throwType: autoThrowType(s, s.byId[read.id]) });
          }
          step(s);
          if (s.phase === "presnap") continue;
          for (const p of [...s.offense, ...s.defense]) {
            if (!hist.has(p.id)) hist.set(p.id, []);
            hist.get(p.id).push(row(p));
          }
          const now = new Set();
          if (s.phase !== "dead") for (const { a, b } of findBlocks(s)) {
            const k = a.id + "|" + b.id;
            now.add(k);
            if (!open.has(k)) open.set(k, { key: key + "/" + k, ids: [a.id, b.id], builds: [buildOf(a), buildOf(b)], t0: r4(s.t), edge: !!(b.rush && b.rush.edge), a: [], b: [] });
            open.get(k).a.push(row(a));
            open.get(k).b.push(row(b));
          }
          for (const k of [...open.keys()]) if (!now.has(k)) close(k);
        }
        for (const b of out.blocks) if (b.tailFrom !== undefined) {
          b.tail = { a: hist.get(b.ids[0]).slice(b.tailFrom, b.tailFrom + 60), b: hist.get(b.ids[1]).slice(b.tailFrom, b.tailFrom + 60) };
          delete b.tailFrom;
        }
        const t = s.phase === "dead" && findTackle(s);
        if (t) out.tackles.push({ key, kind: t.kind, ids: [t.a.id, t.b.id], builds: [buildOf(t.a), buildOf(t.b)], a: hist.get(t.a.id).slice(-61), b: hist.get(t.b.id).slice(-61) });
      }
    });
  }
}
fs.writeFileSync(process.argv[2], JSON.stringify(out));
console.log(out.blocks.length, "blocks", out.tackles.length, "tackles");
