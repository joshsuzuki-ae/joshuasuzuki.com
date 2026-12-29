// Skies drawn without a download: night over a lit bowl, and the cloud
// decks of rain and snow.
import { num, v3 } from "./glsl.js";

// Look fields for render/lighting.js. While uWxProbe is 1 the sky carries
// some extra even light, which only the captured environment sees.
export function skyFields(L) {
  const S = L.skyLook;
  return {
    skyWarm: 0, glare: 0,
    skyPars: "uniform sampler2D tWxN; uniform float uWxProbe;",
    skyGlsl: /* glsl */ `{
      float up = max(d.z, 0.0);
      c = mix(${v3(S.horizon)}, ${v3(S.zenith)}, pow(smoothstep(0.0, 0.85, up), 0.7));
      // A deck of cloud on a plane overhead.
      vec2 uv = d.xy / (up + 0.12);
      float a = textureLod(tWxN, uv * 0.16 + 0.3, 0.0).r, b = textureLod(tWxN, mat2(0.6, 0.8, -0.8, 0.6) * uv * 0.47, 0.0).g;
      float e = textureLod(tWxN, uv * 1.1 + 0.7, 0.5).r;
      float k = smoothstep(0.3, 0.72, a * 0.62 + b * 0.28 + e * 0.1) * smoothstep(0.02, 0.3, up);
      c = mix(c, ${v3(S.cloudCol)}, k * ${num(S.cloud)});
      ${L.night
        ? `// Light thrown up into the air over the rim.
      float toward = 0.5 + 0.5 * abs(d.x) / max(length(d.xy), 1e-3);
      c += ${v3(S.glow)} * exp(-max(up - 0.12, 0.0) * 4.5) * (0.45 + 0.55 * toward) * (0.8 + 0.4 * a);`
        : `float sunward = max(dot(d, uSunDir), 0.0);
      c += ${v3(S.glow)} * (sunward * sunward * sunward) * (1.0 - 0.5 * k) + ${v3(S.glow)} * 0.5 * exp(-up * 5.0) * (0.5 + 0.5 * dot(normalize(d.xy + 1e-4), normalize(uSunDir.xy)));`}
      c = mix(${v3(S.ground)}, c, smoothstep(-0.03, 0.01, d.z));
      ${L.probeFill ? `c += ${v3(L.probeFill)} * (uWxProbe * smoothstep(-0.1, 0.7, d.z));` : ""}
    }`,
  };
}
