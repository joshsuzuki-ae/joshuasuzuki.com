// The two-player contact packed with this layer. pairs/ is the contact
// exploration (commit 0e8b87bb) cut down to its keyed approach and slot.
// players.js loads this file apart from the rest, so players still load
// when it cannot.
import { slotFactory } from "./pairs/slot.js";
import { BONES, NB } from "./pairs/rig.js";
import { poseFit } from "./fit.js";
import { put4 } from "./vec.js";
import { v4, get4To, qmTo, qiTo, qsTo } from "./scratch.js";

const tb = v4(), tr = v4(), tc = v4(), round = new Float32Array(NB * 4);

const REST = BONES.flatMap((b) => b.at);

// Unpacks the clips. Returns a function that makes one slot, cheaply.
export async function loadContact(opts) {
  const next = await slotFactory(opts);
  return () => fitContact(next());
}

// Carries poses between the skeleton contact was made on and any other.
export function fitContact(slot) {
  const fits = new Map(), seen = new Map();
  let view = null;
  const fitOf = (sk) => { let F = fits.get(sk); if (F === undefined) fits.set(sk, (F = poseFit(REST, sk))); return F; };
  const there = (m) => {
    const F = m && fitOf(m.sk);
    if (!F) {
      if (!m || !view.peek || !m.pace || !m.pace.mode) return m;
      const o = Object.create(m);
      o.need = () => view.get(m.id);
      return o;
    }
    if (view.peek) return lazily(m, F);
    const o = Object.create(m), k = 1 / F.k;
    const pose = (a) => { const q = Float32Array.from(a.q); F.out(q); return { q, p: [a.p[0] * k, a.p[1] * k, a.p[2] * k], s: F.socketOut(a.s) }; };
    o.frame = { ...m.frame, k: m.frame.k * F.k };
    o.before = { ...m.before, k: m.before.k * F.k };
    const base = pose(m.base);
    let prev = null;
    Object.defineProperties(o, { base: { value: base }, prev: { get: () => (prev ||= pose(m.prev)) } });
    return o;
  };
  // The same, made as it is read, since reading his pose may pose him.
  const lazily = (m, F) => {
    const o = Object.create(m), k = 1 / F.k;
    const pose = (a) => { const q = Float32Array.from(a.q); F.out(q); return { q, p: [a.p[0] * k, a.p[1] * k, a.p[2] * k], s: F.socketOut(a.s) }; };
    let frame = null, before = null, base = null, prev = null;
    Object.defineProperties(o, {
      frame: { get: () => (frame ||= { ...m.frame, k: m.frame.k * F.k }) },
      before: { get: () => (before ||= { ...m.before, k: m.before.k * F.k }) },
      base: { get: () => base || (base = pose(view.get(m.id).base)) },
      prev: { get: () => (prev ||= pose(m.prev)) },
      carried: { get: () => base || pose(m.base) },
      need: { value: () => { view.get(m.id); return o; } },
    });
    return o;
  };
  const get = (id) => { let o = seen.get(id); if (o === undefined) seen.set(id, (o = there(view.peek ? view.peek(id) : view.get(id)))); return o; };
  return {
    get pairs() { return slot.pairs; },
    get bodies() { return slot.bodies; },
    get slots() { return slot.slots; },
    get recording() { return slot.recording; },
    lying: slot.lying,
    paceFall: (s) => slot.paceFall && slot.paceFall(s),
    reset() { slot.reset(); },
    update(v) {
      view = v; seen.clear();
      const out = slot.update({ ...v, get });
      for (const [id, o] of out) {
        const m = o.w > 0 && (v.peek ? v.peek(id) : v.get(id)), F = m && fitOf(m.sk);
        if (!F) continue;
        const q = o.local.rot, k = o.mix ?? 1;
        F.into(q);
        o.local.pelvis = o.local.pelvis.map((x) => x * F.k);
        o.local.socket = F.socketIn(o.local.socket);
        // Near his own pose, carry over only the change, so that what the
        // fit loses does not show as he is taken or let go.
        if (!(k < 1)) continue;
        round.set(seen.get(id).base.q);
        F.into(round);
        for (let i = 8; i < NB * 4 - 4; i += 4) {
          const b = get4To(tb, m.base.q, i), r = get4To(tr, q, i);
          put4(q, i, qsTo(tb, qmTo(tb, b, qmTo(tc, qiTo(tc, get4To(tc, round, i)), r)), r, k));
        }
      }
      seen.clear(); view = null;
      return out;
    },
  };
}
