// Tells the renderer when First Person holds a still picture, so that it
// can let go of what only drawing needs (js/gameday/weight-rest.js):
// behind the menu, behind a pause, and on a replay pacing has brought to
// rest. Frames stepped by hand (qbFp.manual()) keep everything.

export const DWELL = 120; // ms a mouse stays on Play or Resume before drawing is readied

// host: { weight, app, clock, pacing, overlay, waiting() (a held game
//   about to show), lost(), win }
export function restPicture({ weight, app, clock, pacing, overlay, waiting, lost, win = window }) {
  weight.resting = () => {
    if (clock.manual || waiting() || lost()) return false;
    if (!app.state || app.paused) return true;
    if (pacing.still) return true;
    const lp = app.loopReplay;
    return lp && lp.paused && !app.replay && weight.lean && pacing.mode === "on" ? "soon" : false;
  };

  // A mouse coming to rest on the button that leads into the game has
  // drawing readied before the click.
  let over = null, timer = 0;
  const opts = { passive: true };
  const leave = () => { over = null; win.clearTimeout(timer); timer = 0; };
  overlay.addEventListener("pointermove", (e) => {
    const rest = weight.rest;
    if (!rest || !rest.resting || e.pointerType !== "mouse" || !(e.movementX || e.movementY)) return;
    const b = e.target && e.target.closest ? e.target.closest("[data-start]") : null;
    if (b === over) return;
    leave();
    if (!b || b.disabled) return;
    over = b;
    timer = win.setTimeout(() => { timer = 0; if (b.isConnected !== false && weight.rest) weight.rest.ahead(); }, DWELL);
  }, opts);
  overlay.addEventListener("pointerleave", leave, opts);
  overlay.addEventListener("pointerdown", () => { win.clearTimeout(timer); timer = 0; }, opts);
  // Gives the canvas back for good to whoever steps frames by hand.
  return () => { leave(); if (weight.rest) weight.rest.end(); };
}
