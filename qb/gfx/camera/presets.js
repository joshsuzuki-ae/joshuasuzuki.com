// Candidate gameplay framings. Angles: fov vertical degrees, pitch radians
// down. `half` values are half the view's height in yards at the subject,
// so the size a player gets does not depend on the lens.
const BASE = {
  fov: 38, pitch: 0.3, pad: 0.9, head: 2.5,
  top: 0.1,          // least share of the screen left above the play pre-snap
  anchor: 0.8,       // 1 seats the play on the bottom of the safe area
  minHalf: 6.5,
  ahead: 0.7,        // seconds of route looked ahead while reading
  above: 4,          // yards kept beyond each receiver for the man over him
  track: "open",     // open: only widens | held: solved before the snap | free: follows both ways
  w: 7,              // follow rate while reading
  // throw and catch
  catchFov: 36, catchPitch: 0.3, catchHalf: 5.2, arrive: 1.0, minMove: 1.25, ease: 1, cutSide: 0.8, catchAt: 0.64,
  close: 0,          // share of the flight the move waits before closing in
  yaw: 0,            // share of the throw's angle the view turns through
  carry: 0.6,
  // run after catch
  runHalf: 5.0, runPitch: 0.31, runW: 8, lead: 0.45, runSide: 0.9, runAt: 0.62,
  // whistle
  push: 0.88, sackHalf: 5.4,
};

export const PRESETS = {
  // Low and close behind the quarterback on a wide lens.
  low: { ...BASE, label: "Low wide lens", fov: 50, pitch: 0.24, catchFov: 46, catchPitch: 0.26, runPitch: 0.27, runHalf: 5.6, minMove: 1.1 },
  // Further back on a long lens, which keeps far receivers larger.
  long: { ...BASE, label: "Long lens", fov: 26, pitch: 0.32, catchFov: 26, catchPitch: 0.32, runPitch: 0.32 },
  // Steeper, for separation between players in depth.
  high: { ...BASE, label: "High", fov: 38, pitch: 0.45, catchPitch: 0.42, runPitch: 0.42 },
  // One fixed shot for the whole read, framed at the snap.
  held: { ...BASE, label: "Held read", track: "held", ahead: 2.6, w: 7 },
  // Turns toward the throw like a cable camera.
  swing: { ...BASE, label: "Swinging", yaw: 0.35, minMove: 1.0, carry: 0.8 },
  // A shot that keeps tightening on whoever is left.
  free: { ...BASE, label: "Free follow", track: "free", w: 5 },
  // The targets drawn from the Madden and broadcast references: console
  // lens and angle, a read solved before the snap, a later and looser close.
  console: { ...BASE, label: "Reference targets", fov: 44, pitch: 0.33, pad: 1.4, track: "held", ahead: 2.0, catchFov: 42, catchPitch: 0.31, catchHalf: 7.4, catchAt: 0.68, close: 0.3, runHalf: 6.6, runPitch: 0.3, lead: 0.3, runAt: 0.72, sackHalf: 5.4 },
  // The recommended balance, with the move to the catch slightly eased.
  // `read` pushes in after the snap (qb1-push.js; overrides go in it).
  director: { ...BASE, label: "Director", fov: 34, pitch: 0.33, anchor: 0.9, read: {}, catchFov: 32, catchPitch: 0.32, catchHalf: 5.6, minMove: 1.6, ease: 1.18, yaw: 0.1, runHalf: 5.2, runPitch: 0.33, lead: 0.35 },
};

export const presetOf = (p) => (typeof p === "object" && p ? { ...BASE, ...p } : PRESETS[p] || PRESETS.director);
