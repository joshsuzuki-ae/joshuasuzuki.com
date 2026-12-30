// Sky and air for a clear night under floodlights (look-night.js).
// Look files stay free of the renderer's imports.
const MID = [160 / 6, 50], HALF = [39.67, 74];
const DEG = Math.PI / 180;
// The four banks of looks.js, folded into one quarter of the sky.
const CORNER = [0.838, 0.545];

// S = L.skyLook, beside the shared fields:
//   mid, rise     color between horizon and zenith, and the height it is reached at
//   glow, fall    floodlight in the air over the rim, and how fast it thins upward
//   rim           height (sine of elevation) up to which that glow is full
//   bank          extra glow over each corner bank
//   city, cityFall, cityYaw   the town's glow low on the horizon, strongest toward cityYaw
//   cloud, wisp   strength of the few veils of high cloud, and how much sky they cover
//   stars         strength of the few stars that show through
export function clearSky(L, { S, num, v3 }) {
  if (!S.mid) return null;
  const yaw = (S.cityYaw ?? 70) * DEG;
  const rise = S.rise ?? 0.5, fall = S.fall ?? 4, wisp = S.wisp ?? 0.4;
  const pars = /* glsl */ `
// Veils of high cloud drawn out along the wind aloft: x cover 0..1, y grain -1..1.
vec2 cnVeil(vec3 d){
  vec2 p = mat2(0.94, 0.34, -0.34, 0.94) * (d.xy / (max(d.z, 0.0) + 0.2));
  float broad = textureLod(tWxN, p * vec2(0.1, 0.17) + 0.21, 0.0).r;
  float warp = textureLod(tWxN, p * 0.2 + 0.63, 0.0).g - 0.5;
  vec3 fine = textureLod(tWxN, p * vec2(0.14, 0.4) + warp * 0.25 + 0.4, 1.0).rgb;
  float n = broad * 0.62 + fine.g * 0.38;
  return vec2(smoothstep(${num(0.62 - wisp * 0.25)}, ${num(0.86 - wisp * 0.25)}, n), clamp((fine.b - 0.5) * 3.0, -1.0, 1.0));
}
float cnHash(vec2 p){
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}`;
  const body = /* glsl */ `
      // Deep overhead, opening through blue to a paler band low down.
      float h = clamp(up / ${num(rise)}, 0.0, 1.0);
      c = mix(${v3(S.horizon)}, ${v3(S.mid)}, h * (2.0 - h));
      c = mix(c, ${v3(S.zenith)}, smoothstep(${num(rise * 0.75)}, 1.0, up));

      // The town's light along the horizon.
      float town = 0.55 + 0.45 * dot(hz, vec2(${num(Math.cos(yaw))}, ${num(Math.sin(yaw))}));
      vec3 city = ${v3(S.city || [0, 0, 0])} * (exp(-up * ${num(S.cityFall ?? 6)}) * town);

      // Floodlight thrown up over the rim: a close band over the stands
      // inside a wider, fainter dome, fullest over the corner banks.
      float over = max(up - ${num(S.rim ?? 0.25)}, 0.0);
      float sides = abs(hz.x);
      float corner = clamp((dot(abs(hz), vec2(${num(CORNER[0])}, ${num(CORNER[1])})) - 0.88) * 8.3, 0.0, 1.0);
      corner *= corner;
      float dome = (0.65 * exp(-over * ${num(fall * 1.5)}) + 0.35 * exp(-over * ${num(fall * 0.6)})) * (0.7 + 0.3 * sides * sides);
      float plume = exp(-over * ${num(fall * 0.8)}) * corner;
      vec3 lit = ${v3(S.glow)} * dome + ${v3(S.bank || [0, 0, 0])} * plume;
      c += city + lit;

      // A few veils of high cloud, catching that light from beneath.
      vec2 veil = cnVeil(d);
      float cv = veil.x * ${num(S.cloud ?? 0.5)} * smoothstep(0.08, 0.3, up);
      float grain = 1.0 + veil.y * ${num(0.5 * (S.contrast ?? 1))};
      c += (${v3(S.cloudCol)} + lit * 0.9 + city * 0.8 + ${v3(S.glow, 0.08)}) * (cv * max(grain, 0.0));

      ${S.stars ? `// The brightest few stars.
      if (up > 0.4 && up < 0.95) {
        vec2 sg = vec2(atan(hz.y, hz.x) * 40.0, asin(up) * 40.0);
        vec2 id = floor(sg);
        float pick = cnHash(id);
        if (pick > 0.97) {
          vec2 sp = vec2(cnHash(id + 17.0), cnHash(id + 41.0)) * 0.6 + 0.2;
          float star = (1.0 - smoothstep(0.02, 0.1, length(fract(sg) - sp))) * (pick - 0.97) * 33.0;
          star *= smoothstep(0.4, 0.75, up) * (1.0 - smoothstep(0.85, 0.95, up));
          c += vec3(0.9, 0.95, 1.0) * (star * ${num(S.stars)} * (1.0 - cv) * (1.0 - uWxProbe));
        }
      }` : ""}
      c = max(c, vec3(0.0));`;
  return { pars, body };
}

// A = L.air:
//   start, most   yards before haze begins; the most it ever covers
//   glow          radiance the lit air adds over the far side of the bowl
//   from, full    yards before that glow begins, and over which it nears its most
//   low, high     share of the glow at the ground, and the height it is full at
//   beams         extra glow looking up toward the banks
export function clearAir(L, { num, v3 }) {
  const A = L.air;
  if (!A || !A.glow) return null;
  const v2 = (a) => `vec2(${num(a[0])}, ${num(a[1])})`;
  const most = A.most ?? 0.5, start = A.start ?? 24, from = A.from ?? 30;
  // Runs for every pixel of the stands and the crowd, so it stays lean.
  return {
    body: /* glsl */ `vec3 d = w - cameraPosition;
  float dist = length(d);
  float keep = 1.0;
  vec3 add = vec3(0.0);
  if (dist > ${num(Math.min(from, start))}) {
    vec3 dir = d / dist;
    float f = ${num(most)} * (1.0 - exp(-max(dist - ${num(start)}, 0.0) * uHaze * ${num(1 / most)}));
    // Yards out from the field's surround.
    float away = length(max(abs(w.xy - ${v2(MID)}) - ${v2(HALF)}, 0.0));
    // A breath of lit air across the bowl, most of it high up.
    float g = 1.0 - exp(-clamp(dist - ${num(from)}, 0.0, 150.0) * ${num(1 / (A.full ?? 90))});
    g *= mix(${num(A.low ?? 0.2)}, 1.0, clamp(w.z / ${num(A.high ?? 40)}, 0.0, 1.0)) * (1.0 - 0.6 * clamp((away - 75.0) / 100.0, 0.0, 1.0));
    float lb = max(dot(vec3(abs(dir.xy), dir.z), vec3(0.594, 0.386, 0.706)), 0.0);
    lb *= lb; lb *= lb; lb *= lb;
    g *= (1.0 + ${num(A.beams ?? 0.5)} * lb) * (1.0 - 0.7 * clamp((-dir.z - 0.04) / 0.26, 0.0, 1.0));
    // QB1's vision cone stays clear of it.
    g *= uVis.w > 0.5 ? 0.25 : 1.0;
    keep = 1.0 - f;
    add = uHazeCol * f + ${v3(A.glow)} * g;
  }
  return col * keep + add;`,
  };
}
