// Faces, facial hair and eyes. See ../hooks.js for what a piece may do.
// Each player gets his own eye color, gaze and beard color. Beards and
// brows keep their strands up close, and faces in the shade of a helmet
// take a little more light.
import { KIND, smooth, lum, f } from "../util.js";

// Iris colors, linear. The last number warms the ring around the pupil.
const IRIS = {
  espresso: [0.05, 0.026, 0.015, 0.2],
  brown: [0.08, 0.042, 0.022, 0.4],
  amber: [0.105, 0.06, 0.027, 0.5],
  hazel: [0.082, 0.068, 0.036, 1.0],
  green: [0.064, 0.086, 0.062, 0.6],
  gray: [0.092, 0.104, 0.112, 0.15],
  blue: [0.064, 0.088, 0.118, 0.2],
};
// Beard colors, linear albedo.
const BEARD = {
  black: [0.022, 0.016, 0.012],
  espresso: [0.03, 0.02, 0.014],
  brown: [0.05, 0.031, 0.019],
  chestnut: [0.072, 0.04, 0.021],
  auburn: [0.1, 0.04, 0.019],
  sandy: [0.11, 0.072, 0.04],
  ginger: [0.14, 0.06, 0.025],
  salt: [0.05, 0.042, 0.037],
};
// What suits each face: eye colors and beard colors to choose from, and
// how much gray runs through the beard.
const CAST = {
  corner: { eyes: ["espresso", "brown"], beard: ["black"] },
  quarterback: { eyes: ["blue", "hazel", "green"], beard: ["brown", "chestnut", "sandy"] },
  linebacker: { eyes: ["brown", "hazel"], beard: ["espresso", "brown"] },
  sprinter: { eyes: ["espresso", "brown"], beard: ["black"] },
  tackle: { eyes: ["brown", "espresso"], beard: ["black", "espresso"] },
  guard: { eyes: ["green", "blue", "gray"], beard: ["auburn", "ginger", "chestnut"] },
  kicker: { eyes: ["green", "blue"], beard: ["ginger", "auburn"] },
  nose: { eyes: ["espresso", "brown"], beard: ["black"] },
  safety: { eyes: ["espresso", "brown"], beard: ["black", "espresso"] },
  veteran: { eyes: ["hazel", "gray", "brown"], beard: ["salt", "brown"], gray: 0.45 },
  slot: { eyes: ["amber", "hazel", "brown"], beard: ["espresso", "brown"] },
  fullback: { eyes: ["gray", "blue", "brown"], beard: ["chestnut", "brown", "auburn"], gray: 0.12 },
  end: { eyes: ["espresso", "brown"], beard: ["black"] },
  back: { eyes: ["brown", "espresso", "amber"], beard: ["black", "espresso"] },
  edge: { eyes: ["brown", "amber", "espresso"], beard: ["black", "espresso"] },
};
const byTone = (tone) => (tone < 3 ? { eyes: ["espresso", "brown", "amber"], beard: ["black", "espresso"] }
  : tone < 5 ? { eyes: ["brown", "hazel", "amber"], beard: ["espresso", "brown"] }
  : { eyes: ["blue", "green", "hazel", "brown", "gray"], beard: ["brown", "chestnut", "sandy", "auburn"] });
const LIGHT_EYES = new Set(["green", "gray", "blue"]), LIGHT_BEARD = new Set(["chestnut", "auburn", "sandy", "ginger"]);

const pick = (list, u) => list[Math.min(list.length - 1, Math.floor(u * list.length))];

function look(L, c) {
  const F = ((c.B && c.B.faces) || [])[L.face], tone = (L.dress && L.dress.skinIdx) ?? 3;
  const roll = (k) => c.roll(6100 + k);
  const cast = (F && CAST[F.name]) || byTone(tone);
  // A face worn outside its tones takes colors that suit the tone.
  let eyes = cast.eyes, beards = cast.beard;
  if (tone < 3) { eyes = eyes.filter((e) => !LIGHT_EYES.has(e)); beards = beards.filter((b) => !LIGHT_BEARD.has(b)); }
  if (L.worn && L.worn.some((w) => w.startsWith("hair_"))) beards = beards.filter((b) => !LIGHT_BEARD.has(b));
  const fallback = byTone(Math.min(tone, 4));
  const eye = pick(eyes.length ? eyes : fallback.eyes, roll(1)), beard = pick(beards.length ? beards : fallback.beard, roll(2));
  const k = 0.9 + 0.25 * roll(3), kb = 0.88 + 0.24 * roll(4);
  L.beard = BEARD[beard].map((v) => v * kb);
  const side = roll(5) - 0.5;
  L.faces = {
    eye, beard,
    iris: IRIS[eye].slice(0, 3).map((v) => v * k), warm: IRIS[eye][3],
    // Most look ahead; some glance aside. In mm on the eyeball.
    gaze: [Math.sign(side) * Math.max(0, Math.abs(side) - 0.2) * 6, 0.3 + (roll(6) - 0.5) * 0.5],
    size: 6.4 + 0.4 * roll(7),
    pupil: 0.36 + 0.08 * roll(8),
    fill: 1.2 - 1.0 * smooth(0, 6, tone),
    white: 0.68 + 0.24 * smooth(0, 5, tone),
    gray: (cast.gray || 0) * (0.6 + 0.6 * roll(9)),
    seed: roll(10),
  };
}

function paint(row, m, L) {
  const X = L.faces;
  if (!X) return row;
  if (m.kind === KIND.skin) {
    row[8] = X.fill; row[9] = X.gray; row[10] = X.seed; row[11] = 1;
  } else if (m.kind === KIND.color && m.slot === "eyes" && m.faces) {
    row[0] = row[1] = row[2] = X.white;
    row[4] = X.iris[0]; row[5] = X.iris[1]; row[6] = X.iris[2]; row[7] = X.size;
    row[8] = X.gaze[0]; row[9] = X.gaze[1]; row[10] = X.pupil + 2 * Math.round(X.warm * 4); row[11] = 0.15 + 0.55 * X.fill;
  }
  return row;
}

const built = (c) => !!(c && c.head && c.head.faces);

const fPars = `float facesHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float facesNoise(vec2 p) {
  vec2 i = floor(p), u = fract(p); u = u * u * (3.0 - 2.0 * u);
  return mix(mix(facesHash(i), facesHash(i + vec2(1.0, 0.0)), u.x), mix(facesHash(i + vec2(0.0, 1.0)), facesHash(i + 1.0), u.x), u.y);
}`;

const prep = `float facesHair = 0.0, facesFill = 0.0, facesGlint = 0.0, facesEye = 0.0, facesStrand = 0.5;
float facesPx = length(fwidth(vPlRest)) * 914.4;`;

// The eye, drawn in mm across the eyeball.
const eyes = (c, was) => `${was}
  if (vPl1.w > 0.0) {
    vec2 q = vPlAux.yz * 10.0;
    float side = vPlRest.x > 0.0 ? 1.0 : -1.0;
    float xo = q.x * side;
    float aa = clamp(facesPx * 0.7, 0.15, 2.5);
    // White of the eye, warmer toward the corners.
    float corner = smoothstep(5.0, 13.0, abs(xo - 1.5));
    vec3 white = mix(vec3(0.40, 0.36, 0.33), vec3(0.30, 0.19, 0.16), corner);
    white = mix(white, vec3(0.32, 0.14, 0.12), 1.0 - smoothstep(-10.5, -7.5, xo));
    vec2 d = q - vPl2.xy;
    float r = length(d) / vPl1.w;
    float warm = floor(vPl2.z * 0.5) * 0.25, pupil = vPl2.z - warm * 8.0;
    vec3 iris = vPl1.rgb;
    float fib = 0.0;
    if (uPlQ.x > 0.0 && facesPx < 1.2) {
      vec2 dir = d / max(length(d), 1e-3);
      fib = (facesNoise(dir * 7.0 + r * 1.5) - 0.5) * (1.0 - smoothstep(0.5, 1.2, facesPx));
    }
    iris = mix(iris, iris * vec3(1.5, 1.05, 0.6) + vec3(0.03, 0.015, 0.0), warm * (1.0 - smoothstep(0.4, 0.7, r)));
    iris *= (1.25 - 0.45 * smoothstep(0.45, 0.95, r)) * (1.0 + 0.6 * fib);
    // Light gathers low in the iris, across from the sky.
    iris *= 1.0 + 0.3 * smoothstep(0.0, 0.8, -d.y / vPl1.w);
    iris *= 1.0 - 0.7 * smoothstep(0.72, 0.98, r);
    float e = aa / vPl1.w;
    iris = mix(vec3(0.006), iris, smoothstep(pupil - e, pupil + e, r));
    float inIris = 1.0 - smoothstep(0.95 - e, 1.0 + e, r);
    vec3 col = mix(white * vPl0.rgb, iris, inIris);
    // Shade of the lids.
    float bend = (xo - 1.5) * (xo - 1.5) * 0.022;
    float top = 3.6 - bend - q.y, low = q.y + 3.7 - bend * 0.4;
    float lid = mix(0.3, 1.0, smoothstep(0.0, 4.2, top)) * mix(0.68, 1.0, smoothstep(-0.3, 1.8, low));
    lid *= mix(0.55, 1.0, smoothstep(0.0, 5.0, min(xo + 10.0, 13.5 - xo)));
    plC = col * lid;
    plRough = 0.1;
    facesEye = 1.0; facesFill = vPl2.w;
    // A catchlight up and to one side of the pupil.
    vec2 g = d - vec2(-1.7, 1.3);
    float gr = max(0.7, aa * 0.8);
    facesGlint = (1.0 - smoothstep(gr * 0.5, gr * 1.3, length(g * vec2(1.0, 1.15)))) * min(1.0, 1.6 / gr) * smoothstep(-0.5, 1.0, top);
  }`;

const face = (c) => {
  const h0 = (c.head && c.head.hair0) || 0.06, mean = (c.head && c.head.skinMean) || [0.5, 0.3, 0.21], ml = lum(mean) * 0.95;
  const own = built(c);
  return `// Beards and brows are stored as a known gray over the skin.
      float h = pB.a;
      vec3 facesTint = vPl0.rgb;
      if (vPl2.w == 1.0 && vPlAux.x > 0.0) {
        // Keep what the skin's own shading did to the color.
        facesTint = clamp(plC / max(t, vec3(1e-3)), vec3(0.0), vec3(4.0));
        facesTint = mix(vPl0.rgb, facesTint, step(0.01, t.g));
        float tl = dot(t, PL_W);
        ${own ? `// The color map is finer than the mask: read coverage back from it.
        float est = clamp((${f(ml)} - tl) / ${f(ml - h0)}, 0.0, 1.0);
        float band = smoothstep(0.25, 0.45, h) * (1.0 - smoothstep(0.85, 0.97, h));
        h = mix(h, clamp(est, h - 0.25, h + 0.25), 0.6 * band);` : ""}
        if (uPlQ.x > 0.0 && h > 0.03 && facesPx < 3.0) {
          float near = 1.0 - smoothstep(1.2, 3.0, facesPx);
          vec3 mm = vPlRest * 914.4;
          float brow = step(1788.0, mm.y) * step(100.0, mm.z);
          float around = atan(mm.x, mm.z - 64.0) * 90.0;
          vec2 s = brow > 0.5 ? vec2(mm.y * 1.1 + abs(mm.x) * 0.5, abs(mm.x) * 0.22) : vec2(around * 1.1 + mm.y * 0.1, mm.y * 0.3);
          s += vPl2.z * 50.0;
          float n = facesNoise(s) * 0.65 + facesNoise(s * vec2(2.1, 1.7) + 7.0) * 0.35;
          facesStrand = mix(0.5, n, near);
          float edge = 4.0 * h * (1.0 - h);
          h = clamp(h + (facesStrand - 0.5) * 0.4 * edge * smoothstep(0.1, 0.3, h), 0.0, 1.0);
        }
      }
      float facesTop = ${own ? "mix(1.0, 2.4, smoothstep(0.6, 0.95, h))" : "mix(1.0, 1.8, smoothstep(0.8, 1.0, h))"};
      vec3 hair = min(t, vec3(h * ${f(h0)} * facesTop));
      ${own ? `// Where hair covers all, the whole color is hair.
      hair = mix(hair, vec3(dot(t, PL_W)), smoothstep(0.9, 0.98, h));` : ""}
      vec3 beardC = vPl1.rgb;
      if (vPl2.w == 1.0 && vPlAux.x > 0.0) {
        float det = dot(hair, PL_W) / max(h * ${f(h0)}, 1e-3);
        beardC *= 0.75 + 0.5 * facesStrand;
        float salt = vPl2.y * smoothstep(0.9, 1.6, det + (facesStrand - 0.5)) * (1.0 - step(1.95, vPlRest.y));
        beardC = mix(beardC, vec3(${f(0.11 / h0)}, ${f(0.1 / h0)}, ${f(0.095 / h0)}), salt * 0.5);
      }
      plC = max(t - hair, vec3(0.0)) * facesTint + hair * beardC;
      plSkin = 1.0 - h;
      plRough = mix(plRough, 0.72 + 0.12 * (facesStrand - 0.5), h);
      plIn = vPlAux.x;
      if (vPl2.w == 1.0 && vPlAux.x > 0.0) {
        facesHair = smoothstep(0.4, 0.9, h);
        facesFill = vPl2.x;
        plLift += facesHair * (facesStrand - 0.5) * 0.0003;
      }`;
};

const cavity = (c) => `// The shadow map is too coarse for the brim of a helmet.
  float h = plIn * ${f(c.K.cavity)};
  reflectedLight.directDiffuse *= 1.0 - h; reflectedLight.directSpecular *= 1.0 - h;
  reflectedLight.indirectDiffuse *= 1.0 - 0.25 * h; reflectedLight.indirectSpecular *= 1.0 - 0.5 * h;`;

const lit = `if (facesFill > 0.0) {
  // Light bounced into the helmet, strongest where the face is in shade
  // and fading out down the neck and under the brim.
  float open = smoothstep(1.78, 1.85, vPlRest.y) * smoothstep(0.04, 0.12, vPlRest.z);
  open *= 1.0 - 0.6 * smoothstep(1.958, 1.985, vPlRest.y);
  vec3 albF = material.diffuseContribution;
  float la = max(dot(albF, PL_W), 0.01);
  vec3 got = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  float E = dot(got, PL_W) / la;
  float scene = dot(uSkyAvg, PL_W) + 0.3183 * dot(uSunCol, PL_W) * 0.3 + 0.3183 * dot(wxBankCol(0) + wxBankCol(1) + wxBankCol(2) + wxBankCol(3), PL_W) * 0.25;
  float shade = 1.0 - smoothstep(0.5, 1.6, E / max(scene, 1e-3));
  // Shaped from above and in front, so that the form holds.
  vec3 key = normalize(vec3(0.25, 0.55, 0.8));
  float form = 0.35 + 0.9 * saturate(dot(normal, key) * 0.6 + 0.4);
  vec3 hue = got / max(dot(got, PL_W), 1e-5);
  hue = mix(vec3(1.0), clamp(hue, 0.6, 1.5), 0.5);
  float add = facesFill * open * shade * form * max(scene * 0.55, E * 0.6);
  reflectedLight.indirectDiffuse += albF * hue * add;
  float lit = E + add;
  if (facesHair > 0.0) {
    // Hair soaks up the sky's gray and keeps a sheen along the strands.
    reflectedLight.indirectSpecular *= 1.0 - 0.7 * facesHair;
    reflectedLight.directSpecular *= 1.0 - 0.55 * facesHair;
    vec3 hv = normalize(key + geometryViewDir);
    float sh = pow(saturate(dot(normal, hv)), 6.0);
    reflectedLight.indirectSpecular += facesHair * open * lit * (0.001 + 0.007 * sh) * (0.5 + facesStrand) * mix(vec3(1.0), albF / la, 0.5);
  }
  if (facesEye > 0.0) {
    reflectedLight.indirectDiffuse += albF * hue * lit * 0.1;
    reflectedLight.indirectSpecular += facesGlint * lit * 0.8 * hue;
  }
}`;

export default {
  name: "faces",
  tune: { cavity: 0.22 },
  look, paint,
  blocks: { eyes, face, cavity },
  add: { fPars, prep, lit },
};
