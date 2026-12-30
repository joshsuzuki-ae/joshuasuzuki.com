// The cameras of the post-whistle replay, and `replayAngles`, through which
// the interface offers them.
//
// Each angle's path is baked once from the play's tape, so the camera at a
// moment of the tape is the same however that moment was reached. Only a
// change in the room the interface leaves (the side panel opening) eases
// from one baked path to another, and a play watched from the live film
// camera glides from there into the replay's held end spot.
import { HZ, clamp, lerp, smooth, smoother, wrap, tanHalf, fovOf, fits, readPlay } from "./replay-tape.js";
import { bakeFilm } from "./replay-film.js";
import { bakeHelmet, restoreShifts } from "./replay-helmet.js";
import { markGlide } from "./carry-on.js";

const ANGLES = Object.freeze({
  all22: Object.freeze({ id: "all22", label: "All-22", title: "See the whole field from high behind the offense" }),
  broadcast: Object.freeze({ id: "broadcast", label: "Broadcast", title: "Watch the play cut together from broadcast cameras" }),
  helmet: Object.freeze({ id: "helmet", label: "Helmet", title: "See the play through the quarterback's eyes" }),
});
const TWO = Object.freeze([ANGLES.all22, ANGLES.helmet]);
const THREE = Object.freeze([ANGLES.all22, ANGLES.broadcast, ANGLES.helmet]);
const NONE = Object.freeze([]);

const EASE = 0.55; // seconds a change of room takes
const SAME = 0.006; // a change of room smaller than this is ignored
const JUMP = 0.3; // seconds of tape skipped in one frame that count as a cut
// The glide in from the live film camera: seconds, yards a second at its
// fastest, seconds the end spot stays up after it, and the furthest move
// and largest change of size it will make.
export const GLIDE_IN = Object.freeze({ time: 0.8, most: 1.3, pace: 22, rest: 0.35, far: 26, zoom: 2.2, tip: 0.2 });

let host = null;
let own = false;
const subs = new Set();

function tell() {
  for (const fn of [...subs]) {
    try {
      fn(replayAngles);
    } catch (e) {
      console.error(e);
    }
  }
}

export const replayAngles = {
  get available() {
    return !!host && host.available();
  },
  list() {
    return host ? host.list().slice() : [];
  },
  get current() {
    return host ? host.current() : null;
  },
  select(id) {
    return !!host && host.select(id);
  },
  next() {
    if (!host) return null;
    const list = host.list();
    if (!list.length) return null;
    const i = list.findIndex((a) => a.id === host.current());
    const id = list[(i + 1) % list.length].id;
    host.select(id);
    return id;
  },
  get shot() {
    return host ? host.shot() : "";
  },
  subscribe(fn) {
    if (typeof fn !== "function") return () => {};
    subs.add(fn);
    return () => subs.delete(fn);
  },
  // True once the interface draws a control of its own.
  get ownControl() {
    return own;
  },
  set ownControl(v) {
    if (own === !!v) return;
    own = !!v;
    if (host) host.owned();
  },
};

const KEYS = ["x", "y", "z", "yaw", "pitch", "roll", "fov"];
function copy(from, to) {
  for (const k of KEYS) to[k] = from[k];
  return to;
}
function mix(a, b, k, out) {
  out.x = lerp(a.x, b.x, k);
  out.y = lerp(a.y, b.y, k);
  out.z = lerp(a.z, b.z, k);
  out.yaw = a.yaw + wrap(b.yaw - a.yaw) * k;
  out.pitch = lerp(a.pitch, b.pitch, k);
  out.roll = lerp(a.roll, b.roll, k);
  out.fov = fovOf(Math.exp(lerp(Math.log(tanHalf(a.fov)), Math.log(tanHalf(b.fov)), k)));
  for (const f of ["fx", "fy"]) if (b[f] !== undefined) out[f] = a[f] === undefined ? b[f] : lerp(a[f], b[f], k);
  return out;
}
// How large a yard at (x, y) looks to camera c.
const scaleAt = (c, x, y) => 1 / (Math.max(1, Math.hypot(x - c.x, y - c.y, 1 - c.z)) * tanHalf(c.fov));

// The glide from the live film camera `a` to the replay's `b`, or null when
// the two are different shots and should be cut between.
export function glideIn(a, b, x, y) {
  const G = GLIDE_IN;
  const far = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  const zoom = scaleAt(b, x, y) / scaleAt(a, x, y);
  if (!(far < G.far) || Math.abs(a.pitch - b.pitch) > G.tip || Math.abs(wrap(a.yaw - b.yaw)) > 0.1 || !(zoom < G.zoom && zoom > 1 / G.zoom)) return null;
  return { from: copy(a, {}), T: clamp((1.6 * far) / G.pace, G.time, G.most), t: 0 };
}
// Sets off promptly, with the bar coming up, and settles gently.
const arrive = (k) => {
  const c = clamp(k, 0, 1);
  return smooth(1 - (1 - c) ** 1.25);
};

// A path part of the way between two others.
function between(a, b, k) {
  const A = {};
  const B = {};
  return { at: (t, out) => mix(a.at(t, A), b.at(t, B), k, out) };
}

// How far an entrance animation has the element off its resting place.
function slid(el) {
  if (!el || typeof getComputedStyle !== "function") return [0, 0];
  if (typeof el.getAnimations === "function" && !el.getAnimations().some((a) => a.playState === "running")) return [0, 0];
  const cs = getComputedStyle(el);
  let x = 0;
  let y = 0;
  if (cs.translate && cs.translate !== "none") {
    const [tx, ty] = cs.translate.split(" ");
    if (tx && tx.endsWith("px")) x += parseFloat(tx) || 0;
    if (ty && ty.endsWith("px")) y += parseFloat(ty) || 0;
  }
  if (cs.transform && cs.transform !== "none" && typeof DOMMatrixReadOnly === "function") {
    const m = new DOMMatrixReadOnly(cs.transform);
    x += m.m41;
    y += m.m42;
  }
  return [x, y];
}

// Reads the shares of the picture the interface covers, from main.js's own
// measurements (`clearOf` in pixels, `sideRoom.x` as a share), taken where
// the bar and the panel come to rest.
export function roomOf({ clearOf, sideRoom, bar, panel, stage, sync }) {
  const seen = { key: "", under: 0, over: 0, side: 0, left: 0 };
  return (size, fresh, out) => {
    const key = `${clearOf.top}|${clearOf.bottom}|${sideRoom.x}|${panel.hidden}|${bar.hidden}|${size.w}|${size.h}`;
    if (fresh || key !== seen.key) seen.left = 30;
    if (seen.left > 0) {
      seen.left--;
      sync();
      seen.key = `${clearOf.top}|${clearOf.bottom}|${sideRoom.x}|${panel.hidden}|${bar.hidden}|${size.w}|${size.h}`;
      const h = Math.max(1, size.h);
      seen.over = clearOf.top / h;
      seen.under = bar.hidden ? 0 : Math.max(0, clearOf.bottom + slid(bar)[1]) / h;
      const w = stage.clientWidth || size.w || 1;
      seen.side = sideRoom.x > 0 ? clamp(sideRoom.x + slid(panel)[0] / w, 0, 0.6) : 0;
    }
    out.under = seen.under;
    out.over = seen.over;
    out.side = seen.side;
    return out;
  };
}

// `game`: { app, view, active(s), picture(), calm(), room(size, fresh, out),
//   settle() brings the interface up to date, changed() after a switch,
//   refresh() asks for the interface to be rebuilt, lines() whether the
//   player has asked for lines on the grass }.
export function connectReplay(game) {
  const { app, view } = game;
  const room = { under: 0, over: 0, side: 0 };
  const pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 60, fx: 0, fy: 0 };
  const A = {};
  const B = {};
  const focus = [0, 0];
  const extra = { focus: undefined, hideNearPost: false, lens: undefined };
  // The broadcast angle shows the play bare, as QB1's broadcast replay does:
  // no yardage mark, eye wedge, pocket clock or landing ring unless lines
  // are asked for.
  const bare = { focus, hideNearPost: false, lens: undefined, art: null, coach: true, bare: true };

  let play = null;
  let of = null; // { s, first, n, result }
  let cache = new Map();
  let loop = null;
  let cast = false; // the broadcast angle is chosen
  let castLines = null;
  let director = null;
  let on = false;
  let shown = null; // angle on screen
  let path = null;
  let shape = null;
  let from = null;
  let k = 1;
  let t = 0;
  let waiting = false;
  let told = "";
  let shot = "";
  let glide = null;
  const before = { s: null, cam: {}, fx: 0, fy: 0 }; // the live film camera, last seen

  function load(s) {
    const f = app.frames;
    if (!fits(s, f)) return null;
    if (of && of.s === s && of.first === f[0] && of.n === f.length && of.result === s.result) return play;
    of = { s, first: f[0], n: f.length, result: s.result };
    cache = new Map();
    director = null;
    cast = false;
    castLines = null;
    path = null;
    shown = null;
    try {
      play = readPlay(s, f);
    } catch (e) {
      console.warn(e);
      play = null;
    }
    return play;
  }
  const live = () => {
    const s = app.state;
    return !!s && s.phase === "dead" && !!app.loopReplay && !app.replay && game.active(s) && !!load(s);
  };
  function sync() {
    if (app.loopReplay !== loop) {
      loop = app.loopReplay;
      cast = false;
    }
  }

  // ---- The broadcast director, which only the new renderer carries.
  function maker() {
    const p = game.picture();
    const w = p && p.isNew && !p.building && p.world && p.world.world;
    return w && typeof w.fpReplay === "function" ? w : null;
  }
  function offered() {
    const w = maker();
    if (!w || !play) return false;
    if (director && director.world !== w) director = null;
    if (!director) {
      try {
        director = { world: w, cut: w.fpReplay(play.s, play.frames, { calm: !!game.calm() }) };
      } catch (e) {
        console.warn(e);
        director = { world: w, cut: null };
      }
    }
    return !!director.cut && !director.cut.failed;
  }
  const list = () => (live() ? (offered() ? THREE : TWO) : NONE);
  function current() {
    if (!live()) return null;
    sync();
    if (view.mode === "helmet") return "helmet";
    return cast && offered() ? "broadcast" : "all22";
  }
  function notify() {
    const id = current();
    const now = id ? `${id}|${list().length}|${shot}` : "";
    if (now === told) return false;
    told = now;
    tell();
    return true;
  }

  const api = {
    available: live,
    list,
    current,
    shot: () => (current() === "broadcast" ? shot : ""),
    select(id) {
      if (!list().some((a) => a.id === id)) return false;
      sync();
      if (id === current()) return true;
      cast = id === "broadcast";
      view.mode = id === "helmet" ? "helmet" : "sky";
      view.snapped = true;
      app.cut = true;
      shot = cast ? director.cut.shotAt(now()) || "" : "";
      game.changed();
      notify();
      return true;
    },
    owned() {
      if (live()) game.refresh();
    },
  };
  host = api;
  const now = () => (app.loopReplay ? clamp(app.loopReplay.i, 0, play.last) / HZ : play.len);

  // ---- Baked paths.
  function bake(id, sh) {
    const q = (v) => Math.round(v * 500);
    const key = `${id}|${q(sh.aspect)}|${q(sh.under)}|${q(sh.over)}|${q(sh.side)}|${sh.calm}`;
    let p = cache.get(key);
    if (!p) {
      p = (id === "helmet" ? bakeHelmet : bakeFilm)(play, sh);
      if (cache.size > 8) cache.delete(cache.keys().next().value);
      cache.set(key, p);
    }
    return p;
  }
  const differs = (a, b) => Math.abs(a.aspect - b.aspect) > 0.002 || Math.abs(a.under - b.under) > SAME || Math.abs(a.over - b.over) > SAME || Math.abs(a.side - b.side) > SAME || a.calm !== b.calm;

  function leave() {
    if (on) {
      on = false;
      shown = null;
      path = null;
      from = null;
      glide = null;
      markGlide(view, false);
      shot = "";
      view.snapped = true;
    }
    if (told) notify();
    return false;
  }

  // Places `view` for this frame. False leaves the frame to view.js.
  function update(s, dt) {
    if (!s || s.phase !== "dead" || app.replay || !game.active(s) || !load(s)) {
      leave();
      before.s = null;
      if (s && !app.replay && view.mode === "sky" && !app.sitSnap && !app.sideline && !view.snapped && view.z > 5) {
        before.s = s;
        copy(view, before.cam);
        // Where the world centres its shadows for that camera (focusFor() in picture-next.js).
        const b = s.ball || {};
        if (Number.isFinite(b.x) && b.x > -50 && b.y > -30 && b.y < 130) {
          before.fx = b.x;
          before.fy = b.y;
        } else {
          const d = view.pitch < -0.05 ? Math.min(60, view.z / Math.tan(-view.pitch)) : 20;
          before.fx = view.x + Math.cos(view.yaw) * d;
          before.fy = view.y + Math.sin(view.yaw) * d;
        }
      }
      return false;
    }
    sync();
    const pic = game.picture();
    const size = pic.size;
    const fresh = !on;
    const lp = app.loopReplay;
    const began = waiting && !!lp;
    if (fresh || began) game.settle();
    if (!game.active(s)) return leave();
    on = true;
    waiting = !lp;

    const hasCast = !!lp && offered();
    if (cast && !hasCast) {
      cast = false;
      app.cut = true;
      game.refresh();
    }
    game.room(size, fresh || began, room);
    const want = { aspect: size.w / Math.max(1, size.h), under: room.under, over: room.over, side: room.side, calm: !!game.calm() };
    // Built ahead only while no glide is under way, so that move stays even.
    const ahead = hasCast && !director.cut.ready && !cast && (fresh || !!glide);
    if (hasCast && !director.cut.ready && !ahead) {
      director.cut.work(cast ? 6 : 2, want);
      if (director.cut.failed) game.refresh();
    }
    // Until the edit is ready the All-22 camera holds the picture.
    const angle = view.mode === "helmet" ? "helmet" : cast && offered() && director.cut.ready ? "broadcast" : "all22";

    const was = t;
    t = now();
    const jumped = !fresh && (t < was - 1e-6 ? !lp || !lp.paused || was - t > JUMP : t - was > JUMP);
    if (jumped && (!lp || !lp.paused)) app.cut = true;
    const cut = fresh || angle !== shown || view.snapped;
    // A scrub or another angle ends the glide on the cut that hands the
    // players back to the tape (carry-on.js). Pausing the replay stops
    // them where they are, and the camera still finishes its move so the
    // paused picture is fully framed.
    if (glide && (cut || cast || angle !== "all22" || jumped || Math.abs(t - was) > 1e-6 || (lp && !(lp.hold > 0)) || want.calm)) glide = null;

    if (angle === "broadcast") {
      const c = director.cut.at(t, want, dt, cut || (jumped && !(lp && lp.paused)), pose);
      if (c.cut) app.cut = true;
      shot = c.shot || "";
      focus[0] = c.fx;
      focus[1] = c.fy;
      extra.focus = focus;
      extra.hideNearPost = !!c.hideNearPost;
      extra.lens = c.lens;
      path = null;
      from = null;
    } else {
      shot = "";
      if (!path || cut) {
        path = bake(angle, want);
        shape = want;
        from = null;
        k = 1;
      } else if (differs(shape, want)) {
        const next = bake(angle, want);
        const snap = want.calm || Math.abs(shape.aspect - want.aspect) > 0.002 || (jumped && !(lp && lp.paused));
        from = snap ? null : from && k < 1 ? between(from, path, smoother(k)) : path;
        k = snap ? 1 : 0;
        path = next;
        shape = want;
      }
      if (from && jumped && !(lp && lp.paused)) {
        from = null;
        k = 1;
      }
      if (from) {
        k = Math.min(1, k + Math.max(0, dt) / EASE);
        if (k >= 1) from = null;
      }
      if (from) mix(from.at(t, A), path.at(t, B), smoother(k), pose);
      else path.at(t, pose);
      if (fresh && angle === "all22" && !want.calm && before.s === s && t > play.len - 0.25 && !(lp && (lp.paused || !(lp.hold > 0)))) {
        glide = glideIn(before.cam, pose, play.px(play.subject, play.last), play.py(play.subject, play.last));
        if (glide) Object.assign(glide.from, { fx: before.fx, fy: before.fy });
      } else if (glide) glide.t += Math.max(0, dt);
      // The end spot stays up long enough to be seen once the glide lands.
      if (glide && lp && lp.hold > 0) lp.hold = Math.max(lp.hold, glide.T - glide.t + GLIDE_IN.rest);
      if (glide && glide.t >= glide.T) glide = null;
      if (glide) mix(glide.from, pose, arrive(glide.t / glide.T), pose);
      extra.hideNearPost = false;
      extra.lens = undefined;
      if (angle === "all22") {
        focus[0] = pose.fx;
        focus[1] = pose.fy;
        extra.focus = focus;
        extra.lens = false;
      } else extra.focus = undefined;
    }
    if (ahead && !glide) {
      director.cut.work(2, want);
      if (director.cut.failed) game.refresh();
    }
    markGlide(view, !!glide);
    before.s = null;
    if (!fresh && angle !== shown) app.cut = true;
    shown = angle;
    for (const key of KEYS) if (!Number.isFinite(pose[key])) throw new Error(`replay camera ${key} is ${pose[key]}`);
    copy(pose, view);
    view.snapped = false;
    view.over = view.lift = view.shake = view.stride = view.yawRate = 0;
    view.sacked = false;
    notify();
    return true;
  }

  // A play these cameras cannot film is left to view.js.
  function guarded(s, dt) {
    try {
      return update(s, dt);
    } catch (e) {
      console.warn(e);
      play = null;
      cast = false;
      leave();
      before.s = null;
      view.snapped = true;
      app.cut = true;
      game.refresh();
      return false;
    }
  }

  return {
    update: guarded,
    leave,
    get on() {
      return on;
    },
    // Whether the camera is gliding in from the live film camera.
    get glides() {
      return on && !!glide;
    },
    get extra() {
      if (!on) return undefined;
      if (shown !== "broadcast") return extra;
      if (castLines ?? !!(game.lines && game.lines())) {
        // Lines asked for stay sharp.
        extra.lens = false;
        return extra;
      }
      bare.hideNearPost = extra.hideNearPost;
      bare.lens = extra.lens;
      return bare;
    },
    // The camera to draw with.
    aim(cam) {
      if (!on) return false;
      copy(pose, cam);
      return true;
    },
    hide(into) {
      if (!on) return false;
      into.clear();
      if (shown === "helmet" && path) path.hide(t, into);
      else if (shown === "broadcast" && director && director.cut && director.cut.hide) director.cut.hide(t, into);
      return true;
    },
    shift: (state) => (on && shown === "helmet" && path ? path.shift(t, state) : null),
    restore: restoreShifts,
    // The existing camera button and V step through every angle on offer.
    cycles: () => !own && list().length > 2,
    nextLabel() {
      const l = list();
      const i = l.findIndex((a) => a.id === current());
      return l.length ? l[(i + 1) % l.length] : null;
    },
    // The lines switch in the broadcast angle: off unless asked for.
    get casting() {
      return current() === "broadcast";
    },
    get lines() {
      return castLines;
    },
    set lines(v) {
      castLines = !!v;
    },
  };
}
