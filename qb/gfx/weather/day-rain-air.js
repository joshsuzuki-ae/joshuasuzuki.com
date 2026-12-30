// Sky and air for a daytime storm (look-day-rain.js). A heavy cell of
// cloud bears down from one side while silvery daylight comes through
// thinner cloud on the other; torn scud runs under the deck and curtains
// of rain hang from its base. Look files stay free of the renderer's imports.

// Midfield and the outline of the bowl's inner wall, in yards.
const MID = [160 / 6, 50], WALL = [160 / 6 + 13, 74], ROUND = 24;

// Mean stops of storm.jpg at these heights of the picture.
const KNOTS = [0.1, 0.2, 0.25, 0.3, 0.4, 0.5, 0.8, 0.95];
const PROFILE = [-0.9, -0.75, -0.44, -0.13, 0.07, 0.23, 0.22, 0.4];

// Where curtains of rain stand around the horizon, about -1..1, for a
// bearing in radians.
const curtains = (a) => `(sin(${a} * 9.0 + 3.0) * 0.6 + sin(${a} * 15.0 + 2.9) * 0.4)`;

// S = L.skyLook, beside the shared fields:
//   ahead, lift, span  where across the picture lies downfield; the band of
//                      its height laid over the sky
//   detail             how far the clouds' own form is drawn up
//   relief             how far faces of cloud turned to the light catch it
//   cell, cellYaw      stops the heavy cell takes away, and its bearing
//   scudCol, torn      color and cover of the low cloud under the deck
//   shafts, shaftCol   cover and color of the rain hanging from the base
//   base               height of that base
//   top                the most the brightest cloud gives
export function stormSky(L, { S, sunYaw, con, num, v3 }) {
  if (!S || S.cell === undefined) return null;
  let mean = num(PROFILE[0]);
  for (let i = 1; i < KNOTS.length; i++) mean += ` + (${num(PROFILE[i] - PROFILE[i - 1])}) * clamp((e - ${num(KNOTS[i - 1])}) / ${num(KNOTS[i] - KNOTS[i - 1])}, 0.0, 1.0)`;
  const el = S.sunElev ?? L.elev;
  const sd = [Math.cos(el) * Math.cos(sunYaw), Math.cos(el) * Math.sin(sunYaw), Math.sin(el)];
  const knee = S.top * 0.6;
  const pars = /* glsl */ `
float drMean(float e){ return ${mean}; }
// The picture runs the other way round here than under snow.
vec2 drUv(vec3 d){
  float az = ${num(S.ahead + 0.25)} - atan(d.y, d.x + 1e-6) * 0.15915494 - uWxSky.x;
  float el = asin(clamp(d.z, 0.0, 1.0)) * 0.63661977;
  // The fullest cloud of the picture fills the sky over the rim.
  return vec2(az, ${num(S.lift)} + ${num(S.span)} * el * (1.2 - 0.2 * el));
}
float drAt(vec2 uv){
  float e = clamp(uv.y, 0.004, 0.996);
  return (textureLod(tWxSky, vec2(uv.x, e), 0.0).r - 0.5) * 4.0 - drMean(e);
}`;
  const body = /* glsl */ `
      float f, wide, face, under;
      vec2 uv = drUv(d);
      if (uWxSky.w > 0.5) {
        f = drAt(uv);
        float a = drAt(uv + vec2(0.01, 0.03)), b = drAt(uv + vec2(-0.016, -0.025));
        wide = 0.5 * (a + b);
        // Faces turned up to the light are brighter than those turned down.
        face = clamp((f - a) * ${num(S.relief)}, -0.5, 0.5);
        // Another stretch of the same deck, run lower and faster. The whole
        // number keeps it in step when uWxSky.x wraps.
        under = drAt(vec2(0.37 - uv.x - uWxSky.x * 2.0, 0.3 + uv.y * 0.45));
      } else {
        f = clamp(st, -1.5, 1.5) * 0.7; wide = f * 0.6; face = 0.0; under = -f;
      }
      f += (f - wide) * ${num(S.detail)};
      // The heavy cell on one side of the sky.
      vec2 q = d.xy / (up + 0.2);
      vec4 n0 = textureLod(tWxN, q * 0.1 + uWxSky.yz * 0.5 + 0.21, 0.0);
      float toward = dot(hz, vec2(${num(Math.cos(S.cellYaw))}, ${num(Math.sin(S.cellYaw))}));
      float cell = smoothstep(0.45, 1.0, toward + (n0.r - 0.5) * 0.8 - wide * 0.15) * (1.0 - 0.4 * smoothstep(0.5, 1.0, up));
      f *= ${num(con)};
      f /= 1.0 + abs(f) * (f > 0.0 ? 0.75 : 0.4);
      float t = clamp(f * 0.6 + 0.5, 0.0, 1.0);
      float r = clamp(up / ${num(S.rise)}, 0.0, 1.0);
      r = 1.0 - (1.0 - r) * (1.0 - r);
      c = mix(${v3(S.horizon)}, ${v3(S.zenith)}, r) * mix(${v3(S.dark)}, ${v3(S.bright)}, t);
      c *= exp2(f * mix(0.6, 1.0, smoothstep(0.0, 0.15, up)) + face - cell * ${num(S.cell)});
      c *= mix(vec3(1.0), ${v3(S.cellTint)}, cell);
      // Daylight through the thin side of the deck.
      float s = max(dot(d, ${v3(sd)}), 0.0), s2 = s * s;
      c += ${v3(S.glow)} * ((s2 * s2 * 0.5 + s2 * s2 * s2 * s2 * 0.8) * (0.2 + 1.6 * t * t) * (1.0 - 0.7 * cell));
      // Torn scud running low under the deck.
      float torn = smoothstep(0.0, 0.55, under + (n0.g - 0.5) * 1.6) * smoothstep(0.05, 0.2, up) * (1.0 - smoothstep(0.45, 0.85, up)) * ${num(S.torn)};
      c = mix(c, ${v3(S.scudCol)} * exp2(clamp(under, -1.0, 1.0) * 0.5) * (1.0 + 0.6 * s2 * s2) * (1.0 - 0.3 * cell), torn);
      // Curtains of rain slanting down from the base of the cloud.
      if (up < ${num(S.base * 1.15 + 0.3)}) {
        float az = atan(hz.y, hz.x) + up * 0.35;
        float turn = az * 0.15915494;
        vec4 n1 = textureLod(tWxN, vec2(turn * 3.0, up * 0.15), 0.0);
        float streak = textureLod(tWxN, vec2(turn * 7.0, up * 0.06 + uWxSky.z * 0.5), 0.0).b;
        float where = ${curtains("az")} + (n1.g - 0.5) * 1.2;
        float foot = ${num(S.base)} + (n1.r - 0.5) * 0.3 + where * 0.03;
        float hang = 1.0 - smoothstep(foot * 0.6, foot * 1.15, up + f * 0.025);
        float shaft = smoothstep(0.0, 0.7, where) * hang;
        c = mix(c, ${v3(S.shaftCol)} * (0.7 + 0.6 * streak) * (1.0 - 0.25 * cell), clamp(shaft * (0.55 + 0.8 * streak) * ${num(S.shafts)}, 0.0, 1.0));
      }
      float y = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4), over = max(y - ${num(knee)}, 0.0);
      c *= (min(y, ${num(knee)}) + over / (1.0 + over / ${num(S.top - knee)})) / y;`;
  return { pars, body };
}

// A = L.air:
//   start, most        yards before haze begins; the most it ever covers
//   reach, beyond      past `reach` yards haze gathers at `beyond` the rate
//   field, bodies      scale of the light on the turf and on what stands on it
//   aloft              more light on the turf as high cameras see it
//   bowl, rim          scale of the light in the lower stands and at the rim
//   col, far           color of the air in the bowl and beyond it
//   veil, low          more air over the land beyond, and in its valleys
//   scatter            daylight in the air toward the thin side of the sky
//   shade              how much darker the air lies under the heavy cell
// The result stays affine in col, since the crowd works it out per vertex.
// Far scenery may read the air's color back as offset / (1 - scale), so
// the scale there is 1.
export function stormAir(L, { num, v3 }) {
  const A = L.air, S = L.skyLook;
  if (!A || !A.field) return null;
  const v2 = (a) => `vec2(${num(a[0])}, ${num(a[1])})`;
  const yaw = S.sunYaw ?? L.yaw;
  const body = /* glsl */ `vec3 d = w - cameraPosition;
  float dist = length(d);
  vec3 dir = d / max(dist, 1e-3);
  // Yards outside the bowl's inner wall.
  vec2 o = w.xy - ${v2(MID)};
  vec2 b = abs(o) - ${v2([WALL[0] - ROUND, WALL[1] - ROUND])};
  float away = length(max(b, 0.0)) + min(max(b.x, b.y), 0.0) - ${num(ROUND)};
  float z = max(w.z, 0.0);
  // The open field sees the whole sky; wet stands sit deeper.
  float open = (1.0 - smoothstep(-6.0, 16.0, away)) * (1.0 - smoothstep(22.0, 40.0, z));
  float land = smoothstep(110.0, 220.0, length(o));
  float k = mix(mix(1.0, ${num(A.aloft)}, smoothstep(5.0, 16.0, cameraPosition.z)), ${num(A.bodies)}, smoothstep(0.1, 0.9, z));
  vec3 gain = mix(${v3(A.bowl)}, ${v3(A.rim)}, smoothstep(6.0, 50.0, z));
  gain = mix(mix(gain, ${v3(A.field)} * k, open), vec3(1.0), smoothstep(100.0, 180.0, length(o)));
  float f = 0.0;
  vec3 add = vec3(0.0);
  if (dist > ${num(A.start)}) {
    float run = dist - ${num(A.start)};
    float dens = exp(-0.5 * (max(cameraPosition.z, 0.0) + z) / ${num(A.height)});
    float path = min(run, ${num(A.reach)}) + max(run - ${num(A.reach)}, 0.0) * ${num(A.beyond)};
    f = ${num(A.most)} * (1.0 - exp(-path * uHaze * dens * ${num(1 / A.most)}));
    // Each farther ridge or row of towers stands deeper in the rain.
    float veil = land * (${num(A.veil)} * smoothstep(250.0, 750.0, length(o)) + ${num(A.low)} * (1.0 - smoothstep(10.0, 120.0, z)));
    f += clamp(veil, 0.0, 1.0) * (1.0 - f);
    vec2 hz = normalize(dir.xy + 1e-5);
    float tw = max(dot(hz, ${v2([Math.cos(yaw), Math.sin(yaw)])}), 0.0);
    float cell = smoothstep(0.45, 1.0, dot(hz, ${v2([Math.cos(S.cellYaw), Math.sin(S.cellYaw)])}));
    vec3 far = ${v3(A.far)} * (1.0 - ${num(A.shade)} * cell);
    add = (mix(${v3(A.col)}, far, land) + ${v3(S.glow, A.scatter)} * (tw * tw * tw)) * f;
  }
  return col * (gain * (1.0 - f)) + add;`;
  return { body };
}
