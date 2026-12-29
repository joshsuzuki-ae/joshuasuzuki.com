// Plays a recorded Daily snap the same way every time, for the viewer and
// the measurements. A script is { date, book, pick, pre, los }.
import { DT, command, step, createSnap, autoThrowType } from "../../../js/sim/engine.js";
import { KNOBS } from "../../../js/sim/knobs.js";
import { createGame, snapSetup } from "../../../js/sim/game.js";
import { createRunFilm } from "../../../js/sim/run-film.js";

export const PHASES = ["live", "air", "yac", "dead"];

// Which read to throw and when.
export function choose(analysis, pick = "best") {
  const rs = (analysis.reads || []).filter((r) => /^o_/.test(r.id) && Number.isFinite(r.idealT));
  if (!rs.length) return null;
  const by = (f) => [...rs].sort((a, b) => f(b) - f(a))[0];
  let r = rs.find((q) => q.id === analysis.bestId) || rs[0];
  let late = 0;
  if (pick === "hold") return null;
  if (pick === "away") return { away: true, t: Math.max(0.8, Math.min(2.2, (Number.isFinite(analysis.sackT) ? analysis.sackT : 4) - 0.4)) };
  if (pick === "deep") r = by((q) => q.air || 0);
  if (pick === "short") r = by((q) => -(q.air || 0));
  if (pick === "risky") r = by((q) => (q.int || 0) * 3 - (q.comp || 0));
  if (pick === "late") late = 0.7;
  return { id: r.id, t: r.idealT + late };
}

// The mix used for scoring: mostly good reads, with deep, risky, late,
// held and thrown-away balls for coverage.
export const MIX = ["best", "best", "deep", "best", "hold", "risky", "late", "short", "best", "away", "deep", "hold"];

export function createDriver(day, script = {}) {
  const BOOK = script.book || "reid";
  const book = day.books[BOOK];
  const game = createGame("daily", KNOBS, { dateKey: day.date, prebuilt: book, playbook: BOOK });
  let sc = book.scenarios[0];
  const plan = choose(sc.analysis || {}, script.pick);
  if (script.los) sc = { ...sc, los: script.los, togo: Math.min(sc.togo, 100 - script.los) };
  const s = createSnap({ ...snapSetup(game, sc), playClock: 20 });
  s.analysis = sc.analysis;
  command(s, { type: "set" });
  const frames = [];
  const pre = script.pre ?? 1.5;
  let wait = 0, done = !plan, film = null, filmed = false, steps = 0;

  function record() {
    const all = [...s.offense, ...s.defense];
    const f = new Float32Array(all.length * 7 + 5);
    all.forEach((p, i) => { f.set([p.x, p.y, p.facing, p.vx, p.vy, p.down > 0 ? p.down : 0, -1], i * 7); });
    const b = s.ball;
    f.set([b.x ?? 0, b.y ?? 0, b.z ?? 0, b.state === "air" ? 1 : 0, PHASES.indexOf(s.phase)], all.length * 7);
    frames.push(f);
  }

  return {
    state: s, game, scenario: sc, book: BOOK, plan, frames, script,
    get steps() { return steps; },
    get over() { return s.phase === "dead"; },
    get filmed() { return !!film; },
    tick() {
      if (film) { if (s.phase !== "dead") { film.step(DT); record(); steps++; } return; }
      if (s.phase === "dead") return;
      steps++;
      if (s.phase === "presnap") {
        const b = wait;
        wait += DT;
        if (wait > 12) command(s, { type: "snap" });
        else if (wait >= pre && Math.floor((wait - pre) / 0.45) !== Math.floor((b - pre) / 0.45)) command(s, { type: "hut" });
      } else if (!done && s.phase === "live" && s.t >= plan.t - 1e-6) {
        if (plan.away) done = command(s, { type: "throwAway" });
        else if (s.byId[plan.id]) { done = true; command(s, { type: "throw", id: plan.id, throwType: autoThrowType(s, s.byId[plan.id]) }); }
      }
      step(s, DT);
      if (s.phase === "dead" && s.result && s.result.kind === "run" && s.run && !filmed) {
        filmed = true;
        s.runAwaitingFilm = false;
        film = createRunFilm(s);
        return;
      }
      if (s.phase !== "presnap") record();
    },
    // Puts a recorded step back on the players, as snap-flow's tape does.
    show(i) {
      const f = frames[i], all = [...s.offense, ...s.defense], o = all.length * 7;
      all.forEach((p, j) => { const k = j * 7; p.x = f[k]; p.y = f[k + 1]; p.facing = f[k + 2]; p.vx = f[k + 3]; p.vy = f[k + 4]; p.down = f[k + 5]; });
      s.ball.x = f[o]; s.ball.y = f[o + 1]; s.ball.z = f[o + 2]; s._replayBallAir = f[o + 3] === 1;
    },
    run(each) {
      let n = 0;
      while (s.phase !== "dead" && n++ < 60 * 40) { this.tick(); if (each) each(s); }
      return this;
    },
  };
}
