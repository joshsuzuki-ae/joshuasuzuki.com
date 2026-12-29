// Idle life for the posed people. Each figure's few joint angles are worked
// out here once a frame; the vertex shader bends the body by them.

// Texels per figure: (head, yaw) (feet, shift) (hips, twist)
// (right elbow, angle) (left elbow, angle) (facing xy, lean, nod)
// (crossfade, level fading out).
export const RIG = 7;
const TABLE_W = 512, COLS = Math.floor(TABLE_W / RIG);
const slot = (i, k) => ((i % COLS) * RIG + k + Math.floor(i / COLS) * TABLE_W) * 4;

const { sin, cos, floor, max, min } = Math;
const hash = (n) => { const s = sin(n * 127.1 + 311.7) * 43758.5453; return s - floor(s); };
const ease = (t) => { t = min(1, max(0, t)); return t * t * (3 - 2 * t); };
// Holds a value for a while, then eases to another. -1..1.
function drift(t, seed, every, glide = 0.9) {
  const u = t / every + seed * 17, i = floor(u), k = (u - i) * every;
  const a = hash(i + seed * 91), b = hash(i + 1 + seed * 91);
  return (a + (b - a) * ease(k / glide)) * 2 - 1;
}
// A burst of activity now and then: 0 at rest, 1 under way.
function burst(t, seed, every, share) {
  const u = t / every + seed * 13, i = floor(u), k = (u - i) * every, len = every * share * (0.7 + 0.5 * hash(i * 3.1 + seed * 57));
  return ease(k / 0.5) * ease((len - k) / 0.6);
}

// Styles baked into people.glb.
const IDLE = 0, GESTURE = 1, CLAP = 2, FOLLOW = 3, POINT = 4;

export function createMotion(men, table, place) {
  const D = table.data;
  const seat = (it) => {
    const f = it.f, [sway, turn, twist = 0, style = IDLE] = f.move;
    it.rig = { sway, turn, twist, style };
    const el = f.el || [0, 0, 0, 0, 0, 0];
    table.set(it.id, ...place(it, ...f.head), 0, ...place(it, 0, 0, 0).slice(0, 2), it.z || 0, 0, ...place(it, ...f.hip), 0, ...place(it, el[0], el[1], el[2]), 0, ...place(it, el[3], el[4], el[5]), 0, cos(it.yaw), sin(it.yaw), 0, 0, 1, -1, 0, 0);
  };
  men.forEach(seat);
  return {
    seat,
    pose(it, t) {
      const { sway, turn, twist, style } = it.rig, s = it.seed;
      const a = slot(it.id, 0), b = slot(it.id, 1), c = slot(it.id, 2), r = slot(it.id, 3), l = slot(it.id, 4), e = slot(it.id, 5);
      // Weight shifts slowly from foot to foot; the chest breathes.
      D[b + 3] = drift(t, s, 4.5, 1.6) * 0.03 * sway;
      D[c + 3] = (drift(t, s + 0.37, 5.3, 1.4) * 0.09 + it.gaze * 0.35) * twist;
      D[e + 2] = (sin(t * 1.6 + s * 30) * 0.006 + drift(t, s + 0.71, 6.1, 1.5) * 0.025) * Math.min(1, max(twist * 1.2, sway));
      D[a + 3] = (it.gaze * (1 - 0.35 * twist) + drift(t, s + 0.13, 2.7, 0.55) * 0.38) * turn;
      let nod = drift(t, s + 0.52, 3.9, 0.7) * 0.07 * turn, right = 0, left = 0;
      switch (style) {
        case IDLE: break;
        case GESTURE: {
          const g = burst(t, s, 5, 0.6);
          right = -0.2 + g * (0.25 + 0.13 * sin(t * 7 + s * 20));
          nod += g * 0.05 * sin(t * 8);
          break;
        }
        case CLAP: {
          const g = burst(t, s, 6, 0.45), open = 0.5 - 0.5 * cos(t * 17 + s * 40);
          right = 0.05 + g * open * 0.26;
          left = right;
          break;
        }
        case FOLLOW:
          D[c + 3] = sin(t * 0.35 + s * 20) * 0.1;
          D[e + 2] = 0; D[b + 3] = 0;
          break;
        case POINT: {
          const g = burst(t, s, 7, 0.4);
          right = -0.5 * (1 - g) + g * 0.04 * sin(t * 9);
          break;
        }
        default: break;
      }
      D[r + 3] = right; D[l + 3] = left;
      D[e + 3] = nod;
    },
    fade(it) { const o = slot(it.id, 6); D[o] = it.fade; D[o + 1] = it.from; },
    done() { table.tex.needsUpdate = true; },
  };
}
