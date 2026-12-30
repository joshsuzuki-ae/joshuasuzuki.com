// What the pre-snap models share.
// Seconds of play clock each call at the line takes (engine.js).
export const COST = Object.freeze({ audible: 2, kill: 1.2, hardCount: 1.5, dummy: 1 });
export const costText = (sec) => `−${sec}s`;

export const numOf = (d) => String(d.num || d.label || d.role || "");
export const keepsIn = (p) => p.pos === "RB" || p.pos === "TE" || p.pos === "FB";

// The shape of the screen, which decides how the dock and panels are built.
export function screenShape(w, h) {
  if (h < 500 && w > h) return "short";
  if (w < 640) return "narrow";
  return "wide";
}
