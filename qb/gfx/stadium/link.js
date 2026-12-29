// What render/world.js tells the stadium, the crowd and the sideline each
// frame, beyond the calls they have always had. Every hook here is
// optional on the parts.
import { CENTER_X } from "../render/shared.js";
import { wonBy } from "../../js/gameday/motion.js";
import { loadStadium } from "./load.js";

export { prepareStadium } from "./build.js";

// The renderer's shared assets with the stadium's own beside them.
export async function withStadium(assets, aniso) {
  const [a, stadium] = await Promise.all([assets, loadStadium(aniso)]);
  return { ...a, stadium };
}

// How a finished play went for the offense: `side` "O", "D" or null, and
// `size` 0..1.
export function outcomeOf(s) {
  const r = s && s.result;
  if (!r) return { side: null, size: 0, kind: "" };
  const won = s.byId ? wonBy(s) : null, kind = r.td ? "td" : r.kind || "";
  if (won) return { side: won, size: 1, kind };
  const yards = r.yards || 0;
  if (kind === "sack") return { side: "D", size: 0.7, kind };
  if (kind === "delay") return { side: null, size: 0, kind };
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
//   ball         [x, y, z] of the ball, or of the quarterback
//   los, down, togo
//   cheer        the crowd's cheer, as crowd.update() gets it
//   won          null while the play runs, else { side, size, kind, home }
//                where `home` is true when the home side came out ahead
//   since        seconds since the whistle
//   road, calm   the offense is visiting; the host asked for a calm crowd
//   camera, height   the camera drawn through and the picture's height
export function createLink(b, { calm = false } = {}) {
  const L = { now: 0, dt: 0, cut: true, replay: false, phase: "presnap", ball: [CENTER_X, 40, 1], los: 35, down: 1, togo: 10, cheer: 0, won: null, since: 0, road: !!b.theme.road, calm, camera: null, height: 720 };
  let seen = null, at = null;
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
      const q = s.ball && Number.isFinite(s.ball.x) && s.ball.y > -30 && s.ball.y < 130 && L.phase !== "presnap" ? s.ball : s.qb;
      if (q && Number.isFinite(q.x)) { L.ball[0] = q.x; L.ball[1] = q.y; L.ball[2] = q.z || 1; }
      const r = L.phase === "dead" ? s.result || null : null;
      if (r !== seen) {
        seen = r;
        L.since = 0;
        const o = r && outcomeOf(s);
        L.won = o ? { ...o, home: o.side ? (o.side === "O") !== L.road : null } : null;
      } else if (r) L.since = ctx && !L.replay && Number.isFinite(ctx.deadFor) ? ctx.deadFor : L.since + L.dt;
      b.stadium.watch?.(L);
      b.crowd.watch?.(L);
      b.sideline.watch?.(L);
    },
  };
}
