// Runs inside the bench's page: one OfflineAudioContext per scenario, with the
// page's timers moved onto the audio clock.
import { createAudio } from "../../../qb/js/ui/audio.js";
import { wireSound } from "../../../qb/js/app/sound-wiring.js";
import { createGameEvents, EV } from "../../../qb/js/app/game-events.js";
import { createFpSound } from "../../../qb/fp/js/audio/index.js";
import { createUiAudio } from "../../../qb/fp/js/audio/ui.js";
import { createGame, startSnap } from "../../../qb/js/sim/game.js";
import { KNOBS } from "../../../qb/js/sim/knobs.js";
import { command, step as simStep, readyToSnap, DT } from "../../../qb/js/sim/engine.js";
import { unpack } from "../../../qb/js/app/first-snaps.js";
import { createRunFilm } from "../../../qb/js/sim/run-film.js";
import { createIncompleteTail } from "../../../qb/fp/js/incompletion-tail.js";

const SR = 48000;
const STEP = 0.05;
const real = { setTimeout: setTimeout.bind(window), clearTimeout: clearTimeout.bind(window), now: Date.now, perf: performance.now.bind(performance), decode: BaseAudioContext.prototype.decodeAudioData };
const cache = new Map();

BaseAudioContext.prototype.decodeAudioData = function (ab, ok, bad) {
  let k = ab.byteLength;
  const bytes = new Uint8Array(ab, 0, Math.min(ab.byteLength, 4096));
  for (let i = 0; i < bytes.length; i++) k = (Math.imul(k, 31) + bytes[i]) | 0;
  k = `${ab.byteLength}:${k}`;
  if (!cache.has(k)) cache.set(k, real.decode.call(this, ab));
  return cache.get(k).then((b) => (ok && ok(b), b), (e) => (bad && bad(e), Promise.reject(e)));
};

function fakeClock() {
  const t0 = Math.ceil(real.perf()) + 1000;
  let ms = t0;
  let id = 0;
  const timers = new Map();
  window.setTimeout = (fn, d = 0, ...a) => (timers.set(++id, { fn, at: ms + d, a }), id);
  window.clearTimeout = (i) => timers.delete(i);
  Date.now = () => 1.8e12 + ms;
  performance.now = () => ms;
  return {
    advance(to) {
      for (;;) {
        let next = null;
        for (const [i, t] of timers) if (t.at <= to + t0 && (!next || t.at < next[1].at)) next = [i, t];
        if (!next) break;
        timers.delete(next[0]);
        ms = Math.max(ms, next[1].at);
        next[1].fn(...next[1].a);
      }
      ms = to + t0;
    },
    restore() {
      window.setTimeout = real.setTimeout;
      window.clearTimeout = real.clearTimeout;
      Date.now = real.now;
      performance.now = real.perf;
    },
  };
}

// A Daily snap played out by the simulation, as snap-flow would run it.
// how: "best" throws the answer, "lob" lobs late, "run" scrambles, "hold" waits.
async function realPlay({ date, book, how, at }) {
  // The usual plays are kept as fixtures; other scenarios read the shipped set,
  // and dates that have left it are drawn again.
  let kept = null;
  for (const dir of ["/scripts/fixtures/first-snaps", "/qb/data/first-snaps"]) {
    const res = await fetch(`${dir}/${date}.json`);
    kept = res.ok ? (await res.json()).books[book] : null;
    if (kept) break;
  }
  const prebuilt = kept ? unpack(kept) : (({ scenarios, weather }) => ({ scenarios: scenarios.slice(), weather }))(createGame("daily", KNOBS, { dateKey: date, playbook: book, firstOnly: true }));
  const g = createGame("daily", KNOBS, { dateKey: date, playbook: book, prebuilt, snapOptions: { protectionCalls: true, scramble: true, fullCall: true, playerEyes: true } });
  const sc = g.scenarios[0];
  const s = startSnap(g, sc);
  const a = sc.analysis;
  const rd = a && a.reads.find((r) => r.id === a.bestId);
  command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    if (readyToSnap(s)) command(s, { type: "hut" });
    simStep(s);
  }
  return { g, sc, s, rd, how, at, done: false, owed: 0, deadFor: 0, started: false };
}
function advance(p, { a, app, flow, view, ev, EV }, t, dt) {
  if (t < p.at) return;
  const s = p.s;
  const phase = (to) => {
    // (main.js sounds the catch on contact and the tackle just after.)
    if (p.phase === "air" && (to === "yac" || (to === "dead" && (s.result.kind === "complete" || s.result.kind === "int")))) a.sfx("catch");
    if (to !== p.phase) ev(EV.PHASE, { from: p.phase, to, phase: to });
    p.phase = to;
  };
  if (!p.started) {
    p.started = true;
    p.phase = "presnap";
    app.state = s;
    app.frames = [0];
    ev(EV.SNAP, { phase: "live" });
    phase("live");
  }
  p.owed += dt;
  while (p.owed >= DT - 1e-9) {
    p.owed -= DT;
    if (flow.loopTape) {
      const tp = flow.loopTape;
      if (tp.t >= tp.duration) {
        if ((tp.hold += DT) > 0.55) Object.assign(tp, { t: DT, hold: 0 });
      } else tp.t = Math.min(tp.duration, tp.t + DT);
      continue;
    }
    if (app.runFilm) {
      const over = app.runFilm.step(DT);
      app.frames.push(0);
      if (over) {
        if (app.runFilm.finish) app.runFilm.finish();
        app.runFilm = null;
        s.phase = "dead";
      }
    } else if (s.phase !== "dead") {
      if (!p.done && s.phase === "live") {
        if (p.how === "best" && p.rd && s.t >= p.rd.idealT) p.done = command(s, { type: "throw", id: p.rd.id, throwType: p.rd.type || "bullet" }) || true;
        if (p.how === "lob" && s.t >= 2.6 && s.reads.length) p.done = command(s, { type: "throw", id: s.reads[s.reads.length - 1].id, throwType: "lob" }) || true;
        if (p.how === "run" && s.t >= 1.5) p.done = command(s, { type: "run" }) || true;
      }
      p.beat ||= 0;
      if (s.phase === "live" && s.beats && p.beat < s.beats.length && s.t >= s.beats[p.beat]) ev(EV.BEAT, { index: p.beat++, phase: "live" });
      for (const e of s.events.slice(p.seen || 0)) {
        if (e.kind === "throw") ev(EV.THROW, { phase: "air" });
        if (e.kind === "miss") ev(EV.TACKLE_MISS, { phase: s.phase });
      }
      p.seen = s.events.length;
      simStep(s);
      app.frames.push(0);
      if (s.phase === "dead") app.runFilm = s.result.kind === "run" && s.run ? createRunFilm(s) : createIncompleteTail(s, { missTapeT: app.frames.length * DT });
    } else p.deadFor += DT;
    if (!app.runFilm) phase(s.phase);
    if (s.phase === "dead" && !app.runFilm && !p.told) {
      p.told = true;
      const r = s.result;
      const d = { kind: r.kind, yards: r.yards, td: !!r.td, firstDown: !r.td && r.yards >= s.togo, turnover: !!r.turnover, phase: "dead" };
      ev(EV.WHISTLE, { phase: "dead" });
      if (!r.td && !r.oob && (r.kind === "complete" || r.kind === "int" || r.kind === "run" || (r.kind === "scramble" && r.by))) a.sfx("hit", { delay: 0.12 });
      const k = r.td ? EV.TOUCHDOWN : { int: EV.INTERCEPTION, sack: EV.SACK, incomplete: EV.INCOMPLETE }[r.kind];
      if (k) ev(k, d);
      ev(EV.RESULT, d);
    }
    if (p.told && p.deadFor > (s.result.kind === "sack" ? 0 : 1.15)) {
      const duration = app.frames.length * DT;
      app.loopReplay = { speed: 1, paused: false, duration };
      flow.loopTape = { t: s.result.kind === "incomplete" ? DT : duration, duration, hold: 0, paused: false };
      view.mode = "sky";
      view.z = 24;
      view.y = s.los - 20;
    }
  }
  if (!flow.loopTape) Object.assign(view, { x: s.qb.x, y: s.qb.y });
}

export async function setup({ shared, light = true, lean = false }) {
  const fp = shared ? null : { createFpSound, createUiAudio };
  window.render = async ({ len, steps, solo, game, play }) => {
    const p = play ? await realPlay(play) : null;
    const ctx = new OfflineAudioContext(2, Math.ceil(SR * len), SR);
    let seed = 7;
    const dice = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    Math.random = dice;
    const events = createGameEvents();
    const env = { covered: false, menu: false, end: false };
    const app = { game: { mode: "daily", weather: game && game.weather }, state: { phase: "presnap", t: 0, players: [], events: [], byId: {} }, pocket: { mode: "set", slow: false, scale: 1 }, paused: false, replay: null, loopReplay: null };
    const flow = { loopTape: null, tape: null };
    const view = { x: 26.65, y: -5, z: 1.9, yaw: Math.PI / 2, pitch: 0, mode: "helmet" };
    let a;
    let sound = null;
    let ui = null;
    if (fp) {
      ui = fp.createUiAudio({ store: null, target: null });
      sound = fp.createFpSound({ context: ctx, ui, light, weight: { lean, on: () => () => {} } });
      a = sound.audio;
      wireSound(events, a, sound.wiring);
      sound.attach({ app, view, flow, events, covered: () => env.covered, menuOpen: () => env.menu, loadingScreen: () => false, lobArmed: () => false, atEnd: () => env.end, nextRenderer: () => !!(game && game.next) });
    } else {
      window.AudioContext = function () {
        return ctx;
      };
      a = createAudio();
      wireSound(events, a);
      // The shared engine suspends on pause; offline, that is silence.
      a.setPaused = (on) => {
        if (on) a.bus.master.gain.setValueAtTime(0, ctx.currentTime);
        else a.bus.master.gain.setValueAtTime(0.9, ctx.currentTime);
      };
    }
    a._seed(dice);
    await a.load();
    if (sound && sound.ready) await sound.ready();
    await new Promise((r) => real.setTimeout(r, 150));
    if (solo) {
      if (!sound) for (const [k, c] of [["radio", "voice"], ["voice", "voice"], ["sfx", "effects"], ["helmet", "crowd"]]) if (c !== solo) a.bus[k].disconnect();
      if (sound) for (const c of ["voice", "crowd", "effects", "ui"]) if (c !== solo) sound.mixer.vol[c].disconnect();
    }
    const scope = { a, ev: (k, d) => events.emit(k, d), EV, sound, ui: ui && ui.api, app, flow, view, env };
    if (p) {
      app.game.road = !!p.g.road;
      Object.assign(view, { x: p.s.qb.x, y: p.s.qb.y });
      events.emit(EV.DOWN_START, { down: p.sc.down, togo: p.sc.togo, los: p.sc.los, offenseHome: !p.g.road, noise: p.g.knobs.crowdNoise ?? 0, phase: "presnap" });
      a.setSituation({ phase: "line" });
    }
    const fns = steps.map(([t, src]) => [t, new Function(...Object.keys(scope), src)]);
    const run = (fn) => fn(...Object.values(scope));
    const clock = fakeClock();
    const due = fns.slice();
    const at = (t) => {
      clock.advance(t * 1000);
      while (due.length && due[0][0] <= t + 1e-6) run(due.shift()[1]);
      if (p) advance(p, scope, t, t ? STEP : 0);
      if (sound) sound.tick();
    };
    // Clips decoded on demand arrive before the clock moves on.
    const settle = async () => {
      for (let i = 0; i < 4; i++) {
        await null;
        if (sound) await sound.idle();
        await new Promise((r) => real.setTimeout(r, 0));
        if (!sound || !sound.busy) break;
      }
    };
    at(0);
    await settle();
    for (let i = 1; i * STEP < len; i++) {
      const t = i * STEP;
      ctx.suspend(t).then(async () => {
        try {
          at(t);
          await null;
          if (sound && sound.busy) await settle();
          clock.advance(t * 1000);
          if (sound && sound.busy) await settle();
        } catch (e) {
          console.error(String(e.stack || e));
        }
        ctx.resume();
      });
    }
    const buf = await ctx.startRendering();
    clock.restore();
    const L = buf.getChannelData(0);
    const R = buf.getChannelData(1);
    const o = new Float32Array(L.length * 2);
    let step = 0;
    let clipped = 0;
    for (let i = 0; i < L.length; i++) {
      o[2 * i] = L[i];
      o[2 * i + 1] = R[i];
      if (Math.abs(L[i]) >= 0.999 || Math.abs(R[i]) >= 0.999) clipped++;
      if (i) step = Math.max(step, Math.abs(L[i] - L[i - 1]));
    }
    const u = new Uint8Array(o.buffer);
    let s = "";
    for (let j = 0; j < u.length; j += 0x8000) s += String.fromCharCode.apply(null, u.subarray(j, j + 0x8000));
    return { pcm: btoa(s), step: +step.toFixed(3), clipped, log: sound ? sound.log : [], memory: sound ? sound.stage.bank.memory() : 0, voice: sound ? sound.voices.memory().decoded : 0 };
  };
}
