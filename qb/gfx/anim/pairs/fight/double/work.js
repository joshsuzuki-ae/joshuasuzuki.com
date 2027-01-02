// Finds work for a blocker in pass protection with no rusher of his own:
// the double team the simulation gives him, a loose rusher coming by, or
// else the nearest rusher a teammate holds. Read only.
import { tackleAt, replayed } from "../../../sim-read.js";
import { isDropback, doublesAt, hipAt, threatAt, bootEndOf, setOf } from "../../../layers/rush/read.js";
import { createReader } from "../rep/read.js";
import { mateOf, mateNow, dropMate } from "../rep/mate.js";
import { hypot2 } from "../../../../../js/gameday/hypot.js";

// Seconds after the snap from which an inside man and an outside one go
// looking, and the furthest they look.
export const EARLY = 0.36;
const LOOKS = { guard: 0.36, tackle: 0.85, back: 1.3 };
const REACH = { guard: 3.2, tackle: 3.4, back: 2.2 };
// Seconds he keeps hold once the ball is out.
const AFTER_THROW = 0.75;

export const works = (s) => !!s && !!s.pocket && !!s.byId && !!s.qb && !s.run && isDropback(s) && !(s.rpoRun && s.rpoRun.line);

// Whether `p` has nobody of his own to block.
export function spare(s, p) {
  const k = p.block;
  if (!k || k.engaged || p === s.qb || p.down > 0 || p.screenBlock) return false;
  if (!k.rusherId) return true;
  return !!doublesAt(s, p);
}
const gone = (s) => !!(s.scramble || s.qbRunner || s.tucked > 0 || tackleAt(s));

const holder = (s, d) => {
  const r = d.rush, a = r && r.blockerId ? s.byId[r.blockerId] : null;
  return a && a.block && !(d.down > 0) ? a : null;
};

// `claims`: Map rusher id -> helper id, shared by every helper of a snap.
export function createWork(host, claims) {
  const scale = host.scale, shown = host.shown;
  const readers = new Map();
  let s = null;

  const at = (id) => shown.get(id) || null;

  function state(p) {
    let W = readers.get(p.id);
    if (!W) {
      const read = createReader({ sim: { state: () => s, a: p, b: {}, scale } });
      W = { p, read, role: setOf(p, s), job: { id: null, man: null, mode: "", P: null, A: null, x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0, held: false, qx: 0, qy: 0, hip: 0, threat: 0, mate: null, passers: null, over: 0, why: "", far: 1.5, spare: false, edge: false, given: false, side: 0 },
        since: 0, lost: null, lostAt: -9, air: -1 };
      readers.set(p.id, W);
    }
    return W;
  }

  function release(W, why) {
    const J = W.job;
    if (J.id !== null) {
      if (claims.get(J.id) === W.p.id) claims.delete(J.id);
      if (J.mate && J.mate.id === W.p.id && mateNow(J.man) === J.mate) dropMate(J.man);
      W.lost = J.id; W.lostAt = s.t;
    }
    J.id = null; J.man = null; J.mode = ""; J.P = J.A = J.mate = null; J.why = why; J.held = false; J.given = false;
  }

  const free = (d, p) => {
    const c = claims.get(d.id);
    if (c !== undefined && c !== p.id) return false;
    // Left to the man the simulation sends there.
    const o = d.rush.dbl;
    return !o || o === p.id || replayed(s);
  };

  // A loose rusher on his way in past him.
  function loose(W, x, y, look, keep) {
    let best = null, bd = keep ? 4.2 : 3.4;
    const q = s.qb;
    for (const d of s.defense) {
      const r = d.rush;
      if (!r || d.down > 0 || !(r.phase === "free" || (r.phase === "approach" && !r.blockerId))) continue;
      if (keep && d.id !== keep) continue;
      if (!keep && d.id === W.lost && s.t - W.lostAt < 0.5) continue;
      if (r.chaseFake || bootEndOf(s, d)) continue;
      const c = claims.get(d.id);
      if (c !== undefined && c !== W.p.id) continue;
      const L = look(d.id);
      if (!L || L.down) continue;
      const dx = (L.x - x) / scale, dy = (L.y - y) / scale, g = hypot2(dx, dy);
      if (g >= bd) continue;
      // Only one still in front of him, or just coming level.
      const ux = q.x - L.x, uy = q.y - L.y, ul = hypot2(ux, uy) || 1;
      const ahead = -(dx * ux + dy * uy) / ul;
      if (ahead < (keep ? -0.7 : 0)) continue;
      if (!keep && (L.vx * ux + L.vy * uy) / ul / scale < 0.8 && g > 2) continue;
      best = d; bd = g;
    }
    return best;
  }

  // The nearest rusher a teammate holds, on a side nobody has.
  function nearest(W, x, y, look) {
    let best = null, bd = REACH[W.role];
    for (const d of s.defense) {
      const r = d.rush;
      if (!r || r.phase !== "engaged" || !free(d, W.p)) continue;
      if (d.id === W.lost && s.t - W.lostAt < 0.6) continue;
      const a = holder(s, d);
      if (!a || !a.block.engaged || !shown.get(d.id) || !shown.get(a.id) || !look(d.id)) continue;
      if (hipAt(s, d) > 0.2) continue;
      const g = hypot2(d.x - x, d.y - y) / scale;
      // Not round the far side of another pair.
      let cost = g + (a.pos === "OL" ? 0 : 1) + (r.edge ? 0.4 : 0);
      if (blocked(W.p, a, d, x, y)) cost += 1.5;
      if (cost < bd) { bd = cost; best = d; }
    }
    return best;
  }
  function blocked(p, a, d, x, y) {
    const dx = d.x - x, dy = d.y - y, l2 = dx * dx + dy * dy || 1;
    for (const o of s.offense) {
      if (o === p || o === a || o === s.qb || !o.block) continue;
      const u = ((o.x - x) * dx + (o.y - y) * dy) / l2;
      if (u > 0.1 && u < 0.95 && hypot2(x + dx * u - o.x, y + dy * u - o.y) / scale < 0.7) return true;
    }
    return false;
  }

  function take(W, d, mode, given) {
    const J = W.job;
    if (J.id !== d.id || J.mode !== mode) release(W, "");
    J.id = d.id; J.man = d; J.mode = mode; J.given = given; J.why = "";
    claims.set(d.id, W.p.id);
    W.since = s.t;
    if (mode === "help") {
      const m = mateOf(d);
      if (m.id !== W.p.id) { m.id = W.p.id; m.P = null; m.w = 0; m.beat = 0; m.n = 0; m.kind = ""; }
      J.mate = m;
    }
  }

  // What `p`, drawn at `L`, works on now.
  function find(st, p, L, look) {
    s = st;
    const W = state(p), J = W.job, k = p.block;
    const x = L.x, y = L.y;
    J.qx = s.qb.x / scale; J.qy = s.qb.y / scale;
    J.spare = spare(s, p) && !gone(s);
    if (s.phase === "air") { if (W.air < 0) W.air = s.t; } else if (s.phase === "live") W.air = -1;
    J.over = W.air < 0 ? 0 : Math.max(1e-3, s.t - W.air);
    const live = s.phase === "live";
    const cur = J.id !== null ? s.byId[J.id] : null;

    if (!J.spare || (!live && s.phase !== "air")) { if (cur) release(W, gone(s) ? "gone" : "over"); }
    else if (cur && J.mode === "help") {
      const r = cur.rush, a = holder(s, cur);
      const rec = doublesAt(s, p), want = rec || (k.dbl && !replayed(s) ? k.dbl : null);
      if (!r || !a || (r.phase !== "engaged" && r.phase !== "approach")) release(W, live ? "shed" : "over");
      else if (!look(cur.id) || (r.phase === "engaged" && !shown.get(cur.id))) release(W, "over");
      else if (!live && J.over > AFTER_THROW) release(W, "over");
      else if (live && want && want !== cur.id) release(W, "swap");
      else if (live && hypot2(cur.x - x, cur.y - y) / scale > (J.given ? 4 : REACH[W.role] + 0.8)) release(W, "far");
      else if (live) {
        if (rec === cur.id) J.given = true;
        const f = !rec && s.t - W.since > 0.5 ? loose(W, x, y, look) : null;
        if (f) take(W, f, "meet", false);
      }
    } else if (cur && J.mode === "meet") {
      if (!live) release(W, "over");
      else if (cur.rush && cur.rush.phase === "engaged") release(W, "over");
      else if (!loose(W, x, y, look, cur.id)) release(W, "by");
    }

    if (J.id === null && J.spare && live) {
      const rec = doublesAt(s, p), want = rec || (k.dbl && !replayed(s) ? k.dbl : null), d = want ? s.byId[want] : null;
      const ok = d && holder(s, d) && look(d.id) && (d.rush.phase === "engaged" || d.rush.phase === "approach") && (claims.get(d.id) ?? p.id) === p.id;
      if (ok && (d.rush.phase === "engaged" ? !!shown.get(d.id) : W.role !== "back")) take(W, d, "help", true);
      else if (s.t >= LOOKS[W.role]) {
        const f = W.role === "back" ? null : loose(W, x, y, look);
        const n = f ? null : nearest(W, x, y, look);
        if (f) take(W, f, "meet", false);
        else if (n) take(W, n, "help", false);
      }
    }

    J.passers = null;
    if (J.id !== null) {
      const d = J.man, D = look(d.id);
      J.P = at(d.id);
      J.x = D.x / scale; J.y = D.y / scale; J.vx = D.vx / scale; J.vy = D.vy / scale;
      J.edge = !!d.rush.edge;
      J.side = J.given && k.dbl === d.id && k.dblSide ? k.dblSide : 0;
      J.far = W.role === "back" ? (J.given ? 1.1 : 0.8) : J.given ? 1.7 : J.mode === "meet" ? 1.3 : 1.6;
      if (J.mode === "help") {
        const a = holder(s, d), A = look(a.id) || a;
        J.A = at(a.id);
        J.ax = A.x / scale; J.ay = A.y / scale;
        J.held = d.rush.phase === "engaged" && !!J.P;
        J.hip = hipAt(s, d); J.threat = threatAt(s, d);
      } else { J.A = null; J.held = false; J.hip = J.threat = 0; }
      J.passers = W.read.passers(x / scale, y / scale, 7);
    }
    return J;
  }

  return {
    find,
    // Whether he has work waiting, so that he is taken up early.
    wants(st, p, L, look) {
      if (!works(st) || st.phase !== "live" || st.t < EARLY || !spare(st, p) || gone(st)) return false;
      const k = p.block, d = k.dbl && st.byId[k.dbl];
      if (!d || !d.rush || setOf(p, st) !== "guard" || !look(d.id)) return false;
      return hypot2(d.x - L.x, d.y - L.y) / scale < 3.5;
    },
    drop(id) { const W = readers.get(id); if (W) { if (s) release(W, ""); readers.delete(id); } },
    reset() { for (const W of readers.values()) if (s) release(W, ""); readers.clear(); claims.clear(); s = null; },
  };
}
