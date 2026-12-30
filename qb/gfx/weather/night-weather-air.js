// Sky and air for night rain and night snow (look-night-wet.js).
// Floodlight fills the damp air inside the bowl and dies away outside it,
// so the far stands stand in a glow while the city beyond keeps its depth.
// Midfield. Look files stay free of the renderer's imports.
const CENTER_X = 160 / 6, MID_Y = 50;

const DEG = Math.PI / 180;
// The four banks of looks.js, which a look file may not import.
const BANKS = [[212, 42], [-32, 44], [146, 46], [34, 46]].map(([y, e]) => [Math.cos(e * DEG) * Math.cos(y * DEG), Math.cos(e * DEG) * Math.sin(y * DEG), Math.sin(e * DEG)]);
// Their shared bearing, folded into one quarter.
const CORNER = "vec2(0.838, 0.545)";

// A = L.air:
//   start, most      yards before haze begins; the most it ever covers
//   glow             radiance the lit air adds at its fullest
//   from             yards before that glow begins
//   full             yards of lit air over which the glow nears its most
//   reach            half width and half length of the lit air, yards
//   low, high        share of the glow at the ground, and the height it is full at
//   top              height over which the glow dies away above the rim
//   toward, beams    extra glow in the corners under the banks, and looking up at them
//   down             share of the glow left when looking steeply down
//   aloft            share of the glow left for a camera above the field
//   veil             how much of what lies behind the glow hides
//   far              light added to scenery well beyond the bowl
// With K.shared, glow and far come in as uniforms (venue-uniforms.js).
export function wetAir(L, { num, v3, shared }) {
  const A = L.air;
  if (!A || !A.glow) return null;
  const most = A.most ?? 0.8, [rx, ry] = A.reach || [95, 135];
  const [z0, z1] = A.top || [60, 120];
  const from = A.from ?? 15, start = A.start ?? 20;
  const mid = `vec2(${num(CENTER_X)}, ${num(MID_Y)})`, sc = `vec2(${num(1 / rx)}, ${num(1 / ry)})`;
  // Runs for every pixel of the stands and the crowd, so it stays lean.
  const body = /* glsl */ `vec3 d = w - cameraPosition;
  float dist = length(d);
  float keep = 1.0;
  vec3 add = vec3(0.0);
  if (dist > ${num(Math.min(from, start))}) {
    vec3 dir = d / dist;
    float f = ${num(most)} * (1.0 - exp(-max(dist - ${num(start)}, 0.0) * uHaze * ${num(1 / most)}));
    // Yards of lit air along the ray. The light thins outward from
    // midfield as 1 - r*r over the stretch inside.
    vec2 o = (cameraPosition.xy - ${mid}) * ${sc};
    vec2 v = dir.xy * ${sc};
    float a = max(dot(v, v), 4e-6), b = dot(o, v);
    float tm = -b / a, h = max(1.0 - (dot(o, o) + b * tm), 0.0);
    float hw = sqrt(h / a);
    float t0 = clamp(${num(from)}, tm - hw, tm + hw), t1 = max(clamp(dist, tm - hw, tm + hw), t0);
    vec2 um = o + v * (0.5 * (t0 + t1));
    float lit = (t1 - t0) * max(1.0 - dot(um, um) - a * (t1 - t0) * (t1 - t0) * 0.08333, 0.0);
    // Where along the stretch the light is judged: nearer its far end.
    vec3 p = cameraPosition + dir * mix(t0, t1, 0.75);
    float z = max(p.z, 0.0);
    lit *= mix(${num(A.low ?? 0.5)}, 1.0, smoothstep(0.0, ${num(A.high ?? 30)}, z)) * (1.0 - smoothstep(${num(z0)}, ${num(z1)}, z));
    float g = 1.0 - exp(-lit * ${num(1 / (A.full ?? 100))});
    // Brightest in the corners under the banks and looking up into them.
    vec2 q = p.xy - ${mid};
    float ql = max(length(q), 1.0);
    float tw = clamp((dot(abs(q) / ql, ${CORNER}) - 0.86) * 7.0, 0.0, 1.0) * clamp((ql - 10.0) / 40.0, 0.0, 1.0);
    float lb = max(dot(vec3(abs(dir.xy), dir.z), vec3(0.594, 0.386, 0.706)), 0.0);
    lb *= lb; lb *= lb; lb *= lb;
    g *= (1.0 + ${num(A.toward ?? 0.5)} * tw * tw + ${num(A.beams ?? 1)} * lb)
      * mix(1.0, ${num(A.down ?? 0.5)}, clamp((-dir.z - 0.04) / 0.26, 0.0, 1.0))
      * mix(1.0, ${num(A.aloft ?? 1)}, clamp((cameraPosition.z - 4.0) / 12.0, 0.0, 1.0));
    // QB1's vision cone stays clear of it.
    g *= uVis.w > 0.5 ? 0.25 : 1.0;
    keep = (1.0 - f) * (1.0 - min(g * ${num(A.veil ?? 0.2)}, 0.6));
    add = uHazeCol * f + ${shared ? "uWxAirGlow" : v3(A.glow)} * g;${A.far || shared ? `
    add += ${shared ? "uWxAirFar" : v3(A.far)} * clamp((length(w.xy - ${mid}) - 300.0) / 200.0, 0.0, 1.0);` : ""}
  }
  return col * keep + add;`;
  return { body };
}

// S = L.skyLook, beside the shared fields:
//   lift        share of the picture's lowest band skipped
//   bias        stops added to the picture
//   clear       height below which falling weather smooths the cloud away
//   relief      how far edges of cloud facing down catch light
//   over        radiance of the ceiling straight over the bowl
//   spread      how quickly that fades away from overhead
//   bank        glow in the air around each bank
//   city        glow of the town along the horizon; cityFall its falloff
//   through     how much the cloud shapes the glow over the rim
//   curtain     strength of far sheets of fall
export function wetSky(L, { S, turn, con, num, v3 }) {
  if (!S.over) return null;
  const lift = S.lift ?? 0;
  const pars = /* glsl */ `
float nwDeck(vec3 d, float drop){
  float up = clamp(d.z, 0.0, 1.0);
  if (uWxSky.w > 0.5) {
    float az = atan(d.y, d.x + 1e-6) * 0.15915494 + ${num(turn)} + uWxSky.x;
    float el = ${num(lift)} + ${num(1 - lift)} * asin(up) * 0.63661977 - drop;
    return (textureLod(tWxSky, vec2(az, clamp(el, 0.002, 0.998)), 0.0).r - 0.5) * 4.0 + ${num(S.bias ?? 0)};
  }
  return wxDeck(vec3(d.xy, max(up - drop * 1.5, 0.0)), ${num(turn)});
}`;
  const lobes = BANKS.map((b) => `max(dot(d, ${v3(b)}), 0.0)`);
  const body = /* glsl */ `
      float s0 = nwDeck(d, 0.0);
      float s1 = nwDeck(d, 0.018);
      float seen = ${S.clear ? `smoothstep(0.02, ${num(S.clear)}, up)` : "1.0"};
      float cl = exp2(clamp(s0 * ${num(con)} * seen, -3.0, 2.5));
      // Edges that face the ground take the light from below.
      float edge = clamp(1.0 + (s0 - s1) * ${num(S.relief ?? 1)} * seen, 0.4, 1.8);
      float under = mix(1.0, cl, ${num(S.cloud)});
      c = mix(${v3(S.horizon)}, ${v3(S.zenith)}, smoothstep(0.0, 0.7, up)) * under;
      // The ceiling over the bowl, lit from beneath.
      vec2 cp = d.xy / (up + 0.06) * vec2(1.0, 0.75);
      float over = 1.0 / (1.0 + dot(cp, cp) * ${num(S.spread ?? 0.1)});
      c += ${v3(S.over)} * (over * under * edge);
      // Light in the damp air over the rim.
      float sides = abs(hz.x);
      float dome = exp(-max(up - 0.05, 0.0) * ${num(S.fall ?? 3)}) * (0.7 + 0.3 * sides * sides);
      c += ${v3(S.glow)} * dome * mix(1.0, cl, ${num(S.cloud * (S.through ?? 0.7))});
      float lb = max(max(${lobes[0]}, ${lobes[1]}), max(${lobes[2]}, ${lobes[3]}));
      float lb2 = lb * lb; lb2 *= lb2;
      c += ${v3(S.bank || [0, 0, 0])} * (lb2 * lb2 * (0.6 + 0.4 * cl));
      c += ${v3(S.city || [0, 0, 0])} * exp(-up * ${num(S.cityFall ?? 9)}) * mix(1.0, cl, 0.5);
      c += ${v3(S.glow)} * scud * (0.3 + dome);
      ${S.curtain ? `// Sheets of fall far off.
      float az = atan(hz.y, hz.x) * 0.15915494;
      float sheet = textureLod(tWxN, vec2(az * 3.0 + up * 0.08 + uWxSky.y * 0.5, up * 0.12), 0.0).r;
      float fine = textureLod(tWxN, vec2(az * 24.0 + up * 0.6 + uWxSky.y, up * 0.5 + uWxSky.z), 0.0).g;
      float cur = smoothstep(0.35, 0.7, sheet) * (0.6 + 0.8 * fine) * (1.0 - smoothstep(0.05, 0.45, up));
      c = mix(c, ${v3(S.curtainCol || S.mist || L.hazeCol)}, cur * ${num(S.curtain)});` : ""}
      c = max(c, vec3(0.0));`;
  return { pars, body };
}
