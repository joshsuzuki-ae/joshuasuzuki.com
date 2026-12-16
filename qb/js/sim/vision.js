// What the quarterback can see. His eyes are a cone: sharp in the middle,
// blurry in the periphery, nothing outside it. He knows his own routes, but a
// defender he isn't looking at is only where he last saw him. Rushers close
// to him he feels, wherever he's looking.

import { atan2 } from "./math.js";

const FEEL = 5.5;

export function visionFor(state, knobs) {
  const eyes = state.qbEyes;
  const v = knobs.vision;
  if (!v) return null;
  return { x: state.qb.x, y: state.qb.y, angle: eyes ? eyes.angle : Math.PI / 2, sharp: v.sharp, periph: v.periph, memory: v.memory };
}

function angleOff(a, b) {
  let d = Math.abs(a - b) % (Math.PI * 2);
  return d > Math.PI ? Math.PI * 2 - d : d;
}

// 1 in the sharp cone, fading through the periphery, 0 outside it.
export function seen(v, x, y) {
  const dx = x - v.x;
  const dy = y - v.y;
  if (dx * dx + dy * dy < FEEL * FEEL) return 1;
  const a = angleOff(atan2(dy, dx), v.angle);
  if (a <= v.sharp) return 1;
  if (a >= v.periph) return 0;
  return 0.2 + 0.45 * (1 - (a - v.sharp) / (v.periph - v.sharp));
}

// Last-seen spots: refreshed whenever a defender is in view.
export function updateMemory(mem, state, v, now) {
  for (const d of state.defense) {
    const s = seen(v, d.x, d.y);
    if (s >= 0.2) mem.set(d.id, { x: d.x, y: d.y, facing: d.facing, t: now, s });
    else if (!mem.has(d.id)) mem.set(d.id, { x: d.x, y: d.y, facing: d.facing, t: now - v.memory, s: 0 });
  }
}

// Remember everyone where they are now (walking up to the line, he saw them).
export function rememberAll(mem, state, now) {
  for (const d of state.defense) mem.set(d.id, { x: d.x, y: d.y, facing: d.facing, t: now, s: 1 });
}

// How strongly to draw a remembered (unseen) defender: fades over `memory` seconds.
export function memoryFade(v, m, now) {
  return Math.max(0, 1 - (now - m.t) / v.memory);
}
