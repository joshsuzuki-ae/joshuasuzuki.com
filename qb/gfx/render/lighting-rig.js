// The light rig of a look: what `look.rig` asks for, filled in, and the
// GLSL every surface can read it through. Overcast skies and banks of
// floodlights are described here as plain numbers.
import { THREE, CENTER_X, MID_Y } from "./shared.js";
import { crossGlsl, crossKeep, crossUniforms } from "./lighting-cross.js";

export { createCross } from "./lighting-cross.js";

export const ROLES = ["player", "ball", "prop", "stands", "screen", "field"];
export const MAX_BANKS = 8;

export const glf = (v) => { const r = +(+v).toFixed(5); return Number.isInteger(r) ? r.toFixed(1) : String(r); };
export const glv = (c, k = 1) => `vec3(${c.map((v) => glf(v * k)).join(", ")})`;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d) => (Number.isFinite(v) ? v : d);
const rgb = (v) => (Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every(Number.isFinite) ? v.slice(0, 3) : null);
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const dirOf = (yaw, elev) => [Math.cos(elev) * Math.cos(yaw), Math.cos(elev) * Math.sin(yaw), Math.sin(elev)];

export const baseTag = (tag) => String(tag || "").replace(/-(fade|flag)$/, "");

// Which part of the scene a material belongs to.
export function roleOf(o = {}) {
  if (ROLES.includes(o.role)) return o.role;
  const tag = baseTag(o.tag);
  if (tag === "ball") return "ball";
  if (o.player) return "player";
  if (o.body !== undefined || /^(g-|sward|turf)/.test(tag)) return "field";
  if (tag === "led" || /^(screen|board)/.test(tag)) return "screen";
  if (tag === "shell" || tag === "built" || tag === "glass") return "stands";
  return "prop";
}

// A look that lights the scene through its own hook, as the weather looks
// did before rigs. It keeps the shading it was tuned against.
export function handLit(look) {
  if (look.rig) return false;
  const u = (look.hook && look.hook.uniforms) || {};
  return !!(u.uBaked || u.uGxAmb || (look.weather && look.weather.relit));
}

function perRole(v, base = {}) {
  const out = {};
  for (const r of ROLES) out[r] = Math.max(0, num(typeof v === "number" ? v : v && v[r], base[r] ?? 1));
  return out;
}

function bankOf(b, tint) {
  const power = Math.max(0, num(b.power, 1)), color = (rgb(b.color) || tint).map((c) => c * power);
  const at = rgb(b.at);
  const aimed = Number.isFinite(b.yaw) && Number.isFinite(b.elev);
  if (at && (!aimed || b.falloff !== undefined)) {
    const d = [at[0] - CENTER_X, at[1] - MID_Y, at[2]], l = Math.hypot(...d) || 1;
    return { dir: d.map((c) => c / l), at, color, placed: true, falloff: clamp(num(b.falloff, 0.5), 0, 1) };
  }
  const dir = rgb(b.dir) || dirOf(num(b.yaw, 0), num(b.elev, 0.8));
  const r = 60 / Math.max(dir[2], 0.2);
  return { dir, at: at || [CENTER_X + dir[0] * r, MID_Y + dir[1] * r, dir[2] * r], color, placed: false, falloff: 0 };
}

// Fills in a look's rig. `apply` says whether shade() lays it on by itself.
// A hand-lit look that publishes weather inputs has them mirrored here, so
// the shared functions answer alike in every look.
export function resolveRig(look) {
  const R = look.rig || {}, hand = handLit(look), W = hand && look.weather && look.weather.version ? look.weather : null;
  const F = R.floods || null, A = R.air || {};
  const tint = look.sunColor || [1, 1, 1];
  const stadiumShadow = hand ? false : R.stadiumShadow !== false;
  let banks = F && Array.isArray(F.banks) ? F.banks.filter(Boolean).map((b) => bankOf(b, tint)).filter((b) => luma(b.color) > 0).slice(0, MAX_BANKS) : [];
  const floods = {
    ...perRole(F || {}, { stands: 0, screen: 0 }),
    rim: Math.max(0, num(F && F.rim, 1)),
    spill: (F && rgb(F.spill)) || [0, 0, 0],
    shadows: stadiumShadow || !F ? 0 : Math.max(0, num(F.shadows, 1)),
    // Spill that varies by venue goes in as a uniform, so programs are shared.
    ...(F && F.sharedSpill ? { sharedSpill: true } : {}),
  };
  const rig = {
    apply: !hand, hand, given: !!look.rig,
    stadiumShadow,
    shadow: clamp(num(R.shadow, 1), 0, 1),
    softness: clamp(num(R.softness, 1), 0.5, 4),
    overcast: clamp(num(R.overcast, 0), 0, 1),
    key: perRole(R.key), ambient: perRole(R.ambient),
    skyAvg: rgb(R.skyAvg), bounce: rgb(R.bounce), probe: rgb(R.probe),
    lift: typeof R.lift === "number" ? tint.map((c) => c * R.lift) : rgb(R.lift),
    pool: clamp(num(R.pool, 0), 0, 1),
    air: { color: rgb(A.color), start: Math.max(0, num(A.start, 22)), scatter: Math.max(0, num(A.scatter, num(look.hazeScatter, 1))), height: Math.max(0, num(A.height, 0)), rise: Math.max(0, num(A.rise, 0)) },
    floods, banks, floodlit: !!F, bridge: null,
    bowl: { hw: CENTER_X + 13, hl: 74, depth: 70, top: 50, ...(R.bowl || {}) },
  };
  if (W) {
    rig.overcast = clamp(num(W.overcast, 0), 0, 1);
    rig.bowl = { ...rig.bowl, ...(W.bowl || {}) };
    if (W.lit) {
      banks = W.banks.map((b, i) => ({ ...b, i })).filter((b) => !b.key && luma(b.color) > 0).map((b) => ({ dir: b.dir, at: b.at, color: b.color, placed: false, falloff: 0, channel: b.i }));
      Object.assign(floods, { player: num(W.onPlayers, 1), ball: num(W.onPlayers, 1), rim: num(W.rim, 1), spill: rgb(W.stands) || [0, 0, 0], shadows: 0 });
      Object.assign(rig, { banks, floodlit: true, pool: clamp(num(W.pool, 0), 0, 1), lift: tint.map((c) => c * num(W.lift, 0)), bridge: W.uniforms && W.uniforms.tWxShade ? W.uniforms : null });
    }
  }
  if (!rig.banks.length) floods.shadows = 0;
  return rig;
}

// Light the extra banks put on level ground, over what the key light does.
export function groundShare(rig, sunCol, dir) {
  const key = luma(sunCol) * Math.max(dir[2], 0.05);
  const rest = rig.banks.reduce((s, b) => s + luma(b.color) * Math.max(b.dir[2], 0), 0);
  return key > 1e-5 ? rest / key : 0;
}

// Uniforms behind the shared functions. They alias the originals, so a
// change to light.U shows through.
export function rigUniforms(rig, U, { ambient = 1, around = 0.8 } = {}) {
  const v4 = (a, b, c, d) => ({ value: new THREE.Vector4(a, b, c, d) });
  const M = {
    uGxRSun: U.uSunDir, uGxRKey: U.uSunCol, uGxRSky: U.uSkyAvg, uGxRBounce: U.uGxBounce,
    // x: scale of ambient, y: sunlight around on average, z: scale of the
    // key light three.js hands out, w: scale of its environment light.
    uGxRMix: v4(ambient, around, 1, 1),
  };
  if (rig.floods.sharedSpill) M.uGxRSpill = { value: new THREE.Vector3(...rig.floods.spill.map((c) => +glf(c * (1 / Math.PI)))) };
  if (rig.floods.shadows > 0) Object.assign(M, crossUniforms(rig));
  if (rig.bridge) Object.assign(M, { uGxRCross: rig.bridge.tWxShade, uGxRBox: rig.bridge.uWxShadeBox, uGxRShare: rig.bridge.uWxShadeMix });
  return M;
}

// The shared functions. `cross` names the sampler that holds cross
// shadows; `local` reads sunlight around from gxGround.
export function rigGlsl(rig, { cross = "uGxRCross", local = false } = {}) {
  const n = rig.banks.length, B = rig.bowl, F = rig.floods;
  const C = `vec2(${glf(CENTER_X)}, ${glf(MID_Y)})`;
  const wrap = 0.5 * rig.overcast;
  const crossed = F.shadows > 0 || !!rig.bridge;
  const list = (type, name, items) => `const ${type} ${name}[${n}] = ${type}[${n}](${items.join(", ")});`;
  const placed = rig.banks.some((b) => b.placed);
  return /* glsl */ `
#ifndef GX_LIGHT
#define GX_LIGHT 2
#define GX_BANKS ${n}
#define GX_OVERCAST ${glf(rig.overcast)}
#define GX_FLOODLIT ${rig.floodlit ? 1 : 0}
uniform vec3 uGxRSun, uGxRKey, uGxRSky, uGxRBounce;
uniform vec4 uGxRMix;
vec3 gxAmbient(vec3 w, vec3 n) {
  // Open sky above, the bowl around, and dimmer ground below.
  float up = n.z * 0.5 + 0.5;
  vec3 low = mix(uGxRSky, vec3(dot(uGxRSky, vec3(0.3, 0.6, 0.1))), 0.6) * 0.42;
  vec3 high = uGxRSky * ${glf(1.05 + 0.1 * rig.overcast)};
  return mix(low, high, smoothstep(0.1, 0.95, up)) * uGxRMix.x;
}
vec3 gxBounce(vec3 w, vec3 n) {
  float around = ${local ? "mix(uGxRMix.y, gxGround(w.xy + n.xy * 2.0).b, uGxAmb.y)" : "uGxRMix.y"};
  float under = 0.5 - 0.5 * n.z;
  return uGxRBounce * (1.5 * around * (under + 0.06) * (1.0 - smoothstep(8.0, 30.0, w.z)));
}
${rig.pool > 0 ? `float gxPool(vec2 p) {
  vec2 q = (p - ${C}) / vec2(34.0, 68.0);
  return 1.0 - ${glf(rig.pool)} * smoothstep(0.55, 1.45, length(q));
}` : "float gxPool(vec2 p) { return 1.0; }"}
vec3 gxKey(vec3 w, vec3 n, float vis) {
  float nl = clamp((dot(n, uGxRSun) + ${glf(wrap)}) / ${glf(1 + wrap)}, 0.0, 1.0);
  return uGxRKey * (nl * vis * gxPool(w.xy) * 0.3183099);
}
${crossed ? crossGlsl(rig, cross) : "float gxCross(vec2 p) { return 0.0; }"}
${n ? `${list("vec3", "GX_BDIR", rig.banks.map((b) => glv(b.dir)))}
${list("vec3", "GX_BCOL", rig.banks.map((b) => glv(b.color)))}
${placed ? `${list("vec4", "GX_BAT", rig.banks.map((b) => `vec4(${b.at.map(glf).join(", ")}, ${glf(b.placed ? Math.max(b.falloff, 0.001) : -1)})`))}
${list("float", "GX_BREF", rig.banks.map((b) => glf(Math.hypot(b.at[0] - CENTER_X, b.at[1] - MID_Y, b.at[2]) ** 2)))}
vec3 gxBankDir(int i, vec3 w) { vec4 a = GX_BAT[i]; return a.w < 0.0 ? GX_BDIR[i] : normalize(a.xyz - w); }
vec3 gxBankCol(int i, vec3 w) {
  vec4 a = GX_BAT[i]; float k = gxPool(w.xy);
  if (a.w > 0.0) { vec3 d = a.xyz - w; k *= mix(1.0, clamp(GX_BREF[i] / max(dot(d, d), 1.0), 0.3, 1.8), a.w); }
  return GX_BCOL[i] * k;
}` : `vec3 gxBankDir(int i, vec3 w) { return GX_BDIR[i]; }
vec3 gxBankCol(int i, vec3 w) { return GX_BCOL[i] * gxPool(w.xy); }`}
vec3 gxFloods(vec3 w, vec3 n) {
  ${placed ? "" : `// Turf asks for level ground at every blade: that sum is known.
  if (n.z > 0.9999) return ${glv(rig.banks.reduce((s, b) => s.map((c, i) => c + (b.color[i] * Math.max(b.dir[2], 0)) / Math.PI), [0, 0, 0]))} * (gxPool(w.xy)${crossed ? ` * ${crossKeep(rig)}` : ""});
  `}vec3 s = vec3(0.0);
  for (int i = 0; i < GX_BANKS; i++) s += gxBankCol(i, w) * max(dot(n, gxBankDir(i, w)), 0.0);
  ${crossed ? `s *= ${crossKeep(rig)};` : ""}
  return s * 0.3183099;
}` : `vec3 gxBankDir(int i, vec3 w) { return vec3(0.0, 0.0, 1.0); }
vec3 gxBankCol(int i, vec3 w) { return vec3(0.0); }
vec3 gxFloods(vec3 w, vec3 n) { return vec3(0.0); }`}
${luma(F.spill) > 0 ? `${F.sharedSpill ? "uniform vec3 uGxRSpill;\n" : ""}vec3 gxSpill(vec3 w, vec3 n) {
  vec2 q = w.xy - ${C};
  float swell = 0.86 + 0.14 * sin(atan(q.y * 0.6, q.x + 1e-4) * 9.0 + 1.0);
  float inside = 1.0 - smoothstep(${glf(B.depth * 0.88)}, ${glf(B.depth * 1.14)}, length(max(abs(q) - vec2(${glf(B.hw)}, ${glf(B.hl)}), 0.0)));
  float face = clamp(dot(n, normalize(vec3(-q * vec2(1.0, 0.5), 30.0))) * 0.6 + 0.45, 0.0, 1.0);
  return ${F.sharedSpill ? "uGxRSpill" : glv(F.spill, 1 / Math.PI)} * (swell * face * mix(1.15, 0.62, smoothstep(4.0, ${glf(B.top)}, w.z)) * mix(0.15, 1.0, inside));
}` : "vec3 gxSpill(vec3 w, vec3 n) { return vec3(0.0); }"}
vec3 gxLit(vec3 albedo, vec3 w, vec3 n, float vis, float ao) {
  return albedo * (gxKey(w, n, vis) + gxFloods(w, n) * mix(0.5, 1.0, ao) + (gxAmbient(w, n) + gxBounce(w, n) + gxSpill(w, n)) * ao);
}
#endif
`;
}
