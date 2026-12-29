// The crowd's one program. Every spectator is a sheet showing a figure
// baked from a real body. Near the camera the sheet is a grid pushed out
// to the body's depth and held partly to the way the body faces, so it
// has parallax and its arms and head can move; further off the same
// sheet lies flat. The relief eases out before the sheets change.
import { CENTER_X, MID_Y } from "../../render/shared.js";
import { TAB_W, CELL, ACROSS } from "./atlas.js";
import { SPAN, TICKS, LAG } from "./react.js";

const f = (v) => { const r = +(+v).toFixed(5); return Number.isInteger(r) ? r.toFixed(1) : String(r); };
export const FANS_W = 256; // spectators per row of the table, four texels each

// How the light and the sheets are shaped.
export const TUNE = { sun: 1.0, amb: 1.15, flood: 1.25, low: 0.4, gain: 1.08, pull: 0.1, anchor: 0.6, relief: 1.0, calm: 0.5, hold: 0.35, cast: 0.6, self: 1.0 };

const roleScale = (v) => (typeof v === "number" ? v : (v && v.stands) ?? 1);

// Which light the crowd takes: lighting's rig where it applies one, else
// the weather's floodlight or the sun.
export function lightFor(light, wx) {
  const more = light.version >= 2 && typeof light.glslMore === "string" ? light.glslMore : "";
  const rig = more && light.rig && light.rig.apply !== false && (wx.rigged || !wx.relit) ? light.rig : null;
  return {
    more: rig ? more : "", rig, flood: rig ? !!rig.floodlit : !!wx.lit,
    key: rig ? roleScale(rig.key) : 1, amb: rig ? roleScale(rig.ambient) : 1,
    banks: rig && rig.floods ? roleScale(rig.floods) : 0,
    tuned: !!(rig && light.U && light.U.uGxTune),
    wrap: 0.2 + 0.3 * ((rig ? rig.overcast : wx.overcast) || 0),
  };
}

function lightGlsl({ more, rig, flood, key, amb, banks, tuned }) {
  const plain = flood && !rig
    ? `key = wxStandsAt(w) * (0.3183 * (0.35 + 0.65 * sky) * uTune.z);
  dir = spillDir; vis = 1.0;`
    : `vis = gxBaked(w + vec3(0.0, 0.0, 0.3), vec3(0.0));
  key = uSunCol * (0.3183 * vis * uTune.x);`;
  const rigged = !rig ? plain : `#ifdef GX_LIGHT
  amb = (gxAmbient(w, face) + gxBounce(w, face) * 0.5) * (sky * ${f(amb)} * uTune.y);
#if GX_FLOODLIT
  vis = 1.0; dir = spillDir;
  key = gxSpill(w, spillDir) * (1.1 * (0.35 + 0.65 * sky) * uTune.z);
  ${key > 0 ? `key += gxKey(w, uSunDir, 1.0) * ${f(key * 0.6)};` : ""}
  ${banks > 0 ? `key += gxFloods(w, spillDir) * ${f(banks)};` : ""}
#else
  vis = gxBaked(w + vec3(0.0, 0.0, 0.3), vec3(0.0));
  key = gxKey(w, uSunDir, vis) * (${f(key)} * uTune.x${tuned ? " * uGxTune.w" : ""});
  ${tuned ? "amb *= 1.0 + uGxTune.z * (1.0 - vis) * 0.6;" : ""}
#endif
#else
  ${plain}
#endif`;
  return `${more}
${tuned ? "uniform vec4 uGxTune;" : ""}
// key: radiance off a white face turned to dir. amb: the same from the sky.
void crLight(vec3 w, vec3 face, float sky, out vec3 key, out vec3 amb, out vec3 dir, out float vis){
  vec3 spillDir = normalize(vec3((vec2(${f(CENTER_X)}, ${f(MID_Y)}) - w.xy) * vec2(1.0, 0.5), 0.0) + vec3(1e-3, 0.0, 0.0));
  spillDir = normalize(spillDir + vec3(0.0, 0.0, 1.2));
  dir = uSunDir;
  amb = uSkyAvg * (sky * 0.98 * uTune.y);
  ${rigged}
}`;
}

export function crowdShaders(glsl, wx, how, S) {
  const M = S.meta, V = M.views, [GX, GY] = M.grid, P = M.pivot;
  const B0 = (V[0][0] + V[1][0]) / 2, B1 = (V[1][0] + V[2][0]) / 2, B2 = (V[3][0] + V[4][0]) / 2, BT = (V[0][1] + V[3][1]) / 2 + 0.02;
  const VARY = `varying vec4 vUv, vLoc, vTop, vPants, vSkin, vHead, vTrim, vL, vKey, vAmb, vAdd, vUp, vStep;`;
  const NL = Math.log2(M.nscale || 0.5);
  const out = {
    vertexShader: /* glsl */ `
attribute vec4 aV;
attribute float iFan;
${glsl}
${wx.glsl}
uniform highp sampler2D tFans, tTab;
uniform sampler2D tGrid;
uniform vec4 uHist[${TICKS}];
uniform vec4 uMood;   // x: phase between samples, y: anyone reacting, z: anyone dismayed, w: motion
uniform vec4 uLook;   // x: calm, y: time, z: pixels per yard at one yard, w: extra softening
uniform vec4 uFrom;   // sizes from which the near, mid and flat sheets are used; w: blend between views
uniform vec4 uBall;   // where heads turn; w: how much
uniform vec4 uTune;   // sun, ambient, flood, shade low down
uniform vec4 uSheet;  // gain, pull toward the eye, anchoring, relief
uniform vec4 uCalm;   // x: calming far off, y: holding back highlights, z: thrown shade, w: self shade
uniform vec3 uSkyAvg, uSeat, uSeat2;
${VARY}
${lightGlsl(how)}
vec4 crTab(int i){ return texelFetch(tTab, ivec2(i & ${TAB_W - 1}, i >> ${Math.log2(TAB_W)}), 0); }
vec4 crFan(int i, int k){ return texelFetch(tFans, ivec2((i & ${FANS_W - 1}) * 4 + k, i >> ${Math.log2(FANS_W)}), 0); }
vec3 crBytes(float v){ int b = int(v); return vec3(float(b & 255), float((b >> 8) & 255), float(b >> 16)) / 255.0; }
vec3 crCol(float v){ vec3 c = crBytes(v); return c * c; }
float crWrap(float a){ return mod(a + 3.14159265, 6.2831853) - 3.14159265; }

// Share of the last moments, after this spectator's delay, in which
// channel c ran above their threshold.
float crOver(int i, int c, float eager){ return smoothstep(eager - 0.02, eager + 0.02, uHist[i][c]); }
float crFollow(int c, float eager, float delay){
  float at = delay * ${f((LAG / SPAN) * TICKS)} + 1.0 - uMood.x;
  int i0 = int(at);
  float fr = fract(at), s = crOver(i0, c, eager) * (1.0 - fr) + crOver(i0 + 8, c, eager) * fr;
  for (int i = 1; i < 8; i++) s += crOver(i0 + i, c, eager);
  s *= 0.125;
  return s * s * (3.0 - 2.0 * s);
}
vec3 crCalm(vec3 c, vec3 avg, float k){
  c = mix(c, avg, k);
  return mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), uLook.x * 0.12 + wxSnow * 0.12);
}

// The baked view for an angle, and the one across the nearest edge.
void crView(float turn, float tilt, float band, out int a, out int b, out float w){
  float e0 = turn - ${f(B0)}, e1 = turn - ${f(B1)}, e2 = turn - ${f(B2)}, et = tilt - ${f(BT)};
  int lo = e0 < 0.0 ? 0 : e1 < 0.0 ? 1 : 2, hi = e2 < 0.0 ? 3 : 4;
  bool high = et > 0.0;
  a = high ? hi : lo;
  float e = high ? e2 : (abs(e0) < abs(e1) ? e0 : e1);
  int o = high ? 7 - hi : (abs(e0) < abs(e1) ? 1 - lo : 3 - lo);
  if (abs(et) < abs(e)) { e = et; o = high ? lo : hi; }
  b = o;
  w = band > 0.0 ? 0.5 * (1.0 - smoothstep(0.0, band, abs(e))) : 0.0;
}

struct Layer { vec4 uv; vec4 rc; vec4 pl; vec4 vw; float flip; vec2 map; };
Layer crLayer(int cell, float side, float own){
  Layer L;
  int i = cell * ${CELL};
  L.uv = crTab(i); L.rc = crTab(i + 1); L.pl = crTab(i + 2); L.vw = crTab(i + 3);
  L.flip = L.vw.x < 0.01 ? own : side;
  L.map = vec2(1.0, 0.0);
  return L;
}
// Height of a head on the sheet.
float crHead(vec4 fig, Layer L){ return (fig.x - ${f(P)}) * cos(L.vw.y) - fig.w * cos(L.vw.x) * sin(L.vw.y) + ${f(P)}; }
// Scale and shift that bring a head at h to t: stretched up from the
// knees, or sunk toward the floor.
vec2 crMap(float h, float t){
  float d = t - h;
  if (d > 0.0) { float s = (t - 0.35) / (h - 0.35); return vec2(s, 0.35 * (1.0 - s)); }
  float o = d * 0.6;
  return vec2((t - o) / h, o);
}
vec4 crBox(Layer L){
  float x0 = L.rc.x * L.flip, x1 = (L.rc.x + L.rc.z) * L.flip, y0 = L.rc.y + ${f(P)};
  return vec4(min(x0, x1), y0 * L.map.x + L.map.y, max(x0, x1), (y0 + L.rc.w) * L.map.x + L.map.y);
}
vec2 crLocal(Layer L, vec2 p){ return vec2((p.x * L.flip - L.rc.x) / L.rc.z, ((p.y - L.map.y) / L.map.x - ${f(P)} - L.rc.y) / L.rc.w); }
vec2 crUv(Layer L, vec2 l){ return vec2(L.uv.x + l.x * L.uv.z, L.uv.y + (1.0 - l.y) * L.uv.w); }
// Depth, left arm, right arm, head at a point of a layer.
vec4 crRelief(Layer L, int cell, vec2 l, float r){
  vec2 c = clamp(l, 0.0, 1.0);
  float flat_ = L.pl.x + L.pl.y * (c.x - 0.5) + L.pl.z * (c.y - 0.5);
  if (r <= 0.0) return vec4(flat_, 0.0, 0.0, 0.0);
  vec2 o = vec2(float(cell % ${ACROSS}), float(cell / ${ACROSS})) * vec2(${f(GX)}, ${f(GY)});
  vec4 g = textureLod(tGrid, (o + 0.5 + c * vec2(${f(GX - 1)}, ${f(GY - 1)})) / vec2(${f(S.gridSize[0])}, ${f(S.gridSize[1])}), 0.0);
  return vec4(mix(flat_, (g.x * 2.0 - 1.0) * ${f(M.range)}, r * uSheet.w), g.yzw * r);
}
// Where an arm goes in a cheer. sg: +1 left, -1 right.
vec2 crArm(float kind, float sg, float beat){
  float s = sin(beat);
  if (kind < 1.5) return vec2(0.02 * sg, -0.07) * (0.5 + 0.5 * sin(beat + (sg > 0.0 ? 0.0 : 1.2)));
  if (kind < 2.5) return sg < 0.0 ? vec2(0.0, -0.09) * (0.5 + 0.5 * s) : vec2(0.0);
  if (kind < 3.5) return sg > 0.0 ? vec2(0.0, -0.09) * (0.5 + 0.5 * s) : vec2(0.0);
  return vec2(sg * 0.045 * (0.5 + 0.5 * sin(beat * 1.6)), 0.0);
}

void main(){
  int id = int(iFan + 0.5);
  vec4 at = crFan(id, 0), c2 = crFan(id, 2), a = crFan(id, 3);
  int bits = int(c2.z), idle = bits & 63, act = (bits >> 6) & 63, flag = bits >> 12;
  bool empty = (flag & 1) != 0, free_ = (flag & 2) != 0;
  float open = (flag & 8) != 0 ? 1.0 : 0.0;
  float seed = a.x, sc = a.y, sky = a.z;
  int kind = int(aV.w + 0.5);
  vec3 mid = at.xyz + vec3(0.0, 0.0, 1.0);
  float depth = max(-(viewMatrix * vec4(mid, 1.0)).z, 0.5);
  float size = projectionMatrix[1][1] * 360.0 / depth;
  float far = 1.0 - smoothstep(0.0, 1.0, (size - 7.0) / 28.0);
  if ((kind == 0 && empty) || (kind > 0 && free_)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }

  vec3 d3 = cameraPosition - mid;
  float flatD = max(length(d3.xy), 1e-3);
  vec3 toCam = vec3(d3.xy / flatD, 0.0);
  float camYaw = atan(toCam.y, toCam.x), tilt = atan(d3.z, flatD);
  vec3 fwd = vec3(cos(at.w), sin(at.w), 0.0);

  vec3 key, amb, dir; float vis;
  crLight(mid, normalize(toCam + vec3(0.0, 0.0, 0.15)), sky, key, amb, dir, vis);
  // The air between, folded so each fragment does one multiply-add.
  vec3 add = gxAir(vec3(0.0), mid), thru = (gxAir(vec3(1.0), mid) - add) * (uSheet.x * (1.0 - 0.06 * uLook.x) * (1.0 - 0.15 * wxWet));
  key *= thru; amb *= thru;
  // How high the shade of the row in front reaches.
  float ahead = dot(dir.xy, fwd.xy);
  float line = ${how.flood ? "0.2" : "clamp(1.05 - 0.95 * dir.z / max(ahead, 0.25), 0.2, 1.0) * step(-0.2, ahead) * (1.0 - open)"};
  float snow = wxSnow * smoothstep(0.4, 0.9, sky);

  vec3 p, right, upv, toward;
  float pull = uSheet.y;
  float castK = 0.0;
  vAdd = vec4(add, float(kind));
  vUp = vec4(0.0, 1.0, 0.0, snow);
  vStep = vec4(0.0);

  if (kind > 0) {
    // The chair, turned a little to the eye so it keeps its width.
    float rel = crWrap(camYaw - at.w);
    float grow = empty ? 1.0 : smoothstep(uFrom.z, uFrom.z * 1.5, size);
    float full = smoothstep(uFrom.x, uFrom.x * 1.5, size);
    float cy = at.w + clamp(rel, -1.4, 1.4) * 0.35;
    vec3 cf = vec3(cos(cy), sin(cy), 0.0), cl = vec3(-cf.y, cf.x, 0.0);
    vec3 base = at.xyz - fwd * 0.17;
    float u = aV.x * 2.0 - 1.0, v = aV.y;
    vec3 n;
    if (kind == 1) {
      float z = mix(0.62, mix(0.0, 1.0, v), grow);
      p = base + cl * (u * 0.27 * grow) + vec3(0.0, 0.0, z) - cf * ((z - 0.6) * 0.14 - u * u * 0.05 * full);
      n = normalize(cf + cl * (-u * 0.5) + vec3(0.0, 0.0, 0.15));
    } else if (kind == 2) {
      p = base + cl * (u * 0.24) + cf * (v * 0.36 * full) + vec3(0.0, 0.0, 0.5);
      n = vec3(0.0, 0.0, 1.0);
    } else {
      p = base + cl * (aV.z * 0.285) + cf * (aV.x * 0.32 * full) + vec3(0.0, 0.0, 0.66 + v * 0.045 * full);
      n = normalize(cl * aV.z + vec3(0.0, 0.0, 0.6));
    }
    right = cl; upv = vec3(0.0, 0.0, 1.0); toward = cf;
    vec3 col = (flag & 32) != 0 ? uSeat2 : uSeat;
    vUv = vec4(aV.xy, 0.0, 0.0);
    vLoc = vec4(n, 0.0);
    vTop = vec4(col, empty ? 1.0 : 0.7); vPants = vec4(0.0); vSkin = vec4(0.0, 0.0, 0.0, p.z - at.z); vHead = vec4(0.0, 0.0, 0.0, far); vTrim = vec4(0.0, 0.0, 0.0, line);
    vL = vec4(dir, open);
    vKey = vec4(key, 1.0); vAmb = vec4(amb, 1.0);
    pull *= 0.5;
  } else {
    float yaw = at.w + a.w;
    float rel = crWrap(camYaw - yaw), side = rel < 0.0 ? -1.0 : 1.0, own = seed > 0.5 ? -1.0 : 1.0;
    float jit = (fract(seed * 13.7) - 0.5) * 0.2;
    float r = smoothstep(uFrom.y, uFrom.y * 1.9, size);

    float k = 0.0, glum = 0.0;
    if (uMood.y > 0.5) {
      vec3 e = crBytes(c2.w);
      int c = (flag & 4) != 0 ? 1 : 0;
      k = crFollow(c, e.x, e.y);
      if (uMood.z > 0.5 && e.z < 0.99) glum = crFollow(c + 2, e.z, e.y) * (1.0 - k);
    }
    int va, vb; float w;
    crView(abs(rel) + jit, tilt + jit * 0.5, 0.0, va, vb, w);
    float pose = uFrom.w > 0.5 ? smoothstep(0.35, 0.65, k) : step(0.5, k);
    int fa = k > 0.5 ? act : idle, fb = fa;
    if (pose > 0.0 && pose < 1.0) { fa = idle; fb = act; vb = va; w = pose; }
    int ca = fa * 5 + va, cb = fb * 5 + vb;
    Layer A = crLayer(ca, side, own), B = A;
    vec4 figA = crTab(${S.figsAt} + fa), figB = figA;
    bool two = w > 0.002;
    if (two) { B = crLayer(cb, side, own); figB = crTab(${S.figsAt} + fb); }
    if (k > 0.0 && k < 1.0) {
      float h0 = crHead(crTab(${S.figsAt} + idle), A), h1 = crHead(crTab(${S.figsAt} + act), A), h = mix(h0, h1, k);
      A.map = crMap(fa == idle ? h0 : h1, h);
      B.map = crMap(fb == idle ? h0 : h1, h);
    }
    vec4 box = crBox(A);
    if (two) { vec4 o = crBox(B); box = vec4(min(box.xy, o.xy), max(box.zw, o.zw)); }
#ifdef CR_CAST
    box += vec4(-0.12, -0.12, 0.12, 0.12);
#endif
    vec2 q = mix(box.xy, box.zw, aV.xy);
    vec2 la = crLocal(A, q), lb = two ? crLocal(B, q) : la;
    vec4 g = crRelief(A, ca, la, r);
    float bakedYaw = A.vw.x * A.flip, bakedTilt = A.vw.y, flip = A.flip;
    vec4 fig = figA;
    if (two) {
      vec4 gb = crRelief(B, cb, lb, r);
      if (B.flip != A.flip) gb.yz = gb.zy;
      g = mix(g, gb, w);
      bakedYaw = mix(bakedYaw, B.vw.x * B.flip, w); bakedTilt = mix(bakedTilt, B.vw.y, w);
      fig = mix(figA, figB, w);
    }

    // Held partway to the baked angle, so moving past shows depth.
    float hold = r * uSheet.z;
    float fr = yaw + rel + clamp((bakedYaw - rel) * hold, -0.3, 0.3);
    float tl = clamp(tilt, bakedTilt - 0.25, bakedTilt + 0.3);
    tl = mix(tl, clamp(tl, bakedTilt - 0.12, bakedTilt + 0.12), hold);
    vec3 tc = vec3(cos(fr), sin(fr), 0.0);
    right = vec3(-tc.y, tc.x, 0.0);
    upv = vec3(0.0, 0.0, cos(tl)) - tc * sin(tl);
    toward = tc * cos(tl) + vec3(0.0, 0.0, sin(tl));

    float t = uLook.y, ph = seed * 40.0, life = uMood.w * (1.0 - far);
    float lift = smoothstep(0.4, 1.5, q.y);
    vec2 m = vec2(sin(t * (0.5 + seed * 0.6) + ph) * 0.016 * lift * life, 0.0);
    float D = g.x + sin(t * 0.43 + ph * 2.3) * 0.015 * lift * life * r;
    float move = figB.z > 0.5 ? figB.z : figA.z;
    if (move > 0.5 && k > 0.0) {
      float beat = t * (7.0 + seed * 3.5) + ph * 3.0, amt = k * uMood.w * (1.0 - 0.6 * far);
      m.y += abs(sin(beat * 0.5)) * (move > 3.5 ? 0.015 : 0.05) * lift * amt;
      m += (crArm(move, 1.0, beat) * g.y + crArm(move, -1.0, beat) * g.z) * vec2(flip, 1.0) * amt;
    }
    // Heads glance about and follow the ball.
    if (g.w > 0.0) {
      vec2 to = uBall.xy - at.xy;
      float aim = clamp(crWrap(atan(to.y, to.x) - yaw), -0.8, 0.8) * uBall.w;
      float glance = sin(t * 0.23 + ph) * sin(t * 0.37 + ph * 1.7) * uMood.w;
      m.x += (aim * 0.03 + glance * 0.022) * g.w;
    }
    vec3 lean = vec3(0.0);
    if (glum > 0.0) {
      float bend = smoothstep(fig.y - 0.5, fig.x, q.y) * glum;
      m.y -= bend * 0.1 + g.w * glum * 0.05;
      lean = vec3(cos(yaw), sin(yaw), 0.0) * (bend * 0.14 * r);
    }
    vec2 s2 = q + m;
    // Keep backs out of the step behind.
    D = max(D, -0.3);
    p = at.xyz + (vec3(0.0, 0.0, ${f(P)}) + right * s2.x + upv * (s2.y - ${f(P)}) + toward * D + lean) * sc;
#ifdef CR_CAST
    {
      vec3 L3 = vec3(dot(dir, right), dot(dir, upv), dot(dir, toward));
      float kl = dot(key, vec3(0.33)), al = dot(amb, vec3(0.33));
      float sunny = kl / max(kl + al, 1e-4) * smoothstep(-0.1, 0.4, L3.z);
      vec2 off = clamp(-L3.xy / max(L3.z, 0.5), -1.2, 1.2) * 0.22 * sunny + vec2(0.0, -0.06);
      p = at.xyz + (vec3(0.0, 0.0, ${f(P)}) + right * (s2.x + off.x) + upv * (s2.y + off.y - ${f(P)}) + toward * (A.pl.x - 0.3) + lean) * sc;
      pull = 0.0;
      castK = uCalm.z * mix(0.55, 1.0, sunny) * smoothstep(uFrom.y, uFrom.y * 1.8, size);
    }
#endif

    float texels = mix(A.vw.z, B.vw.z, w) / sc * depth / uLook.z;
    float lod = clamp(log2(max(texels, 1e-3)) + far * 0.4 + uLook.w + uLook.x * 0.2 * far, 0.0, 3.5);
    // Atlas units per yard, and how much the body shades itself.
    vStep = vec4(A.uv.z / A.rc.z * A.flip, -A.uv.w / A.rc.w, uCalm.w * (1.0 - smoothstep(0.6, 1.6, lod)) * (two ? 0.0 : 1.0), castK);
    vUv = vec4(crUv(A, la), crUv(B, lb));
    vLoc = vec4(la, lb);
    vec4 c1 = crFan(id, 1);
    vec3 avg = crCol(c2.y);
    float calm = clamp(far * uCalm.x + uLook.x * (0.04 + 0.1 * far), 0.0, 0.85);
    vTop = vec4(crCalm(crCol(c1.x), avg, calm), lod);
    vPants = vec4(crCalm(crCol(c1.y), vec3(0.06, 0.065, 0.08), calm), two ? w : 0.0);
    vSkin = vec4(crCalm(crCol(c1.z), mix(vec3(0.32, 0.2, 0.13), avg, 0.4), calm), q.y);
    vHead = vec4(crCalm(crCol(c1.w), avg * 0.7, calm), far);
    vTrim = vec4(crCalm(crCol(c2.x), avg, clamp(calm * 1.4 + 0.1, 0.0, 0.9)), line);
    vL = vec4(dot(dir, right), dot(dir, upv), dot(dir, toward), open);
    vKey = vec4(key, A.flip); vAmb = vec4(amb, B.flip);
    vUp.xyz = vec3(right.z, upv.z, toward.z);
  }
  vec4 clip = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vec4 near = projectionMatrix * viewMatrix * vec4(p + normalize(cameraPosition - p) * pull, 1.0);
  if (near.w > 0.1) clip.z = near.z / near.w * clip.w;
  gl_Position = clip;
}`,
    fragmentShader: /* glsl */ `
uniform sampler2D tAtlas, tNor;
uniform vec4 uTune, uCalm;
${VARY}
const vec3 CR_SNOW = vec3(${(wx.snowColor || [0.6, 0.62, 0.66]).map(f).join(", ")});
float crIn(vec2 l){ return step(0.0, l.x) * step(l.x, 1.0) * step(0.0, l.y) * step(l.y, 1.0); }
// m: trousers, head, trim (shares of what is not skin), depth.
void crRead(vec2 uv, float lod, float flip, out vec4 m, out vec2 n){
  vec2 u = vec2(uv.x, uv.y * 0.5);
  float ml = clamp(lod + ${f(NL)}, 0.0, 2.5);
  vec3 a = textureLod(tNor, u, ml).rgb, b = textureLod(tNor, u + vec2(0.0, 0.5), ml).rgb;
  m = vec4(b.rg, smoothstep(0.15, 0.85, b.b), (a.b * 2.0 - 1.0) * ${f(M.range)});
  n = (a.rg * 2.0 - 1.0) * vec2(flip, 1.0);
}
void main(){
  float hz = vSkin.w, far = vHead.w, open = vL.w, kind = vAdd.w;
  float low = mix(uTune.w + 0.22 * open, 1.0, smoothstep(0.05, 1.3, hz));
  float reach = mix(0.5, 1.0, smoothstep(vTrim.w - 0.25, vTrim.w + 0.2, hz));
  vec3 alb, n; float ao, alpha = 1.0, up, lit = 1.0;
  if (kind > 0.5) {
    vec2 q = vUv.xy;
    alb = vTop.rgb; n = normalize(vLoc.xyz); up = n.z;
    ao = 0.8;
    if (kind < 1.5) {
      float x = abs(q.x * 2.0 - 1.0);
      // Rounded back over a post.
      vec2 e = max(vec2(x - 0.7, (q.y - 0.84) * 3.2), 0.0);
      float back = step(0.44, q.y) * step(length(e), 0.3);
      float post = step(x, 0.14) * step(q.y, 0.46);
      if (back + post < 0.5) discard;
      // A molded shell: a raised rim around a dished middle.
      float rim = max(smoothstep(0.7, 0.85, x), smoothstep(0.86, 0.93, q.y));
      ao = back > 0.5 ? mix(0.55, 1.0, smoothstep(0.45, 0.95, q.y)) * (0.85 + 0.25 * rim) * vTop.w : 0.5;
      if (back < 0.5) alb = vec3(0.03);
      alb = mix(alb, CR_SNOW, vUp.w * 0.5 * back);
    } else if (kind > 2.5) alb = vec3(0.035);
    else { alb = mix(alb, CR_SNOW, vUp.w * 0.6); ao *= vTop.w; }
    ao *= low;
  } else {
    float lod = vTop.w, b = vPants.w;
    vec3 s = textureLod(tAtlas, vUv.xy, lod).rgb;
    float cov = s.b, skin = s.g, sh = s.r, wb = 0.0;
    if (b > 0.0) {
      vec3 s2 = textureLod(tAtlas, vUv.zw, lod).rgb;
      float ca = s.b * crIn(vLoc.xy) * (1.0 - b), cb = s2.b * crIn(vLoc.zw) * b;
      cov = ca + cb;
      wb = cb / max(cov, 1e-3);
      skin = mix(skin, s2.g, wb); sh = mix(sh, s2.r, wb);
      // Keep the outline whole while one figure gives way to the other.
      cov = min(1.0, cov * (1.0 + 3.2 * b * (1.0 - b)));
    }
    // Coverage thins in the smaller mip levels; lift it back, and let
    // the edge widen with distance.
    cov *= 1.0 + max(lod - 0.5, 0.0) * 0.26;
    float edge = mix(max(fwidth(cov), 0.08), 0.7, far);
    alpha = clamp((cov - 0.45) / edge + 0.5, 0.0, 1.0);
    if (alpha < 0.04) discard;
    vec4 m; vec2 nxy;
    crRead(vUv.xy, lod, vKey.w, m, nxy);
    if (b > 0.0) { vec4 m2; vec2 n2; crRead(vUv.zw, lod, vAmb.w, m2, n2); m = mix(m, m2, wb); nxy = mix(nxy, n2, wb); }
    float sum = m.x + m.y + m.z;
    vec3 worn = (vPants.rgb * m.x + vHead.rgb * m.y + vTrim.rgb * m.z) / max(sum, 1.0) + vTop.rgb * max(1.0 - sum, 0.0);
    alb = mix(worn, vSkin.rgb, skin);
    nxy *= 1.0 - far * 0.6;
    n = normalize(vec3(nxy, sqrt(max(0.03, 1.0 - dot(nxy, nxy)))));
    up = dot(n, vUp.xyz);
    alb = mix(alb, CR_SNOW, vUp.w * 0.25 * smoothstep(0.3, 0.8, up) * (1.0 - 0.5 * far));
    ao = mix(min(sh * 1.2, 1.15), 0.8, far * 0.7) * low;
    // Arms, chin and knees shade what lies behind them.
    if (vStep.z > 0.01 && vL.z > -0.3) {
      float hit = 0.0;
      for (int i = 1; i <= 4; i++) {
        float t = 0.012 + 0.016 * float(i * i);
        vec2 uv = vUv.xy + vL.xy * t * vStep.xy;
        float d = (textureLod(tNor, vec2(uv.x, uv.y * 0.5), 0.5).b * 2.0 - 1.0) * ${f(M.range)} - (m.w + vL.z * t);
        hit = max(hit, smoothstep(0.02, 0.07, d) * (1.0 - smoothstep(0.3, 0.5, d)));
      }
      lit = 1.0 - 0.6 * hit * vStep.z;
    }
  }
  float nl = clamp(dot(n, vL.xyz) * ${f(1 - how.wrap)} + ${f(how.wrap)}, 0.0, 1.0);
  float back = kind > 0.5 ? 0.0 : (1.0 - n.z) * (1.0 - n.z) * clamp(-vL.z + 0.1, 0.0, 1.0) * (1.0 - far);
  vec3 direct = vKey.rgb * ((nl * mix(0.5, 1.0, low) * lit + back * 0.2) * reach);
  vec3 amb = vAmb.rgb * (0.85 + 0.4 * up);
  vec3 c = alb * ao * (direct + amb);
  // Holds bright cloth back so the players stay the brightest thing.
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c /= 1.0 + max(l - 0.35, 0.0) * uCalm.y;
  gl_FragColor = vec4(c + vAdd.rgb, alpha);
}`,
  };
  out.cast = {
    vertexShader: "#define CR_CAST\n" + out.vertexShader,
    fragmentShader: `
uniform sampler2D tAtlas;
${VARY}
float crIn(vec2 l){ vec2 e = smoothstep(vec2(-0.1), vec2(0.05), l) * smoothstep(vec2(-0.1), vec2(0.05), 1.0 - l); return e.x * e.y; }
void main(){
  float lod = clamp(vTop.w + 2.5, 2.5, 3.5);
  float cov = textureLod(tAtlas, vUv.xy, lod).b * crIn(vLoc.xy);
  if (vPants.w > 0.0) cov = mix(cov, textureLod(tAtlas, vUv.zw, lod).b * crIn(vLoc.zw), vPants.w);
  float k = smoothstep(0.05, 0.7, cov) * vStep.w;
  if (k < 0.01) discard;
  gl_FragColor = vec4(vec3(1.0 - k), 1.0);
}`,
  };
  return out;
}
