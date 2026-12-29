// A simple practice-field stage, in the same z-up yard space as the renderer
// prototype. Used to compare locomotion without the cost of a full stadium.
import * as THREE from "../../../js/gameday/vendor/three.module.min.js";

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

function turf() {
  const S = 1024, cv = document.createElement("canvas");
  cv.width = cv.height = S;
  const g = cv.getContext("2d");
  // One tile is 10 x 10 yards: two mowing stripes and yard lines.
  g.fillStyle = "#3d6b2c"; g.fillRect(0, 0, S, S / 2);
  g.fillStyle = "#477634"; g.fillRect(0, S / 2, S, S / 2);
  const im = g.getImageData(0, 0, S, S), d = im.data;
  let s = 12345;
  for (let i = 0; i < d.length; i += 4) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const n = ((s >> 8) & 255) / 255 - 0.5;
    d[i] += n * 22; d[i + 1] += n * 30; d[i + 2] += n * 14;
  }
  g.putImageData(im, 0, 0);
  g.fillStyle = "rgba(240,240,230,0.92)";
  g.fillRect(0, 0, S, 5); g.fillRect(0, S - 5, S, 5); g.fillRect(0, S / 2 - 5, S, 10);
  // Faint grid every yard makes any foot sliding easy to see.
  g.fillStyle = "rgba(255,255,255,0.10)";
  for (let i = 0; i < 10; i++) { g.fillRect((i * S) / 10, 0, 2, S); if (i % 5) g.fillRect(0, (i * S) / 10, S, 2); }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(30, 30); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export function createStage(canvas, { width = 960, height = 540 } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1); renderer.setSize(width, height, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#a9c2d8");
  scene.fog = new THREE.Fog("#a9c2d8", 60, 160);
  scene.add(new THREE.HemisphereLight("#d4e4ff", "#4a5a30", 1.5));
  const sun = new THREE.DirectionalLight("#fff1dc", 3.0);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), new THREE.MeshLambertMaterial({ map: turf() }));
  ground.position.set(25, 50, 0); ground.receiveShadow = true;
  scene.add(ground);
  const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 400);
  return {
    renderer, scene, camera, sun,
    look(from, to, fov = 35, extent = 6) {
      camera.position.set(...from); camera.lookAt(...to); camera.fov = fov; camera.aspect = width / height; camera.updateProjectionMatrix();
      sun.target.position.set(to[0], to[1], 0);
      sun.position.set(to[0] - extent * 1.5 - 8, to[1] - extent - 6, extent * 3 + 16);
      const c = sun.shadow.camera;
      c.left = c.bottom = -extent; c.right = c.top = extent; c.near = 1; c.far = extent * 8 + 60; c.updateProjectionMatrix();
    },
    render() { renderer.render(scene, camera); },
  };
}
