// When a replay gets a long lens's shallow focus and the blur of a
// moving camera, and how much. Only replay cameras qualify: never the
// view through a player's eyes, never under a vision cone, never a wide
// or steep film view.
const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
const ramp = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const num = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);

export const LENS_LIMITS = { long: 16, wide: 36, steep: 0.5, steeper: 0.7 };
// How strongly an automatic replay lens blurs at full strength, and how
// deep a band around the subject stays sharp: at least `near` yards, or
// `band` times half the height of the frame at the subject.
export const LENS_LOOK = { dof: 0.55, near: 4.5, band: 1.6 };

// Fills `out` ({ dof, motion, focus, keep }) for this frame and returns
// it. `dof` and `motion` are 0 when the frame stays sharp.
export function lensFor(frame, camera, settings = {}, out = {}) {
  out.dof = 0; out.motion = 0; out.focus = 20; out.keep = 3;
  if (!frame || !camera || frame.lens === false) return out;
  if (!(frame.replay || frame.contactReplay) || frame.eyes !== undefined) return out;
  if (frame.vision && frame.vision.v) return out;
  const ask = frame.lens && typeof frame.lens === "object" ? frame.lens : null;
  // Film reviewed with the lines down, or drawn over, stays sharp. So
  // does QB1's teach tape, the one replay that carries QB1's own art.
  const art = frame.art;
  if (!ask && ((frame.coach && frame.lines !== false) || (art && (art.tele || art.aids !== undefined || art.coach !== undefined)))) return out;

  const m = camera.matrixWorld.elements;
  const ex = m[12], ey = m[13], ez = m[14], fx = -m[8], fy = -m[9], fz = -m[10];
  const e = camera.projectionMatrix.elements;
  // Vertical field of view, read as it would be on a wide screen.
  const tanV = 1 / e[5], aspect = e[5] / e[0];
  const fov = (2 * Math.atan(aspect < 1.2 ? (tanV * aspect) / 1.2 : tanV) * 180) / Math.PI;
  const L = LENS_LIMITS;
  let k = (1 - ramp(L.long, L.wide, fov)) * (1 - ramp(L.steep, L.steeper, Math.asin(Math.max(-1, Math.min(1, -fz)))));
  if (ask && (ask.dof !== undefined || ask.motion !== undefined)) k = 1;
  if (k < 0.02) return out;

  const scale = num(frame.scale, 1);
  let focus = NaN;
  const at = ask && ask.focus !== undefined ? ask.focus : frame.focus;
  if (typeof at === "number") focus = at;
  else if (at && Number.isFinite(at[0]) && Number.isFinite(at[1])) {
    const z = num(at[2], 1.1 * scale);
    const dx = at[0] - ex, dy = at[1] - ey, dz = z - ez;
    const d = dx * fx + dy * fy + dz * fz;
    // A point well off the axis is not what this shot is about.
    const off = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - d * d));
    if (d > 1 && (ask || off < d * tanV * 1.6)) focus = d;
  }
  if (!(focus > 0)) focus = fz < -0.04 ? Math.min(120, (ez - 1.1 * scale) / -fz) : 25;
  out.focus = Math.max(2, Math.min(200, focus));
  // Keep the players around the subject sharp, and the turf before them.
  out.keep = Math.max(LENS_LOOK.near, out.focus * tanV * LENS_LOOK.band) * Math.max(1, scale * 0.9);
  // A lens asked for outright blurs as much as it asks.
  const full = ask && ask.dof !== undefined ? 1 : LENS_LOOK.dof;
  out.dof = k * full * clamp01(num(settings.dof, 1)) * clamp01(num(ask && ask.dof, 1));
  out.motion = k * clamp01(num(settings.motion, 1)) * clamp01(num(ask && ask.motion, 1));
  return out;
}
