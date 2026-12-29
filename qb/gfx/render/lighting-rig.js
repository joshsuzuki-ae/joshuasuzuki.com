// The light rig of a look: what `look.rig` asks for, filled in, and the
// GLSL every surface can read it through. Overcast skies and banks of
// floodlights are described here as plain numbers.
import { THREE, CENTER_X, MID_Y } from "./shared.js";
import { shared, unshare, warmUp } from "./lighting-warm.js";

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
  if (rig.floods.shadows > 0) Object.assign(M, { uGxRCross: { value: null }, uGxRBox: v4(0, 0, 1, 1) });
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
${crossed ? `${cross === "uGxRCross" ? "uniform sampler2D uGxRCross;" : ""}
uniform vec4 uGxRBox;${rig.bridge ? "\nuniform vec4 uGxRShare;" : ""}
float gxCross(vec2 p) {
  vec2 uv = (p - uGxRBox.xy) * uGxRBox.zw, e = min(uv, 1.0 - uv);
  return ${rig.bridge ? `dot(textureLod(${cross}, uv, 0.0), uGxRShare)` : `textureLod(${cross}, uv, 0.0).r`} * smoothstep(0.0, 0.03, min(e.x, e.y));
}` : "float gxCross(vec2 p) { return 0.0; }"}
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
  vec3 s = vec3(0.0);
  for (int i = 0; i < GX_BANKS; i++) s += gxBankCol(i, w) * max(dot(n, gxBankDir(i, w)), 0.0);
  ${crossed ? "s *= 1.0 - gxCross(w.xy) * (1.0 - smoothstep(0.1, 0.8, w.z));" : ""}
  return s * 0.3183099;
}` : `vec3 gxBankDir(int i, vec3 w) { return vec3(0.0, 0.0, 1.0); }
vec3 gxBankCol(int i, vec3 w) { return vec3(0.0); }
vec3 gxFloods(vec3 w, vec3 n) { return vec3(0.0); }`}
${luma(F.spill) > 0 ? `vec3 gxSpill(vec3 w, vec3 n) {
  vec2 q = w.xy - ${C};
  float swell = 0.86 + 0.14 * sin(atan(q.y * 0.6, q.x + 1e-4) * 9.0 + 1.0);
  float inside = 1.0 - smoothstep(${glf(B.depth * 0.88)}, ${glf(B.depth * 1.14)}, length(max(abs(q) - vec2(${glf(B.hw)}, ${glf(B.hl)}), 0.0)));
  float face = clamp(dot(n, normalize(vec3(-q * vec2(1.0, 0.5), 30.0))) * 0.6 + 0.45, 0.0, 1.0);
  return ${glv(F.spill, 1 / Math.PI)} * (swell * face * mix(1.15, 0.62, smoothstep(4.0, ${glf(B.top)}, w.z)) * mix(0.15, 1.0, inside));
}` : "vec3 gxSpill(vec3 w, vec3 n) { return vec3(0.0); }"}
vec3 gxLit(vec3 albedo, vec3 w, vec3 n, float vis, float ao) {
  return albedo * (gxKey(w, n, vis) + gxFloods(w, n) * mix(0.5, 1.0, ao) + (gxAmbient(w, n) + gxBounce(w, n) + gxSpill(w, n)) * ao);
}
#endif
`;
}

// Soft shadows of the extra banks, laid on the ground from each player's
// limbs into one channel of a map fitted around everyone drawn.
export function createCross(renderer, rig) {
  const MAX = 2000, RES = 768;
  const each = rig.banks.map((b) => luma(b.color) * Math.max(b.dir[2], 0.05)), total = each.reduce((s, v) => s + v, 0) || 1;
  const list = rig.banks.map((b, i) => ({ x: -b.dir[0] / Math.max(b.dir[2], 0.2), y: -b.dir[1] / Math.max(b.dir[2], 0.2), w: Math.min(1, (each[i] / total) * 2.2 * rig.floods.shadows) }));
  const target = new THREE.WebGLRenderTarget(RES, RES, { format: THREE.RedFormat, depthBuffer: false, generateMipmaps: false });
  const A = new Float32Array(MAX * 4), B = new Float32Array(MAX * 4);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const aA = new THREE.InstancedBufferAttribute(A, 4).setUsage(THREE.DynamicDrawUsage), aB = new THREE.InstancedBufferAttribute(B, 4).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute("aA", aA); g.setAttribute("aB", aB);
  const box = new THREE.Vector4(0, 0, 1 / 40, 1 / 40);
  const mat = shared(renderer, "cross", () => new THREE.ShaderMaterial({
    uniforms: { uBox: { value: null } },
    side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true,
    blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    vertexShader: `attribute vec4 aA, aB; uniform vec4 uBox; varying vec3 vP; varying vec4 vR;
      void main(){
        vec2 d = aA.zw - aA.xy; float l = length(d); vec2 u = l > 1e-4 ? d / l : vec2(1.0, 0.0);
        float R = max(aB.x, aB.y), x = mix(-R, l + R, position.x), y = position.y * R;
        vec2 p = aA.xy + u * x + vec2(-u.y, u.x) * y;
        vP = vec3(x, y, l); vR = aB;
        gl_Position = vec4((p - uBox.xy) * uBox.zw * 2.0 - 1.0, 0.0, 1.0);
      }`,
    fragmentShader: `varying vec3 vP; varying vec4 vR;
      void main(){
        float t = clamp(vP.x / max(vP.z, 1e-4), 0.0, 1.0);
        float r = mix(vR.x, vR.y, t), q = length(vec2(vP.x - t * vP.z, vP.y)) / r;
        gl_FragColor = vec4(vec3((1.0 - smoothstep(0.3, 1.0, q)) * mix(vR.z, vR.w, t)), 1.0);
      }`,
  }));
  const mesh = new THREE.Mesh(g, mat), scene = new THREE.Scene(), cam = new THREE.Camera();
  mesh.frustumCulled = false;
  scene.add(mesh);
  let n = 0;
  const stroke = (L, a, b, ra, rb, k) => {
    if (n >= MAX || !a || !b) return;
    const za = Math.max(a[2], 0), zb = Math.max(b[2], 0), o = n++ * 4;
    A[o] = a[0] + L.x * za; A[o + 1] = a[1] + L.y * za; A[o + 2] = b[0] + L.x * zb; A[o + 3] = b[1] + L.y * zb;
    B[o] = (ra * 1.25 + 0.1 * za) * k + 0.03; B[o + 1] = (rb * 1.25 + 0.1 * zb) * k + 0.03;
    B[o + 2] = L.w / (1 + 0.3 * za); B[o + 3] = L.w / (1 + 0.3 * zb);
  };
  const top = [0, 0, 0], foot = [0, 0, 0], clear = new THREE.Color();
  const shown = (it) => it && !it.hideBody;
  return {
    texture: target.texture, box,
    draw(items, scale = 1) {
      n = 0;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const it of items || []) {
        if (!shown(it)) continue;
        const x = it.J ? it.J.pelvis[0] : it.x, y = it.J ? it.J.pelvis[1] : it.y;
        if (!Number.isFinite(x + y)) continue;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        const J = it.J;
        if (!J) {
          foot[0] = top[0] = x; foot[1] = top[1] = y; top[2] = 1.8 * scale;
          for (const L of list) stroke(L, foot, top, 0.16, 0.2, scale);
          continue;
        }
        const k = J.k || scale;
        for (const L of list) {
          stroke(L, J.pelvis, J.chest, 0.2, 0.26, k);
          stroke(L, J.neck, J.head, 0.13, 0.15, k);
          if (J.arms && J.arms.length > 1) stroke(L, J.arms[0].sh, J.arms[1].sh, 0.14, 0.14, k);
          for (const l of J.legs || []) { stroke(L, l.hip, l.knee, 0.11, 0.08, k); stroke(L, l.knee, l.ankle, 0.08, 0.06, k); }
          for (const a of J.arms || []) stroke(L, a.sh, a.hand, 0.07, 0.05, k);
        }
      }
      if (n) {
        const pad = 6 * scale, span = clamp(Math.ceil((Math.max(x1 - x0, y1 - y0) + 2 * pad) / 8) * 8, 40, 160);
        const texel = span / RES, snap = (v) => Math.round(v / texel) * texel;
        box.set(snap((x0 + x1 - span) / 2), snap((y0 + y1 - span) / 2), 1 / span, 1 / span);
      }
      g.instanceCount = n;
      if (n) for (const a of [aA, aB]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * 4); a.needsUpdate = true; }
      const was = renderer.getRenderTarget(), auto = renderer.autoClear, alpha = renderer.getClearAlpha();
      renderer.getClearColor(clear);
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, false, false);
      if (n) { mat.uniforms.uBox.value = box; renderer.autoClear = false; renderer.render(scene, cam); }
      renderer.setClearColor(clear, alpha);
      renderer.autoClear = auto;
      renderer.setRenderTarget(was);
      return n;
    },
    warm() { warmUp(renderer, scene, cam); },
    dispose() { target.dispose(); g.dispose(); unshare(renderer, "cross", mat); },
  };
}
