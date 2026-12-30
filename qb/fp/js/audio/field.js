// One-shot sounds on the field: each a take from the bank, placed for the
// listener, with a cap on how many sound at once.
import { db, glide } from "./mixer.js";
import { place } from "./space.js";
import { SOUNDS } from "./sounds.js";

export { SOUNDS };
export const MAX_VOICES = 18;
const LATE = 0.25; // a take decoded later than this is left out
const SOFTEN = 9000; // takes the click off the hardest transients

const SELF = { gain: 1, pan: 0, cutoff: 20000, wet: 0.05, dist: 0 };

// onImpact(dip, at): a hard sound landed close.
export function createField(mixer, bank, { dice = Math.random, onImpact = null, limit = MAX_VOICES, light = null } = {}) {
  const ctx = mixer.ctx;
  const top = ctx.sampleRate * 0.45;
  const ear = { x: 26.67, y: 20, z: 1.9, yaw: Math.PI / 2, inside: true };
  const spot = {};
  let live = [];
  let rate = 1;
  let beatBuf = null;
  let waiting = []; // takes still decoding

  const gainNode = (v, to) => {
    const g = ctx.createGain();
    g.gain.value = v;
    if (to) g.connect(to);
    return g;
  };

  const bus = ctx.createBiquadFilter();
  bus.type = "lowpass";
  bus.frequency.value = Math.min(SOFTEN, top);
  bus.Q.value = -3;
  bus.connect(mixer.field);

  function sweep(now) {
    if (live.length) live = live.filter((v) => v.end > now);
  }
  function stop(v, fade = 0.03) {
    if (v.w) {
      v.w.off = true;
      v.end = ctx.currentTime;
      return;
    }
    const now = ctx.currentTime;
    glide(v.g.gain, 0, now, fade / 3);
    try {
      v.src.stop(now + fade * 1.5);
    } catch {}
    v.end = now;
  }
  // Room for one more: the least important, oldest sound goes.
  function room(rank) {
    if (live.length < limit) return true;
    let worst = null;
    for (const v of live) if (!worst || v.rank < worst.rank) worst = v;
    if (worst.rank > rank || (rank === 0 && worst.rank === 0)) return false;
    stop(worst);
    live = live.filter((v) => v !== worst);
    return true;
  }

  function start(buf, from, len, { at, gain, pan, cutoff, wet, speed, rank, steady, clear, fadeIn, keep, again }) {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = speed;
    const g = gainNode(gain);
    if (fadeIn) {
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(gain, at + fadeIn);
    }
    let out = src.connect(g);
    if (cutoff < SOFTEN && cutoff < top) {
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = cutoff;
      f.Q.value = -3;
      out = out.connect(f);
    }
    if (wet > 0.01) out.connect(gainNode(wet, mixer.send));
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      out = out.connect(p);
    } else g.gain.value = gain * 0.707;
    out.connect(clear ? mixer.vol.effects : bus);
    src.start(at, from, len);
    const v = { src, g, rank, steady, clear, keep, again, at, base: speed / (steady ? 1 : rate), end: at + len / speed };
    live.push(v);
    return v;
  }

  function sound(clip, def, o, gain, p, speed, now) {
    let delay = o.delay || 0;
    let skip = 0;
    if (def.lead) {
      delay -= clip.hit / speed;
      if (delay < 0) {
        skip = Math.min(def.lead, -delay * speed);
        delay = 0;
      }
    }
    const at = now + Math.max(0, delay);
    const pan = (o.pan || 0) + p.pan;
    const v = start(clip.buf, clip.s + skip, clip.d - skip, { at, gain: gain * (clip.gain || 1), pan, cutoff: p.cutoff, wet: def.dry ? 0 : def.wet ?? p.wet, speed, rank: def.rank, steady: !!def.steady, clear: !!def.clear, keep: !!def.keep, again: !!o.again, fadeIn: skip > 0 ? 0.015 : 0 });
    if (def.dip && onImpact && p.gain > 0.5) onImpact(def.dip, at);
    return v;
  }

  return {
    ear,
    get count() {
      sweep(ctx.currentTime);
      return live.length;
    },
    // Plays `name`. o: { x, y, self, pan, gain, delay, carry, speed, clip, ear, again }.
    // `delay` is when the moment is. Returns what sounded, or null.
    play(name, o = {}) {
      let def = SOUNDS[name];
      if (def && def.or && !bank.knows(name)) {
        name = def.or;
        def = SOUNDS[name];
      }
      if (!def || !bank.knows(name)) return null;
      const now = ctx.currentTime;
      sweep(now);
      const carry = o.carry || def.carry;
      const from = o.ear || ear;
      let p = SELF;
      if (carry !== "self" && Number.isFinite(o.x) && Number.isFinite(o.y) && !(o.self && from.inside)) {
        p = place(from, o.x, o.y, carry, spot);
        if (!p) return null;
      }
      const gain = db(def.level) * p.gain * (o.gain ?? 1) * (def.vary ? 0.92 + 0.16 * dice() : 1);
      if (gain < 0.01) return null;
      if (!room(def.rank)) return null;
      let clip = o.clip && o.clip.group === name ? o.clip : bank.pick(name);
      if (light && clip) {
        // A replay's take that was let go gives way to one at hand.
        if (!clip.buf && clip === o.clip && !(o.delay > 0.05)) clip = light.instead(clip) || clip;
        if (!o.minor && !o.foot) light.keep(clip);
      }
      if (light && clip && !clip.buf) {
        const speed = (o.speed || 1) * (1 + (dice() * 2 - 1) * def.vary) * (def.steady ? 1 : rate);
        const where = { ...p };
        const w = { again: !!o.again, clear: !!def.clear, off: false };
        const v = { src: null, g: null, at: now + Math.max(0, o.delay || 0), end: now + Math.max(0, o.delay || 0) + clip.d / speed, w };
        light.keep(clip, true);
        waiting.push(w);
        Promise.resolve(bank.cut(clip)).then((got) => {
          waiting = waiting.filter((x) => x !== w);
          const late = ctx.currentTime - now;
          if (!got || !got.buf || w.off || late > LATE + (o.delay || 0)) return void (v.end = 0);
          const real = sound(clip, def, { ...o, delay: Math.max(0, (o.delay || 0) - late) }, gain, where, speed, ctx.currentTime);
          Object.assign(v, real, { w: null });
          live[live.indexOf(real)] = v;
        });
        return { clip, gain, pan: (o.pan || 0) + p.pan, dist: p.dist, at: v.at, len: v.end - v.at, voice: v };
      }
      if (!clip || !clip.buf) return null;
      const speed = (o.speed || 1) * (1 + (dice() * 2 - 1) * def.vary) * (def.steady ? 1 : rate);
      const pan = (o.pan || 0) + p.pan;
      const v = sound(clip, def, o, gain, p, speed, now);
      return { clip, gain, pan, dist: p.dist, at: v.at, len: v.end - v.at, voice: v };
    },
    // The beat of the drop: a soft, low knock under his feet.
    beat(accent) {
      if (!beatBuf) {
        const sr = 24000;
        const n = Math.floor(sr * 0.12);
        beatBuf = ctx.createBuffer(1, n, sr);
        const d = beatBuf.getChannelData(0);
        for (let i = 0; i < n; i++) {
          const t = i / sr;
          const env = Math.min(1, t / 0.003) * Math.exp(-t / 0.022) * Math.min(1, (n - i) / 240);
          d[i] = env * (0.7 * Math.sin(2 * Math.PI * 620 * t) + 0.3 * Math.sin(2 * Math.PI * 1480 * t) * Math.exp(-t / 0.01));
        }
      }
      sweep(ctx.currentTime);
      start(beatBuf, 0, beatBuf.duration, { at: ctx.currentTime, gain: accent ? 0.75 : 0.5, pan: 0, cutoff: 20000, wet: 0, speed: accent ? 1.12 : 1, rank: 1, steady: true });
    },
    // Slow motion: what is sounding slows with the game.
    setRate(r) {
      if (r === rate) return;
      rate = r;
      const now = ctx.currentTime;
      sweep(now);
      for (const v of live) if (!v.steady) glide(v.src.playbackRate, v.base * r, now, 0.06);
    },
    // Fades out everything sounding on the field or about to. With `ahead`,
    // only what has yet to start. With `spare`, a whistle just blown finishes.
    hush(fade = 0.08, ahead = false, spare = false) {
      for (const w of waiting) if (!w.clear) w.off = true;
      const now = ctx.currentTime;
      sweep(now);
      live = live.filter((v) => {
        if (v.clear || (ahead && v.at <= now) || (spare && v.keep && v.at <= now && now - v.at < 0.5)) return true;
        stop(v, fade);
        return false;
      });
    },
    // Fades out what a replay was sounding.
    hushReplay(fade = 0.15) {
      for (const w of waiting) if (w.again) w.off = true;
      sweep(ctx.currentTime);
      live = live.filter((v) => {
        if (!v.again) return true;
        stop(v, fade);
        return false;
      });
    },
    stop,
  };
}
