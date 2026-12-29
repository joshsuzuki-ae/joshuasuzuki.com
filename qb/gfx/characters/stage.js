// The game's stadium, turf and daylight, for showing the players in.
import * as THREE from "../../js/gameday/vendor/three.module.min.js";
import { atmosphereFor } from "../../js/gameday/atmosphere.js";
import { TEX, PALETTES, paintField, tileNoise } from "../../js/gameday/field-paint.js";
import { createStadium } from "../../js/gameday/stadium.js";
import { createBall } from "../../js/gameday/ball.js";

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

function grass() {
  const S = 256;
  const fine = tileNoise(S, 128, 2, 31);
  const clump = tileNoise(S, 32, 3, 21);
  const data = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) data.set([fine[i] * 255, clump[i] * 255, 0, 255], i * 4);
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

export function createStage(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  const paint = document.createElement("canvas");
  paint.width = 2304;
  paint.height = 4096;
  const map = new THREE.CanvasTexture(paint);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const turf = new THREE.MeshStandardMaterial({ map, roughness: 0.95 });
  const detail = grass();
  turf.onBeforeCompile = (sh) => {
    sh.uniforms.uDetail = { value: detail };
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D uDetail;")
      .replace("#include <map_fragment>", `#include <map_fragment>
        vec2 at = vMapUv * vec2(${(TEX.x1 - TEX.x0).toFixed(3)}, ${(TEX.y1 - TEX.y0).toFixed(3)});
        float g = (texture2D(uDetail, at * 0.9).r - 0.5) * 0.55 + (texture2D(uDetail, mat2(0.6, -0.8, 0.8, 0.6) * at * 0.11).g - 0.5) * 0.35;
        diffuseColor.rgb *= 1.0 + g;`)
      .replace("#include <aomap_fragment>", "#include <aomap_fragment>\nreflectedLight.directSpecular *= 0.4; reflectedLight.indirectSpecular *= 0.5;");
  };
  const field = new THREE.Mesh(new THREE.PlaneGeometry(TEX.x1 - TEX.x0, TEX.y1 - TEX.y0), turf);
  field.position.set((TEX.x0 + TEX.x1) / 2, (TEX.y0 + TEX.y1) / 2, 0);
  field.receiveShadow = true;
  const sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 20, far: 110 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.012;
  sun.shadow.radius = 2;
  const rim = new THREE.DirectionalLight();
  const sky = new THREE.HemisphereLight();
  scene.add(field, sun, sun.target, rim, sky);
  const stadium = createStadium({ scene, renderer, sidelines: false });
  const toward = new THREE.Vector3();

  return {
    renderer,
    scene,
    setTheme(theme) {
      const atm = atmosphereFor(theme);
      for (const [l, c] of [[sun, atm.sun], [rim, atm.rim]]) {
        l.color.set(c.color);
        l.intensity = c.intensity;
      }
      toward.set(...atm.sun.dir).normalize();
      rim.position.set(...atm.rim.dir);
      sky.color.set(atm.hemi.sky);
      sky.groundColor.set(atm.hemi.ground);
      sky.intensity = atm.hemi.intensity;
      scene.fog = new THREE.Fog(atm.fog.color, atm.fog.near, atm.fog.far);
      renderer.toneMappingExposure = atm.exposure;
      stadium.setTheme(theme, atm);
      paintField(paint, { palette: PALETTES[atm.palette], home: theme.home, snow: 0 });
      map.needsUpdate = true;
    },
    render(camera, focus, now) {
      const step = 28 / 2048;
      sun.target.position.set(Math.round(focus.x / step) * step, Math.round(focus.y / step) * step, 0);
      sun.position.copy(sun.target.position).addScaledVector(toward, 60);
      stadium.update(camera.position.y, 0, now, null, focus.y);
      renderer.render(scene, camera);
    },
  };
}

// A football, 11 inches long, its long axis on local +Z.
export function football() {
  const mesh = createBall((o) => new THREE.MeshStandardMaterial(o)).group.children[0];
  mesh.material.emissiveIntensity = 0.15;
  mesh.geometry.rotateX(Math.PI / 2);
  mesh.scale.setScalar(0.305);
  return mesh;
}
