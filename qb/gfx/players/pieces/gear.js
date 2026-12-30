// Sleeves, tape, towels and other accessories. See ../hooks.js for what a piece may do.
//
// scripts/qb-players-pack/pieces/gear.py builds towels, back plates and
// elbow sleeves without a texture. Their materials name a kind in
// `gearKit`, carried to the shader in vPl3.z, and vPlAux holds each
// point's place on the piece, from which the surface is drawn here.
import { KIND, linear, lum } from "../util.js";

export const KIT = { towel: 40, plate: 41, elbow: 42 };
const DARK = "#1a1c21", PALE = "#f0efe9";

const fPars = `// 1 inside distance d of an edge at e, softened over w.
float gearIn(float d, float e, float w) { return 1.0 - smoothstep(e - w, e + w, d); }
float gearBand(float x, float a, float b, float w) { return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }`;

const prep = `vec3 gearW = clamp(fwidth(vPlAux), 1e-4, 0.2);`;

const surface = `if (vPl3.z > 39.5 && vPl3.z < 42.5) {
  int gearK = int(vPl3.z + 0.5);
  float gearNear = uPlQ.x;
  if (gearK == 40) {
    // Towel: x across -1..1, y down from the tuck, z 1 on the inner face.
    float gx = vPlAux.x, gy = vPlAux.y, inner = vPlAux.z;
    float ex = 0.075 * (1.0 - abs(gx)), ey = 0.31 * (1.0 - gy);
    float w = clamp(gearW.y * 0.31, 0.0006, 0.02);
    float pleat = 0.5 + 0.5 * cos(gx * 7.854 + 0.5 + 0.8 * gy);
    // Narrower gathers fanning out from the tuck.
    float gather = 0.5 + 0.5 * sin(gx * 17.0 + 2.0 * sin(gy * 4.0 + gx * 3.0) + gy * 3.0);
    float fold = mix(1.0, 0.66 + 0.34 * pleat, smoothstep(0.02, 0.25, gy)) * (1.0 - 0.14 * gather * (1.0 - smoothstep(0.1, 0.7, gy)));
    float tuck = mix(0.62, 1.0, smoothstep(0.0, 0.16, gy));
    // Hem, and a flat woven band above the lower end.
    float hem = gearIn(min(ex, ey), 0.007, w);
    float dobby = gearBand(ey, 0.028, 0.05, w) + gearBand(ey, 0.058, 0.063, w);
    float fineK = gearNear * (1.0 - smoothstep(0.002, 0.006, w));
    float terry = (fine.b - 0.6) * fineK;
    float stitch = gearBand(min(ex, ey), 0.0065, 0.0085, w) * fineK;
    shade = 0.95 * fold * tuck * (1.0 - 0.1 * hem - 0.07 * dobby - 0.12 * stitch) * (1.0 + 0.25 * terry) * mix(1.0, 0.8, inner);
    plOcc = mix(0.55, 1.0, smoothstep(0.0, 0.2, gy)) * mix(0.8, 1.0, pleat) * mix(1.0, 0.6, inner);
    plRough = 0.95;
    plLift = (0.0012 * gather * (1.0 - smoothstep(0.1, 0.7, gy)) + 0.0006 * hem - 0.0004 * dobby + 0.0007 * terry * (1.0 - saturate(dobby))) * gearNear;
  } else if (gearK == 41) {
    // Back plate: x across -1..1, y down 0..1, z 1 on the skirt.
    float gx = vPlAux.x, gy = vPlAux.y, skirt = vPlAux.z;
    float hw = 0.128 * (1.0 - 0.36 * pow(max(gy, 0.0), 1.6));
    vec2 m = vec2(gx * hw, gy * 0.16);
    float w = clamp(gearW.y * 0.16, 0.0005, 0.01);
    float edge = min((1.0 - abs(gx)) * hw, (1.0 - gy) * 0.16);
    float rim = max(gearIn(edge, 0.011, w), smoothstep(0.3, 0.7, skirt));
    // A raised spine down the middle and three vents on each side.
    float spine = gearIn(abs(m.x), 0.016 - 0.006 * gy, 0.004 + w) * smoothstep(0.15, 0.3, gy) * (1.0 - rim);
    float groove = gearBand(edge, 0.02, 0.024, w);
    float vy = (gy - 0.42) / 0.15, row = floor(vy), fy = (fract(vy) - 0.5) * 0.024;
    float vx = abs(m.x) - 0.055 + row * 0.006;
    float vent = gearIn(length(vec2(max(abs(vx) - 0.016, 0.0), fy + vx * 0.25)), 0.0045, w) * step(0.0, vy) * step(vy, 3.0) * (1.0 - rim);
    float top = mix(0.6, 1.0, smoothstep(0.06, 0.3, gy));
    // On a dark plate the vents and spine show as lighter molded edges.
    float dark = 1.0 - smoothstep(0.05, 0.2, dot(vPl0.rgb, PL_W));
    float lipv = gearBand(edge, 0.011, 0.016, w);
    plC = mix(vPl0.rgb + dark * (0.012 * spine + 0.02 * lipv), vPl1.rgb, max(rim, vent * 0.9));
    shade = top * (1.0 - 0.35 * groove) * (1.0 - 0.6 * vent) * (1.0 + 0.06 * spine);
    plOcc = mix(0.6, 1.0, smoothstep(0.0, 0.3, gy)) * (1.0 - 0.4 * skirt);
    plRough = mix(0.3, 0.85, max(rim, vent));
    plShell *= 1.0 - max(rim, vent);
    plLift = (0.0025 * spine - 0.0012 * groove - 0.002 * vent - 0.0015 * rim) * gearNear;
  } else {
    // Elbow sleeve: xy around the arm, +x at the point of the elbow; z along it.
    float ang = atan(vPlAux.y, vPlAux.x), gv = vPlAux.z;
    float w = clamp(gearW.z, 0.002, 0.05);
    float end = min(gv, 1.0 - gv);
    float cuff = gearIn(end, 0.1, w);
    float line = gearBand(end, 0.1, 0.115, w);
    vec2 q = vec2(ang / 1.05, (gv - 0.45) / 0.3);
    float r = length(q);
    float aw = clamp(length(gearW.xy) + gearW.z * 3.0, 0.01, 0.3);
    float pad = gearIn(r, 0.95, aw);
    float seam = gearBand(r, 0.95, 1.05, aw);
    // Quilted cells over the pad.
    vec2 c = vec2(ang * 0.055, gv * 0.17) / 0.03;
    vec2 g = abs(fract(vec2(c.x + c.y, c.x - c.y) * 0.7071) - 0.5);
    float cell = 1.0 - smoothstep(0.15, 0.5, max(g.x, g.y));
    float seen = gearNear * (1.0 - smoothstep(0.02, 0.06, gearW.z));
    cell = mix(0.7, cell, seen);
    float ribs = 0.5 + 0.5 * sin(ang * 48.0);
    float crease = sin(gv * 70.0 + 1.5 * sin(ang * 2.0)) * smoothstep(1.4, 2.6, abs(ang)) * exp(-(gv - 0.43) * (gv - 0.43) * 40.0) * seen;
    shade = (1.0 - 0.12 * cuff - 0.2 * line - 0.22 * seam) * mix(1.0, 0.86 + 0.18 * cell, pad) * (1.0 - 0.08 * ribs * cuff * seen) * (1.0 + 0.08 * crease) * (0.95 + 0.1 * blot);
    shade *= mix(0.75, 1.0, smoothstep(0.0, 0.04, gv));
    // On a dark sleeve the pad and cuffs show as lighter knit.
    float gdark = 1.0 - smoothstep(0.04, 0.16, dot(vPl0.rgb, PL_W));
    plC = vPl0.rgb + gdark * (0.016 * pad * cell + 0.01 * cuff * (0.6 + 0.4 * ribs * seen));
    plOcc = 1.0 - 0.15 * seam - 0.1 * (1.0 - cell) * pad;
    plRough = mix(0.78, 0.6, pad);
    plLift = (0.0009 * pad * cell - 0.0008 * seam + 0.0005 * cuff + 0.0006 * crease) * gearNear;
  }
}`;

// Towels swing from the tuck. Air moves the free end along an arc and a
// ripple runs down the cloth; nothing is pushed into the body.
const towelAt = (c) => ((c && c.head && c.head.mats) || []).findIndex((m) => m && m.gearKit === KIT.towel);
// A pack built without this gear gets no code.
const when = (glsl) => (c) => (towelAt(c) >= 0 ? glsl : "");
const sway = (c, was) => (towelAt(c) >= 0 ? `if (aInfo.z > 0.0 && abs(aInfo.x - ${towelAt(c)}.0) < 0.5) {
  float s = aInfo.z / 255.0, k = s * s;
  float sp = length(uPlSway.xyz);
  vec2 gout = normalize(position.xz - vec2(0.0, 0.02) + vec2(1e-4, 0.0));
  vec2 gside = vec2(gout.y, -gout.x);
  float away = max(dot(uPlSway.xz, gout), 0.0), along = dot(uPlSway.xz, gside);
  float ph = uPlSway.w - s * 5.0 + aAux.x * 5.2;
  float amp = 0.003 + 0.16 * sp;
  float wave = (sin(ph) * 0.7 + sin(ph * 2.0 + 1.0) * 0.3) * amp;
  float push = (away * 1.1 + (wave + amp) * 0.8 + 0.15 * abs(along)) * k;
  float slide = along * 0.8 * k;
  transformed.xz += gout * push + gside * slide;
  // Swinging out lifts the hem.
  transformed.y += (push * push + slide * slide) * 1.8;
} else { ${was} }` : was);

export default {
  name: "gear",
  look(L, c) {
    const have = c.have || {}, worn = L.worn || [];
    const ours = (part) => (have[part] || []).some((k) => ((c.head.pieces[k] || {}).m || []).some((i) => c.head.mats[i] && c.head.mats[i].gearKit));
    // A towel at the back would hang through the plate: move it to a hip.
    if (worn.includes("backplate") && worn.includes("towel_rear") && ours("backplate")) {
      c.drop("towel_rear");
      c.wear(...(c.roll(419) < 0.5 ? ["towel_left", "towel_right"] : ["towel_right", "towel_left"]));
    }
    // Keep the plate apart from the pants behind it.
    const o = L.own && L.own.backplate;
    if (o && ours("backplate") && L.kit && L.kit.pants) {
      const a = linear(o[0]), b = linear(L.kit.pants);
      if (Math.abs(lum(a) - lum(b)) < 0.12 && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.3) L.own.backplate = [lum(b) > 0.3 ? DARK : PALE, o[1]];
    }
  },
  paint(row, m) {
    if (m.kind === KIND.gear && m.gearKit) row[14] = m.gearKit;
    return row;
  },
  blocks: { sway },
  add: { fPars: when(fPars), prep: when(prep), gear: when(surface) },
};
