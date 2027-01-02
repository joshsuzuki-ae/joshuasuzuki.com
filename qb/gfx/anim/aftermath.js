// The seconds after the whistle as First Person's replay shows them.
// The page (qb/fp/js/motion/aftermath.js) reaches this as `core.aftermath`
// and tells it, through `tell(news)`, where its replay stands.
//
// While the replay rests on its last frame, the finished play is drawn as
// live play past the whistle, on a copy of the state whose result is new,
// so that everyone starts the aftermath afresh. Contact plays back the
// fall it recorded, recording on ahead as needed. Until a page tells it
// something, every frame passes through untouched.
import { whoFalls } from "../../js/gameday/motion.js";
import { asPlayed } from "../../js/gameday/screen-picture.js";
import { drawnEarly, fallersOf } from "./layers/takedown/early.js";
import { keepFrames } from "./layers/takedown/frames.js";
import { runsOn, setRunOn } from "./aftermath-run.js";

// Seconds of aftermath worth holding the replay for.
export const LENGTH = 1.4;
const MOST = 0.1; // the longest step driver.js takes

// Whether this finished play ends with a man brought down.
export function falls(s) {
  const r = s && asPlayed(s.result);
  if (!r || s.phase !== "dead" || r.fumble || r.td || s.incompleteTail || !s.byId || !s.qb || !s.offense || !s.defense) return false;
  // A return after an interception, where the struggle brought him down.
  if (r.kind === "int") return !r.oob && !r.pick6 && drawnEarly(s);
  return whoFalls(s).size === 2;
}

const taken = (f) => f.fallers !== undefined || f.contactReplay !== undefined || f.deadFor !== undefined;

export function createAftermath(core) {
  const kept = { state: null, id: 0, dt: 0, last: 0, onward: false, rolled: false };
  let news = null, run = null, clock = null, armed = null, slotWas = null;
  let live = null; // { of, s, at }: when the live aftermath of a play began
  // However the time after the whistle is shown, the man who made the
  // tackle is the one down with the carrier.
  if (core.driver && core.driver.setFallers) core.driver.setFallers((s, set) => (core.contact ? fallersOf(s, set) : set));

  function arm(s) {
    const slot = core.contact || null;
    if (armed === s.offense && slotWas === slot) return;
    armed = s.offense; slotWas = slot;
    if (slot && slot.paceFall) try { slot.paceFall(s); } catch (err) { console.warn("[anim] could not keep the fall:", err); }
  }

  return {
    // Before each frame the page draws. `core` is the one this belongs to.
    //   news: { state, id, dt, last }  show the aftermath of `state`; `id`
    //         names this showing, `dt` is seconds of it since the last
    //         frame, `last` the tape's last step.
    //         { state, keep: true }    only keep its fall for later.
    //         `frames` on either: the play's recorded steps.
    //         null                     show the tape.
    // Returns the seconds of aftermath there are to show, or 0.
    tell(n) {
      news = null; kept.state = null;
      const s = n && n.state;
      if (s && !falls(s)) {
        // Nobody brought down: only played on off the end of the tape.
        const len = runsOn(s);
        if (!len) return 0;
        armed ||= s.offense;
        if (n.keep) return len;
        if (!n.rolled) return 0;
        news = Object.assign(kept, { state: s, id: n.id, dt: n.dt, last: n.last, onward: false, rolled: true });
        return len;
      }
      if (!s) return 0;
      if (n.frames) keepFrames(s, n.frames);
      arm(s);
      if (n.keep) return LENGTH;
      news = Object.assign(kept, { state: s, id: n.id, dt: n.dt, last: n.last, onward: !!n.onward, rolled: false });
      // Carrying straight on from the live picture, only what is left.
      if (n.onward && live && live.of === s.offense && clock !== null) return Math.max(0.01, LENGTH - (clock - live.at));
      return LENGTH;
    },
    // Whether `s.tackle` is drawn going down before the whistle.
    drawnEarly: (s) => !!core.contact && drawnEarly(s),
    // Seconds into the aftermath on screen, or -1.
    get shown() { return run ? run.t : -1; },
    // Every frame core.update() is given, held ones too. Returns the frame
    // to animate, which may be a changed copy of `f`.
    frame(f) {
      if (!armed) return f;
      const n = news, s = f.state, now = f.now || 0;
      const fits = n && s && s.offense === n.state.offense && f.replay && f.tape && f.tape.step === n.last && f.tape.holding &&
        !taken(f) && (f.eyes === undefined || f.eyes === null) && !f.vision && !f.hide && !f.coach;
      if (!fits) {
        const was = run;
        run = null; clock = now;
        if (s && !f.replay && !f.tape && s.phase === "dead" && !taken(f)) {
          if (!live || live.of !== s.offense || live.s !== s) live = { of: s.offense, s, at: now, down: s.down, togo: s.togo, los: s.los };
          else { live.down = s.down; live.togo = s.togo; live.los = s.los; }
        }
        else live = null;
        return was && !f.cut ? { ...f, cut: true } : f;
      }
      const step = Math.min(MOST, Math.max(0, n.dt || 0));
      n.dt = 0;
      if (!run || run.id !== n.id) {
        const of = n.state;
        // Straight on from the live picture with no cut: carry on from there,
        // with contact still recording live.
        const on = n.onward && !f.cut && live && live.of === of.offense && clock !== null;
        // A situation draws the dead ball through a copy of the state.
        run = on
          ? { id: n.id, on: true, state: live.s === of ? of : { ...of, down: live.down, togo: live.togo, los: live.los }, fallers: whoFalls(of), t: clock - live.at, now: clock }
          : { id: n.id, state: { ...of, result: { ...of.result } }, fallers: whoFalls(of), t: 0, now: clock === null ? now : clock };
        live = null;
        // The tape's last step has already carried everyone to the whistle.
        if (n.rolled) setRunOn(run.state, f.cut ? 0 : step);
        if (on || !f.cut) { run.t += step; run.now += step; }
      } else { run.t += step; run.now += step; }
      clock = run.now;
      // Coming off the tape, bodies are eased across as into the broadcast
      // ending: a detour round the quarterback ends here at once.
      return { ...f, state: run.state, replay: false, tape: null, lead: 0, now: run.now, contactReplay: !run.on, fallers: run.fallers, deadFor: run.t, pacedFall: true, handover: !run.on };
    },
  };
}
