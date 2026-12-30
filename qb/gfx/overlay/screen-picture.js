// The penalty flag on the turf (js/gameday/screen-picture.js). It belongs
// to the play itself, so the broadcast replay keeps it too.
import { FLAG_CLOTH as C, flagAt, flagShape } from "../../js/gameday/screen-picture.js";
import { RIB, DIAL } from "./shapes.js";

const CLOTH = { key: 0.05, keyA: 0.6, glow: 0.35, glowA: 0.22, least: 2.5 };
const ON_SNOW = { key: 0.08, keyA: 0.85, glow: 0.2, glowA: 0.15, least: 2.8 };
const PLAIN = { key: 0, keyA: 0, glow: 0, glowA: 0, least: 0 };

export function drawFlag(shapes, frame, { snow = false, calm = false } = {}) {
  const s = frame.state;
  if (!s || frame.huddle) return false;
  const tape = frame.tape;
  const f = flagAt(s, tape ? tape.phase : s.phase, tape ? (tape.step + 1) / 60 : (s.t || 0) + (frame.lead || 0));
  if (!f) return false;
  const g = flagShape(calm ? { ...f, size: 1 } : f, frame.scale || 1), fin = snow ? ON_SNOW : CLOTH;
  if (!calm && f.ring < 1) shapes.dial(f.x, f.y, (0.8 + 1.6 * f.ring) * g.k, 0.12 * g.k, DIAL.RING, C.color, 0.85 * (1 - f.ring), fin, { open: 2 });
  // One dash the length of the piece gives it squarer corners.
  const piece = (pts, len, w, color) => shapes.ribbon(pts, RIB.ROUTE, color, w, 1, fin, { dash: [len * 1.01, len * 2] });
  shapes.ribbon(g.neck, RIB.ROUTE, C.color, 0.1 * g.k, 1, fin, { head: g.neckLen, half: g.neckHalf });
  piece(g.flap, g.flapLen, g.flapW, C.fold);
  piece(g.tail, g.tailLen, g.tailW, C.color);
  shapes.ribbon(g.fold, RIB.ROUTE, C.fold, g.foldW, 0.85, PLAIN);
  shapes.dial(g.knot.x, g.knot.y, g.knot.r, 0.1, DIAL.DOT, C.knot, 1, fin, { open: 1.8 });
  return true;
}
