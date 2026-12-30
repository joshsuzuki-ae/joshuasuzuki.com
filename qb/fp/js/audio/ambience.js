// Rain and wind around the field, and what the weather does to footsteps.
import { db, glide } from "./mixer.js";
import { standPan } from "./space.js";

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// What the game's weather sounds like. `theme` is what is drawn.
export function weatherOf(game, theme) {
  const w = (game && game.weather) || {};
  const kind = (theme && typeof theme.weather === "string" && theme.weather) || w.kind || "clear";
  const mph = Number.isFinite(w.mph) ? w.mph : kind === "wind" ? 16 : 6;
  const wind = w.wind && (w.wind.x || w.wind.y) ? Math.atan2(-w.wind.y, -w.wind.x) : 0; // where it comes from
  return {
    kind,
    rain: kind === "rain" ? 1 : 0,
    wind: kind === "wind" ? 0.55 + 0.45 * clamp01((mph - 12) / 12) : kind === "snow" ? 0.45 + 0.2 * clamp01(mph / 14) : kind === "rain" ? 0.25 : 0,
    from: wind,
    step: kind === "rain" ? "stepWet" : kind === "snow" ? "stepSnow" : "step",
  };
}

// dB against the bank's -20 LUFS.
const LEVEL = { rain: -10, wind: -10 };

export function createAmbience(mixer, bank, { dice = Math.random, log = () => {}, light = null } = {}) {
  const ctx = mixer.ctx;
  const loops = {}; // name -> { g, p, srcs, level, gone }
  let now = weatherOf(null, null);
  let key = "";
  let seen = { game: undefined, theme: undefined, weather: undefined };
  let gust = 1;
  let gustAt = 0;

  const gainNode = (v, to) => {
    const g = ctx.createGain();
    g.gain.value = v;
    g.connect(to);
    return g;
  };
  const panner = (v, to) => {
    if (!ctx.createStereoPanner) return gainNode(0.707, to);
    const p = ctx.createStereoPanner();
    p.pan.value = v;
    p.connect(to);
    return p;
  };

  function open(name) {
    const l = (loops[name] = { g: gainNode(0, mixer.amb), srcs: [], level: 0, gone: false, p: null });
    const c = bank.takes(`amb.${name}`)[0];
    if (!c) return l;
    if (light && light.streams(c)) {
      l.p = panner(0, l.g);
      for (const [pan, frac] of [[-0.7, 0], [0.7, 0.5]]) {
        const s = light.stream(ctx, gainNode(0.707, panner(pan, l.p)), c, { offset: c.d * ((frac + dice() * 0.3) % 1) - ctx.currentTime });
        s.start();
        l.srcs.push({
          stop(at) {
            const done = light.watch(() => {
              if (ctx.currentTime < at) return;
              s.stop();
              done();
            });
          },
        });
      }
      return l;
    }
    Promise.resolve(bank.cut(c)).then((got) => {
      if (!got || l.gone) return;
      // Two copies apart in time and space.
      l.p = panner(0, l.g);
      for (const [pan, frac] of [[-0.7, 0], [0.7, 0.5]]) {
        const src = ctx.createBufferSource();
        src.buffer = got.buf;
        src.loop = true;
        src.loopStart = got.s;
        src.loopEnd = got.s + got.d;
        src.connect(gainNode(0.707, panner(pan, l.p)));
        src.start(ctx.currentTime, got.s + got.d * ((frac + dice() * 0.3) % 1));
        l.srcs.push(src);
      }
    });
    return l;
  }

  function set(name, amount) {
    let l = loops[name];
    if (!amount) {
      if (!l) return;
      delete loops[name];
      l.gone = true;
      glide(l.g.gain, 0, ctx.currentTime, 0.4);
      for (const s of l.srcs) s.stop(ctx.currentTime + 2.5);
      return;
    }
    l ||= open(name);
    l.level = db(LEVEL[name]) * amount;
    glide(l.g.gain, l.level, ctx.currentTime, 0.8);
  }

  return {
    get weather() {
      return now;
    },
    get on() {
      return !!(loops.rain || loops.wind);
    },
    // Follows the game; null for no weather.
    follow(game, theme) {
      const weather = game && game.weather;
      const able = bank.knows("amb.rain");
      if (seen.game === game && seen.theme === theme && seen.weather === weather && seen.able === able) return;
      seen = { game, theme, weather, able };
      const w = (now = weatherOf(game, game ? theme : null));
      if (!able) return;
      const k = `${w.kind}:${w.rain}:${w.wind.toFixed(2)}`;
      if (k === key) return;
      key = k;
      set("rain", w.rain);
      set("wind", w.wind);
      if (w.rain || w.wind) log("ambience", { weather: w.kind });
    },
    tick(ear) {
      const l = loops.wind;
      if (!l) return;
      const t = ctx.currentTime;
      if (t < gustAt) return;
      gustAt = t + 1.5 + dice() * 2.5;
      gust = 0.65 + 0.6 * dice();
      glide(l.g.gain, l.level * gust, t, 1.1);
      if (l.p && l.p.pan) glide(l.p.pan, ear.inside ? standPan(ear, now.from) * 0.4 : 0, t, 0.5);
    },
  };
}
