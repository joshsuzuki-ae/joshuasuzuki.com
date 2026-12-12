import * as THREE from "./vendor/three.module.min.js";
import { GRAVITY } from "../sim/field.js";
import { ballHeightAt } from "../sim/ball.js";
import { isFlip, deadBall, releaseLag, drawnFlight } from "./motion.js";

// The football: a pointed prolate spheroid, 11 inches long, with laces and a
// white stripe on the two panels beside them. In the air it flies nose first
// along its arc and turns about its long axis, a spiral with a little wobble
// off the quarterback's hand that settles as it goes.

const LENGTH = 0.31;
// How long the ball takes to be clear of the hand that threw it (seconds).
const LEAVES = 0.05;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => t * t * (3 - 2 * t);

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

// `material(opts)` makes a lit material that takes part in the vision fog.
export function createBall(material) {
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(geometry(), material({ map: texture(), roughness: 0.5, emissive: 0x3a1c0c, emissiveIntensity: 0.55 }));
  mesh.castShadow = true;
  group.add(mesh);
  const streakGeo = new THREE.PlaneGeometry(1, 1);
  streakGeo.translate(-0.5, 0, 0);
  const streak = new THREE.Mesh(streakGeo, new THREE.MeshBasicMaterial({ map: softDisc(64, 0), transparent: true, opacity: 0.4, depthWrite: false, toneMapped: false, fog: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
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
  return {
    group,
    // state: the sim state; held: [x, y, z] of the ball in a carrier's hands
    // (or null); scale: how far beyond true size it is drawn; lead: seconds
    // past the simulation's last tick to draw it at; deadFor: seconds since
    // the whistle, for a ball that fell incomplete; hand: [x, y, z] of the
    // hand that threw it, while it is in the air (it leaves that hand a
    // moment after the simulation releases it: see releaseLag).
    update(state, held, scale, camera, facing, lead = 0, deadFor = 0, hand = null) {
      const b = state.ball;
      streak.visible = false;
      let x;
      let y;
      let z;
      let flying = false;
      let down = null;
      // How far along its flight it is drawn, and how much of the way from
      // his hand to there it has come.
      let el = 0;
      let out = 1;
      // A flip (the shovel) is pushed from the hip, not thrown: no spiral
      // and no streak behind it.
      const flip = b.state === "air" && isFlip(state);
      if (b.state === "dead") {
        down = deadBall(state, deadFor);
        x = down.x;
        y = down.y;
        z = down.z;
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
            out = smooth(clamp((since - releaseLag(b)) / LEAVES, 0, 1));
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
      } else if (held) [x, y, z] = held;
      const hide = x === undefined || (b.state === "dead" && state.result && state.result.kind !== "incomplete");
      group.visible = !hide;
      if (hide) return null;
      // (In a hand it is drawn smaller than in the air, and grows as it
      // leaves.)
      const s = LENGTH * scale * (down ? 1 : flying ? 0.72 + 0.28 * out : 0.72);
      mesh.scale.setScalar(s);
      mesh.position.set(x, y, z);
      if (down && down.loose) {
        // Loose: lying along the way it went, turning end over end until it
        // settles.
        v.set(Math.cos(down.dir), Math.sin(down.dir), 0);
        q.setFromUnitVectors(up, v);
        mesh.quaternion.copy(q);
        mesh.rotateX(down.tumble);
      } else if (down && b.T) {
        // Missed and still on its way down: nose first, as it flew.
        const fell = Math.min(state.t - b.releaseT, b.T) + deadFor;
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
        toCam.subVectors(camera.position, mesh.position);
        side.crossVectors(v, toCam).normalize();
        nrm.crossVectors(v, side);
        const len = Math.min(3.2, speed * f.streak) * out;
        streak.material.color.setHex(f.tint);
        streak.material.opacity = f.alpha * out;
        m.makeBasis(v.clone().multiplyScalar(len), side.multiplyScalar(1.1 * s), nrm);
        m.setPosition(x, y, z);
        streak.matrix.copy(m);
        streak.matrixWorldNeedsUpdate = true;
        streak.visible = out > 0.05;
      } else {
        const f = Number.isFinite(facing) ? facing : Math.PI / 2;
        v.set(Math.cos(f) * 0.5, Math.sin(f) * 0.5, 0.8).normalize();
        q.setFromUnitVectors(up, v);
        mesh.quaternion.copy(q);
      }
      return { x, y, z, flying };
    },
  };
}
