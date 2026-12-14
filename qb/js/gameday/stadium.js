import * as THREE from "./vendor/three.module.min.js";
import { FIELD_WIDTH, CENTER_X } from "../sim/field.js";
import { createBodies } from "./bodies.js";
import { sidelinePeople, cheering, chainSpots, BENCHES, CHAINS } from "./sideline.js";
import { clothAt } from "./atmosphere.js";
import { softDisc } from "./ball.js";

// Sideline sticks and down marker dimensions (field yards): 10-foot poles
// that clear the sideline players, high-contrast targets and flip-box
// numerals readable from the pocket on either sideline, kept on across all
// quality rungs even when the sideline crowd hides.
export const STICKS = Object.freeze({ pole: 3.25, target: [0.78, 0.92], box: [0.92, 0.98], alwaysOn: true, bothSidelines: true });

// Everything around the field: the sky, the bowl with its crowd in the home
// colors, the light banks, goalposts, pylons, the sidelines (coaches,
// players, benches and the chain crew) and what the wind moves (flags
// behind the far end zone, a streamer on each upright).
// Built once; recolored when the teams or the light change.

// Points around a rounded rectangle centered on the field, evenly spaced,
// with outward normals and the distance along the path.
function bowlPath(hw, hl, rad, n) {
  const sx = hw - rad;
  const sy = hl - rad;
  const arc = (Math.PI * rad) / 2;
  const legs = [2 * sy, arc, 2 * sx, arc, 2 * sy, arc, 2 * sx, arc];
  const per = legs.reduce((a, b) => a + b, 0);
  const out = [];
  for (let i = 0; i <= n; i++) {
    let d = ((i % n) / n) * per;
    let k = 0;
    while (d > legs[k]) {
      d -= legs[k];
      k++;
    }
    const a = d / rad;
    let x;
    let y;
    let nx;
    let ny;
    if (k === 0) [x, y, nx, ny] = [hw, -sy + d, 1, 0];
    else if (k === 1) [x, y, nx, ny] = [sx + Math.cos(a) * rad, sy + Math.sin(a) * rad, Math.cos(a), Math.sin(a)];
    else if (k === 2) [x, y, nx, ny] = [sx - d, hl, 0, 1];
    else if (k === 3) [x, y, nx, ny] = [-sx - Math.sin(a) * rad, sy + Math.cos(a) * rad, -Math.sin(a), Math.cos(a)];
    else if (k === 4) [x, y, nx, ny] = [-hw, sy - d, -1, 0];
    else if (k === 5) [x, y, nx, ny] = [-sx - Math.cos(a) * rad, -sy - Math.sin(a) * rad, -Math.cos(a), -Math.sin(a)];
    else if (k === 6) [x, y, nx, ny] = [-sx + d, -hl, 0, -1];
    else [x, y, nx, ny] = [sx + Math.sin(a) * rad, -sy - Math.cos(a) * rad, Math.sin(a), -Math.cos(a)];
    out.push({ x: CENTER_X + x, y: 50 + y, nx, ny, u: (i / n) * per });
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

// Seats full of people in the home colors, a little out of focus, the way a
// long lens leaves the crowd behind the play. up: on their feet with their
// arms in the air (the picture shown on alternate beats while they cheer).
function paintCrowd(canvas, home, away, up = false) {
  const g = canvas.getContext("2d");
  const S = canvas.width;
  g.filter = "none";
  g.fillStyle = "#23262d";
  g.fillRect(0, 0, S, S);
  let seed = 4242;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
  const colors = [home.primary, home.primary, home.primary, home.secondary, home.secondary, "#f1f1ee", "#f1f1ee", "#2b2f38", "#8b6a52", "#c9a184", "#3a4252", away.primary];
  const rows = 40;
  const cols = 64;
  const rh = S / rows;
  const cw = S / cols;
  const sharp = document.createElement("canvas");
  sharp.width = S;
  sharp.height = S;
  const sg = sharp.getContext("2d");
  sg.fillStyle = "#23262d";
  sg.fillRect(0, 0, S, S);
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < cols; k++) {
      if (k % 16 === 0 || rnd() < 0.06) continue;
      const shirt = colors[Math.floor(rnd() * colors.length)];
      const skin = rnd() < 0.5 ? "#b98f73" : "#6f4a35";
      // (Drawn after the same draws either way, so the same people stand.)
      const standing = up && rnd() < 0.6;
      const lift = standing ? rh * 0.3 : 0;
      sg.fillStyle = shirt;
      sg.fillRect(k * cw + 1, r * rh + rh * 0.34 - lift, cw - 2, rh * 0.62 + lift);
      sg.fillStyle = skin;
      sg.fillRect(k * cw + cw * 0.3, r * rh + 1 - lift, cw * 0.4, rh * 0.36);
      if (standing) {
        // Both arms up.
        sg.fillRect(k * cw + 1, r * rh - lift - rh * 0.3, cw * 0.18, rh * 0.62);
        sg.fillRect(k * cw + cw - 1 - cw * 0.18, r * rh - lift - rh * 0.3, cw * 0.18, rh * 0.62);
      }
    }
  }
  g.filter = "blur(1.6px)";
  g.drawImage(sharp, 0, 0);
  g.filter = "none";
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

// Strips of cloth, each tied at its top corner and drawn out to its free
// end in a few steps: one mesh, its corners moved every frame by clothAt.
// spots: [{ x, y, z, len, tall, phase, quick }]; z is where the top is tied.
const CLOTH_STEPS = 5;
function createCloth(spots, material) {
  const n = spots.length;
  const pos = new Float32Array(n * CLOTH_STEPS * 2 * 3);
  const col = new Float32Array(n * CLOTH_STEPS * 2 * 3).fill(1);
  const idx = [];
  for (let i = 0; i < n; i++)
    for (let k = 0; k < CLOTH_STEPS - 1; k++) {
      const a = (i * CLOTH_STEPS + k) * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  const geo = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pos, 3);
  aPos.setUsage(THREE.DynamicDrawUsage);
  const aCol = new THREE.BufferAttribute(col, 3);
  geo.setAttribute("position", aPos);
  geo.setAttribute("color", aCol);
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  const c = new THREE.Color();
  const at = [0, 0, 0];
  return {
    mesh,
    // Each strip's color (a list as long as `spots`).
    paint(colors) {
      for (let i = 0; i < n; i++) {
        c.set(colors[i % colors.length]);
        for (let k = 0; k < CLOTH_STEPS * 2; k++) col.set([c.r, c.g, c.b], (i * CLOTH_STEPS * 2 + k) * 3);
      }
      aCol.needsUpdate = true;
    },
    update(wind, t) {
      for (let i = 0; i < n; i++) {
        const s = spots[i];
        for (let k = 0; k < CLOTH_STEPS; k++) {
          clothAt(at, k / (CLOTH_STEPS - 1), s.len, wind, t, s.phase, s.quick);
          const o = (i * CLOTH_STEPS + k) * 6;
          pos[o] = pos[o + 3] = s.x + at[0];
          pos[o + 1] = pos[o + 4] = s.y + at[1];
          pos[o + 2] = s.z + at[2];
          pos[o + 5] = s.z + at[2] - s.tall;
        }
      }
      aPos.needsUpdate = true;
    },
  };
}

const SKY_FRAG = `varying vec3 vDir; uniform vec3 sun; uniform vec3 zenith; uniform vec3 mid; uniform vec3 horizon; uniform vec3 glow; uniform float glowAmt;
  void main(){
    vec3 d = normalize(vDir);
    float h = clamp(d.z, 0.0, 1.0);
    vec3 c = mix(horizon, mid, smoothstep(0.0, 0.22, h));
    c = mix(c, zenith, smoothstep(0.18, 0.85, h));
    float s = max(dot(d, sun), 0.0);
    c += glow * glowAmt * (pow(s, 18.0) + pow(s, 400.0) * 8.0);
    if (d.z < 0.0) c = mix(horizon * 0.8, horizon * 0.25, smoothstep(0.0, -0.2, d.z));
    gl_FragColor = vec4(c, 1.0);
  }`;

export function createStadium({ scene, renderer, small }) {
  const skyU = { sun: { value: new THREE.Vector3(0, 0, 1) }, zenith: { value: new THREE.Vector3() }, mid: { value: new THREE.Vector3() }, horizon: { value: new THREE.Vector3() }, glow: { value: new THREE.Vector3() }, glowAmt: { value: 0 } };
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: skyU,
    vertexShader: "varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader: SKY_FRAG,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1300, 32, 20), skyMat);
  sky.renderOrder = -10;
  sky.position.set(CENTER_X, 50, 0);
  sky.frustumCulled = false;
  scene.add(sky);

  // The bowl.
  const path = bowlPath(FIELD_WIDTH / 2 + 12, 60 + 15, 20, 120);
  const crowdCanvas = document.createElement("canvas");
  crowdCanvas.width = 512;
  crowdCanvas.height = 512;
  const crowdTex = new THREE.CanvasTexture(crowdCanvas);
  crowdTex.colorSpace = THREE.SRGBColorSpace;
  crowdTex.wrapS = THREE.RepeatWrapping;
  crowdTex.wrapT = THREE.RepeatWrapping;
  crowdTex.anisotropy = 8;
  const crowdMat = new THREE.MeshLambertMaterial({ map: crowdTex, side: THREE.DoubleSide });
  // The same crowd on its feet, painted the first time it cheers.
  let upTex = null;
  let upFor = "";
  let teams = null;
  const dark = new THREE.MeshLambertMaterial({ color: 0x1b1e25, side: THREE.DoubleSide });
  const trim = new THREE.MeshLambertMaterial({ color: 0x333333, side: THREE.DoubleSide });
  const ribbon = new THREE.MeshBasicMaterial({ color: 0x888888, side: THREE.DoubleSide, toneMapped: false });
  const bowl = new THREE.Group();
  const add = (geo, mat) => {
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    bowl.add(m);
  };
  add(band(path, 0, 0, 0, 1.25, 20), dark);
  add(band(path, 0, 1.25, 0, 1.7, 20), trim);
  add(band(path, 0.4, 1.7, 28, 15, 14, 1.6), crowdMat);
  add(band(path, 28, 15, 28, 16.2, 20), dark);
  add(band(path, 28, 16.2, 28, 17, 20), ribbon);
  add(band(path, 28, 17, 28, 18.2, 20), dark);
  add(band(path, 26.5, 18.2, 52, 38, 14, 1.5), crowdMat);
  add(band(path, 52, 38, 52, 41, 20), dark);
  add(band(path, 52, 41, 45, 43, 20), dark);
  scene.add(bowl);

  // Light banks on the rim, lit for late and night games.
  const banks = new THREE.Group();
  const glowTex = softDisc(128, 0);
  const coreTex = softDisc(64, 0.5);
  const bankMats = [];
  for (const [x, y] of [[-44, -8], [FIELD_WIDTH + 44, -8], [-44, 108], [FIELD_WIDTH + 44, 108]]) {
    const hm = new THREE.SpriteMaterial({ map: glowTex, color: 0xcfe0ff, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const halo = new THREE.Sprite(hm);
    halo.position.set(x, y, 50);
    halo.scale.set(64, 42, 1);
    banks.add(halo);
    bankMats.push([hm, 0.5]);
    const cm = new THREE.SpriteMaterial({ map: coreTex, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    bankMats.push([cm, 1]);
    // Three rows of lamps, square to the middle of the field.
    const dl = Math.hypot(CENTER_X - x, 50 - y);
    const tx = -(50 - y) / dl;
    const ty = (CENTER_X - x) / dl;
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 7; c++) {
        const s = new THREE.Sprite(cm);
        const along = (c - 3) * 2.4;
        s.position.set(x + tx * along, y + ty * along, 46 + r * 2.8);
        s.scale.set(3, 3, 1);
        banks.add(s);
      }
  }
  scene.add(banks);

  const postMat = new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.4, metalness: 0.2 });
  const farPost = goalpost(postMat, true);
  const nearPost = goalpost(postMat, false);
  scene.add(farPost, nearPost);

  // What the wind moves. Cloth isn't lit: its color is turned down with the
  // light, like the crowd's.
  const clothMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  // A red streamer on top of each upright, which goes with its post.
  const UPRIGHT_TOP = 3.33 + 11.6;
  const streamers = [farPost, nearPost].map((post, n) => {
    const y = n === 0 ? 110 : -10;
    const cloth = createCloth(
      [-1, 1].map((side) => ({ x: CENTER_X + side * 3.085, y, z: UPRIGHT_TOP, len: 2.2, tall: 0.26, phase: side + n * 2, quick: 2 })),
      clothMat
    );
    cloth.paint(["#e3262b"]);
    post.add(cloth.mesh);
    return cloth;
  });
  // Flags in the home colors behind the far end zone, on poles along the
  // top of the wall (which bends round with the corners), where the low
  // broadcast camera has them in the picture in front of the crowd.
  const FLAGS = 7;
  const FLAG_Z = 1.7;
  const POLE = 6.2;
  const straight = FIELD_WIDTH / 2 + 12 - 20;
  const flagSpots = [];
  for (let i = 0; i < FLAGS; i++) {
    const x = CENTER_X - 31 + (i * 62) / (FLAGS - 1);
    const dx = Math.abs(x - CENTER_X);
    const y = dx <= straight ? 125 : 105 + Math.sqrt(20 * 20 - (dx - straight) ** 2);
    flagSpots.push({ x, y: y + 0.4, z: FLAG_Z + POLE, len: 3.6, tall: 2, phase: i * 1.7, quick: 1 });
  }
  const flags = createCloth(flagSpots, clothMat);
  const poles = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.16, POLE), new THREE.MeshLambertMaterial({ color: 0x2a2d33 }), FLAGS);
  const pm = new THREE.Matrix4();
  flagSpots.forEach((f, i) => poles.setMatrixAt(i, pm.makeTranslation(f.x, f.y, FLAG_Z + POLE / 2)));
  poles.frustumCulled = false;
  scene.add(flags.mesh, poles);
  const pylonGeo = new THREE.BoxGeometry(0.14, 0.14, 0.5);
  const pylonMat = new THREE.MeshStandardMaterial({ color: 0xff6a13, roughness: 0.6 });
  for (const y of [0, 100, -10, 110])
    for (const x of [0, FIELD_WIDTH]) {
      const m = new THREE.Mesh(pylonGeo, pylonMat);
      m.position.set(x + (x ? 0.07 : -0.07), y, 0.25);
      m.castShadow = true;
      scene.add(m);
    }

  // The sidelines (sideline.js says who and where): each team's coaches
  // and the players not in the game, the benches behind them, and the
  // chain crew with the sticks and the down marker.
  // (Forty people are most of the triangles in the picture, and they are
  // a long way off: they are left out of the shadow passes, and each
  // stands on a soft dark disc instead, as the players do on the cheapest
  // rungs. The benches and the sticks throw real shadows.)
  const part = (o) => new THREE.MeshStandardMaterial(o);
  const PEOPLE = 60;
  const bench = small
    ? null
    : createBodies({ capacity: PEOPLE, numbers: false, shadows: false, materials: { body: part({ vertexColors: true, roughness: 0.8 }), helmet: part({ roughness: 0.25, side: THREE.DoubleSide }), stripe: part({ roughness: 0.3 }), mask: part({ roughness: 0.5, metalness: 0.3 }), skin: part({ roughness: 0.6 }), shoe: part({ roughness: 0.5 }) } });
  const props = small ? null : new THREE.Group();
  let under = null;
  // (The quality rung says whether the sidelines are drawn: setDetail.)
  let shown = true;
  const box = new THREE.BoxGeometry(1, 1, 1);
  if (bench) {
    scene.add(bench.group);
    under = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 14), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.26, depthWrite: false }), PEOPLE);
    under.count = 0;
    under.frustumCulled = false;
    under.renderOrder = 1;
    props.add(under);
    const put = (mat, sx, sy, sz, x, y, z, shadow = true) => {
      const m = new THREE.Mesh(box, mat);
      m.scale.set(sx, sy, sz);
      m.position.set(x, y, z);
      m.castShadow = shadow;
      m.receiveShadow = true;
      props.add(m);
      return m;
    };
    // A bench: a seat on two frames.
    const seat = part({ color: 0xb9bec6, roughness: 0.45, metalness: 0.5 });
    const frame = part({ color: 0x3a3e45, roughness: 0.6, metalness: 0.4 });
    for (const side of [-1, 1])
      for (const b of BENCHES) {
        const x = (side < 0 ? 0 : FIELD_WIDTH) + side * b.off;
        put(seat, 0.42, b.long, 0.05, x, b.y, 0.5);
        for (const along of [-0.4, 0, 0.4]) put(frame, 0.36, 0.07, 0.48, x, b.y + along * b.long, 0.24, false);
      }
    scene.add(props);
  }
  // The sticks, the chain between them, and the down marker: built in their
  // own group outside `props` so they stay readable even when lower quality
  // rungs hide the sideline crowd and benches.
  const chainGroup = new THREE.Group();
  const hiOrange = part({ color: 0xff6b14, emissive: 0xff4d00, emissiveIntensity: 0.34, roughness: 0.42 });
  const hiWhite = part({ color: 0xf7f8fa, emissive: 0xffffff, emissiveIntensity: 0.16, roughness: 0.45 });
  const hiBlack = part({ color: 0x111318, roughness: 0.55 });
  const STICK_H = STICKS.pole;
  const stick = (front = false) => {
    const g = new THREE.Group();
    const h = front ? STICK_H : STICK_H - 0.1;
    const pole = new THREE.Mesh(box, hiOrange);
    pole.scale.set(0.085, 0.085, h);
    pole.position.z = h / 2;
    const base = new THREE.Mesh(box, hiWhite);
    base.scale.set(0.11, 0.11, 0.48);
    base.position.z = 0.24;
    if (front) {
      const [tw, th] = STICKS.target;
      const rim = new THREE.Mesh(box, hiWhite);
      rim.scale.set(0.13, tw, th);
      rim.position.z = h + th * 0.46;
      const face = new THREE.Mesh(box, hiOrange);
      face.scale.set(0.15, tw - 0.14, th - 0.14);
      face.position.z = h + th * 0.46;
      const band = new THREE.Mesh(box, hiBlack);
      band.scale.set(0.165, tw - 0.12, 0.16);
      band.position.z = h + th * 0.46;
      for (const m of [pole, rim, face, band]) m.castShadow = true;
      g.add(pole, base, rim, face, band);
    } else {
      const top = new THREE.Mesh(box, hiOrange);
      top.scale.set(0.11, 0.56, 0.66);
      top.position.z = h + 0.3;
      const band = new THREE.Mesh(box, hiBlack);
      band.scale.set(0.125, 0.58, 0.14);
      band.position.z = h + 0.3;
      for (const m of [pole, top, band]) m.castShadow = true;
      g.add(pole, base, top, band);
    }
    chainGroup.add(g);
    return g;
  };
  const downs = document.createElement("canvas");
  downs.width = 512;
  downs.height = 128;
  const g2 = downs.getContext("2d");
  for (let d = 0; d < 4; d++) {
    const ox = d * 128;
    g2.fillStyle = "#0e1116";
    g2.fillRect(ox, 0, 128, 128);
    g2.strokeStyle = "#f7f8fa";
    g2.lineWidth = 8;
    g2.strokeRect(ox + 4, 4, 120, 120);
    g2.fillStyle = "#ff7a1c";
    g2.fillRect(ox + 8, 8, 112, 16);
    g2.fillStyle = "#ffffff";
    g2.font = "900 94px sans-serif";
    g2.textAlign = "center";
    g2.textBaseline = "middle";
    g2.fillText(String(d + 1), ox + 64, 76);
  }
  const downTex = new THREE.CanvasTexture(downs);
  downTex.colorSpace = THREE.SRGBColorSpace;
  downTex.repeat.set(0.25, 1);
  const faceMat = new THREE.MeshBasicMaterial({ map: downTex, toneMapped: false });
  const makeMarker = () => {
    const [bw, bh] = STICKS.box;
    const h = STICK_H - 0.1;
    const m = new THREE.Group();
    const mPole = new THREE.Mesh(box, hiOrange);
    mPole.scale.set(0.085, 0.085, h);
    mPole.position.z = h / 2;
    const mBase = new THREE.Mesh(box, hiWhite);
    mBase.scale.set(0.11, 0.11, 0.48);
    mBase.position.z = 0.24;
    const mBox = new THREE.Mesh(box, hiWhite);
    mBox.scale.set(0.15, bw, bh);
    mBox.position.z = h + bh * 0.47;
    const mCap = new THREE.Mesh(box, hiOrange);
    mCap.scale.set(0.17, bw + 0.04, 0.12);
    mCap.position.z = h + bh + 0.03;
    mPole.castShadow = mBox.castShadow = true;
    m.add(mPole, mBase, mBox, mCap);
    for (const way of [-1, 1]) {
      const f = new THREE.Mesh(new THREE.PlaneGeometry(bw - 0.06, bh - 0.06), faceMat);
      f.position.set(way * 0.078, 0, h + bh * 0.47);
      f.rotation.set(Math.PI / 2, way * (Math.PI / 2), 0, "ZXY");
      m.add(f);
    }
    chainGroup.add(m);
    return m;
  };
  const chain = new THREE.Mesh(box, part({ color: 0x9aa0aa, roughness: 0.35, metalness: 0.75 }));
  chain.scale.set(0.055, 10, 0.03);
  chainGroup.add(chain);
  const clip = new THREE.Mesh(box, hiOrange);
  clip.scale.set(0.12, 0.22, 0.08);
  chainGroup.add(clip);
  const sticks = {
    back: stick(false),
    front: stick(true),
    nearFront: stick(true),
    marker: makeMarker(),
    nearMarker: makeMarker(),
    chain,
    clip,
    downTex,
  };
  scene.add(chainGroup);

  let teamKey = "";
  let snapKey = "";
  // Who is on the sidelines for this snap, and whether one of them is
  // reacting.
  let people = null;
  let reacting = false;
  let reactedAt = 0;
  let atmKey = "";
  const envScene = new THREE.Scene();
  const envSky = new THREE.Mesh(sky.geometry, skyMat);
  envScene.add(envSky);
  const envLamps = new THREE.Group();
  for (const [x, y, z] of [[-60, -40, 50], [110, -40, 50], [-60, 140, 50], [110, 140, 50]]) {
    const l = new THREE.Mesh(new THREE.SphereGeometry(16, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    l.position.set(x, y, z);
    envLamps.add(l);
  }
  envScene.add(envLamps);
  let envTex = null;

  return {
    // theme: the game's theme (teams, home or road); atm: from atmosphere.js.
    setTheme(theme, atm) {
      const tk = `${theme.homeKey}|${theme.awayKey}|${theme.road}`;
      if (tk !== teamKey) {
        teamKey = tk;
        teams = theme;
        paintCrowd(crowdCanvas, theme.home, theme.away);
        crowdTex.needsUpdate = true;
        trim.color.set(theme.home.primary);
        ribbon.color.set(theme.home.secondary).multiplyScalar(0.9);
        flags.paint([theme.home.primary, theme.home.secondary]);
        snapKey = "";
      }
      if (atm.key !== atmKey) {
        atmKey = atm.key;
        skyU.sun.value.set(...atm.sun.dir).normalize();
        skyU.zenith.value.set(...atm.sky.zenith);
        skyU.mid.value.set(...atm.sky.mid);
        skyU.horizon.value.set(...atm.sky.horizon);
        skyU.glow.value.set(...atm.sky.glow);
        skyU.glowAmt.value = atm.sky.glowAmt;
        crowdMat.color.setScalar(atm.crowd);
        clothMat.color.setScalar(Math.min(1, atm.crowd * 1.15));
        for (const [m, o] of bankMats) m.opacity = o * atm.banks;
        banks.visible = atm.banks > 0.02;
        // The same sky lights the scene softly and shows in the helmets; at
        // night the banks do.
        envLamps.visible = atm.banks > 0.8;
        const pm = new THREE.PMREMGenerator(renderer);
        const next = pm.fromScene(envScene, 0.03).texture;
        pm.dispose();
        if (envTex) envTex.dispose();
        envTex = next;
        scene.environment = envTex;
        scene.environmentIntensity = atm.env;
      }
    },
    // From behind an end zone the near uprights would stand in the shot.
    // cheer: how loud the crowd is, 0 to 1 (a touchdown, a big play); now:
    // seconds. Cheering, the crowd is on its feet on alternate beats.
    // wind: { x, y } in yards a second, or nothing: the flags and the
    // streamers on the uprights stream with it, and hang in still air.
    update(camY, cheer = 0, now = 0, wind = null) {
      nearPost.visible = camY > -6;
      farPost.visible = camY < 106;
      flags.update(wind, now);
      for (const s of streamers) s.update(wind, now);
      const up = cheer > 0.25 && Math.floor(now * 7) % 2 === 1 && !!teams;
      if (up && upFor !== teamKey) {
        const c = document.createElement("canvas");
        c.width = crowdCanvas.width;
        c.height = crowdCanvas.height;
        paintCrowd(c, teams.home, teams.away, true);
        if (upTex) upTex.dispose();
        upTex = new THREE.CanvasTexture(c);
        upTex.colorSpace = THREE.SRGBColorSpace;
        upTex.wrapS = THREE.RepeatWrapping;
        upTex.wrapT = THREE.RepeatWrapping;
        upTex.anisotropy = crowdTex.anisotropy;
        upFor = teamKey;
      }
      const map = up ? upTex : crowdTex;
      if (crowdMat.map !== map) crowdMat.map = map;
    },
    // The down and distance the sidelines are set for: the coaches level
    // with the ball, the sticks at the line to gain and ten yards behind
    // it, the marker at the ball showing the down. snap: { los, togo, down }
    // (the simulation's state will do). Nobody walks there: this is for a
    // new snap, when the picture cuts.
    setSnap(snap) {
      const at = chainSpots(snap);
      sticks.back.position.set(at.x, at.back, 0);
      sticks.front.position.set(at.x, at.front, 0);
      sticks.nearFront.position.set(-CHAINS.off, at.front, 0);
      sticks.marker.position.set(at.boxX, at.box, 0);
      sticks.nearMarker.position.set(-(CHAINS.off - CHAINS.nearer), at.box, 0);
      sticks.chain.position.set(at.x, (at.back + at.front) / 2, 0.03);
      sticks.clip.position.set(at.x, (at.back + at.front) / 2, 0.05);
      sticks.downTex.offset.x = (at.down - 1) / 4;
      if (!bench || !teams) return;
      const key = `${teamKey}|${snap.los}|${snap.togo}|${snap.down}`;
      if (key === snapKey) return;
      snapKey = key;
      people = sidelinePeople(teams, snap);
      reacting = false;
      bench.update(people, 1);
      bench.group.visible = shown;
      const m4 = new THREE.Matrix4();
      people.forEach((it, i) => under.setMatrixAt(i, m4.makeScale(0.5, 0.42, 1).setPosition(it.p.x + 0.1, it.p.y + 0.12, 0.02)));
      under.count = people.length;
      under.instanceMatrix.needsUpdate = true;
    },
    // One sideline on its feet for its team's score or takeaway: side is
    // -1 for the home sideline, 1 for the visitors', 0 for neither; since:
    // seconds since the whistle. (Only while they are drawn, and only the
    // frames it changes anything.)
    react(side, since) {
      if (!bench || !people || !shown) return;
      if (!side) {
        if (reacting) bench.update(people, 1);
        reacting = false;
        return;
      }
      // (Thirty times a second is plenty for arms going up and down, and
      // forty people are two milliseconds to pose.)
      if (reacting && Math.abs(since - reactedAt) < 1 / 31) return;
      reacting = true;
      reactedAt = since;
      bench.update(cheering(people, side, since), 1);
      bench.group.visible = shown;
    },
    // sidelines: whether the people and things on them are drawn (the
    // quality rung says).
    setDetail(sidelines) {
      shown = !!sidelines;
      if (bench) bench.group.visible = props.visible = shown;
    },
  };
}
