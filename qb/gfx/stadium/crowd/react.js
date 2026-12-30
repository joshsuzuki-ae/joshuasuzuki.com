// What the crowd feels about the play, kept as a short history so each
// spectator can follow it after a delay of their own.
// Channels: home cheer, away cheer, home dismay, away dismay.

export const SPAN = 3.2;   // seconds of history
export const TICKS = 32;   // samples kept
export const RISE = 0.8;   // seconds one spectator takes to get up
export const LAG = SPAN - RISE - 0.4;
const STEP = SPAN / TICKS;
const UP = 2.5, DOWN = 0.45;
// First Person shows the whistle for about a second before its replay,
// so a calm crowd gets up sooner and closer together.
const CALM_PACE = 2.0;
export const CALM_SPREAD = 0.45; // share of each spectator's delay kept
export const BIG = 0.7;    // the least a calm crowd gets up for
// Seconds a calm crowd has been rising by the last frame of a replay, as
// counted at CALM_PACE. Short plays make up for a shorter start.
const HEAD_START = 0.7, QUICKEST = 1.8;

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const running = (p) => p === "live" || p === "air" || p === "yac";

// A calm crowd sits through the play and gets up only for a touchdown, a
// turnover, a long gain or a sack, once it is over.
function calmMood(L, out) {
  const w = L.won;
  if (!w || !w.side || (w.size || 0) < BIG) return out;
  const size = clamp(w.size), fade = 1 - clamp(((L.since || 0) - 3 - size * 3) / 3);
  const win = w.home ? 0 : 1;
  out[win] = (0.36 + (size - BIG) * 0.8 + (w.home ? 0 : 0.1)) * fade;
  out[3 - win] = (0.2 + (size - BIG) * 0.6) * fade;
  return out;
}

// The levels the crowd heads for, from what link.js reports.
export function moodOf(L, cheer, out = [0, 0, 0, 0]) {
  out[0] = out[1] = out[2] = out[3] = 0;
  if (L && L.calm) return calmMood(L, out);
  const game = clamp(((cheer || 0) - 0.2) / 0.75);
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
  return out;
}

export function createMood() {
  const level = [0, 0, 0, 0];
  const hist = new Float32Array(TICKS * 4); // newest first
  const tmp = [0, 0, 0, 0];
  let acc = 0, at = null, still = true;
  const fill = (v) => { for (let c = 0; c < 4; c++) level[c] = v[c]; for (let i = 0; i < TICKS; i++) hist.set(level, i * 4); acc = 0; };
  fill([0, 0, 0, 0]);
  const ease = (want, dt) => {
    for (let c = 0; c < 4; c++) {
      const d = want[c] - level[c];
      level[c] += d > 0 ? Math.min(d, dt * UP) : Math.max(d, -dt * DOWN);
    }
  };
  const quiet = () => { for (let i = 0; i < hist.length; i++) if (hist[i] > 0.001) return false; return true; };
  return {
    level, hist,
    get phase() { return acc / STEP; },
    get still() { return still; },
    settle(v) { fill(v); still = v.every((x) => x <= 0); },
    // Advances to `now`. Returns whether the history changed.
    step(now, want, cut = false, pace = 1, reset = false) {
      const gap = at === null ? 0 : now - at;
      const first = at === null;
      at = now;
      if (first || reset || gap < -0.01 || gap > 1.5 || (cut && want.some((v, c) => Math.abs(v - level[c]) > 0.5))) { this.settle(want); return true; }
      const dt = Math.min(Math.max(gap, 0), 0.25) * pace;
      if (dt === 0) return false;
      if (still && want[0] <= 0 && want[1] <= 0 && want[2] <= 0 && want[3] <= 0) return false;
      ease(want, dt);
      acc += dt;
      let moved = false;
      while (acc >= STEP) {
        acc -= STEP;
        hist.copyWithin(4, 0, (TICKS - 1) * 4);
        hist.set(level, 0);
        moved = true;
      }
      if (moved) still = quiet();
      return moved;
    },
    // The history as it stood at `t` on a timeline whose levels
    // `want(t, out)` gives, whatever was shown before.
    show(t, want, now, pace = 1) {
      at = now;
      const k = Math.floor((t * pace) / STEP), tick = STEP / pace, warm = TICKS + 12;
      acc = t * pace - k * STEP;
      want((k - warm) * tick, tmp);
      for (let c = 0; c < 4; c++) level[c] = tmp[c];
      for (let j = k - warm + 1; j <= k; j++) {
        ease(want(j * tick, tmp), STEP);
        if (k - j < TICKS) hist.set(level, (k - j) * 4);
      }
      ease(want(t, tmp), acc);
      still = quiet();
    },
  };
}

// How far one spectator is into a reaction, as the shaders work it out.
export function progressOf(hist, c, eager, delay, phase = 0, calm = false) {
  const at = delay * (calm ? CALM_SPREAD : 1) * LAG / STEP + 1 - phase, i0 = Math.floor(at), fr = at - i0, n = Math.round(RISE / STEP);
  const over = (i) => { const t = clamp((hist[i * 4 + c] - eager + 0.02) / 0.04); return t * t * (3 - 2 * t); };
  let s = over(i0) * (1 - fr) + over(i0 + n) * fr;
  for (let i = 1; i < n; i++) s += over(i0 + i);
  return s / n;
}

const RATE = 10, ROOM = 600;
const PHASES = ["live", "air", "yac"];

// How a play most likely went, from the ball alone, for a replay whose
// whistle was never shown.
export function guessOutcome(p) {
  const gain = p.end - p.los, out = (side, size, kind) => ({ side, size, kind, home: side ? (side === "O") !== p.road : null });
  if (p.back) return out("D", 1, "int");
  if (p.len < 1) return out(null, 0, "");
  if (p.airAt >= 0 && p.yacAt < 0) return out(null, 0.1, "incomplete");
  if (p.airAt < 0 && p.yacAt < 0 && gain < -0.5) return out("D", 0.7, "sack");
  if (p.end >= 99.5) return out("O", 1, "td");
  if (gain >= 20) return out("O", 0.75, "gain");
  return out(null, 0.1, "");
}

// Follows one play live and through its replays. Live, the crowd reacts
// as things happen. In a replay everything is read off the play's own
// clock, so scrubbing, pausing and changing cameras show one moment the
// same way.
export function createReactions() {
  const mood = createMood(), want = [0, 0, 0, 0];
  const S = { clock: 0, ball: [0, 0, 1], replay: false, at: 0, outcome: null, mood, watch };
  const V = { phase: "live", ball: [0, 0, 1], los: 0, down: 1, togo: 10, won: null, outcome: null, since: 0, road: false, calm: false, replay: true };
  const picked = { side: "D", size: 1, kind: "int", home: false };
  let play = null, was = null, wasReplay = false, t = 0, after = 0, carry = 0, base = 0, cheer = 0, roared = 0, shownAt = NaN, version = 0, shownVersion = -1, on = false;

  const begin = (L, live) => {
    play = { live, los: L.los ?? 35, down: L.down || 1, togo: L.togo ?? 10, road: !!L.road, n: 0, rec: new Float32Array(ROOM * 3),
      len: -1, airAt: -1, yacAt: -1, runAt: -1, top: -1e9, back: false, end: L.los ?? 35, outcome: null, told: false, past: 0, tape: 0, fixed: false };
    after = carry = 0; version++;
  };
  const tell = (o, told = true) => {
    if (!o || (play.told && !told)) return;
    const h = play.outcome;
    if (h && play.told === told && h.side === (o.side || null) && h.size === (o.size || 0) && h.kind === (o.kind || "")) return;
    play.outcome = { side: o.side || null, size: o.size || 0, kind: o.kind || "", home: o.home ?? (o.side ? (o.side === "O") !== play.road : null) };
    play.told = told; version++;
    if (o.kind === "int" && o.side === "D") play.back = true;
  };
  const record = (at, b, phase) => {
    const k = Math.floor(at * RATE), p = play;
    if (k >= ROOM || k < p.n) return;
    const ph = PHASES.indexOf(phase);
    for (let i = p.n; i <= k; i++) { p.rec[i * 3] = b[0]; p.rec[i * 3 + 1] = b[1]; p.rec[i * 3 + 2] = ph; }
    p.n = k + 1;
    if (phase === "air" && p.airAt < 0) p.airAt = at;
    if (phase === "yac") {
      if (p.yacAt < 0) { p.yacAt = at; p.top = b[1]; }
      p.top = Math.max(p.top, b[1]);
      if (p.airAt >= 0 && p.top - b[1] > 4) p.back = true;
    }
    if (phase === "live" && p.runAt < 0 && b[1] - p.los > 3) p.runAt = at;
    p.end = b[1];
    if (wasReplay) version++;
  };

  // A replay holds its last frame for half a second and whoever watches
  // it knows how it ends, so there the crowd starts a moment early. A calm
  // crowd does so for every big play, even one decided as the ball lands;
  // others wait until the ball is in someone's hands or a sack closes in.
  const lead = (calm = V.calm) => {
    const p = play, o = p.outcome;
    if (!o || !o.side || p.len <= 0) return 0;
    if (calm) return Math.min(0.6, p.len * 0.3);
    const from = p.yacAt >= 0 ? p.yacAt : o.kind === "sack" ? 0 : p.runAt;
    return from >= 0 ? clamp(p.len - from - 0.1, 0, Math.min(0.6, p.len * 0.3)) : 0;
  };

  const quick = () => { const l = lead(true); return l > 0 ? clamp(HEAD_START / l, 1, QUICKEST) : 1; };

  const wantAt = (at, out) => {
    const p = play, o = p.outcome, from = p.len >= 0 ? p.len - lead() : Infinity;
    V.los = p.los; V.down = p.down; V.togo = p.togo; V.road = p.road;
    if (at >= from && o) {
      V.phase = "dead"; V.won = V.outcome = o; V.since = at - from;
      return moodOf(V, roared, out);
    }
    V.won = V.outcome = null; V.since = 0;
    if (p.n === 0 || at < 0 || V.calm) { V.phase = "live"; V.ball[1] = p.los; return moodOf(V, cheer, out); }
    const i = Math.min(p.n - 1, Math.floor(at * RATE)) * 3;
    V.phase = PHASES[p.rec[i + 2]] || "live"; V.ball[1] = p.rec[i + 1];
    if (V.phase === "yac" && p.back) { picked.home = p.road; V.outcome = picked; }
    moodOf(V, cheer, out);
    // Knowing the end, no one cheers the wrong side early.
    if (o && o.side && o.size >= 0.6) { if (o.home) out[1] = 0; else out[0] = clamp((cheer - 0.2) / 0.75); }
    return out;
  };

  function watch(L) {
    const phase = L.phase || "presnap", dt = clamp(L.dt || 0, 0, 0.25), given = Number.isFinite(L.t) ? Math.max(0, L.t) : -1;
    const pace = L.calm ? CALM_PACE : 1, b = L.ball || S.ball;
    const blank = !!L.replay && b[0] === 0 && b[1] === 0 && phase !== "air";
    const same = !!play && Math.abs((L.los ?? play.los) - play.los) < 0.5;
    // A snap watched from outside, drawn as a replay with no tape and no
    // finished play behind it, is followed as it happens.
    let rep = !!L.replay && given >= 0;
    if (rep && !wasReplay && !(L.length > 0) && !(same && play.len >= 0)) rep = false;
    const entered = rep && !wasReplay, left = !rep && wasReplay;

    if (!rep) {
      if (left) base = S.clock - L.now;
      S.clock = L.now + base;
      if (phase === "presnap") play = null;
      else if (running(phase)) {
        if (!play || !running(was) || left || (given >= 0 && given < t - 0.5)) { begin(L, true); t = Math.max(0, given); }
        t = given >= 0 ? given : t + dt;
        record(t, b, phase);
        if (L.outcome && L.outcome.kind === "int") tell(L.outcome);
      } else if (phase === "dead") {
        if (!play) { begin(L, false); play.len = Math.max(0, given); play.end = b[1]; play.past = L.since || 0; }
        else if (play.len < 0) { play.len = given >= 0 ? given : t; play.end = b[1]; play.past = L.since || 0; }
        else if (left) play.past = Math.max(play.past, L.since || 0);
        else play.past += dt;
        if (L.won) tell(L.won);
        t = play.len;
      }
      // Back from a replay, a reaction that ran its course stays over.
      if (play && phase === "dead" && L.won && play.past > (L.since || 0) + 0.5) moodOf({ ...L, since: play.past }, L.cheer, want);
      else moodOf(L, L.cheer, want);
      // Leaving a replay for the next play leaves its reaction behind.
      mood.step(L.now, want, !!L.cut, pace, left && (phase === "presnap" || (!!L.calm && phase !== "dead")));
      S.at = play ? (play.len >= 0 ? play.len + play.past : t) : 0;
      const k = !on || L.cut ? 1 : Math.min(1, dt * 2.5);
      S.ball[0] += (b[0] - S.ball[0]) * k; S.ball[1] += (b[1] - S.ball[1]) * k;
    } else {
      const dead = phase === "dead";
      if (!play || (entered && (phase === "presnap" || !same)) || (L.length > 0 && play.tape > 0 && Math.abs(L.length - play.tape) > 0.05)) {
        begin(L, false); t = given; base = S.clock - given;
      } else if (entered) base = S.clock - (dead && was === "dead" && play.len >= 0 ? play.len + Math.max(given - play.len, play.past - lead(!!L.calm), 0) : given);
      if (entered) { shownAt = NaN; roared = L.cheer || 0; cheer = dead ? 0 : roared; }
      if (L.length > 0) {
        play.tape = L.length;
        if (play.len < 0) { play.len = L.length; version++; }
      }
      const jump = entered || given < t - 0.02 || given > t + 0.3 + dt * 2;
      t = given;
      if (L.outcome || L.won) tell(L.outcome || L.won);
      if (dead) {
        const crossed = !jump && running(was);
        if (play.len < 0 || (!play.fixed && (t < play.len - 0.01 || (!play.live && crossed)))) { play.len = t; version++; }
        if (crossed) play.fixed = true;
        if (!play.live && !blank && (play.n === 0 || t >= play.n / RATE - 0.2)) play.end = b[1];
        if (!play.told && !blank && (play.n > 0 || b[1] > 99.5 || b[1] < play.los - 0.5)) tell(guessOutcome(play), false);
        const own = Math.max(0, t - play.len);
        if (entered && was === "dead" && play.past > 0) { carry = Math.max(0, play.past / (L.calm ? quick() : 1) - lead(!!L.calm) - own); after = own + carry; }
        else if (jump || was !== "dead") { carry = 0; after = own; }
        else if (!L.paused) {
          // Past the end of the tape the crowd carries on.
          const held = !(play.tape > 0) || t >= play.tape - 0.05;
          after = held ? Math.max(own, after + dt) : own + carry;
        }
        // A replay that tells its own time since the whistle.
        if (L.won && L.since > 0 && !carry && (!L.paused || jump)) after = Math.max(own, L.since);
      } else {
        after = carry = 0;
        if (running(phase)) {
          if (!play.live && !play.tape && play.len >= 0 && t > play.len + 0.3) { play.len = -1; play.fixed = false; version++; }
          if (!blank && (!play.live || t > play.n / RATE + 0.2)) record(t, b, phase);
        }
      }
      // A cheer raised at the whistle belongs after it.
      const heard = L.cheer || 0;
      if (!dead && Math.abs(heard - cheer) > 0.02) { cheer = roared = heard; version++; }
      else if (dead && Math.abs(heard - roared) > 0.02) { roared = heard; version++; }
      if (V.calm !== !!L.calm) { V.calm = !!L.calm; version++; }
      const at = dead ? play.len + after : t;
      S.at = at;
      S.clock = base + at;
      if (at !== shownAt || version !== shownVersion) { mood.show(at, wantAt, L.now, L.calm ? pace * quick() : pace); shownAt = at; shownVersion = version; }
      if (play.n > 1) {
        // Heads follow a little behind the ball.
        const k = Math.min(play.n - 1, Math.max(0, at * RATE - 1)), R = play.rec;
        let x = 0, y = 0, sum = 0;
        for (let i = 0; i < 6; i++) {
          const q = Math.max(0, k - i), a = Math.floor(q), c = Math.min(play.n - 1, a + 1), f = q - a, w = 6 - i;
          x += (R[a * 3] + (R[c * 3] - R[a * 3]) * f) * w;
          y += (R[a * 3 + 1] + (R[c * 3 + 1] - R[a * 3 + 1]) * f) * w;
          sum += w;
        }
        S.ball[0] = x / sum; S.ball[1] = y / sum;
      } else if (!blank) { S.ball[0] = b[0]; S.ball[1] = b[1]; }
    }
    on = true; was = phase; wasReplay = rep; S.replay = rep;
    S.outcome = play ? play.outcome : null;
    return S;
  }
  return S;
}
