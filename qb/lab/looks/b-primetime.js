import { FIELD_WIDTH, CENTER_X } from "../../js/sim/field.js";
import { PALETTES } from "../shared/field-paint.js";
import { createStage3D, THREE, safeArea, framePoints, fitShot, softDisc } from "../shared/stage3d.js";

// Direction B, "Prime Time": a night game with everything but the football
// taken away. The field sits in a pool of light, the stadium is only light
// banks and out-of-focus points in the dark, and a long lens from high in
// the end zone keeps every player close to the same size.

const NIGHT = 0x04060b;

function bokehField(theme, small) {
  const n = small ? 500 : 1100;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const size = new Float32Array(n);
  let seed = 9001;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
  const c = new THREE.Color();
  const palette = ["#ffffff", "#ffe9c4", "#cfe0ff", theme.home.primary, theme.home.secondary, "#ffffff", "#ffd9a0"];
  for (let i = 0; i < n; i++) {
    // Tiers of a bowl that is never drawn: only its lights.
    const a = rnd() * Math.PI * 2;
    const tier = Math.floor(rnd() * 3);
    const d = 22 + tier * 16 + rnd() * 12;
    const rx = FIELD_WIDTH / 2 + 12 + d;
    const ry = 60 + 14 + d;
    pos[i * 3] = CENTER_X + Math.cos(a) * rx;
    pos[i * 3 + 1] = 50 + Math.sin(a) * ry;
    pos[i * 3 + 2] = 4 + tier * 11 + rnd() * 9;
    c.set(palette[Math.floor(rnd() * palette.length)]).multiplyScalar(0.25 + rnd() * 0.75);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
    size[i] = 1.2 + rnd() * rnd() * 5;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setAttribute("size", new THREE.BufferAttribute(size, 1));
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { map: { value: softDisc(64, 0.8) }, scale: { value: 600 } },
    vertexShader: `attribute float size; attribute vec3 color; varying vec3 vC; uniform float scale;
      void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform sampler2D map; varying vec3 vC; void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vC * t.a * 0.5, t.a * 0.5); }`,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  return pts;
}

function lightBanks() {
  const g = new THREE.Group();
  const glow = softDisc(128, 0);
  const core = softDisc(64, 0.5);
  for (const [x, y] of [[-46, -18], [FIELD_WIDTH + 46, -18], [-46, 118], [FIELD_WIDTH + 46, 118]]) {
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xcfe0ff, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    halo.position.set(x, y, 52);
    halo.scale.set(70, 46, 1);
    g.add(halo);
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 7; c++) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: core, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
        s.position.set(x + (c - 3) * 2.6 * (x < 0 ? 0.6 : 0.6), y + (c - 3) * 2.2 * (y < 50 ? -0.5 : 0.5) * (x < 0 ? -1 : 1), 48 + r * 3);
        s.scale.set(3.2, 3.2, 1);
        g.add(s);
      }
  }
  return g;
}

async function environment({ scene, renderer, U, small }) {
  scene.background = new THREE.Color(NIGHT);
  scene.fog = new THREE.Fog(NIGHT, 46, 118);
  // A neutral, dim surround so the helmets have something to reflect.
  const pm = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0a0e18);
  for (const [x, y, z] of [[-60, -40, 50], [110, -40, 50], [-60, 140, 50], [110, 140, 50]]) {
    const l = new THREE.Mesh(new THREE.SphereGeometry(16, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    l.position.set(x, y, z);
    envScene.add(l);
  }
  scene.environment = pm.fromScene(envScene, 0.03).texture;
  scene.environmentIntensity = 0.35;
  pm.dispose();

  // Two banks throw the classic crossed shadows; a third rims the players
  // from the far end so they stand off the turf.
  const mk = (color, intensity, shadow) => {
    const l = new THREE.DirectionalLight(color, intensity);
    if (shadow) {
      l.castShadow = true;
      l.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
      l.shadow.camera.near = 10;
      l.shadow.camera.far = 260;
      Object.assign(l.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34 });
      l.shadow.bias = -0.0006;
      l.shadow.normalBias = 0.03;
      l.shadow.radius = 4;
    }
    scene.add(l, l.target);
    return l;
  };
  const keyL = mk(0xe6eeff, 2.7, true);
  const keyR = mk(0xfff4e2, 1.9, !small);
  const rim = mk(0xbcd2ff, 1.7, false);
  const dirs = [[keyL, new THREE.Vector3(-0.62, -0.38, 0.69)], [keyR, new THREE.Vector3(0.66, -0.3, 0.69)], [rim, new THREE.Vector3(0.1, 0.8, 0.59)]];
  scene.add(new THREE.HemisphereLight(0x8fa6d8, 0x16301c, 0.2));

  let key = "";
  let bokeh = null;
  scene.add(lightBanks());

  return {
    update({ view, cam, camera }) {
      const theme = view.theme;
      if (theme.key !== key) {
        key = theme.key;
        if (bokeh) scene.remove(bokeh);
        bokeh = bokehField(theme, small);
        scene.add(bokeh);
      }
      bokeh.material.uniforms.scale.value = (view.H * renderer.getPixelRatio()) / (2 * Math.tan((camera.fov * Math.PI) / 360));
      const step = 68 / 2048;
      const fx = Math.round(cam.lx / step) * step;
      const fy = Math.round((cam.ly + 2) / step) * step;
      for (const [l, d] of dirs) {
        l.target.position.set(fx, fy, 0);
        l.position.set(fx + d.x * 120, fy + d.y * 120, d.z * 120);
        l.target.updateMatrixWorld();
      }
      // The pool of light follows the play.
      U.uPool.value.set(CENTER_X + (cam.lx - CENTER_X) * 0.8, cam.ly + 1, 33, 0.96);
    },
  };
}

function badge(g, x, y, o) {
  const r = o.phone ? 10 : 11;
  let cy = y - r - 8;
  for (let tries = 0; tries < 4; tries++) {
    const hit = o.placed.find((b) => x - r < b.x2 && x + r > b.x1 && cy - r < b.y2 && cy + r > b.y1);
    if (!hit) break;
    cy = hit.y1 - r - 2;
  }
  o.placed.push({ x1: x - r - 14, x2: x + r + 14, y1: cy - r, y2: cy + r });
  g.globalAlpha = o.dim ? 0.5 : 1;
  g.fillStyle = "rgba(4,6,11,0.7)";
  g.beginPath();
  g.arc(x, cy, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = o.color;
  g.lineWidth = 2;
  g.stroke();
  g.fillStyle = "#fff";
  g.font = `600 ${r + 2}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(String(o.num), x, cy + 0.5);
  g.font = `500 ${o.phone ? 10 : 11}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  g.fillStyle = "rgba(255,255,255,0.82)";
  g.textAlign = "left";
  g.fillText(o.text + (o.hot ? " \u2022" : ""), x + r + 5, cy + 0.5);
  g.globalAlpha = 1;
}

function role(g, x, y, text, color = "rgba(255,255,255,0.9)") {
  g.font = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif';
  g.fillStyle = "rgba(4,6,11,0.6)";
  const w = g.measureText(text).width + 10;
  g.beginPath();
  g.roundRect(x - w / 2, y - 21, w, 16, 8);
  g.fill();
  g.fillStyle = color;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, x, y - 12.5);
}

const style = {
  id: "primetime",
  palette: PALETTES.night,
  numbers: false,
  exposure: 0.86,
  toneMapping: THREE.ACESFilmicToneMapping,
  figures: { cloth: 0.7, helmet: 0.12, helmetEnv: 1.6 },
  vision: { tint: "#020308", dim: 0.72, desat: 0.7 },
  routes: { width: 0.3, alpha: 1, other: "#eef2fb", casing: "#020308", casingAlpha: 0.4 },
  losColor: "#4f8dff",
  gainColor: "#ffe14a",
  lineOpacity: 0.9,
  lineWidth: 0.18,
  ballScale: 1.7,
  streak: 0.42,
  wear: 0.03,
  figScale: (phone) => (phone ? 1.75 : 1.14),
  environment,
  label: badge,
  roleLabel: role,
  camera(view, aspect, phone) {
    const safe = safeArea(view, { top: 18, bottom: 18, left: 26, right: 26 });
    const scale = style.figScale(phone);
    const s = view.state;
    const air = s.phase === "air" || (s.phase === "dead" && !s.carrier);
    return fitShot(framePoints(view), { aspect, fov: phone ? 34 : 24, elev: phone ? 0.8 : 0.52, headZ: 2.2 * scale, minD: air ? 26 : 30, safe });
  },
};

export function create(host) {
  return createStage3D(host, style);
}
