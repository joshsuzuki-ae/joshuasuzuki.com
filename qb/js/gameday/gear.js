import * as THREE from "./vendor/three.module.min.js";

// Procedural low-poly player gear meshes and shared instanced gear layer:
// three facemask cage variants, 4-point chinstraps, clear visors, hair below
// the helmet, hip/center towels, linemen's knee braces, exposed back plates,
// QB play-call wristbands, and cold hand warmers. Built entirely in code.

function mergeGeoms(list) {
  let nv = 0;
  let ni = 0;
  for (const g of list) {
    nv += g.attributes.position.count;
    ni += g.index.count;
  }
  const pos = new Float32Array(nv * 3);
  const nor = new Float32Array(nv * 3);
  const idx = new Uint16Array(ni);
  let vo = 0;
  let io = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, vo * 3);
    nor.set(g.attributes.normal.array, vo * 3);
    for (let i = 0; i < g.index.count; i++) idx[io++] = g.index.array[i] + vo;
    vo += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

// Reverses triangle winding for parts mounted through the head's mirrored
// (left-handed) basis matrix so every face winds outward on a head.
function mirrored(g) {
  const idx = g.index.array;
  for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  return g;
}

function arcTube(points, r, along = points.length, radial = 3) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
  return new THREE.TubeGeometry(curve, Math.max(2, along), r, radial, false);
}

// Three facemask cages in head space (x right, y up, z forward, unit radius):
//   open   2-bar sleek skill mask (QB, WR, CB, S)
//   medium 3-bar athletic cage (RB, TE, LB, EDGE, classic FB)
//   heavy  4-bar full trench cage with center nose bar (OT, OG, C, NT, DT3, jumbo FB)
export function helmetMaskVariant(kind = "medium") {
  const bars = [];
  const R = 1.09;
  // Tuck the temple ends into the shell cheek while reaching back to the ear
  // so no side bar floats detached when viewed from behind.
  const at = (a, y, push) => {
    const tuck = Math.max(0, Math.abs(a) - 0.84) * 0.19;
    return [Math.sin(a) * R * (0.91 - tuck), y, Math.cos(a) * R * 1.02 + push * Math.max(0, Math.cos(a))];
  };
  if (kind === "open") {
    const rows = [[-0.18, 1.28, 0.02], [-0.54, 1.08, 0.08]];
    for (const [y, half, push] of rows) {
      const pts = [];
      for (let i = 0; i <= 10; i++) pts.push(at(-half + (2 * half * i) / 10, y, push));
      bars.push(arcTube(pts, 0.052, 10));
    }
    for (const x of [-0.36, 0.36]) bars.push(arcTube([[x, -0.18, 1.05], [x, -0.54, 1.11]], 0.048, 2));
    for (const side of [-1, 1]) bars.push(arcTube([at(side * 1.28, -0.02, 0), ...rows.map(([y, half, push]) => at(side * half, y, push))], 0.048, 2));
    return mirrored(mergeGeoms(bars));
  }
  if (kind === "heavy") {
    const rows = [[0.06, 1.32, 0], [-0.18, 1.3, 0.04], [-0.42, 1.22, 0.08], [-0.66, 1.02, 0.11]];
    for (const [y, half, push] of rows) {
      const pts = [];
      for (let i = 0; i <= 10; i++) pts.push(at(-half + (2 * half * i) / 10, y, push));
      bars.push(arcTube(pts, 0.056, 10));
    }
    for (const [x, z0, z1, yTop] of [[0, 1.12, 1.19, 0.06], [-0.32, 1.07, 1.13, 0.06], [0.32, 1.07, 1.13, 0.06], [-0.62, 0.91, 0.95, -0.18], [0.62, 0.91, 0.95, -0.18]]) {
      bars.push(arcTube([[x, yTop, z0], [x * 1.02, -0.34, z1], [x, -0.66, z1]], 0.05, 2));
    }
    for (const side of [-1, 1]) bars.push(arcTube(rows.map(([y, half, push]) => at(side * half, y, push)), 0.052, 3));
    return mirrored(mergeGeoms(bars));
  }
  // Medium 3-bar athletic cage.
  const rows = [[-0.02, 1.32, 0], [-0.34, 1.26, 0.06], [-0.64, 1.02, 0.1]];
  for (const [y, half, push] of rows) {
    const pts = [];
    for (let i = 0; i <= 10; i++) pts.push(at(-half + (2 * half * i) / 10, y, push));
    bars.push(arcTube(pts, 0.055, 10));
  }
  for (const x of [-0.3, 0.3]) bars.push(arcTube([[x, -0.02, 1.06], [x * 1.02, -0.34, 1.12], [x, -0.64, 1.12]], 0.05, 2));
  for (const side of [-1, 1]) bars.push(arcTube(rows.map(([y, half, push]) => at(side * half, y, push)), 0.05, 2));
  return mirrored(mergeGeoms(bars));
}

// Hard chin cup and 4-point snap straps running up to the shell sides (head space).
export function helmetChinstrap() {
  const parts = [];
  const cupPts = [];
  for (let i = 0; i <= 6; i++) {
    const a = -0.50 + (1.0 * i) / 6;
    cupPts.push([Math.sin(a) * 0.68, -0.78 - Math.cos(a) * 0.03, Math.cos(a) * 0.78]);
  }
  parts.push(arcTube(cupPts, 0.088, 6, 5));
  for (const side of [-1, 1]) {
    parts.push(
      arcTube(
        [
          [side * 0.32, -0.77, 0.7],
          [side * 0.72, -0.46, 0.64],
          [side * 0.94, -0.14, 0.4],
        ],
        0.034,
        4,
        4
      )
    );
    parts.push(
      arcTube(
        [
          [side * 0.32, -0.81, 0.66],
          [side * 0.7, -0.7, 0.54],
          [side * 0.93, -0.55, 0.32],
        ],
        0.032,
        4,
        4
      )
    );
  }
  return mirrored(mergeGeoms(parts));
}

// Curved clear polycarbonate eye shield (head space).
export function helmetVisor() {
  const segU = 10;
  const segV = 3;
  const pos = [];
  const nor = [];
  const idx = [];
  const half = 0.86;
  const y0 = -0.15;
  const y1 = 0.25;
  const R = 1.03;
  for (let v = 0; v <= segV; v++) {
    const tv = v / segV;
    const y = y0 + (y1 - y0) * tv;
    const r = R * (1.01 - tv * 0.03);
    for (let u = 0; u <= segU; u++) {
      const a = -half + (2 * half * u) / segU;
      const sx = Math.sin(a);
      const cz = Math.cos(a);
      pos.push(sx * r * 0.94, y, cz * r * 1.04);
      const nl = Math.hypot(sx, 0, cz) || 1;
      nor.push(sx / nl, 0, cz / nl);
    }
  }
  for (let v = 0; v < segV; v++) {
    for (let u = 0; u < segU; u++) {
      const a = v * (segU + 1) + u;
      const b = a + 1;
      const c = a + segU + 1;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const shield = new THREE.BufferGeometry();
  shield.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  shield.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  shield.setIndex(idx);
  return mirrored(shield);
}

// Hair spilling out beneath the rear helmet nape rim (head space).
export function helmetHair(style = "dreads") {
  const strands = [];
  const isDreads = style === "dreads";
  const count = isDreads ? 9 : 7;
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0 : (i / (count - 1)) * 2 - 1;
    const a = t * (isDreads ? 0.68 : 0.62);
    const x0 = Math.sin(a) * 0.84;
    const z0 = -Math.cos(a) * 0.96;
    const alt = ((i * 7 + 3) % 5) / 4;
    const drop = isDreads ? 1.06 + alt * 0.42 - Math.abs(t) * 0.14 : 0.38 + alt * 0.18 - Math.abs(t) * 0.08;
    const out = isDreads ? 0.3 + (1 - Math.abs(t)) * 0.12 : 0.18;
    const sway = (i % 2 ? 1 : -1) * 0.06;
    const pts = [
      [x0 * 0.94, -0.66, z0 * 0.94],
      [x0 * 1.05 + sway * 0.5, -0.68 - drop * 0.45, z0 - out * 0.65],
      [x0 * 1.12 + sway, -0.70 - drop, z0 - out],
    ];
    strands.push(arcTube(pts, isDreads ? 0.105 : 0.12, 4, 4));
  }
  return mirrored(mergeGeoms(strands));
}

// Pleated hanging NFL towel (right-handed, yards): top at y = 0, hanging to -0.34.
export function towelGeom() {
  const segX = 6;
  const segY = 5;
  const pos = [];
  const idx = [];
  const thick = 0.008;
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    for (let j = 0; j <= segY; j++) {
      const v = j / segY;
      const y = -v * 0.34;
      const halfW = 0.048 + v * 0.015;
      const drape = v * v * 0.014;
      for (let i = 0; i <= segX; i++) {
        const u = i / segX;
        const x = (u * 2 - 1) * halfW;
        const pleat = Math.sin(u * Math.PI * 3) * 0.006 * (0.4 + 0.6 * v);
        const z = drape + pleat + side * thick;
        pos.push(x, y, z);
      }
    }
    for (let j = 0; j < segY; j++) {
      for (let i = 0; i < segX; i++) {
        const a = base + j * (segX + 1) + i;
        const b = a + 1;
        const c = a + segX + 1;
        const d = c + 1;
        if (side > 0) idx.push(a, c, b, b, c, d);
        else idx.push(a, b, c, b, d, c);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Half of a hinged lineman knee brace: one cuff and the two struts that run
// from it to the hinges at the knee. The knee joint is at the origin, y runs
// along the limb away from it, +z is the front of the knee and ±x its sides.
// Each brace is this piece twice, once up the thigh and once down the shin,
// so both cuffs stay on their own limb however far the knee bends. Sized
// for a leg of the model's own build.
const BRACE = { wide: 0.084, deep: 0.1, at: 0.1 };
export function kneeBraceGeom() {
  const parts = [];
  const { wide, deep, at } = BRACE;
  for (const [yc, grow, tube, span] of [[at, 1, 0.011, 2.2]]) {
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      const a = -span + (2 * span * i) / 8;
      pts.push([Math.sin(a) * wide * grow, yc, Math.cos(a) * deep * grow]);
    }
    parts.push(arcTube(pts, tube, 8, 4));
  }
  for (const side of [-1, 1]) {
    parts.push(
      arcTube(
        [
          [side * wide * 1.02, at + 0.01, 0],
          [side * wide * 0.94, at * 0.5, 0],
          [side * wide * 0.88, 0, 0],
        ],
        0.009,
        2,
        4
      )
    );
    const disc = new THREE.CylinderGeometry(0.017, 0.017, 0.012, 8);
    disc.rotateZ(Math.PI / 2);
    disc.translate(side * wide * 0.9, 0, 0);
    parts.push(disc);
  }
  return mergeGeoms(parts);
}

// Curved hard-shell exposed lower-back plate peeking below rear jersey hem.
export function backPlateGeom() {
  const segX = 6;
  const segY = 3;
  const pos = [];
  const idx = [];
  const halfW = 0.115;
  const halfH = 0.054;
  const thick = 0.009;
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    for (let j = 0; j <= segY; j++) {
      const v = (j / segY) * 2 - 1;
      const y = v * halfH;
      for (let i = 0; i <= segX; i++) {
        const u = (i / segX) * 2 - 1;
        const x = u * halfW * (1 - 0.08 * v * v);
        const curve = -u * u * 0.028;
        const rib = side > 0 ? Math.cos(u * Math.PI * 2.5) * 0.003 : 0;
        const z = curve + rib + side * thick;
        pos.push(x, y, z);
      }
    }
    for (let j = 0; j < segY; j++) {
      for (let i = 0; i < segX; i++) {
        const a = base + j * (segX + 1) + i;
        const b = a + 1;
        const c = a + segX + 1;
        const d = c + 1;
        if (side > 0) idx.push(a, b, c, b, d, c);
        else idx.push(a, c, b, b, c, d);
      }
    }
  }
  const stride = (segX + 1) * (segY + 1);
  const stitch = (ring) => {
    for (let k = 0; k < ring.length - 1; k++) {
      const a = ring[k], b = ring[k + 1];
      idx.push(a, b, a + stride, b, b + stride, a + stride);
    }
  };
  const top = [], bot = [], left = [], right = [];
  for (let i = 0; i <= segX; i++) {
    bot.push(i);
    top.push(segY * (segX + 1) + (segX - i));
  }
  for (let j = 0; j <= segY; j++) {
    right.push(j * (segX + 1) + segX);
    left.push((segY - j) * (segX + 1));
  }
  stitch(bot);
  stitch(right);
  stitch(top);
  stitch(left);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Quarterback's play-call wristband wrapping the left forearm (y along forearm).
export function wristbandGeom() {
  const cuff = new THREE.CylinderGeometry(0.048, 0.044, 0.088, 10, 1, false);
  const windowPad = new THREE.BoxGeometry(0.048, 0.068, 0.012);
  windowPad.translate(0, 0, 0.044);
  return mergeGeoms([cuff, windowPad]);
}

// Cold-weather QB waist hand-warmer muff (horizontal cylinder across front belt).
export function handWarmerGeom() {
  const muff = new THREE.CylinderGeometry(0.048, 0.048, 0.22, 10, 1, false);
  muff.rotateZ(Math.PI / 2);
  return muff;
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function setBasis(m, x, y, z, sx, sy, sz, px, py, pz) {
  const e = m.elements;
  e[0] = x[0] * sx; e[1] = x[1] * sx; e[2] = x[2] * sx; e[3] = 0;
  e[4] = y[0] * sy; e[5] = y[1] * sy; e[6] = y[2] * sy; e[7] = 0;
  e[8] = z[0] * sz; e[9] = z[1] * sz; e[10] = z[2] * sz; e[11] = 0;
  e[12] = px; e[13] = py; e[14] = pz; e[15] = 1;
  return m;
}

// Shared instanced gear manager used by both skinned.js and bodies.js.
// Lives inside its own child Group ("gear") so direct-child helmet invariants
// on the parent group stay unchanged.
export function createGearLayer({ cap = 22, shadows = false, materials = {} }) {
  const group = new THREE.Group();
  group.name = "gear";
  const fallback = materials.gear || materials.stripe || materials.mask || new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 });
  const maskMat = materials.mask || fallback;
  const clothMat = materials.cloth || fallback;
  const braceMat = materials.brace || materials.mask || fallback;
  const hairMat = materials.hair || clothMat;
  const visorMat =
    materials.visor ||
    new THREE.MeshStandardMaterial({ color: "#d8ebff", transparent: true, opacity: 0.28, roughness: 0.08, metalness: 0.22, depthWrite: false, side: THREE.DoubleSide });

  const mk = (geo, mat, n, shadow = false) => {
    const m = new THREE.InstancedMesh(geo, mat, n);
    m.frustumCulled = false;
    m.castShadow = !!shadow;
    m.count = 0;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(m);
    return m;
  };
  const parts = {
    maskOpen: mk(helmetMaskVariant("open"), maskMat, cap, shadows),
    maskMed: mk(helmetMaskVariant("medium"), maskMat, cap, shadows),
    maskHeavy: mk(helmetMaskVariant("heavy"), maskMat, cap, shadows),
    visor: mk(helmetVisor(), visorMat, cap, false),
    hairDreads: mk(helmetHair("dreads"), hairMat, cap, shadows),
    hairTuft: mk(helmetHair("tuft"), hairMat, cap, shadows),
    towel: mk(towelGeom(), clothMat, cap, shadows),
    brace: mk(kneeBraceGeom(), braceMat, cap * 4, false),
    backPlate: mk(backPlateGeom(), fallback, cap, false),
    wristband: mk(wristbandGeom(), clothMat, cap, false),
    handWarmer: mk(handWarmerGeom(), clothMat, cap, false),
  };
  const all = Object.values(parts);
  const M = new THREE.Matrix4();
  const C = new THREE.Color();
  const counts = {};

  const push = (key, mat4, color) => {
    const m = parts[key];
    const i = counts[key];
    if (i >= m.instanceMatrix.count) return;
    m.setMatrixAt(i, mat4);
    if (color) m.setColorAt(i, C.set(color));
    counts[key] = i + 1;
  };

  return {
    group,
    parts,
    begin() {
      for (const k of Object.keys(parts)) counts[k] = 0;
    },
    add({ p, b, uni, gear, k, head, pelvis, spine, hipRight, knees, leftArm, headless, bare }) {
      if (!gear) return;
      // Head gear (skipped on headless camera player or bare/capped sideline).
      if (head && !headless && !bare) {
        const { rt, u2, fw, hc, hr } = head;
        setBasis(M, rt, u2, fw, hr, hr, hr, hc[0], hc[1], hc[2]);
        const mkKey = gear.mask === "open" ? "maskOpen" : gear.mask === "heavy" ? "maskHeavy" : "maskMed";
        push(mkKey, M, uni.mask);
        if (gear.visor) push("visor", M, "#dcecff");
        if (gear.hair) push(gear.hair.style === "dreads" ? "hairDreads" : "hairTuft", M, gear.hair.color);
      }

      // Pelvis-anchored gear: towels, exposed back plates, cold QB hand warmer.
      const tFwd = norm(cross(spine, hipRight));
      const tBack = [-tFwd[0], -tFwd[1], -tFwd[2]];
      const belly = b.belly ?? 0;
      const belt = [pelvis[0] + spine[0] * 0.095 * k, pelvis[1] + spine[1] * 0.095 * k, pelvis[2] + spine[2] * 0.095 * k];
      const beltSide = (0.162 * (1 + (b.w - 1) * 0.65) * (1 + belly * 0.30) + 0.016) * k;
      const beltFront = (0.115 * (1 + (b.d - 1) * 0.55) * (1 + belly * 0.38) + 0.016) * k;
      const beltBack = (0.132 * (1 + (b.d - 1) * 0.55) * (1 + belly * 0.16) + 0.016) * k;

      if (gear.towel) {
        let out = tBack;
        let dist = beltBack;
        if (gear.towel.spot === "front") { out = tFwd; dist = beltFront; }
        else if (gear.towel.spot === "left") { out = [-hipRight[0], -hipRight[1], -hipRight[2]]; dist = beltSide; }
        else if (gear.towel.spot === "right") { out = hipRight; dist = beltSide; }
        const at = [belt[0] + out[0] * dist, belt[1] + out[1] * dist, belt[2] + out[2] * dist];
        const vx = p.vx || 0;
        const vy = p.vy || 0;
        const tUp = norm([-vx * 0.032 - out[0] * 0.16, -vy * 0.032 - out[1] * 0.16, 1]);
        const d0 = dot(out, tUp);
        const tZ = norm([out[0] - tUp[0] * d0, out[1] - tUp[1] * d0, out[2] - tUp[2] * d0]);
        const tX = norm(cross(tUp, tZ));
        setBasis(M, tX, tUp, tZ, k, k, k, at[0], at[1], at[2]);
        push("towel", M, gear.towel.color);
      }

      if (gear.backPlate) {
        const at = [pelvis[0] + spine[0] * 0.055 * k + tBack[0] * (beltBack + 0.004 * k), pelvis[1] + spine[1] * 0.055 * k + tBack[1] * (beltBack + 0.004 * k), pelvis[2] + spine[2] * 0.055 * k + tBack[2] * (beltBack + 0.004 * k)];
        const bX = norm(cross(spine, tBack));
        const sx = k * (0.9 + b.w * 0.1);
        setBasis(M, bX, spine, tBack, sx, k, k, at[0], at[1], at[2]);
        push("backPlate", M, gear.backPlate.color);
      }

      if (gear.handWarmer) {
        const at = [pelvis[0] + spine[0] * 0.06 * k + tFwd[0] * (beltFront + 0.034 * k), pelvis[1] + spine[1] * 0.06 * k + tFwd[1] * (beltFront + 0.034 * k), pelvis[2] + spine[2] * 0.06 * k + tFwd[2] * (beltFront + 0.034 * k)];
        const hX = norm(cross(spine, tFwd));
        setBasis(M, hX, spine, tFwd, k, k, k, at[0], at[1], at[2]);
        push("handWarmer", M, gear.handWarmer.color);
      }

      // Hinged knee braces on knees[0] (left) and knees[1] (right): a cuff
      // up the thigh and one down the shin, each along its own bone and
      // sized as that leg is built.
      if (knees && gear.braces) {
        const thigh = b.thigh ?? b.limb;
        const tW = k * (1 + (thigh - 1) * 0.78);
        const tD = k * (1 + (thigh - 1) * 0.64);
        const cS = k * 0.82 * (1 + (0.5 * b.limb + 0.5 * thigh - 1) * 0.72);
        for (let s = 0; s < 2; s++) {
          if (!gear.braces[s]) continue;
          const { hip, knee, ankle } = knees[s];
          const uShin = norm([ankle[0] - knee[0], ankle[1] - knee[1], ankle[2] - knee[2]]);
          const uThigh = norm([hip[0] - knee[0], hip[1] - knee[1], hip[2] - knee[2]]);
          const bendHint = [knee[0] - (hip[0] + ankle[0]) * 0.5, knee[1] - (hip[1] + ankle[1]) * 0.5, knee[2] - (hip[2] + ankle[2]) * 0.5];
          const bent = Math.min(1, Math.hypot(...bendHint) / (0.08 * k));
          const bh = norm(bendHint);
          const hint = norm([tFwd[0] + (bh[0] - tFwd[0]) * bent, tFwd[1] + (bh[1] - tFwd[1]) * bent, tFwd[2] + (bh[2] - tFwd[2]) * bent]);
          // (The calf sits behind the shin's bone: that cuff is set back
          // from it, the hinge staying at the knee.)
          for (const [axis, sw, sd, back] of [[uThigh, tW, tD * 1.06, -0.06], [uShin, cS, cS, 0.3 * cS / k]]) {
            const dp = dot(hint, axis);
            const bZ = norm([hint[0] - axis[0] * dp, hint[1] - axis[1] * dp, hint[2] - axis[2] * dp]);
            const bX = norm(cross(axis, bZ));
            const y = [axis[0] - bZ[0] * back, axis[1] - bZ[1] * back, axis[2] - bZ[2] * back];
            setBasis(M, bX, y, bZ, sw, k, sd, knee[0], knee[1], knee[2]);
            push("brace", M, "#1d2026");
          }
        }
      }

      // QB play-call wristband on non-throwing (left) forearm.
      if (leftArm && gear.wristband) {
        const { elbow, wrist } = leftArm;
        const at = [elbow[0] + (wrist[0] - elbow[0]) * 0.6, elbow[1] + (wrist[1] - elbow[1]) * 0.6, elbow[2] + (wrist[2] - elbow[2]) * 0.6];
        const wY = norm([wrist[0] - elbow[0], wrist[1] - elbow[1], wrist[2] - elbow[2]]);
        const dp = dot(spine, wY);
        let zRaw = [spine[0] - wY[0] * dp, spine[1] - wY[1] * dp, spine[2] - wY[2] * dp];
        if (Math.hypot(...zRaw) < 0.05) zRaw = [tFwd[0] - wY[0] * dot(tFwd, wY), tFwd[1] - wY[1] * dot(tFwd, wY), tFwd[2] - wY[2] * dot(tFwd, wY)];
        const wZ = norm(zRaw);
        const wX = norm(cross(wY, wZ));
        const rW = k * (0.84 + 0.24 * b.limb);
        setBasis(M, wX, wY, wZ, rW, k, rW, at[0], at[1], at[2]);
        push("wristband", M, gear.wristband.color);
      }
    },
    end() {
      for (const [k, m] of Object.entries(parts)) {
        m.count = counts[k];
        m.visible = counts[k] > 0;
        if (m.count > 0) {
          m.instanceMatrix.needsUpdate = true;
          if (m.instanceColor) m.instanceColor.needsUpdate = true;
        }
      }
      group.visible = all.some((m) => m.count > 0);
    },
  };
}
