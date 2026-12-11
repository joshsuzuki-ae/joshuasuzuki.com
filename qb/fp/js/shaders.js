// GLSL ES 3.00 sources. Everything is procedural: the field markings, the
// crowd and the sky are computed in the shaders, so the 3D view downloads no
// textures (the only texture is a row of digits painted at startup).

const FOG = `
uniform vec3 uEye;
uniform vec3 uFogCol;
uniform float uFog;
vec3 fog(vec3 c, vec3 w) {
  return mix(uFogCol, c, exp(-distance(w, uEye) * uFog));
}`;

const HASH = `
float hash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}`;

// A line of width w centered where d = 0, box-filtered over a pixel of
// footprint fw: exact coverage, so distant lines fade instead of shimmering.
const BAND = `
float band(float d, float w, float fw) {
  return clamp((min(d + 0.5 * fw, 0.5 * w) - max(d - 0.5 * fw, -0.5 * w)) / fw, 0.0, 1.0);
}`;

// ---------------------------------------------------------------- solids

export const LIT_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec4 iM0;
layout(location = 3) in vec4 iM1;
layout(location = 4) in vec4 iM2;
layout(location = 5) in vec4 iM3;
layout(location = 6) in vec4 iCol;
uniform mat4 uVP;
out vec3 vN;
out vec3 vW;
out vec4 vCol;
void main() {
  vec4 w = mat4(iM0, iM1, iM2, iM3) * vec4(aPos, 1.0);
  // Inverse-transpose for a rotation times a non-uniform scale.
  vec3 s2 = vec3(dot(iM0.xyz, iM0.xyz), dot(iM1.xyz, iM1.xyz), dot(iM2.xyz, iM2.xyz));
  vN = mat3(iM0.xyz, iM1.xyz, iM2.xyz) * (aNrm / s2);
  vW = w.xyz;
  vCol = iCol;
  gl_Position = uVP * w;
}`;

// The fourth color component is the material: 0 matte, up to 1 emissive
// (lights, video boards), negative glossy (helmets).
export const LIT_FS = `#version 300 es
precision highp float;
in vec3 vN;
in vec3 vW;
in vec4 vCol;
uniform vec3 uSun;
uniform vec3 uSunCol;
uniform vec3 uSkyAmb;
uniform vec3 uGndAmb;
uniform vec4 uShade;
uniform vec2 uFade;
${FOG}
out vec4 o;
void main() {
  // Bodies right on top of the camera dissolve (a dither, so no blending)
  // between uFade.x and uFade.y yards, when uFade.y is set.
  if (uFade.y > 0.0) {
    float keep = smoothstep(uFade.x, uFade.y, distance(vW.xy, uEye.xy));
    if (keep < fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;
  }
  vec3 n = normalize(vN);
  // Out of the sun inside the stadium's shadow.
  float sun = 1.0 - uShade.w * 2.2 * clamp((dot(vW.xy, uShade.xy) - uShade.z) * 0.35, 0.0, 1.0);
  vec3 c = vCol.rgb * (mix(uGndAmb, uSkyAmb, n.z * 0.5 + 0.5) + uSunCol * max(dot(n, uSun), 0.0) * max(sun, 0.25));
  if (vCol.a < 0.0) {
    vec3 h = normalize(normalize(uEye - vW) + uSun);
    c += uSunCol * pow(max(dot(n, h), 0.0), 48.0) * -vCol.a * sun;
  }
  c = mix(c, vCol.rgb, clamp(vCol.a, 0.0, 1.0));
  o = vec4(fog(c, vW), 1.0);
}`;

// ---------------------------------------------------------------- field

export const FIELD_VS = `#version 300 es
layout(location = 0) in vec2 aPos;
uniform mat4 uVP;
out vec2 vP;
void main() {
  vP = aPos;
  gl_Position = uVP * vec4(aPos, 0.0, 1.0);
}`;

export const FIELD_FS = `#version 300 es
precision highp float;
in vec2 vP;
uniform vec3 uLight;
uniform vec3 uTurfA;
uniform vec3 uTurfB;
uniform vec3 uApron;
uniform vec3 uEndZone;
uniform vec3 uPaint;
uniform vec4 uShade;
uniform float uSnow;
uniform float uDetail;
uniform sampler2D uDigits;
${FOG}
${HASH}
${BAND}
out vec4 o;

const float W = 53.3333;
const float HASH_L = 23.583;

float digit(vec2 uv, float n, vec2 gx, vec2 gy) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
  return textureGrad(uDigits, vec2((n + uv.x) / 10.0, 1.0 - uv.y), gx, gy).r;
}

void main() {
  vec2 p = vP;
  vec2 fw = max(fwidth(p), vec2(1e-4));
  float fwm = max(fw.x, fw.y);

  // Mown stripes every five yards, with a little grain up close.
  vec3 turf = mix(uTurfA, uTurfB, mod(floor(p.y / 5.0), 2.0));
  float grain = (hash(floor(p * 7.0)) - 0.5) * clamp(1.0 - fwm * 5.0, 0.0, 1.0) * uDetail;
  turf *= 1.0 + grain * 0.12;
  turf = mix(turf, vec3(0.86, 0.89, 0.93), uSnow * (0.55 + 0.45 * hash(floor(p * 0.7))));

  float inField = band(p.x - W * 0.5, W, fw.x) * band(p.y - 50.0, 120.0, fw.y);
  float inBorder = band(p.x - W * 0.5, W + 4.0, fw.x) * band(p.y - 50.0, 124.0, fw.y);
  float inPlay = band(p.y - 50.0, 100.0, fw.y);
  vec3 c = mix(uApron, uPaint, inBorder);
  c = mix(c, turf, inField);
  c = mix(c, uEndZone * (0.8 + grain * 0.2), inField * (1.0 - inPlay) * 0.9);

  // Yard lines, goal lines, hash marks.
  float line = band(p.y - 5.0 * floor(p.y / 5.0 + 0.5), 0.111, fw.y);
  line = max(line, band(p.y, 0.222, fw.y) + band(p.y - 100.0, 0.222, fw.y));
  float tick = band(p.y - floor(p.y + 0.5), 0.111, fw.y);
  float marks = band(p.x - (HASH_L - 0.333), 0.667, fw.x) + band(p.x - (W - HASH_L + 0.333), 0.667, fw.x);
  marks += band(p.x - 0.444, 0.667, fw.x) + band(p.x - (W - 0.444), 0.667, fw.x);
  line = max(line, tick * marks) * inField * band(p.y - 50.0, 100.3, fw.y);

  // Painted numbers every ten yards, each read from its own sideline.
  float yl = 10.0 * floor(p.y / 10.0 + 0.5);
  if (yl > 5.0 && yl < 95.0 && abs(p.y - yl) < 1.8) {
    float tens = min(yl, 100.0 - yl) / 10.0;
    vec2 dx = dFdx(p);
    vec2 dy = dFdy(p);
    vec2 gx = vec2(dx.y / 13.33, dx.x / 2.0);
    vec2 gy = vec2(dy.y / 13.33, dy.x / 2.0);
    float num = 0.0;
    if (p.x > 9.9 && p.x < 12.1) {
      float along = yl - p.y;
      float v = (p.x - 10.0) / 2.0;
      num = digit(vec2((along + 1.667) / 1.333, v), tens, gx, gy) + digit(vec2((along - 0.333) / 1.333, v), 0.0, gx, gy);
    } else if (p.x > W - 12.1 && p.x < W - 9.9) {
      float along = p.y - yl;
      float v = (W - 10.0 - p.x) / 2.0;
      num = digit(vec2((along + 1.667) / 1.333, v), tens, gx, gy) + digit(vec2((along - 0.333) / 1.333, v), 0.0, gx, gy);
    }
    line = max(line, num);
  }
  c = mix(c, uPaint, line * (1.0 - uSnow * 0.5));

  // The stadium's shadow across a day game.
  c *= 1.0 - uShade.w * clamp((dot(p, uShade.xy) - uShade.z) * 0.35, 0.0, 1.0);
  o = vec4(fog(c * uLight, vec3(p, 0.0)), 1.0);
}`;

// ---------------------------------------------------------------- crowd

export const CROWD_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUV;
layout(location = 2) in vec3 aNrm;
layout(location = 3) in vec3 aCol;
layout(location = 4) in float aKind;
uniform mat4 uVP;
out vec2 vUV;
out vec3 vW;
out vec3 vN;
out vec3 vCol;
out float vKind;
void main() {
  vUV = aUV;
  vW = aPos;
  vN = aNrm;
  vCol = aCol;
  vKind = aKind;
  gl_Position = uVP * vec4(aPos, 1.0);
}`;

// Seats are cells of the stand's uv space: one fan per cell, colored from a
// hash of the cell. Far away the cells blend into the section's mean color.
// vKind 1 is a plain wall or fascia, 2 a glowing ribbon board.
export const CROWD_FS = `#version 300 es
precision highp float;
in vec2 vUV;
in vec3 vW;
in vec3 vN;
in vec3 vCol;
in float vKind;
uniform vec3 uHome;
uniform vec3 uHome2;
uniform vec3 uAway;
uniform vec3 uMean;
uniform vec3 uLight;
uniform vec3 uSun;
uniform float uTime;
uniform float uCheer;
uniform float uDetail;
${FOG}
${HASH}
${BAND}
out vec4 o;
void main() {
  vec2 cell = floor(vUV);
  vec2 f = fract(vUV);
  vec2 fwv = fwidth(vUV);
  float fwm = max(fwv.x, fwv.y);
  float h = hash(cell);
  float h2 = hash(cell + 17.3);
  vec3 shirt = h < 0.46 ? uHome : h < 0.58 ? uHome2 : h < 0.70 ? vec3(0.9) : h < 0.84 ? vec3(0.13, 0.14, 0.17) : h < 0.9 ? uAway : vec3(0.5, 0.52, 0.56);
  vec3 skin = mix(vec3(0.84, 0.65, 0.52), vec3(0.44, 0.3, 0.22), step(0.62, fract(h * 7.13)));
  vec3 seat = vec3(0.1, 0.11, 0.13);
  float taken = step(h2, 0.95);
  vec3 c = mix(seat, shirt * 0.8 + skin * 0.12, 0.8 * taken);
  if (fwm < 0.7 && uDetail > 0.5) {
    float bob = sin(uTime * (7.0 + h2 * 5.0) + h * 40.0) * uCheer * 0.09;
    vec2 q = f - vec2(0.5, bob);
    float body = step(abs(q.x), 0.36) * step(q.y, 0.58) * step(0.02, q.y);
    float head = step(length(q - vec2(0.0, 0.74)), 0.17);
    vec3 near = mix(mix(seat, shirt, body), skin, head);
    c = mix(mix(seat, near, taken), c, smoothstep(0.25, 0.7, fwm));
  }
  float block = hash(floor(vUV / vec2(9.0, 5.0)));
  c = mix(c, uMean * (0.9 + 0.2 * block), smoothstep(0.8, 1.8, fwm));
  // Stair aisles between sections.
  float aisle = band(vUV.x - 26.0 * floor(vUV.x / 26.0 + 0.5), 1.3, fwv.x);
  c = mix(c, vec3(0.2, 0.21, 0.24), aisle * 0.85);
  float lit = 0.78 + 0.22 * max(dot(normalize(vN), uSun), 0.0);
  c *= uLight * lit * (1.0 + uCheer * 0.12);
  if (vKind > 1.5) c = vCol * (0.85 + 0.15 * sin(vUV.x * 0.35 + uTime * 0.6));
  else if (vKind > 0.5) c = vCol * uLight * lit;
  o = vec4(fog(c, vW), 1.0);
}`;

// ---------------------------------------------------------------- sky

export const SKY_VS = `#version 300 es
layout(location = 0) in vec2 aPos;
uniform vec3 uR;
uniform vec3 uU;
uniform vec3 uF;
uniform vec2 uTan;
out vec3 vDir;
void main() {
  vDir = uF + uR * aPos.x * uTan.x + uU * aPos.y * uTan.y;
  gl_Position = vec4(aPos, 1.0, 1.0);
}`;

export const SKY_FS = `#version 300 es
precision highp float;
in vec3 vDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uFogCol;
uniform vec3 uSun;
uniform vec3 uSunCol;
uniform float uGlow;
uniform float uClouds;
${HASH}
out vec4 o;
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec3 d = normalize(vDir);
  float up = clamp(d.z, 0.0, 1.0);
  vec3 c = mix(uHorizon, uZenith, pow(up, 0.6));
  if (uClouds > 0.0 && d.z > 0.02) {
    vec2 q = d.xy / (d.z + 0.12) * 1.4;
    float n = noise(q) * 0.55 + noise(q * 2.3 + 7.1) * 0.3 + noise(q * 5.1 + 3.7) * 0.15;
    float cover = smoothstep(0.52, 0.8, n) * smoothstep(0.02, 0.2, d.z) * uClouds;
    c = mix(c, mix(uHorizon, vec3(1.0), 0.6), cover * 0.75);
  }
  float s = max(dot(d, uSun), 0.0);
  c += uSunCol * (pow(s, 600.0) * 1.5 + pow(s, 12.0) * 0.18) * uGlow;
  c = mix(uFogCol, c, smoothstep(-0.02, 0.06, d.z));
  o = vec4(c, 1.0);
}`;

// ---------------------------------------------------------------- sprites

// uMode 0: quads lying on the turf (shadows). 1: quads facing the camera
// (markers, light glows, read numbers).
export const SPRITE_VS = `#version 300 es
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec3 iPos;
layout(location = 2) in vec2 iSize;
layout(location = 3) in vec4 iCol;
layout(location = 4) in vec3 iShape;
uniform mat4 uVP;
uniform vec3 uR;
uniform vec3 uU;
uniform float uMode;
out vec2 vQ;
out vec4 vCol;
out vec2 vShape;
void main() {
  vQ = aCorner;
  vCol = iCol;
  vShape = iShape.xy;
  vec3 w;
  if (uMode < 0.5) {
    float c = cos(iShape.z);
    float s = sin(iShape.z);
    vec2 q = aCorner * iSize;
    w = iPos + vec3(q.x * c - q.y * s, q.x * s + q.y * c, 0.0);
  } else {
    w = iPos + uR * aCorner.x * iSize.x + uU * aCorner.y * iSize.y;
  }
  gl_Position = uVP * vec4(w, 1.0);
}`;

// Shapes: 0 soft disc, 1 ring, 2 caret pointing down, 3 digit on a chip.
export const SPRITE_FS = `#version 300 es
precision highp float;
in vec2 vQ;
in vec4 vCol;
in vec2 vShape;
uniform sampler2D uDigits;
out vec4 o;
void main() {
  float r = length(vQ);
  float a;
  vec3 c = vCol.rgb;
  vec2 uv = vQ * vec2(0.62, 0.55) + 0.5;
  float glyph = texture(uDigits, vec2((vShape.y + clamp(uv.x, 0.0, 1.0)) / 10.0, 1.0 - clamp(uv.y, 0.0, 1.0))).r;
  if (vShape.x < 0.5) {
    a = smoothstep(1.0, 0.0, r);
    a *= a;
  } else if (vShape.x < 1.5) {
    float w = fwidth(r) * 1.5;
    a = smoothstep(1.0, 1.0 - w, r) * smoothstep(0.74 - w, 0.74, r);
  } else if (vShape.x < 2.5) {
    float w = fwidth(vQ.y) * 1.5;
    a = smoothstep(0.0, w, (vQ.y + 1.0) * 0.5 - abs(vQ.x)) * smoothstep(1.0, 1.0 - w, vQ.y);
  } else {
    float w = fwidth(r) * 1.5;
    a = smoothstep(1.0, 1.0 - w, r);
    float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
    c = mix(c, vec3(1.0), glyph * inside);
  }
  o = vec4(c, vCol.a * a);
}`;

// ---------------------------------------------------------------- helmet

// The inside of the helmet, in clip space: the brow, the ear pads and the
// facemask bars, soft because they are an inch from his eyes.
export const HELMET_VS = `#version 300 es
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec4 aCol;
uniform vec2 uShift;
out vec4 vCol;
void main() {
  vCol = aCol;
  gl_Position = vec4(aPos + uShift, 0.0, 1.0);
}`;

export const HELMET_FS = `#version 300 es
precision mediump float;
in vec4 vCol;
out vec4 o;
void main() {
  o = vCol;
}`;
