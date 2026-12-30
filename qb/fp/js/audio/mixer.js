// First Person's mixing desk. The shared engine (js/audio/engine.js) hands it
// the voices and its crowd chain; the field, the weather and the interface
// join here. Everything passes one gentle compressor and a soft ceiling, and
// the player's master volume comes after both.
import { gainOf } from "./ui.js";
import { CUES, TRANSITIONS, renderCue, SYNTH_RATE } from "./synth.js";

// The designed balance, in dB (measured with scripts/qb-audio/fp/bench.mjs).
export const TRIM = { voice: 0, crowd: -2.5, field: 0, legacy: 0, amb: 0, ui: 4, pre: 0, post: -1 };

export const db = (x) => 10 ** (x / 20);
const OPEN = 20000;

// How the world sounds in each state of the game.
// crowd/field: [dB, low-pass Hz]; rate: playback rate of the field and crowd.
export const SCENES = {
  play: { crowd: [0, OPEN], field: [0, OPEN], amb: 0, rate: 1, time: 0.12 },
  menu: { crowd: [-3, 9000], field: [0, OPEN], amb: -3, rate: 1, time: 0.4 },
  loading: { crowd: [-5, 3000], field: [0, OPEN], amb: -6, rate: 1, time: 0.3 },
  pause: { crowd: [-5, 1100], field: [-60, 700], amb: -6, rate: 1, time: 0.07 },
  slow: { crowd: [-5, 1200], field: [-2, 2600], amb: -5, rate: 0.72, time: 0.06 },
  replay: { crowd: [-3, 9000], field: [-3, 9000], amb: -3, rate: 1, time: 0.2 },
  replaySlow: { crowd: [-5, 3000], field: [-3, 5000], amb: -5, rate: 0.8, time: 0.15 },
  replayHeld: { crowd: [-6, 3500], field: [-3, 9000], amb: -5, rate: 1, time: 0.2 },
  end: { crowd: [-6, 6000], field: [0, OPEN], amb: -8, rate: 1, time: 0.8 },
};

// Straight through up to the knee, then bending toward the ceiling. The
// shaper is fed at half level, so its curve spans inputs of -2..2.
export const CEILING = 0.84;
export function ceilingCurve(n = 4097, knee = 0.6) {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * 2;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + (CEILING - knee) * Math.tanh((a - knee) / (CEILING - knee));
    c[i] = Math.sign(x) * y;
  }
  return c;
}

let settling = false;
const SETTLED = 12; // time constants after which a glide has arrived

export function glide(param, v, at, time = 0.05) {
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(at);
  else {
    param.cancelScheduledValues(at);
    param.setValueAtTime(param.value, at);
  }
  const tau = Math.max(0.003, time);
  param.setTargetAtTime(v, at, tau);
  // An open-ended glide keeps costing the audio thread long after it arrives.
  if (settling) param.setValueAtTime(v, at + tau * SETTLED);
}

// `light`: hold fewer drawn cues and end glides once they arrive.
export function createMixer(ctx, { light = false } = {}) {
  if (light) settling = true;
  const gain = (v, to) => {
    const g = ctx.createGain();
    g.gain.value = v;
    if (to) g.connect(to);
    return g;
  };
  const lowpass = (to) => {
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = Math.min(OPEN, ctx.sampleRate * 0.45);
    f.Q.value = -3;
    f.connect(to);
    return f;
  };
  const top = Math.min(OPEN, ctx.sampleRate * 0.45);

  const out = gain(1, ctx.destination);
  const master = gain(1, out);
  const shaper = ctx.createWaveShaper();
  shaper.curve = ceilingCurve();
  shaper.oversample = "2x";
  shaper.connect(master);
  const post = gain(db(TRIM.post) * 0.5, shaper);
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = -12;
  glue.knee.value = 8;
  glue.ratio.value = 2.5;
  glue.attack.value = 0.006;
  glue.release.value = 0.22;
  glue.connect(post);
  const pre = gain(db(TRIM.pre), glue);

  // (Interface sounds skip the compressor, so a loud crowd never pumps them.)
  const vol = { master, voice: gain(1, pre), crowd: gain(1, pre), effects: gain(1, pre), ui: gain(1, master) };

  const voice = gain(db(TRIM.voice), vol.voice);

  const crowdLevel = gain(1, vol.crowd);
  const crowdTone = lowpass(crowdLevel);
  const crowd = gain(db(TRIM.crowd), crowdTone);

  const fieldLevel = gain(1, vol.effects);
  const fieldTone = lowpass(fieldLevel);
  const field = gain(db(TRIM.field), fieldTone);
  const legacy = gain(db(TRIM.legacy), fieldTone);
  const amb = gain(db(TRIM.amb), vol.effects);
  const ui = gain(db(TRIM.ui), vol.ui);

  // A short, dark stadium tail for the field.
  const verb = ctx.createConvolver();
  verb.buffer = tail(ctx);
  const verbOut = gain(0.5, fieldTone);
  verb.connect(verbOut);
  const send = gain(1, verb);

  let scene = "play";
  let calm = 1; // how much of the crowd and weather is let through
  let cueEnds = 0;
  let recorded = null; // name -> { buf, s, d, gain } or null
  let volumes = {};
  const cues = new Map();
  const cueBuffer = (name) => {
    let b = cues.get(name);
    if (!b) {
      const data = renderCue(name);
      if (!data) return null;
      b = ctx.createBuffer(1, data.length, SYNTH_RATE);
      b.getChannelData(0).set(data);
      // (The end of a game is heard once.)
      if (!light || !name.startsWith("end.")) cues.set(name, b);
    }
    return b;
  };

  const mixer = {
    ctx,
    voice,
    crowd,
    field,
    legacy,
    amb,
    ui,
    send,
    vol,
    get scene() {
      return scene;
    },
    get rate() {
      return SCENES[scene].rate;
    },
    setVolumes(v, instant = false) {
      volumes = { ...v };
      for (const [id, node] of Object.entries(vol)) {
        const g = gainOf(volumes[id] ?? 1);
        if (instant) {
          node.gain.cancelScheduledValues(0);
          node.gain.setValueAtTime(g, ctx.currentTime);
        }
        else glide(node.gain, g, ctx.currentTime, 0.03);
      }
    },
    setScene(name, time) {
      const s = SCENES[name];
      if (!s || name === scene) return false;
      const was = scene;
      scene = name;
      const t = ctx.currentTime;
      const k = time ?? (was === "pause" ? 0.12 : was === "slow" ? 0.1 : s.time);
      if (calm) glide(crowdLevel.gain, db(s.crowd[0]), t, k);
      glide(crowdTone.frequency, Math.min(top, s.crowd[1]), t, k);
      glide(fieldLevel.gain, s.field[0] <= -60 ? 0 : db(s.field[0]), t, Math.min(k, 0.06));
      glide(fieldTone.frequency, Math.min(top, s.field[1]), t, k);
      if (calm) glide(amb.gain, db(TRIM.amb + s.amb), t, k);
      return true;
    },
    // Fades the crowd and the weather out, or back in.
    calm(on, seconds) {
      if (!!calm === on) return;
      calm = on ? 1 : 0;
      const s = SCENES[scene];
      const t = ctx.currentTime;
      for (const [g, v] of [[crowdLevel.gain, db(s.crowd[0])], [amb.gain, db(TRIM.amb + s.amb)]]) {
        const from = g.value;
        g.cancelScheduledValues(0);
        g.setValueAtTime(from, t);
        g.linearRampToValueAtTime(on ? v : 0, t + seconds);
      }
    },
    // Context time the last cue ends.
    get cueEnds() {
      return cueEnds;
    },
    // Bytes of drawn cues held.
    memory() {
      let n = 0;
      for (const b of cues.values()) n += b.length * 4;
      return n;
    },
    fade(on, seconds = 0.05) {
      const t = ctx.currentTime;
      const g = out.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(on ? 1 : 0, t + seconds);
    },
    // Draws the cues ahead of need, one at a time, so none costs a frame.
    // (`light` leaves out the transitions: recordings stand in for the short ones.)
    warm(later) {
      const left = light ? [...CUES] : [...CUES, ...TRANSITIONS];
      const next = () => {
        while (left.length && cues.has(left[0])) left.shift();
        if (!left.length) return;
        cueBuffer(left.shift());
        later(next);
      };
      later(next);
    },
    // Recorded cues, once they are in, in place of drawn ones.
    useRecorded(find) {
      recorded = find;
    },
    // `game` sends it with the game's sound, under the Effects volume.
    cue(name, { rate = 1, level = 1, delay = 0, game = false } = {}) {
      const rec = recorded && recorded(name);
      if (rec) {
        const src = ctx.createBufferSource();
        src.buffer = rec.buf;
        src.pack = rec.pack;
        src.playbackRate.value = rate;
        src.connect(gain(level * rec.gain)).connect(game ? vol.effects : ui);
        src.start(ctx.currentTime + delay, rec.s, rec.d);
        cueEnds = Math.max(cueEnds, ctx.currentTime + delay + rec.d / rate);
        return src;
      }
      const b = cueBuffer(name);
      if (!b) return null;
      const src = ctx.createBufferSource();
      src.buffer = b;
      src.playbackRate.value = rate;
      (level === 1 ? src : src.connect(gain(level))).connect(game ? vol.effects : ui);
      src.start(ctx.currentTime + delay);
      cueEnds = Math.max(cueEnds, ctx.currentTime + delay + b.duration / rate);
      return src;
    },
  };
  return mixer;
}

// About a second of diffuse, darkening noise: the bowl answering a hit.
function tail(ctx) {
  const rate = ctx.sampleRate;
  const n = Math.floor(rate * 1.1);
  const b = ctx.createBuffer(2, n, rate);
  let x = 22222;
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let lp = 0;
    const pre = Math.floor(rate * (0.035 + ch * 0.008));
    for (let i = pre; i < n; i++) {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      const t = (i - pre) / rate;
      const k = 0.35 * Math.exp(-t * 3) + 0.04;
      lp += k * (x / 2147483648 - 1 - lp);
      d[i] = lp * Math.exp(-t * 5.5) * Math.min(1, t / 0.02);
    }
  }
  return b;
}
