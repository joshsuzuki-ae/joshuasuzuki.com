// The stadium's steady sound. Three beds (murmur, excitement, roar) follow
// the situation and what is happening on the field. Each bed's two takes sit
// in stands on opposite sides of the bowl, so the crowd turns around the
// listener as he looks about.
import { db, glide } from "./mixer.js";
import { standGain, standPan } from "./space.js";
import { createTempo } from "./loop-stream.js";

const QUIET = 0.001; // a bed faded below this is no longer heard

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => {
  const k = clamp01((v - a) / (b - a));
  return k * k * (3 - 2 * k);
};

// Level of each bed at full, in dB against the bank's -20 LUFS.
const BED = { murmur: -3.5, excite: -2.5, roar: 3.5 };
// Where each bed's two takes sit (bearings), turned apart between beds.
const SEATS = { murmur: [0.25, Math.PI + 0.25], excite: [-0.6, Math.PI - 0.6], roar: [0.75, Math.PI + 0.75] };

// The three beds' levels for an energy and the murmur's share.
export function bedLevels(energy, murmur = 0.6) {
  const e = clamp01(energy);
  return {
    murmur: db(BED.murmur) * Math.max(0.7, murmur / 0.6) * (1 - 0.55 * smooth(0.3, 0.9, e)),
    excite: db(BED.excite) * smooth(0.05, 0.5, e) * (1 - 0.5 * smooth(0.6, 1, e)),
    roar: db(BED.roar) * smooth(0.3, 1, e),
  };
}

// dest: where the beds go. game(): what main.js lends, or null. Returns:
//   start(ear, rate) -> whether there is a bed to play
//   apply({ energy, murmur, seconds, situation, lift, swell })
//   setRate(r), tick(ear)
// `light` (optional, light-bank.js) streams the loops and stops silent beds.
export function createBed(ctx, dest, bank, { dice = Math.random, log = () => {}, game = () => null, light = null } = {}) {
  const gainNode = (v, to) => {
    const g = ctx.createGain();
    g.gain.value = v;
    if (to) g.connect(to);
    return g;
  };
  const panner = (v, to) => {
    if (!ctx.createStereoPanner) return gainNode(0.707, to);
    const p = ctx.createStereoPanner();
    p.pan.value = v;
    p.connect(to);
    return p;
  };
  const layers = {};
  const seats = [];
  let ear = { x: 26.67, y: 20, z: 1.9, yaw: Math.PI / 2, inside: true };
  let placed = null;
  let tempo = null;
  let unwatch = null;

  // Outside the helmet the bowl sits fixed around the picture.
  const seatPan = (bearing, i) => (ear.inside ? standPan(ear, bearing) : i ? 0.7 : -0.7);
  const seatGain = (bearing) => 0.707 * (ear.inside ? standGain(ear, bearing) / 0.9 : 1);

  // Stops the beds that have faded out.
  function settle() {
    let waiting = false;
    for (const name in layers) {
      const l = layers[name];
      if (!l.until) continue;
      if (ctx.currentTime < l.until) waiting = true;
      else {
        l.until = 0;
        for (const s of l.streams) s.stop();
      }
    }
    if (!waiting && unwatch) {
      unwatch();
      unwatch = null;
    }
  }
  function follow(l, was, tau) {
    if (!l.streams) return;
    if (l.v > 0) {
      l.until = 0;
      for (const s of l.streams) if (!s.on) s.start();
    } else {
      l.until = ctx.currentTime + tau * Math.max(1, Math.log(Math.max(was, QUIET) / QUIET));
      unwatch ||= light.watch(settle);
    }
  }

  return {
    start(listener, rate = 1) {
      ear = listener;
      if (light) tempo = createTempo(rate, 0.1);
      for (const name of Object.keys(BED)) {
        const takes = bank.takes(`bed.${name}`);
        if (!takes.length) continue;
        const g = gainNode(0, dest);
        layers[name] = { g, v: 0 };
        SEATS[name].forEach((bearing, i) => {
          const c = takes[i % takes.length];
          if (light && light.streams(c)) {
            const p = panner(seatPan(bearing, i), g);
            const k = c.gain || 1;
            const sg = gainNode(seatGain(bearing) * k, p);
            const offset = c.d * ((dice() * 0.4 + i * 0.5) % 1) - tempo.at(ctx.currentTime);
            const stream = light.stream(ctx, sg, c, { offset, tempo });
            (layers[name].streams ||= []).push(stream);
            seats.push({ src: null, p, g: sg, bearing, i, k });
            return;
          }
          if (!c.buf) return;
          const src = ctx.createBufferSource();
          src.buffer = c.buf;
          src.loop = true;
          src.loopStart = c.s;
          src.loopEnd = c.s + c.d;
          src.playbackRate.value = rate;
          const p = panner(seatPan(bearing, i), g);
          const k = c.gain || 1;
          const sg = gainNode(seatGain(bearing) * k, p);
          src.connect(sg);
          src.start(ctx.currentTime, c.s + c.d * ((dice() * 0.4 + i * 0.5) % 1));
          seats.push({ src, p, g: sg, bearing, i, k });
        });
      }
      return !!layers.murmur;
    },
    apply({ energy, murmur, seconds }) {
      const lv = bedLevels(energy, murmur);
      for (const [name, l] of Object.entries(layers)) {
        // (A streamed bed goes all the way to silence.)
        if (Math.abs(lv[name] - l.v) < 0.004 && !(l.streams && !lv[name] && l.v)) continue;
        const was = l.v;
        l.v = lv[name];
        glide(l.g.gain, l.v, ctx.currentTime, Math.max(0.03, seconds / 3));
        follow(l, was, Math.max(0.03, seconds / 3));
      }
    },
    setRate(r) {
      if (tempo && tempo.set(r, ctx.currentTime)) for (const l of Object.values(layers)) for (const s of l.streams || []) s.retime();
      for (const v of seats) if (v.src) glide(v.src.playbackRate, r, ctx.currentTime, 0.1);
    },
    tick(listener) {
      ear = listener;
      if (placed && placed.inside === ear.inside && Math.abs(placed.yaw - ear.yaw) < 0.03 && Math.abs(placed.x - ear.x) < 1.5 && Math.abs(placed.y - ear.y) < 3) return;
      placed = { inside: ear.inside, yaw: ear.yaw, x: ear.x, y: ear.y };
      const now = ctx.currentTime;
      for (const s of seats) {
        if (s.p.pan) glide(s.p.pan, seatPan(s.bearing, s.i), now, 0.08);
        glide(s.g.gain, seatGain(s.bearing) * s.k, now, 0.15);
      }
    },
  };
}
