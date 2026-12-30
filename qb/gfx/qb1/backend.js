import { seen } from "../../js/sim/vision.js";
import { gameOver } from "../../js/gameday/gfx-pace.js";
import { createCamera, copyPose } from "./camera.js";
import { createReplays } from "./replay.js";
import { stagingFor } from "../camera/venue.js";

// The new renderer (gfx/render/world.js) as a backend of the Gameday host
// (js/gameday/host.js). What the game lends it, `page`, is gfxPage in
// qb/js/main.js.

// Today's renderer leaves out a defender seen less than this.
export const HIDDEN = 0.2;
// Device pixels per CSS pixel at most, as the renderer was measured.
export const MAX_RATIO = 1.5;

// ?quality=4..0 holds one level, on the scale look.js uses for today's.
export function pinnedLevel(q, lowest) {
  if (q === null || q === "" || !Number.isFinite(Number(q))) return -1;
  return Math.max(0, Math.min(lowest, 4 - Math.round(Number(q))));
}

// True size on the screens the director was tuned on, larger where the
// field is small and where the director looks down steeply (below 1.15).
export const figureScale = (aspect, w) => (aspect < 1 ? 1.75 : w < 900 || aspect < 1.15 ? 1.3 : 1);
// The ball against the players, as today's host draws it.
export const BALL_SCALE = 1.7;

const DT = 1 / 60;
// Whether play jumped ahead to its whistle between two frames, as when a
// run is skipped. The same measure makes that a cut for the players
// (shouldCutDeadJump in js/gameday/scene.js).
export function skippedAhead(phase, t, s, dt) {
  if (s.phase !== "dead" || phase === "dead") return false;
  const ahead = phase === "presnap" && (!s.result || s.result.kind !== "delay") ? s.t : s.t - t;
  return ahead > Math.max(Math.min(0.1, Math.max(0, dt)), DT) + 1.5 * DT;
}

// Drops what the players recorded of this play's contact, through the
// slot's own reset() (gfx/anim/contact.js). Contact then starts over from
// the next frame, so a tackle follows the whistle.
export function forgetContact(world) {
  const core = world.records && world.parts && world.parts.players && world.parts.players.core;
  const slot = core && core.contact;
  if (!slot || !slot.reset) return false;
  try { slot.reset(); return true; } catch (err) { console.warn("[gfx] could not drop recorded contact:", err); return false; }
}

// Behind this line a camera looks through the near goal post, so play
// leaves the post out, where today's stadium does (js/gameday/stadium.js).
// It comes back once the camera is half a yard past, so a camera resting
// on the line does not flicker it.
export const POST_LINE = -6;
export const hidesPost = (camY, was = false) => camY <= POST_LINE + (was ? 0.5 : 0);

// The part of QB1's view drawn on the turf (gfx/overlay/).
export const ART = ["routes", "knownRoutes", "focusId", "hoverId", "keyDefender", "reveal", "tele", "aids", "gainMark", "coach"];
export function artOf(view) {
  const art = {};
  for (const k of ART) if (view[k] !== undefined) art[k] = view[k];
  return art;
}

// Whether the quarterback cannot see this defender.
const unseen = (d, vision) => seen(vision.v, d.x, d.y) < HIDDEN;
// Leaves out anyone the quarterback cannot see, whatever was reported.
export function onlySeen(info, s, vision) {
  if (!vision || !vision.v) return info;
  let out = info;
  for (const d of s.defense) {
    if (!info.has(d.id) || !unseen(d, vision)) continue;
    if (out === info) out = new Map(info);
    out.delete(d.id);
  }
  return out;
}

const moving = (s) => s.phase === "live" || s.phase === "air" || s.phase === "yac";
const coned = (s) => s.phase === "live" || s.phase === "air";

export function createBackend(world, { page, pace, steady = false, onSpent = () => {}, screen = () => 0, clock = () => performance.now(), replays: made = null }) {
  let W = 1280, H = 720, theme = null, ready = false;
  let scale = 1, scaled = null;
  let asked = null, lastNow = 0, lastTick = null, jump = true, before = null;
  let cone = null, coneOf = null;
  let whole = null, lastT = 0; // the play animated here from its snap on
  let lastPhase = null, lastSeen = 0;
  let paced = false, owed = false;
  let film = null;             // the directed replay's frame on screen
  let told = false;
  let shot = "", hidden = 0, postHidden = false;
  // A camera first placed on a play held under a menu frames the room
  // beside that menu. The director keeps one framing through a play, so
  // the shot is placed again once the menu is gone.
  let unplaced = true, under = false;
  const underWay = (s) => !!s && (moving(s) || (s.phase === "dead" && !!s.runAwaitingFilm));
  const replays = made || createReplays({ staging: () => stagingFor(world), fall: (s, k) => world.fall(s, k) }, { steady, clock });

  // Contact is replayed only at the size it was recorded, so a resize
  // resizes nobody between the snap and the next play.
  function settleScale(s) {
    if (scaled !== s.offense || s.phase === "presnap") {
      scaled = s.offense;
      scale = figureScale(W / H, W);
    }
    return scale;
  }
  const cam = createCamera({
    lead: () => (asked ? page.lead(asked) : 0),
    walk: (s) => (page.walk ? page.walk(s) : null),
    size: () => [W, H],
    scale: settleScale,
    veiled: () => page.veiled(),
    page: () => ({ covered: page.covered(), paused: page.paused() }),
  });
  const tell = (shown) => {
    if (!shown && !told) return;
    told = !!shown;
    page.show(shown);
  };
  function end() {
    replays.stop();
    if (film) { cam.cut(); jump = true; film = null; }
    tell(null);
  }
  const gone = (s) => !replays.state || page.onTape() || !s || s.byId !== replays.state.byId || !page.live(replays.state);

  // pace: the shared pacer (js/gameday/gfx-pace.js).
  function watchPace(s, gap) {
    if (!pace.enabled) return;
    // No play follows a game's last, so it is judged at once. What that
    // changes waits for the next game.
    if (!moving(s) && page.game && gameOver(page.game())) {
      if (pace.spent) return;
      if (pace.finish()) owed = true;
      if (pace.spent) { owed = true; onSpent(true); }
      return;
    }
    if ((pace.spent && !owed) || page.covered() || !page.live(s)) return;
    if (moving(s)) {
      if (!paced) {
        paced = true;
        pace.screen(screen() || 0);
      }
      pace.tick(gap, true);
    } else if (s.phase === "presnap") {
      // The break before the next play.
      if (pace.tick(gap || 1, false) || owed) world.setQuality(pace.level);
      owed = false;
      if (pace.spent) onSpent();
    }
  }
  function draw(frame, camera) {
    if (!ready || world.error || !world.isReady) throw new Error(String(world.error || "the new renderer is not ready"));
    return world.draw(frame, camera).players;
  }

  return {
    shake: false,
    figScale: figureScale,
    // The graphics are hidden under a menu and measured again after it.
    layout: (s) => `${moving(s) ? "live" : s.phase}|${page.layout()}${under && !page.covered() ? "|resumed" : ""}`,
    async prepare(t, s) {
      end();
      replays.drop();
      ready = false;
      await world.prepare(t, s);
      theme = t;
      ready = true;
      before = whole = cone = coneOf = null;
      jump = unplaced = true;
      under = false;
      cam.cut();
    },
    resize(w, h, r) {
      W = w; H = h;
      world.resize(w, h, Math.min(r, MAX_RATIO));
    },
    setQuality() {}, // its pace is its own (watchPace)
    goal(mode, s, o) {
      asked = s;
      return cam.goal(mode, s, o);
    },
    ease(c, goal, dt, snap) {
      if (replays.playing) {
        if (gone(asked)) end();
        else if (!page.covered()) {
          const next = replays.next(dt, lastNow, { theme, aspect: W / H });
          if (next) {
            film = next;
            cam.take("replay", next.pose.focus);
            copyPose(c, next.pose);
            tell({ label: next.label, share: next.share });
            return c;
          }
          if (!replays.playing) end();
        }
        if (film) return c;
      }
      if (under && !page.paused()) {
        under = false;
        if (underWay(asked)) cam.cut();
      }
      if (unplaced && asked) {
        unplaced = false;
        under = underWay(asked) && !page.onTape() && !!page.paused();
      }
      return cam.ease(c, goal, dt, snap);
    },
    update(f) {
      const s = f.state, view = f.view;
      const tick = clock(), gap = lastTick === null ? 0 : tick - lastTick;
      lastTick = tick;
      lastNow = f.now;
      if ((film || replays.playing) && gone(s)) end();
      if (film) {
        const { frame, place } = film;
        postHidden = false;
        const info = place(() => draw(frame, f.camera));
        // Drawn again under a menu, the same frame is no cut.
        if (frame.cut) film = { ...film, frame: { ...frame, cut: false } };
        shot = film.pose.shot;
        hidden = 0;
        return { info, view: { theme: view.theme, replay: !view.clean, clean: !!view.clean, coach: true, quality: view.quality, chips: view.chips } };
      }
      if (before !== s.offense) {
        before = s.offense;
        jump = true;
        replays.drop();
        whole = s.phase === "presnap" ? s.offense : null;
      } else if (!view.replay && skippedAhead(lastPhase, lastT, s, f.now - lastSeen)) {
        // A run skipped: what was recorded before the jump would put the
        // tackle early. From here contact records the fall at the whistle.
        whole = null;
        forgetContact(world);
      } else if (whole && !view.replay && s.t - lastT > 0.5) whole = null;
      if (!view.replay) { lastT = s.t; lastPhase = s.phase; lastSeen = f.now; }
      watchPace(s, gap);
      // Held under a menu, the picture keeps its cone, so whoever was
      // hidden stays hidden there.
      let vision = view.vision && view.vision.v ? view.vision : null;
      if (vision) { cone = vision; coneOf = s.offense; }
      else if (view.clean && page.paused() && page.live(s) && coneOf === s.offense && coned(s)) vision = cone;
      else cone = coneOf = null;
      const size = settleScale(s);
      postHidden = !view.replay && hidesPost(f.camera.position.y, postHidden && !jump);
      const drawn = draw({
        state: s, theme, now: f.now, lead: f.lead, cut: jump || (f.cut && !!view.replay), focus: cam.focus(), cheer: f.cheer,
        scale: size, ballScale: BALL_SCALE * size, huddle: !!view.huddle, replay: !!view.replay, tape: view.tape || null,
        vision, coach: !!view.coach, art: artOf(view), lines: true, hideNearPost: postHidden,
      }, f.camera);
      jump = false;
      const info = onlySeen(drawn, s, vision);
      shot = cam.shot();
      hidden = vision ? s.defense.filter((d) => unseen(d, vision)).length : 0;
      if (s.phase === "dead" && !view.replay && page.live(s)) {
        const frames = page.frames(s), was = replays.offered(s, frames);
        replays.watch(s, frames, { now: f.now, aspect: W / H, scale: size, whole: whole === s.offense && !!world.records, busy: !!view.clean });
        if (was && !replays.offered(s, frames)) page.changed();
      }
      return { info };
    },
    render() {},
    canReplay: (s) => ready && !!s && replays.offered(s, page.frames(s)),
    replay(s) {
      if (!ready || page.covered() || page.onTape() || !replays.start(s)) return false;
      tell({ label: "", share: 0 });
      return true;
    },
    skip() {
      if (!replays.playing) return false;
      end();
      return true;
    },
    get replaying() { return replays.playing; },
    stats: () => ({ ...world.stats(), levels: world.levels, gpu: world.gpu(), renderer: "new", shot, hidden, figures: scale, nearPost: !postHidden, replay: film ? { shot: film.pose.shot, label: film.label, share: film.share } : null }),
    dispose() {
      ready = false;
      end();
      replays.drop();
      world.dispose();
    },
  };
}
