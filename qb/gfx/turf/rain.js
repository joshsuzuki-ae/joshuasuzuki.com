// Rain on the turf. Fills in the pieces of W that ../weather/turf.js lists.

const num = (v) => { const r = +(+v).toFixed(5); return Number.isInteger(r) ? r.toFixed(1) : String(r); };
const FOUR = [0, 1, 2, 3];
const tintOf = (c) => { const m = Math.max(...c, 1e-3); return c.map((v) => v / m); };

// The shortcuts below copy parts of weather's shaders. Each is used only
// while that shader still reads as it did when copied.
const body = (glsl, sig) => {
  const i = (glsl || "").indexOf(sig);
  return i < 0 ? "" : glsl.slice(i, glsl.indexOf("\n}", i) + 2).replace(/\s+/g, " ");
};
const GUST_WAS = "float wxGustAt(vec2 p){ float s = dot(p, uWxAir.xy), c = dot(p, vec2(-uWxAir.y, uWxAir.x)), t = uWxGust.x * (4.0 + uWxAir.w); return clamp(0.5 + 0.3 * sin((s - t) * 0.11 + sin(c * 0.07) * 1.5) + 0.2 * sin((s - t * 1.3) * 0.29 + c * 0.13), 0.0, 1.0); }";
const MIRROR_WAS = "vec3 wxReflect(vec3 p, vec3 R, float rough){ vec3 env = mix(uWxMirrorLo.rgb, uWxMirrorHi.rgb, smoothstep(0.05, 0.4, R.z)); float wide = mix(0.05, 0.3, rough); vec2 a = normalize(R.xy + 1e-5); for (int i = 0; i < 4; i++) { vec3 D = normalize(uWxBankAt[i].xyz - p); vec2 b = normalize(D.xy + 1e-5); float side = a.x * b.y - a.y * b.x, up = R.z - D.z; float f = step(0.0, dot(a, b)) * exp(-(side * side) / (wide * wide) - up * up / (0.04 + 0.5 * rough)); env += uWxBankCol[i].rgb / max(max(uWxBankCol[i].r, max(uWxBankCol[i].g, uWxBankCol[i].b)), 1e-3) * (f * uWxBankCol[i].w); } return env; }";

// The main wave of wxGustAt, as strong overall as both of its waves. It
// stays in step with the gusts that bend the blades.
const GUST = /* glsl */ `
if (uWxAir.w > 3.0) {
  float tRainS = dot(gp, uWxAir.xy) - uWxGust.x * (4.0 + uWxAir.w);
  float tRainC = dot(gp, vec2(-uWxAir.y, uWxAir.x));
  float tRainG = 0.36 * sin(tRainS * 0.11 + 1.5 * sin(tRainC * 0.07));
  sheen += tRainG * (saturate((uWxAir.w - 3.0) / 7.0) * 0.12 * dot(uWxAir.xy, -V.xy) * g.relief);
}`;

// For each bank, another that hangs so near it that their streaks overlap,
// or -1. Venues hang each bank close to its direction.
export function bankPartners(banks) {
  const flat = FOUR.map((i) => {
    const b = banks[i];
    if (!b || !(b.glint > 0) || !b.dir) return null;
    const l = Math.hypot(b.dir[0], b.dir[1]);
    return l > 1e-3 ? [b.dir[0] / l, b.dir[1] / l] : null;
  });
  return FOUR.map((i) => {
    let best = -1, most = 0.8;
    for (const j of FOUR) {
      if (j === i || !flat[i] || !flat[j]) continue;
      const k = flat[i][0] * flat[j][0] + flat[i][1] * flat[j][1];
      if (k > most) { most = k; best = j; }
    }
    return best;
  });
}

// wxReflect for the ground, at roughness mix(0.5, 0.25, pool). Banks hang
// far enough apart that one of them, the one nearest the reflected ray,
// carries nearly all of their light.
function nightMirror(banks) {
  const on = FOUR.filter((i) => banks[i] && banks[i].glint > 0);
  const t0 = tintOf(banks[0].color);
  const same = on.every((i) => tintOf(banks[i].color).every((v, c) => Math.abs(v - t0[c]) < 0.02));
  const four = (c) => `vec4(${FOUR.map((i) => `uWxBankAt[${i}].${c}`).join(", ")})`;
  const off = on.length < 4 ? ` - vec4(${FOUR.map((i) => (on.includes(i) ? "0.0" : "1e6")).join(", ")})` : "";
  const mate = bankPartners(banks);
  const pairs = [...new Set(FOUR.filter((i) => mate[i] >= 0).map((i) => [Math.min(i, mate[i]), Math.max(i, mate[i])].join(",")))].map((s) => s.split(",").map(Number));
  const streak = (i) => (same ? `gl += tRainStreak(${i}, p, a, R.z, kw, ku);` : `env += tRainTint(${i}) * tRainStreak(${i}, p, a, R.z, kw, ku);`);
  const more = pairs.map(([i, j]) => `\n  if (bi == ${i} || bi == ${j}) ${streak(`bi == ${i} ? ${j} : ${i}`)}`).join("");
  const pars = /* glsl */ `
vec3 tRainTint(int i){ vec3 c = uWxBankCol[i].rgb; return c / max(max(c.r, max(c.g, c.b)), 1e-3); }
// One bank drawn out into a streak, as wxReflect draws it.
float tRainStreak(int i, vec2 p, vec2 a, float z, float kw, float ku){
  vec3 D = uWxBankAt[i].xyz - vec3(p, 0.0);
  float h2 = max(dot(D.xy, D.xy), 1e-4);
  float side = (a.x * D.y - a.y * D.x) * inversesqrt(h2), up = z - D.z * inversesqrt(h2 + D.z * D.z);
  return step(0.0, dot(a, D.xy)) * exp(-(side * side * kw + up * up * ku)) * uWxBankCol[i].w;
}`;
  const code = /* glsl */ `vec3 env = mix(uWxMirrorLo.rgb, uWxMirrorHi.rgb, smoothstep(0.05, 0.4, R.z));
  vec2 a = R.xy * inversesqrt(max(dot(R.xy, R.xy), 1e-10));
  // The lamps over each end zone, drawn out down the length of the field.
  float ew = mix(0.18, 0.1, pool), eu = R.z - 0.42;
  float gl = 0.4 * exp(-(a.x * a.x) / (ew * ew) - eu * eu * 4.0);
  float wide = mix(${num(0.05 + 0.25 * 0.5)}, ${num(0.05 + 0.25 * 0.25)}, pool);
  float kw = 1.0 / (wide * wide), ku = 1.0 / mix(${num(0.04 + 0.5 * 0.5)}, ${num(0.04 + 0.5 * 0.25)}, pool);
  vec4 bx = ${four("x")} - p.x, by = ${four("y")} - p.y;
  vec4 sc = a.x * bx + a.y * by - 4.0 * abs(a.x * by - a.y * bx)${off};
  int bi = sc.x > sc.y ? 0 : 1, bj = sc.z > sc.w ? 2 : 3;
  if (max(sc.z, sc.w) > max(sc.x, sc.y)) bi = bj;
  ${streak("bi")}${more}
  env += tRainTint(0) * gl;`;
  return { pars, body: code };
}

// Weather's own wxReflect, with the same lamps over each end zone.
const sharedMirror = (glints) => ({
  pars: "",
  body: "vec3 env = wxReflect(vec3(p, 0.0), R, mix(0.5, 0.25, pool));" + (glints ? `
  vec2 ea = normalize(R.xy + 1e-5);
  float ew = mix(0.18, 0.1, pool), eu = R.z - 0.42;
  env += wxBankCol(0) / max(max(wxBankCol(0).r, max(wxBankCol(0).g, wxBankCol(0).b)), 1e-3) * (0.4 * exp(-(ea.x * ea.x) / (ew * ew) - eu * eu * 4.0));` : ""),
});

// C: { wx, light, wet, snow, relit, rig, floods, cloud, soft, wind, night }.
export function wetTurf(W, C) {
  const { wx, night } = C;
  // Gusts show only above 3 yd/s, and faintly in the winds rain comes with.
  if (W.cover && W.cover.includes("wxGustAt(gp)") && body(wx.glsl, "float wxGustAt(") === GUST_WAS) W.cover = GUST;
  W.site = /* glsl */ `
  {
    vec3 lo = tN(textureGrad(tMacro, ROT * p * (MT * 0.6) + 0.11, dx * (MT * 0.6), dy * (MT * 0.6)).rgb);
    g.churn = saturate(fld.r * 1.1 + fld.b * 0.5);
    // Water gathers in low and trodden places.
    g.site = saturate(0.55 + 0.18 * lo.r + 0.12 * b.g + 0.22 * g.churn + 0.12 * live) * wxWet;
  }`;
  // The scar map is read only where the field is worn enough to tear.
  // Elsewhere the few faint scuffs rain adds become their average share,
  // fitted over wear and distance.
  W.scars = /* glsl */ `
  float tRainShow = saturate(show * 1.2 + 0.04 * g.churn * wxWet);
  if (show < 0.05) {
    float tRainMid = smoothstep(0.02, 0.065, fp);
    g.scuff = step(0.001, tRainShow) * (0.003 + 0.024 * tRainMid + show * (0.2 + 0.2 * tRainMid)) * (1.0 - 0.9 * smoothstep(0.08, 0.2, fp));
    show = 0.0;
  } else show = tRainShow;`;
  W.fetch = /* glsl */ `
  // Rain turns wear to mud.
  g.col = mix(g.col, vec3(0.052, 0.042, 0.027) * (1.0 + b.r * 0.18), saturate(g.wear * 1.4 + smoothstep(0.5, 1.0, fld.r + 0.1 * b.r) * 0.45) * 0.7 * wxWet);
  g.divot = saturate(g.divot * 1.3);`;
  W.over = "alb *= mix(vec3(1.0), mix(vec3(0.6, 0.74, 0.68), vec3(0.88), painted), wxWet);";
  const banks = wx.banks || [];
  const glints = banks.some((b) => b.glint > 0);
  const M = glints && body(wx.glsl, "vec3 wxReflect(") === MIRROR_WAS ? nightMirror(banks) : sharedMirror(glints);
  W.pars = /* glsl */ `${M.pars}
vec3 tMirror(vec2 p, vec3 V, vec2 jit, float wet, float pool, float grain, float sheen, float ao){
  vec3 N = vec3(jit, 1.0);
  float inv = inversesqrt(1.0 + dot(jit, jit)), vn = dot(V, N);
  vec3 R = N * (2.0 * vn * inv * inv) - V; R.z = max(R.z, 0.02);
  float e = 1.0 - saturate(vn * inv); e *= e;
  float F = 0.07 + 0.9 * e * e;
  ${M.body}
  float k = wet * clamp(0.92 + 1.2 * (grain - 1.0) + 0.8 * sheen, 0.2, 1.6);
  k = mix(k, 1.3 * wet + 0.1, pool);
  return env * (F * k * ${night ? "0.95" : "0.36"} * ao * ao);
}`;
  W.after = /* glsl */ `{
  float pool = smoothstep(0.72, 1.0, g.site + 0.2 * g.divot) * (1.0 - 0.7 * painted);
  vec2 jit = (tf.gb * 0.035 + (cn - 0.5).gb * 0.2 * nearK + (grain - 1.0) * 0.05) * (1.0 - 0.6 * pool) + nrm * 0.5 - g.lean * 0.02;
  lit += tMirror(gp, V, jit, saturate(g.site + 0.3 * g.divot - 0.15 * under), pool, grain, sheen, con * sole * wall) * (1.0 - 0.55 * painted);
}`;
  W.bladeH += "\n    h *= 1.0 - 0.15 * wxWet;";
  W.bladeLit = /* glsl */ `
    // Beads of water on the tips, and the sky's sheen along wet leaves.
    float bead = step(0.82, fract(r1 * 13.7 + r3)) * t * t * (1.0 - painted);
    vAmb += vec3(0.95, 1.0, 1.05) * (0.045 * bead * res + 0.012 * t * (1.0 - V.z) * (1.0 - painted)) * ${night ? "5.5" : "1.0"} * wxWet;`;
}

// Declarations and statements added to the turf's shaders (see glsl.js).
export const hooks = (W) => ({});
// Runtime state of this part (see turf.js).
export const part = (ctx) => null;
