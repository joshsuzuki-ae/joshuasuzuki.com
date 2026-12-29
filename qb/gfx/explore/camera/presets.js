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
  track: "open",     // held | open | free
  w: 7,              // follow rate while reading
  // throw and catch
  catchFov: 36, catchPitch: 0.3, catchHalf: 5.2, arrive: 1.0, minMove: 1.15, maxMove: 1.9, cutSide: 0.85,
  yaw: 0,            // share of the throw's angle the view turns through
  carry: 0.6,
  rise: 0,           // extra pitch in mid-flight
  // run after catch
  runHalf: 5.0, runPitch: 0.31, runW: 8, lead: 0.45, runSide: 0.9, runAt: 0.62,
  // whistle
  push: 0.85, sackHalf: 4.2,
};

export const PRESETS = {
  // Low and close behind the quarterback on a wide lens.
  low: { ...BASE, label: "Low wide lens", fov: 50, pitch: 0.24, catchFov: 46, catchPitch: 0.26, runPitch: 0.27, minMove: 1.0 },
  // Further back on a long lens, which keeps far receivers larger.
  long: { ...BASE, label: "Long lens", fov: 30, pitch: 0.3, catchFov: 28, runPitch: 0.3 },
  // Steeper, for separation between players in depth.
  high: { ...BASE, label: "High", fov: 38, pitch: 0.45, catchPitch: 0.42, runPitch: 0.42 },
  // One fixed shot for the whole read, framed at the snap.
  held: { ...BASE, label: "Held read", track: "held", ahead: 2.6, w: 7 },
  // Turns toward the throw like a cable camera.
  swing: { ...BASE, label: "Swinging", yaw: 0.35, minMove: 1.0, carry: 0.8 },
  // The recommended balance.
  director: { ...BASE, label: "Director" },
};

export const presetOf = (p) => (typeof p === "object" && p ? { ...BASE, ...p } : PRESETS[p] || PRESETS.director);
