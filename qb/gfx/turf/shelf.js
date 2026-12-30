// Lets go of shared turf maps that no field on the page reads: the tufts
// and scars under snow, and the trodden snow once a clear field follows.
// A later field that needs one fetches it again. Nothing goes until a
// world asks with shed().

// Maps only some weather reads.
const SPARE = { tuft: false, scars: false, drift: true }; // true: read under snow

export function createShelf(maps, asked) {
  const held = new Map();
  let on = false;
  return {
    get on() { return on; },
    hold(names) { for (const n of names) held.set(n, (held.get(n) || 0) + 1); },
    drop(names) { for (const n of names) held.set(n, Math.max(0, (held.get(n) || 0) - 1)); },
    // Maps let go earlier that a field with or without snow reads.
    back(snow) { return on ? Object.keys(SPARE).filter((n) => SPARE[n] === snow && !asked[n]) : []; },
    shed() {
      on = true;
      const gone = [];
      for (const n of Object.keys(SPARE)) {
        const t = maps[n];
        if (!t || held.get(n)) continue;
        delete maps[n]; delete asked[n];
        t.dispose();
        gone.push(t);
      }
      return gone;
    },
  };
}
