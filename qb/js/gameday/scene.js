import * as THREE from "./vendor/three.module.min.js";
import { drawFlag } from "./screen-picture.js";
import { FIELD_WIDTH, CENTER_X, HASH_LEFT } from "../sim/field.js";
import { DT, predictRoute } from "../sim/engine.js";
import { seen, memoryFade } from "../sim/vision.js";
import { READ_COLORS } from "../render/renderer.js";
import { TEX, PALETTES, paintField, tileNoise, paintNumberSheet, paintNumber } from "./field-paint.js";
import { createBodies } from "./bodies.js";
import { buildOf, underBody } from "./rig.js";
import { numberColorsFor } from "./looks.js";
import { loadModel, createSkinned, SHADOW_LAYER } from "./skinned.js";
import { loadClips, createCaptured, createEyeGuard } from "./captured.js";
import { contactMade } from "./contact-made.js";
import { createMotion, createRoundQb, createCatchEase, createMeshEase, createApart, createAfter, createBefore, tackleEase, shoveEase, whoFalls, wonBy, momentOf, ballHolder, aheadX, aheadY, stepPlayClock } from "./motion.js";
import { spacingDt } from "./tape-scrub.js";
import { rememberApart } from "./tape-kept.js";
import { rememberRoundQb } from "./tape-kept-round.js";
import { createSwayed } from "./fight-sway.js";
import { createBall, centerSpot } from "./ball.js";
import { createHelmetHold } from "./helmet-hold.js";
import { unturned } from "./helmet-turn.js";
import { createFirstDraws } from "./first-draw.js";
import { createTurfArt, clipDepth } from "./turf-art.js";
import { createStadium } from "./stadium.js";
import { createInterpolator, createAngleTrack } from "./interpolate.js";
import { atmosphereFor } from "./atmosphere.js";
import { createSlim } from "./weight-scene.js";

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
// Both go once a tackle is made.
export const eyeWedgeShown = (s, { huddle = false, fog = false, eyes, coach = false } = {}) => !coach && !!s.qbEyes && s.phase !== "dead" && !contactMade(s) && !s.blind && !huddle && !fog && eyes !== s.qb.id;
export const pocketClockShown = (s, { huddle = false, coach = false } = {}) => !coach && (s.phase === "live" || s.phase === "presnap") && !!s.ball && s.ball.state === "held" && !contactMade(s) && !huddle && (s.phase === "presnap" || !!s.pressure);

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
// map size (0 = soft stretched shade under the players instead), the second shadow at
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

// What the turf shader reads, in one tiling texture: r blades of grass, g
// clumps, b broad drift. Each averages a half, so it scales the turf's
// color without moving it, and fades to nothing as it is filtered far off.
function grassDetail() {
  const S = 256;
  const clump = tileNoise(S, 48, 3, 21);
  const broad = tileNoise(S, 4, 5, 9);
  const blade = new Float32Array(S * S).fill(0.3);
  let seed = 31;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
  // Blades drawn over one another, each brighter toward its tip.
  for (let i = 0; i < 7000; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const a = rnd() * Math.PI * 2;
    const len = 4 + rnd() * 7;
    const v = 0.45 + rnd() * 0.55;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    for (let s = 0; s < len; s++) {
      const row = ((Math.floor(y + dy * s) + S) & (S - 1)) * S;
      const col = Math.floor(x + dx * s) + S;
      const lit = v * (0.5 + (0.5 * s) / len);
      for (let w = 0; w < 2; w++) {
        const o = row + ((col + w) & (S - 1));
        blade[o] = blade[o] * 0.25 + lit * 0.75;
      }
    }
  }
  const data = new Uint8Array(S * S * 4);
  [blade, clump, broad].forEach((ch, c) => {
    let mean = 0;
    for (const v of ch) mean += v;
    mean /= ch.length;
    let dev = 0;
    for (const v of ch) dev += (v - mean) ** 2;
    const k = 0.17 / Math.sqrt(dev / ch.length);
    for (let i = 0; i < ch.length; i++) data[i * 4 + c] = Math.max(0, Math.min(255, Math.round(127.5 + (ch[i] - mean) * k * 255)));
  });
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

// The turf's own shading. uTurf: x how wet, y how much snow, z 1 for the
// full detail (0 on the low rungs).
const TURF_PARS = `
        uniform sampler2D uDetail;
        uniform vec3 uTurf;
        uniform vec3 uGrassA;
        uniform vec3 uGrassB;
        uniform vec3 uLine;
        uniform float uGainEdge;
        // How much of a pixel px yards across is covered by a bar half
        // yards to either side, d yards from its middle.
        float turfBar( float d, float half_, float px ) {
          return clamp( ( min( d + px * 0.5, half_ ) - max( d - px * 0.5, -half_ ) ) / px, 0.0, 1.0 );
        }`;
const TURF_COLOR = `
        float turfWet = 0.0;
        float turfGrass = 0.0;
        {
          vec2 at = vQbW.xy;
          vec3 toEye = cameraPosition - vQbW;
          float far = length( toEye );
          vec3 eye = toEye / far;
          vec3 c = diffuseColor.rgb;
          float drift = texture2D( uDetail, mat2( 0.8, 0.6, -0.6, 0.8 ) * at / 83.0 ).b - 0.5;
          float clump = texture2D( uDetail, mat2( 0.6, -0.8, 0.8, 0.6 ) * at / 11.0 ).g - 0.5;
          float blade = 0.0;
          float stripe = mod( floor( at.y / 5.0 ), 2.0 );
          if ( uTurf.z > 0.5 ) {
            float near = 1.0 - smoothstep( 10.0, 45.0, far );
            blade = ( texture2D( uDetail, at * 1.1 ).r - 0.5 ) * near;
            blade += ( texture2D( uDetail, mat2( 0.28, 0.96, -0.96, 0.28 ) * at * 0.23 ).g - 0.5 ) * 0.4 * ( 1.0 - smoothstep( 30.0, 80.0, far ) );
            // Near the camera the painting's texels are bigger than a pixel:
            // there the lines are drawn afresh and the numbers' edges firmed.
            vec2 px = max( fwidth( at ), vec2( 0.0005 ) );
            float crisp = ( 1.0 - smoothstep( 0.03, 0.08, max( px.x, px.y ) ) ) * step( uTurf.y, 0.0 );
            float side = min( at.x, ${FIELD_WIDTH.toFixed(3)} - at.x );
            if ( crisp > 0.0 && side > 0.12 && at.y > 0.3 && at.y < 99.7 ) {
              vec3 under = mix( uGrassA, uGrassB, stripe );
              under *= 1.0 - 0.07 * ( 1.0 - mod( floor( at.x / ${(FIELD_WIDTH / 10).toFixed(4)} ), 2.0 ) );
              under *= 1.0 - 0.06 * max( 1.0 - abs( at.x - ${CENTER_X.toFixed(3)} ) / ${(CENTER_X - HASH_LEFT + 6).toFixed(3)}, 0.0 );
              float rough = blade * 0.006;
              float yard = floor( at.y + 0.5 );
              float dy = at.y - yard;
              float fifth = floor( at.y / 5.0 + 0.5 ) * 5.0;
              float d5 = at.y - fifth;
              float hx = side - ${HASH_LEFT.toFixed(3)};
              float cover;
              float close = 1.0;
              if ( abs( side - 11.0 ) < 1.2 && abs( at.y - floor( at.y / 10.0 + 0.5 ) * 10.0 ) < 2.8 && at.y > 5.0 && at.y < 95.0 ) {
                float k = clamp( ( c.r - under.r ) / ( uLine.r - under.r ), 0.0, 1.0 );
                cover = smoothstep( 0.28, 0.72, k + rough * 8.0 );
              } else {
                float tick = max( turfBar( hx, 0.33, px.x ), turfBar( side - 0.58, 0.33, px.x ) ) * turfBar( dy + rough, 0.055, px.y );
                float line = fifth > 1.0 && fifth < 99.0 ? max( turfBar( d5 + rough, 0.065, px.y ), turfBar( hx, 0.055, px.x ) * turfBar( d5, 0.4, px.y ) ) : 0.0;
                cover = mod( yard, 5.0 ) == 0.0 ? line : tick;
                float tx = at.x - ${CENTER_X.toFixed(3)};
                float ty = min( at.y, 100.0 - at.y ) - 2.005;
                cover = max( cover, turfBar( tx, 0.5, px.x ) * turfBar( ty, 0.055, px.y ) );
                float gap = mod( yard, 5.0 ) == 0.0 ? min( abs( d5 ) - 0.065, max( abs( hx ) - 0.055, abs( d5 ) - 0.4 ) ) : max( min( abs( hx ), abs( side - 0.58 ) ) - 0.33, abs( dy ) - 0.055 );
                gap = min( gap, max( abs( tx ) - 0.5, abs( ty ) - 0.055 ) );
                close = 1.0 - smoothstep( 0.1, 0.3, gap );
              }
              // Away from any marking the painting stands as it is.
              c = mix( c, mix( under, uLine, cover ), crisp * close );
            }
          }
          // Grass is what is greener than it is red or blue; the rest is paint or snow.
          turfGrass = smoothstep( 0.08, 0.3, ( c.g - max( c.r, c.b ) ) / max( c.g, 0.001 ) );
          float onField = step( 0.0, at.x ) * step( at.x, ${FIELD_WIDTH.toFixed(3)} ) * step( 0.0, at.y ) * step( at.y, 100.0 );
          // Mown stripes: the band whose blades lean away shines a little more,
          // and the two trade places when seen from the other end.
          float band = stripe * 2.0 - 1.0;
          float lean = clamp( -eye.y * 1.6, -1.0, 1.0 ) * ( 1.0 - eye.z * 0.6 );
          float graze = 1.0 - eye.z;
          float sheen = band * lean * 0.07 * onField;
          vec3 grass = c * ( 1.0 + drift * 0.16 + clump * 0.16 + blade * 0.9 + sheen );
          grass *= 1.0 + vec3( drift * 0.14 + clump * 0.05, 0.0, -drift * 0.1 );
          // A soft lift at a low angle, in the grass's own color.
          grass *= 1.0 + 0.08 * graze * graze * ( 1.0 - uTurf.x );
          vec3 paint = c * ( 1.0 + ( clump * 0.1 + blade * 0.35 ) * ( 1.0 - 0.3 * uTurf.y ) );
          turfWet = uTurf.x * ( 0.35 + 0.65 * smoothstep( -0.15, 0.2, drift + clump * 0.6 ) );
          c = mix( paint, grass, turfGrass );
          c *= mix( 1.0, mix( 0.92, 0.84, turfGrass ), uTurf.x );
          diffuseColor.rgb = c;
        }`;
const TURF_ROUGH = `
        roughnessFactor = mix( 0.95, roughnessFactor, turfWet );`;
// Grass scatters what it reflects: little of the sky's glare comes off it.
const TURF_LIGHT = `
        reflectedLight.directSpecular *= mix( 0.4, 0.85, turfWet );
        reflectedLight.indirectSpecular *= mix( 0.5, 1.0, turfWet );
        // On snow the yellow line to gain has a dark edge, never under a
        // pixel wide, so that it stands off the white.
        if ( uTurf.y > 0.0 && uGainEdge > 0.0 ) {
          float px = max( fwidth( vQbW.y ), 0.001 );
          float on = step( 0.0, vQbW.x ) * step( vQbW.x, ${FIELD_WIDTH.toFixed(3)} );
          float edge = clamp( px * 1.6, 0.16, 0.5 );
          float keep = 1.0 - 0.95 * on * turfBar( abs( vQbW.y - uGainEdge ) - 0.1 - edge * 0.5, edge * 0.5, px );
          reflectedLight.directDiffuse *= keep;
          reflectedLight.indirectDiffuse *= keep;
          reflectedLight.directSpecular *= keep;
          reflectedLight.indirectSpecular *= keep;
        }`;

// Falling rain or snow round the camera, for a game that draws none over
// the picture itself. One mesh of a few hundred quads; each drop's place
// wraps inside a box that follows the camera.
const FALLS = 1100;
export function createFalling(count = FALLS) {
  const pos = new Float32Array(count * 12);
  const corner = new Float32Array(count * 8);
  const idx = new Uint16Array(count * 6);
  let seed = 977;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
  for (let i = 0; i < count; i++) {
    const p = [rnd(), rnd(), rnd()];
    for (let k = 0; k < 4; k++) {
      pos.set(p, i * 12 + k * 3);
      corner.set([k & 1 ? 1 : -1, k & 2 ? 1 : -1], i * 8 + k * 2);
    }
    idx.set([0, 1, 2, 2, 1, 3].map((v) => v + i * 4), i * 6);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("corner", new THREE.BufferAttribute(corner, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const U = { uNow: { value: 0 }, uSnow: { value: 0 }, uDrift: { value: new THREE.Vector2() }, uTall: { value: 720 }, uColor: { value: new THREE.Vector4(1, 1, 1, 0.3) } };
  const mat = new THREE.ShaderMaterial({
    uniforms: U,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
      attribute vec2 corner;
      uniform float uNow; uniform float uSnow; uniform vec2 uDrift; uniform float uTall;
      varying vec3 vDrop;
      void main() {
        float own = fract( position.x * 91.7 + position.y * 37.3 );
        // Some fall near, most further off, so a high camera sees them too.
        float reach = mix( 14.0, 36.0, step( 0.65, own ) );
        float speed = mix( 11.0, 1.5, uSnow ) * ( 0.8 + 0.4 * fract( own * 13.1 ) );
        vec3 fall = vec3( uDrift, -speed );
        vec3 p = position * reach + fall * uNow;
        p.xy += uSnow * 0.35 * vec2( sin( uNow * 1.3 + own * 40.0 ), cos( uNow * 1.1 + own * 23.0 ) );
        p = mod( p - cameraPosition + reach * 0.5, reach ) - reach * 0.5 + cameraPosition;
        vec4 mv = viewMatrix * vec4( p, 1.0 );
        float depth = max( -mv.z, 0.1 );
        float px = 2.0 * depth / ( projectionMatrix[1][1] * uTall );
        float size = mix( 0.008, 0.024, uSnow );
        float wide = max( size, px * 0.8 );
        vec2 way = ( viewMatrix * vec4( fall, 0.0 ) ).xy;
        way = length( way ) > 0.01 ? normalize( way ) : vec2( 0.0, -1.0 );
        vec2 side = vec2( -way.y, way.x );
        float len = mix( speed * 0.018, wide, uSnow );
        mv.xy += side * corner.x * wide + way * corner.y * len;
        float edge = 1.0 - smoothstep( reach * 0.32, reach * 0.5, length( p - cameraPosition ) );
        vDrop = vec3( corner, edge * smoothstep( 1.2, 3.5, depth ) * step( 0.0, p.z ) * clamp( size / wide * 1.6, 0.35, 1.0 ) );
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec4 uColor; uniform float uSnow;
      varying vec3 vDrop;
      void main() {
        float streak = ( 1.0 - abs( vDrop.x ) ) * ( 1.0 - vDrop.y * vDrop.y );
        float flake = 1.0 - smoothstep( 0.3, 1.0, length( vDrop.xy ) );
        gl_FragColor = vec4( uColor.rgb, uColor.a * vDrop.z * mix( streak, flake, uSnow ) );
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  mesh.visible = false;
  return {
    mesh,
    set(atm, on) {
      const snow = atm.snow > 0;
      mesh.visible = !!on && (snow || atm.rain > 0);
      U.uSnow.value = snow ? 1 : 0;
      const night = atm.time === "night";
      if (snow) U.uColor.value.set(0.95, 0.96, 1, 0.85);
      else U.uColor.value.set(0.84, 0.89, 0.95, night ? 0.5 : 0.45);
    },
    move(now, wind, tall) {
      if (!mesh.visible) return;
      U.uNow.value = now % 600;
      const k = U.uSnow.value ? 0.25 : 0.4;
      U.uDrift.value.set(0.6 + (wind ? wind.x || 0 : 0) * k, 0.3 + (wind ? wind.y || 0 : 0) * k);
      U.uTall.value = tall;
    },
  };
}

// The soft shade under a player: how dark at his feet (`dark`), how far it
// reaches away from the sun (`reach`, yards) and how dark that reach is
// (`cast`). With shadow maps only
// the contact; without them it stands in for the cast shadow.
export function contactShade(atm, mapped) {
  const [x, y, z] = atm.sun.dir;
  const flat = Math.hypot(x, y) || 1;
  const overcast = atm.rain > 0 || atm.snow > 0;
  const night = atm.time === "night";
  const out = { dx: -x / flat, dy: -y / flat, dark: overcast ? 0.5 : 0.42, reach: 0, cast: 0 };
  if (mapped) return out;
  out.dark = 0.62;
  out.reach = Math.min(2.6, (1.7 * flat) / z) * (overcast && !night ? 0.6 : 1);
  out.cast = night ? 0.4 : overcast ? 0.3 : 0.62;
  return out;
}

// detail: uniforms for the turf's own shading (the field only).
// dress: crisp fragment-level limb bands (two-tone socks, spatting, partial sleeves).
function patchVision(material, U, detail = null, dress = false) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U);
    if (detail) Object.assign(shader.uniforms, detail);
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
        ${detail ? TURF_PARS : ""}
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
          ? `#include <map_fragment>${TURF_COLOR}`
          : "#include <map_fragment>"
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
    if (detail)
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>${TURF_ROUGH}`)
        .replace("#include <aomap_fragment>", `#include <aomap_fragment>${TURF_LIGHT}`);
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
export function createScene({ canvas, antialias = true, small = false, sidelines = !small, strict = false, players = "skinned", motion: moves = "captured", calmCrowd = false, vibrant = false, cheerCrowd = true, finePoles = false, precipitation = false, weight = null }) {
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
  // (weight-scene.js: First Person's lighter scene.)
  const slim = weight ? createSlim(weight, renderer) : null;
  const std = (o) => patchVision(new THREE.MeshStandardMaterial(o), U);

  // The field.
  const fieldCanvas = document.createElement("canvas");
  const texH = small ? 3072 : 4096;
  fieldCanvas.height = texH;
  fieldCanvas.width = Math.round((texH * (TEX.x1 - TEX.x0)) / (TEX.y1 - TEX.y0) / 64) * 64;
  const fieldTex = new THREE.CanvasTexture(fieldCanvas);
  fieldTex.colorSpace = THREE.SRGBColorSpace;
  fieldTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const turfU = { uDetail: { value: grassDetail() }, uTurf: { value: new THREE.Vector3(0, 0, 1) }, uGrassA: { value: new THREE.Color() }, uGrassB: { value: new THREE.Color() }, uLine: { value: new THREE.Color() }, uGainEdge: { value: 0 } };
  const fieldMat = patchVision(new THREE.MeshStandardMaterial({ map: fieldTex, roughness: 0.94, metalness: 0 }), U, turfU);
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
  if (slim) slim.field({ tex: fieldTex, canvas: fieldCanvas, mat: fieldMat, size: fieldSize });

  // Scrimmage and the line to gain, laid on the turf like the TV lines.
  const lineGeo = new THREE.PlaneGeometry(1, 1);
  const mkLine = (color, opacity) => {
    const m = new THREE.Mesh(lineGeo, patchVision(new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), U));
    m.renderOrder = 2;
    scene.add(m);
    return m;
  };
  const losLine = mkLine("#2d76ee", 0.85);
  const gainLine = mkLine("#ffd400", 0.9);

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
  const PLATE = { cell: 128, across: 8, down: 4 };
  const plateCanvas = document.createElement("canvas");
  plateCanvas.width = PLATE.cell * PLATE.across;
  plateCanvas.height = PLATE.cell * PLATE.down;
  const plateTex = new THREE.CanvasTexture(plateCanvas);
  plateTex.colorSpace = THREE.SRGBColorSpace;
  plateTex.anisotropy = maxAniso;
  const plateMat = std({ map: plateTex, emissive: 0xffffff, emissiveMap: plateTex, emissiveIntensity: 0.26, transparent: true, alphaTest: 0.42, roughness: 0.62, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -1.5 });
  const plateFill = { O: "#ffffff", D: "#ffffff" };
  const plateOutline = { O: null, D: null };
  const plateWeight = { O: 0.08, D: 0.08 };
  const plates = {
    material: plateMat,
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
        const y = Math.floor(at / PLATE.across) * PLATE.cell;
        g.clearRect(x, y, PLATE.cell, PLATE.cell);
        paintNumber(g, num, x, y, PLATE.cell, plateFill[side] || plateFill.O, plateOutline[side] || null, plateWeight[side] || 0.08);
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
  let bodies = createBodies({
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
  let drawnBody = bodies.group.children.find((o) => o.isMesh && !o.isInstancedMesh && o.material.vertexColors);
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
  // Abrupt changes in the simulation's paths are taken up over a few
  // frames (interpolate.js). The catch keeps its own ease, and the
  // quarterback, whose eyes the picture can sit in, and a back on a play
  // fake, whom First Person moves off the lens, are left exactly on theirs.
  let interpFor = null;
  const interp = createInterpolator({
    step: DT,
    soften: { hop: 0.3 },
    skipHop: (st, id) => !!st.catchFrom && st.catchFrom.id === id && Math.abs(st.t - st.catchFrom.t) < 0.1,
    exact: (p) => p.pos === "QB" || ((p.pos === "RB" || p.pos === "FB") && interpFor.eyes !== undefined && interpFor.fake),
  });
  interpFor = { eyes: undefined, fake: false };
  const coneTurn = createAngleTrack({ step: DT, sweep: 40 });
  let cone = null;
  let coneOf = null;
  const meshEase = createMeshEase();
  const apart = rememberApart(createApart());
  const roundQb = rememberRoundQb(createRoundQb());
  // (After the whistle a man who was going round the quarterback starts
  // from where that had him.)
  const apartOrRound = {
    get(id) {
      const a = apart.get(id);
      const o = roundQb.get(id);
      return o ? [(a ? a[0] : 0) + o[0], (a ? a[1] : 0) + o[1]] : a;
    },
    gliding: (id) => apart.gliding(id),
  };
  const sway = createSwayed();
  const apartAtWhistle = sway.with(apartOrRound);
  const under = [0, 0];
  const presnapOff = new Map();
  const eyeGuard = createEyeGuard();
  const helmetHold = createHelmetHold();
  const after = createAfter();
  const before = createBefore();
  const spots = new Map();
  const lying = [];
  const playClock = { at: null, t: null, offense: null, tape: false, phase: null, rewound: false };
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
          helmet: std(helmetOpts),
          stripe: std(stripeOpts),
          mask: std(maskOpts),
          ...gearMaterials,
        },
        numbers: plates,
        store: slim && slim.held,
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

  const ball = createBall(slim ? slim.ball(std) : std);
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
    l.shadow.bias = -0.0006;
    l.shadow.normalBias = 0.03;
    l.shadow.radius = 3;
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

  const stadium = createStadium({ scene, renderer, small, sidelines, calmCrowd, vibrant, cheerCrowd, finePoles, slim: slim && slim.stadium });
  const falling = precipitation ? createFalling(small ? FALLS / 2 : FALLS) : null;
  if (falling) scene.add(falling.mesh);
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
    const set = (l, cfg, casts, drawn) => {
      if (l.visible !== !!cfg) uncompiled = true;
      l.visible = !!cfg;
      l.castShadow = !!cfg && casts;
      drawShadow(l, l.castShadow && drawn ? rung.shadow : 0);
      if (slim) slim.shadow(l, l.castShadow && drawn ? rung.shadow : 0);
      if (!cfg) return;
      l.color.set(cfg.color);
      l.intensity = cfg.intensity;
    };
    set(key, atm.sun, true, rung.shadow > 0);
    // (A small screen draws no shadow of the second light on any rung, and
    // stays small for as long as this scene lasts: its programs do without.)
    set(second, atm.second, !small, rung.shadow > 0 && rung.second);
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
      turfU.uTurf.value.x = atm.rain;
      turfU.uTurf.value.y = atm.snow;
      if (falling) falling.set(atm, rung.shadow > 0);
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
      plateMat.emissiveIntensity = numLift;
      U.uVisTint.value.set(atm.time === "night" ? "#020308" : "#141a26");
      U.uVisAmt.value.set(atm.time === "night" ? 0.66 : 0.5, 0.9);
      applyLights();
    }
    stadium.setTheme(theme, atm);
    const fk = `${theme.home.abbr}|${atm.palette}|${atm.snow}${slim ? slim.fieldTag() : ""}`;
    if (fk !== fieldKey) {
      [fieldCanvas.width, fieldCanvas.height] = fieldSize;
      fieldKey = fk;
      const pal = PALETTES[atm.palette];
      turfU.uGrassA.value.set(pal.a);
      turfU.uGrassB.value.set(pal.b);
      turfU.uLine.value.set(pal.line);
      (slim ? slim.paintField : paintField)(fieldCanvas, { palette: PALETTES[atm.palette], home: { primary: theme.home.primary, secondary: theme.home.secondary, label: theme.home.label }, snow: atm.snow });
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
  const rungNow = (k) => (slim ? slim.rung(rungFor(k, small), k, dpr) : rungFor(k, small));
  if (slim)
    slim.on(() => {
      rung = rungNow(rungIndex);
      applySize();
      applyLights();
    });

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
    const eyesOn = view.vision;
    const presnap = s.phase === "presnap";
    const aids = view.aids || {};

    // Lines.
    losLine.scale.set(FIELD_WIDTH, 0.22, 1);
    losLine.position.set(FIELD_WIDTH / 2, s.los, 0.012);
    gainLine.scale.set(FIELD_WIDTH, 0.22, 1);
    gainLine.position.set(FIELD_WIDTH / 2, s.los + s.togo, 0.014);
    gainLine.visible = frame.lines !== false && s.los + s.togo < 100;
    losLine.visible = frame.lines !== false;
    turfU.uGainEdge.value = gainLine.visible ? gainLine.position.y : 0;

    // Where he looks turns only on the simulation's steps. Drawn, the cone
    // sweeps between them; what is remembered of the defense is untouched.
    let vis = eyesOn;
    if (eyesOn && eyesOn.v && !tape && !view.replay) {
      cone = { ...eyesOn.v, angle: coneTurn.sample(s.offense, s.t, eyesOn.v.angle, lead, !!frame.cut || coneOf !== s.offense) };
      if (s.qb && Math.abs(s.qb.x - cone.x) + Math.abs(s.qb.y - cone.y) < 0.01) {
        cone.x = aheadX(s.qb, lead);
        cone.y = aheadY(s.qb, lead);
      }
      coneOf = s.offense;
      vis = { ...eyesOn, v: cone };
    } else coneOf = null;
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
      roundQb.reset();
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
    ctx.gentleTurns = true;
    // Scrambling freely, the body under his helmet faces where he looks.
    if (play.free && frame.eyes !== undefined && frame.eyes !== null && camera && play.qb && Math.hypot(camera.position.x - play.qb.x, camera.position.y - play.qb.y) < 4) {
      camera.getWorldDirection(camFwd);
      if (Math.hypot(camFwd.x, camFwd.y) > 1e-3) ctx.eyesYaw = unturned(Math.atan2(camFwd.y, camFwd.x), frame.helmet && frame.helmet.headTurn);
    }
    const ph = play.phase;
    const flowing = !tape && !ctx.replay && !ctx.huddle && (ph === "live" || ph === "air" || ph === "yac");
    if (flowing) {
      interpFor.eyes = frame.eyes;
      interpFor.fake = !!(s.drop && s.drop.fake > 0);
      interp.sample(s, pLead, { cut });
    } else interp.reset();
    // A receiver the simulation has just put on the ball is drawn easing
    // onto it.
    // (A tape that doesn't say what it is showing is timed from the frame the
    // ball is first drawn caught.)
    const eased = catchEase.update(play, { now, lead: pLead, replay: ctx.replay && !tape, deadFor: tape ? 0 : ctx.deadFor, cut: deadJump || (rewound && ctx.replay) });
    // And a back in the mesh is drawn stepping in to the ball.
    const meshed = meshEase.update(play, now, deadJump || rewound, ctx.replay, tape);
    // And a man who made the tackle from a step off, diving the rest.
    const lunged = tackleEase(play, ctx.fallers, ctx.deadFor);
    // Or the man run out of bounds going over the sideline.
    const out = shoveEase(play, ctx.replay ? 0 : ctx.deadFor) || [];
    sway.frame(play, play.t + pLead);
    if (!tailActive) after.update(play, { deadFor: ctx.deadFor, dt, replay: ctx.replay, fallers: ctx.fallers, down: captured ? captured.down : null, bodies: lying, apart: apartAtWhistle, scale: figScale, shoved: out, huddle: ctx.huddle, eyes: frame.eyes, home: theme && theme.road ? "D" : "O" });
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
      const tr = flowing && !on ? interp.get(p.id) : null;
      if (tr && tr.soft) {
        it.x = tr.x;
        it.y = tr.y;
      }
      if (on && on !== run) {
        it.x += on.dx;
        it.y += on.dy;
      } else sway.add(it);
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
      const spaceDt = spacingDt(play, playDt);
      roundQb.frame(play, pLead, frame.eyes, figScale, dt);
      roundQb.update(list, play, { scale: figScale, dt: spaceDt, lead: pLead, cut, eyes: frame.eyes });
      apart.frame(play, pLead, frame.eyes, figScale, dt);
      apart.update(list, figScale, dt, cut, !presnap, spaceDt);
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
    // The hands and ball he sees from his own helmet. While the game keeps
    // his body out of sight under center, his arms alone are drawn there.
    let hold = null;
    let standIn = null;
    let mine = null;
    if (frame.helmet) {
      mine = list.find((it) => it.p.id === frame.eyes) || null;
      if (!mine && hide && hide.has(frame.eyes) && skinned) standIn = mine = helmetHold.standIn(ctx, frame.helmet, theme.offense, built(s.qb, theme.offense), cold);
      if (mine && !mine.hideBody) hold = mine.hold = helmetHold.begin(ctx, frame.helmet, mine.pose.kind, { cut, standIn: !!standIn });
      // (At the whistle his arms alone stay a moment, lowering the ball.)
      else if (mine && play.phase === "dead" && !ctx.replay && drawnAs !== "drawn") hold = mine.hold = helmetHold.begin(ctx, frame.helmet, mine.pose.kind, { cut: ctx.snap });
      else helmetHold.begin(ctx, null, "");
      if (standIn && hold) list.push(standIn);
      else standIn = null;
    }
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
    // His own arms are drawn in full on every rung, made ready before the snap.
    const ownArms = frame.helmet && skinned && !ctx.driven && !ctx.huddle && s.qb && frame.eyes === s.qb.id;
    if (ownArms && mine) {
      mine.soon = true;
      if (hold) {
        mine.near = true;
        mine.spare = !rung.near;
      }
    }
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
      if (slim && drawnAs === "drawn") [bodies, drawnBody] = [slim.drop(bodies), null];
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
    if (standIn) info.delete(standIn.p.id);
    const me = captured && frame.eyes !== undefined ? info.get(frame.eyes) : null;
    if (eyeGuard.clear(list, me ? frame.eyes : undefined, now, me ? me.eye : null, ctx.snap)) info = draw();
    if (fitted && !running && drawnAs === "skinned") skinned.prepare(list, READY_MS);
    if (ownArms && fitted && !running && !mine) skinned.prepare(list.concat({ p: s.qb, uni: theme.offense, cold, build: built(s.qb, theme.offense), soon: true }), READY_MS);
    else if (ownArms && fitted && !running && drawnAs === "far") skinned.prepare([mine], READY_MS);
    playersMs += (performance.now() - t0 - playersMs) * 0.1;
    ghosts.update(ghostList, figScale);

    // The ball.
    const holder = ballHolder(play);
    const hi = holder && info.get(holder.id);
    // While he is still easing onto it, the ball stays where it was caught
    // and his hands come to it.
    const grip = hold && hold.ball && holder === play.qb && (play.ball.state === "held" || play.ball.state === "air") ? hold.ball : null;
    const held = grip ? grip.at : hi && eased && holder.id === eased.id ? [hi.ball[0] - eased.dx, hi.ball[1] - eased.dy, hi.ball[2]] : hi ? hi.ball : null;
    // Before the snap the ball sits at the line under the center's hands;
    // remember where he had it so the snap flies from that spot even as he
    // comes out of his stance on the first live frame.
    if (play.phase === "presnap") snapFrom = centerSpot(play, info.get("o_C"), !!view.huddle);
    else if (frame.cut || ctx.replay || !snapFrom || Math.hypot(snapFrom.x - play.ballX, snapFrom.y - play.los) > 1) snapFrom = { x: play.ballX, y: play.los - 0.055, z: 0.15, spotted: false };
    // Thrown, it leaves his hand a moment after the simulation lets it go.
    const passer = play.ball.state === "air" && play.throwInfo ? info.get(play.qb.id) : null;
    const faced = holder && play.free && frame.eyes === holder.id ? list.find((it) => it.p.id === holder.id && it.pose.helmet) : null;
    const ballAt = ball.update(play, held, frame.ballScale || 1, camera, faced ? faced.pose.face : holder ? holder.facing : undefined, lead, ctx.replay ? 0 : ctx.deadFor, passer ? passer.ball : null, { from: snapFrom, huddle: !!view.huddle, qbHeld: holder === play.qb, inEyes: frame.eyes !== undefined && !!holder && frame.eyes === holder.id, replay: !!ctx.replay, hold: grip });
    if (standIn) list.pop();

    // Art on the turf.
    art.begin();
    const shade = contactShade(atm, rung.shadow > 0);
    // (The quarterback seen from outside has his shadow and his ring under
    // his drawn body.)
    const qbBody = frame.eyes === undefined ? list.find((it) => it.p.id === s.qb.id && it.J) || null : null;
    if (qbBody) underBody(qbBody.J, qbBody.x, qbBody.y, under);
    if (!view.huddle) drawFlag(art, play, figScale);
    for (const it of list) {
      if (it.hideBody) continue;
      const x = it === qbBody ? under[0] : it.x;
      const y = it === qbBody ? under[1] : it.y;
      const lyingDown = it.pose.kind === "down";
      if (shade.reach && !lyingDown) {
        const r = shade.reach * figScale;
        art.blob(x + shade.dx * r * 0.5, y + shade.dy * r * 0.5, r * 0.5 + 0.4 * figScale, 0.5 * figScale, shade.dx, shade.dy, shade.cast);
      }
      const r = (rung.shadow ? 0.72 : 0.8) * figScale * (lyingDown ? 1.3 : 1);
      art.blob(x, y, r, r, 1, 0, shade.dark);
      if (it === qbBody && !lyingDown) {
        for (const L of it.J.legs) {
          const lift = Math.max(0, Math.min(1, 1 - (L.ankle[2] / it.J.k - 0.085) / 0.2));
          if (lift > 0.05) art.blob((L.ankle[0] + L.toe[0]) / 2, (L.ankle[1] + L.toe[1]) / 2, 0.24 * figScale, 0.24 * figScale, 1, 0, shade.dark * 0.8 * lift);
        }
      }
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
        const head = read ? 1.25 : 1.0;
        if (atm.snow > 0) art.line(pts, "#101418", w + 0.24, 0.7 * a, dash, head + 0.1);
        else art.line(pts, "#101418", w + 0.16, 0.36 * a, dash, head);
        art.line(pts, read ? readColor(rt.readNum) : "#f4f6fa", w, (read ? 0.95 : 0.82) * a, dash, read ? 1.1 : 0.85);
      }
    }
    // (Written out here and below: scripts/qb-gfx-overlay.test.js runs this
    // block on its own.)
    if (((s.phase === "live" && !(s.tackle && s.t >= s.tackle.t0)) || s.phase === "air") && view.knownRoutes) {
      // He still knows where his routes go when he isn't looking at them
      // (all of them, faintly, when the vision fog is off).
      for (const rt of view.knownRoutes) {
        if (rt.block || !rt.readNum) continue;
        const r = s.byId[rt.id];
        if (!r || r.status === "blocking" || (vis && seen(vis.v, r.x, r.y) >= 1)) continue;
        art.line([{ x: rt.x, y: rt.y }, ...rt.pts], readColor(rt.readNum), 0.2, 0.42, [0.5, 0.5]);
      }
    }
    if ((s.phase === "live" && !(s.tackle && s.t >= s.tackle.t0)) && aids.ghost > 0) {
      for (const r of s.receivers) {
        if (r.status === "blocking" || !r.readNum || (vis && seen(vis.v, r.x, r.y) < 1)) continue;
        const pts = [];
        for (let k = 0; k <= 6; k++) pts.push(predictRoute(r, (k / 6) * aids.ghost, s));
        art.line(pts, readColor(r.readNum), 0.22, 0.6, [0.4, 0.35]);
      }
    }
    const coach = !!view.coach;
    // His eyes, when the fog is off and the picture isn't from his helmet or a coach's view.
    if (eyeWedgeShown(s, { huddle: view.huddle, fog: !!vis, eyes: frame.eyes, coach })) art.wedge(flowing ? aheadX(s.qb, lead) : s.qb.x, flowing ? aheadY(s.qb, lead) : s.qb.y, flowing ? coneTurn.sample(s.offense, s.t, s.qbEyes.angle, lead, cut) : s.qbEyes.angle, 0.16, 16, "#ffffff", 0.1 + Math.min(s.qbEyes.stare || 0, 1.2) * 0.1);
    // The pocket clock under the quarterback: how long until he is hit
    // (full at the line, before anyone is coming).
    if (pocketClockShown(s, { huddle: view.huddle, coach })) {
      const frac = presnap ? 1 : Math.max(0, Math.min(1, s.pressure.ttc / 2.6));
      const col = frac > 0.55 ? "#3ddc84" : frac > 0.3 ? "#ffd23f" : "#ff4d4d";
      const rx = qbBody ? under[0] : aheadX(s.qb, lead);
      const ry = qbBody ? under[1] : aheadY(s.qb, lead);
      art.ring(rx, ry, 1.35, 0.1, "#ffffff", 0.2);
      art.ring(rx, ry, 1.35, 0.17, col, 0.95, 40, 1.35, frac);
    }
    if (view.keyDefender && s.byId[view.keyDefender]) {
      const d = s.byId[view.keyDefender];
      art.ring(sway.x(d, aheadX(d, lead)), sway.y(d, aheadY(d, lead)), 1.4, 0.12, "#ffd600", 0.9);
    }
    if (view.hoverId && s.byId[view.hoverId]) {
      const h = s.byId[view.hoverId];
      art.ring(sway.x(h, aheadX(h, lead)), sway.y(h, aheadY(h, lead)), 0.95 * figScale, 0.1, "#ffffff", 0.9);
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
    stadium.setSnap(frame.board ? { los: s.los, togo: s.togo, down: s.down, ballX: s.ballX, board: frame.board } : s);
    // (The sideline of the side that has just scored, or taken the ball
    // away, is on its feet: the home team's is at x = 0.)
    const won = play.phase === "dead" && !ctx.replay ? wonBy(play) : null;
    stadium.react(won ? ((won === "O") === !(theme && theme.road) ? -1 : 1) : 0, ctx.deadFor);
    stadium.update(camera.position.y, frame.cheer || 0, now, s.weather ? s.weather.wind : null, ballAt ? ballAt.y : s.los);
    if (falling) falling.move(now, s.weather ? s.weather.wind : null, H * dpr * rung.scale);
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
      if (slim) rung = rungNow(rungIndex);
      applySize();
    },
    setQuality(i) {
      const k = Math.max(0, Math.min(RUNGS.length - 1, i | 0));
      if (k === rungIndex) return;
      rungIndex = k;
      rung = rungNow(k);
      applySize();
      applyLights();
      stadium.setDetail(rung.sidelines);
      turfU.uTurf.value.z = rung.shadow > 0 ? 1 : 0;
      if (falling && atm) falling.set(atm, rung.shadow > 0);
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
        ...(slim ? { weight: slim.stats() } : {}),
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
      if (slim) slim.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
