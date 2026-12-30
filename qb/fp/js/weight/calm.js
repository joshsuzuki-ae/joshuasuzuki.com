// Which moments of a game may be drawn at a calmer rate. Reads the game
// and changes nothing in it but the pause of a replay left alone. No DOM.

export const CALM = Object.freeze({
  settle: 0.5, // s at full rate after the moment changes
  after: 0.6, // s at full rate after the player does something at the line
  replayAfter: 0.8, // the same in the replay
  opening: 1.0, // s at full rate as a replay opens
  look: 0.004, // rad of head turn, gathered over a moment, that counts as looking
  turn: 0.15, // rad/s of camera turn that counts as moving
  move: 0.5, // yd/s of camera travel in the helmet
  glide: 0.06, // share of its height per second for a camera up high
  zoom: 2, // degrees/s
  feet: 1.0, // yd/s a player moves before the snap
  pointer: 6, // px of pointer travel that counts
  kick: 5, // s at full rate past a kick's landing
  alone: 60, // s without input before a looping replay stops at its end
  still: 2, // s a paused replay left alone goes on drawing before it holds its picture
});

const FULL = "full", LOW = "calm", STILL = "still";

const any = (o) => !!o && !!(o.left || o.right || o.up || o.down);
const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function moving(team) {
  if (!team) return false;
  const most = CALM.feet * CALM.feet;
  for (let i = 0; i < team.length; i++) {
    const p = team[i];
    if ((p.vx || 0) ** 2 + (p.vy || 0) ** 2 > most) return true;
  }
  return false;
}

// `host`: { app, view, flow, busy(), gliding(s), kick(), driving() }
//   busy()     a throw is held or the replay is being dragged
//   gliding(s) the camera is gliding into the replay
//   kick()     the kick last started on the sideline ({ react } ms) or null
//   driving()  another device steers his feet
export function createCalm(host) {
  const { app, view } = host;
  let of = null, where = "", hot = 0, looked = 0, quiet = 0, alone = 0, kickLeft = 0, kickSeen = null;
  let pressed = false, travel = 0, loop = null, rolled = false;
  const was = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 0, mode: "", ly: 0, lp: 0, mark: 0, i: 0, paused: false, speed: 1, call: null, concept: null };
  const out = { rate: FULL, where: "", why: "" };

  function moment(s, k) {
    if (app.sitSnap || app.replay || app.runFilm) return "play";
    if (app.sideline) return "sideline";
    if (s.phase === "presnap") return k <= 0 ? "huddle" : k < 1 ? "jog" : "line";
    if (s.phase === "dead" && app.loopReplay && !app.postPlay) return "replay";
    return "play";
  }

  function camera(dt) {
    if (!(dt > 0)) return false;
    const turn = Math.hypot(angle(view.yaw - was.yaw), view.pitch - was.pitch) / dt;
    const go = Math.hypot(view.x - was.x, view.y - was.y, view.z - was.z) / dt;
    const zoom = Math.abs(view.fov - was.fov) / dt;
    const most = view.mode === "sky" ? Math.max(CALM.move, CALM.glide * Math.max(4, view.z)) : CALM.move;
    return turn > CALM.turn || go > most || zoom > CALM.zoom;
  }

  const markOf = (s) => (s.events ? s.events.length : 0) * 1000 + (s.callsMade ? s.callsMade.length : 0) * 100 + (s.huts || 0) * 30 + (s.hardCounts || 0) * 10 + (s.queuedHuts || 0) + (s.shifts || 0);

  function remember(s) {
    was.x = view.x; was.y = view.y; was.z = view.z; was.yaw = view.yaw; was.pitch = view.pitch; was.fov = view.fov; was.mode = view.mode;
    was.ly = app.look.yaw; was.lp = app.look.pitch;
    was.mark = markOf(s); was.call = s.call; was.concept = s.concept;
    const lp = app.loopReplay;
    if (lp) { was.i = lp.i; was.paused = !!lp.paused; was.speed = lp.speed; }
  }

  const say = (rate, why = "") => { out.rate = rate; out.why = why; return out; };

  return {
    out,
    // A key or button went down or up.
    press() { pressed = true; alone = 0; },
    // The pointer moved `px` pixels.
    point(px) { travel += px; },

    // Once a frame after the camera is placed. `k` is how far the walk to
    // the line has come, `asked` whether a redraw was asked for.
    // Returns { rate: "full" | "calm" | "still", where, why }.
    judge(s, k, dt, asked = false) {
      const at = moment(s, k);
      const lp = at === "replay" ? app.loopReplay : null;
      const fresh = s !== of || at !== where || lp !== loop;
      const pointed = travel >= CALM.pointer;
      if (pointed || pressed) alone = 0;
      else alone += dt;
      travel = pointed ? 0 : travel * Math.exp(-dt * 4);
      const press = pressed;
      pressed = false;
      out.where = at;

      const kick = host.kick ? host.kick() : null;
      if (kick !== kickSeen) { kickSeen = kick; kickLeft = kick ? (kick.react || 0) / 1000 + CALM.kick : 0; }
      else kickLeft = Math.max(0, kickLeft - dt);

      if (fresh) {
        of = s; where = at; loop = lp;
        hot = at === "replay" ? CALM.opening : CALM.settle;
        looked = quiet = 0;
        alone = 0;
        rolled = false;
        remember(s);
        return say(FULL, "new");
      }
      hot = Math.max(0, hot - dt);
      const stir = (why, t = CALM.after) => { hot = Math.max(hot, t); return why; };
      let why = "";

      if (at === "play" || at === "jog") {
        remember(s);
        return say(FULL, at);
      }
      if (view.snapped || view.mode !== was.mode) why = stir("cut", CALM.settle);
      // A cut in the replay (it starts over, another shot) is drawn at once.
      else if (app.cut) why = stir("cut", at === "replay" ? 0.05 : CALM.settle);
      else if (asked) why = stir("asked");
      else if (host.busy && host.busy()) why = stir("held");

      if (at === "huddle" || at === "line") {
        looked = looked * Math.exp(-dt * 8) + Math.abs(app.look.yaw - was.ly) + Math.abs(app.look.pitch - was.lp);
        if (looked > CALM.look || any(app.held)) why = stir("look");
        else if (camera(dt)) why = stir("camera");
        if (at === "line") {
          if (press) why = stir("press");
          else if (pointed && view.mode === "sky") why = stir("point");
          else if (any(app.wasd) || (host.driving && host.driving())) why = stir("move");
          else if (s.motion && !s.motion.done) why = stir("motion");
          else if (s.realign && s.realign.active) why = stir("realign");
          else if (s.queuedHuts || (app.keying && app.keying.huts)) why = stir("hut");
          else if (markOf(s) !== was.mark || s.call !== was.call || s.concept !== was.concept) why = stir("call");
          else if (moving(s.offense) || moving(s.defense)) why = stir("players");
        }
      } else if (at === "sideline") {
        if (kickLeft > 0) why = stir("kick");
      } else {
        const moved = Math.abs(lp.i - was.i) > 1e-6;
        if (host.gliding && host.gliding(s)) why = stir("glide", CALM.settle);
        else if (press) why = stir("press", CALM.replayAfter);
        else if (!!lp.paused !== was.paused || lp.speed !== was.speed || (lp.paused && moved)) why = stir("scrub", CALM.replayAfter);
        else if ((lp.paused || lp.hold > 0) && camera(dt)) why = stir("camera");

        const end = (app.frames ? app.frames.length : 0) - 1;
        if (!lp.paused && !(lp.hold > 0) && lp.i < end) rolled = true;
        // Left alone, the replay comes to rest on the play's last moment.
        if (rolled && !lp.paused && alone >= CALM.alone && lp.hold > 0 && lp.hold <= 0.1 && lp.i >= end && host.flow) {
          host.flow.toggleLoopPause(true);
          rolled = false;
          why = stir("alone", 0.1);
        }
        if (lp.paused && !why && hot <= 0) quiet += dt;
        else quiet = 0;
      }
      remember(s);
      if (why || hot > 0) return say(FULL, why || out.why);
      // Left alone on a held frame, the picture holds too.
      return say(quiet >= CALM.still && alone >= CALM.alone ? STILL : LOW);
    },
    // The next frame is judged afresh.
    reset() { of = null; where = ""; loop = null; },
  };
}
