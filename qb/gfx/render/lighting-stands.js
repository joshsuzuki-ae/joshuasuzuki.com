// Light that keeps the stands readable in daylight. The uniforms are
// described in lighting-shade.js. uGxVenue and uGxVenue2 fit that light
// to one stadium (lighting-venue.js); left at zero they change nothing.
//   uGxVenue:  x more lift on seats under a roof, y light thrown up onto
//              the undersides of roofs, z how far pale surfaces in sun
//              are held back, w how far the lift stays inside the bowl
//   uGxVenue2: x more lift on covered parts of the shell, y more sunlight
//              on the crowd, z more lift on the crowd, w how far the lift
//              reaches spectators in sun who face away from it
import { CENTER_X, MID_Y } from "./shared.js";
import { glf, baseTag } from "./lighting-rig.js";

const MID = `vec2(${glf(CENTER_X)}, ${glf(MID_Y)})`;

export const STANDS_PARS = /* glsl */ `
uniform vec4 uGxTune, uGxForm, uGxForm2, uGxForm3;
uniform vec4 uGxVenue, uGxVenue2;
// 1 inside the building, falling to 0 over the scenery beyond it.
float gxInBowl(vec3 w) {
  float d = length(max(abs(w.xy - ${MID}) - vec2(40.0, 74.0), 0.0));
  return 1.0 - uGxVenue.w * smoothstep(80.0, 130.0, d);
}
// How much of the lift reaches a point in the stands: more in the end
// stands the offense looks at, higher up, and toward the lit side.
float gxStandAt(vec3 w, vec3 toSun) {
  vec2 q = (w.xy - ${MID}) / vec2(40.0, 74.0);
  float ends = smoothstep(0.7, 1.1, abs(q.y)) * (1.0 - 0.7 * smoothstep(0.6, 1.5, abs(q.x)));
  float across = clamp(-dot(q * vec2(1.0, 1.4), normalize(toSun.xy + 1e-4)), -1.0, 1.0);
  return mix(0.75, 1.15, smoothstep(2.0, 36.0, w.z)) * mix(1.0, 0.35 + 0.85 * ends, uGxForm2.w) * max(1.0 + uGxForm3.x * across, 0.1) * gxInBowl(w);
}
// Light that keeps shaded stands readable: sky and sunlight thrown back
// across the bowl, in radiance. \`open\` is how much of the bowl it sees.
vec3 gxStandFill(vec3 amb, vec3 key, float open) {
  const vec3 W = vec3(0.3, 0.6, 0.1);
  float sy = dot(amb, W);
  vec3 sky = mix(amb, vec3(sy), 0.5);
  vec3 sun = key / max(dot(key, W), 1e-3) * sy;
  return max(mix(sky, sun, uGxForm.y), 0.0) * (uGxTune.z * open);
}
// Share of the lift on a spectator whose seat sees \`sky\` of the sky.
// Seats under a roof get back part of what the roof takes.
float gxSeatOpen(float sky) {
  return (0.3 + 0.7 * sky) * (1.0 + uGxVenue.x * (1.0 - smoothstep(0.5, 0.85, sky)));
}
`;

// What the stadium's own shell knows about a surface, where it says so.
function shellOf(o, tag) {
  if (baseTag(tag) !== "stadium-shell") return null;
  const p = (o && o.fPars) || "";
  const has = (...w) => w.every((x) => new RegExp(`\\b${x}\\b`).test(p));
  return has("stThru", "stHaze", "vMat") ? { thru: "stThru", far: "stHaze", sky: "vMat.w" } : null;
}

// For standard materials with the role "stands".
export const standsGlsl = (rig, o, tag) => {
  const S = shellOf(o, tag);
  const fitted = !rig.given && (S || baseTag(tag) === "stadium-signs") ? `
      // Under a roof the lift makes up for some of the hidden sky, less
      // so on pale stone. Light off the field reaches roof undersides.
      float gunder = saturate(-gwn0.z * 1.4);
      float gcover = ${S ? `max(1.0 - smoothstep(0.2, 0.8, gxAo), 0.6 * (1.0 - saturate(${S.sky})) * (1.0 - gunder))` : "1.0 - smoothstep(0.45, 0.9, gxAo)"};
      float gdim = mix(1.0, 0.45, smoothstep(0.15, 0.6, dot(material.diffuseContribution, vec3(0.3, 0.6, 0.1))));
      float gnear = gxInBowl(vGxW)${S ? ` * (1.0 - ${S.far}) * (1.0 - saturate(${S.thru} * 1.5))` : ""};
      gopen *= 1.0 + uGxVenue2.x * gcover * gdim * gnear;
      float gup = uGxVenue.y * gunder * gnear * mix(0.6, 1.0, gdim) * mix(0.5, 1.0, saturate(gxAo));
      reflectedLight.indirectDiffuse += material.diffuseContribution * gxStandFill(uSkyAvg, uSunCol, gup);` : "";
  return `// Shade in the stands keeps its detail. Faces turned up and in toward
    // the field take most, so steps and ledges keep their form.
    { float gshade = 1.0 - gxSun * saturate(dot(gwn, uSunDir) * 2.5);
      vec2 gin = normalize(${MID} - vGxW.xy + 1e-3);
      vec3 gto = normalize(vec3(gin + uSunDir.xy * 0.5, 0.9));
      float gopen = max(mix(0.75, (0.15 + 1.0 * saturate(dot(gwn, gto) * 0.85 + 0.15)) * mix(0.5, 1.2, smoothstep(0.3, 0.95, gxAo)), uGxForm3.y), 0.0);
      gopen *= gxStandAt(vGxW, uSunDir);${fitted}
      reflectedLight.indirectDiffuse += material.diffuseContribution * gxStandFill(uSkyAvg, uSunCol, gshade * gopen); }`;
};

// After the stadium's own light: a soft hold on sunlight off pale stone
// and paint and through membranes, so they keep their grain.
export function standsAfter(o, tag) {
  const S = shellOf(o, tag);
  if (!S && baseTag(tag) !== "stadium-signs") return "";
  return `#ifdef STANDARD
    { vec3 gsun = reflectedLight.directDiffuse${S ? ` + reflectedLight.indirectDiffuse * (0.8 * saturate(${S.thru} * 1.5))` : ""};
      float gl = dot(gsun, vec3(0.2126, 0.7152, 0.0722));
      float gover = max(gl - 0.22, 0.0);
      float gheld = gover - gover / (1.0 + uGxVenue.z * gover);
      outgoingLight -= gsun * (gheld / max(gl, 1e-4) * gxInBowl(vGxW)${S ? ` * (1.0 - ${S.far})` : ""}); }
    #endif`;
}

// The same lift for the stands' own programs. Returns the edited fragment
// shader, or null where the program is not one this knows.
export function rawStands(tag, frag) {
  const end = "gl_FragColor = vec4(gxAir(c, vW)";
  if (typeof frag !== "string" || !frag.includes(end) || frag.includes("gxStandFill") || frag.includes("uGxTune")) return null;
  const has = (...w) => w.every((x) => frag.includes(x));
  let add = "";
  if (tag === "crowd" && has("vec3 direct", "vec3 amb", "vF.x", "vL", "vP.a", "float low", "float ao", "vec3 alb", "vec3 n")) {
    add = `{ float gnl = clamp(dot(n, vL) * 0.8 + 0.2, 0.0, 1.0);
          float gshade = 1.0 - vF.x * clamp(gnl * 1.8, 0.0, 1.0);
          // From above and from the sun's side, so figures keep their form.
          vec3 gF = normalize(vec3(vL.x * 0.9, 0.7, 0.6));
          float gform = mix(1.0, clamp(dot(n, gF) * 1.3 + 0.15, 0.15, 1.5) * mix(0.55, 1.25, smoothstep(0.35, 1.0, low)), uGxForm3.y);
          float gopen = max(gform, 0.0) * gxSeatOpen(vP.a) * gxStandAt(vW, uSunDir) * uGxForm2.z;
          c += alb * ao * (gxStandFill(uSkyAvg, uSunCol, gshade * gopen) + direct * (uGxTune.w - 1.0));
          c = max(c, 0.0); }
        `;
  } else if (tag === "rails" && has("vI.z", "uSkyAvg", "vec3 alb")) {
    add = `c += alb * gxStandFill(uSkyAvg, uSunCol, 0.6 * (1.0 - vI.z) * gxStandAt(vW, uSunDir));
        `;
  } else if (tag === "stadium-rails" && has("varying vec3 vLight", "vI.w", "uSkyAvg", "vec3 alb")) {
    // vLight is 0.6 of full sunlight where the sun reaches.
    add = `{ float gvis = clamp(vLight.r / max(uSunCol.r * 0.3183 * 0.6, 1e-3), 0.0, 1.0);
          float gcover = 1.0 + uGxVenue2.x * (1.0 - smoothstep(0.5, 0.9, vI.w));
          c += alb * ((0.5 + 0.5 * vI.w) * gxStandFill(uSkyAvg, uSunCol, 0.6 * (1.0 - gvis) * gcover * gxStandAt(vW, uSunDir)) + vLight * (uGxTune.w - 1.0));
          c = max(c, 0.0); }
        `;
  } else return null;
  return `${STANDS_PARS}\n${frag.replace(end, () => add + end)}`;
}

// The lift for a crowd lit per vertex. That crowd carries a stand-in
// between these markers; lighting puts its own in its place.
const LIFT_FROM = "// <gx-crowd-lift>", LIFT_TO = "// </gx-crowd-lift>";
// Matches that crowd's brightness to the one the looks were tuned on.
const CROWD_GAIN = 1.5;
export const CROWD_LIFT = `${LIFT_FROM}
${STANDS_PARS}
// Radiance added to the ambient on one spectator. \`face\` points to the
// camera, \`sky\` is the seat's view of the sky, \`vis\` its share of sun.
vec3 gxCrowdLift(vec3 w, vec3 face, float sky, float vis) {
  // One normal for the whole body, eased so a side-lit body takes part.
  vec3 n = normalize(face + vec3(0.0, 0.0, 0.3));
  float gnl = clamp(dot(n, uSunDir) * 0.8 + 0.2, 0.0, 1.0);
  float gshade = 1.0 - vis * clamp(gnl * 1.4, 0.0, 1.0);
  float gopen = gxSeatOpen(sky) * gxStandAt(w, uSunDir) * uGxForm2.z * ${glf(CROWD_GAIN)};
  return max(gxStandFill(uSkyAvg, uSunCol, gshade * gopen), 0.0);
}
${LIFT_TO}`;

// Returns the vertex shader with lighting's lift in place of the crowd's
// stand-in, or the shader as it was.
export function crowdLift(vert) {
  if (typeof vert !== "string") return vert;
  const a = vert.indexOf(LIFT_FROM), b = vert.indexOf(LIFT_TO, a);
  if (a < 0 || b < 0) return vert;
  const head = vert.slice(0, a), tail = vert.slice(b + LIFT_TO.length);
  // Declared elsewhere too, or missing what the lift reads: leave it be.
  if (/uniform\s+(highp\s+|mediump\s+)?vec4[^;]*\buGx(Tune|Form|Venue)/.test(head + tail) || !/uSkyAvg/.test(head) || !/uSunCol/.test(head) || !/uSunDir/.test(head)) return vert;
  return head + CROWD_LIFT + tail;
}

// Flags fly in the same light as the stands around them.
const FLAG_LIGHT = "vC = aCol * (uSkyAvg * 1.1 + uSunCol * 0.3183 * 0.5 * gxBaked(vW, vec3(0.0))) * (0.85 + 0.2 * cos(ph));";
export function flagLight(vert) {
  if (typeof vert !== "string" || !vert.includes(FLAG_LIGHT) || vert.includes("uGxTune")) return vert;
  const main = vert.indexOf("void main()");
  if (main < 0 || !/side = vec2/.test(vert) || !/dir = vec2/.test(vert)) return vert;
  const lit = `{ float gvis = gxBaked(vW, vec3(0.0));
          // Cloth lets sunlight through, and its folds catch it in turn.
          vec3 gfn = normalize(vec3(side - dir * 0.6 * cos(ph), 0.0));
          float gthrough = 0.38 + 0.3 * abs(dot(gfn, uSunDir));
          vec3 glift = gxStandFill(uSkyAvg, uSunCol, 0.7 * (1.0 - gvis) * gxStandAt(vW, uSunDir));
          vC = aCol * (uSkyAvg * 1.1 + glift + uSunCol * 0.3183 * gthrough * gvis * uGxTune.w) * (0.85 + 0.2 * cos(ph)); }`;
  return vert.slice(0, main) + STANDS_PARS + vert.slice(main).replace(FLAG_LIGHT, () => lit);
}
