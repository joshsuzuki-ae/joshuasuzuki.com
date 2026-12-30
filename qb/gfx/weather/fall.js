// Falling rain and snow. Drops wrap inside boxes that follow the camera
// and blend over the picture after the grass. They are lit by the scene's
// own light: at night they flare between the eye and a floodlight bank
// and fade outside the bowl. Rain streaks are soft and uneven, quieter
// over the field of play, and rain splashes where it lands.
import { THREE, CENTER_X, MID_Y, dice } from "../render/shared.js";
import { num, v3 } from "./glsl.js";
import { BANKS } from "./looks.js";
import { dirOf } from "./spec.js";

const COUNT = { rain: 10000, snow: 14000 };
const VEILS = 14;
const SPLASHES = 1400;
const SHARE = [1, 0.7, 0.45];
// Each drop stays in one box of fixed size, so that zooming or climbing
// never moves it through the world. Boxes double in size from 8 yards up;
// these are the shares of the drops in each. The camera only sets how
// strongly each box shows.
const SHARES = [0.2, 0.22, 0.2, 0.17, 0.13, 0.08];
const BOX = SHARES.slice(0, -1).map((_, i) => `step(${num(SHARES.slice(0, i + 1).reduce((t, v) => t + v))}, own)`).join(" + ");
const MID = `vec2(${num(CENTER_X)}, ${num(MID_Y)})`;

function quads(count, seedNo) {
  const rnd = dice(seedNo);
  const seed = new Float32Array(count * 16), idx = new (count * 4 < 65536 ? Uint16Array : Uint32Array)(count * 6), pos = new Float32Array(count * 12);
  for (let i = 0; i < count; i++) {
    const p = [rnd(), rnd(), rnd(), rnd()];
    for (let k = 0; k < 4; k++) { seed.set(p, i * 16 + k * 4); pos[i * 12 + k * 3] = k & 1 ? 1 : -1; pos[i * 12 + k * 3 + 1] = k & 2 ? 1 : -1; }
    idx.set([0, 1, 2, 2, 1, 3].map((v) => v + i * 4), i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.userData.freeAfterUpload = true;
  return g;
}

// Light on a drop at p seen along `look`.
function litGlsl(L, snow) {
  if (!L.night) {
    const dusk = L.time === "dusk";
    return `vec3 lit = uCol.rgb * ${snow ? "(0.8 + 0.4 * r3)" : "(0.8 + 0.35 * r3)"};${dusk ? `
        // Floodlight catches drops over the field.
        lit *= 0.85 + 0.35 * (1.0 - smoothstep(0.5, 1.2, length((p.xy - ${MID}) / vec2(45.0, 80.0))));` : ""}`;
  }
  const lobes = BANKS.map((b, i) => `glint += pow(max(dot(look, ${v3(dirOf(b))}), 0.0), ${snow ? "6.0" : "10.0"}) * ${i ? num(L.banks[i - 1] / L.sun) : "1.0"};`).join("\n        ");
  return `vec3 look = normalize(p - cameraPosition);
        float glint = 0.0;
        ${lobes}
        float inside = 1.0 - smoothstep(0.6, 1.4, length((p.xy - ${MID}) / vec2(50.0, 85.0)));
        float high = 1.0 - smoothstep(35.0, 70.0, p.z);
        vec3 lit = uCol.rgb * mix(0.3, 1.0, inside * high) * ${snow ? "(0.65 + 0.7 * r3)" : "(0.7 + 0.5 * r3)"} * (1.0 + ${snow ? "0.7" : "0.9"} * glint);`;
}

function createSplashes(L, U) {
  const g = quads(SPLASHES, 313);
  const mat = new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; uniform float uNow, uTall; uniform vec4 uCol;
      varying vec4 vS;
      void main(){
        float rate = 2.2 + 1.6 * aSeed.w, t = uNow * rate + aSeed.z * 17.0, n = floor(t), age = fract(t);
        float span = aSeed.w < 0.6 ? 14.0 : 36.0;
        vec2 h = fract(sin(vec2(n * 12.9898 + aSeed.x * 78.233, n * 39.346 + aSeed.y * 11.135)) * 43758.5453);
        vec3 ahead = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        // Centered where the view meets the ground.
        float down = ahead.z < -0.05 ? min(cameraPosition.z / -ahead.z, 60.0) : 60.0;
        vec2 mid = cameraPosition.xy + ahead.xy * min(down, span * 0.45 + max(down - 10.0, 0.0));
        vec2 rel = mod(h * span - mid + span * 0.5, span) - span * 0.5;
        vec3 w = vec3(mid + rel, 0.03);
        vec4 mv = viewMatrix * vec4(w, 1.0);
        float depth = max(-mv.z, 0.1), px = 2.0 * depth / (projectionMatrix[1][1] * uTall);
        float life = clamp(age / 0.35, 0.0, 1.0);
        float size = max(0.06 + 0.06 * aSeed.x, px * 2.0) * (0.6 + 0.6 * life);
        mv.xy += vec2(position.x * size, (position.y * 0.5 + 0.4) * size * 1.1);
        vec2 e = abs(rel) / (span * 0.5);
        float a = (1.0 - life) * (1.0 - smoothstep(0.6, 1.0, max(e.x, e.y))) * smoothstep(1.0, 3.0, depth) * (1.0 - smoothstep(30.0, 60.0, depth));
        a *= step(abs(w.x - ${num(CENTER_X)}), 39.0) * step(abs(w.y - ${num(MID_Y)}), 73.0);
        vS = vec4(position.xy, a, aSeed.y);
        gl_Position = a > 0.01 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: `uniform vec4 uCol; varying vec4 vS;
      void main(){
        // A small crown of spray.
        vec2 o = vec2(vS.x, vS.y * 0.5 + 0.5);
        float crown = (1.0 - smoothstep(0.0, 1.0, abs(o.x))) * (1.0 - o.y);
        float beads = 0.55 + 0.45 * sin(o.x * 9.0 + vS.w * 30.0);
        gl_FragColor = vec4(uCol.rgb * 0.9, 0.42 * vS.z * crown * beads);
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = "splashes";
  mesh.frustumCulled = false;
  mesh.renderOrder = 19;
  return mesh;
}

// Curtains of heavier fall drifting across the bowl, too far off to make
// out single drops. Each stands at its own place in the world.
function createVeils(L, U, noise, snow) {
  const g = quads(VEILS, 571);
  const V = (L.drops && L.drops.veil) || [L.hazeCol[0], L.hazeCol[1], L.hazeCol[2], 0.1];
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, tN: { value: noise }, uVeil: { value: new THREE.Vector4(...V) } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; uniform vec2 uShift, uDrift; uniform vec4 uVeil;
      varying vec4 vV; varying vec3 vW; varying vec2 vLean;
      void main(){
        vec2 span = vec2(110.0, 170.0);
        vec2 rel = mod(aSeed.xy * span + uShift * 1.6, span) - span * 0.5;
        vec2 c = ${MID} + rel;
        vec2 to = cameraPosition.xy - c;
        float dist = length(to);
        to /= max(dist, 1e-3);
        vec2 side = vec2(-to.y, to.x);
        float w = 16.0 + 14.0 * aSeed.z, h = 34.0 + 16.0 * aSeed.w;
        float y = position.y * 0.5 + 0.5;
        vW = vec3(c + side * position.x * w, y * h);
        vec2 e = abs(rel) / (span * 0.5);
        vec3 ahead = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        // Only from afar and from low down, where a sheet reads as weather.
        float a = (1.0 - smoothstep(0.7, 1.0, max(e.x, e.y))) * smoothstep(35.0, 75.0, dist) * (1.0 - smoothstep(0.35, 0.7, -ahead.z));
        vV = vec4(position.x, y, a * (0.6 + 0.6 * aSeed.w), aSeed.x * 7.0);
        vLean = vec2(dot(uDrift, side) / ${snow ? "1.4" : "10.5"}, w);
        gl_Position = a > 0.01 ? projectionMatrix * viewMatrix * vec4(vW, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `uniform sampler2D tN; uniform float uNow; uniform vec4 uVeil;
      varying vec4 vV; varying vec3 vW; varying vec2 vLean;
      void main(){
        float x = vV.x * vLean.y + vW.z * clamp(vLean.x, -1.2, 1.2);
        vec2 q = vec2(x, vW.z + uNow * ${snow ? "1.6" : "11.0"});
        float body = texture2D(tN, vec2(x / 90.0, (vW.z + uNow * 1.5) / 110.0) + vV.w).r;
        float fine = texture2D(tN, q / ${snow ? "vec2(9.0, 9.0)" : "vec2(5.0, 60.0)"} + vV.w).b;
        float edge = max(1.0 - vV.x * vV.x, 0.0);
        float f = edge * edge * smoothstep(0.0, 0.3, vV.y) * (1.0 - smoothstep(0.45, 1.0, vV.y));
        f *= smoothstep(0.3, 0.7, body) * (0.45 + 1.1 * fine);
        gl_FragColor = vec4(uVeil.rgb, uVeil.a * vV.z * f);
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = "veils";
  mesh.frustumCulled = false;
  mesh.renderOrder = 18;
  return mesh;
}

export function createFall(L, noise = null) {
  const snow = !!L.snow, count = COUNT[L.kind];
  const g = quads(count, 977);
  const D = L.drops || { col: [1.3, 1.35, 1.45], alpha: snow ? 0.8 : 0.4 };
  const U = {
    uNow: { value: 0 }, uDrift: { value: new THREE.Vector2() }, uShift: { value: new THREE.Vector2() }, uTall: { value: 720 },
    uCol: { value: new THREE.Vector4(...D.col, D.alpha) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; uniform float uNow, uTall; uniform vec2 uDrift, uShift; uniform vec4 uCol;
      varying vec4 vDrop; varying vec3 vCol;${snow ? "" : " varying float vSoft;"}
      void main(){
        float own = aSeed.w, r2 = fract(own * 13.1), r3 = fract(own * 71.7 + aSeed.x), r4 = fract(own * 191.3 + aSeed.y);
        // High cameras and long lenses bring the wider boxes forward.
        float lens = clamp(projectionMatrix[1][1] / 2.2, 0.8, 6.0);
        float want = 10.0 * lens * (1.0 + clamp((cameraPosition.z - 6.0) / 20.0, 0.0, 1.0));
        float box = ${BOX};
        float reach = 8.0 * exp2(box);
        // How many doublings outside the nearest box wanted this one lies.
        float up = box - min(log2(want / 8.0) - 0.3, 3.2);
        vec3 ahead = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        vec3 mid = cameraPosition + ahead * reach * 0.32;
        float speed = ${snow ? "1.4" : "10.5"} * (0.8 + 0.4 * r2);
        float carry = 0.85 + 0.3 * r3;
        vec3 fall = vec3(uDrift * carry, -speed);
        vec3 p = aSeed.xyz * reach + vec3(uShift * carry, -speed * uNow);
        ${snow ? "" : `float r5 = fract(own * 313.7 + aSeed.z * 7.3), r6 = fract(aSeed.x * 91.7 + aSeed.y * 13.1), r7 = fract(aSeed.z * 57.3 + aSeed.x * 29.9);
        // Each drop leans a little its own way.
        fall.xy += (vec2(r5, r7) - 0.5) * 1.4;`}
        ${snow ? `p.xy += (0.2 + 0.3 * r2) * vec2(sin(uNow * (1.1 + r4) + own * 40.0), cos(uNow * (0.9 + r3) + own * 23.0));
        p.z += 0.08 * sin(uNow * 2.3 + own * 61.0);` : ""}
        vec3 rel = mod(p - mid + reach * 0.5, reach) - reach * 0.5;
        p = mid + rel;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        float depth = max(-mv.z, 0.1);
        float px = 2.0 * depth / (projectionMatrix[1][1] * uTall);
        float k = max(uTall / 900.0, 0.8);
        // The streak follows the drop's path across the picture.
        vec3 fv = mat3(viewMatrix) * fall;
        vec2 way = fv.xy + mv.xy / depth * fv.z * ${snow ? "0.7" : "0.45"};
        float wl = length(way) / length(fall);
        way = wl > 0.02 ? normalize(way) : vec2(0.0, -1.0);
        float near = depth / mix(1.0, lens, 0.8);
        ${snow ? `float size = (0.012 + 0.02 * r3 * r3) * mix(1.0, lens, 0.65);
        // Flakes close to the lens spread into soft discs.
        float blur = 1.0 + 1.0 * (1.0 - smoothstep(1.2, 4.0, near));
        float wide = clamp(size * blur, px * 1.15 * k, px * 6.0 * k);
        float len = wide * (1.0 + clamp(length(fall) * 0.08 * min(wl, 1.0), 0.0, 0.5));` : `// Most drops are small and faint; a few heavy ones stand out.
        float heavy = r2 * r2;
        // Drops close to the eye are out of focus: wider, softer, fainter.
        float soft = 1.0 - smoothstep(2.0, 10.0, near);
        float wpx = mix(1.4, 3.6, soft * soft) * (0.8 + 0.4 * heavy + 0.25 * r7);
        float lpx = speed * 0.024 * (0.4 + 1.1 * r4 * r4 + 0.4 * heavy) * clamp(wl, 0.4, 1.2) * mix(1.0, lens, 0.6) / (px * k);
        float lmax = 32.0 * (0.55 + 0.7 * r4);
        lpx = max(lmax * (1.0 - exp(-lpx / lmax)), max(wpx * 5.0, 4.0));
        float wide = wpx * px * k, len = lpx * px * k;
        vSoft = soft;`}
        ${litGlsl(L, snow)}
        mv.xy += vec2(-way.y, way.x) * position.x * wide + way * position.y * len;
        vec3 e = abs(rel) / (reach * 0.5);
        float a = (1.0 - smoothstep(0.7, 1.0, max(e.x, max(e.y, e.z)))) * smoothstep(${snow ? "0.9" : "1.3"}, ${snow ? "2.4" : "4.2"}, near) * step(0.0, p.z);
        ${snow ? "a *= clamp(0.5 + 0.9 * size / wide, 0.6, 1.0) * (0.65 + 0.35 * r2) / blur;" : `float strength = (0.15 + 1.1 * heavy) * mix(1.0, 0.6, soft) * (1.15 - 0.3 * r4);`}
        // Sheets of heavier fall drift through with the wind.
        vec2 sh = p.xy - uShift;
        ${snow ? "a *= 0.8 + 0.2 * sin(sh.x * 0.21 + sin(sh.y * 0.17) * 2.0 + p.z * 0.1);" : `float sheet = 0.5 + 0.5 * sin(sh.x * 0.45 + sin(sh.y * 0.31) * 2.0 + p.z * 0.2) * sin(sh.y * 0.27 - sh.x * 0.13 + p.z * 0.35);
        sheet = sheet * sheet * (3.0 - 2.0 * sheet);
        // Rain seen against the field of play thins and quiets, so that
        // receivers stay easy to read. Against stands and sky it is fuller.
        vec3 ray = normalize(p - cameraPosition);
        float play = 1.0 - smoothstep(1.0, 18.0, cameraPosition.z + ray.z * (40.0 + 2.0 * max(cameraPosition.z, 0.0)));
        float keep = 1.0 - 0.45 * (1.0 - sheet) - 0.2 * play;
        a *= smoothstep(0.0, 0.12, keep * 1.12 - r6);
        // Eases toward a ceiling, so that no streak turns solid.
        strength *= mix(0.6, 1.25, sheet) * uCol.a * 3.0;
        a *= 0.56 * (1.0 - exp(-strength / 0.56));
        a *= mix(1.0, 0.62, play);
        lit *= mix(1.0, 0.85, play);`}
        ${snow ? "" : `// Fewer streaks over the wide view from above, where the whole play is read.
        a *= 1.0 - 0.3 * smoothstep(0.25, 0.6, -ahead.z) * (1.0 - smoothstep(2.0, 4.0, lens));`}
        // Boxes cross-fade, and outer ones thin out so the far field stays readable.
        a *= smoothstep(-0.6, 0.0, up) * (1.0 - smoothstep(2.2, 3.0, up));
        a *= ${snow ? "1.0 - 0.1 * clamp(up - 0.2, 0.0, 1.0) - 0.35 * clamp(up - 1.2, 0.0, 1.0)" : `1.0 - 0.2 * clamp(up - 0.2, 0.0, 1.0) - 0.35 * clamp(up - 1.2, 0.0, 1.0)`};
        vCol = lit;
        vDrop = vec4(position.xy, a, r4);
        gl_Position = a > 0.002 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: `uniform vec4 uCol; varying vec4 vDrop; varying vec3 vCol;${snow ? "" : " varying float vSoft;"}
      void main(){
        ${snow ? `// Each flake a little out of round.
        vec2 o = vDrop.xy * vec2(1.0 + 0.25 * vDrop.w, 1.0);
        float s = 1.0 - smoothstep(0.25, 1.0, length(o));` : `// A motion-blurred streak: soft across, easing in and out along
        // its length, fullest near the leading end, with a faint flicker.
        float y = 0.5 - vDrop.y * 0.5;
        float xx = vDrop.x / mix(1.0, 0.75, smoothstep(0.35, 1.0, y));
        float across = max(exp(-xx * xx * mix(4.0, 3.2, vSoft)) - 0.045, 0.0) / 0.955;
        float along = smoothstep(0.0, 0.28, y) * (1.0 - smoothstep(0.35, 1.0, y));
        float fl = 0.5 + 0.5 * sin(y * (6.0 + 10.0 * vDrop.w) + vDrop.w * 40.0);
        float s = across * along * (1.0 - 0.2 * fl);`}
        gl_FragColor = vec4(vCol, min(${snow ? "uCol.a * " : ""}vDrop.z * s, 1.0));
      }`,
  });
  // After the grass (-5 and below) and the sideline's contact shade (1).
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = "precipitation";
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  const size = new THREE.Vector2();
  mesh.onBeforeRender = (r) => { const t = r.getRenderTarget(); U.uTall.value = t ? t.height : r.getDrawingBufferSize(size).y; };
  const splash = snow ? null : createSplashes(L, U);
  if (splash) { splash.onBeforeRender = mesh.onBeforeRender; mesh.add(splash); }
  const veils = noise ? createVeils(L, U, noise, snow) : null;
  if (veils) mesh.add(veils);
  let last = null;
  return {
    mesh, uniforms: U,
    move(now, wind) {
      // Wrapping rarely: single floats hold this well enough.
      U.uNow.value = now % 3600;
      const k = snow ? 0.38 : 0.4;
      const d = U.uDrift.value.set((wind ? wind.x || 0 : 0) * k, (wind ? wind.y || 0 : 0) * k);
      // Carried distance adds up, so a change of wind moves nothing at once.
      const dt = last === null ? 0 : Math.max(-0.25, Math.min(0.25, now - last));
      last = now;
      U.uShift.value.x += d.x * dt; U.uShift.value.y += d.y * dt;
    },
    quality(level) {
      const s = SHARE[level] ?? 1;
      g.setDrawRange(0, Math.round(count * s) * 6);
      if (splash) splash.geometry.setDrawRange(0, Math.round(SPLASHES * s) * 6);
      if (veils) veils.visible = level < 2;
    },
    dispose() {
      g.dispose(); mat.dispose();
      for (const m of [splash, veils]) if (m) { m.geometry.dispose(); m.material.dispose(); }
      mesh.removeFromParent();
    },
  };
}
