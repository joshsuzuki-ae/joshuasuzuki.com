import { SIM_ID } from "./sim-id.js";

// The Daily's first snap, drawn and keyed ahead of time for the dates ahead
// (scripts/qb-sim/build-first-snaps.mjs), so a game can start on it at once
// instead of waiting for the worker to draw it. One file a date holds every
// book's first snap and weather, exactly as the worker hands them to the page
// (oracle-worker.js, "daily", first), and the simulation that drew them
// (SIM_ID: a hash of qb/js/sim). A file from any other simulation is never
// used, and neither is one that can't be read: the worker draws as it always
// has, and the game starts on whichever is ready first (snap-flow.js).

// JSON with what it drops kept: non-finite numbers and -0, undefined, Maps
// and Sets, so a snap read back from its file is the worker's to the last
// value. Tagged objects carry one key that starts with "$"; the sim's own
// objects have none.
export function pack(v) {
  if (v === undefined) return { $u: 1 };
  if (typeof v === "number") {
    if (Number.isNaN(v)) return { $n: "NaN" };
    if (v === Infinity) return { $n: "Infinity" };
    if (v === -Infinity) return { $n: "-Infinity" };
    if (Object.is(v, -0)) return { $n: "-0" };
    return v;
  }
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(pack);
  if (v instanceof Map) return { $m: [...v].map(([k, x]) => [pack(k), pack(x)]) };
  if (v instanceof Set) return { $s: [...v].map(pack) };
  const out = {};
  for (const k of Object.keys(v)) {
    if (k.startsWith("$")) throw new Error(`first-snaps: a key that starts with "$" (${k})`);
    out[k] = pack(v[k]);
  }
  return out;
}

const NUMBERS = { NaN: NaN, Infinity: Infinity, "-Infinity": -Infinity, "-0": -0 };
export function unpack(v) {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(unpack);
  if ("$u" in v) return undefined;
  if ("$n" in v) return NUMBERS[v.$n];
  if ("$m" in v) return new Map(v.$m.map(([k, x]) => [unpack(k), unpack(x)]));
  if ("$s" in v) return new Set(v.$s.map(unpack));
  const out = {};
  for (const k of Object.keys(v)) out[k] = unpack(v[k]);
  return out;
}

// Where a date's file lives, from this module.
export const firstSnapsUrl = (dateKey) => new URL(`../../data/first-snaps/${dateKey}.json`, import.meta.url);

// A date's file, fetched once: { simId, date, books: { book: packed } } or
// null when there is none, it can't be read, or another simulation wrote it.
const byDate = new Map();
function dayFile(dateKey, fetchImpl) {
  if (!byDate.has(dateKey)) {
    byDate.set(
      dateKey,
      (async () => {
        const res = await fetchImpl(firstSnapsUrl(dateKey), { cache: "no-cache" });
        if (!res.ok) return null;
        const file = await res.json();
        return file && file.simId === SIM_ID && file.date === dateKey && file.books ? file : null;
      })().catch(() => null)
    );
  }
  return byDate.get(dateKey);
}

// A book's first snap for a date, as the worker would hand it ({ scenarios:
// [first], weather }), or null.
export async function shippedFirstSnap(dateKey, book, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== "function") return null;
  const file = await dayFile(dateKey, fetchImpl);
  const packed = file && file.books[book];
  if (!packed) return null;
  try {
    const d = unpack(packed);
    return d && Array.isArray(d.scenarios) && d.scenarios.length === 1 ? d : null;
  } catch {
    return null;
  }
}

// Whether a date has a file of this simulation (for the warm-up of the other books).
export async function hasShippedDay(dateKey, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== "function") return false;
  return !!(await dayFile(dateKey, fetchImpl));
}
