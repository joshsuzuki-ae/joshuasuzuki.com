// A sweep of First Person replays for players drawn jumping or far from
// where the tape has them. Each play is run through the real snap flow,
// which records the tape and plays it back, and through the replay
// cameras, carry-on and aftermath in the order qb/fp/js/main.js drives
// them. Both renderers animate every player: the new one with its contact
// and motion layers, the standard one through its own scene.
//
// Every play is watched from outside and from the helmet, and in each
// view the tape is played, sought and resumed. To keep the sweep short,
// most views play only the part of the tape that matters for that play.
// A view that reaches the whistle loops. From outside the tape is also
// paused, stepped back, held and dragged.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// ======================================================================
// THRESHOLDS AND EXCLUSIONS. Everything that decides pass or fail is here.
// Distances are yards over the ground. "Body" is where a player's hips
// are drawn. "Spot" is where the renderer stands him once spacing, detours
// and eases have moved him off the tape. "Tape" is where the recording has
// him at that moment.
// ======================================================================
const LIMITS = {
  // One frame's displacement of the body beyond what the tape moved him.
  // Frames are 1/20 s apart (PACE below).
  jump: 0.6,
  // How far the body may be drawn from the tape before the whistle.
  off: 1.5,
  // The same in the helmet view, measured from where the helmet camera
  // has moved him to keep him off the lens.
  offHelmet: 1.5,
  // The most the helmet camera may move anyone off the tape, which is
  // the widest berth it gives (BERTH.hitMost in fp/js/camera/helmet-berth.js).
  helmetShift: 1.8,
  // How far his spot at a moment reached again, by looping or scrubbing,
  // may be from his spot there when it was first played through.
  again: 0.15,
  // How far his spot may drift while the tape stands still.
  held: 0.02,
  // How much of the hop onto the ball is left uneased on the first step
  // that shows a catch. A detour round the quarterback counts against
  // this too, so the catches swept are by receivers clear of him.
  catchHop: 0.2,
  // One recorded step (1/60 s) of the tape itself, catches aside.
  tapeStep: 0.3,
  // How far a player put back by playback may be from his recorded spot.
  slot: 0.01,
};

// Known larger movements, let through up to the limits given here in
// place of those above. `when(e)` says which measurements each covers;
// `watcher()` below lists what `e` holds. The largest each covered is
// printed after the run.
const LINEMEN = new Set(["OL", "DL", "EDGE"]);
const ALLOWED = [
  {
    name: "linemen making room for a scrambling quarterback",
    why: "his own men step out of his way and rushers who miss fall aside (gameday/free-animation.js)",
    off: 2.5, offHelmet: 2.75,
    when: (e) => e.free && LINEMEN.has(e.pos),
  },
  {
    name: "spare blockers stepping over to help",
    why: "a blocker with nobody of his own closes onto a rusher beside him (gfx/anim/pairs/fight/double/)",
    off: 2.2, offHelmet: 2.2,
    when: (e) => e.what === "set",
  },
];

// Measurements left out altogether. `when(e)` as above. Besides these,
// `off` is not measured from the last step of the tape on, where the
// aftermath takes over, and `jump` is not measured across a cut, a loop
// back to the start or a seek.
const EXCLUDED = [
  { name: "own body in the helmet view", when: (e) => e.own },
];

// ======================================================================
// PACE. Frames are drawn at this rate to keep the sweep short. The limits
// above were set at this pace.
// ======================================================================
const HZ = 20, PACE = 60 / HZ; // frames a second, and recorded steps a frame
const LIVE_GAP = 0.1; // seconds between frames drawn of live play
const HOLD = 2; // frames drawn of the aftermath at the end of the tape
const AGAIN = 2; // frames drawn after the loop starts over

// ======================================================================
// PLAYS. Frozen first snaps from scripts/fixtures/first-snaps, one of
// each kind.
// `moves`: [t, x, y] steering. `to`, `at`: a throw, by default on time.
// `skip`: seconds into the run film at which it is skipped.
// `concept`: another call staged on that snap.
// `all22`, `helmet`: [from, to] seconds of the tape played in that view,
// `to` left out for the whistle. A view not named plays the whole tape.
// Either may be a function of the play's moments (momentsOf() below).
// Detours round the quarterback are kept only when the outside view
// starts at the snap (gfx/anim/avoid.js), so that view starts later only
// on plays where none showed. Likewise the helmet view of the keep
// starts before the mesh, as the side a back is eased to off the lens
// is chosen once (gfx/anim/free-clear.js).
// `only`: the one renderer swept. The skipped give records the same tape
// as the give played out, and only the new renderer keeps anything of
// live play.
// ======================================================================
const RPO = { date: "2027-01-02", book: "reid" };
const PLAYS = [
  { id: "RPO give", ...RPO, kind: "run", all22: (m) => [0, m.mesh + 0.55], helmet: (m) => [m.mesh - 0.35, m.mesh + 0.45] },
  { id: "RPO give skipped at the handoff", ...RPO, kind: "run", skip: 0, only: "new", all22: (m) => [0, m.mesh + 0.15], helmet: (m) => [0, m.mesh - 0.15] },
  { id: "RPO keep and scramble", ...RPO, concept: "rpoStick", kind: "scramble", moves: [[0.9, 1, 1], [1.8, 0.4, 1]], all22: (m) => [0, m.mesh + 0.95], helmet: (m) => [m.mesh - 0.35, m.mesh + 0.75] },
  { id: "RPO throw", ...RPO, kind: "complete", to: "o_Z", helmet: (m) => [m.mesh - 0.35] },
  { id: "called handoff", date: "2027-01-10", book: "mcvay", concept: "zoneRun", kind: "run", all22: (m) => [0, m.mesh + 0.5], helmet: (m) => [m.mesh - 0.2, m.mesh + 0.5] },
  { id: "play action", date: "2026-12-28", book: "mcvay", kind: "complete", to: "o_Y", at: 1.05, all22: (m) => [0, m.catch + 0.2], helmet: (m) => [m.mesh - 0.05, m.catch + 0.2] },
  { id: "dropback catch", date: "2027-01-03", book: "johnson", kind: "complete", to: "o_Z", all22: (m) => [m.throw - 0.35], helmet: (m) => [m.catch - 0.4] },
  { id: "sack", date: "2027-01-17", book: "mccarthy", kind: "sack", all22: (m) => [m.hit - 0.9], helmet: (m) => [m.hit - 0.6] },
  { id: "free scramble", date: "2026-12-30", book: "johnson", kind: "scramble", moves: [[1.0, 0.8, 0.6], [1.8, 0.2, 1]], helmet: (m) => [m.scramble - 0.7] },
];
// ----------------------------------------------------------------------
// Loading.
const here = path.dirname(fileURLToPath(import.meta.url));
const qb = path.join(here, "..", "qb");
const url = (f) => pathToFileURL(path.join(qb, f)).href;
const load = (f) => import(url(f));
const text = (f) => fs.readFileSync(path.join(qb, f), "utf8");
const bytes = (f) => { const b = fs.readFileSync(path.join(qb, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60, FRAME = 1 / HZ, W = 1280, H = 720;
const noop = () => {};
const far = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

const FILES = {
  flow: "js/app/snap-flow.js", events: "js/app/game-events.js", first: "js/app/first-snaps.js", game: "js/sim/game.js", knobs: "js/sim/knobs.js",
  options: "fp/js/options.js", tail: "fp/js/incompletion-tail.js", V: "fp/js/view.js", replay: "fp/js/camera/replay.js",
  carry: "fp/js/camera/carry-on.js", lane: "fp/js/camera/head-turn-lane.js", after: "fp/js/motion/aftermath.js",
  cap: "js/gameday/captured.js", teams: "js/render/teams.js", core: "gfx/anim/core.js", lib: "gfx/anim/locomotion/library.js",
  pack: "gfx/players/pack.js", bundled: "gfx/anim/bundled.js", bridge: "gfx/anim/bridge.js",
};
const M = Object.fromEntries(await Promise.all(Object.entries(FILES).map(async ([k, f]) => [k, await load(f)])));
const V = M.V;
// The mesh ease follows tape time once the page hands over the recording.
// A tree from before that has no such call, and runs without it so that
// what it gets wrong is still measured.
const RECORDING = "fp/js/motion/tape-recording.js";
const { withRecording } = fs.existsSync(path.join(qb, RECORDING)) || text("fp/js/main.js").includes("withRecording") ? await load(RECORDING) : { withRecording: (tape) => tape };
// The wait after the whistle is shorter where the fall was drawn before it.
const FLOW = "fp/js/interface/contact-flow.js";
const { endTiming } = fs.existsSync(path.join(qb, FLOW)) || text("fp/js/main.js").includes("endTiming") ? await load(FLOW) : { endTiming: V.postPlayTiming };

const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
const theme = M.teams.resolveTheme({ playbook: "reid", seedKey: "sweep", kickoff: "day", weather: { kind: "clear" } });
const rigs = (await M.pack.readPack(bytes("gfx/players/assets/players.bin"))).head;
const models = Object.fromEntries(Object.entries(rigs.rigs).map(([n, r]) => [n, { bones: rigs.bones, prims: [], extras: r.extras || {}, calibration: r.calibration }]));
const builds = M.core.describeBuilds(models, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
const contact = await M.bundled.loadContact();

// ----------------------------------------------------------------------
// The new renderer: its animation core, fed as gfx/anim/players.js feeds it.
function newRenderer() {
  const core = M.core.createCore({ clips, theme, builds, contact: contact() });
  const players = { core, frame: null };
  const lens = { x: 0, y: 0, z: 0, fwd: [0, 1, 0], fov: 60, aspect: W / H };
  return {
    // Without `fpReplay` the broadcast angle, which is not swept, is not built.
    picture: { size: { w: W, h: H }, isNew: true, world: { world: { parts: { players, theme } } } },
    draw(f, c) {
      const cp = Math.cos(c.pitch);
      Object.assign(lens, { x: c.x, y: c.y, z: c.z, fov: c.fov });
      lens.fwd[0] = Math.cos(c.yaw) * cp; lens.fwd[1] = Math.sin(c.yaw) * cp; lens.fwd[2] = Math.sin(c.pitch);
      core.look(lens);
      const d = (players.frame = core.update(f));
      const bodies = new Map();
      for (const it of d.list) {
        const i = d.info.get(it.p.id);
        if (i && i.root) bodies.set(it.p.id, { x: i.root[0], y: i.root[1], px: it.x, py: it.y, what: i.contact ? i.contact.kind || "contact" : i.kind });
      }
      return { info: d.info, bodies, cut: !!d.cut, after: !!d.loose };
    },
    errors: () => [core.contactError, ...core.layerErrors.map((e) => e.err || e)].filter(Boolean),
  };
}

// The standard renderer: fp/js/picture.js, gameday/world.js and
// gameday/scene.js as they are, with only what paints pixels stood in for.
const quiet = (o = {}) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : typeof k === "symbol" || k === "then" ? undefined : noop) });
const stand = { seen: null };
async function loadStandard() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qb-sweep-"));
  const key = "__qbSweepStand";
  globalThis[key] = stand;
  const G = `const S = globalThis.${key};`;
  const stubs = {
    "js/gameday/vendor/three.module.min.js": "export const WebGLRenderer = S.Renderer;",
    "js/gameday/field-paint.js": "export const paintField = S.noop, paintNumberSheet = S.noop, paintNumber = S.noop, tileNoise = (n) => new Float32Array(n * n);",
    "js/gameday/bodies.js": "export const createBodies = S.bodies;",
    "js/gameday/skinned.js": "export const loadModel = async () => ({}), createSkinned = S.bodies;",
    "js/gameday/captured.js": "export const loadClips = async () => S.clips, createCaptured = S.captured;",
    "js/gameday/stadium.js": "export const createStadium = S.stadium;",
    "js/gameday/turf-art.js": "export const createTurfArt = S.art;",
  };
  const copies = ["fp/js/picture.js", "js/gameday/world.js", "js/gameday/scene.js"];
  const put = (f, src) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), src); };
  put("package.json", '{"type":"module"}');
  for (const [f, src] of Object.entries(stubs)) put(f, `${G}\nexport * from ${JSON.stringify(url(f))};\n${src}\n`);
  for (const f of copies) {
    const at = (rel) => { const to = path.posix.join(path.posix.dirname(f), rel); return copies.includes(to) || stubs[to] ? rel : url(to); };
    let src = text(f).replace(/((?:from|import\()\s*)"(\.[^"]+)"/g, (_, a, rel) => `${a}"${at(rel)}"`);
    if (f.endsWith("scene.js")) src = `const document = globalThis.${key}.document;\n${src}`;
    put(f, src);
  }
  const THREE = await load("js/gameday/vendor/three.module.min.js");
  const ctx2d = quiet();
  Object.assign(stand, {
    noop, clips,
    document: { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) },
    Renderer: class {
      constructor() {
        return quiet({ shadowMap: {}, debug: {}, capabilities: { getMaxAnisotropy: () => 1 }, extensions: { has: () => false }, info: { render: { calls: 0, triangles: 0 } }, getContext: () => quiet({ getExtension: () => null }) });
      }
    },
    stadium: () => quiet(),
    art: () => quiet({ mesh: new THREE.Object3D() }),
    captured(lib) {
      const c = M.cap.createCaptured(lib), place = c.placeHands;
      return { ...c, placeHands(list, ctx, now) { Object.assign(stand.seen, { cut: !!ctx.snap, after: ctx.state.phase === "dead" && !ctx.replay }); return place.call(c, list, ctx, now); } };
    },
    bodies({ ghost }) {
      const info = new Map();
      return quiet({
        group: new THREE.Group(), drawn: { near: 0 }, prepare: () => true,
        update(list) {
          if (ghost) return info;
          info.clear();
          stand.seen.list = list;
          for (const it of list) {
            if (!it.J) continue; // his arms alone, while his body is hidden
            const J = it.J, b = M.bridge.oldBody(J), hands = J.arms.map((a) => a.hand);
            info.set(it.p.id, { head: b.head, eye: b.eye, look: J.headFwd, chest: b.chest, hands, ball: hands[1], kind: it.pose.kind });
          }
          return info;
        },
      });
    },
  });
  try {
    return await import(pathToFileURL(path.join(dir, copies[0])).href);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const standard = await loadStandard();

async function standardRenderer() {
  const picture = standard.createPicture({ addEventListener: noop, removeEventListener: noop });
  assert.ok(picture, "the standard scene starts");
  picture.resize(W, H, 1, 0);
  for (let i = 0; i < 20 && !picture.stats().players.ready; i++) await new Promise((r) => setImmediate(r));
  assert.equal(picture.stats().players.motion, "captured");
  return {
    picture,
    draw(f, c) {
      const seen = (stand.seen = {});
      picture.aim(c);
      const { players } = picture.draw(f);
      const bodies = new Map();
      for (const it of seen.list) if (it.J) bodies.set(it.p.id, { x: it.J.pelvis[0], y: it.J.pelvis[1], px: it.x, py: it.y, what: it.pose.kind });
      return { info: players, bodies, cut: seen.cut, after: seen.after };
    },
    errors: () => [],
  };
}
// `live`: seconds between frames drawn of live play. The new renderer
// records contact there; the standard one keeps nothing of it.
// `after`: frames drawn of the end of the tape from outside.
const RENDERERS = { new: { make: newRenderer, live: LIVE_GAP, after: HOLD }, standard: { make: standardRenderer, live: 1, after: 1 } };

// ----------------------------------------------------------------------
// One snap on a page that drives the flow as main.js does.
const UI = ["refresh", "closeMenu", "loading", "loaded", "gameReady", "summary", "snapStarting", "snapStarted", "bark", "banner", "shake", "cheer", "lowerThird", "dots", "replayStarted", "tape"];
const days = {};

function createPage(c, R) {
  const day = (days[c.date] ||= JSON.parse(fs.readFileSync(path.join(here, "fixtures/first-snaps", `${c.date}.json`), "utf8")));
  const daily = M.first.unpack(day.books[c.book]), sc = daily.scenarios[0];
  if (c.concept) { sc.concept = c.concept; delete sc.play; }
  const game = M.game.createGame("daily", M.knobs.KNOBS, { dateKey: c.date, playbook: c.book, prebuilt: daily, snapOptions: { ...M.options.SNAP_OPTIONS, playerEyes: true } });
  const app = { paused: false, frames: [], replay: null, loopReplay: null, eventsSeen: 0, lastPhase: null, lastEntry: null, game, mem: new Map(), postPlay: null, cut: true, deadAt: null, eye: null, head: null, sacker: null };
  const view = V.createView(), cam = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 60 };
  view.mode = "helmet"; view.snapped = true;
  const ctx = { eye: null, head: null, sacker: null, qbX: 0, qbY: 0, look: { yaw: 0, pitch: 0 }, mouseLook: true, ball: [0, 0, 0], deadFor: 0, calm: false, glide: true, polish: true, softLook: false, aspect: W / H, frame: true, pace: 1, holding: false };
  let ms = 1000, drawnAt = 1000, shown = "presnap";

  // enterPostPlayAll22() and holdReplayEnd().
  const enter = (s) => {
    if (app.runFilm) return;
    app.postPlay = null;
    app.eye = app.head = app.sacker = ctx.eye = ctx.head = ctx.sacker = null;
    view.mode = "sky"; view.snapped = true; app.cut = true;
    if (app.replay || !app.frames.length) return;
    flow.startLoopReplay({ speed: 1 });
    const kind = s.result && s.result.kind;
    if (["complete", "run", "scramble", "sack"].includes(kind)) {
      flow.setLoopTime(app.loopReplay.duration);
      app.loopReplay.hold = kind === "sack" ? 1.5 : 1.1;
    }
  };
  const wait = (s, settle) => { const t = endTiming(s); return (app.postPlay = { state: s, elapsed: 0, whistleAt: t.whistle, replayAt: t.replay, settled: false, settle }); };
  const settle = (pp) => { if (pp.settled) return; pp.settled = true; const fn = pp.settle; pp.settle = null; if (fn) fn(); };
  const ui = Object.assign(Object.fromEntries(UI.map((k) => [k, noop])), {
    radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop },
    playRunBeforeGrade: true, playPostFilmBeforeGrade: true,
    createPostFilm: (s, meta) => M.tail.createIncompleteTail(s, meta),
    onFilmEnd(s) { if (s && s.incompleteTail) { app.deadAt = ms; enter(s); } },
    deferSettle(s, fn) {
      if (s.incompleteTail || app.replay || app.loopReplay || app.lastEntry || !(endTiming(s).replay > 0)) return false;
      if (app.postPlay && app.postPlay.state === s) { if (app.postPlay.settled) return false; app.postPlay.settle = fn; return true; }
      wait(s, fn);
      return true;
    },
  });
  const flow = M.flow.createSnapFlow({
    app, events: M.events.createGameEvents(), oracle: { analyze: async () => sc.analysis, daily: async () => daily },
    prefs: { playbook: c.book }, savePrefs: noop, tendencies: { observe: noop, finishDaily: noop }, dateKey: c.date,
    clock: { now: () => ms, later: () => 0, cancel: noop }, ui,
  });
  flow.startPreparedSnap(game, sc, { huddle: false });
  const s = app.state, all = [...s.offense, ...s.defense];

  const active = () => s.phase === "dead" && !app.postPlay && !app.replay && !app.runFilm && !!app.lastEntry;
  const carryOn = M.carry.createCarryOn();
  const replayCam = M.replay.connectReplay({ app, view, active, picture: () => R.picture, calm: () => false, room: (size, fresh, out) => Object.assign(out, { under: 0.2, over: 0.08, side: 0 }), settle: noop, changed: noop, refresh: noop, lines: () => false, caption: null, ctx });
  globalThis.fpReplayAngles = M.replay.replayAngles;
  const aftermath = M.after.createAftermath({ app, view, carryOn, picture: () => R.picture, calm: () => false });
  const overlay = V.createStateOverlay(), mem = new Map();

  // What the player does.
  const an = sc.analysis || { reads: [] };
  const to = c.to, read = (an.reads || []).find((r) => r.id === to), at = c.at ?? (read ? read.idealT : 1);
  let pre = 0, hut = -1, move = -1, thrown = !to, film = 0;
  function input(dt) {
    if (app.runFilm) {
      if (c.skip !== undefined && film >= c.skip - 1e-6) { P.skippedAt = app.frames.length; P.skipped = flow.skipFilm(); }
      film += dt;
      return;
    }
    if (s.phase === "presnap") {
      pre += dt;
      if (pre >= 0.3 && (hut < 0 || pre - hut > 0.3)) { hut = pre; flow.doSnap(); }
      return;
    }
    if (s.phase !== "live" || s.ball.state !== "held") return;
    if (to && !s.qbRunner && !s.throwQueue) flow.act({ type: "look", id: to });
    let k = -1;
    (c.moves || []).forEach((m, i) => { if (s.t >= m[0] - 1e-6) k = i; });
    if (k >= 0 && k !== move) { move = k; flow.act({ type: "move", x: c.moves[k][1], y: c.moves[k][2], manual: true }); }
    if (!thrown && s.t >= at - 1e-6) { thrown = true; flow.throwTo(to); }
  }

  const P = { c, app, flow, s, all, skipped: false, skippedAt: 0 };
  // frame() and draw().
  P.step = (dt = FRAME, paint = true) => {
    ms += dt * 1000;
    input(dt);
    const before = s.phase;
    flow.tick(dt, ms);
    flow.pumpEvents();
    if (s.phase !== shown) {
      shown = s.phase;
      if (s.phase === "dead") {
        app.deadAt = ms;
        if (!(app.postPlay && app.postPlay.state === s)) {
          if (!app.lastEntry && !app.runFilm && !s.incompleteTail && endTiming(s).replay > 0) wait(s, null);
          else enter(s);
        }
      }
    } else if (before === "dead" && app.postPlay) {
      const pp = app.postPlay;
      pp.elapsed += dt;
      if (pp.elapsed >= pp.whistleAt) settle(pp);
      if (pp.elapsed >= pp.replayAt || (pp.blocked && pp.settled && pp.elapsed >= pp.whistleAt + 0.15)) { app.postPlay = null; settle(pp); enter(s); }
    }
    const tape = app.replay ? flow.tape : flow.loopTape;
    withRecording(tape, s, app.frames);
    const rep = !!tape, ahead = rep ? 0 : flow.lead;
    const ds = rep ? V.replayViewState(s, tape, overlay) : s;
    const eyes = () => { const on = view.mode === "helmet"; ctx.eye = on ? app.eye : null; ctx.head = on ? app.head : null; ctx.sacker = on ? app.sacker : null; };
    Object.assign(ctx, { qbX: s.qb.x + s.qb.vx * ahead, qbY: s.qb.y + s.qb.vy * ahead, taped: rep, lead: rep ? tape.fraction * DT : ahead, deadFor: !rep && app.deadAt !== null ? (ms - app.deadAt) / 1000 : 0 });
    ctx.ball[0] = s.ball.x ?? s.qb.x; ctx.ball[1] = s.ball.y ?? s.qb.y; ctx.ball[2] = s.ball.z ?? 1.5;
    if (!rep) V.ballAhead(s, ahead, ctx.ball);
    eyes();
    ctx.film = active() ? (P.footprint ||= V.playFootprint(app.frames, s.los, s.ballX)) : null;
    ctx.under = active() ? 0.2 : 0;
    const pp = app.postPlay;
    if (pp && pp.blocked === undefined && view.mode === "helmet") pp.blocked = V.carrierBlocked(s, view);
    ctx.lift = !rep && pp && pp.blocked ? 0.6 : 0;
    if (!replayCam.update(s, dt)) V.updateView(view, ds, ctx, dt);
    else V.stopShake(view);
    carryOn.frame(s, app, view.mode === "sky" && !replayCam.casting, replayCam.on ? replayCam.glides : M.carry.glidesIn(view));
    if (!paint) return null;
    const gap = (ms - drawnAt) / 1000;
    drawnAt = ms;
    aftermath.frame(s, tape, dt);
    app.cut = carryOn.cut(app.cut);
    const on = carryOn.holds(s), st = on ? s : ds, now = carryOn.clock(ms), replay = rep && !on;

    const helmet = view.mode === "helmet";
    eyes();
    const filmed = replayCam.aim(cam);
    if (!filmed) V.cameraOf(view, now / 1000, cam, W / H);
    const hide = new Set(), uc = V.snapDuration(st) <= V.SNAP_TIME.center;
    const hideQb = helmet && uc && (st.phase === "presnap" ? cam.y < st.qb.y - 0.15 : st.phase === "live" && !st.qbRunner && !st.scramble && !st.qbSet && cam.y < st.qb.y - (app.qbHidden ? 0.05 : 0.25) && (app.qbHidden || replay || st.t < 0.1));
    if (hideQb) hide.add(st.qb.id);
    if (helmet && (st.phase === "air" || st.phase === "yac" || (st.phase === "dead" && !!app.postPlay && !V.isSack(st) && !(st.result && st.result.kind === "scramble")))) {
      for (const p of st.offense) if (p !== st.qb && p.id !== st.carrier && M.lane.laneHides(mem, p, cam)) hide.add(p.id);
      for (const p of st.defense) if (far(p.x, p.y, cam.x, cam.y) < 1.3) hide.add(p.id);
    }
    if (filmed) replayCam.hide(hide);
    const cut = app.cut;
    if (cut || (st.phase !== "live" && (replay || !M.lane.laneKeeps(mem, st)))) mem.clear();
    const raw = all.map((p) => [p.x, p.y]);
    const shifts = filmed ? replayCam.shift(st) : null;
    const near = !filmed && !replay && helmet && !R.picture.isNew && ((uc && st.phase === "live" && !st.qbRunner && !st.scramble) || M.lane.laneOn(mem, st, undefined)) ? V.clearNearLens(st, cam, mem, ahead, gap, undefined) : null;
    const given = all.map((p) => [p.x, p.y]);
    let d;
    try {
      d = R.draw({ state: st, theme, now: now / 1000, lead: ahead, huddle: false, replay, tape: on ? null : tape, cut, eyes: helmet ? st.qb.id : undefined, eyesUp: view.over, steadyEye: true, hide: hide.size ? hide : undefined, lines: !helmet, ballScale: V.flightScale(st, ahead), coach: false, ...(filmed ? replayCam.extra : null) }, cam);
    } finally {
      V.restoreNearLens(near);
      replayCam.restore(shifts);
    }
    app.cut = false;
    const me = d.info.get(s.qb.id), sk = !replay && V.isSack(s) && s.result.by ? d.info.get(s.result.by) : null;
    app.sacker = sk && sk.head ? { head: sk.head, chest: sk.chest || sk.head } : null;
    if (!hideQb) { app.eye = me && me.eye ? me.eye.slice() : null; app.head = me ? me.look : null; }
    else { app.eye = [s.qb.x, s.qb.y, app.eye ? app.eye[2] : 1.72]; app.head = null; }
    app.qbHidden = hideQb;
    return { bodies: d.bodies, tape, raw, given, dt, helmet, cut: cut || d.cut, after: d.after || on };
  };

  // Plays the snap out. Live play is ticked step by step, so that inputs
  // land on the same step whatever the pace. It is drawn now and then, and
  // at the ordinary pace up to the whistle (`whistle`, in recorded steps)
  // or up to the moment a film is skipped.
  P.live = (whistle, every) => {
    const gap = Math.round(every * 60);
    let since = Infinity, dead = 0;
    for (let i = 0; i < 60 * 30 && !app.loopReplay; i++) {
      since++;
      const n = app.frames.length + 1;
      const close = c.skip !== undefined ? !!app.runFilm && film + 2 * DT >= c.skip - 1e-6 : n === whistle || n === whistle - PACE;
      let due = s.phase !== "presnap" && (since >= gap || close);
      if (s.phase === "dead" && !app.runFilm) due = dead++ === PACE;
      if (due) since = 0;
      P.step(DT, due);
    }
    assert.ok(app.loopReplay, `${c.id}: the replay opens`);
  };
  return P;
}

// ----------------------------------------------------------------------
// Measuring.
const report = { worst: {}, allowed: {} };

function limitFor(kind, e) {
  let most = LIMITS[kind], by = null;
  for (const a of ALLOWED) if (a[kind] > most && a.when(e)) { most = a[kind]; by = a.name; }
  return { most, by };
}

// The recorded step that first shows a catch, read off the tape itself:
// the first after the ball has been in the air. -1 without a catch.
function catchStep(P) {
  const fr = P.app.frames;
  if (!P.s.catchFrom || !P.s.catchPoint) return -1;
  return fr.findIndex((f, n) => n > 0 && fr[n - 1].at(-1) === 1 && f.at(-1) !== 1);
}

function watcher(P, renderer) {
  const { s, all, app } = P, frames = app.frames, last = frames.length - 1;
  const cf = s.catchFrom, caught = catchStep(P);
  const w = { fails: [], prev: null, played: new Map(), frames: 0, joined: 0, matched: 0, eased: 0, loops: 0, seen: new Set(), view: "", caught };
  const judge = (kind, size, e) => {
    const { most, by } = limitFor(kind, e);
    const into = by ? report.allowed : report.worst, key = by ? `${by}, ${kind}` : `${renderer} ${kind}`;
    if (size <= most && into[key] && size <= into[key].size) return;
    const m = { ...e, kind, size, most, by };
    if (size <= most) into[key] = m;
    else w.fails.push(m);
  };
  w.see = (r, how) => {
    const t = r.tape.t, step = r.tape.step, f = frames[step], lead = Math.min(0.05, r.tape.fraction * DT);
    const A = w.prev, now = { t, after: r.after, men: new Map() };
    w.frames++;
    // A cut, a loop back to the start or a seek is meant to move everyone.
    const joined = !!A && !r.cut && t >= A.t - 1e-6 && t - A.t <= r.dt + 1e-3;
    if (joined) w.joined++;
    else if (A && (how === "play" || how === "again" || how === "resume")) assert.fail(`${P.c.id}, ${renderer}, ${w.view}: playback was cut at ${t.toFixed(2)} s`);
    const span = r.after ? r.dt : A ? t - A.t : 0;
    const still = joined && !r.after && !A.after && Math.abs(t - A.t) < 1e-6;
    const key = Math.round(t * 6000), first = r.after ? null : w.played.get(key);
    if (first) w.matched++;
    else if (how === "play" && !r.after && step < last) w.played.set(key, now);
    all.forEach((p, i) => {
      const k = i * 7, [rx, ry] = r.raw[i];
      if (!r.after) assert.ok(far(rx, ry, f[k], f[k + 1]) <= LIMITS.slot, `${P.c.id}: ${p.id} is put back off his recorded spot`);
      const b = r.bodies.get(p.id);
      if (!b) return;
      const tx = f[k] + f[k + 3] * lead, ty = f[k + 1] + f[k + 4] * lead;
      const sx = r.given[i][0] - rx, sy = r.given[i][1] - ry;
      const m = { x: b.x, y: b.y, px: b.px, py: b.py, tx, ty, vx: f[k + 3], vy: f[k + 4] };
      now.men.set(p.id, m);
      w.seen.add(p.id);
      // `how`: what was being done with the tape. `what`: what he was
      // doing. `after`: in the aftermath. `free`: a free scramble.
      const e = { play: P.c.id, renderer, view: w.view, how, id: p.id, pos: p.pos, t, what: b.what, after: r.after, own: r.helmet && p === s.qb, free: !!s.free };
      if (EXCLUDED.some((x) => x.when(e))) return;
      if (!r.after && step < last) {
        if (r.helmet) judge("helmetShift", Math.hypot(sx, sy), e);
        judge(r.helmet ? "offHelmet" : "off", far(b.x, b.y, tx + sx, ty + sy), e);
      }
      // On the first step that shows a catch he still stands where his
      // body was, to be eased onto the ball from there.
      if (step === caught && cf.id === p.id && !r.after && lead < 1e-4) {
        const hx = cf.x - s.catchPoint.x, hy = cf.y - s.catchPoint.y, hop = Math.hypot(hx, hy);
        w.eased++;
        if (hop > 0.05) judge("catchHop", Math.max(0, hop - ((m.px - tx - sx) * hx + (m.py - ty - sy) * hy) / hop), e);
      }
      const o = first && first.men.get(p.id);
      if (o) judge("again", far(m.px, m.py, o.px, o.py), e);
      const a = joined && A.men.get(p.id);
      if (!a) return;
      if (still) judge("held", far(m.px, m.py, a.px, a.py), e);
      const dx = m.x - a.x, dy = m.y - a.y;
      // How far he went off the line he was running.
      const vx = a.vx * span, vy = a.vy * span, v2 = vx * vx + vy * vy;
      const u = v2 > 1e-10 ? Math.min(1.25, Math.max(0, (dx * vx + dy * vy) / v2)) : 0;
      const beyond = Math.hypot(dx - vx * u, dy - vy * u);
      judge("jump", r.after ? beyond : Math.min(beyond, Math.hypot(dx - (tx - a.tx), dy - (ty - a.ty))), e);
    });
    w.prev = now;
  };
  return w;
}

function checkTape(P) {
  const fr = P.app.frames, cf = P.s.catchFrom;
  for (let i = 1; i < fr.length; i++) P.all.forEach((p, j) => {
    const d = far(fr[i][j * 7], fr[i][j * 7 + 1], fr[i - 1][j * 7], fr[i - 1][j * 7 + 1]);
    if (cf && cf.id === p.id && Math.abs((i + 1) * DT - cf.t) < 0.1) return;
    assert.ok(d <= LIMITS.tapeStep, `${P.c.id}: ${p.id} moves ${d.toFixed(2)} yd in one recorded step at ${((i + 1) * DT).toFixed(2)} s`);
  });
}

// Draws the first `n` frames of a hold on the end of the tape, lets the
// rest run out and draws the loop back to the start.
function hold(P, w, how, n) {
  const lp = P.app.loopReplay;
  for (let i = 0; i < n && lp.hold > FRAME; i++) w.see(P.step(), how);
  if (lp.hold > FRAME) lp.hold = FRAME / 2;
  w.see(P.step(), "loop");
  assert.ok(lp.i < 1 && !(lp.hold > 0), `${P.c.id}: the replay loops`);
  w.loops++;
}

// When things happen on the tape, in seconds. Without a struggle before
// the whistle the hit is the whistle.
function momentsOf(P) {
  const s = P.s, end = (P.app.frames.length - 1) * DT, caught = catchStep(P);
  return {
    mesh: s.mesh ? s.mesh.t : s.drop.mesh || s.drop.fake, throw: s.throwInfo && s.throwInfo.t, catch: caught < 0 ? NaN : caught * DT,
    hit: s.tackle ? s.tackle.t0 : end, scramble: s.scramble ? s.scramble.t0 : end,
  };
}

// The steps of the tape played in a view: [start, stop].
function spanOf(P, angle) {
  const span = typeof P.c[angle] === "function" ? P.c[angle](momentsOf(P)) : P.c[angle];
  const last = P.app.frames.length - 1, [from = 0, to] = span || [], grid = (sec) => Math.round(sec * HZ) * PACE;
  assert.ok(Number.isFinite(from) && (to === undefined || Number.isFinite(to)), `${P.c.id}: ${angle} is timed from a moment the play has`);
  return [Math.max(0, grid(from)), to ? Math.min(last, grid(to)) : last];
}

function sweepView(P, w, angle, after) {
  const { flow, app, s } = P, lp = app.loopReplay, last = app.frames.length - 1, end = last * DT;
  assert.ok(M.replay.replayAngles.select(angle), `${angle} is offered`);
  w.view = angle; w.prev = null; w.played = new Map();
  const go = (how, n = 1) => { for (let i = 0; i < n; i++) w.see(P.step(), how); };
  const seek = (sec) => { flow.toggleLoopPause(true); flow.setLoopTime(Math.max(0, Math.min(end, sec))); };
  const scrubBy = (sec) => seek(flow.loopTape.t - DT + sec);
  const [start, stop] = spanOf(P, angle), toEnd = stop === last, outside = angle === "all22";
  const within = (k) => start + (stop - start) * k;
  // The nearest moment drawn on the way through. On a tape joined midway
  // what is eased is kept only after the first frame (gameday/tape-kept.js),
  // so the first few are left alone.
  const soonest = start + (start > 0 ? 4 : 1) * PACE, latest = Math.floor(Math.min(stop, last - 1) / PACE) * PACE;
  const drawn = (step) => Math.max(soonest, Math.min(latest, Math.round(step / PACE) * PACE)) * DT;

  // Play through, loop, and a little of the next time round.
  if (lp.i > 0 || start > 0) { flow.setLoopTime(start * DT); flow.toggleLoopPause(false); }
  for (let n = 0; n < 2000 && !(lp.hold > 0) && (toEnd || lp.i < stop - 1e-6); n++) go("play");
  if (toEnd) {
    assert.ok(lp.hold > 0, `${P.c.id}: the replay reaches its end`);
    hold(P, w, "end", outside ? after : 1);
    go("again", AGAIN);
  }

  // Seek past the catch or late into what was played, and back onto the
  // catch itself. Seek back to the mesh, the fake or earlier in what was
  // played, and resume. From outside, also pause first, step back from
  // the first seek and hold there, and drag on a frame before resuming.
  const caught = w.caught > start && w.caught < stop ? w.caught : -1;
  const on = caught >= 0 ? Math.min(caught + 6, stop - 1) : within(0.8);
  const mark = s.drop.mesh ? s.drop.mesh * 60 - 12 : s.drop.fake ? s.drop.fake * 60 : -1;
  const back = mark >= soonest && mark <= within(0.6) ? mark : within(0.4);
  if (outside) { flow.toggleLoopPause(true); go("pause"); }
  seek(drawn(on)); go("seek on");
  if (caught >= 0) { seek((caught + 1e-6) * DT); go("seek to the catch"); }
  if (outside) { scrubBy(-0.25); go("step back", 2); }
  seek(drawn(back)); go("seek back");
  if (outside) { scrubBy(FRAME); go("drag on"); }
  flow.toggleLoopPause(false);
  go("resume");
}

const say = (e) => `${e.play}, ${e.renderer}, ${e.view}, ${e.how}: ${e.id} (${e.what}) ${e.kind} ${e.size.toFixed(2)} yd at ${e.t.toFixed(2)} s (limit ${e.most})`;

// The worst failure of each kind in each view, worst first.
function worstOf(fails) {
  const seen = new Set();
  return fails.sort((a, b) => b.size / b.most - a.size / a.most).filter((e) => {
    const k = `${e.kind} ${e.view}`;
    return !seen.has(k) && seen.add(k);
  }).slice(0, 4);
}

// How many steps a play's tape records, so that live play can be drawn
// up to its whistle. Counted once a play, on a page that shows nobody.
const BLANK = { picture: { size: { w: W, h: H }, isNew: true }, draw: () => ({ info: new Map(), bodies: new Map() }) };
const counted = new Map();
function stepsOf(c) {
  if (!counted.has(c)) {
    const P = createPage(c, BLANK);
    P.live(0, 1);
    counted.set(c, P.app.frames.length);
  }
  return counted.get(c);
}

// One play on one renderer. Returns what failed.
async function sweep(c, renderer) {
  const how = RENDERERS[renderer];
  // Cameras and animation that fail warn and switch themselves off.
  const warned = [], { warn, error } = console;
  console.warn = console.error = (...a) => warned.push(a.map(String).join(" "));
  try {
    // Counted first: the page made last owns the replay angles.
    const steps = stepsOf(c), R = await how.make(), P = createPage(c, R);
    P.live(steps, how.live);
    assert.equal(P.s.result.kind, c.kind, c.id);
    assert.equal(P.app.frames.length, steps, `${c.id}: the same tape is recorded each time`);
    if (c.skip !== undefined) assert.ok(P.skipped && P.skippedAt < steps, `${c.id}: the film was skipped`);
    checkTape(P);
    const w = watcher(P, renderer);
    w.view = "all22";
    hold(P, w, "open", 1);
    const views = ["all22", "helmet"];
    for (const angle of views) sweepView(P, w, angle, how.after);
    assert.equal(w.loops, 1 + views.filter((v) => spanOf(P, v)[1] === P.app.frames.length - 1).length, `${c.id}: loops`);
    assert.equal(w.seen.size, P.all.length, `${c.id}: every player is drawn`);
    assert.ok(w.joined > w.frames * 0.7 && w.matched >= 6, `${c.id}, ${renderer}: frames were compared (${w.joined} of ${w.frames}, ${w.matched} again)`);
    if (c.kind === "complete") assert.ok(w.eased >= 2, `${c.id}, ${renderer}: the catch was seen in both views`);
    assert.deepEqual([...R.errors().map(String), ...warned], [], `${c.id}: ${renderer} animation`);
    return worstOf(w.fails).map(say);
  } finally {
    Object.assign(console, { warn, error });
  }
}

for (const c of PLAYS) test(`${c.id}: nobody jumps in the replay`, async () => {
  const fails = [];
  for (const renderer of Object.keys(RENDERERS)) if (!c.only || c.only === renderer) fails.push(...(await sweep(c, renderer)));
  if (fails.length) assert.fail(fails.join("\n"));
});

test.after((t) => {
  for (const k of Object.keys(report.worst).sort()) t.diagnostic(`largest: ${say(report.worst[k])}`);
  for (const e of Object.values(report.allowed)) t.diagnostic(`allowed (${e.by}): ${say(e)}`);
});
