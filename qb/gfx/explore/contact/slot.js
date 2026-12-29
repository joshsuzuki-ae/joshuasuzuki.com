// Fills the contact slot of the animation layer in qb/gfx/anim.
//
//   import { createSlot } from "../explore/contact/slot.js";
//   const slot = await createSlot();
//   createCore({ ..., contact: slot });
//
// Each frame `update(view)` returns Map id -> { local, w, mask, keepBall, kind,
// role, partner, mix, body }. `slot.bodies` says where those men are drawn.
import { createSession, rescale } from "./director.js";
import { Pose, BONES, BUILDS, toLocal, fromLocal } from "./rig.js";
import { APPROACHES, DEFAULT, init } from "./approaches/index.js";

// The carrier's ball arm while he only braces, left to the layer.
const FREE_ARM = Float32Array.from(BONES, (b, i) => (i && (i < 17 || i > 21) && i < 26 ? 1 : 0));

export async function createSlot({ approach = DEFAULT, ...opts } = {}) {
  if (approach === "keyed") await init();
  return makeSlot(typeof approach === "string" ? APPROACHES[approach] : approach, opts);
}

export function makeSlot(approach, opts = {}) {
  const session = createSession(approach, opts), out = new Map(), mine = new Map(), past = {};
  const read = (m, pose = m.base, f = m.frame) => {
    const P = new Pose(m.build);
    P.k = f.k;
    return fromLocal(P, { rot: pose.q, pelvis: Array.from(pose.p), socket: Array.from(pose.s) }, [f.x, f.y, 0], f.face);
  };
  // The layer closes the carrier's hands on the ball after contact has run,
  // so his fall starts from what was drawn and keeps the ball as authored.
  const holder = (v) => {
    const m = v.holder && v.get(v.holder.id);
    return m && !m.cut && BUILDS[m.build] ? m : null;
  };
  return {
    get pairs() { return session.pairs; },
    get bodies() { return session.bodies; },
    get slots() { return session.slots; },
    get recording() { return session.recording; },
    reset() { session.reset(); out.clear(); },
    update(v) {
      out.clear();
      const h = holder(v), now = h ? read(h, h.prev, h.before) : null, then = h && past.id === h.id ? past.P : null;
      past.id = h && h.id; past.P = now;
      const slots = session.update({ ...v, lead: v.ctx ? v.ctx.lead : 0 }, (id) => { const m = v.get(id); return m && BUILDS[m.build] ? read(m) : null; }, (id, i) => (h && id === h.id ? (i ? then : now) : null));
      for (const [id, x] of slots) {
        const m = v.get(id);
        if (!m) continue;
        let o = mine.get(id);
        if (!o) mine.set(id, (o = { local: undefined }));
        // A build sized differently stands where this one does.
        const P = Math.abs(x.pose.k - m.frame.k) > 1e-3 ? fit(x.pose, m.frame.k) : x.pose;
        o.local = toLocal(P, o.local);
        o.local.k = P.k;
        Object.assign(o, { w: x.w, keepBall: x.keepBall, mask: x.role === "brace" ? FREE_ARM : null, kind: x.kind, role: x.role, partner: x.partner, clip: x.clip, mix: x.mix, body: x.body });
        out.set(id, o);
      }
      return out;
    },
  };
}

function fit(P, k) {
  const Q = rescale(P, k / P.k);
  return Q.shift([P.p[1][0] - Q.p[1][0], P.p[1][1] - Q.p[1][1], 0]);
}
