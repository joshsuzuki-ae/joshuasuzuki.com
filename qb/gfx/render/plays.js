// Real Daily snaps for the preview, each played the same way every time.
// `pick` chooses the throw from the snap's own answer key; "hold" keeps
// the ball. All of them are shown in the first one's uniforms.
import { DT, command, step, createSnap, autoThrowType } from "../../js/sim/engine.js";
import { KNOBS } from "../../js/sim/knobs.js";
import { createGame, snapSetup } from "../../js/sim/game.js";

export const PLAYS = [
  { id: "pass", label: "Pass", date: "2027-01-12", book: "reid", pick: "best" },
];

const PHASES = ["live", "air", "yac", "dead"];

export async function loadDay(date) {
  return (await fetch(new URL(`../../data/first-snaps/${date}.json`, import.meta.url))).json();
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
export function createPlay(day, { book, pick, pre = 2 }) {
  const b = day.books[book], game = createGame("daily", KNOBS, { dateKey: day.date, prebuilt: b, playbook: book });
  const sc = b.scenarios[0], plan = choose(sc.analysis, pick);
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
    finish() { for (let n = 0; s.phase !== "dead" && n < 2400; n++) this.tick(); return this; },
    show(i) {
      const f = frames[i];
      all.forEach((p, j) => { const k = j * 7; p.x = f[k]; p.y = f[k + 1]; p.facing = f[k + 2]; p.vx = f[k + 3]; p.vy = f[k + 4]; p.down = f[k + 5]; });
      s.ball.x = f[o]; s.ball.y = f[o + 1]; s.ball.z = f[o + 2]; s._replayBallAir = f[o + 3] === 1;
    },
  };
}
