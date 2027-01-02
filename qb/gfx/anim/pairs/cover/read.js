// What a snap says about who may be drawn blocking. Read only.
import { hash } from "../math.js";

const hyp = (x, y) => Math.sqrt(x * x + y * y);
export const gap = (p, q) => hyp(p.x - q.x, p.y - q.y);
export const pace = (p) => hyp(p.vx || 0, p.vy || 0);
export const slip = (p, q) => hyp((p.vx || 0) - (q.vx || 0), (p.vy || 0) - (q.vy || 0));
export const soon = (p, q, h) => hyp(q.x - p.x + ((q.vx || 0) - (p.vx || 0)) * h, q.y - p.y + ((q.vy || 0) - (p.vy || 0)) * h);
// Yards a second `q` moves away from `p`.
export const parting = (p, q) => { const dx = q.x - p.x, dy = q.y - p.y, g = hyp(dx, dy) || 1; return (((q.vx || 0) - (p.vx || 0)) * dx + ((q.vy || 0) - (p.vy || 0)) * dy) / g; };

// Cosine of the angle between the way `p` faces and the way to `q`.
export const faces = (p, q) => { const dx = q.x - p.x, dy = q.y - p.y, g = hyp(dx, dy) || 1; return Number.isFinite(p.facing) ? (Math.cos(p.facing) * dx + Math.sin(p.facing) * dy) / g : 1; };
// Yards a second `q` moves the way from `p` through him: backward, were
// he facing `p`.
export const driven = (p, q) => { const dx = q.x - p.x, dy = q.y - p.y, g = hyp(dx, dy) || 1; return ((q.vx || 0) * dx + (q.vy || 0) * dy) / g; };

// Whether the line of this RPO or shovel fires out from the snap, as the
// simulation says with `s.rpoRun.line`.
export const firesOut = (s) => !!s && !!s.rpoRun && typeof s.rpoRun === "object" && !!s.rpoRun.line;

// A number in 0..1 that belongs to this man on this snap.
export const lot = (s, id, salt = "") => (hash(`${s.setup ? s.setup.seed : ""}|${s.los}|${id}|${salt}`) & 0xffff) / 65536;

// A called screen on the measured bodies.
export const calledScreen = (s) => { const S = s && s.screen; return S && S.kind && !S.option ? S : null; };
// When a called screen's linemen leave their protection, or Infinity.
export function releaseOf(s) {
  const S = calledScreen(s);
  if (!S || !S.ol || !S.ol.length) return Infinity;
  return Number.isFinite(S.releasedAt) ? S.releasedAt : Number.isFinite(S.releaseAt) ? S.releaseAt : Infinity;
}
// Whether lineman `p` has left his protection to lead a screen by `t`.
export function leads(s, p, t = s.t || 0) {
  const S = calledScreen(s);
  if (!S || !p || p.pos !== "OL" || !S.ol || !S.ol.includes(p.id)) return false;
  return t >= releaseOf(s);
}

// The defender an option leaves alone on purpose, or null.
export function spared(s) {
  const O = s && s.rpoRun;
  return O && O.fam !== "rpo" && s.conflictId != null ? s.conflictId : null;
}
// Whether rusher `d` was let through on purpose by a releasing line.
export function letThrough(s, d, t = s.t || 0) {
  const S = calledScreen(s), r = d && d.rush;
  if (!S || !r || s.phase === "yac") return false;
  if (!(t >= releaseOf(s))) return false;
  return (d.pos === "DL" || d.pos === "EDGE") && !(r.phase === "engaged" && r.blockerId && !s.tape);
}

// Seconds a protection block begun now on a called screen can be expected
// to last.
export function holdLeft(s, a, b) {
  const S = calledScreen(s), t = s.t || 0;
  let left = Infinity;
  if (S && S.ol && S.ol.includes(a.id) && s.phase === "live") left = releaseOf(s) - t;
  const r = b.rush;
  if (r && Number.isFinite(r.shedAt) && r.shedAt >= t - 0.05) left = Math.min(left, r.shedAt - t);
  return left;
}

// The shortest hold worth drawing as a rep, and how far round toward the
// quarterback (cosine off the line from him) a rusher may be met.
export const SHORT = 0.3, BEHIND = -0.15;
// Whether rusher `b` has got round behind blocker `a`, on the quarterback's side.
export function behind(s, a, b) {
  const q = s.qb;
  if (!q) return b.y < a.y - 0.3;
  const ux = a.x - q.x, uy = a.y - q.y, ul = hyp(ux, uy) || 1, dx = b.x - a.x, dy = b.y - a.y, g = hyp(dx, dy);
  if (g < 0.2) return false;
  return (ux * dx + uy * dy) / (ul * g) < BEHIND;
}
// Whether a protection pair on a called screen is one to draw as a rep.
export function screenRep(s, a, b) {
  if (!calledScreen(s) || !b || !b.rush) return false;
  const sb = a.screenBlock;
  if (sb && (sb.engaged || sb.released)) return false;
  if (s.phase !== "live") return false;
  return holdLeft(s, a, b) >= SHORT && !behind(s, a, b);
}
