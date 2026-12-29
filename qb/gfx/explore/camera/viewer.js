// Viewer for the camera candidates over recorded snaps.
//   play=<name>|date,book,pick   cam=<rig>|replay[:style]|shot:<kind>
//   vision   manual (frames advance only through window.cam)   ui=0
import { DT } from "../../../js/sim/engine.js";
import { KNOBS } from "../../../js/sim/knobs.js";
import { visionFor, updateMemory, rememberAll } from "../../../js/sim/vision.js";
import { resolveTheme } from "../../../js/render/teams.js";
import { createInterpolator } from "../../../js/gameday/interpolate.js";
import { createDriver } from "./drive.js";
import { applyPose } from "./geom.js";
import { RIG_NAMES, rigLabel, makeRig } from "./rigs.js";
import { createReplay, SHOTS } from "./replay.js";

const S = (label, date, book, pick) => ({ label, date, book, pick });
export const PLAYS = {
  cross: S("Intermediate route", "2027-01-15", "mcvay", "best"),
  deep: S("Deep shot", "2027-02-04", "shanahan", "best"),
  bomb: S("Very deep shot", "2027-02-05", "mccarthy", "deep"),
  sideline: S("Deep completion", "2026-12-29", "shanahan", "deep"),
  yac: S("Run after catch", "2027-02-08", "johnson", "best"),
  screen: S("Screen", "2027-01-07", "mcvay", "best"),
  sack: S("Sack", "2026-12-30", "mcvay", "hold"),
  pick: S("Interception", "2027-01-22", "shanahan", "deep"),
  miss: S("Incompletion", "2026-12-28", "reid", "best"),
  run: S("Run", "2027-01-13", "reid", "hold"),
};
function playOf(v) {
  if (PLAYS[v]) return PLAYS[v];
  const [date, book, pick] = String(v || "").split(",");
  return /^\d{4}-\d\d-\d\d$/.test(date) ? S(v, date, book || "reid", pick || "best") : PLAYS.cross;
}
const days = new Map();
async function dayOf(date) {
  if (!days.has(date)) days.set(date, await (await fetch(new URL(`../../../data/first-snaps/${date}.json`, import.meta.url))).json());
  return days.get(date);
}

export async function startViewer(makeWorld, { extra = {} } = {}) {
  const q = new URLSearchParams(location.search), $ = (s) => document.querySelector(s);
  const canvas = $("[data-canvas]"), manual = q.has("manual"), chip = $("[data-chip]");
  let play = playOf(q.get("play")), day = await dayOf(play.date);
  let cam = q.get("cam") || "director", custom = null;
  let vision = q.has("vision"), paused = false;
  let d, rig, interp, rp, clock = 0, now = 0, acc = 0, deadFor = 0, cut = true, mem, pose, info = {}, baked = 1;
  const first = createDriver(day, play);
  const themeOf = (g) => resolveTheme({ playbook: g.book, seedKey: g.game.seedKey, weather: g.game.weather, road: g.game.road });
  let theme = themeOf(first);
  const isReplay = () => cam.startsWith("replay") || cam.startsWith("shot");

  function restart(keep) {
    // A replay reuses the play just watched, as a game would.
    if (!(keep === true && isReplay())) d = createDriver(day, play);
    else if (rp) d.show(d.frames.length - 1);
    theme = themeOf(d);
    interp = createInterpolator();
    clock = acc = deadFor = 0; cut = true; mem = new Map(); rp = null;
    if (isReplay()) {
      d.run();
      const [kind, arg] = cam.split(":");
      baked = innerWidth / innerHeight;
      rp = createReplay(d.state, d.frames, { aspect: innerWidth / innerHeight, ...(kind === "shot" ? { force: arg } : { style: arg || "directed" }) });
    } else rig = makeRig(custom || cam);
  }
  restart();
  let world;
  try { world = await makeWorld(canvas, { theme, snap: d.scenario }); } catch (err) { $("[data-loading]").textContent = `Could not start: ${err.message}`; throw err; }
  const camera = world.camera({ near: 0.4 });

  function tick() {
    const s = d.state;
    if (d.over) { deadFor += DT; return; }
    if (s.phase === "presnap") rememberAll(mem, s, now);
    d.tick();
    if (s.phase === "live" || s.phase === "air") { const v = visionFor(s, KNOBS); if (v) updateMemory(mem, s, v, now); }
  }
  function frame(dt, blind = false) {
    const w = innerWidth, h = innerHeight, aspect = w / h, s = d.state;
    now += dt;
    world.resize(w, h, Math.min(devicePixelRatio || 1, 1.5));
    const f = { state: s, theme, now, scale: 1, ballScale: 1.5, ...(extra.frame || {}) };
    if (rp) {
      clock += dt;
      const at = rp.sample(clock);
      d.show(at.tape.step);
      pose = at.pose;
      now += dt * (at.speed - 1);
      Object.assign(f, at.view, { now, tape: at.view.tape && { ...at.view.tape }, lines: false, ballScale: 1.1, cheer: 0.6 });
      info = { t: at.t, shot: pose.shot, label: at.label, beat: at.beat, index: at.index, speed: at.speed, done: at.done };
    } else {
      acc += dt;
      while (acc >= DT - 1e-9) { acc = Math.max(0, acc - DT); tick(); }
      const lead = s.phase === "live" || s.phase === "air" || s.phase === "yac" ? Math.min(acc, DT) : 0;
      const fr = interp.sample(s, lead, { cut });
      pose = rig(s, fr, { dt, aspect, cut });
      const v = vision && (s.phase === "live" || s.phase === "air") ? visionFor(s, KNOBS) : null;
      const tgt = d.plan && s.byId[d.plan.id];
      Object.assign(f, { lead, lines: true, vision: v ? { v, mem, now } : null, releaseIn: tgt && s.phase === "live" ? { t: Math.max(0, d.plan.t - s.t - lead), aim: Math.atan2(tgt.y - s.qb.y, tgt.x - s.qb.x) } : null });
      info = { t: s.t, phase: s.phase, shot: pose.shot || s.phase, label: custom ? custom.label : rigLabel(cam), deadFor };
    }
    f.cut = cut || !!pose.cut;
    f.focus = pose.focus;
    f.blind = blind;
    applyPose(camera, pose);
    if (!blind || extra.blind) world.draw(f, camera);
    cut = false;
    if (!manual) chip.textContent = rp ? `Replay · ${info.label}` : `${info.label} · ${info.shot}`;
    return info;
  }

  frame(0, true);
  world.resize(320, 180, 1);
  frame(0);
  while (!world.stats().players.ready) { await new Promise((r) => setTimeout(r, 50)); frame(0); }
  $("[data-loading]").hidden = true;
  restart();

  window.cam = {
    world, camera,
    state: () => d.state,
    replay: () => rp && { story: rp.story, duration: rp.duration, shots: rp.shots.map((s) => ({ kind: s.kind, label: s.label, beat: s.beat, start: s.start, dur: s.dur, keyU: s.keyU })) },
    async load({ play: p, cam: c, preset = null, vision: v = false } = {}) {
      if (p) { play = playOf(p); day = await dayOf(play.date); }
      if (c) cam = c;
      custom = preset; vision = v;
      restart(); now = 0;
      return this.replay();
    },
    // Advances n steps of `dt`; only the last is drawn unless `all`.
    run(n, dt = DT, all = false) {
      for (let i = 0; i < n; i++) frame(dt, !(all || i === n - 1));
      return { ...info, pose: [pose.x, pose.y, pose.z, pose.lx, pose.ly, pose.lz, pose.fov].map((v) => +v.toFixed(2)) };
    },
    again() { cam = "replay"; restart(true); return this.replay(); },
    jump(t) { clock = t; cut = true; return this.run(1, 0); },
    image: (k = 0.92) => canvas.toDataURL("image/jpeg", k),
  };

  if (!manual && q.get("ui") !== "0") {
    const ui = $("[data-ui]"), P = $('[data-pick="play"]'), C = $('[data-pick="cam"]');
    for (const [k, v] of Object.entries(PLAYS)) P.add(new Option(v.label, k));
    for (const r of RIG_NAMES) C.add(new Option(rigLabel(r), r));
    C.add(new Option("Replay: directed", "replay"));
    C.add(new Option("Replay: fixed template", "replay:fixed"));
    C.add(new Option("Replay: single angle", "replay:single"));
    for (const k in SHOTS) C.add(new Option(`Replay shot: ${SHOTS[k].label}`, `shot:${k}`));
    P.value = PLAYS[q.get("play")] ? q.get("play") : "cross"; C.value = cam;
    let live = isReplay() ? "director" : cam;
    const sync = () => { C.value = cam; $('[data-act="pause"]').setAttribute("aria-pressed", paused); $('[data-act="vision"]').setAttribute("aria-pressed", vision); $('[data-act="replay"]').setAttribute("aria-pressed", isReplay()); };
    P.onchange = async () => { play = PLAYS[P.value]; day = await dayOf(play.date); restart(); };
    C.onchange = () => { cam = C.value; if (!isReplay()) live = cam; restart(true); sync(); };
    const acts = { restart, pause: () => (paused = !paused), vision: () => (vision = !vision), replay: () => { cam = isReplay() ? live : "replay"; restart(true); } };
    ui.onclick = (e) => { const a = e.target.dataset.act; if (a) { acts[a](); e.target.blur(); sync(); } };
    addEventListener("keydown", (e) => { const a = { Space: "pause", KeyR: "restart", KeyI: "replay", KeyV: "vision" }[e.code]; if (a) { e.preventDefault(); acts[a](); sync(); } });
    ui.hidden = chip.hidden = false;
    sync();
  }
  if (!manual) {
    let prev = performance.now(), over = 0;
    const loop = (t) => {
      requestAnimationFrame(loop);
      const dt = paused ? 0 : Math.min(0.1, Math.max(0, t - prev) / 1000);
      prev = t;
      if (rp && Math.abs(innerWidth / innerHeight - baked) > 0.05) { const keep = clock; restart(true); clock = keep; cut = true; }
      const i = frame(dt);
      over = i.done || i.deadFor > 2.5 ? over + dt : 0;
      if (over > 1) { over = 0; restart(true); }
    };
    requestAnimationFrame(loop);
  }
  window.camReady = true;
}
