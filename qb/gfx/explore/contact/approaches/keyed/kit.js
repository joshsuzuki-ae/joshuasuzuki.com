// Shorthand for writing keys.

export const ANK = 0.105;
// A foot on the ground in the actor's own ground frame.
export const g = (t, f, o, z = ANK, opt) => (opt ? [t, "G", f, o, z, opt] : [t, "G", f, o, z]);
export const w = (t, x, y, z = ANK, opt) => (opt ? [t, "W", x, y, z, opt] : [t, "W", x, y, z]);
export const h = (t, f, o, u, opt) => (opt ? [t, "H", f, o, u, opt] : [t, "H", f, o, u]);
export const c = (t, f, o, u, opt) => (opt ? [t, "C", f, o, u, opt] : [t, "C", f, o, u]);
export const on = (t, ht, az, gap = 0.035, opt) => (opt ? [t, "F", ht, az, gap, opt] : [t, "F", ht, az, gap]);
export const surf = (t, ht, az, gap = 0.035, opt) => (opt ? [t, "S", ht, az, gap, opt] : [t, "S", ht, az, gap]);

const TUCK = { p: [-0.6, 0.5, -1] };
const HOLD = { p: [-0.2, 0.8, -1] };
export const tuck = (t, f = 0.27, o = 0.2, u = 0.14, opt) => [t, "B", f, o, u, opt ? { ...TUCK, ...opt } : TUCK];
export const hold = (t, f = 0.34, o = 0.1, u = 0.2, opt) => [t, "B", f, o, u, opt ? { ...HOLD, ...opt } : HOLD];
export const cover = (t, opt) => [t, "N", 0.05, 0.1, -0.02, { p: [-0.2, 0.8, -1], c: 0.2, ...opt }];

// Repeats the previous key at time t.
export const keep = (k, t) => [t, ...k.slice(1)];

// Places keys written along and across a fall heading on the ground:
// [[t, along, left, z, opt]] about heading `deg`.
export const axis = (deg, keys) => {
  const r = (deg * Math.PI) / 180, co = Math.cos(r), si = Math.sin(r), to = (a, l) => [+(a * co - l * si).toFixed(3), +(a * si + l * co).toFixed(3)];
  return keys.map(([t, a, l, ...rest]) => {
    if (rest.length && typeof rest[rest.length - 1] === "object") {
      const o = rest.pop();
      rest.push(o.vel ? { ...o, vel: [...to(o.vel[0], o.vel[1]), ...o.vel.slice(2)] } : o);
    }
    return [t, ...to(a, l), ...rest];
  });
};
