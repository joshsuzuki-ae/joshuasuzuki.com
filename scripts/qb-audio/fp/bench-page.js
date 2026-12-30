// Runs inside the bench's page: one OfflineAudioContext per scenario, with the
// page's timers moved onto the audio clock.
import { createAudio } from "../../../qb/js/ui/audio.js";
import { wireSound } from "../../../qb/js/app/sound-wiring.js";
import { createGameEvents, EV } from "../../../qb/js/app/game-events.js";
import { createFpSound } from "../../../qb/fp/js/audio/index.js";
import { createUiAudio } from "../../../qb/fp/js/audio/ui.js";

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

export async function setup({ shared }) {
  const fp = shared ? null : { createFpSound, createUiAudio };
  window.render = async ({ len, steps, solo, game }) => {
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
      sound = fp.createFpSound({ context: ctx, ui });
      a = sound.audio;
      wireSound(events, a, sound.wiring);
      sound.attach({ app, view, flow, events, covered: () => env.covered, menuOpen: () => env.menu, loadingScreen: () => false, lobArmed: () => false, atEnd: () => env.end });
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
    const fns = steps.map(([t, src]) => [t, new Function(...Object.keys(scope), src)]);
    const run = (fn) => fn(...Object.values(scope));
    const clock = fakeClock();
    const due = fns.slice();
    const at = (t) => {
      clock.advance(t * 1000);
      while (due.length && due[0][0] <= t + 1e-6) run(due.shift()[1]);
      if (sound) sound.tick();
    };
    // Clips decoded on demand arrive before the clock moves on.
    const settle = async () => {
      for (let i = 0; i < 4; i++) {
        await null;
        if (sound && sound.voices) await sound.voices.idle();
        await new Promise((r) => real.setTimeout(r, 0));
        if (!sound || !sound.voices || !sound.voices.busy) break;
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
          if (sound && sound.voices && sound.voices.busy) await settle();
          clock.advance(t * 1000);
          if (sound && sound.voices && sound.voices.busy) await settle();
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
    return { pcm: btoa(s), step: +step.toFixed(3), clipped, log: sound ? sound.log : [] };
  };
}
