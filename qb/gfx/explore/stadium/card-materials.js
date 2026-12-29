// Materials for the stadium's signs, glazing and railings, adapted from
// render/stadium.js.
import { THREE } from "../../render/shared.js";
import { LIGHT_GLSL } from "../../render/lighting.js";
// LED panels: an even glow with a faint pixel grid and cabinet seams up
// close, and some daylight on the face.
export function ledMaterial(light, map) {
  return light.std({ map, roughness: 0.6 }, {
    tag: "stadium-led", vision: false,
    vPars: "attribute vec4 aEx; varying float vBig; varying vec2 vL;", vMain: "vBig = aEx.x; vL = uv * 4096.0;",
    fPars: "varying float vBig; varying vec2 vL; vec3 gLed;",
    color: `gLed = diffuseColor.rgb; diffuseColor.rgb = vec3(0.02);
      { float per = vBig > 0.5 && vBig < 1.5 ? 96.0 : 64.0; vec2 q = vL / per; float px = length(fwidth(q));
        vec2 e = abs(fract(q) - 0.5); float vis = 1.0 - smoothstep(0.05, 0.25, px);
        float h = fract(sin(dot(floor(q), vec2(12.99, 78.23))) * 437.5);
        gLed *= mix(1.0, (0.95 + 0.08 * h) * (1.0 - 0.35 * step(0.485, max(e.x, e.y))), vis); }`,
    surface: "totalEmissiveRadiance += pow(gLed, vec3(1.1)) * (vBig > 1.5 ? 0.85 : vBig > 0.5 ? 1.7 : 1.45);",
  });
}

// Rooms behind glass, found by following the view ray into a box.
export function glassMaterial(light) {
  return light.std({ color: 0x050607, roughness: 0.08, metalness: 0.0 }, {
    tag: "stadium-glass", vision: false,
    vPars: "attribute vec4 aEx; flat varying vec4 vEx; varying vec2 vG; varying vec3 vN;", vMain: "vEx = aEx; vG = uv; vN = objectNormal;",
    fPars: "flat varying vec4 vEx; varying vec2 vG; varying vec3 vN; float gPane = 1.0; float gH(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5); }",
    surface: `{
      float gpx = max(fwidth(vG.x), fwidth(vG.y));
      vec3 N = normalize(vN), T = normalize(cross(vec3(0.0, 0.0, 1.0), N));
      vec3 V = normalize(vGxW - cameraPosition);
      vec3 r = vec3(dot(V, T), V.z, max(dot(V, -N), 0.05));
      vec2 sz = vEx.xy; float D = 7.0;
      vec3 o = vec3(vG, 0.0);
      vec3 inv = 1.0 / (r + 1e-4 * sign(r + 1e-6));
      vec3 tt = (vec3(r.x > 0.0 ? sz.x : 0.0, r.y > 0.0 ? sz.y : 0.0, D) - o) * inv;
      float t = min(min(abs(tt.x), abs(tt.y)), tt.z);
      vec3 h = o + r * t;
      float seed = vEx.z, on = gH(vec2(seed, 1.0));
      vec3 lightC = mix(vec3(1.0, 0.68, 0.4), vec3(1.0, 0.86, 0.7), gH(vec2(seed, 2.0))) * (on < 0.15 ? 0.25 : 0.6 + 0.8 * on);
      vec3 wallC = mix(vec3(0.36, 0.26, 0.18), vec3(0.28, 0.28, 0.29), gH(vec2(seed, 3.0)));
      if (vEx.w > 0.5) lightC = mix(lightC, vec3(0.95, 0.9, 0.85) * 1.05, 0.6);
      vec3 c;
      if (t == tt.z) {
        c = wallC * (0.6 + 0.4 * h.y / sz.y);
        // Scallops of light under the downlights, on panelled walls.
        float sc = fract(h.x / 2.4) - 0.5, drop = max(sz.y - h.y, 0.0);
        c *= 0.8 + 0.6 * exp(-sc * sc * 30.0 / (0.4 + drop)) * exp(-drop * 0.5);
        c *= 0.92 + 0.12 * gH(vec2(floor(h.x / 1.2), seed));
        float tx = fract(seed * 0.37) * 0.4 + 0.2;
        vec2 tv = (h.xy - vec2(sz.x * tx + 1.5, 2.0)) / vec2(1.0, 0.6);
        if (on > 0.6 && max(abs(tv.x), abs(tv.y)) < 0.8) c = mix(vec3(0.25, 0.4, 0.3), vec3(0.6, 0.7, 0.9), step(0.3, tv.y)) / max(lightC, 0.3);
        else if (abs(h.x - sz.x * 0.8) < 0.6 && h.y < 2.3) c *= 0.35;
        if (h.y < 1.15) c = h.y > 1.05 ? vec3(0.5, 0.46, 0.4) : vec3(0.12, 0.08, 0.06) * (1.2 + 0.6 * step(0.5, fract(h.x * 4.0)));
      } else if (abs(tt.x) < abs(tt.y)) c = wallC * 0.7 * (0.6 + 0.5 * h.y / sz.y);
      else if (r.y > 0.0) { vec2 q = fract(h.xz / vec2(3.0, 3.2)) - 0.5; float strip = vEx.w > 0.5 ? (1.0 - smoothstep(0.03, 0.1, abs(q.x))) : (1.0 - smoothstep(0.06, 0.2, length(q))); c = vec3(0.3) + mix(1.8, 0.15, smoothstep(0.04, 0.2, gpx * 4.0)) * strip * 0.8 + 0.1; }
      else c = vec3(0.08, 0.07, 0.07);
      c *= mix(1.0, 0.6, t / 10.0) * lightC * 0.85;
      // People standing a little way in.
      for (int i = 0; i < 2; i++) {
        float k = float(i), dz = 0.8 + k * 1.3, tp = dz / r.z;
        vec2 q = o.xy + r.xy * tp;
        float cell = floor(q.x / 0.9), ph = gH(vec2(cell, seed + k * 7.0));
        if (tp > t || ph > 0.28) continue;
        vec2 l = vec2(fract(q.x / 0.9) * 0.9 - 0.45 + (ph - 0.2) * 0.5, q.y - 1.6 - ph * 0.5);
        float body = length(max(abs(l - vec2(0.0, -0.9)) - vec2(0.17, 0.68), 0.0)) - 0.08;
        float head = length(l - vec2(0.0, 0.02)) - 0.12;
        float cov = 1.0 - smoothstep(-gpx, gpx + 0.01, min(body, head));
        c = mix(c, mix(vec3(0.05, 0.045, 0.045), vec3(0.18, 0.1, 0.09), step(0.18, ph)) * (0.8 + k * 0.5) + lightC * 0.04, cov * 0.9);
      }
      // Blinds drawn part way in a few rooms.
      float bl = gH(vec2(seed, 5.0)); if (bl < 0.22 && vG.y > sz.y * (0.35 + bl * 2.2)) c = mix(vec3(0.5, 0.47, 0.42), c, 0.25) * (0.5 + lightC * 0.4) * (0.9 + 0.1 * step(0.5, fract(vG.y * 5.0)));
      float fres = 0.06 + 0.9 * pow(1.0 - r.z, 5.0);
      // Low-E tint, a little different from pane to pane.
      gPane = 0.85 + 0.3 * gH(vec2(floor(vG.x / 2.1), seed + 9.0));
      totalEmissiveRadiance += c * (1.0 - fres) * gPane * vec3(0.92, 0.97, 1.0);
    }`,
    normal: "{ vec3 side = normalize(cross(vec3(0.0, 0.0, 1.0), vN)); normal = normalize(nonPerturbedNormal + mat3(viewMatrix) * side * (gPane - 1.0) * 0.1); }",
    light: "reflectedLight.indirectSpecular *= 1.8 * gPane * vec3(0.92, 0.98, 1.04);",
  });
}

// Railings as cards whose bars are filtered, so they thin out with
// distance and don't shimmer.
export function railMaterial(light) {
  return new THREE.ShaderMaterial({
    uniforms: { ...light.U },
    side: THREE.DoubleSide, alphaToCoverage: true,
    vertexShader: `${LIGHT_GLSL} attribute vec4 aEx; varying vec2 vR; varying vec3 vW; varying vec3 vI;
      void main(){ vR = uv; vW = position; vI = vec3(aEx.xy, gxBaked(position, vec3(0.0))); gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `${LIGHT_GLSL} uniform vec3 uSkyAvg; varying vec2 vR; varying vec3 vW; varying vec3 vI;
      float bar(float d, float w, float px){ px = max(px, 1e-4); return (clamp(d + w, -px * 0.5, px * 0.5) - clamp(d - w, -px * 0.5, px * 0.5)) / px; }
      float rep(float v, float p, float w, float px){ return mix(bar(v - floor(v / p + 0.5) * p, w, px), 2.0 * w / p, smoothstep(0.3, 1.0, px / p)); }
      void main(){
        vec2 f = fwidth(vR); float h = vI.y, s = vI.x;
        float a = max(bar(vR.y - h + 0.04, 0.04, f.y), rep(vR.x, 2.4, 0.035, f.x));
        a = max(a, bar(vR.y - 0.12, 0.025, f.y));
        float infill = s < 0.5 ? rep(vR.x, 0.16, 0.016, f.x) : s < 1.5 ? rep(vR.y, 0.22, 0.014, f.y) : 0.16;
        vec3 alb = s > 0.5 && s < 1.5 ? vec3(0.5) : vec3(0.22, 0.23, 0.25);
        vec3 c = alb * (uSkyAvg * 0.9 + uSunCol * 0.3183 * 0.6 * vI.z);
        if (s > 1.5) c = mix(uSkyAvg * vec3(0.7, 0.9, 1.0) * 0.7, c, a);
        gl_FragColor = vec4(gxAir(c, vW), s > 1.5 ? max(a, infill) : 1.0 - (1.0 - a) * (1.0 - infill));
        if (gl_FragColor.a < 0.02) discard;
      }`,
  });
}

