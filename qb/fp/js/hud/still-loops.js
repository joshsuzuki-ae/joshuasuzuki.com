// Holds the HUD's endless animations still while a menu hides them, and
// lets them go on when it closes. Nothing here runs per frame.

const endless = (a) => {
  const t = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : null;
  return !!t && t.iterations === Infinity;
};

const unseen = (el) => !!el && (typeof el.checkVisibility === "function" ? !el.checkVisibility({ visibilityProperty: true }) : false);

// `covered()` says whether a menu is over the game; `changed()` is told
// each time that may have changed.
export function createStillLoops({ stage, overlay, covered = () => !overlay.hidden, changed = null }) {
  if (!stage || typeof stage.getAnimations !== "function" || typeof MutationObserver !== "function") return { sync() {} };
  const held = new Set();
  let on = false;

  function hold() {
    for (const a of stage.getAnimations({ subtree: true })) {
      if (a.playState !== "running" || !endless(a) || !unseen(a.effect.target)) continue;
      a.pause();
      held.add(a);
    }
  }
  function release() {
    for (const a of held) if (a.playState === "paused") a.play();
    held.clear();
  }
  function sync() {
    if (changed) changed();
    settle();
  }
  function settle() {
    const now = !!covered();
    if (now) {
      if (!on) stage.addEventListener("animationstart", hold);
      on = true;
      hold();
    } else if (on) {
      on = false;
      stage.removeEventListener("animationstart", hold);
      release();
    }
  }

  const mo = new MutationObserver(sync);
  mo.observe(overlay, { attributes: true, attributeFilter: ["hidden"], childList: true });
  // The notice of a lost picture makes the stage inert.
  mo.observe(stage, { attributes: true, attributeFilter: ["inert"] });
  queueMicrotask(settle);
  return { sync };
}
