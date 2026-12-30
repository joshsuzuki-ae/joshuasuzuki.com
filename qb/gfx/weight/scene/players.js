// What the players' geometry costs in memory.
//
// The shared vertices stay on the GPU from one build of a world to the
// next, and their copy in main memory goes once uploaded. Each player's
// index list holds only the lighter levels; full detail is written into
// one of a few borrowed lists when he comes near.
import { THREE } from "../../render/shared.js";
import { freeOnUpload, own } from "./buffers.js";
import { packIndices } from "./indices.js";

const FULL = 0, MID = 1;
const STEP = 4096; // indices a borrowed list grows by

// Takes over a pack's arrays. Returns the store, also left on the pack
// for createPackedSquad().
export function lightenPack(pack) {
  if (pack.store) return pack.store;
  if (!pack.index || !pack.attrs) return null;
  const src = packIndices(pack.head, pack.index);
  if (!src) return null;
  for (const k in pack.attrs) {
    const a = pack.attrs[k];
    a.array = own(a.array);
    freeOnUpload(a);
  }
  pack.index = null;
  let open = null;
  const store = {
    bytes: src.bytes,
    // The lists of one squad. `parts(keys, level)` gives [start, count]
    // per piece; `geometry(index, range)` makes a geometry over the
    // shared vertices.
    squad(parts, geometry) { open = createLists(pack, src, parts, geometry); return open; },
    // Frees the open squad's lists and leaves the shared vertices,
    // unless `all` is set as the world goes.
    close(all = false) { if (open) open.close(all); open = null; },
    get lists() { return open; },
  };
  pack.store = store;
  return store;
}

function createLists(pack, src, parts, geometry) {
  const made = new Set(), slots = [], waiting = [], lent = new Set(), away = new Set();
  let clock = 0, most = 0;
  const size = (list) => list.reduce((a, r) => a + r[1], 0);
  const fill = (list, out, at = 0) => { for (const [s, n] of list) at = src.write(s, n, out, at); return at; };
  const strip = (g) => { for (const k in pack.attrs) g.deleteAttribute(k); };

  // As assemble() in players/squad.js. Levels with the same contents
  // share one stretch. Full detail, asked for beside the middle level,
  // is left out and shows the middle one until a list is borrowed.
  function assemble(keys, levels, lazy = false) {
    const lists = levels.map((l) => parts(keys, l)), ranges = {}, seen = new Map(), todo = [];
    let n = 0, full = null;
    lists.forEach((list, i) => {
      const l = levels[i];
      if (lazy && l === FULL) { full = { list, n: size(list) }; most = Math.max(most, full.n); return; }
      const id = list.filter((r) => r[1]).map(([s, c]) => src.id(s, c)).join(",");
      let r = seen.get(id);
      if (!r) { const c = size(list); r = [n, c]; seen.set(id, r); todo.push(list); n += c; }
      ranges[l] = r;
    });
    if (lazy) ranges[FULL] = ranges[MID];
    const out = new Uint32Array(n);
    let at = 0;
    for (const list of todo) at = fill(list, out, at);
    const attr = new THREE.BufferAttribute(out, 1);
    freeOnUpload(attr);
    const of = Object.fromEntries(levels.map((l, i) => [l, lists[i]]));
    // For whoever merges lists: `size(level)` indices of one level, and
    // `read(level, out, at)` writes them again after the GPU took them.
    const read = (l, out = new Uint32Array(size(of[l])), at = 0) => { fill(of[l], out, at); return out; };
    return { attr, ranges, full, read, size: (l) => size(of[l]) };
  }

  function retire(slot) {
    strip(slot.geo);
    slot.geo.dispose();
    slots.splice(slots.indexOf(slot), 1);
  }
  function borrow(list) {
    let slot = null;
    for (const s of slots) if (s.of === list) { slot = s; break; }
    if (!slot) {
      for (const s of slots) if (!s.users && (!slot || s.used < slot.used)) slot = s;
      if (slot && slot.room < list.full.n) { retire(slot); slot = null; }
      if (!slot) {
        const room = Math.ceil(Math.max(most, 3) / STEP) * STEP;
        const attr = new THREE.BufferAttribute(new Uint32Array(room), 1).setUsage(THREE.DynamicDrawUsage);
        slot = { attr, room, geo: geometry(attr, [0, 0]), of: null, users: 0, used: 0 };
        made.delete(slot.geo);
        slots.push(slot);
      }
      const { attr } = slot, n = list.full.n;
      if (attr.array.length !== slot.room) attr.array = new Uint32Array(slot.room);
      fill(list.full.list, attr.array);
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, Math.max(n, 3));
      attr.needsUpdate = true;
      attr.onUpload(drop);
      slot.geo.setDrawRange(0, n);
      slot.of = list;
    }
    slot.users++;
    slot.used = ++clock;
    return slot;
  }
  const holds = (list) => { for (const s of slots) if (s.of === list) return true; return false; };
  function give(me) {
    const slot = me.slot;
    if (!slot) return;
    slot.users--;
    slot.used = ++clock;
    me.slot = null;
    lent.delete(me);
    me.main.geometry = me.home;
  }

  return {
    assemble,
    // Notes a geometry made for this squad.
    track(g) { made.add(g); return g; },
    forget(g) { made.delete(g); },
    // Before `me` changes level.
    leave(me) { give(me); away.delete(me); },
    // After `me` took a level.
    took(me) {
      if (!me.home) me.home = me.outer || me.main.geometry;
      if (me.lod === FULL && me.list.full) waiting.push(me);
    },
    drop(me) {
      give(me);
      away.delete(me);
      const i = waiting.indexOf(me);
      if (i >= 0) waiting.splice(i, 1);
    },
    // Hands out full detail once every level of a frame is chosen, so
    // that a list one man gives up serves the next. `budget` is how many
    // may hold it; lists beyond that go.
    settle(budget) {
      // Whoever left the field gives his list back and asks again on return.
      for (const me of lent) if (!me.root.visible) { give(me); away.add(me); }
      for (const me of away) if (me.root.visible) { away.delete(me); waiting.push(me); }
      if (waiting.length) {
        // Those whose list is still at hand take it before it is reused.
        for (let pass = 0; pass < 2; pass++) for (let i = 0; i < waiting.length; i++) {
          const me = waiting[i];
          if (me.lod !== FULL || me.slot || (!pass && !holds(me.list))) continue;
          me.slot = borrow(me.list);
          lent.add(me);
          me.main.geometry = me.slot.geo;
        }
        waiting.length = 0;
      }
      while (slots.length > budget) {
        let old = null;
        for (const s of slots) if (!s.users && (!old || s.used < old.used)) old = s;
        if (!old) break;
        retire(old);
      }
    },
    get slots() { return slots.length; },
    close(all = false) {
      // Each geometry gives back its own list here, before the build's
      // players are freed, which would take the shared vertices along.
      for (const g of made) { if (!all) strip(g); g.dispose(); }
      made.clear();
      for (const s of [...slots]) { if (all) s.geo.dispose(); else retire(s); }
      slots.length = 0;
      waiting.length = 0;
      lent.clear();
      away.clear();
    },
  };
}

const drop = function () { this.array = new Uint32Array(0); };
