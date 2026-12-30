// Around play: the radio caption, banners and toasts, the yardage readout,
// pressure cues, the helmet frame and the scramble choice.
import { h, clear } from "../../../js/ui/dom.js";
import { icon, cue } from "./kit.js";
import { toastOf, toastLine, mergeToast, readTime, findSpot, freeSpan, overlaps } from "./live-words.js";
import { toastSpot, toastFloor, createBoardDodge } from "./live-board.js";
import { createPlacer } from "./live-kit.js";
import { createRadio } from "./live-radio.js";
import { createBanner } from "./live-banner.js";
import { createChoice } from "./live-choice.js";
import { createScreenCue } from "./screen-cue.js";

export { bannerOf, bannerPlan, bannerHold, dimeHold, earlyBanner, BANNER_MIN } from "./live-banner-words.js";
export { createBoardWatch } from "./live-board.js";
export { yardsNeeded, yardProgress } from "./live-banner.js";
export { MOVES, rushSide } from "./live-choice.js";

// `board(w, h)` says where the stadium's far screen is (live-board.js).
// `settling()` is true until the result of a play is laid out. `flush()`
// lays out any pending HUD now. `snapped()` is true once the play is on.
// `app` is the game's state, to read. A piece may return `keepClear()`.
export function createLiveHud({ stage, layout, scale, clock, calm, els, onCancelChoice, board = null, settling = () => false, flush = null, snapped = () => false, app = null }) {
  const { radio, toast, banner, choice } = els;

  const placer = createPlacer({
    layout,
    scale,
    flush,
    idle: () => toast.hidden && radio.hidden && banner.hidden && choice.hidden && !flagCue.up(),
    order() {
      moves.placeChoice();
      big.placeBanner();
      talk.placeRadio();
      flagCue.place();
      placeToast();
    },
  });
  const { placed, edge, fixed, size, put, topOf, appear } = placer;
  const { arrange } = placer;
  const follow = () => (flagCue.sync() ? arrange() : placer.follow());

  const dodge = createBoardDodge();
  let home = ""; // the kind of view the toast was placed for
  let kept = null;
  let keptCap = 0;
  let settledAt = 0;
  let dodgedAt = -1e9;
  let lastBoard = null;
  let stuck = false; // nowhere clear of the screen
  const forget = () => {
    home = "";
    kept = null;
  };

  // A spot clear of the far screen, reshaping the toast when that helps.
  function clearOfBoard(seen, { w, h: hh, most, cx, y, bounds, obs, gap, from, live }) {
    const z = scale();
    const H = layout.h;
    const bar = obs.find((o) => o.name === "score") || obs.find((o) => o.name === "clock");
    const ask = { cx, y, bounds, obstacles: obs, board: seen.rect, gap, air: 10 * z, strip: bar ? Math.min(bar.top, bounds.top) : null, floor: toastFloor(seen, H, z, live), high: y <= bounds.top + 0.5, from, view: H };
    if (from) {
      const cap = kept ? Math.min(keptCap, bounds.right - bounds.left) : most;
      const s = cap === most ? { w, h: hh } : size(toast, cap);
      const spot = toastSpot({ ...ask, w: s.w, h: s.h });
      if (spot) return { w: s.w, h: s.h, cap, spot };
      if (cap !== most) size(toast, most);
      ask.from = null;
    }
    let best = { w, h: hh, cap: most, spot: toastSpot({ ...ask, w, h: hh }) };
    if (best.spot && !best.spot.low) return best;
    const tries = [];
    // Wider and shorter to fit under the screen, narrower to fit beside it.
    if (w >= most - 2 && bounds.right - bounds.left > most + 40) tries.push(Math.min(bounds.right - bounds.left, most * 1.3));
    const under = Math.max(bounds.top, seen.rect.bottom + ask.air);
    const span = freeSpan(obs, under, under + hh, bounds.left, bounds.right, gap);
    for (const room of [bounds.right - seen.rect.right - ask.air, seen.rect.left - ask.air - bounds.left, span ? span.right - span.left : 0]) if (room >= 200 * z && room < w) tries.push(Math.floor(room));
    let now = most;
    for (const cap of tries) {
      const s = size(toast, cap);
      now = cap;
      const spot = toastSpot({ ...ask, w: s.w, h: s.h });
      if (spot && (!best.spot || spot.cost + H * 0.05 < best.spot.cost)) best = { w: s.w, h: s.h, cap, spot: { ...spot, cost: spot.cost + H * 0.05 } };
    }
    if (now !== best.cap) size(toast, best.cap);
    return best.spot ? best : null;
  }

  // After the camera has moved: off the far screen if it came across.
  function keepClear() {
    if (talk.keepClear) talk.keepClear();
    if (big.keepClear) big.keepClear();
    if (!board || toast.hidden || !placed.has("toast") || toast.classList.contains("leaving") || toast.classList.contains("waits")) return;
    const now = clock.now();
    if (now - dodgedAt < 40 && now - settledAt > 450) return;
    dodgedAt = now;
    const seen = board(layout.w, layout.h);
    const was = placed.get("toast");
    const r0 = seen && seen.rect;
    // A jump of the screen across the picture is a cut to another camera.
    if (r0 && lastBoard && Math.hypot(r0.left - lastBoard.left, r0.bottom - lastBoard.bottom) > layout.h * 0.2) settledAt = now;
    lastBoard = r0;
    const young = now - settledAt <= 450;
    // While the camera settles it keeps its full margin.
    if (!dodge.due(!!r0 && overlaps(was, r0, young ? 5 * scale() : 0), now, stuck ? Infinity : now - settledAt)) return;
    if (young) forget();
    const r = placeToast(young ? null : was);
    if (!young && r && (Math.abs(r.left - was.left) > 1 || Math.abs(r.top - was.top) > 1) && !calm() && toast.animate) {
      const z = scale();
      toast.animate([{ translate: `${(was.left - r.left) / z}px ${(was.top - r.top) / z}px` }, { translate: "0 0" }], { duration: 220, easing: "cubic-bezier(0.2,0.8,0.2,1)" });
    }
  }

  // Whether the result bar offers the choice a prompt asks for.
  const offered = () => !!stage.querySelector("[data-all22]:not([hidden]) .rs-root.choosing");

  function placeToast(from = null) {
    if (toast.hidden) return placed.delete("toast");
    if (toast.classList.contains("waits") && banner.hidden && !settling()) {
      if (offered()) {
        toast.hidden = true;
        layout.rects.delete("toast");
        hush();
        return null;
      }
      toast.classList.remove("waits");
    }
    const obs = fixed();
    for (const n of ["radio", "banner"]) if (placed.has(n)) obs.push(placed.get(n));
    const z = scale();
    const m = edge();
    const gap = 10 * z;
    const W = layout.w;
    const H = layout.h;
    const side = layout.rects.get("side");
    const right = side && side.left > W * 0.4 ? side.left - m : W - m;
    const top = topOf(obs) + gap;
    const bounds = { left: m, top, right, bottom: H - m };
    const most = Math.min((cur && cur.kind === "hint" ? 640 : 560) * z, right - m);
    let { w, h: hh } = size(toast, most);
    const live = stage.classList.contains("live-hud");
    // In play it stays high in the stands; before the snap it sits under the video board.
    const y = H <= 520 ? top : live ? top : Math.max(top, 134 * z, H * 0.27);
    const kind = `${live}|${W}|${H}|${obs.map((o) => o.name).sort().join()}`;
    const seen = board ? board(W, H) : null;
    lastBoard = seen && seen.rect;
    if (seen) {
      const was = from || (kind === home && clock.now() - settledAt > 450 ? kept : null);
      const fit = clearOfBoard(seen, { w, h: hh, most, cx: (m + right) / 2, y, bounds, obs, gap, from: was, live });
      if (fit) {
        toast.classList.toggle("hud-away", false);
        home = kind;
        stuck = false;
        keptCap = fit.cap;
        kept = put("toast", toast, fit.spot.left, fit.spot.top, fit.w, fit.h);
        return kept;
      }
      ({ w, h: hh } = size(toast, most));
    }
    forget();
    stuck = !!seen;
    const seek = () => findSpot({ w, h: hh, cx: (m + right) / 2, y, dir: 1, bounds, obstacles: obs, gap });
    let spot = seek();
    // On a crowded screen it wraps narrower before it gives up.
    for (const share of [0.75, 0.55]) {
      if (spot.fits || w * share < 220 * z) break;
      ({ w, h: hh } = size(toast, Math.min(most, w) * share));
      spot = seek();
    }
    toast.classList.toggle("hud-away", !spot.fits);
    if (!spot.fits) {
      placed.delete("toast");
      layout.rects.delete("toast");
      return null;
    }
    return put("toast", toast, spot.left, spot.top, w, hh);
  }

  // The banner's face is asked for early, so the first one doesn't reflow.
  const fonts = stage.ownerDocument && stage.ownerDocument.fonts;
  if (fonts && fonts.load) for (const f of ['italic 800 40px "Barlow Condensed"', '600 16px "Barlow"', '500 16px "Barlow"']) fonts.load(f).catch(() => {});

  const talk = createRadio(placer, { els, clock, snapped, stage, calm, board, app });
  const big = createBanner(placer, { els, stage, clock, calm, board, onBanner, app });
  const moves = createChoice(placer, { els, clock, onCancelChoice, stage, calm, app });
  const flagCue = createScreenCue(placer, { stage, app, calm, choice });

  // ------------------------------------------------------------ toasts
  toast.classList.add("hud-toast");
  toast.setAttribute("role", "status");
  let cur = null;
  let curAt = 0;
  let leave = null;

  // Fills the toast and returns how long it should stay, or 0 to show nothing.
  function say(text, ms, kind) {
    const { shown: shownBanner, at: bannerAt, ends: bannerEnds } = big.last();
    let t = toastOf(text, kind);
    if (!t || (t.waits && offered())) return 0;
    // The live cue already shows the flag.
    if (t.about === "flag" && (flagCue.sync() || flagCue.up())) return (arrange(), 0);
    const now = clock.now();
    const prev = !toast.hidden ? cur : null;
    // The caption says the same in its own header.
    if (t.about === "cut" && !radio.hidden && !radio.classList.contains("hud-away") && !radio.classList.contains("relay")) return 0;
    if (t.about && shownBanner && shownBanner.kind === t.about && (!banner.hidden || now - bannerAt < 1500)) {
      // The banner has the headline; the toast adds only what is new.
      if (t.about === "warning" && /^clock stopped$/i.test(t.text)) return 0;
      t = { ...t, label: "" };
    }
    const merged = mergeToast(prev, t, now - curAt);
    if (merged === prev) return 0;
    const again = prev && toastLine(prev) === toastLine(t);
    t = merged;
    cur = t;
    curAt = now;
    // A prompt for what comes next waits behind the banner, until the result is up.
    const waits = !!t.waits && (!banner.hidden || settling());
    const stay = (t.kind === "live" || t.kind === "quiet" ? Math.min(ms, 1400) : readTime(toastLine(t), ms)) + (waits ? Math.max(0, bannerEnds - now) : 0);
    toast.dataset.kind = t.kind;
    toast.classList.toggle("waits", waits);
    toast.classList.toggle("leaving", false);
    toast.classList.toggle("hud-away", false);
    toast.replaceChildren(
      h("span", { class: "hud-toast-ico" }, icon(t.icon)),
      h(
        "span",
        { class: "hud-toast-body" },
        t.label ? h("b", { class: "hud-toast-label", text: t.label }) : null,
        h("span", { class: "hud-toast-text", text: t.text }),
        t.note ? h("span", { class: "hud-toast-note", text: t.note }) : null
      )
    );
    toast.hidden = false;
    if (!again && !calm() && toast.animate) toast.animate([{ opacity: prev ? 0.6 : 0, translate: prev ? "0 0" : "0 -6px" }, { opacity: 1, translate: "0 0" }], { duration: 160, easing: "cubic-bezier(0.2,0.8,0.2,1)" });
    if (t.kind === "warn" && !again && t.about !== "cut") cue("error");
    clock.cancel(leave);
    leave = clock.later(() => toast.classList.add("leaving"), Math.max(0, stay - 160));
    if (!again) {
      forget();
      dodge.reset();
      settledAt = now;
    }
    appear();
    return stay;
  }

  function hush() {
    clock.cancel(leave);
    leave = null;
    cur = null;
    forget();
    placed.delete("toast");
  }

  // A banner takes over the headline of a toast about the same thing.
  function onBanner(b) {
    if (cur && cur.about === b.kind && !toast.hidden) {
      const label = toast.querySelector(".hud-toast-label");
      if (b.kind === "warning" && /^clock stopped$/i.test(cur.text)) {
        toast.hidden = true;
        hush();
      } else if (label) label.remove();
    }
  }

  const { caption, said, cut } = talk;
  const { announce, yards, tagOf } = big;
  const { pressure, calmRush, choosing, countdown } = moves;

  return { caption, said, cut, say, hush, announce, yards, tagOf, pressure, calmRush, choosing, countdown, follow, keepClear, arrange };
}
