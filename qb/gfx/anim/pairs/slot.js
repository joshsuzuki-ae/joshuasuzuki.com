// Fills the contact slot of the animation layer in qb/gfx/anim.
//
//   import { createSlot, slotFactory } from "../explore/contact/slot.js";
//   const slot = await createSlot();
//   createCore({ ..., contact: slot });
//   // players.js also takes a factory: contact: await slotFactory()
//
// Each frame `update(view)` returns Map id -> { local, w, mask, keepBall, kind,
// role, partner, clip, mix, body }. `slot.bodies` says where those men are drawn.
//
// adoptDirector() in that layer's contact.js can carry it too:
//   contact: await loadDirector(url, await adoptOptions())
//   adoptDirector(rig, null, null, await adoptOptions())
// It passes on bare poses, so the layer seats the ball in the hands itself
// and a carrier's brace is left out. createSlot() is the fuller way in.
import { createSession, rescale } from "./director.js";
import { lyingPoints } from "./replay.js";
import { buildOf } from "./sim-adapter.js";
import { blankPose, BONES, BUILDS, toLocal, fromLocal } from "./rig.js";
import { APPROACHES, DEFAULT, init } from "./approaches/index.js";
import { createSeen } from "./takedown/enter.js";

// The carrier's ball arm while he only braces, left to the layer.
const FREE_ARM = Float32Array.from(BONES, (b, i) => (i && (i < 17 || i > 21) && i < 26 ? 1 : 0));

// Seconds a replayed takeover eases in from the pose underneath.
const FADE = 0.3;

// Only the keyed exchanges can start with one man unseen.
const defaults = (approach) => ({ lone: approach === APPROACHES.keyed, sets: approach === APPROACHES.keyed, between: true, fade: FADE, cover: approach === APPROACHES.keyed });

async function load(approach) {
  const a = typeof approach === "string" ? APPROACHES[approach] : approach;
  if (!a) throw new Error(`No contact approach "${approach}"`);
  if (a === APPROACHES.keyed) await init();
  return a;
}

export async function createSlot({ approach = DEFAULT, ...opts } = {}) {
  return makeSlot(await load(approach), opts);
}

export async function slotFactory({ approach = DEFAULT, ...opts } = {}) {
  const a = await load(approach);
  return () => makeSlot(a, opts);
}

// `make` runs after every cut. Each director it gives shares one session
// and has no reset, so that what was played live is there for replays.
export async function adoptOptions({ approach = DEFAULT, ...opts } = {}) {
  const a = await load(approach), session = createSession(a, { ...defaults(a), brace: false, fresh: true, ...opts });
  return {
    replays: true,
    session,
    make: () => ({ pairs: session.pairs, follow: follower(session) }),
    step(dir, v) {
      const out = new Map();
      for (const [id, x] of dir.follow(v)) {
        const m = v.get(id);
        if (m && x.w > 1e-3) out.set(id, sized(x.shown, m));
      }
      return out;
    },
  };
}

const IN = { rot: null, pelvis: null, socket: null }, AT = [0.5, 0.5, 0];
const buildFor = (m) => (BUILDS[m.build] ? m.build : buildOf(m.it ? m.it.p : {}));
const read = (m, pose = m.base, f = m.frame) => {
  // Other builds are read on the nearest of these.
  const P = blankPose(buildFor(m));
  P.k = f.k;
  IN.rot = pose.q; IN.pelvis = pose.p; IN.socket = pose.s; AT[0] = f.x; AT[1] = f.y;
  return fromLocal(P, IN, AT, f.face);
};
// The same, worked out only if it is ever asked for.
class Later {
  constructor(m, pose) {
    const f = m.frame;
    this.build = buildFor(m); this.k = f.k; this.x = f.x; this.y = f.y; this.face = f.face;
    this.rot = pose.q.slice(); this.pelvis = [pose.p[0], pose.p[1], pose.p[2]]; this.socket = [pose.s[0], pose.s[1], pose.s[2]];
    this.P = null;
  }
  get() {
    if (!this.P) { const P = (this.P = blankPose(this.build)); P.k = this.k; AT[0] = this.x; AT[1] = this.y; fromLocal(P, this, AT, this.face); }
    return this.P;
  }
}
// A build sized differently stands where this one does.
function sized(P, m) {
  const k = m.frame.k;
  if (Math.abs(P.k - k) <= 1e-3) return P;
  const Q = rescale(P, k / P.k);
  return Q.shift([P.p[1][0] - Q.p[1][0], P.p[1][1] - Q.p[1][1], 0]);
}

// What the game draws of a man, for blockers looking for work.
function watcher() {
  const seen = new Map(), men = new Map();
  const look = (id) => {
    const m = men.get(id), I = m && m.intent;
    if (!I || I.eyes) return null;
    let o = seen.get(id);
    if (!o) seen.set(id, (o = {}));
    const q = m.it && m.it.pose;
    o.x = I.x; o.y = I.y; o.vx = I.vx; o.vy = I.vy; o.yaw = I.face; o.down = !!I.down;
    o.set = I.kind === "block" && !!q && !!q.sets && !q.strides && !I.down && !(I.rising > 0) && !I.eyes && !I.ball.held && !I.ball.on;
    return o;
  };
  return (v) => {
    if (!v.list) return null;
    men.clear();
    for (const m of v.list) men.set(m.id, m);
    look.veiled = !!(v.ctx && v.ctx.unseen);
    return look;
  };
}

// The layer closes the carrier's hands on the ball after contact has run,
// so his fall starts from what was drawn.
function follower(session) {
  const past = {}, watching = watcher(), seen = createSeen(read);
  return (v) => {
    // A man stripped of the ball as the whistle blows is still that man.
    let who = v.holder ? v.holder.id : null;
    if (past.id && who !== past.id && !v.cut && !v.replay && v.state.phase === "dead") who = past.id;
    const c = who && v.get(who), h = c && !c.cut ? c : null;
    const now = h ? read(h, h.prev, h.before) : null, then = h && past.id === h.id ? past.P : null;
    past.id = v.holder && who === v.holder.id && h ? h.id : null; past.P = past.id ? now : null;
    seen.begin(v);
    const out = session.update({ ...v, seen, lead: v.ctx ? v.ctx.lead : 0, look: v.replay && !(v.frame && v.frame.pacedFall) ? null : watching(v) }, (id, carried) => { const m = v.get(id); return !m ? null : carried === true ? new Later(m, m.carried || m.base) : read(m.need ? m.need() : m); }, (id, i) => (h && id === h.id ? (i ? then : now) : null));
    seen.end();
    return out;
  };
}

export function makeSlot(approach, opts = {}) {
  const session = createSession(approach, { ...defaults(approach), fresh: true, ...opts }), follow = follower(session), out = new Map(), mine = new Map();
  let eased = new Set();
  return {
    get pairs() { return session.pairs; },
    get bodies() { return session.bodies; },
    get slots() { return session.slots; },
    get recording() { return session.recording; },
    // Men on the ground, laid out as after-whistle code expects.
    lying: (list = []) => lyingPoints(session.bodies, list),
    paceFall: (s) => session.paceFall(s),
    reset() { session.reset(); out.clear(); eased = new Set(); },
    update(v) {
      out.clear();
      const slots = follow(v), was = v.cut ? [] : eased;
      eased = new Set();
      // A man already eased back onto his own pose is let go with no
      // weight left, so that the layer does not ease him out once more.
      for (const id of was) if (!slots.has(id) && v.get(id)) out.set(id, Object.assign(mine.get(id), { w: 0, mix: 0, mask: null, body: null }));
      for (const [id, x] of slots) {
        const m = v.get(id);
        if (!m) continue;
        if (x.edit || x.mix < 0.5) eased.add(id);
        let o = mine.get(id);
        if (!o) mine.set(id, (o = { local: undefined }));
        // Mixed here, so a half turn cannot flip. Whoever holds the ball
        // leaves the weight to the layer, which eases his grip by it.
        const held = v.holder && v.holder.id === id && x.keepBall, P = sized(held ? x.pose : x.shown, m), w = held ? x.w : 1;
        o.local = toLocal(P, o.local);
        o.local.k = P.k;
        // core.js leaves out whoever holds the man we look out of; one kept clear of him stays.
        o.w = w; o.keepBall = x.keepBall; o.mask = x.role === "brace" ? FREE_ARM : null; o.kind = x.kind; o.role = x.role; o.partner = x.inside ? null : x.partner; o.clip = x.clip; o.mix = x.mix; o.body = x.body; o.over = x.kind === "space" || x.kind === "set" ? true : undefined;
        out.set(id, o);
      }
      return out;
    },
  };
}
