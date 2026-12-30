// Where the hands hang once the ball is gone. The pose is laid out against
// the lower edge of the picture, in arm lengths, so a narrowing lens never
// draws the hands up into view and a look down never finds them.
import { REST } from "./poses.js";
import { REST_PITCH, REST_FOV } from "./view.js";

// The lower edge of the usual picture. Through a narrower lens the hands
// stay where this one puts them.
const EDGE = REST_PITCH - (REST_FOV * Math.PI) / 360;
// min(a, b), the corner rounded over `r`.
const softMin = (a, b, r) => { const d = Math.abs(a - b); return Math.min(a, b) - (d < r ? ((r - d) * (r - d)) / (4 * r) : 0); };

// The inward normal of the edge the resting hands keep under.
export function restEdge(K) {
  const a = softMin(Math.atan2(-K.floor[2], K.floor[1]), EDGE, 0.1);
  K.edge[1] = Math.cos(a); K.edge[2] = -Math.sin(a);
  return K.edge;
}

// [left, up from that edge, on along it] in view space.
export function underEdge(K, v, o = [0, 0, 0]) {
  const c = K.edge[1], s = -K.edge[2];
  o[0] = v[0]; o[1] = v[1] * c + v[2] * s; o[2] = v[2] * c - v[1] * s;
  return o;
}

// The wrist of resting hand `i` (0 left, 1 right). `swing` moves it on
// along the edge, in arm lengths.
export function restAt(K, i, swing = 0, o = [0, 0, 0]) {
  const at = (i ? REST.r : REST.l).at;
  underEdge(K, at, o);
  o[0] *= K.L; o[1] = (o[1] - swing * K.edge[2]) * K.L; o[2] = (o[2] + swing * K.edge[1]) * K.L;
  return o;
}
