// Kicks in Situations, watched from the sideline. First Person reaches
// this through `world.parts.ball.userData.kicks`, so only the new renderer
// has it. `c` and what a stage returns are described in stage.js.

import { clamp, smooth, length } from "./flight.js";
import { seedOf } from "./spiral.js";
import { RADIUS } from "./shape.js";
import { LENGTH } from "./stage.js";
import { kickPath, KICK_KINDS, LOW } from "./kick-path.js";
import { planCamera, inView } from "./kick-cam.js";

// Seconds the ball waits on the spot before it is struck.
export const LEAD = 0.1;
// Drawn length as a share of the picture's height. The trail keeps its
// full strength up to about this size.
const SHARE = 0.036;
const GONE = 0.3; // seconds the ball takes to shrink away
const SHOW = 0.35; // seconds after it lands before the result comes up

// Height of the ball's middle when it rests on the turf.
const restHeight = (nose, size) => { const z = clamp(Math.abs(nose[2])); return size * Math.sqrt(0.23 * z * z + RADIUS * RADIUS * (1 - z * z)); };

// Keeps the result out of sight while the ball is up. A finite animation
// ends by itself whatever happens, and leaves no style behind.
function holdBack(e, ms) {
  const anims = [];
  let timer = null, view = null, done = false;
  const release = () => {
    if (done) return;
    done = true;
    if (timer && e.cancel) e.cancel(timer);
    for (const a of anims) a.cancel();
  };
  try {
    for (const el of [e.banner, e.card]) if (el && typeof el.animate === "function") anims.push(el.animate([{ opacity: 0 }, { opacity: 0 }], { duration: ms }));
  } catch { release(); }
  // Leaving the view lets go at once.
  const watch = () => {
    timer = null;
    if (done) return;
    const now = e.shown ? e.shown() : null;
    if (!view) view = now;
    if (!now || now !== view) release();
    else timer = e.later(watch, 100);
  };
  if (anims.length && e.later) timer = e.later(watch, 100);
  return release;
}

function seedFor(e) {
  const g = (e.game && e.game.sitGame) || {}, s = g.series || {}, o = e.over || {}, k = e.kickoff || {};
  let id = 0;
  const name = String((e.game && e.game.seedKey) || "");
  for (let i = 0; i < name.length; i++) id = (id * 31 + name.charCodeAt(i)) % 100003;
  return seedOf(KICK_KINDS.indexOf(e.kind), e.los, e.ballX, e.dist, o.oppSpot, k.spot, g.clock, g.us, g.them, s.clock, g.drives ? g.drives.length : 0, id);
}

export function createKicks() {
  let k = null;
  const drop = () => { if (k) k.release(); k = null; };
  return {
    // Called once, just before the sideline view opens and right after the
    // kick sound has played. Read only, except where noted.
    // e: { kind: "fg" | "pat" | "punt" | "kickoff" | "onside",
    //      good, dist,            field goal and extra point (dist: fg only)
    //      los, ballX,            where the ball was before the kick
    //      over,                  the finished series' `over` (kind, oppSpot, touchback, ...)
    //      kickoff, step,         kickoff result; the possession step (punt, kickoffs)
    //      game, state,           the page's game and last snap state
    //      road, calm, world,     away side; reduced motion; the renderer's world
    //      banner, card,          result banner and sideline card elements (filled just after this call)
    //      shown(),               the sideline view now up, or null
    //      sfx(name, o), later(fn, ms), cancel(timer) }
    // Returns { react } (ms before the crowd answers; default 1000, 700 on
    // an extra point, 600 on an onside kick) to draw this kick, or null.
    start(e) {
      drop();
      if (!e) return null;
      const seed = seedFor(e), K = kickPath(e, seed);
      if (!K) return null;
      const react = Math.round((LEAD + K.land) * 1000);
      // What is read of the kick later is copied now.
      const what = { kind: e.kind, good: !!e.good, dist: e.dist, los: e.los, ballX: e.ballX, over: e.over && { ...e.over }, kickoff: e.kickoff && { ...e.kickoff } };
      k = { what, seed, K, calm: !!e.calm, view: null, t: -LEAD, cam: null, hit: 0, sfx: e.sfx, release: holdBack(e, react + SHOW * 1000 + 600), out: { t: -LEAD, K } };
      return { react };
    },

    // Every sideline frame after a kick was started, once the camera is
    // placed. v: { view (the sideline view; a new object each time one
    // opens), cam, dt, now (s), w, h, world, state, extra }.
    // Fields put on `extra` join the drawn frame (focus, cheer, cut,
    // board...). Moving `cam` ({ x, y, z, yaw, pitch, roll, fov }) needs
    // extra.aimed = true. Returns what `step` gets as c.f.kick, or null.
    frame(v) {
      if (!k || !v || !v.view || !v.cam) return null;
      try {
        const w = v.w || 1280, h = v.h || 720;
        if (!k.view) {
          k.view = v.view;
          k.base = { ...v.cam };
          if (k.calm) k.K = kickPath(k.what, k.seed, null, inView(v.cam, w, h));
          else {
            const clear = v.world && v.world.staging ? v.world.staging.clear : null;
            const plan = k.K.posts && !k.what.good ? kickPath({ ...k.what, good: true }, k.seed) : k.K;
            k.cam = planCamera(k.K, k.base, { w, h, clear, board: v.world && v.world.board, plan });
          }
          k.hold = k.K.land + (k.K.posts ? 0.75 : 0.6);
          k.out.K = k.K; k.out.hold = k.hold; k.out.narrow = w < h;
        } else if (v.view !== k.view) { drop(); return null; }
        else if (v.dt > 0) k.t += Math.min(v.dt, 0.1);
        const { K, t } = k;
        if (t >= K.land + SHOW) k.release();
        while (k.hit < K.hits.length && t >= K.hits[k.hit]) {
          // (The game sounds an onside kick's first bounce itself.)
          if (k.hit === 0 && !K.low && k.sfx && t < k.hold) k.sfx("bounce", { gainValue: 0.5 });
          k.hit++;
        }
        const end = Math.max(k.hold + GONE, k.cam ? k.cam.gone : 0);
        if (t >= end) { drop(); return null; }
        if (k.cam) {
          const c = k.cam.at(t, v.cam);
          v.extra.focus = k.cam.focus(t, c, v.cam);
          Object.assign(v.cam, { x: c.x, y: c.y, z: c.z, yaw: c.yaw, pitch: c.pitch, roll: 0, fov: c.fov });
          v.extra.aimed = true;
        }
        k.out.t = t;
        return k.out;
      } catch (err) { drop(); throw err; }
    },

    // Draws the kick while c.f.kick is set. Returns a stage, "hide" or null.
    step(c) {
      const q = c.f.kick;
      if (!q || !q.K || q.t >= q.hold + GONE) return "hide";
      const { K, t } = q, o = c.o;
      const at = K.at(t), pose = K.pose(t);
      const away = c.away(at), per = (2 * c.view.half * away);
      // Smaller beside the posts, so it reads against them.
      const share = (q.narrow ? SHARE * 0.75 : SHARE) * (K.posts ? 1 - 0.25 * smooth((t / K.land - 0.5) / 0.5) : 1);
      const full = clamp(per * share, c.full || LENGTH, K.posts ? 1.9 : 2.6);
      const size = full * (1 - 0.95 * smooth((t - q.hold) / GONE));
      const floor = restHeight(pose.nose, size);
      const lift = Math.max(0, full * 0.4 - LOW);
      const up = (p) => { p[2] += lift; return p; };
      up(at);
      at[2] = Math.max(at[2], floor);
      const air = t >= 0 && t < K.end;
      o.flying = air && t < K.land;
      o.far = t < K.land ? 1 : 1 - 0.5 * smooth((t - K.land) / 0.6);
      o.vel = air ? K.vel(t) : null;
      o.rate = air ? K.rate(t) * 0.6 : 0;
      if (air) {
        const through = K.posts && (K.way === "good" || K.way === "wide");
        const stop = through ? Math.min(K.end, K.land + 0.35) : K.land;
        // Where it stops short the trail stays on the way in while it fades.
        const head = through ? t : Math.min(t, K.land - 1e-3);
        const speed = Math.max(length(K.vel(head)), 1), inside = (0.25 * size) / speed;
        const back = Math.min(K.low ? 0.15 : 0.85, head - inside);
        const strength = smooth(t / 0.12) * (1 - smooth((t - stop) / 0.3));
        // The ribbon fades fast along its points, so the far points are
        // spread out to keep most of its length strong.
        if (back > 0.02 && strength > 0.02) o.trail = { at: (u) => up(K.at(head - inside - back * (1 - u) * (1 - u))), strength, tint: 0xffffff };
      }
      return { stage: "kick", out: { at, pose, size } };
    },
  };
}
