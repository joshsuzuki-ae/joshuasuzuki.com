// Real Daily snaps for the preview, kept in scripts/fixtures/first-snaps and
// each played the same way every time.
// `pick` is the receiver thrown to, "best" for the answer key's choice, or
// "hold" to keep the ball. `at` is when a named receiver is thrown to, in
// seconds after the snap; without it the answer key's time is used.
// All of them are shown in the first one's uniforms.
import { DT, command, step, createSnap, autoThrowType } from "../../qb/js/sim/engine.js";
import { KNOBS } from "../../qb/js/sim/knobs.js";
import { createGame, snapSetup } from "../../qb/js/sim/game.js";

export const PLAYS = [
  { id: "pass", label: "Pass", date: "2027-02-09", book: "reid", pick: "o_H", at: 2.65 },
  { id: "tackle", label: "Tackle", date: "2027-01-22", book: "mccarthy", pick: "o_X", at: 2.4 },
  { id: "sack", label: "Sack", date: "2027-01-12", book: "reid", pick: "hold" },
  { id: "deep", label: "Deep ball", date: "2027-02-04", book: "reid", pick: "o_Y", at: 2.8 },
  { id: "pick", label: "Interception", date: "2027-01-14", book: "shanahan", pick: "o_Z", at: 3.4 },
];

const PHASES = ["live", "air", "yac", "dead"];

const days = new Map();
export function loadDay(date) {
  if (!days.has(date)) {
    const got = fetch(new URL(`../fixtures/first-snaps/${date}.json`, import.meta.url)).then((r) => {
      if (!r.ok) throw new Error(`could not load ${date}: ${r.status}`);
      return r.json();
    });
    got.catch(() => days.delete(date));
    days.set(date, got);
  }
  return days.get(date);
}

// A finished play in a few words.
export function outcome(r) {
  if (!r) return "";
  const yd = Math.round(r.yards || 0);
  if (r.kind === "int") return "Intercepted";
  if (r.kind === "sack") return `Sacked for ${-yd}`;
  if (r.td) return `Touchdown, ${yd} yards`;
  return r.kind === "complete" ? `Caught, tackled after ${yd} yards` : "Incomplete";
}

function choose(a = {}, pick = "best") {
  const rs = (a.reads || []).filter((r) => /^o_/.test(r.id) && Number.isFinite(r.idealT));
  if (!rs.length || pick === "hold") return null;
  const by = (f) => [...rs].sort((x, y) => f(y) - f(x))[0];
  let r = rs.find((q) => q.id === a.bestId) || rs[0];
  if (pick === "deep") r = by((q) => q.air || 0);
  else if (pick === "short") r = by((q) => -(q.air || 0));
  else if (pick === "risky") r = by((q) => (q.int || 0) * 3 - (q.comp || 0));
  else r = rs.find((q) => q.id === pick) || r;
  return { id: r.id, t: r.idealT };
}

// One run of a snap, taped step by step in the layout the replay reads.
export function createPlay(day, { book, pick, at, pre = 2 }) {
  const b = day.books[book], game = createGame("daily", KNOBS, { dateKey: day.date, prebuilt: b, playbook: book });
  const sc = b.scenarios[0], plan = Number.isFinite(at) && /^o_/.test(pick) ? { id: pick, t: at } : choose(sc.analysis, pick);
  const s = createSnap({ ...snapSetup(game, sc), playClock: 20 });
  s.analysis = sc.analysis;
  command(s, { type: "set" });
  const all = [...s.offense, ...s.defense], o = all.length * 7, frames = [];
  let wait = 0, thrown = !plan, steps = 0;
  return {
    state: s, game, scenario: sc, plan, frames, book,
    get steps() { return steps; },
    get over() { return s.phase === "dead"; },
    tick() {
      if (s.phase === "dead") return;
      steps++;
      if (s.phase === "presnap") {
        const w = wait;
        wait += DT;
        if (wait > 12) command(s, { type: "snap" });
        else if (wait >= pre && Math.floor((wait - pre) / 0.45) !== Math.floor((w - pre) / 0.45)) command(s, { type: "hut" });
      } else if (!thrown && s.phase === "live" && s.t >= plan.t - 1e-6) {
        thrown = true;
        command(s, { type: "throw", id: plan.id, throwType: autoThrowType(s, s.byId[plan.id]) });
      }
      step(s, DT);
      if (s.phase === "presnap") return;
      const f = new Float32Array(o + 5), ball = s.ball;
      all.forEach((p, i) => f.set([p.x, p.y, p.facing, p.vx, p.vy, p.down > 0 ? p.down : 0, -1], i * 7));
      f.set([ball.x ?? 0, ball.y ?? 0, ball.z ?? 0, ball.state === "air" ? 1 : 0, PHASES.indexOf(s.phase)], o);
      frames.push(f);
    },
    // Plays on until `done(s)`; throws when the play ends first.
    until(done, what = "that moment") {
      for (let n = 0; !done(s); n++) {
        if (s.phase === "dead" || n >= 2400) throw new Error(`the play never reached ${what} (${s.phase} at ${s.t.toFixed(2)} s${s.result ? `, ${s.result.kind}` : ""})`);
        this.tick();
      }
      return this;
    },
    finish() { for (let n = 0; s.phase !== "dead" && n < 2400; n++) this.tick(); return this; },
    show(i) {
      const f = frames[i];
      all.forEach((p, j) => { const k = j * 7; p.x = f[k]; p.y = f[k + 1]; p.facing = f[k + 2]; p.vx = f[k + 3]; p.vy = f[k + 4]; p.down = f[k + 5]; });
      s.ball.x = f[o]; s.ball.y = f[o + 1]; s.ball.z = f[o + 2]; s._replayBallAir = f[o + 3] === 1;
    },
  };
}
