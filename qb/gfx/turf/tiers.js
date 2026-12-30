// What each quality level draws, and the tests that drop work on lower ones.

// Tiers by the share world.js passes: 1, 0.6, 0. They differ only in
// uniforms and instance counts, so a change compiles nothing.
// `aniso` caps how many taps one lookup of the ground's maps takes.
export const TIERS = {
  high: { detail: 2, grad: 1, near: 1, reach: 1, aniso: 16 },
  medium: { detail: 1, grad: 1.2, near: 0.42, reach: 0.65, aniso: 4 },
  low: { detail: 0, grad: 1.3, near: 0.2, reach: 0.5, aniso: 2 },
};

// Snow and mud keep every footprint, even at lower quality.
export const tramples = (T, W) => T.detail > 1 || ((W.snow || W.wet) && T.detail > 0);
// uQ.w: 0 on the high tier and while light is captured, 1 on medium
// (0.75 in snow), 2 on low.
export const tierW = (T, W) => (W.snow && T.detail === 1 ? 0.75 : 2 - T.detail);

// GLSL conditions under which the costlier lookups run.
export const GATE = {
  macro: "uQ.x > 0.5",  // second broad lookup in tFetch
  side: "(hiQ && uQ.w < 0.9)", // canopy seen from the side; snow's cover is shaped by it
  broad: "hiQ",         // enlarged canopy at mid distance
  micro: "uQ.x > 1.5",  // the canopy's own fine shadow
};

// How widely the ground is filtered. Sets `gw`.
export const tierFilter = (W) => "float gw = uQ.y * (1.0 + 0.15 * smoothstep(0.004, 0.02, px)) * (1.0 + uSwardCalm.y + 0.35 * lowCam * smoothstep(0.003, 0.012, px));";

const cap = (T) => T.aniso.toFixed(1);

// Holds a pixel's footprint to a set ratio of length to width. Most of the
// excess widens the short side, which keeps distant grass from shimmering;
// the rest shortens the long side and keeps some detail.
const FILTER = /* glsl */ `
void tTiersCap(inout vec2 a, inout vec2 b){
  float la = max(length(a), 1e-6), lb = max(length(b), 1e-6);
  float most = uQ.w > 1.5 ? ${cap(TIERS.low)} : ${cap(TIERS.medium)};
  float over = max(la, lb) / (min(la, lb) * most);
  if (over > 1.0) {
    float wide = pow(over, 0.65), cut = wide / over;
    if (la > lb) { a *= cut; b *= wide; } else { b *= cut; a *= wide; }
  }
}`;

// Splits the arguments of the call that opens at `i`.
function argsAt(src, i) {
  const args = [];
  let depth = 0, from = i + 1;
  for (let j = i + 1; j < src.length; j++) {
    const ch = src[j];
    if (ch === "(") depth++;
    else if (ch === ")" && depth-- === 0) { args.push(src.slice(from, j).trim()); return { args, end: j + 1 }; }
    else if (ch === "," && depth === 0) { args.push(src.slice(from, j).trim()); from = j + 1; }
  }
  return null;
}

// May wrap or rewrite the whole ground body, the blades' vertex body and
// the blades' fragment body. Other files write those, so lean on their
// exact text as little as you can. Each edit here is skipped when the
// statement it looks for is gone.
export const tierGround = (body, W) => {
  const G = /vec2 gx = [^,;]*, gy = [^;]*;/.exec(body);
  if (!G) return body;
  const b = body.replace(G[0], () => `${G[0]}\nvec2 tTiersX = gx, tTiersY = gy;\nif (uQ.w > 0.5) tTiersCap(gx, gy);`);
  // Numerals and lettering keep their full filtering.
  const call = /vec3 \w+ = tPaint\(/.exec(b);
  const c = call ? argsAt(b, call.index + call[0].length - 1) : null;
  if (!c || c.args.length !== 9 || c.args[3] !== "gx" || c.args[4] !== "gy") return b;
  c.args[3] = "(uQ.w > 0.5 ? tTiersX : gx)"; c.args[4] = "(uQ.w > 0.5 ? tTiersY : gy)";
  return b.slice(0, call.index) + call[0] + c.args.join(", ") + ")" + b.slice(c.end);
};
export const tierBlade = (body, W) => body;
export const tierBladeBody = (body, W) => body;

// Declarations and statements added to the turf's shaders (see glsl.js).
export const hooks = (W) => ({ pars: FILTER });
// Runtime state of this part (see turf.js). The captured light sees the
// ground as it always was.
export const part = ({ uniforms }) => ({
  quality(T, still) { if (still) uniforms.uQ.value.w = 0; },
});
