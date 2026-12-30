// How much of the machine First Person asks for. Under the default Auto
// quality (and Medium and Low) it draws a lighter picture; High keeps the
// full one. Savings nobody could see apply either way. Games that pass no
// weight get FULL.

// `asked` is ?weight=lean or ?weight=full, for measuring and captures.
export function leanFor(quality, asked = null) {
  if (asked === "lean") return true;
  if (asked === "full") return false;
  return quality !== "high";
}

// { lean, set(lean), on(fn) }. `on` calls fn(lean) after each change and
// returns a function that stops it. What can only be chosen while a world
// is built reads `lean` then; what can change at once listens.
export function createWeight(lean = false) {
  const subs = new Set();
  const w = {
    lean: !!lean,
    set(v) {
      v = !!v;
      if (v === w.lean) return;
      w.lean = v;
      // One part that fails leaves the others switched.
      for (const fn of [...subs]) {
        try { fn(v); } catch (e) { console.error(e); }
      }
    },
    on(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
  return w;
}

export const FULL = Object.freeze({ lean: false, set() {}, on: () => () => {} });
