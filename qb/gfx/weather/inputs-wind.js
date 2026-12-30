// Gusts and cloth as surfaces feel them.
// Part of inputs.js, which every surface imports: import nothing here but
// ../render/shared.js. Keep each function's name, signature and meaning.
// The GLSL runs in vertex and fragment stages alike.

// On a windy day gusts come as trains of ripples laid across the wind,
// gathered into broader fronts that run downwind at most of the wind's
// speed. uWxGust.w holds the yards they have run.
const GALE = /* glsl */ `// How strong the gust over p is, without its ripples, 0..1.
float wxGustFront(vec2 p){
  float s = dot(p, uWxAir.xy) - uWxGust.w, c = dot(p, vec2(-uWxAir.y, uWxAir.x));
  float bow = sin(c * 0.11 + s * 0.04) * 1.6 + sin(c * 0.23 - s * 0.07 + 1.7) * 0.6;
  float f = sin(s * 0.34 + bow) * 0.6 + sin(s * 0.21 - c * 0.12 + 2.1) * 0.4 + sin(c * 0.15 + s * 0.06 + 0.4) * 0.35;
  return smoothstep(-1.0, 0.5, f);
}
// A gust passing over ground point p, 0..1. Gusts travel downwind.
float wxGustAt(vec2 p){
  float s = dot(p, uWxAir.xy) - uWxGust.w, c = dot(p, vec2(-uWxAir.y, uWxAir.x));
  float bow = sin(c * 0.16 + s * 0.05) * 1.5 + sin(c * 0.37 - s * 0.11 + 1.3) * 0.6;
  // Each crest is steep ahead and trails off behind.
  float a = s * 0.75 + bow;
  float r = sin(a - 0.7 * sin(a)) * 0.7 + sin(s * 1.21 - uWxGust.w * 0.25 + c * 0.23 + bow) * 0.3;
  return clamp(0.36 + wxGustFront(p) * (0.34 + 0.3 * r) + 0.18 * r, 0.0, 1.0);
}
`;

const BREEZE = /* glsl */ `// A gust passing over ground point p, 0..1. Gusts travel downwind.
float wxGustAt(vec2 p){
  float s = dot(p, uWxAir.xy), c = dot(p, vec2(-uWxAir.y, uWxAir.x)), t = uWxGust.x * (4.0 + uWxAir.w);
  return clamp(0.5 + 0.3 * sin((s - t) * 0.11 + sin(c * 0.07) * 1.5) + 0.2 * sin((s - t * 1.3) * 0.29 + c * 0.13), 0.0, 1.0);
}
`;

export const gustGlsl = (W) => (W && W.kind === "wind" && !(W.wet > 0) ? GALE : BREEZE) + /* glsl */ `// Offset from its tie of a point 'along' (0..1) a cloth 'len' yards long.
// Hangs in still air and stands out downwind from about 8 mph.
vec3 wxFly(float along, float len, float phase){
  float lift = uWxAir.z, d = along * len, ph = uWxGust.y + phase;
  vec2 side = vec2(-uWxAir.y, uWxAir.x);
  float wave = (sin(ph - along * 5.2) * 0.1 + sin(ph * 1.9 - along * 9.0) * 0.035) * len * (0.3 + lift) * along;
  float bob = sin(ph * 1.3 - along * 6.0 + 1.0) * 0.05 * len * along * lift;
  return vec3(uWxAir.xy * d * lift + side * wave, -(1.0 - lift) * d * 0.9 + bob);
}
`;

const started = new WeakSet();

// Advances the live wind.
export function blow(W, now, wind) {
  const x = wind ? wind.x || 0 : 0, y = wind ? wind.y || 0 : 0, sp = Math.hypot(x, y);
  const a = W.uniforms.uWxAir.value, g = W.uniforms.uWxGust.value, L = W.wind;
  const dt = Math.min(Math.max(now - L.now, 0), 0.1);
  const gust = sp > 0.2 ? Math.min(1, Math.max(0, 0.5 + 0.3 * Math.sin(now * 0.7) + 0.2 * Math.sin(now * 1.9 + 1.3))) : 0;
  const lift = Math.min(1, (sp / 4) * (0.85 + 0.3 * gust));
  if (sp > 0.2) a.set(x / sp, y / sp, lift, sp); else { a.z = 0; a.w = 0; }
  g.x = now % 3600;
  g.y = (g.y + dt * (3 + sp * 0.8) * (0.8 + 0.4 * gust)) % (Math.PI * 2000);
  g.z = gust;
  // Yards the gusts have run, added up so a change of wind moves none at once.
  if (W.kind === "wind") {
    const pace = Math.min(sp, 14) * (0.7 + 0.25 * gust);
    if (!started.has(L)) { started.add(L); g.w = (now % 600) * pace; } else g.w = (g.w + dt * pace) % 20000;
  }
  Object.assign(L, { x, y, speed: sp, lift: a.z, gust, now });
}

// More uniforms of this part, as { name: { value } }.
export const more = (W) => ({});
