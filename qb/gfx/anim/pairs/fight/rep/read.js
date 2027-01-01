// What the simulation says about one pass-protection rep. Read only.
// Fields a snap lacks come back as null, so that the rep can choose for
// itself.
import { blockAt, replayed, meshOf, tackleAt } from "../../../sim-read.js";
import { hash } from "../../math.js";
import { hypot2 } from "../../../../../js/gameday/hypot.js";

export const RUSHES = ["speed", "power", "inside", "swim"];
const ALIAS = { bull: "power", counter: "inside", spin: "inside", rip: "speed", edge: "speed", longarm: "power" };

const stateOf = (spec) => (spec.sim && spec.sim.state ? spec.sim.state() : null);
// Whether the ball is still in the quarterback's hands and he is still up.
// A sack leaves the phase "live" until he is down.
const open = (s) => s.phase === "live" && !tackleAt(s);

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

// A called screen, or a man who has turned to block for one. Where the
// screen is only an option the line stays in and protects.
function screening(s, a) {
  const sb = a.screenBlock;
  if (sb && (sb.engaged || !Number.isFinite(sb.from) || s.t >= sb.from)) return true;
  if (s.screen) return !s.screen.option;
  return s.dropKey === "screenDrift" || (!!s.playDef && s.playDef.family === "screen");
}

// Whether this pair is a rep of pass protection. Run blocks, blocks on a
// screen and blocks for a ball carrier are not, whichever clock the snap
// is played on.
export function isPassRep(spec) {
  if (spec.run) return false;
  if (!spec.sim) return true;
  const s = stateOf(spec), { a, b } = spec.sim;
  if (!s || !a || !b) return true;
  if (!b.rush || screening(s, a)) return false;
  const d = s.drop, mesh = meshOf(s);
  if (s.run || (d && (d.run || d.option || d.shovel)) || (mesh && (mesh.kind === "handoff" || mesh.kind === "option"))) return false;
  const rec = recordOf(s, a, b), kind = rec && rec.kind;
  if (kind === "pass") return true;
  if (kind && kind !== "double") return false;
  if (b.rush.blockerId !== a.id) return false;
  if (!replayed(s) && s.runBlocking) return false;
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
// How long an ordinary rep holds on the measured clock, should the snap
// itself say too little.
const USUAL = 3.6;

// The usual hold, drawn toward what the other rushers of this snap were
// given, so that it follows however the simulation is tuned.
function usualOf(s, b) {
  let sum = USUAL * 2, n = 2;
  if (s && Array.isArray(s.defense) && !replayed(s)) for (const d of s.defense) {
    const w = d !== b && d.rush ? d.rush.winT : NaN;
    if (Number.isFinite(w) && w > 0.5 && w < 12) { sum += w; n++; }
  }
  return sum / n;
}

// A reader for one rep.
export function createReader(spec) {
  const sim = spec.sim, a = sim && sim.a, b = sim && sim.b, scale = (sim && sim.scale) || 1;
  const rush = () => (b && b.rush) || null;
  const s0 = a && b ? stateOf(spec) : null;
  const rec = s0 ? recordOf(s0, a, b) : null;
  const r0 = rush();
  const kept = !!r0 && "shedAt" in r0;
  let seenE = -1, seenT = 0, stalled = false, was = Infinity, told = sideOf(rec) || sideOf(r0), odds = 0.5;
  const way = [0, 0, 0], aim = [0, 0, 0], usual = kept ? usualOf(s0, b) : USUAL;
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

  // Seconds left on the clock of a live rep. `shedAt` leaves out the
  // quarterback's drift and the collapse still to come.
  function left(s, r, at) {
    const said = Math.max(0, at - s.t);
    if (replayed(s) || !Number.isFinite(r.winT) || !Number.isFinite(r.engagedT) || r.phase !== "engaged") return said;
    if (r.engagedT !== seenE) { seenE = r.engagedT; seenT = s.t; stalled = false; } else if (s.t - seenT > 0.2) stalled = true;
    if (stalled) return Infinity;
    const c = s.pocketCollapse || 0, rate = 1 + c * 0.8, need = Math.max(0, r.winT - r.engagedT);
    const r0 = rate + (s.qbDrift || 0) * 0.6 * (r.edge ? 1 : 0.2);
    // A clock kept some other way is taken at its word.
    if (Math.min(Math.abs(need / rate - said), Math.abs(need / r0 - said)) > 0.08) return said;
    // The collapse grows 0.9 a second up to 1.2, and the clock with it.
    const g = 0.72, span = c > 0 && c < 1.2 ? (1.2 - c) / 0.9 : 0, got = r0 * span + 0.5 * g * span * span;
    if (need <= got) return (Math.sqrt(r0 * r0 + 2 * g * need) - r0) / g;
    return span + (need - got) / (r0 + g * span);
  }

  return {
    // A seed and a turn in the deal that do not hang on the frame rate.
    seed: s0 ? hash(`${snap}|${a.id}|${b.id}`) : spec.seed,
    deal: nth >= 0 ? { n: all, r: nth, o: hash(snap) & 0xffff } : spec.deal,
    rush: () => nameOf(rec && rec.move) || rushOf(rush()),
    // Whether the blocker is a tackle, who meets rushers off to one side.
    wide: !!a && (a.label === "LT" || a.label === "RT"),
    // Seconds until he comes free, or Infinity.
    due() {
      const s = stateOf(spec), r = rush();
      let due = Infinity;
      if (s && r && kept) {
        const at = shedAt(s, r);
        if (open(s) && at !== null && at - s.t > -0.5) due = left(s, r, at);
      } else {
        const d = spec.shedIn ? spec.shedIn() : Infinity;
        due = Number.isFinite(d) ? Math.max(0, d) : Infinity;
      }
      if (Number.isFinite(due)) was = due; else if (s && open(s) && r && r.phase === "engaged") was = Infinity;
      return due;
    },
    // How far the rusher is winning, 0..1. A quick win shows from the
    // start and any win shows as it comes due.
    odds(due) {
      if (!kept) return spec.odds ? spec.odds() : 0.5;
      const s = stateOf(spec);
      if (!s || !open(s)) return odds;
      if (!Number.isFinite(due)) return (odds = 0.2);
      const age = rec && Number.isFinite(rec.t0) ? Math.max(0, s.t - rec.t0) : 0;
      const base = Math.min(0.8, Math.max(0.2, 0.5 + (usual - (age + due)) * 0.35));
      return (odds = base + (1 - base) * sat(1 - (due - 0.4) / 1.6));
    },
    // Whether a rep that has just ended was won, where the caller did not say so.
    won() {
      const s = stateOf(spec), r = rush();
      if (!s || !r || !kept || !open(s) || r.phase === "engaged" || b.down > 0) return false;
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
    // Whether the simulation carries him round the blocker itself.
    rounds: () => { const r = rush(); return !!r && Number.isFinite(r.hip); },
    // Where it does not say so: how far off the line from the quarterback
    // the pair stands. Such a simulation works him off that line early.
    // Zero when the quarterback is too near or running for it to tell.
    askew() {
      const s = stateOf(spec), q = s && s.qb;
      if (!kept || !told || !q || !open(s) || hypot2(q.vx || 0, q.vy || 0) > 3) return 0;
      const qx = a.x - q.x, qy = a.y - q.y, dx = b.x - a.x, dy = b.y - a.y;
      if (hypot2(qx, qy) < 2 || hypot2(dx, dy) < 0.4) return 0;
      return Math.abs(Math.atan2(qx * dy - qy * dx, qx * dx + qy * dy));
    },
    // Where round the blocker that will take him, as a world direction.
    roundTo(wide) {
      const s = stateOf(spec), q = s && s.qb, w = sideOf(rec) || sideOf(rush()) || told;
      if (!q || !w) return null;
      let ux = a.x - q.x, uy = Math.max(1.5, a.y - q.y);
      const l = hypot2(ux, uy);
      ux /= l; uy /= l;
      // Crossing a tackle's face he goes upfield of him.
      if (wide && ux * w < -0.3) { ux = 0; uy = 1; }
      let px = uy, py = -ux;
      if (px * w < 0) { px = -px; py = -py; }
      way[0] = ux * 0.3 + px * 0.95; way[1] = uy * 0.3 + py * 0.95;
      return way;
    },
    // Across his way to the quarterback, on the side he is carried round.
    roundBy(wide) {
      const T = this.roundTo(wide), s = stateOf(spec), q = s && s.qb;
      if (!T) return null;
      const dx = q.x - b.x, dy = q.y - b.y, l = hypot2(dx, dy) || 1, k = -dy * T[0] + dx * T[1] >= 0 ? 1 : -1;
      way[0] = (-dy / l) * k; way[1] = (dx / l) * k;
      return way;
    },
    // Whether the simulation itself takes him round that way.
    told: () => !!(sideOf(rec) || sideOf(rush()) || told),
    // Whether the ball has gone, or the tackle is made, and the rep is
    // only winding down.
    over() { const s = stateOf(spec); return !!s && !open(s); },
    // Whether a tackle is under way, when rushers let go run to the pile.
    pile() { const s = stateOf(spec); return !!s && !!tackleAt(s); },
    pileAt() {
      const s = stateOf(spec), T = s && tackleAt(s), c = T && s.byId && s.byId[T.carrier];
      if (!c || !Number.isFinite(c.x)) return null;
      aim[0] = c.x / scale; aim[1] = c.y / scale;
      return aim;
    },
    // The quarterback, in the pair's yards.
    aim() {
      const s = stateOf(spec), q = s && s.qb;
      if (!q || !Number.isFinite(q.x)) return null;
      aim[0] = q.x / scale; aim[1] = q.y / scale;
      return aim;
    },
  };
}
