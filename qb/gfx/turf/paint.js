// Paint on the grass: lines, numerals, end zones and the apron.

export const DRY_LINES = /* glsl */ `
  // The six-foot white border, with a stripe of the home color let into it.
  float border = gBand(ins.z + 1.0, 1.0, bpx);
  ln = max(ln, border);
  vec3 white = vec3(0.6, 0.61, 0.585) * mix(1.0, shade, 0.85) * (1.0 + 0.02 * g.tone);
  float w = ln * keep;
  alb = mix(alb, white, max(w, num.y * 0.08 * keep));
  if (border > 0.0) alb = mix(alb, uZone * shade, gBand(ins.z + 1.72, 0.1, bpx) * keep * 0.9);
  painted = max(painted, w);
`;

export const paintPars = (W) => /* glsl */ `
// grass: albedo of the turf here. keep: how much paint the blades hold.
// shade: the canopy's own light and dark, carried into the paint.
vec3 tPaint(vec3 grass, Ground g, vec2 p, vec2 dx, vec2 dy, vec2 ft, float cov, float shade, out float painted){
  vec3 ins = tIn(p);
  float bpx = abs(ins.x - ins.z) < 1e-3 ? ft.x : ft.y;
  float onField = gEdge(ins.z, bpx);
  float keep = cov * (1.0 - 0.22 * g.wear) * (1.0 - 0.9 * g.divot);
  // The apron is a deeper, cooler cut.
  vec3 alb = grass * mix(vec3(0.74, 0.8, 0.8), vec3(1.0), onField);
  painted = 0.0;
  float zone = gEdge(-ins.y, ft.y) * onField;
  ${W.under}
  if (zone > 0.0) {
    vec2 z = gZone(p);
    vec2 wd = gWord(z, dx, dy, ft), tr = gTrim(z, ft);
    vec3 zc = uZone * mix(0.86, 1.08, tr.y);
    zc = mix(mix(zc, uTrim, tr.x), uEdge, wd.y);
    zc = mix(zc, uText, wd.x);
    painted = zone * mix(1.0, keep, 0.5);
    alb = mix(alb, zc * shade * (1.0 + 0.025 * g.tone), painted);
    ${W.zone}
  }
  vec2 num = gNums(p, dx, dy, ft);
  float ln = max(gLines(p, ft, ins.x, ins.y, onField), num.x);
${W.lines}
  // The team areas, between the thirty-yard lines.
  if (ins.x < -2.5 && ins.x > -11.5 && abs(p.y - 50.0) < 21.5) {
    float o = -ins.x, e = 20.0 - abs(p.y - 50.0);
    float front = gBand(o - 4.0, LW, ft.x) * gTrain(p.y, 1.0, 0.17, ft.y) * gEdge(e, ft.y);
    float ends = gBand(e, LW, ft.y) * gTrain(o, 1.0, 0.17, ft.x) * gEdge(o - 2.0, ft.x) * gEdge(10.5 - o, ft.x);
    float back = gBand(o - 10.5, LW, ft.x) * gTrain(p.y, 1.0, 0.17, ft.y) * gEdge(e, ft.y);
    float dash = max(front, max(ends, back)) * ${W.snow ? "0.8" : "keep"};
    alb = mix(alb, ${W.snow ? "TLINE" : "vec3(0.62, 0.46, 0.06)"} * shade, dash);
    painted = max(painted, dash);
  }
  ${W.over}
  return alb;
}`;

// Declarations and statements added to the turf's shaders (see glsl.js).
export const hooks = (W) => ({});
// Runtime state of this part (see turf.js).
export const part = (ctx) => null;

// In the ground's body. Sets `alb` and `painted`.
export const paintEdge = (W) => /* glsl */ `
float edgeK = 1.0 - smoothstep(0.01, 0.03, px);
vec2 pp = gp + ((cn.rg - 0.5) * 0.022 + tf.gb * 0.0025) * edgeK;
float cov = mix(0.96, 0.82 + 0.18 * smoothstep(0.15, 0.55, hv), nearK);
float pshade = clamp(1.0 + (grain - 1.0) * (0.7 - 0.3 * nearK) + (hv - 0.5) * 0.25 * nearK, 0.55, 1.2);
float painted;
vec3 alb = tPaint(grass, g, pp, gx, gy, max(ft, vec2(0.006)), cov, pshade, painted);`;

