// Which moments of a game may be drawn at a calmer rate. Reads the game
// and changes nothing in it but the pause of a replay left alone. No DOM.
import { createLinger, LINGER } from "./linger.js";

export const CALM = Object.freeze({
  settle: 0.1, // s at full rate as a new snap or replay comes on screen
  after: 0.35, // s at full rate after the player looks around or moves
  press: 0.12, // s at full rate after a key, a click or a call at the line
  tail: 0.15, // s at full rate after pre-snap movement ends
  scrub: 0.4, // s at full rate after the replay is paused, scrubbed or re-angled
  look: 0.004, // rad of head turn, gathered over a moment, that counts as looking
  turn: 0.6, // rad/s of camera turn that counts as fast (drift and sway stay under)
  move: 1.5, // yd/s of camera travel in the helmet
  glide: 0.25, // share of its height per second for a camera up high
  zoom: 10, // degrees/s
  feet: 1.0, // yd/s a player moves before the snap
  pointer: 6, // px of pointer travel that counts
  kick: 5, // s at full rate past a kick's landing
  still: 1, // s a paused replay left alone goes on drawing before it holds its picture
});

const FULL = "full", LOW = "calm", STILL = "still";

const any = (o) => !!o && !!(o.left || o.right || o.up || o.down);
const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const before = (at) => at === "huddle" || at === "jog" || at === "line";

function moving(team) {
  if (!team) return false;
  const most = CALM.feet * CALM.feet;
  for (let i = 0; i < team.length; i++) {
    const p = team[i];
    if ((p.vx || 0) ** 2 + (p.vy || 0) ** 2 > most) return true;
  }
  return false;
}

// `host`: { app, view, flow, busy(), gliding(s), kick(), driving(), angle() }
//   busy()     a throw is held or the replay is being dragged
//   gliding(s) the camera is gliding into the replay
//   kick()     the kick last started on the sideline ({ react } ms) or null
//   driving()  another device steers his feet
//   angle()    the replay's camera
export function createCalm(host) {
  const { app, view } = host;
  let of = null, where = "", hot = 0, looked = 0, quiet = 0, alone = 0, kickLeft = 0, kickSeen = null;
  let pressed = false, nudged = false, travel = 0, loop = null, fast = false;
  const linger = host.flow ? createLinger(host.flow) : null;
  const angleNow = () => (host.angle ? host.angle() : view.mode);
  const heldNow = () => !!(host.busy && host.busy());
  const was = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 0, mode: "", ly: 0, lp: 0, mark: 0, i: 0, paused: false, speed: 1, call: null, concept: null };
  const out = { rate: FULL, where: "", why: "", now: false };

  function moment(s, k) {
    if (app.sitSnap || app.replay || app.runFilm) return "play";
    if (app.sideline) return "sideline";
    if (s.phase === "presnap") return k <= 0 ? "huddle" : k < 1 ? "jog" : "line";
    if (s.phase === "dead" && app.loopReplay && !app.postPlay) return "replay";
    return "play";
  }

  function camera(dt) {
    const turn = Math.hypot(angle(view.yaw - was.yaw), view.pitch - was.pitch) / dt;
    const go = Math.hypot(view.x - was.x, view.y - was.y, view.z - was.z) / dt;
    const zoom = Math.abs(view.fov - was.fov) / dt;
    const most = view.mode === "sky" ? Math.max(CALM.move, CALM.glide * Math.max(4, view.z)) : CALM.move;
    return turn > CALM.turn || go > most || zoom > CALM.zoom;
  }

  const markOf = (s) => (s.events ? s.events.length : 0) * 1000 + (s.callsMade ? s.callsMade.length : 0) * 100 + (s.huts || 0) * 30 + (s.hardCounts || 0) * 10 + (s.queuedHuts || 0) + (s.shifts || 0);

  function keepPose() {
    was.x = view.x; was.y = view.y; was.z = view.z; was.yaw = view.yaw; was.pitch = view.pitch; was.fov = view.fov;
  }
  function remember(s) {
    was.mode = view.mode;
    was.ly = app.look.yaw; was.lp = app.look.pitch;
    was.mark = markOf(s); was.call = s.call; was.concept = s.concept;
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
    // Returns { rate: "full" | "calm" | "still", where, why, now }. `now`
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
        fast = false;
        if (lp && linger) linger.tick(lp, (app.frames ? app.frames.length : 0) - 1, dt, alone, angleNow(), heldNow());
        keepPose();
        remember(s);
        return say(FULL, "new");
      }
      let now = at !== where || nudge || !!asked || !!app.cut;
      where = at;
      hot = Math.max(0, hot - dt);
      const stir = (why, t = CALM.after) => { hot = Math.max(hot, t); return why; };
      let why = "";

      if (at === "play") {
        keepPose();
        remember(s);
        return say(FULL, at);
      }
      if (camDt > 0) {
        fast = camera(camDt);
        keepPose();
      }
      if (view.mode !== was.mode || view.snapped) {
        fast = false;
        keepPose();
        why = stir("cut", at === "replay" ? CALM.scrub : CALM.settle);
      } else if (host.busy && host.busy()) why = stir("held");

      if (before(at)) {
        looked = Math.min(2 * CALM.look, looked * Math.exp(-dt * 8) + Math.abs(app.look.yaw - was.ly) + Math.abs(app.look.pitch - was.lp));
        if (looked > CALM.look || any(app.held)) why = stir("look");
        if (press) now = true;
        if (at === "line") {
          if (s.motion && !s.motion.done) why = stir("motion", CALM.tail);
          else if (s.realign && s.realign.active) why = stir("realign", CALM.tail);
          else if (moving(s.offense) || moving(s.defense)) why = stir("players", CALM.tail);
          else if (any(app.wasd) || (host.driving && host.driving())) why = stir("move");
          else if (pointed && view.mode === "sky") why = stir("point");
          else if (fast) why = stir("camera", CALM.tail);
          else if (s.queuedHuts || (app.keying && app.keying.huts)) why = stir("hut", CALM.press);
          else if (press) why = stir("press", CALM.press);
          else if (markOf(s) !== was.mark || s.call !== was.call || s.concept !== was.concept) why = stir("call", CALM.press);
        }
      } else if (at === "sideline") {
        if (kickLeft > 0) why = stir("kick");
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
      }
      remember(s);
      if (why || hot > 0) return say(FULL, why || out.why);
      // Left alone on a held frame, the picture holds too.
      return say(quiet >= CALM.still && ((linger && linger.rested) || alone >= LINGER.alone) ? STILL : LOW, "", now);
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
