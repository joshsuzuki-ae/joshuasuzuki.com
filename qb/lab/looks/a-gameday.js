import { FIELD_WIDTH, CENTER_X } from "../../js/sim/field.js";
import { PALETTES } from "../shared/field-paint.js";
import { createStage3D, THREE, safeArea, framePoints, fitShot } from "../shared/stage3d.js";
import { createFigures } from "../shared/figures3d.js";

// Direction A, "Gameday": a late-afternoon game in a full stadium, seen
// from a low SkyCam behind the quarterback. Everything is real geometry lit
// by one low sun: players, their shadows, the bowl and the crowd.

const SUN = new THREE.Vector3(-0.52, -0.42, 0.62).normalize();

// Points around a rounded rectangle centered on the field, evenly spaced,
// with outward normals and the distance along the path.
function bowlPath(hw, hl, rad, n) {
  const cx = CENTER_X;
  const cy = 50;
  const sx = hw - rad;
  const sy = hl - rad;
  const per = 4 * sx + 4 * sy + 2 * Math.PI * rad;
  const out = [];
  for (let i = 0; i <= n; i++) {
    let d = ((i % n) / n) * per;
    let x;
    let y;
    let nx;
    let ny;
    const arc = (Math.PI * rad) / 2;
    const legs = [2 * sy, arc, 2 * sx, arc, 2 * sy, arc, 2 * sx, arc];
    let k = 0;
    while (d > legs[k]) {
      d -= legs[k];
      k++;
    }
    const a = d / rad;
    if (k === 0) [x, y, nx, ny] = [hw, -sy + d, 1, 0];
    else if (k === 1) [x, y, nx, ny] = [sx + Math.cos(a) * rad, sy + Math.sin(a) * rad, Math.cos(a), Math.sin(a)];
    else if (k === 2) [x, y, nx, ny] = [sx - d, hl, 0, 1];
    else if (k === 3) [x, y, nx, ny] = [-sx - Math.sin(a) * rad, sy + Math.cos(a) * rad, -Math.sin(a), Math.cos(a)];
    else if (k === 4) [x, y, nx, ny] = [-hw, sy - d, -1, 0];
    else if (k === 5) [x, y, nx, ny] = [-sx - Math.cos(a) * rad, -sy - Math.sin(a) * rad, -Math.cos(a), -Math.sin(a)];
    else if (k === 6) [x, y, nx, ny] = [-sx + d, -hl, 0, -1];
    else [x, y, nx, ny] = [sx + Math.sin(a) * rad, -sy - Math.cos(a) * rad, Math.sin(a), -Math.cos(a)];
    out.push({ x: cx + x, y: cy + y, nx, ny, u: (i / n) * per });
  }
  return out;
}

function band(path, d0, h0, d1, h1, tile, vRep = 1) {
  const pos = [];
  const uv = [];
  const idx = [];
  path.forEach((p, i) => {
    pos.push(p.x + p.nx * d0, p.y + p.ny * d0, h0, p.x + p.nx * d1, p.y + p.ny * d1, h1);
    uv.push(p.u / tile, 0, p.u / tile, vRep);
    if (i < path.length - 1) {
      const b = i * 2;
      idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Seats full of people in the home colors, a little out of focus, the way
// a long lens leaves the crowd behind the play.
function crowdTexture(home, away) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const g = c.getContext("2d");
  g.fillStyle = "#23262d";
  g.fillRect(0, 0, 512, 512);
  let seed = 4242;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
  const colors = [home.primary, home.primary, home.primary, home.secondary, home.secondary, "#f1f1ee", "#f1f1ee", "#2b2f38", "#8b6a52", "#c9a184", "#3a4252", away.primary];
  const rows = 40;
  const cols = 64;
  const rh = 512 / rows;
  const cw = 512 / cols;
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < cols; k++) {
      if (k % 16 === 0) continue;
      if (rnd() < 0.06) continue;
      g.fillStyle = colors[Math.floor(rnd() * colors.length)];
      g.fillRect(k * cw + 1, r * rh + rh * 0.34, cw - 2, rh * 0.62);
      g.fillStyle = rnd() < 0.5 ? "#b98f73" : "#6f4a35";
      g.fillRect(k * cw + cw * 0.3, r * rh + 1, cw * 0.4, rh * 0.36);
    }
  }
  const soft = document.createElement("canvas");
  soft.width = 512;
  soft.height = 512;
  const sg = soft.getContext("2d");
  sg.filter = "blur(1.6px)";
  sg.drawImage(c, 0, 0);
  const t = new THREE.CanvasTexture(soft);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function goalpost(mat, far) {
  const g = new THREE.Group();
  const cyl = (r, len) => {
    const c = new THREE.CylinderGeometry(r, r, len, 10);
    c.rotateX(Math.PI / 2);
    return c;
  };
  const add = (geo, x, y, z, rx = 0, ry = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    m.castShadow = true;
    g.add(m);
  };
  const back = far ? 1 : -1;
  const y = far ? 110 : -10;
  add(cyl(0.11, 3.2), CENTER_X, y + back * 1.6, 1.6);
  add(cyl(0.1, 1.7), CENTER_X, y + back * 0.8, 3.26, Math.PI / 2);
  add(cyl(0.09, 6.17), CENTER_X, y, 3.33, 0, Math.PI / 2);
  for (const s of [-1, 1]) add(cyl(0.07, 11.6), CENTER_X + s * 3.085, y, 3.33 + 5.8);
  return g;
}

async function environment({ scene, renderer, U, small }) {
  // Sky: warm at the horizon, deep blue overhead, brighter toward the sun.
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1100, 32, 20),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { sun: { value: SUN } },
      vertexShader: "varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: `varying vec3 vDir; uniform vec3 sun;
        void main(){
          vec3 d = normalize(vDir);
          float h = clamp(d.z, 0.0, 1.0);
          vec3 zen = vec3(0.16, 0.36, 0.74);
          vec3 mid = vec3(0.50, 0.68, 0.92);
          vec3 hor = vec3(1.0, 0.82, 0.62);
          vec3 c = mix(hor, mid, smoothstep(0.0, 0.22, h));
          c = mix(c, zen, smoothstep(0.18, 0.85, h));
          float s = max(dot(d, sun), 0.0);
          c += vec3(1.0, 0.75, 0.45) * (pow(s, 18.0) * 0.35 + pow(s, 400.0) * 3.0);
          if (d.z < 0.0) c = mix(hor * 0.8, vec3(0.25, 0.33, 0.2), smoothstep(0.0, -0.2, d.z));
          gl_FragColor = vec4(c, 1.0);
        }`,
    })
  );
  sky.renderOrder = -10;
  sky.position.set(CENTER_X, 50, 0);
  scene.add(sky);
  // The same sky lights the scene softly and shows up in the helmets.
  const pm = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(sky.clone());
  scene.environment = pm.fromScene(envScene, 0.02).texture;
  scene.environmentIntensity = 0.5;
  pm.dispose();
  scene.fog = new THREE.Fog(0xe9d2ae, 170, 900);

  const sun = new THREE.DirectionalLight(0xffe0b0, 3.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 260;
  const R = 34;
  Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight(0xbfd8ff, 0x6a8a4a, 0.75));

  const stadium = new THREE.Group();
  scene.add(stadium);
  let stadiumKey = "";
  const post = new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.4, metalness: 0.2 });
  const farPost = goalpost(post, true);
  const nearPost = goalpost(post, false);
  scene.add(farPost, nearPost);
  const pylonGeo = new THREE.BoxGeometry(0.14, 0.14, 0.5);
  const pylonMat = new THREE.MeshStandardMaterial({ color: 0xff6a13, roughness: 0.6 });
  for (const y of [0, 100, -10, 110])
    for (const x of [0, FIELD_WIDTH]) {
      const m = new THREE.Mesh(pylonGeo, pylonMat);
      m.position.set(x + (x ? 0.07 : -0.07), y, 0.25);
      m.castShadow = true;
      scene.add(m);
    }

  // The benches: both teams standing along their sidelines.
  const benchMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
  const part = (o) => new THREE.MeshStandardMaterial(o);
  const bench = small
    ? null
    : createFigures({ capacity: 28, numbers: false, shadows: true, materials: { body: benchMat, helmet: part({ roughness: 0.25, side: THREE.DoubleSide }), stripe: part({ roughness: 0.3 }), mask: part({ roughness: 0.5, metalness: 0.3 }), skin: part({ roughness: 0.6 }), shoe: part({ roughness: 0.5 }) } });
  if (bench) scene.add(bench.group);

  function buildStadium(theme) {
    stadium.clear();
    const path = bowlPath(FIELD_WIDTH / 2 + 12, 60 + 15, 20, 120);
    const crowd = crowdTexture(theme.home, theme.away);
    const crowdMat = new THREE.MeshLambertMaterial({ map: crowd, side: THREE.DoubleSide });
    const dark = new THREE.MeshLambertMaterial({ color: 0x1b1e25, side: THREE.DoubleSide });
    const trim = new THREE.MeshLambertMaterial({ color: new THREE.Color(theme.home.primary), side: THREE.DoubleSide });
    const ribbon = new THREE.MeshBasicMaterial({ color: new THREE.Color(theme.home.secondary).multiplyScalar(0.9), side: THREE.DoubleSide, toneMapped: false });
    const add = (geo, mat) => stadium.add(new THREE.Mesh(geo, mat));
    add(band(path, 0, 0, 0, 1.25, 20), dark);
    add(band(path, 0, 1.25, 0, 1.7, 20), trim);
    add(band(path, 0.4, 1.7, 28, 15, 14, 1.6), crowdMat);
    add(band(path, 28, 15, 28, 16.2, 20), dark);
    add(band(path, 28, 16.2, 28, 17, 20), ribbon);
    add(band(path, 28, 17, 28, 18.2, 20), dark);
    add(band(path, 26.5, 18.2, 52, 38, 14, 1.5), crowdMat);
    add(band(path, 52, 38, 52, 41, 20), dark);
    add(band(path, 52, 41, 45, 43, 20), dark);
    // Apron between the border and the wall.
    for (const m of stadium.children) m.frustumCulled = false;
    if (bench) {
      const list = [];
      let seed = 77;
      const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
      const homeUni = theme.road ? theme.defense : theme.offense;
      const awayUni = theme.road ? theme.offense : theme.defense;
      for (const side of [-1, 1]) {
        for (let i = 0; i < 14; i++) {
          const x = side < 0 ? -5.2 - rnd() * 3.2 : FIELD_WIDTH + 5.2 + rnd() * 3.2;
          const y = 28 + i * 3.4 + rnd() * 1.6;
          const facing = (side < 0 ? 0 : Math.PI) + (rnd() - 0.5) * 0.9;
          const pos = ["WR", "OL", "LB", "CB", "QB", "DL", "RB"][Math.floor(rnd() * 7)];
          const p = { id: `bench${side}${i}`, side: side < 0 ? "O" : "D", pos, x, y, vx: 0, vy: 0, facing, num: 0, down: 0 };
          const hands = rnd() < 0.5 ? [[0.05, -0.2, 1.06], [0.05, 0.2, 1.06]] : [null, null];
          list.push({ p, uni: side < 0 ? homeUni : awayUni, pose: { pelvisF: 0, pelvisZ: 1.0, pitch: 0.04, twist: 0, headPitch: 0, headYaw: (rnd() - 0.5) * 0.8, feet: [[0.02, -0.15, 0.085], [-0.02, 0.15, 0.085]], hands, fall: 0, kind: "wait" } });
        }
      }
      bench.update(list, { state: { phase: "sideline" }, scale: 1 });
    }
  }

  return {
    update({ view, cam }) {
      const theme = view.theme;
      if (theme.key !== stadiumKey) {
        stadiumKey = theme.key;
        buildStadium(theme);
      }
      // Keep the shadow map on the play, moving in whole texels so the
      // shadow edges don't crawl.
      const step = (2 * R) / sun.shadow.mapSize.x;
      const fx = Math.round(cam.lx / step) * step;
      const fy = Math.round((cam.ly + 4) / step) * step;
      sun.target.position.set(fx, fy, 0);
      sun.position.set(fx + SUN.x * 120, fy + SUN.y * 120, SUN.z * 120);
      sun.target.updateMatrixWorld();
      U.uPool.value.w = 0;
      // From behind the end zone the near uprights would stand in the shot.
      nearPost.visible = cam.y > -6;
      farPost.visible = cam.y < 106;
    },
  };
}

function chip(g, x, y, o) {
  const s = o.phone ? 0.9 : 1;
  const h = 22 * s;
  g.font = `700 ${Math.round(15 * s)}px "Barlow Condensed", "Arial Narrow", system-ui, sans-serif`;
  const text = o.text.toUpperCase();
  const tw = g.measureText(text).width;
  const w = h + tw + 12 * s + (o.hot ? 10 * s : 0);
  let top = y - h - 6;
  for (let tries = 0; tries < 4; tries++) {
    const hit = o.placed.find((b) => x - w / 2 < b.x2 && x + w / 2 > b.x1 && top < b.y2 && top + h > b.y1);
    if (!hit) break;
    top = hit.y1 - h - 2;
  }
  o.placed.push({ x1: x - w / 2, x2: x + w / 2, y1: top, y2: top + h });
  g.globalAlpha = o.dim ? 0.55 : 1;
  g.fillStyle = "rgba(10,12,16,0.82)";
  g.beginPath();
  g.roundRect(x - w / 2, top, w, h, 3);
  g.fill();
  g.fillStyle = o.color;
  g.beginPath();
  g.roundRect(x - w / 2, top, h, h, [3, 0, 0, 3]);
  g.fill();
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `800 ${Math.round(15 * s)}px "Barlow Condensed", "Arial Narrow", system-ui, sans-serif`;
  g.fillText(String(o.num), x - w / 2 + h / 2, top + h / 2 + 1);
  g.font = `700 ${Math.round(15 * s)}px "Barlow Condensed", "Arial Narrow", system-ui, sans-serif`;
  g.textAlign = "left";
  g.fillText(text, x - w / 2 + h + 6 * s, top + h / 2 + 1);
  if (o.hot) {
    g.fillStyle = "#ffb020";
    g.beginPath();
    g.arc(x + w / 2 - 8 * s, top + h / 2, 3 * s, 0, Math.PI * 2);
    g.fill();
  }
  // A short stem down to the player.
  g.strokeStyle = "rgba(255,255,255,0.55)";
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(x, top + h);
  g.lineTo(x, y);
  g.stroke();
  g.globalAlpha = 1;
}

function role(g, x, y, text, color = "#ffffff") {
  g.font = '700 13px "Barlow Condensed", "Arial Narrow", system-ui, sans-serif';
  const w = g.measureText(text).width + 10;
  g.fillStyle = "rgba(10,12,16,0.72)";
  g.beginPath();
  g.roundRect(x - w / 2, y - 22, w, 17, 3);
  g.fill();
  g.fillStyle = color;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, x, y - 13);
}

const style = {
  id: "gameday",
  palette: PALETTES.day,
  numbers: true,
  exposure: 0.92,
  toneMapping: THREE.ACESFilmicToneMapping,
  figures: { cloth: 0.78, helmet: 0.16, helmetEnv: 1.3 },
  vision: { tint: "#141a26", dim: 0.5, desat: 0.9 },
  routes: { width: 0.36, alpha: 0.95, casing: "#101418", casingAlpha: 0.35, other: "#ffffff" },
  ballScale: 1.7,
  streak: 0.4,
  figScale: (phone) => (phone ? 1.75 : 1.14),
  environment,
  label: chip,
  roleLabel: role,
  camera(view, aspect, phone) {
    const s = view.state;
    const safe = safeArea(view, { top: 20, bottom: 22, left: 30, right: 30 });
    // Leave the top of the picture to the stadium.
    safe.top = Math.max(safe.top, phone ? 0.4 : 0.3);
    const scale = style.figScale(phone);
    const air = s.phase === "air" || (s.phase === "dead" && !s.carrier);
    const elev = phone ? (view.huddle ? 0.4 : 0.44) : view.huddle ? 0.28 : air ? 0.34 : 0.31;
    const fov = phone ? 40 : 42;
    return fitShot(framePoints(view), { aspect, fov, elev, headZ: 2.2 * scale, minD: phone ? 22 : air ? 16 : 13, safe });
  },
};

export function create(host) {
  return createStage3D(host, style);
}
