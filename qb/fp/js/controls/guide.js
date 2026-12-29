// The first-time guide: a few lessons over the first snaps, each taught by
// doing. It watches play and never touches it.
import { createSteps, guideGate, loadProgress, saveProgress, blankProgress, LESSONS } from "./guide-steps.js";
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

export function createGuide(ctx) {
  const win = typeof window !== "undefined" ? window : null;
  const gate = guideGate({ params: ctx.params, bench: ctx.bench, nav: win && win.navigator });
  const storage = win ? storageOf() : null;
  const kept = loadProgress(storage);
  const steps = createSteps({ progress: gate.fresh ? { ...blankProgress(), stick: kept.stick } : kept, enabled: gate.on, save: (p) => saveProgress(storage, p) });
  const reader = createReader(ctx);
  let ui = null;
  let drawn = "";
  let told = `${steps.status}|`;
  let seenKey = 0;
  let stickSeen = kept.stick;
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

  const option = () => {
    try {
      return ctx.controls && ctx.controls.get ? ctx.controls.get("touchStick") : undefined;
    } catch {
      return undefined;
    }
  };

  function read(dt) {
    const hud = ui.hud(dt);
    env.w = w;
    env.h = hgt;
    env.wide = hud.wide;
    env.labels = hud.labels;
    const opt = option();
    const there = !!hud.stick && opt !== false;
    if (there) stickSeen = true;
    env.stick = there;
    const o = reader.read(env);
    const s = ctx.app.state;
    // In play the stick has to be there by the time it is asked for.
    const due = s && s.phase === "live" && o.play && s.t >= o.play.setTime;
    o.stickMode = there || (opt === true && stickSeen && !due);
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
          ui.show(c, { done: v.done || 0, total: LESSONS.length, scene, cam: o.cam, targets });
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
