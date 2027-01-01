// What the simulation says about one pass-protection rep. Read only.
// Fields a snap lacks come back as null, so that the rep can choose for
// itself.
import { blockAt, replayed } from "../../../sim-read.js";
import { hash } from "../../math.js";
import { POCKET } from "../../../../../js/sim/pocket.js";
import { hypot2 } from "../../../../../js/gameday/hypot.js";

export const RUSHES = ["speed", "power", "inside", "swim"];
const ALIAS = { bull: "power", counter: "inside", spin: "inside", rip: "speed", edge: "speed", longarm: "power" };

const stateOf = (spec) => (spec.sim && spec.sim.state ? spec.sim.state() : null);

// The record of this pair's block at the moment shown, if there is one.
function recordOf(s, a, b) {
  const L = s.blocks;
  if (!Array.isArray(L) || !L.length) return null;
  const t = s.t;
  for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if (r && r.by === a.id && r.on === b.id && t >= r.t0 - 0.1 && (r.t1 == null || t <= r.t1 + 0.05)) return r;
  }
  const r = blockAt(s, a.id, t);
  return r && (r.on == null || r.on === b.id) ? r : null;
}

// Whether this pair is a rep of pass protection. Run blocks, blocks on a
// screen and blocks for a ball carrier are not.
export function isPassRep(spec) {
  if (spec.run) return false;
  if (!spec.sim) return true;
  const s = stateOf(spec), { a, b } = spec.sim;
  if (!s || !a || !b) return true;
  if (!b.rush) return false;
  const rec = recordOf(s, a, b), kind = rec && rec.kind;
  if (kind === "pass") return true;
  if (kind && kind !== "double") return false;
  if (a.screenBlock && a.screenBlock.engaged) return false;
  if (b.rush.blockerId !== a.id) return false;
  const d = s.drop;
  if (s.run || (d && (d.run || d.option || d.shovel)) || (!replayed(s) && s.runBlocking)) return false;
  return s.phase !== "yac";
}

const nameOf = (m) => {
  m = typeof m === "string" ? m.toLowerCase() : "";
  return RUSHES.includes(m) ? m : ALIAS[m] || null;
};
export const rushOf = (r) => nameOf(r && r.move);
// `d.rush.winSide` is +1 or -1 along world x.
const sideOf = (r) => (r && Number.isFinite(r.winSide) && r.winSide !== 0 ? Math.sign(r.winSide) : 0);
const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
// How long an ordinary rep holds on the measured clock.
const USUAL = 2.7 * POCKET.hold + POCKET.holdAdd;

// A reader for one rep.
export function createReader(spec) {
  const sim = spec.sim, a = sim && sim.a, b = sim && sim.b, scale = (sim && sim.scale) || 1;
  const rush = () => (b && b.rush) || null;
  const s0 = a && b ? stateOf(spec) : null;
  const rec = s0 ? recordOf(s0, a, b) : null;
  const r0 = rush();
  const kept = !!r0 && "shedAt" in r0;
  let seenAt = null, seenT = 0, creep = 0, was = Infinity, told = sideOf(rec) || sideOf(r0), odds = 0.5;
  const way = [0, 0, 0], aim = [0, 0, 0];
  const snap = s0 ? `${s0.setup ? s0.setup.seed : ""}|${s0.los}|${s0.togo}` : "";
  // His place among the rushers of the snap, the same however it is drawn.
  let nth = -1, all = -1;
  if (s0 && Array.isArray(s0.defense) && r0) {
    nth = all = 0;
    for (const d of s0.defense) {
      if (d === b) break;
      if (!d.rush) continue;
      all++;
      if (!!d.rush.edge === !!r0.edge) nth++;
    }
  }
  // When he is due to come free. A replay keeps only the last time, which
  // belongs to this rep if the rep ended then.
  function shedAt(s, r) {
    if (rec && Number.isFinite(rec.shedAt)) return rec.shedAt;
    const at = r.shedAt;
    if (!Number.isFinite(at)) return null;
    if (replayed(s) && rec && (rec.t1 == null || Math.abs(rec.t1 - at) > 0.1)) return null;
    return at;
  }

  return {
    // A seed and a turn in the deal that do not hang on the frame rate.
    seed: s0 ? hash(`${snap}|${a.id}|${b.id}`) : spec.seed,
    deal: nth >= 0 ? { n: all, r: nth, o: hash(snap) & 0xffff } : spec.deal,
    rush: () => nameOf(rec && rec.move) || rushOf(rush()),
    // Whether the blocker is a tackle, who meets rushers off to one side.
    wide: !!a && (a.label === "LT" || a.label === "RT"),
    // Seconds since the rep began, where the simulation keeps it.
    age() {
      const s = stateOf(spec);
      return rec && s && Number.isFinite(rec.t0) ? Math.max(0, s.t - rec.t0) : 0;
    },
    // Seconds until he comes free, or Infinity.
    due() {
      const s = stateOf(spec), r = rush();
      let due = Infinity;
      if (s && r && kept) {
        const at = shedAt(s, r);
        if (s.phase === "live" && at !== null && at - s.t > -0.5) {
          // A time that keeps coming nearer arrives sooner than it says.
          if (seenAt !== null && s.t > seenT + 1e-4) { const c = Math.min(1, Math.max(0, (seenAt - at) / (s.t - seenT))); creep += (c - creep) * Math.min(1, (s.t - seenT) * 8); }
          if (seenAt === null || s.t > seenT + 1e-4) { seenAt = at; seenT = s.t; }
          due = Math.max(0, at - s.t) / (1 + creep);
        }
      } else {
        const d = spec.shedIn ? spec.shedIn() : Infinity;
        due = Number.isFinite(d) ? Math.max(0, d) : Infinity;
      }
      if (Number.isFinite(due)) was = due; else if (s && s.phase === "live" && r && r.phase === "engaged") was = Infinity;
      return due;
    },
    // How far the rusher is winning, 0..1. A quick win shows from the
    // start and any win shows as it comes due.
    odds(due) {
      if (!kept) return spec.odds ? spec.odds() : 0.5;
      const s = stateOf(spec);
      if (!s || s.phase !== "live") return odds;
      if (!Number.isFinite(due)) return (odds = 0.2);
      const age = rec && Number.isFinite(rec.t0) ? Math.max(0, s.t - rec.t0) : 0;
      const base = Math.min(0.8, Math.max(0.2, 0.5 + (USUAL - (age + due)) * 0.35));
      return (odds = base + (1 - base) * sat(1 - (due - 0.4) / 1.6));
    },
    // Whether a rep that has just ended was won, where the caller did not say so.
    won() {
      const s = stateOf(spec), r = rush();
      if (!s || !r || !kept || s.phase !== "live" || r.phase === "engaged" || b.down > 0) return false;
      return was < 0.35;
    },
    // The world direction the rusher means to go round in, or null.
    way() {
      const s = stateOf(spec), w = sideOf(rec) || sideOf(rush()) || told;
      if (w) told = w;
      if (s && w) {
        // Across his way to the quarterback, as the drawing underneath has
        // it (shedOf in gameday/motion.js). Level with him, the deep side.
        const q = s.qb || a, dx = q.x - b.x, dy = q.y - b.y, l = hypot2(dx, dy);
        if (l > 1e-3) { const k = (-dy * w - 0.7 * dx) / l > 0 ? 1 : -1; way[0] = (-dy / l) * k; way[1] = (dx / l) * k; return way; }
      }
      return (spec.byWay && spec.byWay()) || null;
    },
    // Whether the simulation itself takes him round that way.
    told: () => !!(sideOf(rec) || sideOf(rush()) || told),
    // The quarterback, in the pair's yards.
    aim() {
      const s = stateOf(spec), q = s && s.qb;
      if (!q || !Number.isFinite(q.x)) return null;
      aim[0] = q.x / scale; aim[1] = q.y / scale;
      return aim;
    },
  };
}
