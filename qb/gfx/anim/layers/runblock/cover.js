// Free linemen the records leave out: the convoy of a screen, linemen
// after a throw, and any free lineman beside a free defender, who puts
// his hands on him or chips him going by. Read from F.items alone.
import { LINERS, FRONT, tackling, measured, blocksOf, under } from "../../pairs/runblock/read.js";
import { calledScreen, leads, releaseOf, spared, firesOut } from "../../pairs/cover/read.js";

const hyp = (x, y) => Math.sqrt(x * x + y * y);
const sat = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const vxOf = (it) => (it.v ? it.v[0] : it.p.vx || 0) + (it.swayV ? it.swayV[0] : 0), vyOf = (it) => (it.v ? it.v[1] : it.p.vy || 0) + (it.swayV ? it.swayV[1] : 0);

export const CHIP = { on: 1.35, off: 1.85, look: 0.2, most: 0.7 };
// How near they will be in a moment, looking no further than `most`.
const ahead = (g, dx, dy, rx, ry) => Math.max(g - CHIP.most, Math.min(g, hyp(dx + rx * CHIP.look, dy + ry * CHIP.look)));

// What kind of loose blocking this moment has: "screen", "rpo" or "".
export function coverOf(s) {
  if (!measured(s) || s.run) return "";
  if (calledScreen(s)) return "screen";
  if (s.rpoRun && typeof s.rpoRun === "object" && (s.phase === "air" || s.phase === "yac")) return "rpo";
  return "";
}

// Fills in what the scene needs for that. Called once the men are listed.
export function coverScene(W, F) {
  const s = W.s;
  W.taken.clear();
  W.cover = measured(s);
  if (!W.cover) return;
  // Who is held, by any record or by contact as last drawn.
  const L = blocksOf(s);
  for (let i = 0; i < L.length; i++) {
    const r = L[i];
    if (r && under(r, W.t)) { W.taken.set(r.on, r.by); W.taken.set(r.by, r.on); }
  }
  if (F.last && !F.cut) for (let i = 0; i < F.items.length; i++) {
    const p = F.items[i].p;
    if (p.side !== "O" || !LINERS[p.pos]) continue;
    const q = F.last(p.id), k = q && q.owned > 0.3 && !q.over && q.took;
    if (k && k.kind === "block" && k.partner && q.mix > 0.5) { W.taken.set(k.partner, p.id); W.taken.set(p.id, k.partner); }
  }
  if (W.loose === "screen") {
    const S = s.screen, c = W.car || W.byId.get(S.targetId);
    W.call.side = Math.sign(S.side) || 1;
    W.mesh = releaseOf(s);
    if (c && !W.seen) { W.cx = c.x; W.cy = c.y; W.cvx = vxOf(c); W.cvy = vyOf(c); W.seen = true; }
  }
  if (W.loose && !W.seen && s.ball && s.ball.target && Number.isFinite(s.ball.target.x)) { W.cx = s.ball.target.x; W.cy = s.ball.target.y; W.cvx = W.cvy = 0; W.seen = true; }
}

// Whether lineman `p` is one of these.
export function covers(W, p) {
  if (!W.loose || p.pos !== "OL" || p.id === W.s.carrier) return false;
  if (W.loose === "screen") return leads(W.s, p, W.t) || W.s.phase !== "live";
  return true;
}

// The free defender within reach of `it`, or null. `was` is kept a little further.
export function inReach(W, it, vx, vy, was, k = 1) {
  if (W.over || W.t < 0.35 || W.taken.has(it.p.id)) return null;
  const s = W.s, read = spared(s) || (firesOut(s) && !W.given ? s.conflictId : null);
  const early = W.loose === "screen" && (!W.given || W.t < releaseOf(s) + 0.9);
  let best = null, bc = 9;
  for (let i = 0; i < W.foes.length; i++) {
    const f = W.foes[i], q = f.p, dx = (f.x - it.x) / k, dy = (f.y - it.y) / k;
    if (dx > 2.6 || dx < -2.6 || dy > 2.6 || dy < -2.6) continue;
    if (q.id === read || W.taken.has(q.id) || (!W.loose && W.held.has(q.id) && W.held.get(q.id) !== it.p.id)) continue;
    // Rushers let through on purpose as the line leaves.
    if (early && FRONT[q.pos]) continue;
    const rx = (vxOf(f) - vx) / k, ry = (vyOf(f) - vy) / k, g = hyp(dx, dy), g1 = ahead(g, dx, dy, rx, ry);
    const mine = q.id === was;
    if (g1 > (mine ? CHIP.off + 0.25 : CHIP.off)) continue;
    if (!W.given && !W.loose && dy < -0.6) continue;
    // Gone by behind him at pace.
    const v = hyp(vx, vy);
    if (v > 2.5 && (dx * vx + dy * vy) / ((g * v) || 1) < (mine ? -0.6 : -0.3)) continue;
    // Not at the back of one running away from him.
    if (W.given && W.seen && !mine) {
      const fx = vxOf(f) / k, fy = vyOf(f) / k, fv = hyp(fx, fy);
      if (fv > 2 && (dx * fx + dy * fy) / ((g * fv) || 1) > 0.4) continue;
    }
    if (W.given && W.seen && hyp(f.x - W.cx, f.y - W.cy) < 1.8) continue;
    if (tackling(s, q.id, W.t)) continue;
    // One free man to each defender: the nearest.
    let other = false;
    for (let j = 0; j < W.mates.length && !other; j++) {
      const o = W.mates[j];
      if (o !== it && o.p.id !== it.p.id && !W.taken.has(o.p.id) && hyp(o.x - f.x, o.y - f.y) / k < g - (mine ? 0.3 : 0)) other = true;
    }
    if (other) continue;
    const c = g1 - (mine ? 0.4 : 0);
    if (c < bc) { best = f; bc = c; }
  }
  return best;
}

// Lays a chip over what was read for `it`.
export function chip(W, R, it, vx, vy, was) {
  R.chip = 0; R.brush = 0;
  if (!W.cover || !LINERS[it.p.pos] || R.mode === "double" || R.mode === "stalk" || R.mode === "pull") return;
  const f = inReach(W, it, vx, vy, was, W.k);
  if (!f) return;
  const k = W.k, dx = (f.x - it.x) / k, dy = (f.y - it.y) / k, rx = (vxOf(f) - vx) / k, ry = (vyOf(f) - vy) / k;
  const g = hyp(dx, dy), g1 = ahead(g, dx, dy, rx, ry);
  // His own man, close ahead, comes first.
  if (R.foe && R.foe !== f && R.kind && R.d / k < 2.2) return;
  R.foe = f; R.d = g * k; R.soon = g1 * k;
  R.chip = sat((CHIP.off - g1) / (CHIP.off - CHIP.on));
  // Going by fast, it is one shove with the near hand.
  R.brush = sat((hyp(rx, ry) - 2.5) / 2.5);
  R.idle = false;
  if (R.mode === "ease") R.mode = W.loose ? "convoy" : "fire";
}

// The man a lineman leading a screen is going for.
export function convoyFoe(W, it, vx, vy, was) {
  const v = hyp(vx, vy), s = W.s;
  let best = null, bc = 9;
  for (let i = 0; i < W.foes.length; i++) {
    const f = W.foes[i], q = f.p, dx = f.x - it.x, dy = f.y - it.y, g = hyp(dx, dy);
    if (g > 9 || W.taken.has(q.id)) continue;
    let c = g;
    if (FRONT[q.pos]) { if (!W.given || g > 3) continue; c += 1.5; }
    if (v > 1 && g > 0.5) c += 2.5 * (1 - (dx * vx + dy * vy) / (g * v)) * sat((v - 1) / 2);
    if (W.seen) c += 0.25 * Math.min(12, hyp(f.x - W.cx, f.y - W.cy));
    if (q.id === was) c -= 1.2;
    if (c < bc && !tackling(s, q.id, W.t)) { best = f; bc = c; }
  }
  return best;
}

// A step aside from a teammate he is running into, into `out`.
export function roomFrom(W, it, x, y, k, out) {
  out[0] = out[1] = 0;
  for (let i = 0; i < W.mates.length; i++) {
    const o = W.mates[i];
    if (o.p.id === it.p.id) continue;
    let dx = x - o.x, dy = y - o.y;
    const d = hyp(dx, dy), want = 0.95 * k;
    if (d >= want) continue;
    if (d < 0.05) { dx = it.p.id < o.p.id ? -1 : 1; dy = 0; } else { dx /= d; dy /= d; }
    const by = (want - d) * 0.5;
    out[0] += dx * by; out[1] += dy * by;
  }
  const l = hyp(out[0], out[1]), most = 0.3 * k;
  if (l > most) { out[0] *= most / l; out[1] *= most / l; }
  return out;
}
