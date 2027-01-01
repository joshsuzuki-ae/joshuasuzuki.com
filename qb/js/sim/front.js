// The width of the front in the shared engine. Linemen stand LINE_SPLIT
// apart (field.js), about 6.4 yards tackle to tackle as measured. The rules
// for who blocks whom (rush.js) and where the defense lines up (defense.js,
// which Playbook shares) were written for the narrower OL_SPACING, so the
// box is stretched from that frame to this one and read back through the
// same curve: each defender keeps his place over the line, and protection
// is handed out as before.

import { OL_SPACING, LINE_SPLIT, INLINE_TE, WING_OUT } from "./field.js";
import { alignDefender } from "./defense.js";

// [yards off the ball on the narrow front, on this one]: the tackle, an
// inline tight end, an end outside the tackle, an end outside the tight
// end, and where the two frames meet again.
const CURVE = [
  [0, 0],
  [2 * OL_SPACING, 2 * LINE_SPLIT],
  [2 * OL_SPACING + 1.25, INLINE_TE],
  [2 * OL_SPACING + 1.9, 2 * LINE_SPLIT + 1.85],
  [2 * OL_SPACING + 2.65, INLINE_TE + 1.35],
  [7, 7],
];

function through(u, i, j) {
  for (let k = 1; k < CURVE.length; k++) {
    const b = CURVE[k];
    if (u <= b[i]) {
      const a = CURVE[k - 1];
      return a[j] + ((b[j] - a[j]) * (u - a[i])) / (b[i] - a[i]);
    }
  }
  return u;
}
const map = (x, ballX, i, j) => {
  const d = x - ballX;
  return ballX + (d < 0 ? -1 : 1) * through(Math.abs(d), i, j);
};

// From the narrow frame to the field, and back.
export const widen = (x, ballX) => map(x, ballX, 0, 1);
export const narrow = (x, ballX) => map(x, ballX, 1, 0);

// Whether these blockers stand on the wider front.
export function isWide(blockers, ballX) {
  for (const b of blockers) if ((b.label === "LT" || b.label === "RT") && Math.abs(b.x - ballX) > 2 * OL_SPACING + 0.2) return true;
  return false;
}

const copyAt = (p, x) => ({ id: p.id, pos: p.pos, label: p.label, role: p.role, x, y: p.y });

// Men as the protection rules read them.
const wing = (p, ballX) => Math.abs(Math.abs(p.x - ballX) - WING_OUT) < 0.05;
export const inNarrow = (men, ballX) => men.map((p) => copyAt(p, p.pos === "TE" && !inline(p, ballX) && !wing(p, ballX) ? p.x : narrow(p.x, ballX)));

const inline = (p, ballX) => p.pos === "TE" && Math.abs(p.x - ballX) < 4.5;

// alignDefender (defense.js) on the wider front.
export function alignFront(role, pos, shell, assign, numbering, ballX, los, press) {
  const moved = new Map();
  const back = (p) => {
    if (!p || !inline(p, ballX)) return p;
    if (!moved.has(p)) moved.set(p, copyAt(p, narrow(p.x, ballX)));
    return moved.get(p);
  };
  const m = {};
  for (const k of Object.keys(numbering.map)) m[k] = back(numbering.map[k]);
  const was = { ...numbering, map: m, L: numbering.L.map(back), R: numbering.R.map(back) };
  const spot = alignDefender(role, pos, shell, assign, was, ballX, los, press);
  return { x: widen(spot.x, ballX), y: spot.y };
}
