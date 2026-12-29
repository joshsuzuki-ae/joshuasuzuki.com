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

// Shared travel for a pair: the carrier's own ground path `pos` times
// `share`, so whatever share playback keeps, the two stop alike.
export const carried = (pos, share = 1) => pos.map(([t, x, y, , o]) => {
  const r = (v) => +(v * share).toFixed(3);
  return o && o.vel ? [t, r(x), r(y), { vel: [r(o.vel[0]), r(o.vel[1])] }] : [t, r(x), r(y)];
});
// A hand on the other man's left (1) or right (2) leg; 1 is the knee.
export const leg = (n, t, along, turn, gap = 0.035, opt) => (opt ? [t, `K${n}`, along, turn, gap, opt] : [t, `K${n}`, along, turn, gap]);

// Body rotations written as [[t, facing, toward, tilt, opt]]: lean `tilt`
// degrees toward heading `toward` with `facing` the way he would face
// upright. Yaw and spin interpolate separately in the baker; this only
// spares the arithmetic.
export const lean = (keys) => keys.map(([t, facing, toward, tilt, o]) => (o ? [t, toward, tilt, facing - toward, o.vel ? { ...o, vel: [o.vel[1], o.vel[2], o.vel[0] - o.vel[1]] } : o] : [t, toward, tilt, facing - toward]));
// The tackler's offset from the carrier as [[t, bearing, dist, z, opt]].
export const around = (keys) => keys.map(([t, deg, d, ...rest]) => {
  const r = (deg * Math.PI) / 180;
  return [t, +(Math.cos(r) * d).toFixed(3), +(Math.sin(r) * d).toFixed(3), ...rest];
});
