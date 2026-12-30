// A long loop played a few seconds at a time. Only the stretch sounding now
// and the one after it are held decoded; the rest stays compressed and is
// decoded ahead of need, on a timer of its own so it keeps up whether or not
// frames are being drawn. Neighbouring stretches overlap and cross-fade, so
// what is heard is the whole loop, unbroken.

export const PIECE = 3; // seconds of the loop in one piece
export const AHEAD = 2.2; // seconds that are always scheduled ahead
const OVERLAP = 0.06; // seconds two pieces share
const LOOK_MS = 400;
const ENTER = 0.03; // fade-in of a loop joined partway
const SETTLE = 10; // time constants after which a glide is over

// The playback rate shared by several loops, gliding as setTargetAtTime
// does. `at(t)` is how many seconds of a loop have passed by context time t.
export function createTempo(rate = 1, tau = 0.1) {
  let segs = [{ t: 0, r: rate, to: rate, p: 0 }];
  const segAt = (t) => {
    let i = segs.length - 1;
    while (i > 0 && segs[i].t > t) i--;
    return segs[i];
  };
  const rateIn = (s, t) => (s.r === s.to ? s.to : s.to + (s.r - s.to) * Math.exp(-Math.max(0, t - s.t) / tau));
  const posIn = (s, t) => {
    const dt = t - s.t;
    return s.p + s.to * dt + (s.r - s.to) * tau * (1 - Math.exp(-Math.max(0, dt) / tau));
  };
  return {
    tau,
    get target() {
      return segs[segs.length - 1].to;
    },
    rate: (t) => rateIn(segAt(t), t),
    at: (t) => posIn(segAt(t), t),
    // When `p` seconds of a loop will have passed.
    when(p) {
      let i = segs.length - 1;
      while (i > 0 && segs[i].p > p) i--;
      const s = segs[i];
      let t = s.t + (p - s.p) / s.to;
      if (s.r === s.to) return t;
      for (let k = 0; k < 8; k++) {
        const miss = posIn(s, t) - p;
        if (Math.abs(miss) < 1e-7) break;
        t = Math.max(s.t, t - miss / rateIn(s, t));
      }
      return t;
    },
    set(to, t) {
      const s = segs[segs.length - 1];
      if (to === s.to) return false;
      segs = [s, { t, r: rateIn(s, t), to, p: posIn(s, t) }];
      return true;
    },
    // Gives a source starting at `t`, or sounding at `t`, the same glide.
    drive(param, t) {
      const s = segAt(t);
      const r = rateIn(s, t);
      param.cancelScheduledValues(0);
      if (Math.abs(r - s.to) < 1e-5) {
        param.value = s.to;
        param.setValueAtTime(s.to, t);
        return;
      }
      param.value = r;
      param.setValueAtTime(r, t);
      param.setTargetAtTime(s.to, t, tau);
      param.setValueAtTime(s.to, t + tau * SETTLE);
    },
  };
}

// Runs `fn` every so often for as long as someone needs it.
export function createPulse(fn, ms = LOOK_MS) {
  let id = 0;
  let on = false;
  const beat = () => {
    id = 0;
    if (!on) return;
    fn();
    if (on && !id) arm();
  };
  const arm = () => {
    id = setTimeout(beat, ms);
    if (id && id.unref) id.unref();
  };
  return {
    start() {
      if (on) return;
      on = true;
      arm();
    },
    stop() {
      on = false;
      clearTimeout(id);
      id = 0;
    },
    get on() {
      return on;
    },
  };
}

// read(from, seconds) -> Promise<{ buf, s }>: `seconds` of the loop from
// `from`, never past its end. `length`: the loop's. `offset`: where in the
// loop it is at tempo position 0. `lead`: the first piece's length, so that
// loops started together don't all fetch together.
export function createLoopStream(ctx, dest, { read, length, offset = 0, tempo = createTempo(), piece = PIECE, lead = piece, ahead = AHEAD, onFail = null }) {
  let live = []; // { src, buf, p, len, t }
  let next = 0; // tempo position the next piece starts at
  let on = false;
  let gen = 0;
  let coming = null;
  let first = false;
  let fails = 0;
  let shift = offset;

  const wrap = (p) => (((p + shift) % length) + length) % length;

  async function fetchPiece(p, len, enter) {
    const from = wrap(p);
    const total = len + OVERLAP;
    const a = Math.min(total, length - from);
    const parts = await Promise.all(a < total - 1e-6 ? [read(from, a), read(0, total - a)] : [read(from, total)]);
    const sr = parts[0].buf.sampleRate;
    const chans = parts[0].buf.numberOfChannels;
    const n = Math.round(total * sr);
    const na = parts.length > 1 ? Math.round(a * sr) : n;
    const x = Math.round(OVERLAP * sr);
    const e = enter ? Math.round(ENTER * sr) : x;
    const out = ctx.createBuffer(chans, n, sr);
    for (let ch = 0; ch < chans; ch++) {
      const d = out.getChannelData(ch);
      let at = 0;
      parts.forEach((part, i) => {
        const src = part.buf.getChannelData(Math.min(ch, part.buf.numberOfChannels - 1));
        const s0 = Math.round(part.s * sr);
        const m = Math.max(0, Math.min(i ? n - na : na, src.length - s0));
        d.set(src.subarray(s0, s0 + m), at);
        at = na;
      });
      for (let i = 0; i < e; i++) d[i] *= i / e;
      for (let i = 0; i < x; i++) d[n - x + i] *= 1 - i / x;
    }
    return out;
  }

  function place(v, now) {
    let t = tempo.when(v.p);
    let skip = 0;
    if (t < now - 1e-6) {
      skip = tempo.at(now) - v.p;
      t = now;
    }
    if (skip >= v.len) return false;
    const src = ctx.createBufferSource();
    src.buffer = v.buf;
    tempo.drive(src.playbackRate, t);
    src.connect(dest);
    src.start(Math.max(t, now), skip);
    v.src = src;
    v.t = t;
    return true;
  }

  function drop(v) {
    try {
      v.src.stop();
      v.src.disconnect();
    } catch {}
  }

  function sweep() {
    const p = tempo.at(ctx.currentTime);
    if (live.length && live[0].p + live[0].len + OVERLAP < p) {
      live = live.filter((v) => {
        if (v.p + v.len + OVERLAP >= p) return true;
        v.src.disconnect();
        return false;
      });
    }
  }

  function pump() {
    if (!on) return coming;
    sweep();
    if (coming) return coming;
    const now = ctx.currentTime;
    const p = tempo.at(now);
    if (next < p - 0.05 && !first) {
      // The page stood still for longer than was scheduled.
      next = p;
      first = true;
    }
    if (!first && tempo.when(next) - now >= ahead) return null;
    const at = next;
    const mine = gen;
    const len = first ? lead : piece;
    coming = fetchPiece(at, len, first).then(
      (buf) => {
        if (mine !== gen) return;
        coming = null;
        fails = 0;
        let from = at;
        if (first) {
          // It opens from its first sample, however long decoding took.
          from = Math.max(at, tempo.at(ctx.currentTime));
          shift -= from - at;
          first = false;
        }
        next = from + len;
        const v = { buf, p: from, len, src: null, t: 0 };
        if (place(v, ctx.currentTime)) live.push(v);
        return pump();
      },
      (err) => {
        if (mine !== gen) return;
        coming = null;
        if (++fails >= 3) {
          api.stop();
          if (onFail) onFail(err);
        }
      }
    );
    return coming;
  }

  const api = {
    get on() {
      return on;
    },
    get busy() {
      return !!coming;
    },
    // Joins the loop where it would be by now. Resolves once it is scheduled.
    start() {
      if (on) return Promise.resolve(coming);
      on = true;
      gen++;
      first = true;
      fails = 0;
      next = tempo.at(ctx.currentTime);
      return Promise.resolve(pump());
    },
    stop() {
      gen++;
      on = false;
      coming = null;
      for (const v of live) drop(v);
      live = [];
    },
    pump,
    idle: () => Promise.resolve(coming),
    // The tempo changed just now.
    retime() {
      const now = ctx.currentTime;
      live = live.filter((v) => {
        if (v.t > now) {
          drop(v);
          return place(v, now);
        }
        tempo.drive(v.src.playbackRate, now);
        return true;
      });
    },
    memory() {
      let n = 0;
      for (const v of live) n += v.buf.length * 4 * v.buf.numberOfChannels;
      return n;
    },
  };
  return api;
}
