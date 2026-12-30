// What the crowd feels about the play, kept as a short history so each
// spectator can follow it after a delay of their own.
// Channels: home cheer, away cheer, home dismay, away dismay.

export const SPAN = 3.2;   // seconds of history
export const TICKS = 32;   // samples kept
export const RISE = 0.8;   // seconds one spectator takes to get up
export const LAG = SPAN - RISE - 0.4;
const STEP = SPAN / TICKS;

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

// The levels the crowd heads for, from what link.js reports.
export function moodOf(L, cheer) {
  const out = [0, 0, 0, 0];
  const game = clamp((cheer - 0.2) / 0.75);
  if (!L) { out[0] = game; return out; }
  const homeDefends = !!L.road;
  const w = L.won;
  if (w && w.side) {
    const size = clamp(w.size || 0);
    // A reaction holds a few seconds, then settles.
    const hold = 2.5 + size * 4, fade = 1 - clamp(((L.since || 0) - hold) / 3);
    const win = w.home ? 0 : 1, lose = 1 - win;
    out[win] = (w.home ? size : Math.min(1, size * 1.15)) * fade;
    if (size >= 0.6) out[2 + lose] = (size - 0.4) * 0.9 * fade;
    if (w.home) out[0] = Math.max(out[0], game * fade);
  } else if (w) {
    out[0] = game * 0.8;
  } else {
    out[0] = game;
    const tense = (L.down || 1) >= 3 && (L.togo ?? 10) >= 3;
    const red = (L.los || 0) > 80;
    if (L.phase === "presnap") {
      // Home fans get up when their defense needs a stop.
      if (homeDefends && (tense || red)) out[0] = Math.max(out[0], 0.12 + (tense ? 0.14 : 0) + (red ? 0.08 : 0) + ((L.down || 1) === 4 ? 0.1 : 0));
      else if (!homeDefends && red && tense) out[0] = Math.max(out[0], 0.1);
    } else if (L.phase === "yac" && L.outcome && L.outcome.side === "D") {
      // An interception is being run back.
      out[L.outcome.home ? 0 : 1] = Math.max(out[L.outcome.home ? 0 : 1], 0.7);
      out[L.outcome.home ? 3 : 2] = 0.4;
    } else if (L.phase === "air" || L.phase === "yac") {
      const gain = (L.ball ? L.ball[1] : 0) - (L.los || 0);
      const k = clamp((gain - 12) / 30) * 0.55 + (L.ball && L.ball[1] > 90 ? 0.15 : 0);
      const side = homeDefends ? 1 : 0;
      out[side] = Math.max(out[side], k);
    }
    if (L.replay && !homeDefends) out[0] = Math.max(out[0], game * 0.6);
  }
  if (L.calm) {
    // Modest in a calm crowd: only real moments, and fewer join in.
    for (let i = 0; i < 2; i++) out[i] = out[i] < 0.3 ? out[i] * 0.3 : 0.12 + (out[i] - 0.3) * 0.6;
    out[2] *= 0.5; out[3] *= 0.5;
  }
  return out;
}

export function createMood() {
  const level = [0, 0, 0, 0];
  const hist = new Float32Array(TICKS * 4); // newest first
  let acc = 0, at = null, still = true;
  const fill = (v) => { for (let c = 0; c < 4; c++) level[c] = v[c]; for (let i = 0; i < TICKS; i++) hist.set(level, i * 4); acc = 0; };
  fill([0, 0, 0, 0]);
  return {
    level, hist,
    get phase() { return acc / STEP; },
    get still() { return still; },
    settle(v) { fill(v); still = v.every((x) => x <= 0); },
    // Advances to `now`. Returns whether the history changed.
    step(now, want, cut = false) {
      const gap = at === null ? 0 : now - at;
      const first = at === null;
      at = now;
      if (first || gap < -0.01 || gap > 1.5 || (cut && want.some((v, c) => Math.abs(v - level[c]) > 0.5))) { this.settle(want); return true; }
      const dt = Math.min(Math.max(gap, 0), 0.25);
      if (dt === 0) return false;
      if (still && want.every((x) => x <= 0)) return false;
      for (let c = 0; c < 4; c++) {
        const d = want[c] - level[c];
        level[c] += d > 0 ? Math.min(d, dt * 2.5) : Math.max(d, -dt * 0.45);
      }
      acc += dt;
      let moved = false;
      while (acc >= STEP) {
        acc -= STEP;
        hist.copyWithin(4, 0, (TICKS - 1) * 4);
        hist.set(level, 0);
        moved = true;
      }
      if (moved) still = hist.every((x) => x <= 0.001);
      return moved;
    },
  };
}

// How far one spectator is into a reaction, as the shaders work it out.
export function progressOf(hist, c, eager, delay, phase = 0) {
  const at = delay * LAG / STEP + 1 - phase, i0 = Math.floor(at), fr = at - i0, n = Math.round(RISE / STEP);
  const over = (i) => { const t = clamp((hist[i * 4 + c] - eager + 0.02) / 0.04); return t * t * (3 - 2 * t); };
  let s = over(i0) * (1 - fr) + over(i0 + n) * fr;
  for (let i = 1; i < n; i++) s += over(i0 + i);
  return s / n;
}
