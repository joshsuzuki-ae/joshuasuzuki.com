// Lighter shadow filtering for a build made under `weight.lean`.
// lighting.js reads what is asked for from its renderer's kit.

const fix = (v) => v.toFixed(6);
const v2 = ([x, y]) => `vec2(${x.toFixed(4)}, ${y.toFixed(4)})`;
const ring = (n, r, rot) => Array.from({ length: n }, (_, i) => [Math.cos(rot + (i * 2 * Math.PI) / n) * r, Math.sin(rot + (i * 2 * Math.PI) / n) * r]);
const vogel = (n, rot = 0.4) => Array.from({ length: n }, (_, i) => { const r = Math.sqrt((i + 0.7) / n), a = rot + i * 2.399963; return [Math.cos(a) * r, Math.sin(a) * r]; });
const taps = (list) => `const vec2 D[${list.length}] = vec2[${list.length}](${list.map(v2).join(", ")});
    for (int i = 0; i < ${list.length}; i++) s += gxTap(c, D[i] * r, slope);
    s /= ${(list.length + 1).toFixed(1)};`;

// Bodies and sizes of the kernels in lighting-shadows.js, with fewer taps.
export function leanNearBody(soft = 1, range = 160) {
  return `
  float r = max(${fix(0.05 * Math.min(soft, 2.2))} * k, texel * 1.4);
  ${soft > 1.2 ? `c.z -= ${fix((0.03 * (soft - 1)) / range)};` : ""}
  ${taps(ring(soft > 1.5 ? 5 : 4, 0.85, 0.4))}`;
}

// Four probes find a shadow's edge. One reading nearer the sun says how
// far the blocker is, and a shorter kernel fills in the penumbra.
export function leanSoftBody(soft = 1, range = 160) {
  const wideK = Math.max(0.5, Math.min(4, soft));
  const probes = ring(4, 0.85, 0.39);
  return `
  float r0 = max(${fix(0.035 * wideK)} * k, texel * 1.1), r1 = max(mix(${fix(0.07 * Math.min(wideK, 2))}, ${fix(0.15 * wideK)}, level) * k, texel * 1.9);
  ${wideK > 1.2 ? `c.z -= (1.0 - level) * ${fix((0.04 * (Math.min(wideK, 2) - 1)) / range)};` : ""}
  ${probes.map((d, i) => `vec2 p${i} = ${v2(d)} * r1; float q${i} = gxTap(c, p${i}, slope);`).join("\n  ")}
  float wide = (s + q0 + q1 + q2 + q3) * 0.2;
  if (wide > 0.001 && wide < 0.999) {
    vec3 f1 = vec3(c.xy, c.z - ${fix(1.1 / range)});
    float n1 = 1.0 - (s + q1 + q3) / 3.0;
    float a1 = 1.0 - (gxTap(f1, vec2(0.0), slope) + gxTap(f1, p1, slope) + gxTap(f1, p3, slope)) / 3.0;
    float t = clamp(a1 / (n1 + 0.1), 0.0, 1.0);
    float r = mix(r0, r1, t);
    ${taps(vogel(wideK > 1.6 ? 8 : 5, 1.1))}
    s = mix(s, wide, 0.25);
  } else s = step(0.5, wide);`;
}

// Two of the four taps on the stadium's shade.
export function leanBaked(src) {
  return src.replace(/float s = texture\(uBaked, (vec3\(c\.xy \+ t \* vec2\(0\.92, 0\.38\), c\.z\))\);\s*s \+= texture\(uBaked, (vec3\(c\.xy \+ t \* vec2\(-0\.92, -0\.38\), c\.z\))\);[\s\S]*?return s \* 0\.25;/,
    "return 0.5 * (texture(uBaked, $1) + texture(uBaked, $2));");
}
