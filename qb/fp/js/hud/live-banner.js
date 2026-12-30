// Banners and the yardage readout.
import { h } from "../../../js/ui/dom.js";
import { GOAL_OPP } from "../../../js/sim/field.js";
import { bannerOf, bannerDetail, yardTag } from "./live-banner-words.js";
import { findSpot } from "./live-spot.js";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Yards from the line of scrimmage to the line to gain.
export function yardsNeeded(yd, s) {
  if (!yd || !s || !Number.isFinite(yd.rawYards) || !Number.isFinite(s.togo)) return NaN;
  return Math.max(0.5, Math.min(s.togo, GOAL_OPP - s.los));
}

// Share of the way to the line to gain, for the bar under the yardage.
export function yardProgress(yd, s) {
  const need = yardsNeeded(yd, s);
  if (!Number.isFinite(need) || yd.flag) return null;
  return yd.td || yd.firstDown ? 1 : clamp(yd.rawYards / need, 0, 1);
}

// placer: see live-kit.js.
export function createBanner(placer, { els, stage, clock, calm, board, onBanner, app }) {
  const { layout, scale, placed, edge, fixed, topOf, appear } = placer;
  const { banner, yardage } = els;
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
    onBanner(b);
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

  return { announce, yards, tagOf, placeBanner, last: () => ({ shown: shownBanner, at: bannerAt, ends: bannerEnds }) };
}
