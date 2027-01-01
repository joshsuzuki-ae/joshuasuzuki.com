// What the simulation says about one pass-protection rep. Read only.
// Fields a snap lacks come back as null, so that the rep can choose for
// itself.
import { blockAt, replayed } from "../../../sim-read.js";
import { hypot2 } from "../../../../../js/gameday/hypot.js";

export const RUSHES = ["speed", "power", "inside", "swim"];
const ALIAS = { bull: "power", counter: "inside", spin: "inside", rip: "speed", edge: "speed", longarm: "power" };

// `d.rush.winSide` +1 sends the rusher round to his own left, as he faces
// the quarterback. Set to -1 should the simulation mean the other way.
const WIN_LEFT = 1;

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
  const rec = recordOf(s, a, b);
  if (rec && rec.kind) return rec.kind === "pass" && !!(b.rush);
  if (a.screenBlock && a.screenBlock.engaged) return false;
  if (!b.rush || b.rush.blockerId !== a.id) return false;
  const d = s.drop;
  if (s.run || (d && (d.run || d.option || d.shovel)) || (!replayed(s) && s.runBlocking)) return false;
  return s.phase !== "yac";
}

export function rushOf(r) {
  const m = r && typeof r.move === "string" ? r.move.toLowerCase() : "";
  return RUSHES.includes(m) ? m : ALIAS[m] || null;
}

// A reader for one rep.
export function createReader(spec) {
  const sim = spec.sim, a = sim && sim.a, b = sim && sim.b, scale = (sim && sim.scale) || 1;
  const rush = () => (b && b.rush) || null;
  const r0 = rush();
  const named = !!r0 && "shedAt" in r0;
  let due = Infinity, was = Infinity;
  const way = [0, 0, 0], aim = [0, 0, 0];

  return {
    has: !!sim,
    named,
    rush: () => rushOf(rush()),
    // Seconds since the rep began, where the simulation keeps it.
    age() {
      const s = stateOf(spec);
      if (!s) return 0;
      const rec = recordOf(s, a, b);
      return rec && Number.isFinite(rec.t0) ? Math.max(0, s.t - rec.t0) : 0;
    },
    live() { const s = stateOf(spec); return !s || s.phase === "live"; },
    // Seconds until he comes free, or Infinity.
    due() {
      const s = stateOf(spec), r = rush();
      if (s && r && (named || r.shedAt != null)) {
        if (s.phase !== "live") return (due = Infinity);
        const at = r.shedAt;
        due = Number.isFinite(at) && at - s.t > -0.5 ? Math.max(0, at - s.t) : Infinity;
      } else {
        const d = spec.shedIn ? spec.shedIn() : Infinity;
        due = Number.isFinite(d) ? Math.max(0, d) : Infinity;
      }
      if (Number.isFinite(due)) was = due; else if (s && s.phase === "live" && r && r.phase === "engaged") was = Infinity;
      return due;
    },
    // Whether a rep that has just ended was won, where the caller did not say so.
    won() {
      const s = stateOf(spec), r = rush();
      if (!s || !r || s.phase !== "live" || r.phase === "engaged" || b.down > 0) return false;
      return (named || r.shedAt != null) && was < 0.35;
    },
    // The world direction the rusher means to go round in, or null.
    way() {
      const s = stateOf(spec), r = rush();
      const w = r && Number.isFinite(r.winSide) && r.winSide !== 0 ? Math.sign(r.winSide) * WIN_LEFT : 0;
      if (s && w) {
        const q = s.qb || a, dx = q.x - b.x, dy = q.y - b.y, l = hypot2(dx, dy);
        if (l > 1e-3) { way[0] = (-dy / l) * w; way[1] = (dx / l) * w; return way; }
      }
      return (spec.byWay && spec.byWay()) || null;
    },
    // Whether the simulation itself takes him round that way.
    told: () => { const r = rush(); return !!r && Number.isFinite(r.winSide) && r.winSide !== 0; },
    // The quarterback, in the pair's yards.
    aim() {
      const s = stateOf(spec), q = s && s.qb;
      if (!q || !Number.isFinite(q.x)) return null;
      aim[0] = q.x / scale; aim[1] = q.y / scale;
      return aim;
    },
    // How hard the rusher is driving, 0..1, or -1 when unknown.
    effort() {
      const s = stateOf(spec), K = b && b.kin;
      return K && s && !replayed(s) && Number.isFinite(K.effort) ? K.effort : -1;
    },
  };
}
