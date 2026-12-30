// Around play: the radio caption, banners and toasts, the yardage readout,
// pressure cues, the helmet frame and the scramble choice.
import { h, kbd, clear } from "../../../js/ui/dom.js";
import { GOAL_OPP } from "../../../js/sim/field.js";
import { icon, cue } from "./kit.js";
import { toastOf, toastLine, mergeToast, readTime, bannerOf, bannerDetail, callGroups, radioSource, findSpot, freeSpan, balancedWidth, yardTag, overlaps } from "./live-words.js";
import { toastSpot, toastFloor, createBoardDodge } from "./live-board.js";
import { createFrame, createRush, rushCue, rushAmount, rushMark } from "./live-frame.js";

export { bannerOf, bannerPlan, bannerHold, dimeHold, earlyBanner, BANNER_MIN } from "./live-words.js";
export { createBoardWatch } from "./live-board.js";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Yards from the line of scrimmage to the line to gain.
export function yardsNeeded(yd, s) {
  if (!yd || !s || !Number.isFinite(yd.rawYards) || !Number.isFinite(s.togo)) return NaN;
  return Math.max(0.5, Math.min(s.togo, GOAL_OPP - s.los));
}

// Share of the way to the line to gain, for the bar under the yardage.
export function yardProgress(yd, s) {
  const need = yardsNeeded(yd, s);
  if (!Number.isFinite(need)) return null;
  return yd.td || yd.firstDown ? 1 : clamp(yd.rawYards / need, 0, 1);
}

export const MOVES = {
  climb: { icon: "up", label: "Step up", hint: "In the pocket" },
  left: { icon: "left", label: "Left", hint: "Roll out" },
  right: { icon: "right", label: "Right", hint: "Roll out" },
  run: { icon: "run", label: "Run", hint: "Tuck and go", key: "R" },
};

// Which side of the field the rush comes from, for the choice: -1, 0 or 1.
export function rushSide(s) {
  const p = s && s.pressure;
  if (!p || !(p.ttc < 1.5)) return 0;
  const x = Math.cos(p.angle);
  return Math.abs(x) < 0.35 ? 0 : x < 0 ? -1 : 1;
}

const MOVABLE = new Set(["toast", "radio", "banner"]);

// `board(w, h)` says where the stadium's far screen is (live-board.js).
// `settling()` is true until the result of a play is laid out. `flush()`
// lays out any pending HUD now. `snapped()` is true once the play is on.
export function createLiveHud({ stage, layout, scale, clock, calm, els, onCancelChoice, board = null, settling = () => false, flush = null, snapped = () => false }) {
  const { radio, radioText, radioMeta, toast, banner, yardage, choice, helmet, edges } = els;

  // ------------------------------------------------------------ placement
  const placed = new Map(); // name -> rect in stage pixels

  const edge = () => (layout.w >= 1000 && layout.h >= 600 ? 24 : 12) * scale();

  function fixed(skip) {
    const out = [];
    for (const [name, r] of layout.measure()) {
      if (MOVABLE.has(name) || (skip && skip(name))) continue;
      out.push(r);
    }
    return out;
  }

  function size(el, maxW) {
    const z = scale();
    const cap = Math.max(120, Math.floor(maxW / z));
    el.style.setProperty("--hud-maxw", `${cap}px`);
    if (el === radio) balance(cap);
    return { w: el.offsetWidth * z, h: el.offsetHeight * z };
  }

  // Evens out the rows of a call that wraps.
  function balance(cap) {
    radioText.style.maxWidth = "";
    if (groups.length < 3) return;
    const cs = getComputedStyle(radio);
    const inner = cap - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2;
    const gap = parseFloat(getComputedStyle(radioText).columnGap) || 0;
    const widths = groups.map((g) => g.el.getBoundingClientRect().width / scale());
    if (widths.some((w) => w >= inner - 1)) return;
    const total = widths.reduce((a, w) => a + w, 0) + gap * (widths.length - 1);
    if (total > inner) radioText.style.maxWidth = `${Math.min(inner, balancedWidth(widths, gap, inner) + 2)}px`;
  }

  function put(name, el, x, y, w, hh) {
    const z = scale();
    el.style.setProperty("--hud-x", `${(x / z).toFixed(1)}px`);
    el.style.setProperty("--hud-y", `${(y / z).toFixed(1)}px`);
    const r = { name, left: x, top: y, right: x + w, bottom: y + hh };
    placed.set(name, r);
    layout.rects.set(name, r);
    return r;
  }

  function topOf(obs) {
    let t = edge();
    for (const o of obs) if (o.name === "score" || o.name === "clock") t = Math.max(t, o.bottom);
    return t;
  }

  function placeRadio() {
    if (radio.hidden) return placed.delete("radio");
    // About to go: it stays put while the dock clears.
    if (placed.has("radio") && snapped()) return layout.rects.set("radio", placed.get("radio"));
    const obs = fixed();
    const z = scale();
    const m = edge();
    const gap = 10 * z;
    const W = layout.w;
    const H = layout.h;
    const bounds = { left: m, top: topOf(obs) + gap, right: W - m, bottom: H - m };
    const want = Math.min(820 * z, W - m * 2);
    const least = Math.min(want, 340 * z);
    const short = H <= 520;
    let { w, h: hh } = size(radio, want);
    const dock = obs.find((o) => o.name === "dock");
    const floor = dock ? Math.min(bounds.bottom, dock.top - gap) : bounds.bottom;
    const tries = [];
    const low = { y: floor - hh, dir: -1 };
    const high = { y: Math.max(bounds.top, short ? 0 : H * 0.2), dir: 1 };
    if (short) tries.push(high, low);
    else tries.push(low, high);
    for (const t of tries) {
      // Narrow it to the free stretch beside the play card before moving away.
      const span = freeSpan(obs, t.y, t.y + hh, bounds.left, bounds.right, gap);
      let sw = w;
      let sh = hh;
      let y = t.y;
      let cx = W / 2;
      if (span && span.right - span.left >= least) {
        const room = span.right - span.left;
        if (room < w) {
          ({ w: sw, h: sh } = size(radio, room));
          if (t.dir < 0) y = floor - sh;
          const again = freeSpan(obs, y, y + sh, bounds.left, bounds.right, gap);
          if (again && again.right - again.left >= least && again.right - again.left < sw) {
            ({ w: sw, h: sh } = size(radio, again.right - again.left));
            if (t.dir < 0) y = floor - sh;
          }
        }
        cx = clamp(W / 2, span.left + sw / 2, span.right - sw / 2);
      }
      const spot = findSpot({ w: sw, h: sh, cx, y, dir: t.dir, bounds, obstacles: obs, gap, reach: H * 0.22 });
      if (spot.fits) {
        radio.classList.toggle("hud-away", false);
        return put("radio", radio, spot.left, spot.top, sw, sh);
      }
      ({ w, h: hh } = size(radio, want));
    }
    const spot = findSpot({ w, h: hh, cx: W / 2, y: tries[0].y, dir: tries[0].dir, bounds, obstacles: obs, gap });
    radio.classList.toggle("hud-away", !spot.fits);
    if (!spot.fits) {
      placed.delete("radio");
      layout.rects.delete("radio");
      return null;
    }
    return put("radio", radio, spot.left, spot.top, w, hh);
  }

  function bannerBox() {
    const big = banner.firstElementChild;
    if (banner.hidden || !big || !big.offsetWidth) return null;
    const x = banner.offsetLeft + big.offsetLeft;
    const y = banner.offsetTop + big.offsetTop;
    return { name: "banner", left: x, top: y, right: x + big.offsetWidth, bottom: y + big.offsetHeight };
  }

  function placeBanner() {
    placed.delete("banner");
    const big = banner.firstElementChild;
    if (banner.hidden || !big) return;
    layout.measure();
    const m = edge();
    const side = layout.rects.get("side");
    const sideBy = side && side.left > layout.w * 0.4;
    banner.style.setProperty("--hud-right", `${sideBy ? layout.w - side.left + m : 0}px`);
    const card = stage.classList.contains("sideline") ? layout.rects.get("sideline") : null;
    banner.style.setProperty("--hud-bx", "0px");
    if (stage.classList.contains("sideline") && stage.classList.contains("sb-placed")) {
      // The scoreboard has put it clear of the far screen.
      banner.style.removeProperty("--hud-bw");
    } else if (card) {
      // Sit just above the sideline card, wherever that card is.
      banner.style.setProperty("--hud-bw", `${Math.round(card.right - card.left)}px`);
      const top = Math.max(topOf(fixed()) + 8, card.top - big.offsetHeight - 6);
      banner.style.setProperty("--hud-by", `${top}px`);
      banner.style.setProperty("--hud-bx", `${(card.left + card.right) / 2 - layout.w / 2}px`);
    } else {
      const obs = fixed();
      const H = layout.h;
      const w = big.offsetWidth;
      const hh = big.offsetHeight;
      const right = sideBy ? side.left - m : layout.w - m;
      const y = banner.classList.contains("below-board") ? H * 0.3 : Math.max(topOf(obs) + 12, H * (H <= 520 ? 0.14 : 0.2));
      const spot = findSpot({ w, h: hh, cx: (m + right) / 2, y, dir: 1, bounds: { left: m, top: topOf(obs) + 8, right, bottom: H - m }, obstacles: obs.filter((o) => o.name !== "side" || !sideBy), gap: 10 });
      banner.style.setProperty("--hud-by", `${spot.top}px`);
      const mid = (sideBy ? side.left - m : layout.w) / 2;
      banner.style.setProperty("--hud-bx", `${spot.left + w / 2 - mid}px`);
    }
    const r = bannerBox();
    if (r) {
      placed.set("banner", r);
      layout.rects.set("banner", r);
    }
  }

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

  // Low in the middle, beside the live dock when there is room and above it
  // when there isn't.
  function placeChoice() {
    if (choice.hidden) return;
    const obs = fixed((n) => n.startsWith("choice"));
    const z = scale();
    const m = edge();
    const w = panel.offsetWidth * z;
    const hh = panel.offsetHeight * z;
    const bounds = { left: m, top: topOf(obs) + 8, right: layout.w - m, bottom: layout.h - m };
    const spot = findSpot({ w, h: hh, cx: layout.w / 2, y: bounds.bottom - hh, dir: -1, bounds, obstacles: obs, gap: 12 * z });
    panel.style.setProperty("--hud-x", `${(spot.left / z).toFixed(1)}px`);
    panel.style.setProperty("--hud-y", `${((layout.h - spot.top - hh) / z).toFixed(1)}px`);
    for (const n of [...layout.rects.keys()]) if (n.startsWith("choice")) layout.rects.delete(n);
    layout.rects.set("choice-panel", { name: "choice-panel", left: spot.left, top: spot.top, right: spot.left + w, bottom: spot.top + hh });
  }

  let seen = -1;
  function arrange() {
    layout.invalidate();
    layout.measure();
    placeChoice();
    placeBanner();
    placeRadio();
    placeToast();
    seen = layout.version;
  }
  function follow() {
    if (toast.hidden && radio.hidden && banner.hidden && choice.hidden) return;
    layout.measure();
    if (layout.version !== seen) arrange();
  }
  layout.onChange = follow;

  // A piece that has just appeared is placed around the HUD it will share
  // the screen with, before either is painted.
  let fresh = false;
  function appear() {
    arrange();
    if (!flush || fresh) return;
    fresh = true;
    queueMicrotask(() => {
      fresh = false;
      flush();
    });
  }
  // The banner's face is asked for early, so the first one doesn't reflow.
  const fonts = stage.ownerDocument && stage.ownerDocument.fonts;
  if (fonts && fonts.load) for (const f of ['italic 800 40px "Barlow Condensed"', '600 16px "Barlow"', '500 16px "Barlow"']) fonts.load(f).catch(() => {});

  // ------------------------------------------------------------ radio
  const src = radio.querySelector(".radio-src");
  const srcIcon = h("span", { class: "hud-radio-ico" });
  const srcNote = h("span", { class: "hud-radio-note" });
  const wave = h("span", { class: "hud-wave", "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i"));
  src.prepend(srcIcon);
  src.append(srcNote, wave);
  radio.classList.add("hud-radio");
  let words = [];
  let groups = [];
  let saidN = -1;
  let settle = null;
  const finished = () => {
    radio.classList.add("done");
    for (const g of groups) g.el.classList.remove("now");
    for (const w of words) w.el.classList.remove("now");
  };

  function caption(lines, who, relay) {
    const s = radioSource(who, relay);
    srcIcon.replaceChildren(icon(s.icon));
    radioMeta.textContent = s.name;
    srcNote.textContent = s.note;
    words = [];
    groups = callGroups(lines).map((g) => {
      const el = h(
        "span",
        { class: `hud-cg hud-cg-${g.id}` },
        g.label ? h("span", { class: "hud-cg-label", text: g.label }) : null,
        h(
          "span",
          { class: "hud-cg-words" },
          g.words.map((w) => {
            const word = h("span", { class: `rw rw-${w.kind}`, text: w.text });
            words.push({ i: w.i, el: word });
            return word;
          })
        )
      );
      return { el, from: g.words[0].i, to: g.words[g.words.length - 1].i };
    });
    clear(radioText).append(...groups.map((g) => g.el));
    clock.cancel(settle);
    radio.classList.remove("cut", "done", "hud-away");
    radio.classList.toggle("relay", !!relay);
    radio.hidden = false;
    saidN = -1;
    said(0);
    placed.delete("radio");
    appear();
  }

  function said(n) {
    if (n === saidN) return;
    saidN = n;
    for (const w of words) {
      w.el.classList.toggle("said", w.i < n);
      w.el.classList.toggle("now", w.i === n - 1);
    }
    for (const g of groups) {
      g.el.classList.toggle("on", n > g.from);
      g.el.classList.toggle("now", n > g.from && n - 1 <= g.to);
    }
    if (words.length && n > words[words.length - 1].i) settle = clock.later(finished, 500);
  }

  function cut() {
    clock.cancel(settle);
    radio.classList.add("cut");
    srcNote.textContent = "Radio off at 15";
    finished();
    arrange();
  }

  // ------------------------------------------------------------ toasts
  toast.classList.add("hud-toast");
  toast.setAttribute("role", "status");
  let cur = null;
  let curAt = 0;
  let leave = null;

  // Fills the toast and returns how long it should stay, or 0 to show nothing.
  function say(text, ms, kind) {
    let t = toastOf(text, kind);
    if (!t || (t.waits && offered())) return 0;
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

  // ------------------------------------------------------------ banners
  banner.classList.add("hud-banner");
  let shownBanner = null;
  let bannerAt = -1e9;
  let bannerEnds = 0;
  let bannerLeave = null;

  function announce(text, tone, { persist = false, belowBoard = false, state = null, ms = 1100 } = {}) {
    const b = bannerOf(text, tone);
    if (!persist && shownBanner && !banner.hidden && shownBanner.title === b.title) return false;
    shownBanner = b;
    bannerAt = clock.now();
    bannerEnds = persist ? bannerAt : bannerAt + ms;
    const detail = state ? bannerDetail(b, state) : b.detail;
    banner.dataset.tone = b.tone;
    banner.dataset.kind = b.kind;
    banner.classList.toggle("below-board", !!belowBoard);
    banner.classList.toggle("stay", !!persist);
    banner.classList.remove("leaving");
    banner.replaceChildren(
      h(
        "div",
        { class: `big ${tone || ""} hud-big` },
        h("span", { class: "hud-big-title", text: b.title }),
        detail ? h("span", { class: "hud-big-detail", text: detail }) : null
      )
    );
    banner.hidden = false;
    clock.cancel(bannerLeave);
    bannerLeave = persist ? null : clock.later(() => banner.classList.add("leaving"), Math.max(0, ms - 180));
    if (cur && cur.about === b.kind && !toast.hidden) {
      const label = toast.querySelector(".hud-toast-label");
      if (b.kind === "warning" && /^clock stopped$/i.test(cur.text)) {
        toast.hidden = true;
        hush();
      } else if (label) label.remove();
    }
    appear();
    return true;
  }

  // ------------------------------------------------------------ yardage
  const ydBar = h("i");
  const ydTrack = h("div", { class: "hud-yd-track", "aria-hidden": "true" }, ydBar);
  yardage.classList.add("hud-yd");
  yardage.append(ydTrack);
  let ydAt = -1;
  let ydTone = "";

  function yards(yd, s) {
    if (!yd) {
      ydTone = "";
      return;
    }
    const p = yardProgress(yd, s);
    const q = p === null ? -2 : Math.round(p * 100);
    if (q !== ydAt) {
      ydAt = q;
      ydTrack.hidden = q < 0;
      if (q >= 0) ydBar.style.transform = `scaleX(${q / 100})`;
    }
    if (yd.tone !== ydTone) {
      if (ydTone && (yd.tone === "first" || yd.tone === "td") && !calm() && yardage.animate) yardage.animate([{ scale: 1 }, { scale: 1.07 }, { scale: 1 }], { duration: 260, easing: "ease-out" });
      ydTone = yd.tone;
    }
    if (yardage.classList.contains("final") !== !!yd.final) yardage.classList.toggle("final", !!yd.final);
  }

  const tagOf = (yd, s) => yardTag(yd, yardsNeeded(yd, s));

  // ------------------------------------------------------------ frame and rush
  createFrame(helmet);
  const rush = createRush();
  const glows = {};
  for (const k of ["left", "right", "back"]) {
    const glow = h("i", { class: "hud-rush-glow" });
    const arc = rushMark();
    edges[k].classList.add("hud-rush");
    edges[k].append(glow, arc);
    helmet.after(edges[k]);
    glows[k] = { el: edges[k], v: "", at: "" };
  }
  let urgent = false;

  function paintRush() {
    const n = rush.now;
    for (const k in glows) {
      const g = glows[k];
      const v = String(Math.round(n[k] * 100) / 100);
      if (v !== g.v || g.el.style.opacity !== v) {
        g.v = v;
        g.el.style.opacity = v;
      }
      if (k !== "back" && n[k] > 0) {
        const at = (n.at * 100).toFixed(1);
        if (at !== g.at) {
          g.at = at;
          g.el.style.setProperty("--rush-at", at);
        }
      }
    }
    if (n.urgent !== urgent) {
      urgent = n.urgent;
      for (const k in glows) glows[k].el.classList.toggle("urgent", urgent);
    }
  }

  let rushAt = -1e9;
  // `off` is null when there is no rush to feel.
  function pressure(ttc, off) {
    const amount = off === null ? 0 : rushAmount(ttc);
    if (!amount && !rush.now.left && !rush.now.right && !rush.now.back) return;
    const now = clock.now();
    const dt = clamp((now - rushAt) / 1000, 0.03, 0.12);
    rushAt = now;
    rush.step(rushCue(off || 0, amount), dt);
    paintRush();
  }

  function calmRush() {
    rush.reset();
    paintRush();
  }

  // ------------------------------------------------------------ scramble choice
  const timer = h("i");
  const mode = h("span", { class: "hud-ch-mode" });
  const cancelBtn = h("button", { class: "hud-ch-cancel", type: "button", "aria-label": "Stay in the pocket", onclick: onCancelChoice }, h("span", { text: "Cancel" }), kbd("Esc"));
  const head = h("div", { class: "hud-ch-head" }, h("b", { text: "Scramble" }), mode, cancelBtn);
  const pad = h("div", { class: "hud-ch-pad" });
  const moves = {};
  for (const b of [...choice.querySelectorAll("[data-move]")]) {
    const id = b.dataset.move;
    const d = MOVES[id];
    const hint = h("small", { text: d.hint });
    b.replaceChildren(icon(d.icon), h("span", { class: "hud-ch-words" }, h("b", { text: d.label }), hint), ...(id === "run" ? kbd(d.key) : [h("kbd", { "aria-hidden": "true" }, icon(d.icon))]));
    b.setAttribute("aria-label", id === "left" || id === "right" ? `Roll out ${id}` : d.label);
    moves[id] = { b, hint };
    pad.append(b);
  }
  const panel = h("div", { class: "hud-ch", "data-hud-piece": "panel", "data-fp-ui": "" }, head, pad, h("div", { class: "hud-ch-timer", "aria-hidden": "true" }, timer));
  choice.classList.add("hud-choice");
  choice.setAttribute("role", "group");
  choice.setAttribute("aria-label", "Scramble");
  choice.replaceChildren(h("div", { class: "hud-ch-veil", "aria-hidden": "true" }), panel);
  let span = 2.6;
  let open = false;
  let left = -1;

  function choosing(on, pocket, s, can) {
    if (!on) {
      open = false;
      return;
    }
    if (!open) {
      open = true;
      span = Math.max(0.1, pocket.left);
      left = -1;
      const side = rushSide(s);
      for (const [id, dir] of [["left", -1], ["right", 1]]) {
        moves[id].b.dataset.hot = side === dir ? "1" : "";
      }
    }
    mode.textContent = pocket.slow ? "Slow motion" : "";
    mode.hidden = !pocket.slow;
    moves.climb.hint.textContent = can.climb ? MOVES.climb.hint : "No room";
    for (const id of ["left", "right"]) {
      const hot = can.escape && moves[id].b.dataset.hot === "1";
      moves[id].b.classList.toggle("hot", hot);
      moves[id].hint.textContent = !can.escape ? "Unavailable" : hot ? "Pressure" : MOVES[id].hint;
    }
    countdown(pocket);
    arrange();
  }

  function countdown(pocket) {
    if (!open) return;
    const v = Math.round(clamp(pocket.left / span, 0, 1) * 200);
    if (v === left) return;
    left = v;
    timer.style.transform = `scaleX(${v / 200})`;
    panel.classList.toggle("ending", v < 60);
  }

  return { caption, said, cut, say, hush, announce, yards, tagOf, pressure, calmRush, choosing, countdown, follow, keepClear, arrange };
}
