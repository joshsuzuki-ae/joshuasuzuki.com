// A play-action snap through the first-person camera, the head turn and
// the new renderer's animation, without a browser. Shared by the
// qb-render-head-turn tests. `root` is the tree to load, so the same
// harness can measure another checkout.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

export const DT = 1 / 60;
const DEG = Math.PI / 180;
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const FILES = {
  core: "qb/gfx/anim/core.js", cap: "qb/js/gameday/captured.js", themes: "qb/js/render/teams.js", lib: "qb/gfx/anim/locomotion/library.js",
  pack: "qb/gfx/players/pack.js", engine: "qb/js/sim/engine.js", game: "qb/js/sim/game.js", knobs: "qb/js/sim/knobs.js",
  snaps: "qb/js/app/first-snaps.js", opts: "qb/fp/js/options.js", sk: "qb/gfx/anim/skeleton.js", ball: "qb/gfx/anim/ball.js",
  handling: "qb/gfx/football/handling.js", seen: "qb/gfx/football/snap-eyes.js", under: "qb/gfx/anim/under/hands.js",
  old: "qb/js/gameday/ball.js", interp: "qb/js/gameday/interpolate.js", view: "qb/fp/js/view.js", turn: "qb/fp/js/camera/head-turn.js",
};

export async function loadTree(root = HERE) {
  const load = (f) => import(pathToFileURL(path.join(root, f)).href);
  const bytes = (f) => { const b = fs.readFileSync(path.join(root, "qb", f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
  const M = Object.fromEntries(await Promise.all(Object.entries(FILES).map(async ([k, f]) => [k, await load(f)])));
  const h = (await M.pack.readPack(bytes("gfx/players/assets/players.bin"))).head, models = {};
  for (const [n, r] of Object.entries(h.rigs)) models[n] = { bones: h.bones, prims: [], extras: r.extras || {}, calibration: r.calibration };
  M.builds = M.core.describeBuilds(models, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.themes.resolveTheme({ playbook: "shanahan", seedKey: "turn", kickoff: "day", weather: { kind: "clear" } });
  M.clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  M.root = root; M.load = load; M.days = {};
  return M;
}

// A fixture's first snap ("2026-12-30:shanahan"), a shipped day's
// ("live:2027-01-08:reid", built past the shipped days) or a built one ("gunTrey/paShot[/dir]").
export function makeSnap(M, name) {
  const { engine, game, knobs, opts } = M;
  let s;
  if (name.includes("/")) {
    const [formation, concept, dir = "1"] = name.split("/");
    s = engine.createSnap({ knobs: knobs.KNOBS, los: 35, ballX: 160 / 6, dir: +dir, down: 1, togo: 10, formation, concept, kill: "verts", coverage: "cover3", seed: 3302, auto: false, playClock: 20, ...opts.SNAP_OPTIONS, playerEyes: true });
  } else {
    const parts = name.split(":"), live = parts[0] === "live", [date, book] = parts.slice(live ? 1 : 0);
    const file = path.join(M.root, live ? "qb/data/first-snaps" : "scripts/fixtures/first-snaps", `${date}.json`);
    const snapOptions = { ...opts.SNAP_OPTIONS, playerEyes: true };
    let g;
    if (live && !fs.existsSync(file)) {
      // Past the shipped days the game builds the snap itself.
      const key = `${date}:${book}`;
      if (!M.days[key]) { const one = game.createGame("daily", knobs.KNOBS, { dateKey: date, playbook: book, firstOnly: true }); M.days[key] = { scenarios: one.scenarios.slice(0, 1), weather: one.scenarios[0].weather }; }
      const pre = M.days[key];
      g = game.createGame("daily", knobs.KNOBS, { dateKey: date, playbook: book, prebuilt: { ...pre, scenarios: pre.scenarios.slice() }, snapOptions });
    } else {
      const day = (M.days[file] ||= JSON.parse(fs.readFileSync(file, "utf8")));
      const pre = M.snaps.unpack(day.books[book]);
      g = game.createGame("daily", knobs.KNOBS, { dateKey: date, playbook: book, prebuilt: { ...pre, scenarios: pre.scenarios.slice() }, snapOptions });
    }
    s = game.startSnap(g, game.nextScenario(g));
  }
  if (!s.qbEyes) engine.command(s, { type: "look", x: s.ballX, y: s.los + 14 });
  engine.command(s, { type: "set" });
  return s;
}

// ---- Test curves for head-turn.js.
const sm = (x) => { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * x * (x * (x * 6 - 15) + 10); };
// Out `far` degrees, held until `hold` after the fake, and back. `way`
// is 1 toward the back, -1 away.
export const swing = ({ far = 150, way = 1, from = 0.05, out = 0.45, hold = 0.15, back = 0.6, pitch = -8, fov = 0, hurry = 0 }) => () => {
  let w = 1, leave = 0;
  return {
    begin(p) { w = (p.side || 1) * way; leave = Math.max(from + out, p.fake + hold); return true; },
    step(i, o) {
      if (i.t >= leave + back) { o.done = true; return; }
      const k = sm((i.t - from) / out) * (1 - sm((i.t - leave) / back));
      o.yaw = w * far * DEG * k; o.on = k; o.look = 0.5; o.pitch = pitch * DEG * k; o.fov = fov * k;
    },
    ...(hurry ? { hurry: () => hurry } : {}),
  };
};
export const spin = ({ way = 1, from = 0.05, over = 1.3 }) => () => {
  let w = 1;
  return {
    begin(p) { w = (p.side || 1) * way; return true; },
    step(i, o) {
      if (i.t >= from + over) { o.done = true; return; }
      const u = (i.t - from) / over;
      o.yaw = w * 2 * Math.PI * sm(u); o.home = w * 2 * Math.PI; o.on = Math.sin(Math.PI * Math.min(1, Math.max(0, u))); o.look = 0.5;
    },
  };
};

const TRUNK = ["pelvis", "spine_02", "spine_03", "neck_01", "clavicle_l", "clavicle_r", "upperarm_l", "upperarm_r"];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// Least distance from point p to the segment a-b.
function toSeg(p, a, b) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  const u = L > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / L)) : 0;
  return dist(p, [a[0] + d[0] * u, a[1] + d[1] * u, a[2] + d[2] * u]);
}

// Plays one snap. curve: null for no turn, "own" for the tree's model, or
// a createModel. tell: false turns the camera but withholds frame.headTurn.
// act: { at, kind: "throw" | "move" | "run", to: "rb" to throw to the back }. all: pose every player.
// dt: seconds a frame, or a function of the frame number. fixed: step the
// simulation at its own rate under any dt and draw ahead of it, as the
// game does. hides: leave out backs near the camera once the ball is
// thrown, as main.js does.
export function run(M, name, { curve = null, tell = true, act = null, until = 2.2, aspect = 16 / 9, all = false, layers = all ? true : ["eyes"], look = null, each = null, extra = null, level = "full", dt: step = DT, fixed = false, hides = false } = {}) {
  const { engine, view: V, turn: T, sk } = M;
  const s = makeSnap(M, name), id = s.qb.id;
  const core = M.core.createCore({ clips: M.clips, theme: M.theme, builds: M.builds, layers });
  const under = M.under.createUnderHands({ builds: M.builds, theme: M.theme, core });
  const motion = M.ball.createBallMotion({ eyesBall: core.eyesBall });
  const backs = s.offense.filter((p) => p.pos === "RB" || p.pos === "FB").map((p) => p.id);
  const keep = new Set([id, "o_C", ...backs]);
  const others = all ? [] : [...s.offense, ...s.defense].filter((p) => !keep.has(p.id)).map((p) => p.id);
  const view = Object.assign(V.createView(), { mode: "helmet", snapped: true });
  const ctx = { eye: null, head: null, sacker: null, qbX: s.qb.x, qbY: s.qb.y, look: { yaw: 0, pitch: 0 }, mouseLook: true, ball: [0, 0, 0], deadFor: 0, calm: false, glide: true, lead: 0, softLook: false, aspect, frame: true, polish: true, pace: 1, holding: false, asked: "" };
  const cam = {}, host = curve ? T.createTurn(curve === "own" ? undefined : curve) : null;
  const steady = M.interp.createSteadyEye();
  const isUnder = M.old.snapDuration(s) <= M.old.SNAP_TIME.center;
  const frames = [];
  let now = 1, first = true, hidden = false, eye = null, head = null, off = null, seat = null, steadyAt = 0, n = 0, done = false, ok = null, windup, owed = 0;
  const joint = (m, b) => sk.toWorld(m.frame, sk.P(m.fk, b));
  for (let i = 0; i < 1500 && (s.phase === "presnap" || (s.t < until && s.phase !== "dead")); i++) {
    if (s.phase === "presnap") {
      if (n++ % 20 === 3) engine.command(s, { type: n > 300 ? "snap" : "hut" });
    } else if (act && !done) {
      const target = act.to === "rb" ? s.byRole.rb.id : s.reads[0].id;
      if (act.kind === "throw" && s.t >= act.at - 0.1) windup = { id: target, lob: false };
      if (s.t >= act.at) {
        if (act.kind === "throw") { done = true; windup = undefined; ok = engine.command(s, { type: "throw", id: target, throwType: "bullet" }); }
        else if (act.kind === "run") ok = done = !!engine.command(s, { type: "run", decidedAt: s.t });
        else ok = engine.command(s, { type: "move", x: act.x ?? 1, y: act.y ?? 0, sprint: true, manual: true }) || ok;
      }
    }
    const dt = s.phase === "presnap" ? DT : typeof step === "function" ? step(i) : step;
    if (fixed && s.phase !== "presnap") {
      for (owed += dt; owed >= DT - 1e-9 && s.phase !== "dead"; owed -= DT) engine.step(s, DT);
      ctx.lead = Math.max(0, owed);
    } else engine.step(s, dt);
    // Only the last moments before the snap are drawn.
    if (s.phase === "presnap" && n < 3) continue;
    now += dt;
    const pre = s.phase === "presnap", t = pre ? 0 : s.t;
    if (look) ctx.look.yaw = look(t);
    Object.assign(ctx, { eye, head, qbX: s.qb.x, qbY: s.qb.y, holding: !!windup });
    ctx.ball = [s.ball.x ?? s.qb.x, s.ball.y ?? s.qb.y, s.ball.z ?? 1.5];
    if (fixed) { ctx.qbX += s.qb.vx * ctx.lead; ctx.qbY += s.qb.vy * ctx.lead; V.ballAhead(s, ctx.lead, ctx.ball); }
    V.updateView(view, s, ctx, dt);
    V.cameraOf(view, now, cam, aspect);
    if (host) { T.stepTurn(host, view, s, { ...ctx, turn: level }, dt, first); T.turnOn(host, view, cam); }
    const told = host && tell ? T.turnTold(host) : undefined;
    hidden = isUnder && (pre ? cam.y < s.qb.y - 0.15 : s.phase === "live" && !s.qbRunner && !s.scramble && !s.qbSet && cam.y < s.qb.y - (hidden ? 0.05 : 0.25) && (hidden || t < 0.1));
    const cp = Math.cos(cam.pitch), fwd = [Math.cos(cam.yaw) * cp, Math.sin(cam.yaw) * cp, Math.sin(cam.pitch)];
    const lens = { x: cam.x, y: cam.y, z: cam.z, fwd, fov: cam.fov, aspect };
    core.look(lens);
    const gone = hides && (s.phase === "air" || s.phase === "yac") ? s.offense.filter((p) => backs.includes(p.id) && p.id !== s.carrier && Math.hypot(p.x - cam.x, p.y - cam.y) < 1.3).map((p) => p.id) : [];
    const hide = hidden ? new Set([...others, id]) : others.length || gone.length ? new Set([...others, ...gone]) : undefined;
    const f = { state: s, theme: M.theme, now, lead: ctx.lead, cut: first, eyes: id, eyesUp: view.over, steadyEye: true, handBob: 1, headTurn: told, windup, hide, ...(extra ? extra(s) : null) };
    const d = core.update(f);
    if (core.layerErrors.length) throw core.layerErrors[0].err;
    const o = under.step(core.drawn || f, d, lens);
    if (under.error) throw under.error;
    const shown = o ? o.d : d;
    const me = d.info.get(id) || null;
    const raw = me ? me.eye.slice() : null;
    let e = raw;
    if (me) {
      const q = steady.place(me.eye[0] - ctx.qbX, me.eye[1] - ctx.qbY, Math.min(0.1, now - steadyAt), s.phase === "air" || s.phase === "yac", first || !seat);
      steadyAt = now;
      e = [ctx.qbX + q[0], ctx.qbY + q[1], me.eye[2]];
    }
    const at = [cam.x, cam.y, cam.z];
    if (e && seat && Math.hypot(cam.x - seat[0], cam.y - seat[1]) <= M.interp.seatedWithin(f, 0.2)) { at[0] += e[0] - seat[0]; at[1] += e[1] - seat[1]; }
    seat = e;
    const half = Math.tan((cam.fov * DEG) / 2);
    const seenFrom = { at, ...M.handling.viewFrame(fwd), half, perYard: 720 / (2 * half), pxH: 720 };
    const ball = motion.step(core.drawn || f, shown, seenFrom);
    if (!hidden) {
      if (e) {
        if (first) off = null;
        else if (frames.wasHidden) off = [cam.x - e[0], cam.y - e[1], cam.z - e[2]];
        else if (off) { for (let k = 0; k < 3; k++) off[k] *= Math.exp(-dt * 10); if (Math.hypot(...off) < 1e-3) off = null; }
        eye = off ? [e[0] + off[0], e[1] + off[1], e[2] + off[2]] : e;
      } else { eye = null; off = null; }
      head = me ? me.look.slice() : null;
    } else { eye = [s.qb.x, s.qb.y, eye ? eye[2] : 1.72]; head = null; off = null; }
    frames.wasHidden = hidden;
    first = false;
    if (pre) continue;
    const see = (p) => M.seen.inView(seenFrom, p);
    const body = shown.men.find((m) => m.id === id) || null, info = shown.info.get(id) || null;
    const q = { t, dt, phase: s.phase, held: s.phase === "live" && s.ball.state === "held", hidden, standin: !!o, w: o ? o.w : 1,
      turn: told ? { ...told } : null, yaw: cam.yaw - view.yaw, cam: { ...cam }, view: [view.x, view.y, view.z, view.yaw, view.pitch],
      eye: raw, look: me ? me.look.slice() : null, stage: ball ? ball.stage : "", at: ball ? ball.at.slice() : null, v: ball ? see(ball.at) : null,
      nose: ball ? ball.pose.nose.slice() : null, away: ball ? dist(ball.at, at) : 9, hands: [], arm: 9, top: -9, layer: body ? body.layer : "", near: 9, nearWho: "", back: null, gap: 0 };
    if (body && info) {
      q.hands = info.hands.map(see);
      if (ball) q.gap = Math.min(dist(info.hands[0], ball.at), dist(info.hands[1], ball.at));
      for (const k of TRUNK) { const p = see(joint(body, sk.B[k])); if (p[2] > 0.02 && Math.abs(p[0]) < aspect) q.top = Math.max(q.top, p[1]); }
      body.sk.sides.forEach((S, j) => {
        const a = joint(body, S.arm.a), b = joint(body, S.arm.b), c = joint(body, S.hand);
        q.arm = Math.min(q.arm, toSeg(at, a, b), toSeg(at, b, c), toSeg(at, c, info.hands[j]));
      });
    }
    for (const m of d.men) {
      if (m.id === id) continue;
      const W = (b) => joint(m, b), pts = [W(1), W(4), W(6), ...m.sk.sides.flatMap((S) => [W(S.arm.a), W(S.arm.b), W(S.hand)])];
      const r = Math.min(...pts.map((p) => dist(p, at)));
      if (r < q.near) { q.near = r; q.nearWho = m.id; }
      const rb = s.byRole && s.byRole.rb;
      if (rb && m.id === rb.id) {
        const c = W(4), it = d.list.find((x) => x.p.id === m.id);
        q.back = { dx: c[0] - at[0], dy: c[1] - at[1], far: Math.hypot(c[0] - at[0], c[1] - at[1]), v: see(c), lane: it.lane ? it.lane.slice() : [0, 0], x: it.x, y: it.y, near: r };
      }
    }
    frames.push(q);
    if (each) each(q, { s, d, shown, f, core, seenFrom });
  }
  return { s, id, frames, ok, isUnder, fake: s.drop.fake || 0, snap: isUnder ? M.under.TAKE.hit : M.old.snapDuration(s), aspect };
}

// Summary numbers of one run.
export function measure(r) {
  const F = r.frames, A = r.aspect;
  const out = { step: 0, stepAt: 0, jerk: 0, jerkAt: 0, seen: 0, low: 9, wide: 0, arm: 9, top: -9, gap: 0, near: 9, nearWho: "", ballNear: 9, lost: 0 };
  let held = 0, seen = 0;
  const inHand = (q) => q && q.v && q.stage === `hold:${r.id}` && q.t >= r.snap - 1e-6;
  F.forEach((q, i) => {
    if (q.near < out.near) { out.near = q.near; out.nearWho = q.nearWho; }
    if (q.at && (q.stage === "snap" || q.stage === "fly" || q.stage === "wind")) out.ballNear = Math.min(out.ballNear, q.away);
    if (q.held && q.t > r.snap + 0.02 && !q.v) out.lost++;
    if (!inHand(q)) return;
    if (!q.v.every(Number.isFinite)) { out.lost++; return; }
    held++;
    if (q.v[2] > 0 && Math.abs(q.v[0]) < A && q.v[1] > -1.1 && q.v[1] < 1) seen++;
    out.low = Math.min(out.low, q.v[1]); out.wide = Math.max(out.wide, Math.abs(q.v[0]));
    out.arm = Math.min(out.arm, q.arm); out.top = Math.max(out.top, q.top); out.gap = Math.max(out.gap, q.gap);
    const a = F[i - 1], b = F[i - 2];
    if (inHand(a)) {
      // Per sixtieth of a second.
      const g = DT / (q.dt || DT), dx = (q.v[0] - a.v[0]) * g, dy = (q.v[1] - a.v[1]) * g, st = Math.hypot(dx, dy);
      if (st > out.step) { out.step = st; out.stepAt = q.t; }
      if (inHand(b)) {
        const h = DT / (a.dt || DT), j = Math.hypot(dx - (a.v[0] - b.v[0]) * h, dy - (a.v[1] - b.v[1]) * h);
        if (j > out.jerk) { out.jerk = j; out.jerkAt = q.t; }
      }
    }
  });
  out.seen = held ? seen / held : 0;
  return out;
}

// Largest difference in the reported eye and look between two runs.
export function parity(a, b) {
  let eye = 0, look = 0, view = 0, n = 0, miss = 0;
  const far = (x, y) => Math.max(...x.map((v, i) => Math.abs(v - y[i])));
  for (let i = 0; i < Math.min(a.frames.length, b.frames.length); i++) {
    const p = a.frames[i], q = b.frames[i];
    view = Math.max(view, far(p.view, q.view));
    if (!p.eye !== !q.eye) { miss++; continue; }
    if (!p.eye) continue;
    n++;
    eye = Math.max(eye, far(p.eye, q.eye)); look = Math.max(look, far(p.look, q.look));
  }
  return { eye, look, view, n, miss };
}

// Which way the hands reached over `from`..`to`. `across` is the ball's
// mean place across the picture. `toward` is how far it leans to where
// the back is drawn in the picture (+ toward him). `told` and `back` are
// in x on the field: the side the turn named, and where the back came by.
export function reachSide(r, from = 0.6, to = 1.0, mid = 0.08) {
  let sum = 0, n = 0, across = 0, lane = 0, best = 9, told = 0;
  for (const q of r.frames) {
    if (q.turn) told = -q.turn.side;
    if (q.back && Math.abs(q.back.dy) < best) { best = Math.abs(q.back.dy); lane = q.back.dx; }
    if (!q.v || !q.held || q.t < from || q.t > to) continue;
    const off = q.v[0] - mid, c = Math.cos(q.cam.yaw), sn = Math.sin(q.cam.yaw);
    if (q.back) sum += off * Math.sign(q.back.dx * sn - q.back.dy * c);
    across += off; n++;
  }
  return { told, toward: n ? sum / n : 0, across: n ? across / n : 0, back: lane };
}
