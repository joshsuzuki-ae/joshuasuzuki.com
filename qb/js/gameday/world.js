// The Gameday world, for any game that wants to put its own camera in it:
// QB1's main game uses it through index.js (the broadcast cameras and the
// labels), the first-person game mounts it with an eye-level camera, HC1 can
// do either. One stadium, one set of players, one way of moving; each game
// brings its camera, its inputs and its own page.
//
//   import { createWorld } from "./js/gameday/world.js";
//   const world = createWorld(canvas);
//   const camera = world.camera({ fov: 62, near: 0.08 });
//   // every frame:
//   world.resize(cssWidth, cssHeight, pixelRatio);
//   const { players, ball } = world.draw({ state, theme, now, eyes: state.qb.id }, camera);
//
// Units are field yards: x across (0 to 53.33), y downfield (0 and 100 are
// the goal lines), z up. Cameras are three.js cameras with z up.
import * as THREE from "./vendor/three.module.min.js";
import { createScene, RUNGS } from "./scene.js";
import { createSteadyEye, seatedWithin } from "./interpolate.js";
import { restScene } from "./weight-rest.js";

export { THREE };
// The credit lines the players' model and motion ask for: a game that
// mounts the world shows them somewhere (QB1's are on its How to play
// screen).
export { CREDITS } from "./credits.js";

// Quality rungs, best first (see scene.js): 0 is full resolution with soft
// shadows, 3 is half resolution without shadow maps, and the last, 4, is 3
// at fewer pixels still.
export const QUALITY = RUNGS.length;

const v = new THREE.Vector3();

// How near where his eyes were a camera has to be, over the ground, to count
// as sitting in them (yards).
const SEATED = 0.2;

// A camera in a player's head is aimed from where draw() last said his eyes
// were, which is a frame ago: at a run that is a hand's width behind him at
// sixty frames a second and most of a yard at ten, and from there his own
// hands, the ball or the back of his neck fill the picture. So draw() takes
// it with him over the ground. `at` is where the camera is, `was` where his
// eyes were when it was aimed and `now` where they are (each [x, y, ...]).
// Returns where it goes, or null if it isn't in his eyes. Height is left to
// the game, which may ease it.
export function carried(at, was, now, frame = null) {
  if (!was || !now || Math.hypot(at[0] - was[0], at[1] - was[1]) > seatedWithin(frame, SEATED)) return null;
  return [at[0] + now[0] - was[0], at[1] + now[1] - was[1]];
}

// canvas: the canvas to draw on (the world owns its WebGL context).
// opts: antialias (default true), small (true on small screens: a lighter
// field texture, smaller shadows, no second night shadow or gear shadows,
// and fewer detailed bodies), sidelines (default !small; pass true to keep
// the benches and sideline people on small screens), strict (refuse a
// software-only WebGL; throws if the context can't be had), players
// ("drawn" for the bodies drawn in code on every rung; the default is the
// modeled character), motion ("eased" for poses eased together; the
// default is recorded motion) and finePoles (true draws the goalposts and
// the aisle handrails so that they stay whole with antialias off; default
// false) and precipitation (falling rain and snow drawn in the world;
// default true, since a game that mounts the world itself has no overlay
// drawing them as QB1 does). See scene.js.
export function createWorld(canvas, opts = {}) {
  const small = !!opts.small;
  const sidelines = opts.sidelines === undefined ? !small : !!opts.sidelines;
  const scene = createScene({ canvas, antialias: opts.antialias !== false, small, sidelines, strict: !!opts.strict, players: opts.players === "drawn" ? "drawn" : "skinned", motion: opts.motion === "eased" ? "eased" : "captured", calmCrowd: !!opts.calmCrowd, vibrant: !!opts.vibrant, cheerCrowd: opts.cheerCrowd !== false, finePoles: !!opts.finePoles, precipitation: opts.precipitation !== false, weight: opts.weight || null });
  let W = 1;
  let H = 1;
  let lost = null;
  let disposed = false;
  if (opts.weight) restScene(scene, canvas, opts.weight);
  canvas.addEventListener("webglcontextlost", (ev) => {
    ev.preventDefault();
    if (!disposed && lost) lost();
  });
  const view = {};
  // Whose eyes the last frame was drawn from, and where they were.
  let seat = null;
  const steady = createSteadyEye();
  let steadyAt = 0;
  // Where the camera will be once it is carried with his eyes, for the
  // hands and the ball he sees from there (helmet-hold.js).
  const lens = { windup: null, bob: 1, view: null, at: [0, 0, 0], f: [0, 1, 0], r: [1, 0, 0], u: [0, 0, 1], half: 0.65, aspect: 1 };

  return {
    // A perspective camera set up for this world (z up). Aim it with
    // camera.position.set(x, y, z) and camera.lookAt(x, y, z), or set
    // camera.quaternion yourself; draw() reads it as it is.
    camera({ fov = 50, near = 0.3, far = 1700 } = {}) {
      const c = new THREE.PerspectiveCamera(fov, W / H, near, far);
      c.up.set(0, 0, 1);
      return c;
    },
    // CSS size of the canvas and the device pixel ratio to draw at (the
    // quality rung scales it down from there).
    resize(width, height, pixelRatio = 1) {
      W = width;
      H = height;
      scene.resize(width, height, pixelRatio);
    },
    // 0 (best) to QUALITY - 1.
    setQuality(rung) {
      scene.setQuality(rung);
    },
    // Draws one frame through `camera` and returns where things ended up:
    //   players: Map of player id to { head, eye, look, chest, hands, ball,
    //     kind } in field yards (head is the top of the helmet, eye a point
    //     between the eyes, look the way the head faces, ball where a ball
    //     sits in his hands, kind the pose he is in);
    //   ball: { x, y, z, flying } or null when it isn't drawn.
    //
    // frame:
    //   state    the simulation state (required)
    //   theme    from resolveTheme() in js/render/teams.js (required): teams,
    //            kickoff time and weather
    //   now      seconds, any steady clock; drives breathing and easing
    //   lead     seconds since the simulation's last tick, to draw players
    //            and ball between ticks (default 0)
    //   huddle   true while the offense is in the huddle
    //   replay   true on a replay (nobody falls at its end)
    //   tape     on the teach tape, what it is showing (snap-flow's
    //            flow.tape: { t, step, fraction, phase }); the players are
    //            posed as they were at that moment (blocks, the throw, the
    //            catch) and drawn between its recorded steps. Leave it out
    //            and a replay is drawn running and standing only.
    //   cheer    how loud the crowd is, 0 to 1: above 0.25 it is on its
    //            feet (default 0)
    //   cut      true on a frame where the picture jumps (a new play, a
    //            camera cut): poses snap instead of easing
    //   scale    players beyond true size (default 1); ballScale likewise
    //   eyes     id of the player the camera sits in: drawn without his
    //            head or helmet, still casting a whole shadow. A camera put
    //            where draw() last said his eyes were is moved over the
    //            ground to where they are in this frame (see carried). He
    //            is drawn where the simulation has him (other men are
    //            eased out of his way, never he out of theirs), and nobody
    //            else's helmet, trunk, arm or leg is drawn within 0.14 yd
    //            of his eyes: keep the camera's near distance under that
    //   eyesUp   how far above his eyes the camera is carried, when it is
    //            (yards, default 0): the ball he holds in the pocket is
    //            carried that much higher, so it stays in the picture
    //   steadyEye  true: while the ball is in the air
    //            and run with, his eye is steadied over his body
    //   windup   { id, lob } while a throw is being held, so the hands
    //            seen from his helmet start back
    //   handBob  0..1: how much those hands bob with his steps (default 1)
    //   headTurn { on, yaw, speed, side, way, t, fake, kind, cut } while the
    //            camera is turned off his look on a play fake (helmet-turn.js)
    //   hide     Set of ids not drawn at all
    //   fallers, deadFor   who goes down at the whistle and seconds since it
    //            blew, if the game keeps those itself (default: the world
    //            works them out)
    //   focus    [x, y] the shadows and the night light center on (default:
    //            fifteen yards downfield of the quarterback)
    //   lines    false to leave out the scrimmage and first-down lines
    //   vision   QB1's vision cone ({ v, mem, now }) to grey out what he
    //            isn't looking at; leave out for none
    //   coach    true to omit the quarterback's own cues (vision wedge,
    //            pocket clock, play-fake blindfold, pressure vignette); off
    //            by default
    //   art      what to draw on the turf, as on QB1's view: routes,
    //            knownRoutes, focusId, hoverId, keyDefender, reveal, tele,
    //            aids. Leave out for a bare field.
    draw(frame, camera) {
      const s = frame.state;
      for (const k of Object.keys(view)) delete view[k];
      if (frame.art) Object.assign(view, frame.art);
      view.theme = frame.theme;
      view.huddle = !!frame.huddle;
      view.replay = !!frame.replay;
      view.tape = frame.tape || null;
      view.vision = frame.vision || null;
      view.coach = !!(frame.coach || (frame.art && frame.art.coach));
      if (camera.aspect !== W / H) {
        camera.aspect = W / H;
        camera.updateProjectionMatrix();
      }
      camera.updateMatrixWorld(true);
      // His eye steadied over his body, worked out once a frame.
      let steadied = null;
      const steadyOf = (eye) => {
        if (steadied) return steadied;
        const p = s.byId[frame.eyes];
        const lead = Math.min(0.05, Math.max(0, frame.tape ? frame.tape.fraction / 60 : frame.lead || 0));
        const bx = p.x + (p.vx || 0) * lead;
        const by = p.y + (p.vy || 0) * lead;
        const phase = frame.tape ? frame.tape.phase : s.phase;
        const at = frame.now || 0;
        const fresh = !!frame.cut || !seat || seat.id !== frame.eyes;
        const o = steady.place(eye[0] - bx, eye[1] - by, Math.min(0.1, Math.max(0, at - steadyAt)), phase === "air" || phase === "yac", fresh);
        steadyAt = at;
        steadied = o[0] !== eye[0] - bx || o[1] !== eye[1] - by ? [bx + o[0], by + o[1], eye[2]] : eye;
        return steadied;
      };
      let helmet = null;
      if (frame.steadyEye && s.qb && frame.eyes === s.qb.id && !view.coach && s.byId && s.byId[frame.eyes]) {
        const e = camera.matrixWorld.elements;
        lens.r = [e[0], e[1], e[2]];
        lens.u = [e[4], e[5], e[6]];
        lens.f = [-e[8], -e[9], -e[10]];
        lens.half = Math.tan((camera.fov * Math.PI) / 360);
        lens.aspect = camera.aspect;
        lens.windup = frame.windup || null;
        lens.bob = Number.isFinite(frame.handBob) ? frame.handBob : 1;
        lens.headTurn = frame.headTurn;
        lens.view = (eye) => {
          const c = [camera.position.x, camera.position.y];
          const to = eye && seat && seat.id === frame.eyes ? carried(c, seat.eye, steadyOf(eye), frame) : null;
          lens.at = [to ? to[0] : c[0], to ? to[1] : c[1], camera.position.z];
          return lens;
        };
        helmet = lens;
      }
      const out = scene.update({
        state: s,
        view,
        now: frame.now || 0,
        figScale: frame.scale || 1,
        ballScale: frame.ballScale || frame.scale || 1,
        focus: frame.focus || [s.qb.x, s.qb.y + 15],
        camera,
        cut: !!frame.cut,
        lead: frame.lead || 0,
        cheer: frame.cheer || 0,
        eyes: frame.eyes,
        eyesUp: frame.eyesUp,
        hide: frame.hide,
        fallers: frame.fallers,
        deadFor: frame.deadFor,
        lines: frame.lines,
        board: frame.board || null,
        helmet,
      });
      const me = frame.eyes === undefined ? null : out.info.get(frame.eyes);
      if (steadied && me && me.eye) me.eye = steadied;
      else if (frame.steadyEye && me && me.eye && s.byId[frame.eyes]) {
        const p = s.byId[frame.eyes];
        const lead = Math.min(0.05, Math.max(0, frame.tape ? frame.tape.fraction / 60 : frame.lead || 0));
        const bx = p.x + (p.vx || 0) * lead;
        const by = p.y + (p.vy || 0) * lead;
        const phase = frame.tape ? frame.tape.phase : s.phase;
        const at = frame.now || 0;
        const fresh = !!frame.cut || !seat || seat.id !== frame.eyes;
        const o = steady.place(me.eye[0] - bx, me.eye[1] - by, Math.min(0.1, Math.max(0, at - steadyAt)), phase === "air" || phase === "yac", fresh);
        steadyAt = at;
        if (o[0] !== me.eye[0] - bx || o[1] !== me.eye[1] - by) me.eye = [bx + o[0], by + o[1], me.eye[2]];
      }
      const to = me && seat && seat.id === frame.eyes ? carried([camera.position.x, camera.position.y], seat.eye, me.eye, frame) : null;
      if (to) {
        camera.position.x = to[0];
        camera.position.y = to[1];
        camera.updateMatrixWorld(true);
      }
      seat = me ? { id: frame.eyes, eye: me.eye } : null;
      scene.render(camera);
      return { players: out.info, ball: out.ballAt };
    },
    // A point in the world to CSS pixels on the canvas, or null behind the
    // camera. For labels drawn over the picture.
    screen(camera, x, y, z = 0) {
      v.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
      const depth = -v.z;
      if (depth < camera.near) return null;
      v.applyMatrix4(camera.projectionMatrix);
      return { x: (v.x * 0.5 + 0.5) * W, y: (0.5 - v.y * 0.5) * H, depth };
    },
    // CSS pixels on the canvas to the point on the turf under them, or null
    // above the horizon. For clicks and taps.
    ground(camera, sx, sy) {
      v.set((sx / W) * 2 - 1, 1 - (sy / H) * 2, 0.5).unproject(camera);
      const dz = v.z - camera.position.z;
      if (dz >= -1e-4) return null;
      const t = -camera.position.z / dz;
      return { x: camera.position.x + (v.x - camera.position.x) * t, y: camera.position.y + (v.y - camera.position.y) * t };
    },
    // Called if the browser takes the WebGL context away.
    onLost(fn) {
      lost = fn;
    },
    // { calls, triangles, rung, scale, shadow } for the last frame, and the
    // graphics card's name.
    stats: () => scene.stats(),
    retryPlayers: () => scene.retryPlayers(),
    gpu: () => scene.gpu(),
    dispose() {
      disposed = true;
      scene.dispose();
    },
  };
}
