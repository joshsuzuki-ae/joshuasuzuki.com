// Pants, pads, belt and socks. See ../hooks.js for what a piece may do.
// scripts/qb-players-pack/pieces/pants.py bakes the pads and folds and
// marks each material it prepared; the stripe, the belt's fittings and the
// sock tops are drawn here so that their edges stay clean up close.
import { KIND, f, lum, kitColor as col } from "../util.js";

const TAG = { cloth: 10, belt: 11, buckle: 12, sock: 13 };
const fits = (c) => (c && c.head && Array.isArray(c.head.pants) ? c.head.pants : null);
const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const distinct = (a, b) => contrast(a, b) > 1.35 || apart(a, b) > 0.3;

// The first candidate that stands out from every color in `from`.
function pick(list, from, fallback) {
  for (const hex of list) {
    if (!hex || !/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) continue;
    const c = col(hex);
    if (from.every((o) => distinct(c, o))) return c;
  }
  return fallback;
}

const put = (row, at, c) => { row[at] = c[0]; row[at + 1] = c[1]; row[at + 2] = c[2]; };

// Per body: hem height, waist height, half width of the stripe, half the belt's length.
const table = (list) => `vec4 pantsFit(float i) {
${list.map((b, i) => (b ? `  if (i < ${f(i + 0.5)}) return vec4(${f(b.hem)}, ${f(b.waist)}, ${f(b.hw)}, ${f(b.arc)});` : "")).join("\n")}
  return vec4(0.53, 1.19, 0.016, 0.55);
}`;

export default {
  name: "pants",

  look(L, c) {
    if (!fits(c) || !L.kit) return;
    const u = c.uni || {}, k = L.kit;
    const pants = col(k.pants), stripe = col(k.pants_trim || k.pants), sock = col(k.socks || k.pants);
    const more = [k.pants_trim2, u.outline, u.number, u.trim, u.jersey, u.stripe];
    // Pinstripes beside the stripe take a second team color when one stands out.
    L.pantsPin = pick(more, [pants, stripe], stripe);
    // Rings round the sock top.
    L.pantsRing = pick([k.pants_trim2, k.pants, u.number, u.outline, u.trim, u.jersey], [sock], lum(sock) > 0.3 ? col("#1c1d21") : col("#ecebe5"));
  },

  paint(row, m, L) {
    const tag = m.pants && TAG[m.pants[0]];
    if (!tag || (m.kind !== KIND.gear && m.kind !== KIND.sock)) return;
    row[14] = tag; row[15] = m.pants[1];
    if (tag === TAG.cloth && L.pantsPin) put(row, 8, L.pantsPin);
    if (tag === TAG.sock && L.pantsRing) put(row, 4, L.pantsRing);
    if (tag === TAG.belt) put(row, 0, row.slice(0, 3).map((v) => v * 1.5 + 0.014));
    if (tag === TAG.buckle) put(row, 0, [0.5, 0.51, 0.54]);
  },

  add: {
    fPars: (c) => (fits(c) ? `${table(fits(c))}
float pantsIn(float d, float e) { return 1.0 - smoothstep(-e, e, d); }
float pantsLine(float d, float w, float e) { return (1.0 - smoothstep(w - e, w + e, abs(d))) * min(1.0, w / e * 1.5); }
float pantsBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }` : ""),

    prep: (c) => (fits(c) ? `float pantsE = clamp(length(fwidth(vPlRest)) * 0.6, 0.0004, 0.02);` : ""),

    gear: (c) => (fits(c) ? `if (vPl3.z > 9.5 && vPl3.z < 12.5) {
  vec4 pfit = pantsFit(vPl3.w);
  float e = pantsE, y = vPlRest.y;
  if (vPl3.z < 10.5) {
    // One band down the outside of each leg, a pinstripe either side.
    float d = abs(vPlAux.x), hw = pfit.z, outer = smoothstep(0.02, 0.05, vPlAux.y);
    float band = pantsIn(d - hw, e) * outer;
    float pin = pantsIn(abs(d - hw - 0.0105) - 0.0045, e) * outer * min(1.0, 0.009 / e);
    plC = mix(mix(vPl0.rgb, vPl2.rgb, pin), vPl1.rgb, band);
    float ink = max(band, pin);
    // Sewn-on tape sits a little proud of the cloth.
    float near = 1.0 - smoothstep(0.002, 0.006, e);
    plLift += 0.0006 * (1.0 - smoothstep(-0.002, 0.002, d - hw)) * outer * near;
    float edge = pantsLine(d - hw - 0.001, 0.0012, e) * outer * near;
    shade = mix(shade, 0.4 + 0.6 * shade, ink * 0.5) * (1.0 - 0.18 * edge);
    // Creases and seams must show on dark cloth too.
    float dark = 1.0 - smoothstep(0.03, 0.2, dot(plC, PL_W));
    plC += dark * 0.08 * max(0.94 - shade, 0.0);
    plN *= 1.0 + 0.3 * dark;
  } else if (vPl3.z < 11.5) {
    float s = vPlAux.x, h = vPlAux.y, a = abs(s), half_ = pfit.w;
    float near = 1.0 - smoothstep(0.003, 0.008, e);
    // The free end of the strap, lying over the belt to the wearer's left.
    float tip = 0.115;
    float tail = pantsBox(vec2(s - tip * 0.5, h), vec2(tip * 0.5, 0.014), 0.011);
    tail = max(tail, -s - 0.02);
    float onTail = pantsIn(tail, e);
    float hole = pantsIn(length(vec2((fract((s - 0.05) / 0.018) - 0.5) * 0.018, h)) - 0.0025, e) * step(0.05, s) * step(s, 0.104) * near;
    // Stitching along both edges.
    float dash = mix(1.0, 0.55 + 0.45 * step(0.35, fract(s / 0.007)), 1.0 - smoothstep(0.001, 0.0025, e));
    float stitch = pantsLine(abs(h) - 0.0105, 0.0009, e) * dash * near;
    // Belt loops in the pants' cloth.
    float lp = min(min(abs(a - 0.15), abs(a - half_ * 0.6)), min(abs(a - half_ * 0.82), half_ - a));
    float loopD = lp - 0.0065;
    float loop = pantsIn(loopD, e);
    float rimL = 1.0 - smoothstep(0.0, 0.008, loopD);
    float lip = smoothstep(0.011, 0.018, abs(h));
    vec3 leather = vPl0.rgb * (1.0 + 0.6 * onTail) * (1.0 - 0.45 * lip) * (1.0 - 0.6 * rimL);
    leather *= 1.0 - 0.5 * (1.0 - smoothstep(0.0, 0.006, tail)) * (1.0 - onTail);
    leather = mix(leather, vPl0.rgb * 2.6 + 0.02, stitch * 0.6);
    leather *= 1.0 - 0.8 * hole;
    float bar = pantsLine(abs(h) - 0.0145, 0.0012, e);
    vec3 cloth = vPl1.rgb * (0.85 - 0.3 * smoothstep(0.002, 0.0065, lp) - 0.25 * bar);
    plC = mix(leather, cloth, loop);
    shade = 1.0;
    plRough = mix(0.42, 0.7, loop);
    plCloth = loop;
    plOcc = 1.0 - 0.3 * rimL * (1.0 - loop);
    plLift += near * (0.0015 * (1.0 - smoothstep(-0.003, 0.002, tail)) + 0.003 * (1.0 - smoothstep(-0.004, 0.002, loopD)) - 0.001 * hole - 0.0004 * stitch);
  } else {
    // A buckle: bright faces, darker inside the frame.
    float inner = pantsIn(pantsBox(vPlAux.xy, vec2(0.021, 0.015), 0.004), e) * step(vPlAux.z, 0.004);
    shade = mix(1.0, 0.55, inner) * mix(0.6, 1.0, smoothstep(-0.002, 0.004, vPlAux.z));
    plRough = 0.32; plMetal = 0.6;
  }
}` : ""),
  },

  blocks: {
    sock: (c, was) => (fits(c) ? `if (vPl3.z > 12.5 && vPl3.z < 13.5) {
  float e = pantsE, t = vPlAux.y;
  float span = 0.49; // yards per unit of vPlAux.x
  float cut = (vPlAux.x - uPlSock.w) * span;
  float two = step(0.0, uPlSock.w);
  float upper = mix(1.0, smoothstep(-e, e, cut), two);
  plC = mix(uPlSock.rgb, vPl0.rgb, upper);
  // A turned welt where the colored leg ends over the white.
  float welt = two * (1.0 - smoothstep(0.0, 0.012, -cut)) * (1.0 - upper);
  float roll = two * plBand(cut, 0.0, 0.016, e);
  // The finished top: a thicker cuff under the hem and two knitted rings.
  float cuff = 1.0 - smoothstep(0.062 - e, 0.062 + e, t);
  float rings = max(plBand(t, 0.026, 0.037, e), plBand(t, 0.044, 0.050, e));
  plC = mix(plC, vPl1.rgb, rings);
  float under = 1.0 - smoothstep(0.0, 0.022, t);
  float groove = pantsLine(t - 0.064, 0.002, e);
  shade *= (1.0 - 0.35 * under) * (1.0 - 0.25 * groove) * (1.0 - 0.3 * welt) * (1.0 + 0.04 * cuff);
  plOcc *= (1.0 - 0.4 * under) * (1.0 - 0.3 * welt);
  float near = 1.0 - smoothstep(0.003, 0.008, e);
  plLift += near * (0.0014 * (1.0 - smoothstep(0.058, 0.066, t)) + two * 0.0014 * smoothstep(-0.002, 0.004, cut) * (1.0 - smoothstep(0.01, 0.03, cut)));
  shade *= 1.0 + 0.05 * roll;
} else { ${was} }` : was),
  },
};
