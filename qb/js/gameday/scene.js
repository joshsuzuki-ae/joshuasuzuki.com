import * as THREE from "./vendor/three.module.min.js";
import { FIELD_WIDTH, CENTER_X } from "../sim/field.js";
import { DT, predictRoute } from "../sim/engine.js";
import { seen, memoryFade } from "../sim/vision.js";
import { READ_COLORS } from "../render/renderer.js";
import { TEX, PALETTES, paintField, paintNumberSheet, paintNumber } from "./field-paint.js";
import { createBodies } from "./bodies.js";
import { buildOf } from "./rig.js";
import { numberColorsFor } from "./looks.js";
import { loadModel, createSkinned, polishHelmet, SHADOW_LAYER } from "./skinned.js";
import { loadClips, createCaptured, createEyeGuard } from "./captured.js";
import { createMotion, createCatchEase, createMeshEase, createApart, createAfter, createBefore, tackleEase, shoveEase, whoFalls, wonBy, momentOf, ballHolder, aheadX, aheadY, stepPlayClock } from "./motion.js";
import { createBall, centerSpot, caughtBall, eyeHold } from "./ball.js";
import { createFirstDraws } from "./first-draw.js";
import { createTurfArt, clipDepth } from "./turf-art.js";
import { createStadium } from "./stadium.js";
import { atmosphereFor } from "./atmosphere.js";

// The Gameday scene: the field, the stadium, the 22, the ball and the art on
// the turf, lit for the kickoff and the weather. It knows nothing about where
// the camera is; rigs.js aims a camera and index.js draws the scene through
// it. A first-person camera would be one more rig.

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

// A helmet's shell: a painted, polished plastic. It takes a broad soft
// highlight from the sky and the lights and shows its own colour. (At
// roughness 0.16 with the stadium mirrored in it at 1.3 it was a mirror
// ball in a light colour and a hole in a dark one.)
const HELMET = { roughness: 0.34, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.8 };
const VIBRANT_HELMET = { roughness: 0.23, metalness: 0.06, side: THREE.DoubleSide, envMapIntensity: 1.05 };
// From this much of the light banks' share of the light (atmosphere.js:
// none by day, a third at dusk, all of it at night) a player's body takes
// no cast shadows. What throws a man's shadow is the far copy of him, a
// quarter of the triangles, into squares a thirtieth to a fifteenth of a
// yard across; from two banks low on either side, parts of him shadow
// each other all over his back, and at that size it is dots. Taking his
// shadows from a little off his surface did nothing; from far off, they
// fell in the wrong places; throwing them from his lit side, nothing.
const UNDER_LIGHTS = 1;
// Whether the players' bodies take cast shadows in this light (atm: one of
// atmosphere.js's, or none yet).
export const bodiesTakeShadows = (atm) => !(atm && atm.banks >= UNDER_LIGHTS);
// ?bodyshadows=on in the address brings the cast shadows back onto the
// bodies at night, on any page that draws this world: to compare the two
// on one night snap, on a real graphics card. (Read here and not handed
// in, so that it works on every page without each having to pass it on.)
export const bodyShadowsAsked = (search) => new URLSearchParams(search || "").get("bodyshadows") === "on";

// Whether the quarterback's eyes are laid on the turf, as a pale wedge from
// his feet toward where he looks: in play, out of the huddle, when the fog
// that greys out what he isn't looking at is off, not in a picture drawn
// from his own helmet (eyes: the player the camera sits in), and not from a
// coach's view that drops the quarterback's own cues. From his helmet the
// camera says where he looks, and the wedge's point is right under it, so
// each of its sides is a straight edge in the turf running up the picture.
export const eyeWedgeShown = (s, { huddle = false, fog = false, eyes, coach = false } = {}) => !coach && !!s.qbEyes && s.phase !== "dead" && !s.blind && !huddle && !fog && eyes !== s.qb.id;
export const pocketClockShown = (s, { huddle = false, coach = false } = {}) => !coach && (s.phase === "live" || s.phase === "presnap") && !!s.ball && s.ball.state === "held" && !huddle && (s.phase === "presnap" || !!s.pressure);

// Whether a cut from a dead play into a new presnap should carry players from
// their dead-play spots into the huddle instead of snapping straight into
// formation. Never carry directly into a set line (!huddle), after a run film
// (where defenders rallied to a handoff tackle with deadFor ~ 0), after a
// touchdown/turnover, or across an unrelated jump in field position.
const EMPTY_SPOTS = new Map();
export function shouldCarryPresnap({ cut, wasDead, phase, replay, huddle, hasSpots, deadKind = null, deadTurnoverOrTd = false, deadSpot = null, los = null } = {}) {
  if (!cut || !wasDead || phase !== "presnap" || replay || !huddle || !hasSpots) return false;
  if (deadKind === "run" || deadTurnoverOrTd) return false;
  if (Number.isFinite(deadSpot) && Number.isFinite(los) && Math.abs(los - deadSpot) > 5.5) return false;
  return true;
}
// Whether a play reaching dead jumped ahead by more than one painted frame's
// worth of simulation time (skipFilm in QB1 and first person, skipAhead in
// HC1): treated as a cut for apart and after so nobody keeps a stale pre-skip
// offset on the first dead frames.
export function shouldCutDeadJump({ loose, wasLoose, wasReplay, samePlay, lastPhase = null, lastT = null, t = 0, dt = 0, resultKind = null } = {}) {
  if (!loose || wasLoose || wasReplay || !samePlay || lastT === null) return false;
  const simDt = lastPhase === "presnap" && resultKind !== "delay" ? t : t - lastT;
  return simDt > Math.max(dt, DT) + 1.5 * DT;
}
const GHOST_UNI = { jersey: "#9fb0c8", pants: "#9fb0c8", socks: "#9fb0c8", helmet: "#9fb0c8", stripe: "#9fb0c8", mask: "#9fb0c8", skin: "#9fb0c8", shoe: "#9fb0c8", glove: "#9fb0c8" };
export const readColor = (n) => READ_COLORS[(n - 1) % READ_COLORS.length] || "#888";

// Quality rungs, best first: share of the device's pixels each way, shadow
// map size (0 = flat discs under the players instead), the second shadow at
// night, whether the small things on a player (his cage, hair and towel)
// throw shadows as his body does, the sidelines (the people on them, the
// benches and the chains), and how the players are drawn: "skinned" is the
// modeled character, with his whole body for up to `near` of those large on
// the screen and his far copy for the rest; "far" is his far copy for
// everyone. Each rung is less work than the one above it, for the graphics
// card and for the page. ("drawn", the bodies swept in code, is not a rung:
// it takes the page twice as long as the far copies do. It is who is on the
// field until the character has loaded, and if he can't be had.)
export const RUNGS = [
  { scale: 1, shadow: 2048, second: true, gear: true, sidelines: true, players: "skinned", near: 8 },
  { scale: 0.8, shadow: 1024, second: false, gear: false, sidelines: true, players: "skinned", near: 5 },
  { scale: 0.66, shadow: 1024, second: false, gear: false, sidelines: true, players: "skinned", near: 3 },
  { scale: 0.5, shadow: 0, second: false, gear: false, sidelines: false, players: "far", near: 0 },
  { scale: 0.4, shadow: 0, second: false, gear: false, sidelines: false, players: "far", near: 0 },
];
// What a rung comes to on a small screen: a phone's best rung with both
// shadows drew more triangles into them than into the picture, for shadows
// a few pixels long.
const SMALL = { shadow: 1024, near: 4 };
export const rungFor = (i, small = false) => {
  const r = RUNGS[Math.max(0, Math.min(RUNGS.length - 1, i | 0))];
  return small ? { ...r, shadow: Math.min(r.shadow, SMALL.shadow), second: false, gear: false, near: Math.min(r.near, SMALL.near) } : r;
};

// Which lights there are is the weather's and the hour's, and three.js writes
// it into every material's program: how many shine, and how many of those
// throw shadows. Which of them have a shadow drawn is the rung's, and must
// stay out of the programs, or a rung change in the middle of a play stops the
// game while some forty of them compile. So a light that throws shadows always
// says so (castShadow). Given a size of 0 its map is let go, no pass is made
// for it, and everything is outside its frame, which is where nothing is in
// shadow.
const NOWHERE = new THREE.Matrix4().set(0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 1);
export function drawShadow(light, size) {
  const sh = light.shadow;
  if (sh.map && sh.mapSize.x !== size) {
    sh.map.dispose();
    sh.map = null;
  }
  sh.autoUpdate = size > 0;
  sh.needsUpdate = false;
  if (size) sh.mapSize.set(size, size);
  else sh.matrix.copy(NOWHERE);
}

// A player this many pixels tall on the screen gets his whole body; he goes
// back to the far copy once he is a little smaller than that, so a player
// near the line between the two doesn't flick from one to the other. From
// SOON of it, his whole body is made ready between plays.
const NEAR_PX = 300;
const FAR_AGAIN = 0.85;
const SOON = 0.5;
// Milliseconds a frame spent getting players ready ahead of time: while the
// character has just loaded (the men drawn in code stand in until he fits
// everyone), and between plays.
const FIT_MS = 8;
const READY_MS = 3;
const PRESNAP_EASE = 2.0;

// Keep truly fused pre-snap defenders from intersecting without distorting
// A/B gap reads or popping on pre-snap shifts and the first live snap frame.
export function separatePresnapDefense(list, figScale, los, opts = null) {
  const minD = 0.62 * Math.min(figScale, 1.15);
  const active = !opts || opts.active !== false;
  const defs = [];
  for (const it of list) if (it.p && it.p.side === "D" && !it.fixed) defs.push(it);
  const targets = new Map();
  if (active) {
    const px = defs.map((it) => it.x);
    const py = defs.map((it) => it.y);
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (let i = 0; i < defs.length; i++) {
        for (let j = i + 1; j < defs.length; j++) {
          let dx = px[j] - px[i];
          let dy = py[j] - py[i];
          let d = Math.hypot(dx, dy);
          if (d >= minD) continue;
          moved = true;
          if (d < 1e-4) {
            dx = (i % 2 === 0 ? 1 : -1) * 0.01;
            dy = 0;
            d = 0.01;
          }
          const push = (minD - d) * 0.52;
          const ux = dx / d;
          const uy = dy / d;
          px[i] -= ux * push;
          px[j] += ux * push;
          py[i] = Math.max(los + 0.35, py[i] - uy * push * 0.45);
          py[j] = Math.max(los + 0.35, py[j] + uy * push * 0.45);
        }
      }
      if (!moved) break;
    }
    for (let i = 0; i < defs.length; i++) {
      const ox = px[i] - defs[i].x;
      const oy = py[i] - defs[i].y;
      if (Math.abs(ox) > 1e-5 || Math.abs(oy) > 1e-5) targets.set(defs[i].p.id, [ox, oy]);
    }
  }
  const offsets = opts && opts.offsets;
  if (!offsets) {
    for (const it of defs) {
      const t = targets.get(it.p.id);
      if (t) {
        it.x += t[0];
        it.y += t[1];
      }
    }
    return;
  }
  const cut = !!(opts && opts.cut);
  const maxStep = PRESNAP_EASE * Math.max(0, (opts && opts.dt) || 0);
  if (cut) offsets.clear();
  const seen = new Set();
  for (const it of defs) {
    const id = it.p.id;
    seen.add(id);
    const t = targets.get(id) || [0, 0];
    let cur = offsets.get(id);
    if (!cur) {
      if (cut) {
        if (Math.hypot(t[0], t[1]) > 1e-5) {
          cur = [t[0], t[1]];
          offsets.set(id, cur);
        }
      } else if (Math.hypot(t[0], t[1]) > 1e-5) {
        cur = [0, 0];
        offsets.set(id, cur);
      }
    }
    if (!cur) continue;
    if (!cut) {
      const dx = t[0] - cur[0];
      const dy = t[1] - cur[1];
      const dist = Math.hypot(dx, dy);
      if (dist <= maxStep) {
        cur[0] = t[0];
        cur[1] = t[1];
      } else if (dist > 1e-6) {
        const k = maxStep / dist;
        cur[0] += dx * k;
        cur[1] += dy * k;
      }
    }
    it.x += cur[0];
    it.y = active ? Math.max(los + 0.35, it.y + cur[1]) : it.y + cur[1];
    if (!active && Math.hypot(cur[0], cur[1]) < 1e-4) offsets.delete(id);
  }
  for (const id of [...offsets.keys()]) if (!seen.has(id)) offsets.delete(id);
}

export function numberOutlineFor(uni) {
  if (!uni || !uni.outline) return null;
  const o = String(uni.outline).toLowerCase();
  const j = String(uni.jersey || "").toLowerCase();
  const n = String(uni.number || "").toLowerCase();
  return o !== j && o !== n ? uni.outline : null;
}

// Outside the quarterback's eyes everything loses its color and light. The
// same term goes into every material that fogs (turf, players, ball), along
// with the pool of light a night game is played in.
function visionUniforms() {
  return {
    uVis: { value: new THREE.Vector4(0, 0, 0, 0) },
    uVisCone: { value: new THREE.Vector2(0.3, 0.8) },
    uVisTint: { value: new THREE.Color(0.02, 0.03, 0.05) },
    uVisAmt: { value: new THREE.Vector2(0.5, 0.9) },
    uPool: { value: new THREE.Vector4(0, 0, 60, 0) },
  };
}

// Blades of grass, for the turf within a few yards of the camera, where the
// field's own painting (about an inch to a texel) runs out. Red is how light
// a blade is, green and blue which way it leans, and alpha a broad, soft
// patchiness for wet grass. It repeats without a seam.
function grassDetail() {
  const S = 256;
  const height = new Float32Array(S * S);
  let seed = 31;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
  const wrap = (i) => ((i % S) + S) % S;
  for (let i = 0; i < 26000; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    // Mown grass leans mostly one way.
    const a = Math.PI / 2 + (rnd() - 0.5) * 1.8;
    const len = 3 + rnd() * 4;
    const lift = 0.5 + rnd() * 0.5;
    for (let t = 0; t <= len; t += 0.7) {
      const px = Math.round(x + Math.cos(a) * t);
      const py = Math.round(y + Math.sin(a) * t);
      const v = lift * (0.35 + (0.65 * t) / len);
      for (const [ox, k] of [[0, 1], [1, 0.5]]) {
        const o = wrap(py) * S + wrap(px + ox);
        if (v * k > height[o]) height[o] = v * k;
      }
    }
  }
  const N = 8;
  const cells = Float32Array.from({ length: N * N }, rnd);
  const patch = (x, y) => {
    const fx = (x / S) * N;
    const fy = (y / S) * N;
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const u = fx - i;
    const v = fy - j;
    const su = u * u * (3 - 2 * u);
    const sv = v * v * (3 - 2 * v);
    const c = (a, b) => cells[(b % N) * N + (a % N)];
    const top = c(i, j) + (c(i + 1, j) - c(i, j)) * su;
    const low = c(i, j + 1) + (c(i + 1, j + 1) - c(i, j + 1)) * su;
    return top + (low - top) * sv;
  };
  const data = new Uint8Array(S * S * 4);
  const h = (x, y) => height[wrap(y) * S + wrap(x)];
  const mean = height.reduce((sum, v) => sum + v, 0) / height.length;
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const o = (y * S + x) * 4;
      const soft = (h(x, y) * 2 + h(x + 1, y) + h(x - 1, y) + h(x, y + 1) + h(x, y - 1)) / 6;
      data[o] = Math.max(0, Math.min(255, 128 + (soft - mean) * 170));
      data[o + 1] = Math.max(0, Math.min(255, 128 + (h(x - 1, y) - h(x + 1, y)) * 110));
      data[o + 2] = Math.max(0, Math.min(255, 128 + (h(x, y - 1) - h(x, y + 1)) * 110));
      data[o + 3] = patch(x, y) * 255;
    }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  // How wet the grass is, how much snow lies on it, and how strong the
  // blades are drawn.
  t.userData.turf = { value: new THREE.Vector4(0, 0, 1, 0) };
  return t;
}

// detail: a tiling grey texture that textures the surface near the camera.
// dress: crisp fragment-level limb bands (two-tone socks, spatting, partial sleeves).
function patchVision(material, U, detail = null, dress = false) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U);
    if (detail) {
      shader.uniforms.uDetail = { value: detail };
      shader.uniforms.uTurf = detail.userData.turf;
    }
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vQbW;
        ${dress ? "attribute float aAlong;\nattribute vec2 aBand;\nattribute vec3 aBandCol;\nvarying float vAlong;\nvarying vec2 vBand;\nvarying vec3 vBandCol;" : ""}`
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vec4 qbW = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          qbW = instanceMatrix * qbW;
        #endif
        vQbW = ( modelMatrix * qbW ).xyz;
        ${dress ? "vAlong = aAlong; vBand = aBand; vBandCol = aBandCol;" : ""}`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vQbW;
        uniform vec4 uVis;
        uniform vec2 uVisCone;
        uniform vec3 uVisTint;
        uniform vec2 uVisAmt;
        uniform vec4 uPool;
        ${detail ? "uniform sampler2D uDetail;\nuniform vec4 uTurf;" : ""}
        ${dress ? "varying float vAlong;\nvarying vec2 vBand;\nvarying vec3 vBandCol;" : ""}`
      )
      .replace(
        "#include <color_fragment>",
        dress
          ? `#include <color_fragment>
        if ( vAlong >= vBand.x && vAlong <= vBand.y ) {
          diffuseColor.rgb = vBandCol;
        }`
          : "#include <color_fragment>"
      )
      .replace(
        "#include <map_fragment>",
        detail
          ? `#include <map_fragment>
        vec4 qbBlade = vec4( 0.5 );
        float qbWet = 0.0;
        {
          float away = distance( cameraPosition, vQbW );
          float near = ( 1.0 - smoothstep( 3.0, 22.0, away ) ) * uTurf.z * ( 1.0 - 0.6 * uTurf.y );
          // Two sizes of the same blades, turned against each other so the
          // pattern doesn't repeat in step.
          vec4 fine = texture2D( uDetail, vQbW.xy * 1.6 );
          vec4 coarse = texture2D( uDetail, mat2( 0.8, 0.6, -0.6, 0.8 ) * vQbW.xy * 0.53 + 0.31 );
          qbBlade = mix( vec4( 0.5 ), fine * 0.65 + coarse * 0.35, near );
          diffuseColor.rgb *= 1.0 + ( qbBlade.r - 0.5 ) * 0.4;
          // A broader grain for the near field of a high camera. Each size
          // fades out before it is finer than a few pixels, so it holds still.
          float px = max( length( fwidth( vQbW.xy ) ), 1e-4 );
          float g1 = texture2D( uDetail, mat2( 0.6, -0.8, 0.8, 0.6 ) * vQbW.xy * 0.17 + 0.53 ).r;
          float g2 = texture2D( uDetail, mat2( 0.96, 0.28, -0.28, 0.96 ) * vQbW.xy * 0.06 + 0.11 ).r;
          float k1 = ( 1.0 - smoothstep( 0.03, 0.09, px ) ) * smoothstep( 6.0, 16.0, away );
          float k2 = ( 1.0 - smoothstep( 0.08, 0.24, px ) ) * smoothstep( 10.0, 24.0, away );
          float grain = ( g1 - 0.5 ) * k1 * 0.55 + ( g2 - 0.5 ) * k2 * 0.45;
          diffuseColor.rgb *= 1.0 + grain * uTurf.z * ( 1.0 - 0.7 * uTurf.y );
          // Mown stripes: grass leaning away from the eye reads lighter.
          if ( vQbW.x > 0.0 && vQbW.x < ${FIELD_WIDTH.toFixed(3)} && vQbW.y > 0.0 && vQbW.y < 100.0 ) {
            float band = mod( floor( vQbW.y / 5.0 ), 2.0 ) * 2.0 - 1.0;
            float look = normalize( vQbW.xy - cameraPosition.xy + 1e-4 ).x;
            diffuseColor.rgb *= 1.0 + band * look * 0.08 * ( 1.0 - uTurf.y );
          }
          if ( uTurf.y > 0.0 ) {
            // A faint texture in the snow close to the eye.
            float lies = smoothstep( 0.4, 0.6, diffuseColor.b ) * ( 1.0 - smoothstep( 0.8, 0.92, diffuseColor.b ) ) * ( 1.0 - smoothstep( 6.0, 24.0, away ) );
            diffuseColor.rgb *= 1.0 + ( coarse.a - 0.5 ) * 0.08 * lies;
          }
          if ( uTurf.x > 0.0 ) {
            float pool = texture2D( uDetail, vQbW.xy * 0.045 ).a * 0.65 + texture2D( uDetail, vQbW.yx * 0.13 + 0.4 ).a * 0.35;
            qbWet = uTurf.x * smoothstep( 0.42, 0.68, pool );
            diffuseColor.rgb *= mix( 0.86, 0.74, qbWet );
          }
        }`
          : "#include <map_fragment>"
      )
      .replace(
        "#include <roughnessmap_fragment>",
        detail
          ? `#include <roughnessmap_fragment>
        if ( uTurf.x > 0.0 ) roughnessFactor = mix( 0.8, 0.45, qbWet );`
          : "#include <roughnessmap_fragment>"
      )
      .replace(
        "#include <normal_fragment_maps>",
        detail
          ? `#include <normal_fragment_maps>
        normal = normalize( normal + ( viewMatrix * vec4( ( qbBlade.gb - 0.5 ) * 0.35, 0.0, 0.0 ) ).xyz );`
          : "#include <normal_fragment_maps>"
      )
      .replace(
        "#include <tonemapping_fragment>",
        `{
          float pool = 1.0 - uPool.w * smoothstep( uPool.z * 0.5, uPool.z, length( ( vQbW.xy - uPool.xy ) * vec2( 1.0, vQbW.y > uPool.y ? 0.95 : 0.7 ) ) );
          gl_FragColor.rgb *= pool;
          if ( uVis.w > 0.5 ) {
            vec2 d = vQbW.xy - uVis.xy;
            float feel = 1.0 - smoothstep( 4.5, 6.5, length( d ) );
            float a = abs( atan( d.y, d.x ) - uVis.z );
            a = min( a, 6.2831853 - a );
            float s = max( feel, 1.0 - smoothstep( uVisCone.x, uVisCone.y, a ) );
            float g = dot( gl_FragColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
            vec3 fogged = mix( mix( gl_FragColor.rgb, vec3( g ), uVisAmt.y ), uVisTint, uVisAmt.x );
            gl_FragColor.rgb = mix( fogged, gl_FragColor.rgb, s );
          }
        }
        #include <tonemapping_fragment>`
      );
  };
  material.customProgramCacheKey = () => (detail ? "qbvis-detail" : dress ? "qbvis-dress" : "qbvis");
  return material;
}

// Loads the modeled character (player.bin) and recorded motion (mocap.bin),
// each once, with no automatic retries. retry() aborts only an in-flight
// request for a file that has not arrived yet and asks for each still-missing
// file once more, never re-requesting a file that already loaded.
export function createPlayerAssets({
  wantClips = true,
  wantModel = true,
  fetchClips,
  fetchModel,
  onClips,
  onModel,
  onError = (e) => console.warn("The players' model or motion could not load; drawing them in code.", e),
  now = () => performance.now(),
} = {}) {
  const loading = { ready: false, bytes: 0, loadMs: 0, error: "" };
  const slots = [
    { key: "clips", need: wantClips, run: fetchClips, apply: onClips, state: wantClips ? "idle" : "loaded", error: "", ctrl: null, seq: 0 },
    { key: "model", need: wantModel, run: fetchModel, apply: onModel, state: wantModel ? "idle" : "loaded", error: "", ctrl: null, seq: 0 },
  ];
  let startedAt = now();
  let disposed = false;

  function sync() {
    let pending = false;
    const errs = [];
    for (const s of slots) {
      if (!s.need) continue;
      if (s.state === "idle" || s.state === "loading") pending = true;
      else if (s.state === "failed" && s.error) errs.push(s.error);
    }
    loading.error = errs.join("; ");
    loading.ready = !pending;
    if (!pending) loading.loadMs = now() - startedAt;
  }

  function startMissing(retry) {
    if (disposed) return;
    const missing = slots.filter((s) => s.need && s.state !== "loaded");
    if (!missing.length) {
      sync();
      return;
    }
    startedAt = now();
    for (const s of missing) {
      if (s.ctrl) {
        s.ctrl.abort();
        s.ctrl = null;
      }
      const seq = ++s.seq;
      const ctrl = typeof AbortController === "function" ? new AbortController() : null;
      s.ctrl = ctrl;
      s.state = "loading";
      s.error = "";
      const opts = retry
        ? { ...(ctrl ? { signal: ctrl.signal } : {}), cache: "no-store" }
        : (ctrl ? { signal: ctrl.signal } : undefined);
      Promise.resolve()
        .then(() => s.run(opts))
        .then((val) => {
          if (disposed || s.seq !== seq) return;
          if (s.apply) s.apply(val);
          s.ctrl = null;
          s.state = "loaded";
          if (val && typeof val.bytes === "number") loading.bytes += val.bytes;
          sync();
        })
        .catch((e) => {
          if (disposed || s.seq !== seq) return;
          s.ctrl = null;
          s.state = "failed";
          s.error = String((e && e.message) || e);
          if (onError) onError(e);
          sync();
        });
    }
    sync();
  }

  startMissing(false);

  return {
    loading,
    retry() {
      startMissing(true);
    },
    dispose() {
      disposed = true;
      for (const s of slots) {
        s.seq++;
        if (s.ctrl) {
          s.ctrl.abort();
          s.ctrl = null;
        }
      }
    },
  };
}

// opts: { canvas, antialias, small, strict, players, motion }. players:
// "skinned" (the modeled character, the default) or "drawn" (the bodies
// swept in code, always). motion: "captured" (recorded strides, throw and
// catch, the default) or "eased" (poses eased together, always). Both
// defaults load a file each (assets/); until it arrives, and if it can't be
// had, the players are drawn in code and move by eased poses.
export function createScene({ canvas, antialias = true, small = false, sidelines = !small, strict = false, players = "skinned", motion: moves = "captured", calmCrowd = false, vibrant = false, cheerCrowd = true, finePoles = false }) {
  const bodyShadowsOn = bodyShadowsAsked(globalThis.location ? globalThis.location.search : "");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias, alpha: false, powerPreference: "high-performance", failIfMajorPerformanceCaveat: strict });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // (Asking each program whether it compiled makes the page wait for it.)
  renderer.debug.checkShaderErrors = false;
  const scene = new THREE.Scene();
  const U = visionUniforms();
  const std = (o) => patchVision(new THREE.MeshStandardMaterial(o), U);

  // The field.
  const fieldCanvas = document.createElement("canvas");
  const texH = small ? 3072 : 4096;
  fieldCanvas.height = texH;
  fieldCanvas.width = Math.round((texH * (TEX.x1 - TEX.x0)) / (TEX.y1 - TEX.y0) / 64) * 64;
  const fieldTex = new THREE.CanvasTexture(fieldCanvas);
  fieldTex.colorSpace = THREE.SRGBColorSpace;
  fieldTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const blades = grassDetail();
  const fieldMat = patchVision(new THREE.MeshStandardMaterial({ map: fieldTex, roughness: 0.94, metalness: 0 }), U, blades);
  const field = new THREE.Mesh(new THREE.PlaneGeometry(TEX.x1 - TEX.x0, TEX.y1 - TEX.y0), fieldMat);
  field.position.set((TEX.x0 + TEX.x1) / 2, (TEX.y0 + TEX.y1) / 2, 0);
  field.receiveShadow = true;
  scene.add(field);
  let fieldKey = "";
  // The graphics card has its own copy once it is uploaded; the page's is
  // let go (36 MB, and phones count canvases against a limit). It is sized
  // again when there is another field to paint. (Nothing asks for it twice:
  // if the browser takes the graphics away the whole scene is made again.)
  const fieldSize = [fieldCanvas.width, fieldCanvas.height];
  fieldTex.onUpdate = () => {
    fieldCanvas.width = fieldCanvas.height = 0;
  };

  // Scrimmage and the line to gain, laid on the turf like the TV lines.
  const lineGeo = new THREE.PlaneGeometry(1, 1);
  const mkLine = (color, opacity) => {
    const m = new THREE.Mesh(lineGeo, patchVision(new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), U));
    m.renderOrder = 2;
    scene.add(m);
    return m;
  };
  const losLine = mkLine(vibrant ? "#2b7eff" : "#2f6fe0", vibrant ? 0.88 : 0.8);
  const gainLine = mkLine(vibrant ? "#ffd814" : "#ffd400", vibrant ? 0.92 : 0.85);

  // The players.
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  // The numbers of the bodies drawn in code: every one there is, for both
  // sides. Painted while those bodies are on the field and let go after.
  const numCanvas = document.createElement("canvas");
  numCanvas.width = numCanvas.height = 0;
  const numTex = new THREE.CanvasTexture(numCanvas);
  numTex.colorSpace = THREE.SRGBColorSpace;
  numTex.anisotropy = maxAniso;
  let numKey = "";
  let sheetKey = "";
  const numberMat = std({ map: numTex, emissive: 0xffffff, emissiveMap: numTex, emissiveIntensity: 0.26, transparent: true, alphaTest: 0.42, roughness: 0.62, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -1.5 });
  // The modeled players' numbers. From arm's length a number fills a few
  // hundred pixels, and the sheet above gives each 64. So only the numbers
  // on the field are painted, twice that size: each takes the next free cell
  // the first time it is asked for, and all are painted again when the
  // colors change.
  // They are printed into the jersey by the body's own shader. The sheet is
  // plain bytes, so the clear texels round a number keep its color and its
  // edges stay clean at any distance.
  const PLATE = { cell: 128, across: 8, down: 4 };
  const plateCanvas = document.createElement("canvas");
  plateCanvas.width = plateCanvas.height = PLATE.cell;
  const plateW = PLATE.cell * PLATE.across;
  const plateH = PLATE.cell * PLATE.down;
  const plateBytes = new Uint8Array(plateW * plateH * 4);
  const plateTex = new THREE.DataTexture(plateBytes, plateW, plateH, THREE.RGBAFormat);
  plateTex.colorSpace = THREE.SRGBColorSpace;
  plateTex.magFilter = THREE.LinearFilter;
  plateTex.minFilter = THREE.LinearMipmapLinearFilter;
  plateTex.generateMipmaps = true;
  plateTex.anisotropy = maxAniso;
  plateTex.needsUpdate = true;
  const plateEdge = new THREE.Color();
  const plateFill = { O: "#ffffff", D: "#ffffff" };
  const plateOutline = { O: null, D: null };
  const plateWeight = { O: 0.08, D: 0.08 };
  const plates = {
    map: plateTex,
    lift: 0.1,
    // Changes when every number has to be asked for again.
    version: 0,
    taken: new Map(),
    // Where a number is on the sheet: [u, v, width, height] of its cell.
    cell(side, num) {
      const key = `${side}${num}`;
      let at = this.taken.get(key);
      if (at === undefined) {
        // (More numbers than cells can't happen with 22 on the field; if
        // it did, the last cell would be shared.)
        at = Math.min(this.taken.size, PLATE.across * PLATE.down - 1);
        this.taken.set(key, at);
        const g = plateCanvas.getContext("2d", { willReadFrequently: true });
        const x = (at % PLATE.across) * PLATE.cell;
        const y = (PLATE.down - 1 - Math.floor(at / PLATE.across)) * PLATE.cell;
        const fill = plateFill[side] || plateFill.O;
        const outline = plateOutline[side] || null;
        g.clearRect(0, 0, PLATE.cell, PLATE.cell);
        paintNumber(g, num, 0, 0, PLATE.cell, fill, outline, plateWeight[side] || 0.08, false);
        const px = g.getImageData(0, 0, PLATE.cell, PLATE.cell).data;
        const edge = plateEdge.set(outline || fill).getHex();
        const er = (edge >> 16) & 255;
        const eg = (edge >> 8) & 255;
        const eb = edge & 255;
        for (let r = 0; r < PLATE.cell; r++) {
          const from = (PLATE.cell - 1 - r) * PLATE.cell * 4;
          const to = ((y + r) * plateW + x) * 4;
          for (let c = 0; c < PLATE.cell * 4; c += 4) {
            const a = px[from + c + 3];
            const k = a / 255;
            // Faint edge texels lean on the edge color, which rounding spoils.
            const mixK = a < 96 ? k / (96 / 255) : 1;
            plateBytes[to + c] = er + (px[from + c] - er) * mixK;
            plateBytes[to + c + 1] = eg + (px[from + c + 1] - eg) * mixK;
            plateBytes[to + c + 2] = eb + (px[from + c + 2] - eb) * mixK;
            plateBytes[to + c + 3] = a;
          }
        }
        plateTex.needsUpdate = true;
      }
      return [(at % PLATE.across) / PLATE.across, 1 - (Math.floor(at / PLATE.across) + 1) / PLATE.down, 1 / PLATE.across, 1 / PLATE.down];
    },
  };
  const gearMaterials = {
    cloth: std({ roughness: 0.85, metalness: 0 }),
    brace: std({ roughness: 0.42, metalness: 0.35 }),
    hair: std({ roughness: 0.9, metalness: 0 }),
    gear: std({ roughness: 0.32, metalness: 0.08 }),
    visor: std({ color: "#d8ebff", transparent: true, opacity: 0.28, roughness: 0.08, metalness: 0.25, depthWrite: false, side: THREE.DoubleSide }),
  };
  const helmetOpts = vibrant ? VIBRANT_HELMET : HELMET;
  const stripeOpts = vibrant ? { roughness: 0.22, metalness: 0.04, envMapIntensity: 0.95 } : { roughness: 0.3, metalness: 0 };
  const maskOpts = vibrant ? { roughness: 0.35, metalness: 0.42 } : { roughness: 0.45, metalness: 0.3 };
  const bodies = createBodies({
    capacity: 22,
    numbers: true,
    shadows: true,
    materials: {
      body: std({ vertexColors: true, roughness: vibrant ? 0.72 : 0.78, metalness: 0 }),
      helmet: std(helmetOpts),
      stripe: std(stripeOpts),
      mask: std(maskOpts),
      skin: std({ roughness: 0.6, metalness: 0 }),
      shoe: std({ roughness: 0.5, metalness: 0 }),
      number: numberMat,
      ...gearMaterials,
    },
  });
  scene.add(bodies.group);
  // (Their bodies are one mesh, the one that isn't painted by an image.)
  const drawnBody = bodies.group.children.find((o) => o.isMesh && !o.isInstancedMesh && o.material.vertexColors);
  const ghostHelmet = new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.3, side: THREE.DoubleSide });
  const ghosts = createBodies({ capacity: 11, ghost: true, shadows: false, materials: { body: new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: true }), helmet: ghostHelmet, skin: ghostHelmet, shoe: ghostHelmet } });
  ghosts.group.renderOrder = 4;
  scene.add(ghosts.group);
  // (Whether instances have colors of their own is part of their program.
  // Given them now, the first ghost of a play doesn't stop it to compile.)
  for (const { group } of [bodies, ghosts])
    group.traverse((o) => {
      if (o.isInstancedMesh) o.setColorAt(0, new THREE.Color("#ffffff"));
    });
  const motion = createMotion();
  const catchEase = createCatchEase();
  const meshEase = createMeshEase();
  const apart = createApart();
  const presnapOff = new Map();
  const eyeGuard = createEyeGuard();
  const after = createAfter();
  const before = createBefore();
  const spots = new Map();
  const lying = [];
  const playClock = { at: null, t: null, offense: null, tape: false, phase: null, rewound: false };
  let eyeHeld = 0;
  let drawnAt = null;
  let wasDead = false;
  let wasHuddle = false;
  let deadKind = null;
  let deadTurnoverOrTd = false;
  let deadSpot = null;
  let wasLoose = false;
  let wasReplay = false;
  let lastPlay = null;
  let lastPlayT = null;
  let lastPlayPhase = null;
  let snapFrom = null;

  // The modeled character and the recorded motion, each used once its file
  // has arrived.
  let skinned = null;
  let captured = null;
  // The character has loaded, his programs are compiling, and everyone has
  // been fitted: from then on he is who is drawn.
  let compiling = false;
  let compiled = false;
  let fitted = false;
  const clipsUrl = new URL("./assets/mocap.bin", import.meta.url).href;
  const modelUrl = new URL("./assets/player.bin", import.meta.url).href;
  const playerAssets = createPlayerAssets({
    wantClips: moves === "captured",
    wantModel: players === "skinned",
    fetchClips: (opts) => loadClips(clipsUrl, opts),
    fetchModel: (opts) => loadModel(modelUrl, opts),
    onClips: (lib) => {
      captured = createCaptured(lib);
    },
    onModel: (model) => {
      skinned = createSkinned({
        model,
        capacity: 22,
        shadows: true,
        materials: {
          body: patchVision(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: vibrant ? 0.74 : 0.82, metalness: 0 }), U, null, true),
          helmet: polishHelmet(std(helmetOpts)),
          stripe: std(stripeOpts),
          mask: std(maskOpts),
          ...gearMaterials,
        },
        numbers: plates,
      });
      skinned.group.visible = false;
      skinned.gearShadows(rung.gear);
      scene.add(skinned.group);
    },
  });
  const loading = playerAssets.loading;
  // A player's build doesn't change while he is out there.
  const builds = new WeakMap();
  function built(p, uni) {
    const at = builds.get(p);
    if (at && at.team === uni.team && at.id === p.id && at.pos === p.pos && at.label === p.label && at.role === p.role) return at.build;
    const build = buildOf(p, uni);
    builds.set(p, { team: uni.team, id: p.id, pos: p.pos, label: p.label, role: p.role, build });
    return build;
  }

  // Who was drawn from his whole body last frame, and how the players were
  // drawn.
  const wasNear = new Set();
  const nearCandidates = [];
  const camFwd = new THREE.Vector3();
  let drawnAs = "drawn";
  let playersMs = 0;

  const ball = createBall(std);
  scene.add(ball.group);
  const art = createTurfArt();
  scene.add(art.mesh);

  // Light: the sun or the first bank (with shadows), a second bank and a rim
  // for night games, and the sky.
  const mkLight = () => {
    const l = new THREE.DirectionalLight(0xffffff, 0);
    l.shadow.camera.near = 10;
    l.shadow.camera.far = 260;
    Object.assign(l.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34 });
    l.shadow.bias = -0.0004;
    l.shadow.normalBias = 0.02;
    l.shadow.radius = 2.5;
    // Shadows are also cast by what sits on the shadow layer alone: the far
    // copy of a player whose whole body is in the picture (skinned.js).
    l.shadow.camera.layers.enable(SHADOW_LAYER);
    scene.add(l, l.target);
    return l;
  };
  const key = mkLight();
  const second = mkLight();
  const rim = mkLight();
  const hemi = new THREE.HemisphereLight(0xffffff, 0x446644, 1);
  scene.add(hemi);
  const lights = [key, second, rim];
  const dirs = [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1)];
  scene.fog = new THREE.Fog(0xffffff, 170, 900);

  const stadium = createStadium({ scene, renderer, small, sidelines, calmCrowd, vibrant, cheerCrowd, finePoles });
  let atm = null;
  let rung = rungFor(0, small);
  let rungIndex = -1;
  let W = 1;
  let H = 1;
  let dpr = 1;
  const falls = new WeakMap();

  // Set when there are other lights than there were: everything needs new
  // programs.
  let uncompiled = true;
  function applyLights() {
    if (!atm) return;
    const set = (l, cfg, casts, drawn, most = Infinity) => {
      if (l.visible !== !!cfg) uncompiled = true;
      l.visible = !!cfg;
      l.castShadow = !!cfg && casts;
      drawShadow(l, l.castShadow && drawn ? Math.min(rung.shadow, most) : 0);
      if (!cfg) return;
      l.color.set(cfg.color);
      l.intensity = cfg.intensity;
      // Under cloud the shadows are faint.
      const cloudy = atm.rain || atm.snow > 0;
      l.shadow.intensity = cloudy && atm.time !== "night" ? 0.55 : 1;
    };
    set(key, atm.sun, true, rung.shadow > 0);
    // (A small screen draws no shadow of the second light on any rung, and
    // stays small for as long as this scene lasts: its programs do without.)
    // The second bank is the weaker one, so its softer shadow takes a
    // smaller map.
    set(second, atm.second, !small, rung.shadow > 0 && rung.second, 1024);
    set(rim, atm.rim, false, false);
    dirs[0].set(...atm.sun.dir).normalize();
    if (atm.second) dirs[1].set(...atm.second.dir).normalize();
    if (atm.rim) dirs[2].set(...atm.rim.dir).normalize();
    if (skinned) skinned.gearShadows(rung.gear);
  }

  function setTheme(theme) {
    const next = atmosphereFor(theme, { vibrant });
    if (!atm || next.key !== atm.key) {
      atm = next;
      hemi.color.set(atm.hemi.sky);
      hemi.groundColor.set(atm.hemi.ground);
      hemi.intensity = atm.hemi.intensity;
      scene.fog.color.set(atm.fog.color);
      scene.fog.near = atm.fog.near;
      scene.fog.far = atm.fog.far;
      renderer.toneMappingExposure = atm.exposure;
      fieldMat.roughness = atm.turfRoughness;
      blades.userData.turf.value.set(atm.rain ? 1 : 0, atm.snow, rung.shadow ? 1 : 0.6, 0);
      const numLift = vibrant
        ? atm.time === "night"
          ? 0.26
          : atm.snow || atm.rain
            ? 0.32
            : 0.28
        : atm.time === "night"
          ? 0.22
          : atm.snow || atm.rain
            ? 0.30
            : 0.26;
      numberMat.emissiveIntensity = numLift;
      // The printed numbers share the cloth's light; a little of this lift
      // keeps them readable from the broadcast camera and at night.
      plates.lift = numLift * (atm.time === "night" ? 0.6 : 0.35);
      if (skinned) skinned.liftNumbers(plates.lift);
      U.uVisTint.value.set(atm.time === "night" ? "#020308" : "#141a26");
      U.uVisAmt.value.set(atm.time === "night" ? 0.66 : 0.5, 0.9);
      applyLights();
    }
    stadium.setTheme(theme, atm);
    const fk = `${theme.home.abbr}|${atm.palette}|${atm.snow}|${vibrant ? 1 : 0}`;
    if (fk !== fieldKey) {
      [fieldCanvas.width, fieldCanvas.height] = fieldSize;
      fieldKey = fk;
      paintField(fieldCanvas, { palette: PALETTES[atm.palette], home: { primary: theme.home.primary, secondary: theme.home.secondary, label: theme.home.label }, snow: atm.snow, vibrant });
      fieldTex.needsUpdate = true;
    }
    const nk = `${theme.offense.jersey}|${theme.offense.number}|${theme.offense.outline}|${theme.defense.jersey}|${theme.defense.number}|${theme.defense.outline}`;
    if (nk !== numKey) {
      numKey = nk;
      const offNum = numberColorsFor(theme.offense);
      const defNum = numberColorsFor(theme.defense);
      plateFill.O = offNum.fill;
      plateFill.D = defNum.fill;
      plateOutline.O = offNum.outline;
      plateOutline.D = defNum.outline;
      plateWeight.O = offNum.outlineWeight;
      plateWeight.D = defNum.outlineWeight;
      plates.taken.clear();
      plates.version++;
    }
  }

  // The code-drawn bodies' numbers: `on` while they are on the field.
  function numberSheet(on) {
    const want = on ? numKey : "";
    if (want === sheetKey) return;
    sheetKey = want;
    if (!on) {
      numTex.dispose();
      numCanvas.width = numCanvas.height = 0;
      return;
    }
    numCanvas.width = 1280;
    numCanvas.height = 640;
    const g = numCanvas.getContext("2d");
    const sheet = document.createElement("canvas");
    sheet.width = 640;
    sheet.height = 640;
    sheet.getContext("2d", { willReadFrequently: true });
    [plateFill.O, plateFill.D].forEach((fill, i) => {
      const side = i ? "D" : "O";
      paintNumberSheet(sheet, fill, plateOutline[side], plateWeight[side]);
      g.drawImage(sheet, i * 640, 0);
    });
    numTex.needsUpdate = true;
  }

  function applySize() {
    renderer.setPixelRatio(dpr * rung.scale);
    renderer.setSize(W, H, false);
  }

  // frame: { state, view, now, figScale, focus: [x, y] the camera's ground
  // target, camera }, and optionally: ballScale (the ball beyond true size,
  // so it reads from a far camera), lead (seconds past the simulation's
  // last tick to draw the players and ball at), eyes (the id of the player
  // the camera sits in: drawn without his helmet), hide (ids not drawn),
  // fallers and deadFor (who goes down at the whistle and how long ago it
  // blew, when the caller keeps those itself), lines (false: no scrimmage
  // and first-down lines). Returns where each drawn player's head, eyes and
  // hands are, and the ball.
  function update(frame) {
    const { state: s, view, now, figScale, camera } = frame;
    // The teach tape: `s` is the finished play with the players put back
    // where they were at one recorded step. `play` is that moment as the
    // poses should read it, and the tape's place between two steps is the
    // lead. The art on the turf and the labels still read `s`, as they do in
    // the 2D look.
    const tape = view.tape || null;
    const play = tape ? momentOf(s, tape) : s;
    const lead = Math.min(Math.max(tape ? tape.fraction * DT : frame.lead || 0, 0), 0.05);
    const hide = frame.hide || null;
    const theme = view.theme;
    setTheme(theme);
    const vis = view.vision;
    const presnap = s.phase === "presnap";
    const aids = view.aids || {};

    // Lines.
    losLine.scale.set(FIELD_WIDTH, 0.22, 1);
    losLine.position.set(FIELD_WIDTH / 2, s.los, 0.012);
    gainLine.scale.set(FIELD_WIDTH, 0.22, 1);
    gainLine.position.set(FIELD_WIDTH / 2, s.los + s.togo, 0.014);
    gainLine.visible = frame.lines !== false && s.los + s.togo < 100;
    losLine.visible = frame.lines !== false;

    if (vis) {
      U.uVis.value.set(vis.v.x, vis.v.y, vis.v.angle, 1);
      U.uVisCone.value.set(vis.v.sharp, vis.v.periph);
    } else U.uVis.value.w = 0;

    // Who goes to the ground at the whistle.
    let fl = falls.get(s);
    if (!fl) {
      fl = { deadAt: null, set: null };
      falls.set(s, fl);
    }
    const tailActive = !!(play.incompleteTail && play.incompleteTail.active);
    if (s.phase === "dead" && !view.replay && !tailActive) {
      if (fl.deadAt === null) {
        fl.deadAt = now;
        fl.set = whoFalls(s);
      }
    } else if (s.phase !== "dead" || tailActive) {
      fl.deadAt = null;
      fl.set = null;
    }
    const t0 = performance.now();
    // On the teach tape the play is running again: nobody is on the ground
    // for the whistle that ended it (a man knocked down during the play is,
    // when the tape says so).
    // (eyes: the player the camera sits in, who carries the ball where he
    // can see it. alone: nobody was near him on the last frame; down, he
    // gets up then.)
    const ctx = { state: play, lead, huddle: !!view.huddle, fallers: view.replay ? null : fl.set, deadFor: fl.deadAt === null ? 0 : now - fl.deadAt, replay: !!view.replay, snap: !!frame.cut, eyes: frame.eyes, eyesUp: frame.eyesUp || 0, alone: eyeGuard.alone() };
    if (frame.fallers !== undefined) {
      ctx.fallers = frame.fallers;
      ctx.deadFor = frame.deadFor || 0;
    }
    // After the whistle everyone eases out of the play and heads back
    // toward the next snap, and when it is set near by each man comes in
    // from where he was (motion.js, createAfter). That cut is not a cut for
    // the players: they are carried over it. (A next snap far up or down
    // the field, directly at the line, or after run film is a cut for them too.)
    if (shouldCarryPresnap({ cut: frame.cut, wasDead, phase: play.phase, replay: ctx.replay, huddle: ctx.huddle, hasSpots: spots.size > 0, deadKind, deadTurnoverOrTd, deadSpot, los: play.los }) && after.carry(play, spots, frame.eyes)) {
      ctx.snap = false;
      ctx.carry = true;
      ctx.from = spots;
    } else if (frame.cut && play.phase === "presnap") {
      after.carry(play, EMPTY_SPOTS);
      spots.clear();
    }
    if (play.phase === "presnap" && wasHuddle && !ctx.huddle && frame.eyes !== undefined) {
      after.carry(play, EMPTY_SPOTS);
    }
    wasHuddle = ctx.huddle;
    if (play.phase === "dead" && !ctx.replay) {
      wasDead = true;
      const r = play.result;
      deadKind = r ? r.kind : null;
      deadTurnoverOrTd = !!(r && (r.td || r.turnover));
      deadSpot = r && r.kind === "delay"
        ? play.los - 5
        : r && (r.kind === "incomplete" || r.kind === "throwaway")
          ? play.los
          : play.los + (r && Number.isFinite(r.yards) ? r.yards : 0);
    } else if (!ctx.replay) {
      wasDead = false;
      deadKind = null;
      deadTurnoverOrTd = false;
      deadSpot = null;
    }
    // Seconds since the players were last drawn.
    const first = drawnAt === null;
    const dt = first ? 0 : Math.min(0.1, Math.max(0, now - drawnAt));
    drawnAt = now;

    // (After the whistle the men keep off each other themselves.)
    const loose = play.phase === "dead" && !ctx.replay && !tailActive;
    const deadJump = shouldCutDeadJump({
      loose,
      wasLoose,
      wasReplay,
      samePlay: play === lastPlay,
      lastPhase: lastPlayPhase,
      lastT: lastPlayT,
      t: play.t,
      dt,
      resultKind: play.result ? play.result.kind : null,
    });
    if (deadJump) {
      ctx.snap = true;
      apart.reset();
    }
    if (!ctx.replay) {
      lastPlay = play;
      lastPlayT = play.t;
      lastPlayPhase = play.phase;
    }
    wasReplay = ctx.replay;

    const list = [];
    const ghostList = [];
    const pLead = loose ? 0 : lead;
    const baseCut = ctx.snap || first || wasLoose;
    let playDt = 0;
    let rewound = false;
    if (loose) {
      playClock.at = null;
      playClock.t = null;
      playClock.offense = null;
      playClock.tape = false;
      playClock.phase = null;
      playClock.rewound = false;
      playDt = dt;
    } else {
      playDt = stepPlayClock(playClock, { t: play.t, lead: pLead, phase: play.phase, offense: s.offense, tape: !!tape, cut: baseCut, first, dt });
      rewound = !!playClock.rewound;
      if (play.phase === "dead" && !(play.incompleteTail && (ctx.replay || tailActive))) playDt = dt;
    }
    const cut = baseCut || rewound;
    if (rewound || (wasLoose && ctx.replay)) ctx.snap = true;
    ctx.playDt = playDt;
    // A receiver the simulation has just put on the ball is drawn easing
    // onto it.
    // (A tape that doesn't say what it is showing is timed from the frame the
    // ball is first drawn caught.)
    const eased = catchEase.update(play, { now, lead: pLead, replay: ctx.replay && !tape, deadFor: tape ? 0 : ctx.deadFor, cut: deadJump || (rewound && ctx.replay) });
    // And a back in the mesh is drawn stepping in to the ball.
    const meshed = meshEase.update(play, now, deadJump || rewound, ctx.replay);
    // And a man who made the tackle from a step off, diving the rest.
    const lunged = tackleEase(play, ctx.fallers, ctx.deadFor);
    // Or the man run out of bounds going over the sideline.
    const out = shoveEase(play, ctx.replay ? 0 : ctx.deadFor) || [];
    if (!tailActive) after.update(play, { deadFor: ctx.deadFor, dt, replay: ctx.replay, fallers: ctx.fallers, down: captured ? captured.down : null, bodies: lying, apart, scale: figScale, shoved: out, huddle: ctx.huddle, eyes: frame.eyes, home: theme && theme.road ? "D" : "O" });
    // Before the snap a defender walks the steps the simulation gives him,
    // and the defense at the line sways (motion.js, createBefore).
    before.update(play, { now, cut: ctx.snap, scale: figScale, defense: theme && theme.defense });
    const moved = [eased, meshed, lunged, ...out];
    const cold = !!(atm && (atm.time === "night" || atm.weather === "snow"));
    const item = (p, uni) => {
      // (A man run out of bounds runs on in the picture: his legs, his
      // facing and his speed are those of the man drawn. So does everyone
      // after the whistle, and a man coming in to the next snap.)
      const run = out.find((e) => e.id === p.id) || null;
      const on = ctx.replay || tailActive ? run : after.get(p.id) || run;
      // (A defender before the snap, on a step or swaying: createBefore.)
      const led = before.get(p.id);
      const it = { p, uni, cold, build: built(p, uni), pose: motion.pose(p, ctx, now, on, led), x: aheadX(p, pLead), y: aheadY(p, pLead), v: on ? [on.vx, on.vy] : null };
      if (on && on !== run) {
        it.x += on.dx;
        it.y += on.dy;
      }
      if (led) {
        it.x += led.dx;
        it.y += led.dy;
      }
      for (const e of moved) {
        if (!e || p.id !== e.id || (e !== on && out.includes(e))) continue;
        it.x += e.dx;
        it.y += e.dy;
      }
      // (The player the camera sits in is where the simulation has him:
      // the picture never moves him out of another man's way. When he is down
      // or after the whistle in helmet view, keep his own torso off the lens.)
      if (p.id === frame.eyes) {
        it.headless = it.fixed = true;
        it.hideBody = it.pose.kind === "down" || (play.phase === "dead" && !ctx.replay);
      }
      return it;
    };
    for (const p of s.offense) if (!hide || !hide.has(p.id)) list.push(item(p, theme.offense));
    for (const p of s.defense) {
      if (hide && hide.has(p.id)) continue;
      if (vis) {
        const sv = seen(vis.v, p.x, p.y);
        if (sv < 0.2) {
          const m = vis.mem.get(p.id);
          const f = m ? memoryFade(vis.v, m, vis.now) : 0;
          if (f > 0.02) {
            const g = { ...p, x: m.x, y: m.y, facing: m.facing, vx: 0, vy: 0 };
            ghostList.push({ p: g, uni: GHOST_UNI, alpha: f * 0.42, pose: motion.pose(g, ctx, now) });
          }
          continue;
        }
      }
      list.push(item(p, theme.defense));
    }
    // (After the whistle the men keep off each other themselves, each from
    // where he was drawn eased to: createAfter.)
    if (!loose) {
      separatePresnapDefense(list, figScale, s.los, { offsets: presnapOff, dt, cut: cut || !!view.huddle, active: presnap && !view.huddle });
      apart.update(list, figScale, dt, cut, !presnap, playDt);
    } else if (presnapOff.size) {
      presnapOff.clear();
    }
    wasLoose = loose;
    lying.length = 0;
    if (captured)
      for (const it of list) {
        const J = (it.J = captured.joints(it, ctx, now, figScale));
        // (A man who has just got up stands a step from where he went
        // down: he is kept there.)
        if (J.release) after.place(it.p.id, J.release[0], J.release[1]);
        // (Where a man on the ground lies, for the others to walk round:
        // one who went down at the whistle, until he is on his feet, and
        // one knocked down in the play, on his hands and knees until he
        // gets up.)
        if (captured.down(it.p.id) || it.pose.kind === "down") lying.push(J.head[0], J.head[1], J.pelvis[0], J.pelvis[1], (J.legs[0].ankle[0] + J.legs[1].ankle[0]) / 2, (J.legs[0].ankle[1] + J.legs[1].ankle[1]) / 2);
      }
    if (captured) captured.placeHands(list, ctx, now);
    // Where each man is drawn while the play is dead, for the next snap to
    // bring him in from.
    if (ctx.carry || (play.phase !== "dead" && !ctx.replay)) spots.clear();
    if (play.phase === "dead" && !ctx.replay) for (const it of list) spots.set(it.p.id, [it.x, it.y, it.pose.face ?? it.p.facing, it.v ? it.v[0] : 0, it.v ? it.v[1] : 0]);
    let info;
    // How tall a player stands on the screen, in the pixels drawn. Only
    // players inside the camera's forward cone upgrade to the 14.5k-tri
    // near body, capped to the closest visible men so top-rung triangle
    // counts stay well below half a million. (Whoever is near to that size
    // has it made ready between plays.)
    if (skinned && rung.near) {
      const perYard = (H * dpr * rung.scale) / (2 * Math.tan((camera.fov * Math.PI) / 360));
      camera.getWorldDirection(camFwd);
      nearCandidates.length = 0;
      for (const it of list) {
        it.near = false;
        if (it.hideBody) continue;
        const dx = it.x - camera.position.x;
        const dy = it.y - camera.position.y;
        const dz = 1 - camera.position.z;
        const dist = Math.max(0.5, Math.hypot(dx, dy, dz));
        it.tall = (2 * figScale * perYard) / dist;
        it.inView = it.p.id === frame.eyes || (dx * camFwd.x + dy * camFwd.y + dz * camFwd.z) / dist > 0.22;
        if (it.tall > NEAR_PX * SOON) nearCandidates.push(it);
      }
      nearCandidates.sort((a, b) => b.tall - a.tall);
      let left = rung.near;
      nearCandidates.forEach((it, i) => {
        it.soon = i < rung.near * 2;
        it.near = left > 0 && it.inView && it.tall > (wasNear.has(it.p.id) ? NEAR_PX * FAR_AGAIN : NEAR_PX);
        if (it.near) left--;
      });
    }
    wasNear.clear();
    for (const it of list) if (it.near) wasNear.add(it.p.id);
    if (skinned && !fitted) {
      // (Before the first picture there is nothing to hold up: a page that
      // waits for the character to show anything gets him in its first.)
      if (!compiling) {
        compiling = true;
        const done = () => (compiled = true);
        if (!first && renderer.extensions.has("KHR_parallel_shader_compile")) renderer.compileAsync(skinned.group, camera, scene).then(done, done);
        else done(renderer.compile(skinned.group, camera, scene));
      }
      fitted = skinned.prepare(list, first ? Infinity : FIT_MS) && compiled;
    }
    // A play that is running makes one whole body a frame at most: whoever
    // else grows large enough for his is drawn from his far copy till then.
    const running = play.phase === "live" || play.phase === "air" || play.phase === "yac";
    const draw = () => (drawnAs === "drawn" ? bodies.update(list, figScale) : skinned.update(list, figScale, running && !frame.cut ? 1 : Infinity));
    if (fitted) {
      // (Out of the scene, the bodies drawn in code have nothing compiled
      // for them that they won't be there to use.)
      if (drawnAs === "drawn") scene.remove(bodies.group);
      drawnAs = rung.players;
    }
    numberSheet(drawnAs === "drawn");
    info = draw();
    // Under the lights the players' bodies take no cast shadows: their
    // own shading, and their shadows on the turf, are as they were. The
    // night's two banks light a man's back from either side, and the
    // shadow one part of him threw on another came out as a pattern of
    // dots and blotches down the backs of his legs (see UNDER_LIGHTS).
    const takes = bodyShadowsOn || bodiesTakeShadows(atm);
    if (drawnBody) drawnBody.receiveShadow = takes;
    if (skinned) skinned.takeShadows(takes);
    // From a camera in a player's eyes nobody else is on the lens: now his
    // eye is known, whoever would be is moved off it and drawn again.
    const me = captured && frame.eyes !== undefined ? info.get(frame.eyes) : null;
    if (eyeGuard.clear(list, me ? frame.eyes : undefined, now, me ? me.eye : null, ctx.snap)) info = draw();
    if (fitted && !running && drawnAs === "skinned") skinned.prepare(list, READY_MS);
    playersMs += (performance.now() - t0 - playersMs) * 0.1;
    ghosts.update(ghostList, figScale);

    // The ball.
    const holder = ballHolder(play);
    const hi = holder && info.get(holder.id);
    const inHelmet = frame.eyes !== undefined && frame.eyes === play.qb.id;
    // Caught, it goes from where its flight ended into his hands.
    let held = !hi ? null : ctx.replay && !tape ? hi.ball : caughtBall(play, holder, hi.hands, hi.ball, pLead, tape ? 0 : ctx.deadFor);
    // Left out of the picture from his own helmet, he still has the ball
    // under the camera, and the snap comes back to it.
    if (!hi && inHelmet && holder === play.qb && hide && hide.has(play.qb.id)) {
      held = eyeHold(play, camera, play.qb.facing);
      eyeHeld = 1;
    } else if (eyeHeld > 0) {
      // Back in the picture, the ball comes into his hands from there.
      eyeHeld = inHelmet && hi && holder === play.qb && !cut ? Math.max(0, eyeHeld - playDt / 0.15) : 0;
      if (eyeHeld > 0) {
        const from = eyeHold(play, camera, play.qb.facing);
        const u = eyeHeld * eyeHeld * (3 - 2 * eyeHeld);
        held = held.map((v, i) => v + (from[i] - v) * u);
      }
    }
    // Before the snap the ball sits at the line under the center's hands;
    // remember where he had it so the snap flies from that spot even as he
    // comes out of his stance on the first live frame.
    if (play.phase === "presnap") snapFrom = centerSpot(play, info.get("o_C"), !!view.huddle);
    else if (frame.cut || ctx.replay || !snapFrom || Math.hypot(snapFrom.x - play.ballX, snapFrom.y - play.los) > 1) snapFrom = { x: play.ballX, y: play.los - 0.055, z: 0.15, spotted: false };
    // Thrown, it leaves his hand a moment after the simulation lets it go.
    const passer = play.ball.state === "air" && play.throwInfo ? info.get(play.qb.id) : null;
    const ballAt = ball.update(play, held, frame.ballScale || 1, camera, holder ? holder.facing : undefined, lead, ctx.replay ? 0 : ctx.deadFor, passer ? passer.ball : null, { from: snapFrom, huddle: !!view.huddle, qbHeld: holder === play.qb, inEyes: frame.eyes !== undefined && !!holder && frame.eyes === holder.id, fromEyes: inHelmet && play.ball.state === "air" && !!play.throwInfo, standIn: eyeHeld, replay: !!ctx.replay });

    // Art on the turf.
    art.begin();
    // A soft contact shade under every player grounds him on the turf; on
    // rungs without shadow maps it is his whole shadow.
    for (const it of list) {
      if (it.hideBody) continue;
      if (!rung.shadow) art.shade(it.x + 0.1, it.y + 0.12, 0.62 * figScale, 0.38, 0.52 * figScale);
      else art.shade(it.x, it.y, 0.48 * figScale, atm.time === "night" ? 0.3 : 0.24, 0.42 * figScale);
    }
    if (presnap && view.routes && !view.huddle) {
      // Every route of the called play: the reads in their badge colors, the
      // rest in white and a little thinner; the one in focus stands out.
      for (const rt of view.routes) {
        if (rt.block) continue;
        const pts = clipDepth([{ x: rt.x, y: rt.y + 0.4 }, ...rt.pts], s.los + 21);
        const read = !!rt.readNum;
        const focus = view.focusId === rt.id;
        const w = (read ? 0.36 : 0.25) * (focus ? 1.3 : 1);
        const a = view.focusId && !focus ? 0.6 : 1;
        const dash = rt.check ? [0.7, 0.5] : null;
        art.line(pts, "#101418", w + 0.16, 0.36 * a, dash, read ? 1.25 : 1.0);
        art.line(pts, read ? readColor(rt.readNum) : "#f4f6fa", w, (read ? 0.95 : 0.82) * a, dash, read ? 1.1 : 0.85);
      }
    }
    if ((s.phase === "live" || s.phase === "air") && view.knownRoutes) {
      // He still knows where his routes go when he isn't looking at them
      // (all of them, faintly, when the vision fog is off).
      for (const rt of view.knownRoutes) {
        if (rt.block || !rt.readNum) continue;
        const r = s.byId[rt.id];
        if (!r || r.status === "blocking" || (vis && seen(vis.v, r.x, r.y) >= 1)) continue;
        art.line([{ x: rt.x, y: rt.y }, ...rt.pts], readColor(rt.readNum), 0.2, 0.42, [0.5, 0.5]);
      }
    }
    if (s.phase === "live" && aids.ghost > 0) {
      for (const r of s.receivers) {
        if (r.status === "blocking" || !r.readNum || (vis && seen(vis.v, r.x, r.y) < 1)) continue;
        const pts = [];
        for (let k = 0; k <= 6; k++) pts.push(predictRoute(r, (k / 6) * aids.ghost, s));
        art.line(pts, readColor(r.readNum), 0.22, 0.6, [0.4, 0.35]);
      }
    }
    const coach = !!view.coach;
    // His eyes, when the fog is off and the picture isn't from his helmet or a coach's view.
    if (eyeWedgeShown(s, { huddle: view.huddle, fog: !!vis, eyes: frame.eyes, coach })) art.wedge(s.qb.x, s.qb.y, s.qbEyes.angle, 0.16, 16, "#ffffff", 0.1 + Math.min(s.qbEyes.stare || 0, 1.2) * 0.1);
    // The pocket clock under the quarterback: how long until he is hit
    // (full at the line, before anyone is coming).
    if (pocketClockShown(s, { huddle: view.huddle, coach })) {
      const frac = presnap ? 1 : Math.max(0, Math.min(1, s.pressure.ttc / 2.6));
      const col = frac > 0.55 ? "#3ddc84" : frac > 0.3 ? "#ffd23f" : "#ff4d4d";
      art.ring(aheadX(s.qb, lead), aheadY(s.qb, lead), 1.35, 0.1, "#ffffff", 0.2);
      art.ring(aheadX(s.qb, lead), aheadY(s.qb, lead), 1.35, 0.17, col, 0.95, 40, 1.35, frac);
    }
    if (view.keyDefender && s.byId[view.keyDefender]) {
      const d = s.byId[view.keyDefender];
      art.ring(aheadX(d, lead), aheadY(d, lead), 1.4, 0.12, "#ffd600", 0.9);
    }
    if (view.hoverId && s.byId[view.hoverId]) {
      const h = s.byId[view.hoverId];
      art.ring(aheadX(h, lead), aheadY(h, lead), 0.95 * figScale, 0.1, "#ffffff", 0.9);
    }
    if (s.phase === "air" && !s.ball.throwaway && s.ball.target) art.ring(s.ball.target.x, s.ball.target.y, 0.85, 0.14, "#ffffff", 0.75);
    if (view.reveal && s.phase === "dead") {
      for (const d of s.defense) {
        const a = d.ai && d.ai.assign;
        if (!a) continue;
        if (a.t === "zone") {
          const z = s.zones && s.zones[a.zone];
          if (!z) continue;
          const deep = z.kind === "deep";
          const col = deep ? "#5aa0ff" : "#ffbe3c";
          art.disc(z.lx, s.los + z.ld, deep ? 6 : 3.6, col, 0.13, 28, deep ? 4 : 2.6);
          art.ring(z.lx, s.los + z.ld, deep ? 6 : 3.6, 0.12, col, 0.75, 40, deep ? 4 : 2.6);
        } else if (a.t === "man" && a.targetId) {
          const r = s.byId[a.targetId];
          if (r) art.line([{ x: d.x, y: d.y }, { x: r.x, y: r.y }], "#ff5a5a", 0.14, 0.85, [0.6, 0.45]);
        } else if (d.rush) art.disc(d.x, d.y, 0.9, "#ff3c3c", 0.35);
      }
    }
    if (view.gainMark) {
      const g = view.gainMark;
      const fromY = Math.max(0, Math.min(100, g.fromY));
      const toY = Math.max(0, Math.min(100, g.toY));
      const span = Math.abs(toY - fromY);
      const cx = Math.max(2, Math.min(FIELD_WIDTH - 2, Number.isFinite(g.x) ? g.x : s.ballX));
      const bandCol = g.band || g.color || "#58c8ff";
      const lineCol = g.line || g.color || "#7cd6ff";
      const arrowCol = g.arrow || "#ffffff";
      if (span >= 0.12) {
        art.rect(0.4, fromY, FIELD_WIDTH - 0.4, toY, bandCol, 0.16, 0.34);
        art.line([{ x: 0.55, y: fromY }, { x: 0.55, y: toY }], lineCol, 0.34, 0.94);
        art.line([{ x: FIELD_WIDTH - 0.55, y: fromY }, { x: FIELD_WIDTH - 0.55, y: toY }], lineCol, 0.34, 0.94);
      }
      art.line([{ x: 0.3, y: toY }, { x: FIELD_WIDTH - 0.3, y: toY }], "#0c1016", 0.44, 0.42);
      art.line([{ x: 0.3, y: toY }, { x: FIELD_WIDTH - 0.3, y: toY }], lineCol, 0.24, 0.94);
      if (span >= 0.35) {
        const head = span >= 1.4 ? Math.min(1.45, Math.max(0.85, span * 0.28)) : 0;
        art.line([{ x: cx, y: fromY }, { x: cx, y: toY }], "#0c1016", 0.54, 0.42, null, head ? head + 0.18 : 0);
        art.line([{ x: cx, y: fromY }, { x: cx, y: toY }], arrowCol, 0.32, 0.94, null, head);
        art.disc(cx, fromY, 0.38, "#0c1016", 0.45, 14);
        art.disc(cx, fromY, 0.24, lineCol, 0.95, 14);
      }
      art.disc(cx, toY, 0.52, "#0c1016", 0.4, 16);
      art.ring(cx, toY, 0.62, 0.16, arrowCol, 0.95, 24);
    }
    if (view.tele) for (const m of view.tele) {
      if (m.fill) art.disc(m.x, m.y, m.r || 1.6, m.color || "#ffd84a", 0.18);
      art.ring(m.x, m.y, m.r || 1.6, 0.16, m.color || "#ffd84a", 0.95);
    }
    art.end();

    // Keep the shadow maps and the night's pool of light on the play, moving
    // in whole texels so shadow edges don't crawl.
    const fx = frame.focus[0];
    const fy = frame.focus[1];
    for (let i = 0; i < 3; i++) {
      const l = lights[i];
      if (!l.visible) continue;
      const step = l.shadow.autoUpdate ? 68 / l.shadow.mapSize.x : 0.01;
      const tx = Math.round(fx / step) * step;
      const ty = Math.round((fy + 3) / step) * step;
      l.target.position.set(tx, ty, 0);
      l.position.set(tx + dirs[i].x * 120, ty + dirs[i].y * 120, dirs[i].z * 120);
      l.target.updateMatrixWorld();
    }
    if (atm.pool) U.uPool.value.set(CENTER_X + (fx - CENTER_X) * 0.6, fy + 2, atm.pool.radius, atm.pool.amount);
    else U.uPool.value.w = 0;
    stadium.setSnap(s);
    // (The sideline of the side that has just scored, or taken the ball
    // away, is on its feet: the home team's is at x = 0.)
    const won = play.phase === "dead" && !ctx.replay ? wonBy(play) : null;
    stadium.react(won ? ((won === "O") === !(theme && theme.road) ? -1 : 1) : 0, ctx.deadFor);
    stadium.update(camera.position.y, frame.cheer || 0, now, s.weather ? s.weather.wind : null, ballAt ? ballAt.y : s.los);
    stadium.fall(camera, now, s.weather ? s.weather.wind : null);
    return { info, ballAt };
  }

  const firstDraws = createFirstDraws([ghosts.group, ball.group]);

  return {
    update,
    render(camera) {
      // A change of lights (the first frame, a day game after a night one)
      // is new programs for everything. Asked for all together, the browser
      // compiles them side by side; drawn without asking, one at a time.
      // And what isn't in the picture yet doesn't stop a play to compile.
      if (uncompiled) {
        uncompiled = false;
        renderer.compile(scene, camera);
        firstDraws.again();
      }
      firstDraws.before();
      renderer.render(scene, camera);
      firstDraws.after();
    },
    resize(w, h, r) {
      W = w;
      H = h;
      dpr = r;
      applySize();
    },
    setQuality(i) {
      const k = Math.max(0, Math.min(RUNGS.length - 1, i | 0));
      if (k === rungIndex) return;
      rungIndex = k;
      rung = rungFor(k, small);
      applySize();
      applyLights();
      stadium.setDetail(rung.sidelines);
      stadium.setRung(k);
      blades.userData.turf.value.z = rung.shadow ? 1 : 0.6;
    },
    get atmosphere() {
      return atm;
    },
    stats() {
      const i = renderer.info;
      // playersMs: script time a frame to pose and build the players (a
      // running average). players: how they were drawn last frame ("skinned",
      // "far" or "drawn"), how many from the whole body, how they move, and
      // how the two files' loading went (ready is true once it is over).
      return {
        calls: i.render.calls,
        triangles: i.render.triangles,
        rung: rungIndex,
        scale: rung.scale,
        shadow: rung.shadow,
        playersMs,
        players: { as: drawnAs, near: drawnAs === "drawn" ? 0 : skinned.drawn.near, motion: captured ? "captured" : "eased", ...loading },
      };
    },
    retryPlayers() {
      playerAssets.retry();
    },
    gpu() {
      const gl = renderer.getContext();
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "";
    },
    dispose() {
      playerAssets.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
