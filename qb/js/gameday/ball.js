import * as THREE from "./vendor/three.module.min.js";
import { GRAVITY } from "../sim/field.js";
import { FORMATIONS } from "../sim/offense.js";
import { ballHeightAt } from "../sim/ball.js";
import { isFlip, deadBall, releaseLag, drawnFlight, catchEased, ballHolder } from "./motion.js";

// The football: a pointed prolate spheroid, 11 inches long, with laces and a
// white stripe on the two panels beside them. In the air it flies nose first
// along its arc and turns about its long axis, a spiral with a little wobble
// off the quarterback's hand that settles as it goes.

const LENGTH = 0.31;
// How long the ball takes to be clear of the hand that threw it (seconds).
const LEAVES = 0.05;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => t * t * (3 - 2 * t);

// The snap from the center's hands to the quarterback's: a shotgun snap flies
// back over a short third of a second, pistol a beat quicker, under center a
// brief upward exchange into the hands right behind him.
export const SNAP_TIME = { gun: 0.3, pistol: 0.25, center: 0.14 };
const BALL_GROUND_Z = 0.11;
const BALL_SET_Z = 0.15;

export function snapDuration(state) {
  const qb = state && state.formation && FORMATIONS[state.formation] ? FORMATIONS[state.formation].qb : null;
  if (qb && SNAP_TIME[qb]) return SNAP_TIME[qb];
  const under = state && state.qb && Number.isFinite(state.los) && state.qb.y > state.los - 2.2;
  return under ? SNAP_TIME.center : SNAP_TIME.gun;
}

// Where the ball rests on the turf before the snap: spotted at the line while
// the team huddles or walks up, then under the center's hands once he is set.
export function centerSpot(state, center, huddle = false) {
  if (!huddle && center && center.hands && center.hands[0] && center.hands[1]) {
    const mx = (center.hands[0][0] + center.hands[1][0]) * 0.5;
    const my = (center.hands[0][1] + center.hands[1][1]) * 0.5;
    if (Math.hypot(mx - state.ballX, my - state.los) < 0.7) {
      // Keep the spotted ball centered over the hash rather than drifting left
      // toward the center's off-hand resting on his thigh.
      const x = clamp(mx, state.ballX - 0.05, state.ballX + 0.05);
      return { x, y: my, z: BALL_SET_Z, spotted: false };
    }
  }
  return { x: state.ballX, y: state.los, z: BALL_GROUND_Z, spotted: true };
}

// Pure geometry of the ball before the snap and during the snap flight.
// Returns null once the snap has reached the quarterback's hands (or when the
// ball is already thrown, handed off, carried by someone else, or dead).
export function snapBall(state, from, to, lead = 0, { huddle = false, qbHeld = true } = {}) {
  if (!state || !state.ball) return null;
  const T = snapDuration(state);
  const under = T <= SNAP_TIME.center;
  const unsnappedDead = state.phase === "dead" && state.ball.state === "held" && ((state.result && state.result.kind === "delay") || (state.t || 0) <= 0);
  if (state.phase === "presnap" || unsnappedDead) {
    const p = unsnappedDead
      ? { x: from ? from.x : state.ballX, y: from ? from.y : state.los, z: BALL_GROUND_Z, spotted: true }
      : from || { x: state.ballX, y: state.los, z: huddle ? BALL_GROUND_Z : BALL_SET_Z, spotted: huddle };
    return { kind: p.spotted || huddle ? "spot" : "set", x: p.x, y: p.y, z: p.z, k: 0, el: 0, T, under };
  }
  if (state.phase === "live" && state.ball.state === "held" && !state.carrier && qbHeld && to) {
    const el = Math.max(0, (state.t || 0) + lead);
    if (el < T) {
      const sx = from ? from.x : state.ballX;
      const sy = from ? from.y : state.los - 0.055;
      const sz = from ? from.z : BALL_SET_Z;
      const k = el / T;
      const arc = under ? 0.08 : 0.24;
      // Shotgun/pistol snaps fly straight down the center line to the QB's
      // midline instead of curving sideways into the guard while the QB's
      // dropback pose swings his hands off center, easing into his catch hands
      // over the final fifth of the flight.
      const midX = !under && state.qb && Number.isFinite(state.qb.x) ? state.qb.x : to[0];
      const endBlend = under ? 1 : smooth(clamp((k - 0.78) / 0.22, 0, 1));
      const tx = midX + (to[0] - midX) * endBlend;
      const x = sx + (tx - sx) * k;
      const y = sy + (to[1] - sy) * k;
      const z = sz + (to[2] - sz) * k + arc * 4 * k * (1 - k);
      const vx = (tx - sx) / T;
      const vy = (to[1] - sy) / T;
      const vz = (to[2] - sz + arc * 4 * (1 - 2 * k)) / T;
      return { kind: "snap", x, y, z, vx, vy, vz, k, el, T, under };
    }
  }
  return null;
}

// How each kind of throw reads in the air, as in the 2D look: a bullet is a
// tight, fast spiral with a long white streak; a touch throw turns slower;
// a lob hangs, turns slowest, never quite stops wobbling and leaves a
// shorter, warmer streak. spin: turns a second; wobble: how far the nose is
// off line out of the hand (radians); hang: the wobble that stays; streak:
// its length for the ball's speed; tint and alpha: its color.
const FLIGHT = {
  bullet: { spin: 11, wobble: 0.1, hang: 0, streak: 0.095, tint: 0xffffff, alpha: 0.44 },
  touch: { spin: 8.5, wobble: 0.17, hang: 0.02, streak: 0.085, tint: 0xfff0c8, alpha: 0.38 },
  lob: { spin: 6, wobble: 0.26, hang: 0.06, streak: 0.07, tint: 0xffd696, alpha: 0.32 },
};
const SPIN = FLIGHT.touch.spin; // a flip, and a ball coming down after a miss

function geometry() {
  const pts = [];
  const n = 18;
  for (let i = 0; i <= n; i++) {
    const y = -0.5 + i / n;
    const r = 0.305 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(y) * 2, 2.15)), 0.62);
    pts.push(new THREE.Vector2(Math.max(0.0001, r), y));
  }
  return new THREE.LatheGeometry(pts, 20);
}

function texture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = "#6a3418";
  g.fillRect(0, 0, 256, 256);
  let seed = 99;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = rnd() < 0.5 ? "rgba(0,0,0,0.10)" : "rgba(255,200,150,0.07)";
    g.fillRect(rnd() * 256, rnd() * 256, 2, 2);
  }
  g.fillStyle = "rgba(30,12,4,0.5)";
  for (const u of [0, 64, 128, 192]) g.fillRect(u - 1, 0, 2, 256);
  // Stripes only half way around, so they flash as the ball turns.
  g.fillStyle = "#f3efe6";
  g.fillRect(64, 44, 128, 13);
  g.fillRect(64, 199, 128, 13);
  g.fillRect(125, 92, 6, 72);
  for (let i = 0; i < 8; i++) g.fillRect(116, 95 + i * 9, 24, 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

export function softDisc(size = 64, inner = 0) {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  const grd = g.createRadialGradient(size / 2, size / 2, size * inner * 0.5, size / 2, size / 2, size / 2);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// The trail behind a thrown ball: fullest where it leaves the ball's tail
// (u = 1), narrowing and fading away behind it (u = 0).
function taper() {
  const W = 64;
  const H = 16;
  const data = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const u = (i + 0.5) / W;
      const across = Math.abs((j + 0.5) / H - 0.5) * 2;
      const half = 0.12 + 0.88 * Math.pow(u, 0.8);
      const edge = 1 - smooth(clamp((across / half - 0.25) / 0.75, 0, 1));
      const a = edge * Math.pow(u, 1.5);
      const o = (j * W + i) * 4;
      data[o] = data[o + 1] = data[o + 2] = 255;
      data[o + 3] = Math.round(a * 255);
    }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// Caught or handed off, the ball comes from where it was drawn into the
// hands over this long (seconds of the play), its size and angle with it.
const SETTLE = 0.16;
// From the passer's own eyes: how long the ball takes to join its arc
// (seconds), and the distances (yards) over which it grows to full size.
const EYES_LEAVE = 0.14;
const EYES_GROW = [1.2, 7];

// `material(opts)` makes a lit material that takes part in the vision fog.
export function createBall(material) {
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(geometry(), material({ map: texture(), roughness: 0.5, emissive: 0x3a1c0c, emissiveIntensity: 0.55 }));
  mesh.castShadow = true;
  group.add(mesh);
  const streakGeo = new THREE.PlaneGeometry(1, 1);
  streakGeo.translate(-0.5, 0, 0);
  const streak = new THREE.Mesh(streakGeo, new THREE.MeshBasicMaterial({ map: taper(), transparent: true, opacity: 0.4, depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide }));
  const along = new THREE.Vector3();
  // How it was last drawn, and what is left to settle after a change of hands.
  const last = { on: false, state: "", who: null, play: null, clock: 0, x: 0, y: 0, z: 0, s: 0, q: new THREE.Quaternion(), end: null };
  const settle = { on: false, at: 0, over: SETTLE, dx: 0, dy: 0, dz: 0, s: 0, q: new THREE.Quaternion() };
  // Whether the ball now in the air left the hands of the man the camera is in.
  let fromEyes = false;
  let heldSize = 0;
  streak.renderOrder = 6;
  streak.matrixAutoUpdate = false;
  group.add(streak);
  const v = new THREE.Vector3();
  const side = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const toCam = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const m = new THREE.Matrix4();
  const tailWrap = { ball: null, result: { why: "" }, t: 0 };
  return {
    group,
    // state: the sim state; held: [x, y, z] of the ball in a carrier's hands
    // (or null); scale: how far beyond true size it is drawn; lead: seconds
    // past the simulation's last tick to draw it at; deadFor: seconds since
    // the whistle, for a ball that fell incomplete; hand: [x, y, z] of the
    // hand that threw it, while it is in the air (it leaves that hand a
    // moment after the simulation releases it: see releaseLag); snap: optional
    // { from, huddle, qbHeld, inEyes } so the ball sits at the line under the
    // center's hands before the snap and flies back to the quarterback on it.
    update(state, held, scale, camera, facing, lead = 0, deadFor = 0, hand = null, snap = null) {
      const b = state.ball;
      streak.visible = false;
      let x;
      let y;
      let z;
      let flying = false;
      let down = null;
      const tail = state.incompleteTail || null;
      let tailSince = 0;
      const inEyes = !!(snap && snap.inEyes);
      const clock = (state.t || 0) + (state.phase === "dead" ? (snap && snap.replay ? lead : deadFor || 0) : lead);
      const play = state.offense || state;
      const fresh = !last.on || last.play !== play || clock < last.clock - 1e-4 || clock - last.clock > 0.25 || state.phase === "presnap";
      if (fresh) settle.on = false;
      if (b.state !== "air") {
        if (b.state === "held") fromEyes = inEyes;
      } else if (last.play !== play) fromEyes = false;
      // (A cut to another camera between the hold and the throw.)
      const eyesThrow = fromEyes && !!b.from && Math.hypot(camera.position.x - b.from.x, camera.position.y - b.from.y) < 4;
      const sn = snap ? snapBall(state, snap.from, held, lead, { huddle: !!snap.huddle, qbHeld: snap.qbHeld !== false }) : null;
      // How far along its flight it is drawn, and how much of the way from
      // his hand to there it has come.
      let el = 0;
      let out = 1;
      // A flip (the shovel) is pushed from the hip, not thrown: no spiral
      // and no streak behind it.
      const flip = b.state === "air" && isFlip(state);
      if (sn) {
        x = sn.x;
        y = sn.y;
        z = sn.z;
      } else if (b.state === "dead") {
        if (tail) {
          tailSince = tail.active
            ? Math.max(0, tail.elapsed + lead)
            : snap && snap.replay
              ? Math.max(0, (state.t ?? tail.missTapeT) + lead - tail.missTapeT)
              : tail.duration + Math.max(0, deadFor);
          tailWrap.ball = tail;
          tailWrap.result.why = tail.why || "";
          tailWrap.t = tail.missT;
          down = deadBall(tailWrap, tailSince);
          x = down.x;
          y = down.y;
          z = Math.max(0.12, down.z);
        } else {
          down = deadBall(state, deadFor);
          x = down.x;
          y = down.y;
          z = down.z;
        }
      } else if (b.state === "air") {
        x = b.x;
        y = b.y;
        z = Math.max(0.12, b.z || 0);
        flying = !!b.T;
        if (flying) {
          const since = Math.min(state.t - b.releaseT + lead, b.T);
          el = since;
          if (hand && !flip) {
            // Out of his hand a moment late, then along the same arc.
            el = drawnFlight(b, since);
            const leaves = eyesThrow ? Math.min(EYES_LEAVE, 0.3 * (b.T - releaseLag(b))) : LEAVES;
            out = smooth(clamp((since - releaseLag(b)) / leaves, 0, 1));
          }
          const k = el / b.T;
          x = b.from.x + (b.target.x - b.from.x) * k;
          y = b.from.y + (b.target.y - b.from.y) * k;
          z = Math.max(0.12, ballHeightAt(b, el));
          if (out < 1) {
            x = hand[0] + (x - hand[0]) * out;
            y = hand[1] + (y - hand[1]) * out;
            z = hand[2] + (z - hand[2]) * out;
          }
        }
      } else if (held) {
        [x, y, z] = held;
        if (inEyes) z -= 0.025;
        // (The scene holds it off his hands while his body eases onto the
        // catch; it rides in them instead, and settles there below.)
        const eased = b.state === "carried" ? catchEased(state) : null;
        if (eased && eased.id === state.carrier) {
          x += eased.dx;
          y += eased.dy;
        }
      }
      const deadInEyes = inEyes && state.phase === "dead" && state.result && (state.result.kind === "sack" || state.result.kind === "scramble");
      const hide = x === undefined || deadInEyes || (b.state === "dead" && state.result && state.result.kind !== "incomplete");
      group.visible = !hide;
      if (hide) {
        last.on = false;
        settle.on = false;
        return null;
      }
      // (In a hand it is drawn smaller than in the air, and grows as it
      // leaves; a snap enters the hands smoothly from full size.)
      const heldK = inEyes ? 0.6 : 0.72;
      const snapK = sn ? (sn.kind === "snap" ? 1 - (1 - heldK) * smooth(clamp((sn.k - 0.75) / 0.25, 0, 1)) : 1) : 1;
      let s = LENGTH * scale * (sn ? snapK : down ? 1 : flying ? 0.72 + 0.28 * out : heldK);
      if (flying && eyesThrow && hand && !flip && heldSize > 0) {
        // Near true size leaving his hand, growing as it gets away from him.
        const away = Math.hypot(x - camera.position.x, y - camera.position.y, z - camera.position.z);
        const full = Math.max(heldSize, LENGTH * scale);
        s = heldSize + (full - heldSize) * smooth(clamp((away - EYES_GROW[0]) / (EYES_GROW[1] - EYES_GROW[0]), 0, 1));
      }
      const who = !sn && !down && !flying && b.state !== "air" ? (state.byId ? ballHolder(state) : null) : null;
      const whoId = who ? who.id : null;
      if (!fresh && b.state === "carried" && whoId && (last.state === "air" || last.state === "held" || (last.who && last.who !== whoId))) {
        const from = (state.catchKind !== "int" && last.end) || [last.x, last.y, last.z];
        Object.assign(settle, { on: true, at: clock, dx: from[0] - x, dy: from[1] - y, dz: from[2] - z, s: last.s });
        settle.over = clamp(Math.hypot(settle.dx, settle.dy, settle.dz) / 6, SETTLE, 0.28);
        settle.q.copy(last.q);
      }
      let left = 0;
      if (settle.on) {
        left = b.state === "carried" ? 1 - smooth(clamp((clock - settle.at) / settle.over, 0, 1)) : 0;
        if (left <= 0) settle.on = false;
        else {
          x += settle.dx * left;
          y += settle.dy * left;
          z += settle.dz * left;
          s += (settle.s - s) * left;
        }
      }
      if (!flying && inEyes) heldSize = s;
      mesh.scale.setScalar(s);
      mesh.position.set(x, y, z);
      if (sn && sn.kind === "spot") {
        v.set(0, 1, 0);
        q.setFromUnitVectors(up, v);
        mesh.quaternion.copy(q);
        mesh.rotateY(Math.PI);
      } else if (sn && sn.kind === "set") {
        v.set(0, 0.94, -0.34).normalize();
        q.setFromUnitVectors(up, v);
        mesh.quaternion.copy(q);
        mesh.rotateY(Math.PI);
      } else if (sn && sn.kind === "snap") {
        v.set(sn.vx, sn.vy, sn.vz);
        if (v.lengthSq() < 1e-6) v.set(0, -1, 0);
        else v.normalize();
        q.setFromUnitVectors(up, v);
        mesh.quaternion.copy(q);
        if (!sn.under) {
          mesh.rotateX(0.07 * Math.sin(sn.el * Math.PI * 2 * 3.75));
          mesh.rotateZ(0.07 * Math.cos(sn.el * Math.PI * 2 * 3.75));
          mesh.rotateY(sn.el * Math.PI * 2 * 7.5);
        } else {
          mesh.rotateY(Math.PI);
        }
      } else if (down && down.loose) {
        // Loose: lying along the way it went, turning end over end until it
        // settles.
        v.set(Math.cos(down.dir), Math.sin(down.dir), 0);
        q.setFromUnitVectors(up, v);
        mesh.quaternion.copy(q);
        mesh.rotateX(down.tumble);
      } else if (down && b.T) {
        // Missed and still on its way down: nose first, as it flew.
        const fell = Math.min((tail ? tail.missT : state.t) - b.releaseT, b.T) + (tail ? tailSince : deadFor);
        v.set((b.target.x - b.from.x) / b.T, (b.target.y - b.from.y) / b.T, b.vz0 - GRAVITY * fell).normalize();
        q.setFromUnitVectors(up, v);
        mesh.quaternion.copy(q);
        mesh.rotateY(fell * Math.PI * 2 * SPIN);
      } else if (flying && flip) {
        // Nose a little up along the way it goes, turning over slowly.
        v.set(b.target.x - b.from.x, b.target.y - b.from.y, 0).normalize();
        v.z = 0.25;
        q.setFromUnitVectors(up, v.normalize());
        mesh.quaternion.copy(q);
        mesh.rotateY(el * Math.PI * 2 * SPIN * 0.3);
      } else if (flying) {
        const f = FLIGHT[b.type] || FLIGHT.bullet;
        v.set((b.target.x - b.from.x) / b.T, (b.target.y - b.from.y) / b.T, b.vz0 - GRAVITY * el);
        const speed = v.length();
        v.normalize();
        q.setFromUnitVectors(up, v);
        mesh.quaternion.copy(q);
        // A little wobble out of the hand that the spin settles.
        const wobble = f.wobble * Math.exp(-el * 3.2) + f.hang;
        mesh.rotateX(wobble * Math.sin(el * Math.PI * 2 * f.spin * 0.5));
        mesh.rotateZ(wobble * Math.cos(el * Math.PI * 2 * f.spin * 0.5));
        mesh.rotateY(el * Math.PI * 2 * f.spin);
        // Motion blur behind it, laid along the flight and turned to the camera.
        toCam.subVectors(camera.position, mesh.position).normalize();
        // (Seen end on, a flat trail is a smudge beside the ball.)
        const sideOn = smooth(clamp((Math.sqrt(Math.max(0, 1 - v.dot(toCam) ** 2)) - 0.12) / 0.3, 0, 1));
        side.crossVectors(v, toCam).normalize();
        nrm.crossVectors(v, side);
        const flown = Math.hypot(b.target.x - b.from.x, b.target.y - b.from.y) * (el / b.T);
        const len = Math.min(3.2, speed * f.streak, flown + 0.2) * out;
        streak.material.color.setHex(f.tint);
        streak.material.opacity = f.alpha * 1.15 * out * sideOn;
        m.makeBasis(along.copy(v).multiplyScalar(len), side.multiplyScalar(0.72 * s), nrm);
        // (Its head tucked in behind the ball's middle.)
        m.setPosition(x - v.x * 0.15 * s, y - v.y * 0.15 * s, z - v.z * 0.15 * s);
        streak.matrix.copy(m);
        streak.matrixWorldNeedsUpdate = true;
        streak.visible = out > 0.05 && sideOn > 0.02 && len > 0.01;
      } else {
        const f = Number.isFinite(facing) ? facing : Math.PI / 2;
        if (inEyes) {
          v.set(Math.cos(f) * 0.68 - Math.sin(f) * 0.56, Math.sin(f) * 0.68 + Math.cos(f) * 0.56, 0.42).normalize();
          q.setFromUnitVectors(up, v);
          mesh.quaternion.copy(q);
          mesh.rotateY(Math.PI);
        } else {
          v.set(Math.cos(f) * 0.5, Math.sin(f) * 0.5, 0.8).normalize();
          q.setFromUnitVectors(up, v);
          mesh.quaternion.copy(q);
        }
      }
      if (left > 0) mesh.quaternion.slerp(settle.q, left);
      Object.assign(last, { on: true, state: b.state, who: whoId, play, clock, x, y, z, s });
      last.q.copy(mesh.quaternion);
      // (Where a flight ends, for the catch that follows it.)
      last.end = null;
      if (flying && b.T - (state.t - b.releaseT) < 0.1) last.end = [b.target.x, b.target.y, Math.max(0.12, ballHeightAt(b, b.T))];
      return { x, y, z, flying, snapping: !!(sn && sn.kind === "snap") };
    },
  };
}
