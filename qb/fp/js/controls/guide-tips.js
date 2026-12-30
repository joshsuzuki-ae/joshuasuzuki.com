// Further tips, each shown the first time its moment comes up. They share
// the guide's card and speak only while its lessons are quiet. No DOM and
// no clock of their own.
//
// A pack (guide-<name>/index.js) exports `create(ctx)` returning:
//   offer(o, t)        a tip for this moment, or null:
//                      { id, copy, rank = 0, hold = 6, times = 1, over = false,
//                        urgent = false, busy = false, free = false }
//                      copy     what the card shows (guide-kit.js)
//                      rank     higher wins among packs
//                      hold     seconds it stays at most
//                      seen     seconds on screen that count as shown
//                      times    snaps it may be shown on before it retires
//                      over     may replace the guide's own card for this moment
//                      urgent   may show while a clock presses
//                      (Without `free`, one tip a snap and a quiet snap between.
//                      Either way, one tip on a snap's result.)
//                      busy     may show with a drawer or menu open
//                      free     doesn't count against the one tip a snap
//                      half     only the first part: counts as half seen,
//                               also when acknowledged, so the rest follows
//                      again    may come back once in play on the same snap
//                               after a glimpse or a half showing before it
//   keep(tip, o, t)    each frame it is up: undefined keeps it, null ends it,
//                      or fresh copy replaces it (a check holds 1.3 s, then ends)
//   watch(o, t)        every frame, shown or not, to remember what happened
//   note(kind, d, o, t)  "throw" or "move" taken by the game
//   icons              more icons by name
import * as calls from "./guide-calls/index.js";
import * as situations from "./guide-situations/index.js";
import * as runs from "./guide-runs/index.js";
import * as pocket from "./guide-pocket/index.js";
import * as free from "./guide-free.js";

export const TIPS_STORE = "qb-fp:tips:v1";
export const PACKS = { situations, runs, calls, pocket, free };
export const TIP_TUNING = Object.freeze({
  seen: 1.5, // seconds on screen that count as shown
  seenLive: 0.4,
  rest: 1.2, // seconds between two tips
  hold: 7,
  clock: 6, // no new card at the line with less than this on the play clock
  gap: 1, // quiet snaps between two tips that could come on any snap
});

export function loadTips(storage) {
  const out = { seen: {}, off: false, on: false, snaps: 0 };
  try {
    const raw = JSON.parse((storage && storage.getItem(TIPS_STORE)) || "null");
    if (!raw || typeof raw !== "object") return out;
    out.off = raw.off === true;
    out.on = raw.on === true;
    out.snaps = Number.isFinite(raw.snaps) ? raw.snaps : 0;
    if (raw.seen && typeof raw.seen === "object") for (const k of Object.keys(raw.seen)) if (Number.isFinite(raw.seen[k])) out.seen[k] = raw.seen[k];
  } catch {
    /* unreadable: start fresh */
  }
  return out;
}

const DONE = 99;
const partOf = (o) => (o.phase === "huddle" || o.phase === "line" ? "pre" : o.phase);

// `allowed`: whether tips run for this player. `only`: a pack or tip id to
// show alone, every time, for trying one out.
export function createTips({ ctx = {}, storage = null, allowed = true, fresh = false, only = "", packs = PACKS, progress = null } = {}) {
  let mem = fresh ? { seen: {}, off: false, on: true, snaps: 0 } : loadTips(storage);
  if (allowed && !mem.on) mem.on = true;
  const save = () => {
    if (only) return;
    try {
      if (storage) storage.setItem(TIPS_STORE, JSON.stringify(mem));
    } catch {
      /* private mode */
    }
  };
  const icons = {};
  const list = [];
  for (const name of Object.keys(packs)) {
    const p = packs[name];
    Object.assign(icons, p.icons || {});
    if (typeof p.create !== "function") continue;
    try {
      const made = p.create(ctx);
      if (made) list.push({ name, made, dead: false });
    } catch (err) {
      console.warn(`tips: ${name} did not start`, err);
    }
  }
  const call = (p, k, ...a) => {
    if (p.dead || !p.made[k]) return undefined;
    try {
      return p.made[k](...a);
    } catch (err) {
      p.dead = true;
      console.warn(`tips: ${p.name} stopped`, err);
      return undefined;
    }
  };

  let cur = null; // { pack, tip, copy, age, counted, part, touch }
  let snap = 0;
  let spent = false;
  let rest = 0;
  let lastAt = -9;
  let after = 0; // the snap whose result has had its tip
  const here = new Set();
  const again = new Set(); // tips that may come back in play on this snap
  const full = (pack, id) => `${pack}:${id}`;
  const wanted = (pack, id) => !only || only === pack || only === id || only === full(pack, id);

  const t = {
    dt: 0,
    core: null, // what the guide's lessons show now, or null
    learning: false, // the lessons are still running
    // The guide's own progress, where known.
    get progress() {
      return progress ? progress() : null;
    },
    get snaps() {
      return mem.snaps;
    },
    seen: (id) => mem.seen[full(t.pack, id)] || 0,
    known: (id) => (mem.seen[full(t.pack, id)] || 0) >= DONE,
    // He did it, or plainly knows it: never offered again.
    learn(id) {
      const k = full(t.pack, id);
      if (mem.seen[k] === DONE) return;
      mem.seen[k] = DONE;
      save();
    },
    pack: "",
  };
  const ask = (p, k, ...a) => {
    t.pack = p.name;
    return call(p, k, ...a, t);
  };

  const fits = (tip, o) => {
    if (!tip || !tip.id || !tip.copy) return false;
    if (o.busy && !tip.busy) return false;
    if (o.urgent && partOf(o) === "pre" && !tip.urgent) return false;
    return true;
  };
  const count = () => {
    if (!cur || cur.counted) return;
    cur.counted = true;
    if (cur.part === "post") after = snap;
    const k = full(cur.pack.name, cur.tip.id);
    if ((mem.seen[k] || 0) < DONE) mem.seen[k] = (mem.seen[k] || 0) + (cur.tip.half ? 0.5 : 1);
    if (!cur.tip.free) {
      spent = true;
      lastAt = mem.snaps;
    }
    save();
  };
  const end = () => {
    if (!cur) return;
    if (cur.tip.again && cur.part === "pre" && (!cur.counted || cur.tip.half)) again.add(full(cur.pack.name, cur.tip.id));
    cur = null;
    rest = TIP_TUNING.rest;
  };
  const out = () => {
    const c = cur.copy;
    const live = c.mode === "live" || !!c.live;
    return {
      id: full(cur.pack.name, cur.tip.id),
      copy: { tone: c.mode === "ok" ? "ok" : c.mode === "note" ? "info" : undefined, icon: c.mode === "ok" ? "check" : c.mode === "note" ? "info" : undefined, eyebrow: "", ...c, id: c.id || `tip-${cur.tip.id}`, touch: cur.touch, live, tip: true },
    };
  };

  return {
    icons,
    get on() {
      return list.length > 0 && (!!only || (mem.on && !mem.off));
    },
    get showing() {
      return cur ? full(cur.pack.name, cur.tip.id) : null;
    },
    // `core` is the lessons' view for this frame.
    tick(o, dt, core = null, learning = false) {
      if (!this.on) return null;
      dt = Math.max(0, Math.min(0.25, dt || 0));
      if (o.held) return null;
      if (!o.key) {
        cur = null;
        return null;
      }
      t.dt = dt;
      t.core = core;
      t.learning = learning;
      if (o.key !== snap) {
        snap = o.key;
        cur = null;
        spent = false;
        rest = 0;
        here.clear();
        again.clear();
        mem.snaps += 1;
        save();
      }
      for (const p of list) ask(p, "watch", o);

      if (cur) {
        const part = partOf(o);
        if (part !== cur.part || (core && !cur.tip.over) || !fits(cur.tip, o)) {
          // A drawer opened on the tip's advice: it waits behind it.
          if (o.busy && part === cur.part && !core) {
            count();
            return null;
          }
          end();
        } else {
          cur.age += dt;
          if (cur.age >= (cur.tip.seen || (part === "live" ? TIP_TUNING.seenLive : TIP_TUNING.seen))) count();
          const next = ask(cur.pack, "keep", cur.tip, o);
          if (next === null || cur.pack.dead || cur.age >= (cur.tip.hold || TIP_TUNING.hold)) {
            end();
          } else {
            if (next) {
              if (next.mode === "ok" && cur.copy.mode !== "ok") {
                count();
                cur.tip = { ...cur.tip, hold: cur.age + 1.3 };
              }
              cur.copy = next;
            }
            return out();
          }
        }
      }
      rest -= dt;
      if (rest > 0 && partOf(o) !== "live") return null;
      let best = null;
      for (const p of list) {
        const tip = ask(p, "offer", o);
        if (!fits(tip, o) || !wanted(p.name, tip.id)) continue;
        const k = full(p.name, tip.id);
        if (here.has(k) && !(partOf(o) === "live" && again.has(k))) continue;
        if (core && !tip.over) continue;
        if (!only) {
          if (o.phase === "post" && after === snap) continue;
          if ((mem.seen[k] || 0) >= (tip.times || 1)) continue;
          if (!tip.free && (spent || mem.snaps - lastAt <= TIP_TUNING.gap)) continue;
          if (o.phase === "line" && o.clock < TIP_TUNING.clock && !tip.urgent) continue;
        }
        if (!best || (tip.rank || 0) > (best.tip.rank || 0)) best = { pack: p, tip };
      }
      if (!best) return null;
      here.add(full(best.pack.name, best.tip.id));
      again.delete(full(best.pack.name, best.tip.id));
      cur = { ...best, copy: best.tip.copy, age: 0, counted: false, part: partOf(o), touch: o.device === "touch" };
      return out();
    },
    note(kind, detail, o) {
      if (!this.on || !o) return;
      for (const p of list) ask(p, "note", kind, detail, o);
    },
    // The tip on screen is waved off for good.
    dismiss() {
      if (!cur) return false;
      const k = full(cur.pack.name, cur.tip.id);
      const half = !!cur.tip.half;
      if (half) count();
      else mem.seen[k] = DONE;
      spent = true;
      if (cur.part === "post") after = snap;
      save();
      end();
      if (!half) again.delete(k);
      return true;
    },
    off() {
      mem.off = true;
      cur = null;
      save();
    },
    reset() {
      mem = { seen: {}, off: false, on: true, snaps: 0 };
      cur = null;
      spent = false;
      lastAt = -9;
      after = 0;
      here.clear();
      again.clear();
      save();
    },
  };
}
