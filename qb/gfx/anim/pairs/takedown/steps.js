// Footsteps through a struggle, laid out once along the path the bodies
// are expected to take. A foot on the ground stays where it was put down.
import { clamp, lerp, sat, wrap } from "../math.js";

const ease = (x) => { x = sat(x); return x * x * (3 - 2 * x); };

// `track`: samples `dt` apart from time 0, each { at: [[x, y], [x, y]],
// hip: [[x, y, z], [x, y, z]], yaw }. `o`: { until, reach, stride, churn,
// phase, lift, k, rest }. `until` is when the feet leave the ground for
// good; with `rest` they are put down there and stay.
export function laySteps(track, dt, o) {
  const n = track.length, end = Math.min(o.until, (n - 1) * dt), k = o.k;
  const idx = (t) => clamp(Math.round(t / dt), 0, n - 1);
  const mid = (i) => [(track[i].at[0][0] + track[i].at[1][0]) / 2, (track[i].at[0][1] + track[i].at[1][1]) / 2];

  // The pace of the steps follows the ground the body covers.
  const ph = new Float32Array(n), sp = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2), A = mid(a), B = mid(b);
    sp[i] = b > a ? Math.hypot(B[0] - A[0], B[1] - A[1]) / ((b - a) * dt) : 0;
  }
  ph[0] = o.phase;
  for (let i = 1; i < n; i++) ph[i] = ph[i - 1] + dt * clamp(o.churn + sp[i] / o.stride, o.churn, 2.5);
  const timeOf = (c) => {
    if (c <= ph[0]) return (c - ph[0]) / clamp(o.churn + sp[0] / o.stride, o.churn, 2.5);
    let i = 1;
    while (i < n - 1 && ph[i] < c) i++;
    const r = Math.max(1e-6, ph[i] - ph[i - 1]);
    return (i - 1 + (c - ph[i - 1]) / r) * dt;
  };
  // How far a foot may stand from under its hip.
  const room = (i, f) => {
    const h = track[i].hip[f][2] - 0.12 * k, R = o.reach;
    return Math.sqrt(Math.max(0.04, R * R - h * h));
  };
  const fits = (i, f, x, y) => Math.hypot(x - track[i].hip[f][0], y - track[i].hip[f][1]) <= room(i, f);

  const feet = [[], []];
  for (let f = 0; f < 2; f++) {
    const list = feet[f];
    let c = Math.floor(ph[0] + f * 0.5) - f * 0.5;
    for (let guard = 0; guard < 24; guard++, c += 1) {
      const on = timeOf(c), len = timeOf(c + 1) - on, v = sp[idx(on)];
      const duty = clamp(lerp(0.62, 0.36, sat(v / 5)), 0.3, 0.62);
      let off = on + duty * len;
      if (off <= 0) continue;
      if (on >= end - 0.06 && list.length) break;
      const a = Math.max(on, 0), b = Math.min(off, end);
      const i = idx((a + b) / 2), T = track[i];
      let x = T.at[f][0], y = T.at[f][1];
      // Brought in under the hip where it would be out of reach.
      const H = T.hip[f], d = Math.hypot(x - H[0], y - H[1]), r = room(i, f) * 0.85;
      if (d > r) { x = H[0] + ((x - H[0]) * r) / d; y = H[1] + ((y - H[1]) * r) / d; }
      // Lifted before the leg runs out.
      for (let j = i; j <= idx(off) && j * dt < end; j++) if (!fits(j, f, x, y)) { off = Math.max(a + 0.07, j * dt); break; }
      let from = on;
      for (let j = i; j >= idx(on); j--) if (!fits(j, f, x, y)) { from = Math.min(j * dt, off - 0.07); break; }
      const prev = list[list.length - 1];
      if (prev) {
        // A long step takes longer.
        const need = clamp(Math.hypot(x - prev.x, y - prev.y) / 5, 0.18, 0.34);
        if (from - prev.off < need) { prev.off = Math.max(prev.on + 0.06, from - need); from = Math.max(from, prev.off + need * 0.9); }
      }
      if (off <= from) off = from + 0.06;
      list.push({ on: from, off, x, y, yaw: T.yaw, lift: o.lift * lerp(0.6, 1.1, sat(v / 4)) * k });
      if (on >= end) break;
    }
    const last = list[list.length - 1];
    if (o.rest) {
      const i = n - 1, T = track[i], x = T.at[f][0], y = T.at[f][1];
      if (last && Math.hypot(last.x - x, last.y - y) < 0.12) { last.off = Infinity; continue; }
      const on = end + (f ? 0.1 : 0);
      if (last) last.off = Math.max(last.on + 0.05, Math.min(last.off, on - 0.24));
      list.push({ on: last ? Math.max(on, last.off + 0.2) : on, off: Infinity, x, y, yaw: T.yaw, lift: 0.1 * k });
    } else if (last) {
      // The last foot down holds until it is taken up into the fall.
      let off = Math.max(last.off, end);
      for (let j = idx(last.off); j < n && j * dt < off; j++) if (!fits(j, f, last.x, last.y)) { off = Math.max(last.off, j * dt); break; }
      last.off = off;
      const H = track[idx(off)].hip[f];
      last.rel = [last.x - H[0], last.y - H[1]];
    }
  }
  return { feet, end };
}

// Where foot `f` is at `t`: { x, y, z (above the ground), yaw, down 0..1
// through a stance or -1, up 0..1 through a swing, gone: seconds since
// its last stance ended, or -1 }.
export function stepAt(S, f, t, out) {
  const L = S.feet[f];
  let i = 0;
  while (i < L.length - 1 && t >= L[i + 1].on) i++;
  const A = L[i], B = L[i + 1];
  out.gone = -1;
  if (t <= A.off || !B) {
    out.x = A.x; out.y = A.y; out.z = 0; out.yaw = A.yaw; out.up = 0;
    out.down = A.off === Infinity ? 0.3 : sat((t - A.on) / (A.off - A.on));
    if (!B && t > A.off) { out.gone = t - A.off; out.rel = A.rel; }
    return out;
  }
  const u = sat((t - A.off) / (B.on - A.off));
  // Off the ground before it travels, and down after it has arrived.
  const w = ease((u - 0.03) / 0.94), s = Math.sin(Math.PI * u);
  out.x = lerp(A.x, B.x, w); out.y = lerp(A.y, B.y, w);
  out.z = B.lift * Math.pow(s, 0.85);
  out.yaw = A.yaw + wrap(B.yaw - A.yaw) * w;
  out.down = -1; out.up = u;
  return out;
}
