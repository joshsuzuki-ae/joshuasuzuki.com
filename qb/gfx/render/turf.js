// The playing surface. Scanned grass at two scales with its normals and
// occlusion, variation across the whole field, mowing stripes that flip
// with the view, and paint that sits in the grass. Yard lines, hashes and
// the border are drawn in the shader so they stay sharp; numerals and end
// zone lettering come from a mask.
import { THREE, FIELD_WIDTH as FW, CENTER_X, HASH_LEFT, HASH_RIGHT } from "./shared.js";
import { GRASS } from "./assets.js";
import { endZoneColors } from "../../js/gameday/field-paint.js";

export const FONT = "'Gfx Field', 'Arial Narrow', Arial, sans-serif";

// r: white paint. g: lettering fill. b: lettering edge.
function markings(label) {
  const k = 32;
  const cv = document.createElement("canvas");
  cv.width = Math.round(FW * k);
  cv.height = 120 * k;
  const g = cv.getContext("2d");
  g.fillStyle = "#000";
  g.fillRect(0, 0, cv.width, cv.height);
  g.globalCompositeOperation = "lighter";
  const base = () => g.setTransform(k, 0, 0, -k, 0, 110 * k);
  base();
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  // Draws text `h` yards tall and `w` wide, centered on the origin, in a
  // frame where y is up.
  const fit = (text, x, h, w, stroke) => {
    g.save();
    g.translate(x, -h / 2);
    g.font = `800 100px ${FONT}`;
    const m = g.measureText(text);
    const cap = m.actualBoundingBoxAscent || 70;
    const s = h / cap;
    g.scale(w / m.width, -s);
    if (stroke) { g.lineJoin = "miter"; g.lineWidth = stroke / s; g.strokeText(text, 0, 0); }
    else g.fillText(text, 0, 0);
    g.restore();
  };
  g.fillStyle = "#f00";
  for (let y = 10; y <= 90; y += 10) {
    const n = y <= 50 ? y : 100 - y;
    for (const left of [true, false]) {
      g.save();
      g.translate(left ? 11 : FW - 11, y);
      g.rotate(left ? -Math.PI / 2 : Math.PI / 2);
      fit(String(n / 10), -1.05, 2, 1.3);
      fit("0", 1.05, 2, 1.3);
      if (y !== 50) {
        const d = y < 50 === left ? 1 : -1;
        g.beginPath();
        g.moveTo(d * 2.0, 0.95); g.lineTo(d * 2.0, 0.45); g.lineTo(d * 2.95, 0.7);
        g.fill();
      }
      g.restore();
    }
  }
  const text = (label || "").toUpperCase();
  for (const far of [true, false]) {
    if (!text) break;
    g.save();
    g.translate(CENTER_X, far ? 105 : -5);
    if (!far) g.rotate(Math.PI);
    g.font = `800 100px ${FONT}`;
    const m = g.measureText(text);
    const natural = m.width / (m.actualBoundingBoxAscent || 70);
    const w = Math.min(FW - 12, natural * 5.4 * 1.3);
    const h = Math.min(5.4, (w / natural) * 1.2);
    g.strokeStyle = "#00f";
    fit(text, 0, h, w, 0.6);
    g.fillStyle = "#0f0";
    fit(text, 0, h, w);
    g.fillStyle = "#00f";
    for (const s of [-1, 1]) {
      g.fillRect(s * (FW / 2 - 1.6) - 0.4, -3.8, 0.8, 7.6);
      g.fillRect(s * (FW / 2 - 2.7) - 0.15, -3.8, 0.3, 7.6);
    }
    g.restore();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

const f = (v) => v.toFixed(4);
const PARS = /* glsl */ `
uniform sampler2D tGrass, tGrassN, tNoise, tMarks;
uniform vec3 uZone, uText, uEdge;
uniform vec4 uLines;
uniform vec3 uLosC, uGainC;
uniform vec3 uContact[22];
vec2 gmFoot;
// Box-filtered coverage of a band |d| < w along an axis whose pixel is px wide.
float gBand(float d, float w, float px){ px = max(px, 1e-4); return (clamp(d + w, -px * 0.5, px * 0.5) - clamp(d - w, -px * 0.5, px * 0.5)) / px; }
float gEdge(float d, float px){ return clamp(d / max(px, 1e-4) + 0.5, 0.0, 1.0); }
float gNear(float v, float s){ return v - floor(v / s + 0.5) * s; }
`;
const COLOR = /* glsl */ `
vec2 gp = vGxW.xy;
gmFoot = max(fwidth(gp), vec2(1e-4));
vec3 gView = cameraPosition - vGxW;
float gDist = length(gView);
gView /= gDist;
// Two differently turned and sized reads of the scan, traded by noise.
vec4 nz1 = texture2D(tNoise, gp / 97.0);
vec4 nz2 = texture2D(tNoise, gp / 23.0 + 0.37);
mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
vec2 u1 = gp / 1.9, u2 = rot * gp / 3.1;
float sw = smoothstep(0.38, 0.62, nz2.g);
vec3 mean = vec3(${GRASS.mean.map(f).join(",")});
vec3 sc = mix(texture2D(tGrass, u1).rgb, texture2D(tGrass, u2).rgb, sw) / mean;
vec3 sn = mix(texture2D(tGrassN, u1).rgb, texture2D(tGrassN, u2).rgb, sw);
float grain = dot(sc, vec3(0.333));
grain = clamp(1.0 + (grain - 1.0) * 1.25, 0.2, 2.4);
float far = smoothstep(12.0, 70.0, gDist);
vec4 nz3 = texture2D(tNoise, gp / 7.0);

vec3 grass = vec3(0.058, 0.112, 0.03);
grass = mix(grass, vec3(0.075, 0.108, 0.028), smoothstep(0.45, 0.8, nz1.r) * 0.6);
grass *= 0.86 + 0.28 * nz1.g;
grass *= 0.92 + 0.16 * nz2.r;
grass *= mix(1.0, 0.8 + 0.4 * nz3.b, 0.25 + 0.5 * far);
grass *= mix(vec3(grain), clamp(sc, 0.2, 2.4), 0.45);

float inX = min(gp.x, ${f(FW)} - gp.x);
float inY = min(gp.y, 100.0 - gp.y);
float inF = min(inX, min(gp.y + 10.0, 110.0 - gp.y));
float bpx = abs(inX - inF) < 1e-3 ? gmFoot.x : gmFoot.y;
float onField = gEdge(inF, bpx);
// Mowing: five-yard stripes and a faint cross pass.
float stripe = cos(3.14159265 * (gp.y - 2.5) / 5.0);
stripe = clamp(stripe * 6.0, -1.0, 1.0);
float cross2 = clamp(sin(3.14159265 * gp.x / 5.333) * 5.0, -1.0, 1.0);
float lay = stripe * (0.45 + 0.55 * gView.y);
grass *= 1.0 + onField * (0.16 * lay + 0.03 * cross2);
// Worn between the hashes and where the teams stand.
float mid = 1.0 - smoothstep(2.0, 9.0, abs(gp.x - ${f(CENTER_X)}));
float side = (1.0 - smoothstep(1.0, 4.5, abs(abs(gp.x - ${f(CENTER_X)}) - ${f(CENTER_X + 6)}))) * (1.0 - smoothstep(18.0, 24.0, abs(gp.y - 50.0)));
float wear = clamp(max(mid * 0.55, side * 0.6) * (nz2.g * 0.9 + nz1.r * 0.5 + nz3.b * 0.4 - 0.45), 0.0, 1.0);
grass = mix(grass, vec3(0.11, 0.105, 0.05) * grain, wear * 0.45);
grass *= mix(0.82, 1.0, onField);

// Paint.
vec3 mk = texture2D(tMarks, vec2(gp.x / ${f(FW)}, (gp.y + 10.0) / 120.0)).rgb * onField;
float near = 1.0 - smoothstep(0.01, 0.04, max(gmFoot.x, gmFoot.y));
mk = mix(mk, smoothstep(0.3, 0.7, mk), near);
float zone = gEdge(-inY, gmFoot.y) * onField;
float paintG = mix(1.0, grain, 0.7);
vec3 alb = mix(grass, uZone * paintG * (0.95 + 0.1 * nz2.r), zone);
alb = mix(alb, uEdge * paintG, mk.b);
alb = mix(alb, uText * paintG, mk.g);
float lw = 0.065;
float d5 = gNear(gp.y, 5.0);
float d1 = gNear(gp.y, 1.0);
float field = step(0.5, inY) * gEdge(inX - 0.11, gmFoot.x);
float ln = gBand(d5, lw, gmFoot.y) * field;
ln = max(ln, gBand(inY + 0.05, 0.11, gmFoot.y) * onField);
float hx = min(abs(gp.x - ${f(HASH_LEFT)}), abs(gp.x - ${f(HASH_RIGHT)}));
float hs = max(gBand(hx, 0.333, gmFoot.x), gBand(inX - 0.44, 0.333, gmFoot.x));
ln = max(ln, hs * gBand(d1, lw, gmFoot.y) * field);
ln = max(ln, gBand(hx, lw, gmFoot.x) * gBand(d5, 0.35, gmFoot.y) * field);
ln = max(ln, gBand(gp.x - ${f(CENTER_X)}, 0.5, gmFoot.x) * gBand(inY - 2.0, lw, gmFoot.y) * onField);
ln = max(ln, mk.r);
// The six-foot border, and a broken yellow line behind it.
float border = gBand(inF + 1.0, 1.0, bpx);
ln = max(ln, border);
float paint = ln * clamp(0.82 + 0.25 * (grain - 1.0) + 0.12, 0.0, 1.0);
alb = mix(alb, vec3(0.62, 0.62, 0.6) * mix(1.0, grain, 0.4) * (0.94 + 0.08 * nz2.b), paint);
float dash = gBand(inX + 4.0, 0.06, gmFoot.x) * gBand(gNear(gp.y, 1.5), 0.4, gmFoot.y) * step(abs(gp.y - 50.0), 25.0);
alb = mix(alb, vec3(0.7, 0.5, 0.05), dash * 0.85);
diffuseColor.rgb = alb;
`;
const SURFACE = /* glsl */ `
roughnessFactor = mix(0.92, 0.8, ln);
gxAo = mix(1.0, clamp(sn.b / ${f(GRASS.ao)}, 0.5, 1.3), 0.6);
float contactOcc = 1.0;
for (int i = 0; i < 22; i++) { vec2 cd = gp - uContact[i].xy; float cr = uContact[i].z; if (cr > 0.0) contactOcc *= 1.0 - 0.6 * exp(-dot(cd, cd) / (cr * cr) * 2.5); }
gxAo *= contactOcc;
`;
const NORMAL = /* glsl */ `
{
  vec2 tn = (sn.rg * 2.0 - 1.0) * mix(1.1, 0.5, ln);
  normal = normalize((viewMatrix * vec4(normalize(vec3(tn, 1.0)), 0.0)).xyz);
}
`;
const LIGHT = /* glsl */ `
{
  reflectedLight.directDiffuse *= mix(1.0, contactOcc, 0.35);
  // Grass has almost no sharp specular; it has a soft sheen at grazing angles.
  reflectedLight.directSpecular *= 0.12;
  reflectedLight.indirectSpecular *= 0.18;
  float gr = pow(1.0 - saturate(gView.z), 4.0);
  reflectedLight.indirectDiffuse += diffuseColor.rgb * uSkyAvg * gr * 0.5;
  reflectedLight.directDiffuse += diffuseColor.rgb * uSunCol * gxSun * 0.05 * gr * saturate(dot(-gView.xy, normalize(uSunDir.xy)));
  // The broadcast lines, laid over the lit turf under the players.
  if (uLines.z > 0.5) {
    float inside = gEdge(inX, gmFoot.x);
    float lit = clamp(0.55 + dot(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, vec3(0.33)) * 1.2, 0.0, 1.3);
    float a = gBand(gp.y - uLines.x, 0.14, gmFoot.y) * inside * (1.0 - ln * 0.3);
    reflectedLight.directDiffuse *= 1.0 - a * 0.85; reflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * (1.0 - a * 0.85) + uLosC * a * 0.85 * lit;
    if (uLines.w > 0.5) {
      float b = gBand(gp.y - uLines.y, 0.14, gmFoot.y) * inside * (1.0 - ln * 0.3);
      reflectedLight.directDiffuse *= 1.0 - b * 0.85; reflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * (1.0 - b * 0.85) + uGainC * b * 0.85 * lit;
    }
  }
}
`;

export function createTurf({ light, assets, theme, aniso, bounds }) {
  const z = endZoneColors(theme.home);
  // Paint on grass is never as bright or pure as the swatch.
  const muted = (hex, k = 0.7) => { const c = new THREE.Color(hex); const l = c.r * 0.3 + c.g * 0.6 + c.b * 0.1; return c.lerp(new THREE.Color(l, l, l), 0.15).multiplyScalar(k); };
  const marks = markings(theme.home.label);
  marks.anisotropy = aniso;
  const uniforms = {
    tGrass: { value: assets.grass },
    tGrassN: { value: assets.grassNormal },
    tNoise: { value: assets.noise },
    tMarks: { value: marks },
    uZone: { value: muted(z.ground, 0.5) },
    uText: { value: muted(z.fill) },
    uEdge: { value: muted(z.edge) },
    uLines: { value: new THREE.Vector4() },
    uContact: { value: Array.from({ length: 22 }, () => new THREE.Vector3()) },
    uLosC: { value: new THREE.Color(0.04, 0.16, 0.7) },
    uGainC: { value: new THREE.Color(0.8, 0.55, 0.02) },
  };
  const mat = light.std({ roughness: 0.9 }, { tag: "turf", uniforms, fPars: PARS, color: COLOR, surface: SURFACE, normal: NORMAL, light: LIGHT });
  const geo = new THREE.PlaneGeometry(bounds.w, bounds.h);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(CENTER_X, 50, 0);
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  return {
    mesh,
    // Sky hidden from the grass under each player.
    contact(list, scale) {
      uniforms.uContact.value.forEach((c, i) => { const it = list[i]; if (!it || it.hideBody) c.set(0, 0, 0); else c.set(it.J ? it.J.pelvis[0] : it.x, it.J ? it.J.pelvis[1] : it.y, 0.75 * scale); });
    },
    lines(s, on) {
      uniforms.uLines.value.set(s.los, s.los + s.togo, on ? 1 : 0, s.los + s.togo < 100 ? 1 : 0);
    },
  };
}
