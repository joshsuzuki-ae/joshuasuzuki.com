// The first-time guide: a few lessons over the first snaps, each taught by
// doing. It watches play and never touches it.
import { createSteps, createBackGuard, guideGate, loadProgress, saveProgress, playedBefore, blankProgress, LESSONS, TUNING } from "./guide-steps.js";
import { createReader } from "./guide-read.js";
import { copyFor, copyKey, namedAct } from "./guide-copy.js";
import { createGuideView, addIcons } from "./guide-view.js";
import { createTips } from "./guide-tips.js";
import { ICONS as TIP_ICONS } from "./guide-kit.js";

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

const HUSHED = Object.freeze({ id: "wait", mode: "note" }); // keeps tips back while a lesson waits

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
  // Further tips are for players who came in through the guide.
  const asked = (ctx.params && ctx.params.get && ctx.params.get("tips")) || "";
  const tips = createTips({ ctx, storage, fresh: gate.fresh, only: asked === "0" || asked === "off" ? "" : asked, allowed: gate.on && progress.status !== "skipped" && !(progress.status === "new" && progress.returning), progress: () => steps.progress });
  const tipsOn = () => tips.on && asked !== "0" && asked !== "off" && (steps.owns || !!asked) && !ctx.bench;
  let tipUp = false;
  const back = createBackGuard();
  const isHeld = () => !!(ctx.held && ctx.held());
  let backAt = null;
  const backTime = (dt = 0) => {
    if (!ctx.clock || !ctx.clock.now) return dt;
    const t = ctx.clock.now();
    const gone = backAt === null ? 0 : (t - backAt) / 1000;
    backAt = t;
    return gone;
  };
  if (win && win.MutationObserver && ctx.overlay && !ctx.bench) {
    new win.MutationObserver(() => seatReplay(ctx.overlay)).observe(ctx.overlay, { childList: true, subtree: true });
  }
  let ui = null;
  let drawn = "";
  let told = `${steps.status}|`;
  let seenKey = 0;
  let waited = 0;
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
    const due = !!s && s.phase === "live" && !s.tackle && !!s.drop && s.t >= s.drop.setTime;
    env.stick = wanted && (hud.stick === "shown" || !due);
    const o = reader.read(env);
    o.stickMode = env.stick;
    return o;
  }

  function mount() {
    if (ui || !win || !ctx.stage) return;
    addIcons({ ...TIP_ICONS, ...tips.icons });
    ui = createGuideView({ stage: ctx.stage, onSkip: () => wave(), scale: () => (ctx.hudScale ? ctx.hudScale() : 1), layout: ctx.hudLayout || null });
    win.addEventListener("resize", () => {
      w = win.innerWidth;
      hgt = win.innerHeight;
      ui.reset(true);
    });
    // Backspace is no key of the game's. Every other key passes untouched.
    win.addEventListener("keydown", (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || typing(ev.target)) return;
      if (ev.code === "Backspace" || ev.key === "Backspace") {
        back.tick(false, backTime());
        if (!back.press(isHeld())) return;
        if (!ev.repeat && (steps.running || tipUp) && ctx.app.state && !(ctx.held && ctx.held())) {
          ev.preventDefault();
          wave();
        }
      } else if (ev.code === "Space" || ev.code === "Enter") reader.pressed();
    });
    win.addEventListener("pointerdown", (ev) => {
      if (!ui.card.contains(ev.target)) reader.pressed();
    }, { passive: true, capture: true });
  }

  function hide() {
    drawn = "";
    tipUp = false;
    if (ui) ui.hide();
  }

  // Skip on a tip waves off that tip alone.
  function wave() {
    if (!tipUp) return skip();
    tips.dismiss();
    hide();
    sound("close");
  }

  function skip() {
    if (!steps.skip()) return;
    tips.off();
    hide();
    sound("close");
    tell();
  }

  const hooks = () => (ctx.hooks ? ctx.hooks() : null);
  const worded = (c, o) => {
    const k = hooks();
    return c && k && k.has("copy") ? k.chain("copy", c, o) : c;
  };
  const wordKey = (o) => {
    const k = hooks();
    return `${o.pad ? "pad" : ""}${k && k.has("copyKey") ? k.copyKey(o) : ""}`;
  };

  function showTip(tip, o, dt) {
    const targets = ctx.app.visibleTargets;
    const c = namedAct(tip.copy, o);
    const k = `${tip.id}|${JSON.stringify(c)}|${wordKey(o)}|${o.key}`;
    tipUp = true;
    if (k !== drawn) {
      drawn = k;
      const scene = o.phase === "post" || o.phase === "aside" ? "post" : c.live ? "live" : "pre";
      ui.show(worded(c, o), { done: 0, total: 0, scene: c.scene || scene, part: o.phase, cam: o.cam, targets });
      const chime = `${o.key}:${c.id}`;
      if (c.mode === "ok" && !c.live && chime !== chimed) {
        chimed = chime;
        sound("select");
      }
    }
    ui.frame(dt, { meter: c.meter, targets });
  }

  function tick(dt) {
    if (broken) return;
    back.tick(isHeld(), backTime(dt));
    const more = tipsOn();
    if (!more) {
      if (steps.idle) return;
      // Lessons over: only an upright phone has anything left to hear.
      if (steps.resting && !ctx.app.touch) return;
    }
    mount();
    if (!ui) return;
    const o = read(dt);
    if (o.key !== seenKey) {
      seenKey = o.key;
      waited = 0;
      ui.reset();
    }
    const v = steps.tick(o, dt);
    // Tips wait out a call read at the line, as lessons do. One already up
    // steps aside and comes back after it.
    if (!o.captionUp) waited = 0;
    else if (o.phase === "line" && (o.stage === "call" || o.replayed || waited > 0)) waited += Math.max(dt || 0, 1e-3);
    const wait = o.phase === "line" && waited > 0 && waited < TUNING.caption;
    const parked = wait && !!tips.showing && (!v || !!v.brief);
    const tip = more && !parked ? tips.tick(o, dt, v || (steps.hushed || wait ? HUSHED : null), steps.running) : null;
    if (tip) showTip(tip, o, dt);
    else if (!v) hide();
    else {
      tipUp = false;
      const targets = ctx.app.visibleTargets;
      const k = `${copyKey(v, o)}|${v.done}|${o.key}|${wordKey(o)}`;
      if (k !== drawn) {
        const c = worded(copyFor(v, o), o);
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
    get tip() {
      return tipUp ? tips.showing : null;
    },
    // Waves off whatever is on the card, as Backspace does.
    dismiss() {
      if (broken || !(steps.running || tipUp)) return false;
      wave();
      return true;
    },
    note: guard((kind, detail) => {
      if (ui && !broken && tipsOn()) tips.note(kind, detail, read(0));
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
      tips.reset();
      tell();
      return true;
    },
    skip,
  };
}
