// Presses meant for the decision at the mesh that land just after the ball
// has gone to the back. Space, a click and a tap throw (or keep) one moment
// and skip the run the next, so for a short while they do neither. No DOM
// of its own: `watch` only listens for when a press came down.
import { GUARD, insideRect } from "./aim.js";

export const SKIP_GUARD = Object.freeze({
  // Seconds of the run film in which a press doesn't skip it. After an RPO
  // or an option the mesh ends before many players expect it, and a throw
  // already under way, or a second try after "Look at a receiver", comes
  // late. Nearly every such run lasts longer than this.
  read: 0.7,
  // After a called handoff there was nothing to decide: long enough for the
  // second half of a double click on Give, which "Skip the run" replaces.
  echo: 0.4,
});

export const TOO_LATE = "Too late, handed off.";

// How long presses rest on this film, in seconds. 0 for anything but a
// handoff's run: the tail of an incompletion skips at once.
export function skipGuardFor(s, film) {
  if (!s || !film || !s.drop || !s.run || !s.result || s.result.kind !== "run" || s.incompleteTail || !Number.isFinite(film.t)) return 0;
  if (s.drop.run) return SKIP_GUARD.echo;
  return s.drop.rpo || s.drop.option ? SKIP_GUARD.read : 0;
}

// Whether the mesh ran out on him, rather than his asking for the handoff.
export const meshRanOut = (s) => !!s && !!s.drop && !s.drop.run && !!(s.drop.rpo || s.drop.option) && s.handoffT >= s.drop.mesh && !(s.rpoRun && s.rpoRun.asked != null);

// `say(text)` shows the note.
export function createSkipGuard({ app, say = () => {} }) {
  const down = new Map(); // presses still down, by pointer
  let lifted = null; // the press being let go now
  let told = null; // the snap on which the note was shown
  let dock = null; // where the buttons stood during the mesh: { film, rects }
  let dockEl = null;

  const press = (ev) => ({ of: app.state, film: app.runFilm || null, at: app.runFilm ? app.runFilm.t : 0, x: ev.clientX, y: ev.clientY });

  function tell(s) {
    if (told === s || !meshRanOut(s)) return;
    told = s;
    say(TOO_LATE);
  }
  const onOldDock = (p, film) => !!p && !!dock && dock.film === film && dock.rects.some((r) => insideRect(r, p.x, p.y, GUARD.nearDock));

  function judge(p, quiet) {
    const s = app.state;
    const film = app.runFilm;
    const span = skipGuardFor(s, film);
    if (!span) return false;
    // A press that came down before this film began was never meant for it.
    const since = !p ? film.t : p.film === film ? p.at : -1;
    if (since >= span) return false;
    if (!quiet && !onOldDock(p, film)) tell(s);
    return true;
  }
  // The press let go just now, while the film hasn't moved on since.
  function take() {
    const p = lifted;
    lifted = null;
    return p && p.of === app.state && app.runFilm && p.up === app.runFilm.t ? p : null;
  }

  return {
    // Each is true when the press is dropped and the run plays on.
    // Space, Enter or a pad's A.
    key: () => judge(null, false),
    // A click on the field, which acts as it comes down.
    click: (ev) => judge(press(ev), false),
    // A thumb's tap on the field, which acts as it lifts.
    tap: () => judge(take(), false),
    // The "Skip the run" button.
    button: () => judge(take(), true),

    // The film has begun. `charging`: a throw was being held for.
    began(charging = false) {
      const s = app.state;
      const film = app.runFilm;
      dock = null;
      if (!skipGuardFor(s, film)) return;
      if (dockEl && dockEl.querySelectorAll) dock = { film, rects: [...dockEl.querySelectorAll("button")].map((b) => b.getBoundingClientRect()) };
      if (charging) tell(s);
    },

    // Hears presses ahead of the page, to know when each came down.
    watch(win, buttons = null) {
      dockEl = buttons;
      const on = (type, fn) => win.addEventListener(type, fn, { capture: true, passive: true });
      on("pointerdown", (ev) => {
        lifted = null;
        if (ev.button === 0 || ev.button === undefined) down.set(ev.pointerId, press(ev));
      });
      on("pointerup", (ev) => {
        const p = down.get(ev.pointerId);
        down.delete(ev.pointerId);
        lifted = p && app.runFilm ? { ...p, up: app.runFilm.t } : null;
      });
      on("pointercancel", (ev) => down.delete(ev.pointerId));
      on("keydown", () => (lifted = null));
      win.addEventListener("blur", () => {
        down.clear();
        lifted = null;
      });
    },
  };
}
