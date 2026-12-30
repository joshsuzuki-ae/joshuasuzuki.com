// The stadium: a lower bowl with vaulted tunnels and portals, floors of
// suites, upper decks under tensile canopies, and a scoreboard at each
// end. Shape in stadium-build.js, lettering in stadium-signs.js.
import { THREE, BAKED_SHADOW, lin } from "./shared.js";
import { LIGHT_GLSL } from "./lighting.js";
import { buildStadium, signs } from "./stadium-build.js";
import { signTexture } from "./stadium-signs.js";
import { createScoreboard, scoreboardMaterial, splitCards, DEPTH_PULL } from "../scoreboard/board.js";

export { BOWL, PERIMETER, at } from "./stadium-build.js";

// The finish every built surface shares.
export function surfaceMaterial(light, assets) {
  return light.shade(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), {
    tag: "built",
    vision: false,
    uniforms: { tConc: { value: assets.concrete }, tN: { value: assets.noise } },
    vPars: "attribute vec4 aFin; varying vec4 vFin; varying vec3 vWN;",
    vMain: "vFin = aFin; vWN = mat3(modelMatrix) * objectNormal;",
    fPars: "uniform sampler2D tConc, tN; varying vec4 vFin; varying vec3 vWN;",
    color: `{
      vec3 an = abs(vWN);
      vec2 guv = an.z > 0.6 ? vGxW.xy : vec2(vGxW.x + vGxW.y, vGxW.z);
      float g = texture2D(tConc, guv / 3.0).r - 0.5;
      float m = texture2D(tN, guv / 41.0).r - 0.5;
      diffuseColor.rgb *= 1.0 + (g * 0.9 + m * 0.35) * vFin.z;
    }`,
    surface: "gxAo = vFin.x; roughnessFactor = vFin.y; totalEmissiveRadiance += diffuseColor.rgb * vFin.w * 8.0;",
    light: "reflectedLight.directDiffuse *= mix(1.0, vFin.x, 0.45);",
  });
}

function shellMaterial(light, assets) {
  return light.shade(new THREE.MeshStandardMaterial({ vertexColors: true }), {
    tag: "shell",
    vision: false,
    uniforms: { tSurf: { value: assets.surfaces }, tN: { value: assets.noise } },
    vPars: "attribute vec4 aFin; varying vec4 vFin; varying vec3 vWN; flat varying float vSurf;",
    vMain: "vFin = aFin; vSurf = aFin.z; vWN = objectNormal;",
    fPars: `precision highp sampler2DArray; uniform sampler2DArray tSurf; uniform sampler2D tN; varying vec4 vFin; varying vec3 vWN; flat varying float vSurf; vec3 gBump = vec3(0.0);`,
    color: `{
      int k = int(vSurf + 0.5);
      vec3 an = abs(vWN);
      vec3 T = an.z > 0.7 ? vec3(1.0, 0.0, 0.0) : normalize(vec3(-vWN.y, vWN.x, 0.0) + 1e-5);
      vec3 Bt = cross(normalize(vWN), T);
      vec2 uv = vec2(dot(vGxW, T), dot(vGxW, Bt));
      vec4 m = texture2D(tN, uv / 37.0);
      float px = length(fwidth(uv));
      if (k < 4) {
        float sc = k == 0 ? 4.0 : k == 1 ? 3.5 : k == 2 ? 3.0 : 3.0;
        vec3 s = texture(tSurf, vec3(uv / sc, float(k))).rgb;
        float amt = k == 3 ? 0.5 : 1.3;
        diffuseColor.rgb *= (1.0 + (s.b - 0.5) * amt) * (0.82 + 0.36 * m.r);
        if (k == 0 && an.z < 0.7) {
          // Formwork joints and rain streaks.
          vec2 j = abs(fract(uv / vec2(3.2, 2.4)) - 0.5) * vec2(3.2, 2.4);
          diffuseColor.rgb *= 1.0 - 0.25 * (1.0 - smoothstep(0.0, 0.03 + px, min(j.x, j.y))) * min(1.0, 0.08 / px);
          diffuseColor.rgb *= 0.88 + 0.2 * texture2D(tN, uv / vec2(3.0, 30.0)).g;
        }
        vec2 n = (s.rg * 2.0 - 1.0) * vec2(1.0, -1.0) * (k == 1 ? 1.0 : 0.7);
        gBump = T * n.x + Bt * n.y;
      } else if (k == 4) {
        vec2 j = abs(fract(uv / 2.5) - 0.5) * 2.5;
        diffuseColor.rgb *= (0.93 + 0.1 * m.g) * (1.0 - 0.12 * (1.0 - smoothstep(0.02, 0.06 + px, j.x)));
      } else if (k == 6) {
        float per = 0.5, f = fract(uv.x / per);
        float vis = 1.0 - smoothstep(0.1, 0.4, px / per);
        diffuseColor.rgb *= mix(0.85, mix(0.4, 1.05, smoothstep(0.1, 0.25, f) * (1.0 - smoothstep(0.85, 1.0, f))) * (0.85 + 0.3 * texture2D(tN, vec2(floor(uv.x / per) * 0.137, 0.3)).b), vis);
        gBump = T * (f - 0.5) * 0.6 * vis;
      }
    }`,
    surface: "gxAo = vFin.x; roughnessFactor = vFin.y; totalEmissiveRadiance += diffuseColor.rgb * vFin.w * 8.0;",
    normal: "normal = normalize((viewMatrix * vec4(normalize(normalize(vWN) + gBump), 0.0)).xyz);",
    // Light bounced around the bowl reaches a little of the occluded parts.
    light: `reflectedLight.indirectDiffuse += diffuseColor.rgb * mix(vec3(0.05, 0.045, 0.04), uSkyAvg * 0.25, vFin.x) * (0.4 + 0.6 * vFin.x);
      if (vSurf > 3.5 && vSurf < 4.5) reflectedLight.indirectDiffuse += diffuseColor.rgb * uSkyAvg * 0.45;`,
  });
}

function geometry(C, arrays = false) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(C.pos, 3));
  if (arrays) {
    g.setAttribute("normal", new THREE.Float32BufferAttribute(C.nor, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(C.col, 3));
    g.setAttribute("aFin", new THREE.Float32BufferAttribute(C.fin, 4));
  } else {
    g.setAttribute("uv", new THREE.Float32BufferAttribute(C.uv, 2));
    g.setAttribute("aEx", new THREE.Float32BufferAttribute(C.ex, 4));
  }
  g.setIndex(C.idx);
  if (!arrays) g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

// LED panels: an even glow with a faint pixel grid and cabinet seams up
// close, and some daylight on the face.
function ledMaterial(light, map) {
  return light.std({ map, roughness: 0.6 }, {
    tag: "led", vision: false,
    vPars: "attribute vec4 aEx; varying float vBig; varying vec2 vL;", vMain: `vBig = aEx.x; vL = uv * 4096.0; ${DEPTH_PULL}`,
    fPars: "varying float vBig; varying vec2 vL; vec3 gLed;",
    color: `gLed = diffuseColor.rgb; diffuseColor.rgb = vec3(0.02);
      { float per = vBig > 0.5 ? 96.0 : 64.0; vec2 q = vL / per; float px = length(fwidth(q));
        vec2 e = 0.5 - abs(fract(q) - 0.5); float vis = 1.0 - smoothstep(0.03, 0.15, px);
        float h = fract(sin(dot(floor(q), vec2(12.99, 78.23))) * 437.5);
        float seam = (1.0 - smoothstep(0.0, 0.015 + px, min(e.x, e.y))) * min(1.0, 0.03 / max(px, 1e-4));
        gLed *= mix(1.0, (0.95 + 0.08 * h) * (1.0 - 0.35 * seam), vis); }`,
    surface: "totalEmissiveRadiance += pow(gLed, vec3(1.1)) * 1.9;",
  });
}

// Rooms behind glass, found by following the view ray into a box.
function glassMaterial(light) {
  return light.std({ color: 0x050607, roughness: 0.08, metalness: 0.0 }, {
    tag: "glass", vision: false,
    vPars: "attribute vec4 aEx; varying vec4 vEx; varying vec2 vG; varying vec3 vN;", vMain: "vEx = aEx; vG = uv; vN = objectNormal;",
    fPars: "varying vec4 vEx; varying vec2 vG; varying vec3 vN; float gH(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5); }",
    surface: `{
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
      vec3 wallC = mix(vec3(0.32, 0.25, 0.19), vec3(0.3, 0.3, 0.3), gH(vec2(seed, 3.0)));
      vec3 c;
      if (t == tt.z) {
        c = wallC * (0.6 + 0.4 * h.y / sz.y);
        float tx = fract(seed * 0.37) * 0.4 + 0.2;
        vec2 tv = (h.xy - vec2(sz.x * tx + 1.5, 2.0)) / vec2(1.0, 0.6);
        if (on > 0.6 && max(abs(tv.x), abs(tv.y)) < 0.8) c = mix(vec3(0.25, 0.4, 0.3), vec3(0.6, 0.7, 0.9), step(0.3, tv.y)) / max(lightC, 0.3);
        else if (abs(h.x - sz.x * 0.8) < 0.6 && h.y < 2.3) c *= 0.35;
        if (h.y < 1.0) c = vec3(0.12, 0.08, 0.06);
      } else if (abs(tt.x) < abs(tt.y)) c = wallC * 0.7 * (0.6 + 0.5 * h.y / sz.y);
      else if (r.y > 0.0) { vec2 q = fract(h.xz / vec2(2.2, 2.4)) - 0.5; c = vec3(0.4) + 2.5 * (1.0 - smoothstep(0.05, 0.25, length(q))); }
      else c = vec3(0.08, 0.07, 0.07);
      c *= mix(1.0, 0.65, t / 10.0) * lightC * 0.75;
      // People standing a little way in.
      for (int i = 0; i < 3; i++) {
        float k = float(i), dz = 0.8 + k * 1.3, tp = dz / r.z;
        vec2 q = o.xy + r.xy * tp;
        float cell = floor(q.x / 0.9), ph = gH(vec2(cell, seed + k * 7.0));
        if (tp > t || ph > 0.4) continue;
        vec2 l = vec2(fract(q.x / 0.9) * 0.9 - 0.45 + (ph - 0.2) * 0.5, q.y - 1.6 - ph * 0.5);
        float body = length(max(abs(l - vec2(0.0, -0.9)) - vec2(0.17, 0.68), 0.0)) - 0.08;
        float head = length(l - vec2(0.0, 0.02)) - 0.12;
        if (min(body, head) < 0.0) { c = mix(vec3(0.03, 0.025, 0.025), vec3(0.16, 0.06, 0.05), step(0.3, ph)) * (0.6 + k * 0.5) + lightC * 0.03; break; }
      }
      float fres = 0.06 + 0.9 * pow(1.0 - r.z, 5.0);
      totalEmissiveRadiance += c * (1.0 - fres);
    }`,
    light: "reflectedLight.indirectSpecular *= 1.8;",
  });
}

// Railings as cards whose bars are filtered, so they thin out with
// distance and don't shimmer.
function railMaterial(light) {
  const glsl = light.glsl || LIGHT_GLSL;
  const m = new THREE.ShaderMaterial({
    uniforms: { ...light.U },
    side: THREE.DoubleSide, alphaToCoverage: true,
    vertexShader: `${glsl} attribute vec4 aEx; varying vec2 vR; varying vec3 vW; varying vec3 vI;
      void main(){ vR = uv; vW = position; vI = vec3(aEx.xy, gxBaked(position, vec3(0.0))); gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `${glsl} uniform vec3 uSkyAvg; varying vec2 vR; varying vec3 vW; varying vec3 vI;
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
  m.userData.gxTag = "rails";
  return m;
}

export function createStadium({ light, assets, theme, snap }) {
  const built = buildStadium({ home: lin(theme.home.primary), second: lin(theme.home.secondary || "#999999") });
  const { B, seats } = built;
  const ao = assets.stadiumAo, nv = B.pos.length / 3;
  // (A bake that no longer matches the geometry is ignored.)
  if (ao && ao.length === nv + seats.length) {
    for (let i = 0; i < nv; i++) B.fin[i * 4] = ao[i] / 255;
    seats.forEach((s, i) => (s.sky = ao[nv + i] / 255));
  } else console.warn("stadium occlusion bake is out of date");
  const group = new THREE.Group();
  const shell = new THREE.Mesh(geometry(B, true), shellMaterial(light, assets));
  shell.layers.enable(BAKED_SHADOW);
  shell.renderOrder = 3;
  const map = signTexture({ theme, snap });
  const matte = new THREE.Mesh(geometry(built.matte), light.std({ map, roughness: 0.55, side: THREE.DoubleSide }, { tag: "pad", vision: false, surface: "gxAo = 0.45 + 0.55 * smoothstep(0.0, 2.5, vGxW.z);" }));
  const glass = new THREE.Mesh(geometry(built.glass), glassMaterial(light));
  // The main screens and the game ribbons show the live board.
  const board = createScoreboard({ theme, snap }), S = signs().uv;
  const cards = splitCards(built.lit, [...S.screen.map((from) => ({ from, to: board.uv.screen })), ...S.ribbon.filter((_, i) => i % 4 === 2).map((from) => ({ from, to: board.uv.ribbon }))]);
  const led = new THREE.Mesh(geometry(cards.rest), ledMaterial(light, map));
  const live = new THREE.Mesh(geometry(cards.taken), scoreboardMaterial(light, board.texture));
  const rails = new THREE.Mesh(geometry(built.rails), railMaterial(light));
  rails.renderOrder = 5;
  group.add(shell, matte, glass, led, live, rails);
  // Redraws the scoreboard for another snap.
  function setSnap(next) {
    board.setSnap(next);
  }
  const material = surfaceMaterial(light, assets);
  function dispose() {
    group.removeFromParent();
    for (const o of group.children) { o.geometry.dispose(); o.material.dispose(); }
    map.dispose(); material.dispose(); board.dispose();
  }
  // `screens`: the main screens' middles and sizes, the far end first.
  return { group, seats, screens: built.screens, material, setSnap, dispose, board };
}
