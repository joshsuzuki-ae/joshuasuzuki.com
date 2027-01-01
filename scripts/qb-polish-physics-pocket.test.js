// The shaped pocket, rush moves and free-rusher timing (qb/js/sim/pocket.js,
// qb/js/sim/front.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, DT, protectionLook, mikeCandidates } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FORMATIONS, alignFormation } from "../qb/js/sim/offense.js";
import { FIELD_WIDTH, OL_SPACING, LINE_SPLIT } from "../qb/js/sim/field.js";
import { widen, narrow } from "../qb/js/sim/front.js";
import { POCKET, MOVES, shaped } from "../qb/js/sim/pocket.js";
import { angleDiff } from "../qb/js/sim/geom.js";

const pre = (more = {}) => createSnap({ seed: 42, knobs: KNOBS, los: 50, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "verts", kill: "smash", coverage: "cover3", auto: true, ...more });
function snap(more) {
  const s = pre(more);
  command(s, { type: "snap" });
  return s;
}
const live = (s) => s.phase === "live" && !s.tackle && s.t < 12;
function until(s, t, each = () => {}) {
  while (live(s) && s.t < t) {
    step(s);
    each(s);
  }
  return s;
}
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const man = (s, label) => s.offense.find((p) => p.label === label);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const SEEDS = [3, 11, 42, 77, 120, 256];
const COVS = ["cover1", "cover2", "cover3", "cover4", "cover6", "tampa2"];
const each = (fn) => SEEDS.map((seed, i) => fn({ seed, coverage: COVS[i] }));

test("the line stands on measured splits and Playbook keeps its own", () => {
  assert.equal(OL_SPACING, 1.3);
  const width = 4 * LINE_SPLIT;
  assert.ok(width > 5.9 && width < 6.8, `width ${width}`);
  for (const key of Object.keys(FORMATIONS)) {
    for (const dir of [1, -1]) {
      const men = alignFormation(key, dir, 26.6, 50).filter((p) => p.pos !== "QB");
      for (let i = 0; i < men.length; i++) {
        for (let j = i + 1; j < men.length; j++) {
          if (men[i].pos !== "OL" && men[j].pos !== "OL") continue;
          assert.ok(gap(men[i], men[j]) > 1, `${key}: ${men[i].label} on ${men[j].label}`);
        }
      }
    }
  }
  for (let d = -9; d <= 9; d += 0.25) assert.ok(Math.abs(narrow(widen(20 + d, 20), 20) - 20 - d) < 1e-9);
});

test("protection, Mike calls and max protect still hand out blocks", () => {
  for (const formation of ["gunDoubles", "gunTrey", "iPro", "wing12"]) {
    const s = pre({ formation, coverage: "cover1Blitz", protectionCalls: true });
    const look = protectionLook(s);
    assert.ok(look.split("|")[0].split(" ").length >= 4, look);
    const other = mikeCandidates(s).find((d) => d.id !== s.mikeId);
    if (other) {
      assert.ok(command(s, { type: "mike", id: other.id }));
      assert.equal(s.slide, other.x < s.ballX ? -1 : 1);
    }
    const free = protectionLook(s).split("|")[1].split(",").filter(Boolean).length;
    command(s, { type: "maxProtect", on: true });
    assert.ok(protectionLook(s).split("|")[1].split(",").filter(Boolean).length <= free);
    command(s, { type: "snap" });
    const blocked = s.rushers.filter((r) => r.rush.blockerId);
    until(s, 3);
    for (const r of blocked) assert.ok(s.blocks.some((b) => b.on === r.id) || r.rush.phase === "free", `${formation}: ${r.id} never met his blocker`);
  }
});

test("the pocket keeps its measured shape", () => {
  const rows = each((o) => {
    const s = until(snap(o), 2);
    const lt = man(s, "LT");
    const rt = man(s, "RT");
    return { w: rt.x - lt.x, t: s.los - (lt.y + rt.y) / 2, i: mean(["LG", "C", "RG"].map((l) => s.los - man(s, l).y)) };
  });
  const w = mean(rows.map((r) => r.w));
  const t = mean(rows.map((r) => r.t));
  const i = mean(rows.map((r) => r.i));
  assert.ok(w > 5.8 && w < 8, `width at 2 s ${w}`);
  assert.ok(t > 4.8 && t < 7, `tackle depth at 2 s ${t}`);
  assert.ok(i > 3.2 && i < 5.6 && i < t, `interior depth at 2 s ${i}`);
});

test("a short drop keeps room in front and tackles on the arc", () => {
  const rows = each((o) => {
    const s = until(snap({ ...o, concept: "mesh" }), 2);
    const i = Math.max(...["LG", "C", "RG"].map((l) => s.los - man(s, l).y));
    const room = s.los - s.qb.y - i;
    until(s, 2.5);
    return { room, t: s.los - (man(s, "LT").y + man(s, "RT").y) / 2, depth: s.drop.setDepth };
  });
  assert.ok(mean(rows.map((r) => r.room)) > 2.2);
  const t = mean(rows.map((r) => r.t));
  const depth = mean(rows.map((r) => r.depth));
  assert.ok(t > depth - 1.8 && t < depth + 0.3, `tackles ${t} on a ${depth} yd drop`);
});

test("a held ball gives time for the progression and then ends in a sack", () => {
  each((o) => {
    const s = snap(o);
    until(s, s.lastBeat);
    if (!s.rushers.some((r) => !r.rush.blockerId)) assert.ok(live(s), "sacked before the last beat");
    until(s, 12);
    assert.ok(s.tackle || s.result?.kind === "sack", "never sacked");
    assert.ok(s.t - s.drop.setTime < 6.5 && s.t - s.lastBeat < 4.5, `sacked ${s.t - s.lastBeat} s after the last beat`);
  });
});

test("a free rusher arrives after a hot throw and before a long one", () => {
  let seen = 0;
  for (const concept of ["verts", "smash", "mesh", "dagger"]) {
    for (const seed of [5, 42]) {
      const s = until(snap({ concept, seed, coverage: "cover0" }), 12);
      if (!s.rushers.some((r) => !r.rush.blockerId)) continue;
      seen++;
      const after = s.t - s.drop.setTime;
      assert.ok(after > 0.6 && after < 2.2, `${concept}: sacked ${after} s after the set`);
    }
  }
  assert.ok(seen >= 4, `only ${seen} free rushers`);
});

test("wins build on the hip and are recorded", () => {
  let wins = 0;
  let doubles = 0;
  each((o) => {
    const s = snap(o);
    for (const r of s.rushers) {
      assert.ok(MOVES[r.rush.move], r.rush.move);
      assert.ok(r.rush.winSide === 1 || r.rush.winSide === -1);
    }
    const was = {};
    until(s, 12, () => {
      for (const r of s.rushers) {
        const rs = r.rush;
        if (rs.phase === "engaged") {
          assert.ok(gap(r, s.qb) > 1.2, "held rusher in the quarterback's lap");
          if (rs.edge && s.t > s.drop.setTime) assert.ok(Math.abs(r.x - s.pocket.x) > 2.2, "held edge rusher inside the launch point");
          was[r.id] = { at: rs.shedAt, hip: rs.hip };
          if (rs.engagedT > 0.4) assert.ok(Math.abs(angleDiff(r.facing, Math.atan2(s.qb.y - r.y, s.qb.x - r.x))) < 1.2, "held rusher faces away");
        } else if (rs.phase === "free" && was[r.id]) {
          wins++;
          assert.ok(was[r.id].hip > 0.8, `hip ${was[r.id].hip}`);
          assert.ok(Math.abs(was[r.id].at - rs.shedAt) < 0.1);
          assert.ok(Math.hypot(r.vx, r.vy) > 0.5, "leaves the block standing");
          assert.equal(r.faceTarget, null);
          delete was[r.id];
        }
      }
    });
    for (const b of s.blocks) {
      assert.ok(s.byId[b.by] && s.byId[b.on]);
      assert.ok(b.t1 === null || b.t1 >= b.t0);
      if (b.kind === "double") doubles++;
    }
  });
  assert.ok(wins >= SEEDS.length);
  assert.ok(doubles > 0, "no double teams");
});

test("the move shapes the path", () => {
  const path = (move) => {
    const s = snap();
    const r = s.rushers.find((d) => d.rush.edge && d.rush.side === 1);
    r.rush.move = move;
    r.rush.winSide = move === "inside" ? -1 : 1;
    until(s, 1.5);
    r.rush.winT = r.rush.engagedT + 1;
    until(s, 2.45);
    const b = s.byId[r.rush.blockerId];
    return { depth: s.los - b.y, off: r.x - b.x };
  };
  const speed = path("speed");
  const inside = path("inside");
  assert.ok(speed.depth > inside.depth + 0.2, `${speed.depth} vs ${inside.depth}`);
  assert.ok(speed.off > 0.3 && inside.off < 0.1, `${speed.off} vs ${inside.off}`);
});

test("a winner squares up to a quarterback in the pocket", () => {
  for (const move of ["power", "swim", "inside", "speed"]) {
    for (const edge of [false, true]) {
      const s = snap();
      const r = s.rushers.find((d) => d.rush.edge === edge && d.rush.blockerId);
      r.rush.move = move;
      r.rush.winSide = move === "inside" ? -r.rush.side : r.rush.side;
      until(s, s.drop.setTime);
      for (const o of s.rushers) o.rush.winT = o === r ? o.rush.engagedT + 0.8 : 99;
      let behind = 0;
      until(s, 12, () => (behind = Math.max(behind, s.qb.y - r.y)));
      assert.equal(s.tackle?.by, r.id, `${move} ${r.id}`);
      assert.ok(behind < (edge ? 1.2 : 0.6), `${move} by ${r.id} swung ${behind} yd behind`);
    }
  }
});

test("blockers move without jumps", () => {
  const s = snap({ coverage: "cover1Blitz" });
  const was = new Map();
  until(s, 12, () => {
    for (const b of s.blockers) {
      const w = was.get(b.id);
      if (w) assert.ok(Math.hypot(b.x - w[0], b.y - w[1]) / DT < 9, `${b.label} jumped at ${s.t}`);
      was.set(b.id, [b.x, b.y]);
    }
  });
});

test("a quarterback rolling out is not sacked by a blocked rusher", () => {
  const ways = [
    [{ scramble: true }, (d) => ({ type: "escape", dir: d })],
    [{ scramble: true, freeScramble: true }, (d) => ({ type: "move", x: d, y: 0, manual: true })],
  ];
  for (const [opts, cmd] of ways) {
    const lasted = each((o) => {
      const s = snap({ ...o, ...opts });
      until(s, s.drop.setTime + 0.3);
      const t0 = s.t;
      command(s, cmd(o.seed % 2 ? 1 : -1));
      until(s, t0 + 4);
      if (s.tackle) assert.notEqual(s.byId[s.tackle.by].rush?.phase, "engaged");
      return s.t - t0;
    });
    assert.ok(mean(lasted) > 1.3, `lasted ${mean(lasted)}`);
  }
});

test("climbing up into the line buys no time", () => {
  const lasted = (climbs) =>
    mean(
      each((o) => {
        const s = snap({ ...o, scramble: true });
        for (let k = 0; k < climbs; k++) {
          until(s, s.drop.setTime + 0.3 + k * 0.7);
          command(s, { type: "climb" });
        }
        until(s, 12);
        return s.t - s.drop.setTime;
      }),
    );
  assert.ok(lasted(3) < lasted(0));
});

test("the end who bites on a boot's fake comes back without swinging behind the quarterback", () => {
  each((o) => {
    const s = snap({ ...o, formation: "aceTwins", concept: "paBoot" });
    const r = s.rushers.find((d) => d.rush.contain || d.rush.chaseFake);
    assert.ok(r);
    Object.assign(r.rush, { contain: false, chaseFake: true });
    s.containId = null;
    let behind = 0;
    until(s, 12, () => (behind = Math.max(behind, s.qb.y - r.y)));
    assert.ok(behind < 1.5 || r.missed, `${behind} yd behind`);
    assert.ok(s.tackle || s.result?.kind === "sack");
  });
});

test("screens keep the earlier pocket and the same seed plays the same", () => {
  const s = snap({ concept: "rbScreen", formation: "gunDoubles" });
  assert.equal(shaped(s), false);
  assert.equal(shaped({ pocket: {}, screen: { option: true } }), true);
  const run = () => {
    const a = until(snap({ seed: 9, coverage: "cover1Dog" }), 12);
    return JSON.stringify([a.t, a.blocks, a.rushers.map((r) => [r.x, r.y, r.rush.move])]);
  };
  assert.equal(run(), run());
  assert.ok(POCKET.freeDue > 0.5);
});

test("a quarterback running through his line doesn't fling blockers round their rushers", () => {
  const ways = [
    [{ scramble: true }, (d) => ({ type: "escape", dir: d }), { type: "run" }],
    [{ scramble: true }, () => ({ type: "run" })],
    [{ scramble: true, freeScramble: true }, (d) => ({ type: "move", x: d, y: 0, manual: true })],
  ];
  for (const [opts, cmd, then] of ways) {
    each((o) => {
      const s = snap({ ...o, ...opts, formation: "gunTrips" });
      until(s, s.drop.setTime);
      const t0 = s.t;
      command(s, cmd(o.seed % 2 ? 1 : -1));
      let ran = !then;
      const seen = {};
      until(s, t0 + 3, () => {
        if (!ran && s.t >= t0 + 0.4) ran = command(s, then);
        for (const r of s.rushers) {
          const b = s.byId[r.rush.blockerId];
          if (!b || r.rush.phase !== "engaged") continue;
          const h = (seen[r.id] ||= []);
          h.push(Math.atan2(b.y - r.y, b.x - r.x));
          if (h.length > 12) assert.ok(Math.abs(angleDiff(h[h.length - 13], h[h.length - 1])) / 0.2 < 9, `${b.label} swung round ${r.id} at ${s.t}`);
          if (!opts.freeScramble) assert.ok(Math.hypot(b.vx - r.vx, b.vy - r.vy) < 4.5, `${b.label} flung off ${r.id} at ${s.t}`);
        }
      });
    });
  }
});

test("a blitzer met head on doesn't run through his blocker", () => {
  let met = 0;
  for (const seed of SEEDS) {
    const s = snap({ seed, formation: "iPro", coverage: "fireZone" });
    until(s, 3.5, () => {
      for (const r of s.rushers) {
        if (r.pos === "DL" || r.pos === "EDGE" || r.rush.phase !== "engaged") continue;
        met++;
        assert.ok(gap(r, s.byId[r.rush.blockerId]) > 0.4, `${r.id} inside his blocker at ${s.t}`);
      }
    });
  }
  assert.ok(met > 0);
});

test("blockers and rushers keep out of each other's way", () => {
  let backs = 0;
  let worst = 0;
  let where = "";
  const plays = ["gunFlex12", "gunTrips", "gunDoubles", "ucDoubles", "gunTrey"].flatMap((f, i) => [
    [f, "yCross", "cover1Dog", SEEDS[i]],
    [f, "dagger", i % 2 ? "fireZone" : "cover0", SEEDS[i + 1]],
  ]);
  for (const [formation, concept, coverage, seed] of plays) {
    const s = snap({ formation, concept, coverage, seed });
    backs += s.blockers.filter((b) => b.block && b.block.role === "back").length;
    const men = [...s.blockers.filter((b) => b.block), ...s.rushers];
    const under = new Map();
    until(s, 6, () => {
      for (let i = 0; i < men.length; i++) {
        for (let j = i + 1; j < men.length; j++) {
          if (gap(men[i], men[j]) >= 0.4) continue;
          const key = i * 100 + j;
          const t = (under.get(key) || 0) + DT;
          under.set(key, t);
          if (t > worst) {
            worst = t;
            where = `${men[i].id} and ${men[j].id} on ${concept} against ${coverage}`;
          }
        }
      }
    });
  }
  assert.ok(backs >= 4, `only ${backs} backs kept in`);
  assert.ok(worst < 0.5, `${where} share a spot for ${worst} s`);
});

test("the front keeps working on a held ball and pressure comes soon after the rhythm", () => {
  const rows = [];
  for (let seed = 1; rows.length < 8 && seed < 40; seed++) {
    const s = snap({ seed, coverage: COVS[seed % COVS.length] });
    if (s.rushers.some((r) => !r.rush.blockerId)) continue;
    const sum = s.rushers.map(() => 0);
    let n = 0;
    let hurry = null;
    let threat = 0;
    until(s, 12, () => {
      if (s.t >= 2.5 && s.t < 3.5) {
        n++;
        s.rushers.forEach((r, i) => (sum[i] += Math.hypot(r.vx, r.vy)));
      }
      if (hurry === null && s.pressure.level === "hurried") hurry = s.t - s.lastBeat;
      for (const r of s.rushers) if (r.rush.phase === "engaged" && r.rush.hip === 0) threat = Math.max(threat, r.rush.threat);
    });
    rows.push({ top: Math.max(...sum) / n, hurry, threat, sack: (s.tackle ? s.tackle.t0 : s.t) - s.lastBeat });
  }
  assert.equal(rows.length, 8);
  assert.ok(rows.filter((l) => l.top > 1.2).length >= 6, `fastest rushers ${rows.map((l) => l.top.toFixed(2))}`);
  for (const l of rows) {
    assert.ok(l.threat > 0.2, "no ground gained before the win");
    assert.ok(l.hurry > 0.4 && l.sack > 0.8, `hurried ${l.hurry}, sacked ${l.sack} s after the last beat`);
  }
  const hurry = mean(rows.map((l) => l.hurry));
  assert.ok(hurry < 0.9, `hurried ${hurry} s after the last beat`);
});

test("the center waits for a quarterback under him and a late rusher goes round him", () => {
  for (const seed of SEEDS) {
    const s = snap({ seed, formation: "ucDoubles", coverage: "cover1Dog" });
    const c = man(s, "C");
    until(s, 1.2, () => assert.ok(gap(c, s.qb) > 0.4, `center ${gap(c, s.qb)} yd from the quarterback at ${s.t}`));
  }
  let seen = 0;
  for (let seed = 1; seen < 6 && seed < 40; seed++) {
    const s = snap({ seed, concept: "mesh", coverage: "cover0" });
    const r = s.rushers.find((d) => !d.rush.blockerId);
    if (!r) continue;
    while (live(s) && gap(r, s.qb) > 3) step(s);
    if (!live(s) || !command(s, { type: "throw", id: s.reads[0].id, throwType: "bullet" })) continue;
    let least = 9;
    for (let i = 0; i < 240 && (s.phase === "live" || s.phase === "air") && !s.tackle; i++) {
      step(s);
      if (s.phase === "air") least = Math.min(least, gap(r, s.qb));
    }
    if (least === 9) continue;
    seen++;
    assert.ok(least > 0.35, `${r.id} ran ${least} yd from the quarterback after the throw`);
  }
  assert.ok(seen >= 4, `only ${seen} throws in front of a free rusher`);
});
