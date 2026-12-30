// The camera of the teach tape (app.replay): the play at half speed,
// stopping on the moments that decided it.
//
// The path is baked from the tape (teach-path.js), so a moment looks the
// same whether the tape ran, was scrubbed or jumped there. V shows the
// helmet replay's view.
import { HZ, clamp, smoother } from "./replay-tape.js";
import { KEYS, copy, mix, between } from "./replay-mix.js";
import { venueOf } from "./venue.js";
import { teachBeats, learnMarks } from "./teach-beats.js";
import { bakeTeach } from "./teach-path.js";
import { bakeTeachHelmet } from "./teach-helmet.js";
import { bakeHelmet } from "./replay-helmet.js";
import { postCrosses } from "./teach-post.js";
import { createTeachRoom } from "./teach-room.js";

const EASE = 0.6; // seconds a change of room takes
const SAME = 0.006;
const JUMP = 0.3; // seconds of tape skipped in one frame that count as a cut

// `game` is what connectReplay() was given. `load(s)` reads the tape of
// state `s` (readPlay() in replay-tape.js) or gives null.
export function createTeach(game, load) {
  const { app, view } = game;
  const pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 60, fx: 0, fy: 0 };
  const A = {}, B = {};
  const focus = [0, 0];
  const extra = { focus, lens: false, hideNearPost: false };
  const plain = { lens: false, hideNearPost: false };
  const host = { under: 0, over: 0, side: 0 };
  const measured = createTeachRoom(game.caption);

  let tape = null;
  let play = null;
  let beats = [];
  let known = null; // { play, entry, beats } of the last tape filmed
  let cache = new Map();
  let path = null, shape = null, shown = null, from = null, k = 1, t = 0, tele = null;
  let under = 0, over = 0, w = 0, h = 0;
  let post = null; // whether the near goal post is left out of this tape

  function bake(angle, sh) {
    const q = (v) => Math.round(v * 500);
    const venue = venueOf(game.picture());
    const key = `${angle}|${sh.w}|${sh.h}|${q(sh.under)}|${q(sh.over)}|${sh.calm}|${venue ? venue.kind : ""}`;
    let p = cache.get(key);
    if (!p) {
      const full = venue ? { ...sh, venue } : sh;
      p = angle === "helmet" ? bakeTeachHelmet(play, beats, full) : bakeTeach(play, beats, full);
      if (cache.size > 6) cache.delete(cache.keys().next().value);
      cache.set(key, p);
    }
    return p;
  }

  function leave() {
    tape = path = from = shown = tele = post = null;
    k = 1;
  }

  function update(s, dt) {
    const rp = app.replay;
    if (!rp || !Number.isFinite(rp.i)) return false;
    const pic = game.picture && game.picture();
    const size = pic && pic.size;
    if (!size || !(size.w > 0) || !(size.h > 0)) return false;
    const pl = load(s);
    if (!pl) return false;
    const fresh = rp !== tape || pl !== play;
    if (fresh) {
      leave();
      if (game.settle) game.settle();
      if (app.replay !== rp) return false;
      tape = rp;
      play = pl;
      const entry = app.lastEntry || null;
      if (!known || known.play !== pl || known.entry !== entry) {
        known = { play: pl, entry, beats: teachBeats(pl, entry, rp.beats) };
        cache = new Map();
      }
      beats = known.beats;
      w = h = 0;
    }
    if (size.w !== w || size.h !== h) {
      w = size.w;
      h = size.h;
      under = over = 0;
    }
    if (game.room) game.room(size, fresh, host);
    const m = measured.read(rp, size, rp.tele || (rp.beats ? rp.beats.length : 0));
    const ctx = game.ctx;
    const given = ctx && Number.isFinite(ctx.under) ? ctx.under : 0;
    under = Math.max(under, given, m.under, host.under || 0);
    over = Math.max(over, m.over, host.over || 0);

    const was = t;
    t = clamp(rp.i, 0, play.last) / HZ;
    const paused = rp.holdUntil === Infinity;
    const step = t - was;
    const jumped = !fresh && (step > JUMP + Math.max(0, dt) * (rp.speed || 1) || (step < -1e-6 && (step < -JUMP || !paused)));
    if (jumped && !(paused && !rp.tele)) app.cut = true;

    let learnt = false;
    if (rp.tele && rp.tele !== tele && learnMarks(play, beats, rp.i, rp.tele)) {
      cache = new Map();
      learnt = true;
    }
    tele = rp.tele || null;

    const angle = view.mode === "helmet" ? "helmet" : "sky";
    const want = { aspect: w / h, w, h, under, over, side: 0, calm: !!(game.calm && game.calm()), touch: !!app.touch };
    const cut = fresh || angle !== shown || view.snapped;
    if (!path || cut) {
      path = bake(angle, want);
      shape = want;
      from = null;
      k = 1;
    } else if (learnt || want.w !== shape.w || want.h !== shape.h || want.calm !== shape.calm || Math.abs(want.under - shape.under) > SAME || Math.abs(want.over - shape.over) > SAME) {
      const next = bake(angle, want);
      const snap = want.calm || want.w !== shape.w || want.h !== shape.h || jumped || t < 0.1;
      from = snap ? null : from && k < 1 ? between(from, path, smoother(k)) : path;
      k = snap ? 1 : 0;
      path = next;
      shape = want;
    } else if (from && jumped) {
      from = null;
      k = 1;
    }
    if (from) {
      k = Math.min(1, k + Math.max(0, dt) / EASE);
      if (k >= 1) from = null;
    }
    if (from) mix(from.at(t, A), path.at(t, B), smoother(k), pose);
    else path.at(t, pose);
    if (angle === "sky") {
      // Decided once for the tape. Only a new size, or room measured before
      // the tape gets going, decides again.
      if (!post || post.w !== w || post.h !== h || (t < 0.1 && path !== post.path)) post = { path, w, h, hide: postCrosses(play, beats, path.at, shape) };
      extra.hideNearPost = post.hide;
    }
    if (!fresh && angle !== shown) app.cut = true;
    shown = angle;
    for (const key of KEYS) if (!Number.isFinite(pose[key])) throw new Error(`teach camera ${key} is ${pose[key]}`);
    copy(pose, view);
    view.snapped = false;
    view.over = view.lift = view.shake = view.stride = view.yawRate = 0;
    view.sacked = false;
    focus[0] = pose.fx;
    focus[1] = pose.fy;
    return true;
  }

  // The host can go straight from the tape into its own replay without
  // calling leave(), still asking here for the camera. It has put its pose
  // in `view` by then, so that pose is handed on.
  const gone = () => !!path && !app.replay;
  let eyes = null; // { play, path } of the helmet replay, for that case

  return {
    // Places the camera for this frame of the teach tape. True when it has;
    // false leaves the frame to view.js.
    update,
    // Called when a teach tape it was filming ends or is left.
    leave,
    // The camera to draw with.
    aim(cam) {
      if (!path) return false;
      copy(gone() ? view : pose, cam);
      return true;
    },
    // Men left out of the picture.
    hide(into) {
      into.clear();
      if (gone()) {
        if (view.mode !== "helmet") return;
        if (!eyes || eyes.play !== play) {
          const venue = venueOf(game.picture());
          eyes = { play, path: bakeHelmet(play, venue ? { ...shape, venue } : shape) };
        }
        const lp = app.loopReplay;
        if (eyes.path.hide) eyes.path.hide(lp ? clamp(lp.i, 0, play.last) / HZ : play.len, into);
        return;
      }
      if (path && shown === "helmet") path.hide(t, into);
    },
    // More for picture.draw().
    get extra() {
      if (gone()) return view.mode === "helmet" ? undefined : plain;
      return path && shown === "sky" ? extra : undefined;
    },
  };
}
