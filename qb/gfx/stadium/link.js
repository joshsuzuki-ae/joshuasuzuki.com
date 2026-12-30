// What render/world.js tells the stadium, the crowd and the sideline each
// frame, beyond the calls they have always had. Every hook here is
// optional on the parts.
import { CENTER_X } from "../render/shared.js";
import { calledBack, flagCall } from "../../js/gameday/screen-picture.js";
import { wonBy } from "../../js/gameday/motion.js";
import { loadStadium } from "./load.js";
import { prepareStadium as prepareGeometry } from "./build.js";

// Gets the stadium's lettering and geometry ready ahead of createStadium(),
// and notes on `assets` what createStadium() should know of it.
export async function prepareStadium(theme, assets, aniso) {
  const [stadium] = await Promise.all([loadStadium(aniso), prepareGeometry(theme)]);
  if (assets) assets.stadium = stadium;
}

// How a finished play went for the offense: `side` "O", "D" or null, and
// `size` 0..1.
export function outcomeOf(s) {
  const r = s && s.result;
  if (!r) return { side: null, size: 0, kind: "" };
  const won = s.byId ? wonBy(s) : null, kind = r.td ? "td" : r.kind || "";
  if (won) return { side: won, size: 1, kind };
  if (r.td && (r.kind === "complete" || r.kind === "run" || r.kind === "scramble") && !r.turnover) return { side: "O", size: 1, kind };
  const yards = r.yards || 0;
  if (kind === "sack") return { side: "D", size: 0.7, kind };
  if (kind === "delay") return { side: null, size: 0, kind };
  if (calledBack(r)) return { side: "D", size: 0.5, kind };
  const made = yards >= (s.togo || 10);
  if (yards >= 20) return { side: "O", size: 0.75, kind };
  if (made) return { side: "O", size: (s.down || 1) >= 3 ? 0.6 : 0.4, kind };
  if ((s.down || 1) >= 3 && (kind === "incomplete" || yards < 3)) return { side: "D", size: 0.45, kind };
  return { side: null, size: 0.1, kind };
}

// One object per built world, filled in place each frame:
//   now, dt      seconds; dt is 0 on a cut and never over 0.1
//   cut, replay  a jump in time or camera; a replay is showing
//   phase        "presnap" | "live" | "air" | "yac" | "dead"
//   ball         [x, y, z] of the ball, or of whoever holds it
//   los, down, togo
//   cheer        the crowd's cheer, as crowd.update() gets it
//   won          null while the play runs, else { side, size, kind, home }
//                where `home` is true when the home side came out ahead
//   since        seconds since the whistle
//   road, calm   the offense is visiting; the host asked for a calm crowd
//   camera, height   the camera drawn through and the picture's height
//   t            seconds since the snap, the same live and in a replay
//   paused       a replay is held still
//   length       seconds of the replay's tape, or 0 when unknown
//   outcome      as `won`, but known ahead in a replay that kept its
//                result, and from the catch on for an interception. A
//                replay state that clears `result` may keep it aside as
//                `keptResult`, with the carrier as `keptCarrier`.
export function createLink(b, { calm = false } = {}) {
  const L = { now: 0, dt: 0, cut: true, replay: false, phase: "presnap", ball: [CENTER_X, 40, 1], los: 35, down: 1, togo: 10, cheer: 0, won: null, since: 0, road: !!b.theme.road, calm, camera: null, height: 720,
    t: 0, paused: false, length: 0, outcome: null };
  let seen = null, at = null, known = null, ahead = null, knownTd = false, seenTd = false;
  const tell = (o) => ({ ...o, home: o.side ? (o.side === "O") !== L.road : null });
  const picked = tell({ side: "D", size: 1, kind: "int" });
  const flagged = tell({ side: null, size: 0, kind: "penalty" });
  return {
    state: L,
    quality(level) { for (const p of [b.stadium, b.crowd, b.sideline]) p.quality?.(level); },
    frame(frame, camera, { now, cheer, core, height }) {
      const ctx = core && core.ctx, s = (core && core.play) || frame.state || {};
      L.cut = !!frame.cut || at === null || !!(core && core.rewound);
      L.dt = L.cut ? 0 : Math.min(0.1, Math.max(0, now - at));
      at = L.now = now;
      L.replay = !!(frame.replay || frame.tape || frame.contactReplay || (ctx && ctx.replay));
      L.phase = s.phase || "presnap";
      L.los = s.los ?? L.los; L.down = s.down || 1; L.togo = s.togo ?? 10;
      L.cheer = cheer; L.camera = camera; L.height = height || L.height;
      // The simulation moves `s.ball` only while it flies.
      const ball = s.ball, man = (core && core.holder) || s.qb;
      const held = ball && (ball.state === "held" || ball.state === "carried") && man;
      const q = ball && !held && Number.isFinite(ball.x) && ball.y > -30 && ball.y < 130 && L.phase !== "presnap" ? ball : man;
      if (q && Number.isFinite(q.x)) { L.ball[0] = q.x; L.ball[1] = q.y; L.ball[2] = q.z || 1; }
      const tape = frame.tape, dead = L.phase === "dead";
      L.t = L.phase === "presnap" ? 0 : tape ? tape.t : (s.t || 0) + (dead ? 0 : frame.lead || 0);
      L.paused = !!tape && !!(tape.paused ?? (tape.holding && !dead));
      L.length = (tape && tape.duration) || 0;
      const kept = L.replay && !s.result && s.keptResult && typeof s.keptResult === "object" ? s.keptResult : null;
      const res = kept || ((L.replay || dead) && s.result ? s.result : null);
      // The game may mark a touchdown on a result already read.
      const td = !!(res && res.td);
      if (res !== known || td !== knownTd) {
        known = res; knownTd = td;
        // `s` may inherit its fields, so it is not spread.
        ahead = res && tell(outcomeOf(kept ? Object.assign(Object.create(s), { result: kept, carrier: s.keptCarrier ?? s.carrier }) : s));
      }
      L.outcome = ahead || (L.phase === "yac" && s.catchKind === "int" ? picked : L.phase === "yac" && flagCall(s) ? flagged : null);
      const r = L.phase === "dead" ? s.result || null : null;
      const scored = !!(r && r.td);
      if (r !== seen || scored !== seenTd) {
        if (r !== seen) L.since = 0;
        seen = r; seenTd = scored;
        const o = r && outcomeOf(s);
        L.won = o ? { ...o, home: o.side ? (o.side === "O") !== L.road : null } : null;
      } else if (r) L.since = ctx && !L.replay && Number.isFinite(ctx.deadFor) ? ctx.deadFor : L.since + L.dt;
      if (r && frame.contactReplay && Number.isFinite(frame.deadFor)) L.since = frame.deadFor;
      b.stadium.watch?.(L);
      b.crowd.watch?.(L);
      b.sideline.watch?.(L);
    },
  };
}
