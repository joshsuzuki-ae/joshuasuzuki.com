// What the sideline knows of the play: its own clock, where the ball has
// been, and how the play is going. The clock runs with the play, so a
// replay, paused or scrubbed, shows the sideline as it stood at that
// moment. No drawing here.
import { clamp, ease } from "./noise.js";

const { abs, max, min, hypot, exp } = Math;
const RATE = 20, ROOM = 60 * RATE; // samples a second, and how many are kept
const PHASES = { presnap: 0, live: 1, air: 2, yac: 3, dead: 4 };
const running = (p) => p === "live" || p === "air" || p === "yac";

// How a play most likely went, read off the ball alone.
export function guessOutcome(p) {
  const gain = p.endY - p.los, made = gain >= (p.togo || 10), late = (p.down || 1) >= 3;
  const out = (side, size, kind) => ({ side, size, kind });
  if (p.back) return out("D", 1, "int");
  if (p.seen < 1 && p.len < 1) return out(null, 0, ""); // a kneel or a spike
  if (p.airAt >= 0 && p.yacAt < 0) return late ? out("D", 0.45, "incomplete") : out(null, 0.1, "incomplete");
  // First Person cuts from a sack straight to its replay, untold.
  if (p.airAt < 0 && p.yacAt < 0 && gain < -0.5) return out("D", 0.7, "sack");
  if (p.endY >= 99.5) return out("O", 1, "td");
  if (gain >= 20) return out("O", 0.75, "gain");
  if (made) return out("O", late ? 0.6 : 0.4, "gain");
  if (late && gain < 3) return out("D", 0.45, "stop");
  return out(null, 0.1, "");
}

function newPlay(id, c0, L) {
  return {
    id, c0, los: L.los ?? 35, down: L.down || 1, togo: L.togo ?? 10, road: !!L.road,
    n: 0, ball: new Float32Array(ROOM * 4), // x, y, z, phase
    len: -1, seen: 0, airAt: -1, yacAt: -1, top: -1e9, back: false, endX: 26.67, endY: L.los ?? 35,
    early: null, outcome: null, told: false, live: false, tape: 0, fixed: false, blind: false, past: 0,
  };
}

export function createWatch() {
  // What the people read.
  const S = {
    clock: 0, jump: true, on: false, replay: false, phase: "presnap",
    ball: [26.67, 40, 1], focus: [26.67, 40, 1], los: 35,
    heed: 0,        // how closely the play is watched
    t: 0,           // seconds since the snap
    live: false, dead: false,
    // Reactions under way: which team (0 home, 1 away) came out ahead,
    // how big, and how long ago it began.
    early: { team: -1, size: 0, since: -1, fade: 1, ran: 0 }, late: { team: -1, size: 0, since: -1, fade: 1, ran: 0 }, id: 0,
    play: null, speed: 0, cam: null,
  };
  let play = null, count = 0, was = null, wasReplay = false, after = 0, still = 0, rate = 1, last = [0, 0, 0], t = 0, carry = 0, fresh = false;

  const begin = (L, at, live) => {
    play = S.play = newPlay(++count, S.clock - at, L);
    play.live = live;
    after = 0; carry = 0; t = at; fresh = true;
  };

  function record(at, b, ph) {
    const k = Math.floor(at * RATE);
    if (k >= ROOM || k < play.n) return;
    const B = play.ball;
    for (let i = play.n * 4; i <= k * 4; i += 4) { B[i] = b[0]; B[i + 1] = b[1]; B[i + 2] = b[2]; B[i + 3] = ph; }
    play.n = k + 1;
  }

  // Follows the story of the play as it is first seen.
  function follow(at, b, phase) {
    const p = play;
    if (at < p.seen - 0.05) return;
    p.seen = max(p.seen, at);
    record(at, b, PHASES[phase] || 1);
    if (phase === "air" && p.airAt < 0) p.airAt = at;
    if (phase === "yac" && p.yacAt < 0) { p.yacAt = at; p.top = b[1]; }
    p.endX = b[0]; p.endY = b[1];
    if (phase === "yac") {
      p.top = max(p.top, b[1]);
      if (p.airAt >= 0 && p.top - b[1] > 4) p.back = true;
    }
    const gain = b[1] - p.los, carried = phase === "yac" || (phase === "live" && gain > 3);
    if (!carried) return;
    if (p.back) {
      if (!p.early || p.early.side !== "D") p.early = { at, side: "D", size: 0.85 };
    } else if (!p.early && (gain > 17 || (b[1] > 94 && gain > 5))) p.early = { at, side: "O", size: 0.72 };
    else if (!p.early && p.down >= 3 && gain > p.togo + 3) p.early = { at, side: "O", size: 0.55 };
  }

  // The moment of the record at which the ball was where it is now.
  function find(b, ph, lo = 0, hi = play.n - 1, near = -1) {
    let best = -1, cost = 1e9;
    const B = play.ball;
    for (let i = max(0, lo); i <= min(play.n - 1, hi); i++) {
      const o = i * 4;
      let c = hypot(B[o] - b[0], B[o + 1] - b[1], (B[o + 2] - b[2]) * 0.5) + (B[o + 3] === ph ? 0 : 6);
      if (near >= 0) c += abs(i / RATE - near) * 0.15;
      else c += i * 1e-4;
      if (c < cost) { cost = c; best = i; }
    }
    return cost < 8 ? best / RATE : -1;
  }

  function settle(o, told) {
    if (!o) return;
    if (play.told && !told) return;
    const had = play.outcome;
    if (had && play.told === told && had.side === (o.side || null) && had.size === (o.size || 0) && had.kind === (o.kind || "")) return;
    play.outcome = { side: o.side || null, size: o.size || 0, kind: o.kind || "" };
    play.told = told;
    if (o.kind === "int" && o.side === "D") {
      play.back = true;
      if (play.yacAt >= 0 && (!play.early || play.early.side !== "D")) play.early = { at: max(play.yacAt + 0.25, min(t, play.yacAt + 0.4)), side: "D", size: 0.9 };
    }
  }

  // Whoever knows how it ends starts a moment early: a replay holds its
  // last frame only briefly.
  const lead = () => {
    const p = play, o = p.outcome;
    if (!o || p.len <= 0) return 0;
    let l = min(p.len * 0.4, o.size >= 0.7 ? 0.8 : 0.55);
    // Not long before the ball comes down, nor before a sack.
    if (p.yacAt >= 0) l = min(l, max(0.35, p.len - p.yacAt - 0.2));
    else if (p.airAt >= 0 || o.side === "D") l = min(l, 0.4);
    return l;
  };

  // Works out the reactions showing at `at` seconds into the play: one
  // that began while the ball was still moving, and one at the whistle.
  function mood(at, ahead) {
    const A = S.early, Z = S.late;
    A.team = Z.team = -1; A.size = Z.size = 0; A.since = Z.since = -1; A.fade = Z.fade = 1;
    const p = play;
    if (!p) return;
    S.id = p.id;
    const o = p.outcome, team = (side) => ((side === "O") !== p.road ? 0 : 1);
    let e = p.early;
    if (e && o && o.side !== e.side && (ahead || o.kind === "penalty")) e = null;
    if (e && at >= e.at) { A.team = team(e.side); A.size = ahead && o && o.kind === "int" ? max(e.size, 0.9) : e.size; A.since = at - e.at; A.ran = max(0, (p.len >= 0 ? min(at, p.len) : at) - e.at); }
    if (!o || p.len < 0) return;
    const from = p.len - (ahead ? lead() : 0);
    if (at < from) return;
    const real = !!o.side && o.size >= 0.2;
    if (A.team >= 0 && (!real || team(o.side) !== A.team)) A.fade = 1 - ease((at - from) / 1.0);
    if (real) { Z.team = team(o.side); Z.size = o.size; Z.since = at - from; }
  }

  // The ball as eyes follow it: a little behind, and smoothed.
  function focusFrom(at, b) {
    const p = play;
    if (!p || p.n < 2) { S.focus[0] = b[0]; S.focus[1] = b[1]; S.focus[2] = b[2]; S.speed = 0; return; }
    const k = min(p.n - 1, max(0, at * RATE - 2));
    let x = 0, y = 0, z = 0, wsum = 0;
    for (let i = 0; i < 8; i++) {
      const q = max(0, k - i), a = Math.floor(q), c = min(p.n - 1, a + 1), f = q - a, w = 8 - i, B = p.ball;
      x += (B[a * 4] + (B[c * 4] - B[a * 4]) * f) * w; y += (B[a * 4 + 1] + (B[c * 4 + 1] - B[a * 4 + 1]) * f) * w; z += (B[a * 4 + 2] + (B[c * 4 + 2] - B[a * 4 + 2]) * f) * w;
      wsum += w;
    }
    S.focus[0] = x / wsum; S.focus[1] = y / wsum; S.focus[2] = z / wsum;
    const i1 = Math.floor(k), i0 = max(0, i1 - 8);
    S.speed = i1 > i0 ? ((p.ball[i1 * 4 + 1] - p.ball[i0 * 4 + 1]) * RATE) / (i1 - i0) : 0;
  }

  function watch(L) {
    const dt = clamp(L.dt || 0, 0, 0.1), phase = L.phase || "presnap", rep = !!L.replay;
    let b = L.ball || S.ball;
    // A tape keeps an unthrown ball as (0, 0).
    const blank = rep && b[0] === 0 && b[1] === 0 && phase !== "air";
    if (blank) b = [S.ball[0] || 26.67, (L.los ?? S.los) - 5, 1];
    const given = Number.isFinite(L.t) ? max(0, L.t) : -1;
    const entered = rep && !wasReplay, left = !rep && wasReplay;
    let jump = !!L.cut || !S.on;
    fresh = false;
    S.on = true; S.replay = rep; S.phase = phase; S.cam = L.camera || null;
    S.ball[0] = b[0]; S.ball[1] = b[1]; S.ball[2] = b[2] ?? 1;
    const moved = blank ? 0 : hypot(b[0] - last[0], b[1] - last[1], (b[2] ?? 1) - last[2]);
    still = moved < 1e-4 ? still + dt : 0;
    last[0] = b[0]; last[1] = b[1]; last[2] = b[2] ?? 1;
    const told = L.outcome || L.won || null;

    if (!rep) {
      S.clock += dt;
      if (phase === "presnap") {
        play = S.play = null;
        S.los = L.los ?? S.los;
      } else if (running(phase)) {
        const again = !running(was) || left || (given >= 0 && given < t - 0.5);
        if (again) begin(L, max(0, given), true);
        t = given >= 0 ? given : t + (again ? 0 : dt);
        if (again) { S.los = play.los; }
        else if (given >= 0 && abs(S.clock - t - play.c0) > 0.25) play.c0 = S.clock - t;
        follow(t, S.ball, phase);
        if (L.outcome && (L.outcome.kind === "int" || L.outcome.kind === "penalty")) settle(L.outcome, true);
      } else {
        // Dead, live.
        if (!play) {
          if (L.won) { begin(L, max(0, given), false); play.blind = true; play.len = t; play.endX = b[0]; play.endY = b[1]; after = L.since || 0; }
        } else if (play.len < 0) {
          if (given >= 0) t = given;
          play.len = t; after = 0;
          if (running(was)) { play.endX = b[0]; play.endY = b[1]; }
        } else if (left) {
          // Back from a replay: a reaction long over stays over.
          after = max(play.past, was === "dead" ? after - lead() : 0, L.since || 0);
        } else after += dt;
        if (play) {
          if (L.won) settle(L.won, true);
          if (!left && was !== "dead" && L.since > after) after = L.since;
          play.past = after;
        }
      }
      if (play) {
        const at = play.len >= 0 ? play.len + after : t;
        S.t = at;
        mood(at, false);
        if (play.n > 1) focusFrom(at, S.ball);
        else ease2(dt, jump);
        S.heed = play.len < 0 ? 0.15 + 0.85 * ease(at / 0.5) : 1 - ease((after - 1.5) / 2.5);
      } else {
        S.t = 0; mood(0, false);
        ease2(dt, jump);
        S.heed = jump ? 0.15 : S.heed + (0.15 - S.heed) * (1 - exp(-dt * 3));
      }
    } else {
      // A replay of a play never seen live starts a record of its own.
      const other = play && entered && (phase === "presnap" || abs((L.los ?? play.los) - play.los) > 0.5);
      if (!play || other) { begin(L, max(0, given), false); S.los = play.los; }
      if (L.length > 0) {
        play.tape = L.length;
        // A tape that runs on past the whistle keeps its own whistle.
        if (play.len < 0) play.len = L.length;
      }
      // A play first seen after its whistle is learned from its replay.
      if (play.blind && running(phase)) { play.len = play.tape || -1; play.blind = false; play.fixed = false; }
      const dead = phase === "dead";
      const known = play.len;
      let step = dt;
      if (given >= 0) {
        if (abs(given - t) > 0.3 + dt) jump = true;
        step = max(0, given - t);
        t = given;
      } else if (jump || entered) {
        const guess = dead ? (known >= 0 ? known : t) : blank ? 0 : find(S.ball, PHASES[phase] || 1);
        t = guess >= 0 ? guess : entered && !dead ? 0 : t;
        still = 0; rate = 1;
      } else if (!dead) {
        // Without the play's clock, keep pace with the ball.
        const edge = was === "live" && phase === "air" ? play.airAt : running(was) && was !== "yac" && phase === "yac" ? play.yacAt : -1;
        if (edge >= 0 && play.live) { if (abs(edge - t) > 0.5) jump = true; t = edge; still = 0; }
        else if (play.live && moved > 1e-4 && play.n) {
          // Dragged further than the clock could have run.
          const o = min(play.n - 1, Math.round(t * RATE)) * 4, R = play.ball;
          if (hypot(R[o] - b[0], R[o + 1] - b[1]) > 8) { const hit = find(S.ball, PHASES[phase] || 1); if (hit >= 0) { t = hit; jump = true; } }
        }
        const k = Math.round(t * RATE);
        // Only a ball that was moving on from here can show a pause.
        const B = play.ball, i0 = min(play.n - 1, k + 1), i1 = min(play.n - 1, k + 6);
        const stirring = !blank && i1 > i0 && B[i0 * 4 + 3] === B[i1 * 4 + 3] && hypot(B[i1 * 4] - B[i0 * 4], B[i1 * 4 + 1] - B[i0 * 4 + 1], B[i1 * 4 + 2] - B[i0 * 4 + 2]) > 0.05;
        if (L.paused || (still > 0.12 && (stirring || (phase === "air" && !play.live)))) step = 0;
        else {
          step = dt * rate;
          if (moved > 1e-4 && play.live && dt > 0) {
            const hit = find(S.ball, PHASES[phase] || 1, k - 12, k + 16, t + step);
            if (hit >= 0) {
              const err = hit - (t + step);
              if (stirring) rate = clamp(rate + err * 0.6, 0.25, 1.5);
              step = clamp(step + err * 0.25, 0, dt * 2.5);
            }
          }
        }
        t += step;
        // Held inside the stretch of the record this phase covers.
        if (play.live) {
          const end = phase === "live" && play.airAt >= 0 ? play.airAt : phase !== "yac" && play.yacAt >= 0 ? play.yacAt : known;
          if (end >= 0) t = min(t, end);
        }
      }
      if (dead) {
        if (play.len < 0) play.len = t;
        else if (given < 0 && play.live && running(was) && play.len - t > 0.5) jump = true;
        else if (given >= 0 && !play.fixed && (t < play.len || !play.live || t - play.len < 0.3)) play.len = t;
        else if (given < 0 && !play.live && !play.fixed && running(was) && t > play.len) play.len = t;
        if (given >= 0) play.fixed = true;
        if ((play.n === 0 || !play.live) && !blank && play.seen <= t) { play.endX = b[0]; play.endY = b[1]; }
        if (entered && was === "dead" && !fresh) { carry = 1; after = play.past - lead(); }
        else if (jump || was !== "dead") { after = 0; carry = 0; }
        else if (!L.paused) after += dt;
        if (L.won && L.since > 0 && !carry && (given >= 0 || jump)) after = L.since;
      } else {
        after = 0; carry = 0;
        if (running(phase) && (!play.live || (!blank && t > play.seen + 0.2))) {
          if (!play.live && play.len >= 0 && t > play.len + 0.3 && !play.tape) { play.len = -1; play.fixed = false; }
          follow(t, S.ball, phase);
        }
      }
      if (told) settle(told, true);
      else if (dead && !play.told && !(blank && !play.live) && (play.n > 0 || b[1] > 99.5)) settle(guessOutcome(play), false);
      if (dead && given >= 0 && t > play.len + 0.05) after = max(after, t - play.len);
      const at = dead ? play.len + after : t;
      S.t = at;
      S.clock = play.c0 + at;
      if (blank && play.n) { const o = min(play.n - 1, max(0, Math.round(at * RATE))) * 4; for (let i = 0; i < 3; i++) S.ball[i] = play.ball[o + i]; }
      mood(at, true);
      if (play.n > 1 && at * RATE < play.n + RATE * 30 && (dead || at * RATE <= play.n + 4)) focusFrom(at, S.ball);
      else ease2(step, jump);
      S.heed = dead ? 1 - ease((after - 1.5) / 2.5) : phase === "presnap" ? 0.15 : 0.15 + 0.85 * ease(at / 0.5);
    }
    S.live = running(phase); S.dead = phase === "dead";
    S.jump = jump;
    was = phase; wasReplay = rep;
    return S;
  }
  function ease2(dt, jump) {
    const k = jump ? 1 : 1 - exp(-dt * 6);
    for (let i = 0; i < 3; i++) S.focus[i] += (S.ball[i] - S.focus[i]) * k;
    S.speed = 0;
  }

  return {
    state: S, watch,
    // The ball's spot before anything has been watched.
    seat(x, y) { S.ball[0] = S.focus[0] = x; S.ball[1] = S.focus[1] = y; S.los = y; },
  };
}
