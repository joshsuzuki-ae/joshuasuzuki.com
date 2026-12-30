// Where a sound on the field sits for the listener. Field coordinates are the
// simulation's, in yards: yaw PI/2 looks downfield and +x is to the right.
// No Web Audio here.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// How far each kind of sound carries. `near`: full level inside it. `floor`:
// the least of it left however far, so the play itself is always heard.
// `reach`: past it an incidental sound is dropped.
export const CARRY = {
  play: { near: 8, roll: 0.3, floor: 0.65, reach: Infinity },
  body: { near: 6, roll: 0.45, floor: 0.5, reach: Infinity },
  near: { near: 3, roll: 1.1, floor: 0, reach: 16 },
  feet: { near: 2, roll: 1.4, floor: 0, reach: 9 },
};

// ear: { x, y, z, yaw, inside } (inside: in the helmet).
// Returns { gain, pan, cutoff, wet, dist } or null when it can't be heard.
export function place(ear, x, y, carry = "play", out = {}) {
  const c = CARRY[carry] || CARRY.play;
  const dx = x - ear.x;
  const dy = y - ear.y;
  const flat = Math.hypot(dx, dy);
  const fx = Math.cos(ear.yaw);
  const fy = Math.sin(ear.yaw);
  const ahead = flat > 1e-3 ? (dx * fx + dy * fy) / flat : 1;
  const right = flat > 1e-3 ? (dx * fy - dy * fx) / flat : 0;
  out.dist = flat;
  if (ear.inside) {
    if (flat > c.reach) return null;
    const far = Math.max(flat, c.near);
    out.gain = Math.max(c.floor, (c.near / far) ** c.roll);
    if (c.reach < Infinity) out.gain *= clamp((c.reach - flat) / (c.reach * 0.35), 0, 1);
    // Close in, a sound fills both ears.
    out.pan = right * 0.8 * clamp(flat / 1.5, 0.35, 1);
    // Air takes the top off with distance; the helmet takes a little off behind.
    const air = 16000 / (1 + Math.max(0, flat - c.near) / 14);
    const behind = clamp(-ahead, 0, 1);
    out.cutoff = Math.max(2200, air * (1 - 0.55 * behind));
    out.gain *= 1 - 0.12 * behind;
    out.wet = 0.06 + 0.3 * clamp(flat / 40, 0, 1);
    return out;
  }
  // From a camera above the field the sound is a broadcast's: spread across
  // the picture, with little loss for distance.
  if (carry === "feet") return null;
  const across = dx * fy - dy * fx;
  const along = Math.max(8, Math.hypot(dx * fx + dy * fy, ear.z || 0));
  out.pan = clamp((across / along) * 1.6, -0.7, 0.7);
  const away = Math.hypot(flat, ear.z || 0);
  out.gain = (carry === "near" ? 0.55 : 1) * clamp(1.15 - away / 160, 0.75, 1);
  out.cutoff = 11000;
  out.wet = 0.16;
  return out;
}

// Which side something right on him comes from, -0.5..0.5.
export function sideOf(ear, x, y) {
  const dx = x - ear.x;
  const dy = y - ear.y;
  const l = Math.hypot(dx, dy);
  return l < 0.05 ? 0 : ((dx * Math.sin(ear.yaw) - dy * Math.cos(ear.yaw)) / l) * 0.5;
}

// The bowl is heard from stands around the field, each from its own side as
// the head turns. `bearing` is the way to one stand.
export function standPan(ear, bearing) {
  return -Math.sin(bearing - ear.yaw) * 0.85;
}

// How much of a stand reaches him: a little less from behind, and more from
// the sideline he stands near.
export function standGain(ear, bearing) {
  const ahead = Math.cos(bearing - ear.yaw);
  const toward = ((ear.x - 26.67) * Math.cos(bearing)) / 26.67 + ((ear.y - 50) * Math.sin(bearing)) / 60;
  return (0.9 + 0.1 * ahead) * (1 + 0.2 * clamp(toward, -1, 1));
}
