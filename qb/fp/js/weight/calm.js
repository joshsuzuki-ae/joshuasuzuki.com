// Which moments of a game may be drawn at a calmer rate. Reads the game
// and changes nothing in it but the pause of a replay left alone. No DOM.
import { createLinger, LINGER } from "./linger.js";

export const CALM = Object.freeze({
  settle: 0.1, // s at full rate as a new snap or replay comes on screen
  after: 0.35, // s at full rate after the player looks around or moves
  press: 0.12, // s at full rate after a key, a click or a call at the line
  tail: 0.15, // s at full rate after fast camera movement ends
  scrub: 0.4, // s at full rate after the replay is paused, scrubbed or re-angled
  look: 0.004, // rad of head turn, gathered over a moment, that counts as looking
  turn: 0.6, // rad/s of camera turn that counts as fast (drift and sway stay under)
  move: 1.5, // yd/s of camera travel in the helmet
  glide: 0.25, // share of its height per second for a camera up high
  zoom: 10, // degrees/s
  feet: 1.0, // yd/s a player moves before the snap to count at all
  sweep: 0.5, // rad/s a player crosses the picture before the snap to be drawn in full
  ease: 0.7, // share of that which keeps him drawn in full
  pass: 0.25, // s at full rate after he has crossed
  edge: 0.15, // rad beyond the picture's side that still counts
  arrive: 0.6, // s after reaching the line in which the camera's settling is calm
  pointer: 6, // px of pointer travel that counts
  kick: 5, // s at full rate past a kick's landing
  still: 1, // s a paused replay left alone goes on drawing before it holds its picture
  // The slower rate, where almost nothing moves.
  dwell: 0.5, // s of calm before it begins
  land: 0.7, // s after reaching the line, by when a called shift or motion has begun
  leave: 0.3, // s before the huddle breaks that it ends
  walk: 0.3, // yd/s a player in view moves to keep the line from it
  stride: 0.3, // yd a defender shifts at once to do the same (smaller ones are a shuffle)
  drift: 0.15, // rad/s of camera turn it allows
  creep: 0.4, // yd/s of camera travel it allows
  lens: 2, // degrees/s of zoom it allows
  hold: 0.15, // s into the hold at a replay's end before it begins
  side: 1, // s on the sideline before it begins
});

const FULL = "full", LOW = "calm", SLOW = "slow", STILL = "still";

const any = (o) => !!o && !!(o.left || o.right || o.up || o.down);
const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const before = (at) => at === "huddle" || at === "jog" || at === "line";

const LENS = Math.tan((64 * Math.PI) / 360); // the lens `sweep` is measured through

// Whether a player of `team` crosses the picture faster than `most` rad/s.
// Slow, far off and out of sight don't count. Running at the camera counts
// half, as it moves him less across the screen.
function sweeps(team, view, half, lens, most) {
  if (!team) return false;
  const sky = view.mode === "sky";
  const least = CALM.feet * CALM.feet;
  for (let i = 0; i < team.length; i++) {
    const p = team[i];
    const vx = p.vx || 0, vy = p.vy || 0, v2 = vx * vx + vy * vy;
    if (v2 < least) continue;
    const dx = p.x - view.x, dy = p.y - view.y;
    const flat = Math.max(0.5, Math.hypot(dx, dy));
    const far = Math.max(1, sky ? Math.hypot(flat, view.z) : flat);
    if ((Math.sqrt(v2) / far) * lens <= most) continue;
    if (!sky && Math.abs(angle(Math.atan2(dy, dx) - view.yaw)) > half + CALM.edge) continue;
    const across = Math.abs(vx * dy - vy * dx) / flat;
    const along = Math.abs(vx * dx + vy * dy) / flat;
    if ((Math.hypot(across, 0.5 * along) / far) * lens > most) return true;
  }
  return false;
}

// Whether the huddle is about to break or has.
function breaking(f) {
  if (!f) return false;
  if (f.broke || f.stage === "break") return true;
  return f.stage === "relay" && !!f.relay && f.relayT >= f.relay.tailAt - CALM.leave;
}

// Whether snow is falling in the picture. Flakes step visibly at the slower rate.
function snowing(app, s) {
  const t = app.theme;
  if (t && typeof t.weather === "string" && t.weather) return t.weather === "snow";
  const w = (app.game && app.game.weather) || s.weather;
  return !!w && w.kind === "snow";
}

// `host`: { app, view, flow, busy(), gliding(s), kick(), driving(), angle(), aspect(), onward(s) }
//   busy()     a throw is held or the replay is being dragged
//   gliding(s) the camera is gliding into the replay
//   kick()     the kick last started on the sideline ({ react } ms) or null
//   driving()  another device steers his feet
//   angle()    the replay's camera
//   aspect()   the picture's width over its height
//   onward(s)  players or the ball move on past the end of the replay's tape
export function createCalm(host) {
  const { app, view } = host;
  let of = null, where = "", hot = 0, looked = 0, quiet = 0, alone = 0, kickLeft = 0, kickSeen = null;
  let pressed = false, nudged = false, travel = 0, loop = null, fast = false;
  let passing = 0, arriving = 0, jumped = false;
  let dwelt = 0, stood = 0, stirred = false, shifting = 0, side = null;
  const spots = new Float64Array(64); // where each player stood
  let known = false;
  const linger = host.flow ? createLinger(host.flow) : null;
  const angleNow = () => (host.angle ? host.angle() : view.mode);
  const heldNow = () => !!(host.busy && host.busy());
  const was = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 0, mode: "", ly: 0, lp: 0, mark: 0, told: 0, i: 0, paused: false, speed: 1, call: null, concept: null };
  const out = { rate: FULL, where: "", why: "", now: false };

  function moment(s, k) {
    if (app.sitSnap || app.replay || app.runFilm) return "play";
    if (app.sideline) return "sideline";
    if (s.phase === "presnap") return k <= 0 ? "huddle" : k < 1 ? "jog" : "line";
    if (s.phase === "dead" && app.loopReplay && !app.postPlay) return "replay";
    return "play";
  }
  function crossing(s) {
    const aspect = (host.aspect && host.aspect()) || 16 / 9;
    const t = Math.tan(((view.fov || 64) * Math.PI) / 360);
    const half = Math.atan(t * Math.max(0.5, aspect));
    const lens = LENS / Math.max(0.2, t);
    const most = passing > 0 ? CALM.sweep * CALM.ease : CALM.sweep;
    return sweeps(s.offense, view, half, lens, most) || sweeps(s.defense, view, half, lens, most);
  }

  // Whether anyone in view at the line is moving. Keeps where all stand.
  function walking(s) {
    const aspect = (host.aspect && host.aspect()) || 16 / 9;
    const half = Math.atan(Math.tan(((view.fov || 64) * Math.PI) / 360) * Math.max(0.5, aspect)) + CALM.edge;
    const sky = view.mode === "sky";
    let moves = false, j = 0;
    for (let team = 0; team < 2; team++) {
      const list = team ? s.defense : s.offense;
      if (!list) continue;
      for (let i = 0; i < list.length; i++, j += 2) {
        const p = list[i];
        let goes = Math.hypot(p.vx || 0, p.vy || 0) > CALM.walk;
        if (j < spots.length) {
          if (known && !goes && Math.hypot(p.x - spots[j], p.y - spots[j + 1]) >= CALM.stride) goes = true;
          spots[j] = p.x; spots[j + 1] = p.y;
        }
        if (goes && !moves) moves = sky || Math.abs(angle(Math.atan2(p.y - view.y, p.x - view.x) - view.yaw)) <= half;
      }
    }
    known = true;
    return moves;
  }

  function camera(dt) {
    const turn = Math.hypot(angle(view.yaw - was.yaw), view.pitch - was.pitch) / dt;
    const go = Math.hypot(view.x - was.x, view.y - was.y, view.z - was.z) / dt;
    const zoom = Math.abs(view.fov - was.fov) / dt;
    stirred = turn > CALM.drift || go > (view.mode === "sky" ? Math.max(CALM.creep, 0.03 * view.z) : CALM.creep) || zoom > CALM.lens;
    const most = view.mode === "sky" ? Math.max(CALM.move, CALM.glide * Math.max(4, view.z)) : CALM.move;
    if (arriving > 0 && view.mode !== "sky") return turn > CALM.turn;
    return turn > CALM.turn || go > most || zoom > CALM.zoom;
  }

  const markOf = (s) => (s.callsMade ? s.callsMade.length : 0) * 100 + (s.huts || 0) * 30 + (s.hardCounts || 0) * 10 + (s.queuedHuts || 0) + ((app.keying && app.keying.huts) || 0) + (s.shifts || 0);
  const told = (s) => (s.events ? s.events.length : 0);
  // Whether anything was logged but the note that a motion is over, which
  // asks nothing of the picture.
  function news(s) {
    const n = told(s);
    if (n < was.told) return true;
    for (let i = was.told; i < n; i++) if (!s.events[i] || s.events[i].kind !== "motion") return true;
    return false;
  }

  function keepPose() {
    was.x = view.x; was.y = view.y; was.z = view.z; was.yaw = view.yaw; was.pitch = view.pitch; was.fov = view.fov;
  }
  function remember(s) {
    was.mode = view.mode;
    was.ly = app.look.yaw; was.lp = app.look.pitch;
    was.mark = markOf(s); was.told = told(s); was.call = s.call; was.concept = s.concept;
    const lp = app.loopReplay;
    if (lp) { was.i = lp.i; was.paused = !!lp.paused; was.speed = lp.speed; }
  }

  const say = (rate, why = "", now = false) => { out.rate = rate; out.why = why; out.now = now; return out; };

  return {
    out,
    // A key or button went down or up.
    press() { pressed = true; alone = 0; },
    // Something on screen changed without a press: show it at once.
    nudge() { nudged = true; },
    // The pointer moved `px` pixels.
    point(px) { travel += px; },

    // Once a frame, after the game has moved. `k` is how far the walk to
    // the line has come, `asked` whether a redraw was asked for, `camDt`
    // the time the camera has advanced since the last call (0: it hasn't).
    // Returns { rate: "full" | "calm" | "slow" | "still", where, why, now }. `now`
    // asks for this one frame to be drawn without leaving the calm rate.
    judge(s, k, dt, asked = false, camDt = dt) {
      const at = moment(s, k);
      const lp = at === "replay" ? app.loopReplay : null;
      const onward = s === of && before(at) && before(where);
      const fresh = s !== of || (at !== where && !onward) || lp !== loop;
      const pointed = travel >= CALM.pointer;
      if (pointed || pressed) alone = 0;
      else alone += dt;
      travel = pointed ? 0 : travel * Math.exp(-dt * 4);
      const press = pressed, nudge = nudged;
      pressed = nudged = false;
      out.where = at;

      const kick = host.kick ? host.kick() : null;
      if (kick !== kickSeen) { kickSeen = kick; kickLeft = kick ? (kick.react || 0) / 1000 + CALM.kick : 0; }
      else kickLeft = Math.max(0, kickLeft - dt);

      if (fresh) {
        of = s; where = at; loop = lp;
        hot = CALM.settle;
        looked = quiet = 0;
        alone = 0;
        fast = jumped = false;
        passing = arriving = 0;
        dwelt = stood = shifting = 0;
        stirred = known = false;
        side = app.sideline;
        if (lp && linger) linger.tick(lp, (app.frames ? app.frames.length : 0) - 1, dt, alone, angleNow(), heldNow());
        keepPose();
        remember(s);
        return say(FULL, "new");
      }
      let now = at !== where || nudge || !!asked || !!app.cut;
      if (at === "line" && where !== "line") { arriving = CALM.arrive; jumped = true; fast = false; }
      else arriving = Math.max(0, arriving - dt);
      if (at !== where) { dwelt = stood = 0; known = false; }
      else stood += dt;
      where = at;
      hot = Math.max(0, hot - dt);
      const stir = (why, t = CALM.after) => { hot = Math.max(hot, t); return why; };
      let why = "";
      let hushed = false, wait = CALM.dwell; // whether almost nothing moves, and for how long first

      if (at === "play") {
        keepPose();
        remember(s);
        return say(FULL, at);
      }
      if (camDt > 0) {
        if (jumped) fast = stirred = false;
        else fast = camera(camDt);
        jumped = false;
        keepPose();
      }
      // The sideline has a camera of its own and leaves this one as it is.
      if (at !== "sideline" && (view.mode !== was.mode || view.snapped)) {
        fast = false;
        keepPose();
        why = stir("cut", at === "replay" ? CALM.scrub : CALM.settle);
      } else if (host.busy && host.busy()) why = stir("held");

      if (before(at)) {
        looked = Math.min(2 * CALM.look, looked * Math.exp(-dt * 8) + Math.abs(app.look.yaw - was.ly) + Math.abs(app.look.pitch - was.lp));
        if (looked > CALM.look || any(app.held)) why = stir("look");
        if (press) now = true;
        if (at === "huddle") hushed = !press && !stirred && !breaking(app.flow);
        if (at === "line") {
          shifting = walking(s) ? CALM.pass : Math.max(0, shifting - dt);
          hushed = shifting <= 0 && !stirred && stood >= CALM.land - CALM.dwell;
          passing = crossing(s) ? CALM.pass : Math.max(0, passing - dt);
          if (passing > 0) why = stir(s.motion && !s.motion.done ? "motion" : s.realign && s.realign.active ? "realign" : "players", 0);
          else if (any(app.wasd) || (host.driving && host.driving())) why = stir("move");
          else if (pointed && view.mode === "sky") why = stir("point");
          else if (fast) why = stir("camera", CALM.tail);
          else if (press) why = stir("press", CALM.press);
          else if (s.call !== was.call || s.concept !== was.concept || markOf(s) !== was.mark || news(s)) why = stir("call", CALM.press);
        }
      } else if (at === "sideline") {
        if (kickLeft > 0) why = stir("kick");
        if (app.sideline !== side) { side = app.sideline; dwelt = 0; }
        hushed = true; wait = CALM.side;
      } else {
        const moved = Math.abs(lp.i - was.i) > 1e-6;
        if (host.gliding && host.gliding(s)) why = stir("glide", 0);
        else if (!!lp.paused !== was.paused || lp.speed !== was.speed || (lp.paused && moved)) why = stir("scrub", CALM.scrub);
        else if (lp.paused && fast) why = stir("camera", CALM.tail);
        else if (press) why = stir("press", CALM.press);
        if (lp.i < was.i) now = true;

        const end = (app.frames ? app.frames.length : 0) - 1;
        if (linger && linger.tick(lp, end, dt, alone, angleNow(), heldNow())) {
          if (lp.paused) now = true;
          else { alone = 0; why = stir("scrub", CALM.scrub); }
        }
        if (lp.paused && !why && hot <= 0 && !now) quiet += dt;
        else quiet = 0;
        hushed = !lp.paused && lp.hold > 0 && lp.i >= end && !stirred && !(s.result && s.result.fumble) && !(host.onward && host.onward(s));
        wait = CALM.hold;
      }
      remember(s);
      if (why || hot > 0) { dwelt = 0; return say(FULL, why || out.why); }
      // Left alone on a held frame, the picture holds too.
      if (quiet >= CALM.still && ((linger && linger.rested) || alone >= LINGER.alone)) return say(STILL, "", now);
      dwelt = hushed && !snowing(app, s) ? dwelt + dt : 0;
      return say(dwelt >= wait ? SLOW : LOW, "", now);
    },
    // Whether a picture held still may stay so.
    holds() {
      if (out.rate !== STILL || pressed || nudged || app.cut || app.replay || app.state !== of || view.mode !== was.mode) return false;
      return !!linger && linger.same(app.loopReplay, angleNow(), heldNow());
    },
    get rested() { return !!linger && linger.rested && !!loop && loop === app.loopReplay; },
    // The replay's timeline was taken hold of, or stepped along by key.
    grab() { if (linger) linger.grab(); },
    jog() { if (linger) linger.jog(); },
    // The lighter weight is off: a rested replay plays on.
    release() { if (linger) linger.release(app.loopReplay); },
    // The next frame is judged afresh.
    reset() { of = null; where = ""; loop = null; out.rate = FULL; },
  };
}
