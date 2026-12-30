// Sky and air for dusk in rain and in snow (look-dusk.js). The last warm
// light lies low under a cooling deck of cloud, while the floodlights
// carry the field and the bowl around it sinks into evening.
// Look files stay free of the renderer's imports.

// Midfield and the outline of the bowl's inner wall, in yards.
const MID = [160 / 6, 50], WALL = [160 / 6 + 13, 74], ROUND = 24;

// Mean stops of storm.jpg at these heights of the picture, taken out so
// that the clouds' own shading shows apart from its broad rise.
const KNOTS = [0.1, 0.2, 0.25, 0.3, 0.4, 0.5, 0.8, 0.95];
const PROFILE = [-0.9, -0.75, -0.44, -0.13, 0.07, 0.23, 0.22, 0.4];

// S = L.skyLook, beside the shared fields:
//   ahead, lift      where across the picture lies downfield; share of its foot skipped
//   relief           how far edges of cloud facing down catch light
//   warm             radiance of the gap of clear sky under the deck toward the sun
//   ember            the same gap away from the sun
//   gap              height of that gap
//   glow, rose       last light on the undersides of cloud, low and higher up
//   reach            how high that light climbs the deck
//   around           share of the last light left on the far side of the sky
//   over, spread     floodlight on the ceiling over the bowl, and how fast it fades
export function duskSky(L, { S, sunYaw, con, num, v3 }) {
  if (!S.ember) return null;
  let mean = num(PROFILE[0]);
  for (let i = 1; i < KNOTS.length; i++) mean += ` + (${num(PROFILE[i] - PROFILE[i - 1])}) * clamp((e - ${num(KNOTS[i - 1])}) / ${num(KNOTS[i] - KNOTS[i - 1])}, 0.0, 1.0)`;
  const pars = /* glsl */ `
float dkMean(float e){ return ${mean}; }
// Stops of the cloud deck along d, 'drop' lower in the picture.
float dkDeck(vec3 d, float drop){
  float up = clamp(d.z, 0.0, 1.0);
  if (uWxSky.w > 0.5) {
    float az = atan(d.y, d.x + 1e-6) * 0.15915494 + ${num(S.ahead - 0.25)} + uWxSky.x;
    float e = clamp(${num(S.lift)} + ${num(1 - S.lift)} * asin(up) * 0.63661977 - drop, 0.004, 0.996);
    return (textureLod(tWxSky, vec2(az, e), 0.0).r - 0.5) * 4.0 - dkMean(e);
  }
  return clamp(wxDeck(vec3(d.xy, max(up - drop * 1.5, 0.0)), 0.0), -1.5, 1.5) * 0.7;
}`;
  const body = /* glsl */ `
      float s0 = dkDeck(d, 0.0), s1 = dkDeck(d, 0.02);
      vec2 q = d.xy / (up + 0.18);
      float mass = textureLod(tWxN, q * 0.13 + uWxSky.yz * 0.4, 0.0).r;
      float f = (s0 + (mass - 0.5) * 1.2 * smoothstep(0.05, 0.3, up)) * ${num(con)};
      f /= 1.0 + abs(f) * 0.45;
      float t = clamp(f * 0.55 + 0.5, 0.0, 1.0);
      float cl = exp2(f * mix(0.55, 1.0, smoothstep(0.0, 0.2, up)));
      // Edges that face the ground take light from below.
      float edge = clamp(1.0 + (s0 - s1) * ${num(S.relief)}, 0.45, 1.9);
      // How much of the last light reaches this bearing.
      float tw = dot(hz, vec2(${num(Math.cos(sunYaw))}, ${num(Math.sin(sunYaw))})) * 0.5 + 0.5;
      float side = mix(${num(S.around)}, 1.0, tw * tw);
      float r = clamp(up / ${num(S.rise)}, 0.0, 1.0);
      r = 1.0 - (1.0 - r) * (1.0 - r);
      c = mix(${v3(S.horizon)}, ${v3(S.zenith)}, r) * mix(${v3(S.dark)}, ${v3(S.bright)}, t) * cl;
      // Undersides of cloud hold the last light, amber low and rose above.
      float h = up / (${num(S.reach)} * (0.6 + 0.5 * side) * (0.8 + 0.4 * mass));
      float held = exp(-h * h * 1.3);
      vec3 last = mix(${v3(S.glow)}, ${v3(S.rose)}, smoothstep(0.3, 1.2, h));
      c += last * (held * side * edge * (0.3 + 1.5 * t));
      // Floodlight thrown back off the ceiling over the bowl.
      vec2 cp = d.xy / (up + 0.06) * vec2(1.0, 0.75);
      c += ${v3(S.over)} * (cl * edge / (1.0 + dot(cp, cp) * ${num(S.spread)}));
      c = mix(c, ${v3(S.cloudCol)} * (0.7 + 0.6 * t) + last * (held * side * 0.5), scud);
      // A ragged gap of clear sky under the deck.
      float az = atan(hz.y, hz.x) * 0.15915494;
      float rag = textureLod(tWxN, vec2(az * 4.0 + uWxSky.y * 0.3, 0.37), 0.0).r - 0.5;
      float g = ${num(S.gap)} * (0.6 + 0.7 * side) * (1.0 + rag * 1.4);
      float open = 1.0 - smoothstep(g * 0.45, g * 1.25, up + f * 0.012);
      vec3 gap = mix(${v3(S.ember)}, ${v3(S.warm)}, tw * tw) * mix(1.15, 0.7, clamp(up / max(g, 0.01), 0.0, 1.0));
      c = mix(c, gap * (0.85 + 0.3 * t), open * ${num(S.clear)});`;
  return { pars, body };
}

// A = L.air:
//   start, most       yards before haze begins; the most it ever covers
//   field             scale of the light on the field and whoever stands on it
//   bowl, rim         scale of the light in the lower stands and up at the rim
//   spill             yards past the wall over which floodlight dies away
//   land              scale of the light on scenery beyond the bowl
//   col, far          color of the air in the bowl and beyond it
//   glow              floodlight hanging in the damp air of the bowl
//   scatter           last light in the air toward the sun
//   beyond            share of the haze's rate left past the bowl
//   pool              how far floodlight eases off toward the field's edges
//   bodies            share of that light on what stands over the turf
//   aloft             extra light on the turf as high cameras see it
// The result stays affine in col, since the crowd works it out per vertex.
export function duskAir(L, { num, v3 }) {
  const A = L.air, S = L.skyLook;
  if (!A || !A.field) return null;
  const v2 = (a) => `vec2(${num(a[0])}, ${num(a[1])})`;
  const yaw = S.sunYaw ?? L.yaw;
  const body = /* glsl */ `vec3 d = w - cameraPosition;
  float dist = length(d);
  vec3 dir = d / max(dist, 1e-3);
  // Yards outside the bowl's inner wall.
  vec2 b = abs(w.xy - ${v2(MID)}) - ${v2([WALL[0] - ROUND, WALL[1] - ROUND])};
  float away = length(max(b, 0.0)) + min(max(b.x, b.y), 0.0) - ${num(ROUND)};
  float z = max(w.z, 0.0);
  // Floodlight holds the field, spills into the lower rows and leaves
  // roofs overhead and the land beyond to the evening.
  float lit = (1.0 - smoothstep(-8.0, ${num(A.spill)}, away)) * (1.0 - smoothstep(22.0, 40.0, z));
  float land = smoothstep(80.0, 170.0, away);
  vec3 k = mix(${v3(A.bowl)}, ${v3(A.rim)}, smoothstep(8.0, 50.0, z));
  float pool = (1.0 - ${num(A.pool)} * smoothstep(0.5, 1.25, length((w.xy - ${v2(MID)}) / vec2(34.0, 68.0))))
    * mix(mix(1.0, ${num(A.aloft)}, smoothstep(5.0, 16.0, cameraPosition.z)), ${num(A.bodies)}, smoothstep(0.1, 0.9, z));
  k = mix(mix(k, ${v3(A.field)} * pool, lit), ${v3(A.land)}, land);
  float f = 0.0;
  vec3 add = vec3(0.0);
  if (dist > ${num(A.start)}) {
    float run = dist - ${num(A.start)};
    float dens = exp(-0.5 * (max(cameraPosition.z, 0.0) + z) / ${num(A.height)});
    float path = min(run, 120.0) + max(run - 120.0, 0.0) * ${num(A.beyond)};
    f = ${num(A.most)} * (1.0 - exp(-path * uHaze * dens * ${num(1 / A.most)}));
    float tw = max(dot(normalize(dir.xy + 1e-5), ${v2([Math.cos(yaw), Math.sin(yaw)])}), 0.0);
    vec3 air = mix(${v3(A.col)}, ${v3(A.far)}, land) + ${v3(S.glow, A.scatter)} * (tw * tw * tw);
    // Damp air glows inside the bowl, most up under the banks.
    float g = (1.0 - exp(-run * 0.012)) * mix(0.35, 1.0, smoothstep(0.0, 35.0, z)) * (1.0 - smoothstep(70.0, 140.0, z)) * (1.0 - 0.6 * land);
    g *= mix(1.0, 0.25, clamp((-dir.z - 0.05) * 4.0, 0.0, 1.0)) * (uVis.w > 0.5 ? 0.25 : 1.0);
    add = air * f + ${v3(A.glow)} * g;
  }
  return col * (k * (1.0 - f)) + add;`;
  return { body };
}
