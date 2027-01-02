// Draws the offense through the huddle and its break (huddle-break.js).
// The simulation keeps the real alignment; only the picture moves.
import { HUDDLE_BREAK_ON, plainSpot, plainPlace, createBreak, breakClock, stepBreak } from "./huddle-break.js";

// `before`: the element the dim over a cut goes under.
export function createHuddleWalk({ app, view, before, led = HUDDLE_BREAK_ON }) {
  const saved = [];
  let B = null, of = null, on = null, dip = null, shown = 0;

  function shade(k) {
    const v = Math.round(k * 100) / 100;
    if (v === shown) return;
    shown = v;
    if (!dip) {
      dip = document.createElement("div");
      dip.setAttribute("aria-hidden", "true");
      dip.dataset.huddleDip = "";
      dip.style.cssText = "position:absolute;inset:0;background:radial-gradient(ellipse at center, rgba(8,10,14,0.8) 30%, #080a0e 100%);pointer-events:none;";
      before.before(dip);
    }
    dip.style.opacity = String(v);
    dip.style.display = v > 0 ? "" : "none";
  }

  return {
    // What the renderer is told while they are placed.
    get now() { return on; },
    place(s, k) {
      const flow = app.flow;
      if (!led) {
        saved.length = 0;
        const jog = flow.plan.jog || 1;
        s.offense.forEach((p, i) => {
          saved.push(p.x, p.y, p.facing, p.vx, p.vy);
          plainPlace(p, i, k, jog, plainSpot(s, p));
        });
        return;
      }
      if (!B || B.of !== s.offense || of !== flow) {
        const half = Math.atan(Math.tan((32 * Math.PI) / 180) * (window.innerWidth / Math.max(1, window.innerHeight)));
        B = createBreak(s, flow.plan.jog0 || flow.plan.jog || 1, view.mode === "helmet", half);
        of = flow;
      }
      if (B.laid < 0) B.yaw = view.yaw;
      const t = breakClock(flow, B);
      // The walk's own length. The play clock still ends where it would.
      if (t >= 0 && flow.plan.jog && flow.plan.jog !== B.walk + B.owed) flow.plan = { ...flow.plan, jog0: B.jog, jog: B.walk + B.owed };
      if (view.mode === "helmet") B.look = view.yaw;
      if (stepBreak(B, t)) {
        view.snapped = true;
        app.cut = true;
        app.eye = app.head = null;
        app.qbHidden = false;
        app.eyeOff = null;
      }
      shade(B.dip);
      on = B;
      saved.length = 0;
      for (let i = 0; i < s.offense.length; i++) {
        const p = s.offense[i], m = B.men[i];
        saved.push(p.x, p.y, p.facing, p.vx, p.vy);
        p.x = m.x; p.y = m.y; p.facing = m.face; p.vx = m.vx; p.vy = m.vy;
      }
    },
    restore(s) {
      on = null;
      for (let i = 0; i < s.offense.length; i++) {
        const p = s.offense[i], j = i * 5;
        p.x = saved[j]; p.y = saved[j + 1]; p.facing = saved[j + 2]; p.vx = saved[j + 3]; p.vy = saved[j + 4];
      }
    },
    clear() { if (shown) shade(0); },
  };
}
