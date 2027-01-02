// The view through an under-center drop. Before the snap it stands a step
// behind him (UC_BACK in view.js). On a straight drop it sets off backward
// with the snap, a little ahead of his feet, and gives that step back over
// the drop, so the center recedes instead of growing in the picture. The
// lens narrows over the same stretch. No DOM or WebGL here.
import { freeOn } from "../../../js/sim/free-scramble.js";
import { heldBack, letGo } from "./free-scramble.js";
import { clamp, smooth } from "./track.js";

// lead: yards it gains on him over `push` seconds from the snap.
// from, to: shares of the drop between which the gap closes.
// lens, over: seconds after the snap the lens starts to narrow, and the
// share of the drop it is done by.
// late: share of a faked drop after which the view may come forward with him.
// close: seconds over which what is left at the top of the drop closes.
// join: seconds over which the view settles from his body onto his eyes.
export const DROP = Object.freeze({ lead: 0.3, push: 0.55, from: 0.2, to: 0.78, lens: 0.15, over: 0.8, late: 0.7, close: 0.45, join: 0.5, most: 1.6 });

const drops = new WeakMap();

// A drop straight back, with no fake, exchange or roll.
export function straightDrop(s) {
  const d = s && s.drop;
  if (!d || !(d.setTime > 0.6) || d.fake || d.boot || d.mesh || d.run || d.rpo || d.option || d.shovel) return false;
  return !s.noPass && !s.mesh && !s.playAction && !s.bootSide;
}

// Yards the view rides behind him `t` seconds into a drop of `T`, having
// stood `gap` behind him at the snap.
export function dropGap(gap, t, T) {
  const k = clamp(gap / 0.95, 0, 1);
  return (gap + DROP.lead * k * smooth(t / DROP.push)) * (1 - smooth((t / T - DROP.from) / (DROP.to - DROP.from)));
}

// How much of the pre-snap lens is kept, 1 to 0.
export function dropLens(t, T) {
  return 1 - smooth((t - DROP.lens) / Math.max(0.5, T * DROP.over - DROP.lens));
}

const timeOf = (s, ctx) => (s.t || 0) + (ctx.glide && ctx.lead > 0 ? Math.min(0.05, ctx.lead) : 0);
const taped = (s, ctx) => !!ctx.taped || !!s.scrubbable;

function steered(s) {
  const mv = s.moveInput;
  return !!s.free || !!s.escapeDir || !!s.tucked || !!s.climbs || !!s.tackle || (!freeOn(s) && !!mv && !!(mv.x || mv.y) && s.t > s.drop.setTime * 0.6);
}

function begin(view, s, ctx, back) {
  const from = s.qbStart ? s.qbStart.y : s.qb.y;
  const gap = clamp(from - (s.los - back), 0, DROP.most);
  const fresh = s.t < 0.25 && !view.snapped;
  const d = { of: s.offense || s, own: fresh && gap > 0.3 && straightDrop(s) && !taped(s, ctx), gap, T: (s.drop && s.drop.setTime) || 2, t: 0, left: 0, y: s.los - back, low: s.los - back, done: false, out: false, at: -1, rest: 0, join: -1, off: NaN, mine: false, paged: false };
  drops.set(view, d);
  return d;
}

function dropOf(view, s, ctx, back) {
  let d = drops.get(view);
  if (!d || d.of !== (s.offense || s) || s.t < d.t - 0.05) d = begin(view, s, ctx, back);
  return d;
}

// Before the snap: the next drop starts anew.
export function dropReset(view) {
  if (drops.has(view)) drops.delete(view);
}

// Called each frame of an under-center drop. Moves `out.y`.
export function dropBack(view, s, ctx, out, back) {
  const was = out.y;
  const d = dropOf(view, s, ctx, back);
  const t = timeOf(s, ctx);
  if (d.own && !d.out) {
    if (steered(s) || view.snapped) {
      // His feet are the player's now: the page closes the gap as it always has.
      d.out = true;
      d.done = true;
      d.t = s.t;
      return letGo(view, s, ctx, out);
    } else {
      const gap = dropGap(d.gap, t, d.T);
      const body = s.qb.y + (s.qb.vy || 0) * (t - s.t);
      d.t = s.t;
      if (!d.done) {
        d.y = Math.min(d.y, body - gap);
        d.left = Math.max(0, body - d.y);
        out.y = d.y;
        heldBack(view, s, out.y, was);
        // Past this the page shows his body.
        if (gap < 0.04 && t > d.T * DROP.from) { d.done = true; d.join = t; d.left = 0; }
        return out;
      }
      return join(d, s, out, body, t);
    }
  }
  if (d.own) {
    d.t = s.t;
    return letGo(view, s, ctx, out);
  }

  // Fakes and exchanges keep the view waiting until the drop passes it.
  const dropSoFar = Math.max(0, s.los - 0.9 - Math.min(out.y, s.qb.y));
  const floorY = s.los - back - dropSoFar * 0.12;
  if (out.y > floorY) out.y = floorY;
  const free = out.y;
  const hold = !view.snapped && !(s.moveInput && s.moveInput.y > 0);
  if (taped(s, ctx) || !s.drop || !(s.drop.setTime > 0)) {
    if (hold && out.y > view.y) out.y = view.y;
    d.left = 0;
  } else {
    if (d.t === 0) d.low = view.y;
    if (hold && out.y > d.low) out.y = d.low;
    d.low = out.y;
    // Coming up in the pocket before he is set, he takes the view with him.
    const give = smooth((t / d.T - DROP.late) / (0.97 - DROP.late));
    if (give > 0) out.y += (free - out.y) * give;
    d.left = Math.max(0, was - out.y);
  }
  d.y = out.y;
  d.t = s.t;
  heldBack(view, s, out.y, was);
  return out;
}

// From riding his body onto his eyes.
function join(d, s, out, body, t) {
  if (d.join < 0) return out;
  if (Number.isNaN(d.off)) {
    // The world has yet to say where his eyes are.
    if (d.paged && !d.mine && t - d.join < 0.1) { out.y = d.y = Math.min(d.y, body); return out; }
    d.off = clamp(out.y - body, -0.6, 0.6);
    d.join = t;
  }
  const k = (t - d.join) / DROP.join;
  if (k >= 1) { d.join = -1; return out; }
  out.y -= d.off * (1 - smooth(k));
  d.y = out.y;
  return out;
}

// Called each frame after it.
export function dropOver(view, s, ctx, out) {
  const d = drops.get(view);
  const was = out.y;
  letGo(view, s, ctx, out);
  if (!d) return out;
  if (d.of !== (s.offense || s) || view.snapped || taped(s, ctx) || s.t < d.t - 0.05) {
    drops.delete(view);
    return out;
  }
  const t = timeOf(s, ctx);
  if (d.at < 0) {
    d.at = t;
    // Whatever else closes the gap keeps it.
    const mine = !d.own && !s.free && out.y === was && s.phase === "live" && !s.qbRunner && d.left > 0.01 && d.left < DROP.most && s.t - d.t < 0.2;
    d.rest = mine ? clamp(was - d.y, 0, DROP.most) : 0;
    if (d.own && (s.phase !== "live" || s.free || s.qbRunner || out.y !== was)) d.join = -1;
  }
  d.t = s.t;
  if (d.own && d.join >= 0) {
    if (s.phase !== "live" || s.free || s.qbRunner) d.join = -1;
    else return join(d, s, out, s.qb.y + (s.qb.vy || 0) * (t - s.t), t);
  }
  if (d.rest > 0) {
    const k = (t - d.at) / DROP.close;
    if (k >= 1 || s.phase !== "live") d.rest = 0;
    else out.y -= d.rest * (1 - smooth(k));
  }
  return out;
}

// The share of the pre-snap lens kept on a straight drop, or -1 where the
// usual quick narrowing stands.
export function dropLensOf(view, s, ctx) {
  const d = drops.get(view);
  if (!d || !d.own || d.of !== (s.offense || s)) return -1;
  return dropLens(timeOf(s, ctx), d.T);
}

// Whether the page leaves his body out, given what it would do (`hide`).
// On a straight drop it stays out while the view rides behind him, and
// comes back once he takes the drop over.
export function dropHides(view, s, hide) {
  const d = drops.get(view);
  if (!d || !d.own || d.of !== (s.offense || s) || s.phase !== "live" || s.qbRunner || s.scramble || s.qbSet) return hide;
  d.paged = true;
  return !d.done;
}

// Called by the page when it shows his body again, with the offset from
// his eyes it is about to close. On a straight drop that offset's depth is
// closed here, or by the camera that watches the throw.
export function dropBridge(view, s, off) {
  const d = drops.get(view);
  if (!d || !d.own || d.out || s.free || d.of !== (s.offense || s)) return off;
  if (s.phase === "live" && d.join < 0) return off;
  d.mine = true;
  off[1] = 0;
  return off;
}
