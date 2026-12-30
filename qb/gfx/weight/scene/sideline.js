// What the sideline keeps in memory once it stands.
import { freeStatic, freeOnUpload, own } from "./buffers.js";

const trimmed = new WeakSet();
const CASTS = 1; // the level casterGeometry() in sideline/skin.js reads

// The people's vertices live in a texture from the moment they load.
// Only their indices, and what casts shade at the next build, are read
// again.
export function trimPeople(loaded) {
  if (!loaded || !loaded.figs || trimmed.has(loaded)) return;
  trimmed.add(loaded);
  const casts = new Set(), all = new Set();
  for (const f of Object.values(loaded.figs)) (f.meshes || []).forEach((ms, l) => { for (const m of ms) { all.add(m); if (l === CASTS) casts.add(m); } });
  for (const m of all) {
    m.index = own(m.index);
    m.nor = m.uv = m.surf = null;
    if (!casts.has(m)) m.pos = m.bones = m.w = null;
  }
}

const dropped = new WeakSet();
// Brings the equipment's models back for another build.
export async function restoreProps(loaded) {
  if (!loaded || !dropped.has(loaded)) return;
  loaded.props = await loaded.rereadProps();
  dropped.delete(loaded);
}

// Before anything is drawn: arrays nothing changes later.
export function watchSideline(side) {
  const props = side.group.getObjectByName("sideline props"), people = side.group.getObjectByName("sideline people");
  if (props) freeStatic(props.geometry, { keep: new Set([props.geometry.attributes.position, props.geometry.index]) });
  if (people) freeOnUpload(people.geometry.attributes.position);
}

// After the build: each placed thing points at its model's indices, and
// the models' vertices go until the next build.
export function releaseSideline(side, loaded) {
  if (!loaded || !loaded.props || !Array.isArray(side.items)) return;
  const copies = new Map();
  const copy = (a) => { if (!copies.has(a)) copies.set(a, own(a)); return copies.get(a); };
  for (const it of side.items) {
    const L = it.model && it.model.lods;
    if (!L || !L.length || !it.ranges) continue;
    // Things far back start at middle detail (sideline/index.js).
    const lods = it.ranges[0] === it.ranges[1] ? [L[1], L[1], L[2]] : L;
    let v = it.first;
    const out = [];
    const fits = lods.every((src, l) => {
      if (l && src === lods[l - 1]) { out[l] = out[l - 1]; return it.ranges[l] === it.ranges[l - 1]; }
      const r = it.ranges[l];
      if (!r || r.length !== src.index.length || (r.length && (r[0] !== v + src.index[0] || r[r.length - 1] !== v + src.index[r.length - 1]))) return false;
      out[l] = { src: copy(src.index), at: v, length: r.length };
      v += src.count;
      return true;
    });
    if (fits && v === it.last) it.ranges = out;
  }
  if (typeof loaded.rereadProps !== "function") return;
  for (const p of Object.values(loaded.props)) p.lods = [];
  dropped.add(loaded);
}
