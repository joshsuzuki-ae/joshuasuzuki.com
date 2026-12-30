// The first-time guide: a few lessons over the first snaps, each taught by
// doing. It watches play and never touches it.
import { createSteps, guideGate, loadProgress, saveProgress, playedBefore, blankProgress, LESSONS } from "./guide-steps.js";
import { createReader } from "./guide-read.js";
import { copyFor, copyKey } from "./guide-copy.js";
import { createGuideView } from "./guide-view.js";

function storageOf() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function sound(cue) {
  if (typeof CustomEvent === "function") window.dispatchEvent(new CustomEvent("fp-audio-cue", { detail: { cue } }));
}

const typing = (el) => !!el && (el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el.tagName === "INPUT" && el.type !== "range"));

// The older controls sheet puts the button that starts the guide under its
// list. Beside Done it is in view however long the list.
export function seatReplay(overlay) {
  const btn = overlay.querySelector(".tv-sheet > .fp-guide-replay");
  const sheet = btn && btn.parentElement;
  const done = sheet && sheet.querySelector("header > .tv-done");
  if (!done) return false;
  btn.classList.remove("btn");
  done.before(btn);
  sheet.dispatchEvent(new Event("scroll")); // (so the sheet measures itself again)
  return true;
}

export function createGuide(ctx) {
  const win = typeof window !== "undefined" ? window : null;
  const gate = guideGate({ params: ctx.params, bench: ctx.bench, nav: win && win.navigator });
  const storage = win ? storageOf() : null;
  const progress = gate.fresh ? blankProgress() : loadProgress(storage);
  if (!gate.fresh && ctx.prefs && ctx.prefs.sidewaysShown === true) progress.sideways = true;
  const steps = createSteps({ progress, enabled: gate.on, returning: !gate.fresh && playedBefore(ctx.prefs), save: (p) => saveProgress(storage, p) });
  const reader = createReader(ctx);
  if (win && win.MutationObserver && ctx.overlay && !ctx.bench) {
    new win.MutationObserver(() => seatReplay(ctx.overlay)).observe(ctx.overlay, { childList: true, subtree: true });
  }
  let ui = null;
  let drawn = "";
  let told = `${steps.status}|`;
  let seenKey = 0;
  let greeted = false;
  let chimed = "";
  let broken = false;
  let w = win ? win.innerWidth : 16;
  let hgt = win ? win.innerHeight : 9;
  const env = { w, h: hgt, stick: false, wide: false, labels: null };

  const tell = () => {
    const now = `${steps.status}|${steps.step || ""}`;
    if (now === told) return;
    told = now;
    if (ctx.changed) ctx.changed();
  };

  function read(dt) {
    const hud = ui.hud(dt);
    env.w = w;
    env.h = hgt;
    env.wide = hud.wide;
    env.labels = hud.labels;
    // The stick only shows in play, so before the snap its setting says whether it will.
    const s = ctx.app.state;
    const wanted = !!hud.stick && !!ctx.controls && ctx.controls.get("touchStick") === true;
    const due = !!s && s.phase === "live" && !!s.drop && s.t >= s.drop.setTime;
    env.stick = wanted && (hud.stick === "shown" || !due);
    const o = reader.read(env);
    o.stickMode = env.stick;
    return o;
  }

  function mount() {
    if (ui || !win || !ctx.stage) return;
    ui = createGuideView({ stage: ctx.stage, onSkip: () => skip(), scale: () => (ctx.hudScale ? ctx.hudScale() : 1) });
    win.addEventListener("resize", () => {
      w = win.innerWidth;
      hgt = win.innerHeight;
      ui.reset();
    });
    // Backspace is no key of the game's. Every other key passes untouched.
    win.addEventListener("keydown", (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || typing(ev.target)) return;
      if (ev.code === "Backspace" || ev.key === "Backspace") {
        if (!ev.repeat && steps.running && ctx.app.state && !(ctx.held && ctx.held())) {
          ev.preventDefault();
          skip();
        }
      } else if (ev.code === "Space" || ev.code === "Enter") reader.pressed();
    });
    win.addEventListener("pointerdown", (ev) => {
      if (!ui.card.contains(ev.target)) reader.pressed();
    }, { passive: true, capture: true });
  }

  function hide() {
    drawn = "";
    if (ui) ui.hide();
  }

  function skip() {
    if (!steps.skip()) return;
    hide();
    sound("close");
    tell();
  }

  function tick(dt) {
    if (steps.idle || broken) return;
    // Lessons over: only an upright phone has anything left to hear.
    if (steps.resting && !ctx.app.touch) return;
    mount();
    if (!ui) return;
    const o = read(dt);
    if (o.key !== seenKey) {
      seenKey = o.key;
      ui.reset();
    }
    const v = steps.tick(o, dt);
    if (!v) hide();
    else {
      const targets = ctx.app.visibleTargets;
      const k = `${copyKey(v, o)}|${v.done}|${o.key}`;
      if (k !== drawn) {
        const c = copyFor(v, o);
        drawn = k;
        if (c) {
          const scene = o.phase === "post" ? "post" : c.live ? "live" : "pre";
          ui.show(c, { done: v.done || 0, total: LESSONS.length, scene, part: o.phase, cam: o.cam, targets });
          const chime = `${o.key}:${c.id}`;
          if (c.mode === "ok" && !c.live && chime !== chimed) {
            chimed = chime;
            sound("select");
          }
          else if (c.mode === "card" && !greeted) {
            greeted = true;
            sound("notify");
          }
        } else ui.hide();
      }
      ui.frame(dt, { meter: v.meter, targets });
    }
    tell();
  }

  // A fault in the guide must never stop the game.
  const guard = (fn) => (...a) => {
    try {
      return fn(...a);
    } catch (err) {
      if (!broken) console.warn("guide stopped", err);
      broken = true;
      hide();
      return undefined;
    }
  };

  return {
    get status() {
      return steps.status;
    },
    get step() {
      return broken ? null : steps.step;
    },
    // True while the guide stands in for the old one-line hints.
    get owns() {
      return steps.owns && !broken;
    },
    tick: guard(tick),
    note: guard((kind, detail) => {
      if (!steps.running || !ui || broken) return;
      const o = read(0);
      // Only a throw the engine took counts.
      if (kind === "throw" && !o.thrown && o.phase === "live") return;
      steps.note(kind, detail, o);
    }),
    replay() {
      if (ctx.bench || !win) return false;
      broken = false;
      greeted = false;
      chimed = "";
      mount();
      hide();
      if (ui) ui.reset();
      steps.replay(ui ? read(0) : null);
      tell();
      return true;
    },
    skip,
  };
}
