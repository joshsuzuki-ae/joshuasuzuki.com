// The radio caption.
import { h, clear } from "../../../js/ui/dom.js";
import { icon } from "./kit.js";
import { callGroups, dropsUnheard, radioSource, radioTag, balancedWidth } from "./live-radio-words.js";
import { radioShape, radioSpot, mayHold, panelOf, boardJumped } from "./radio-spot.js";

const CUT = "Radio off at 15";

// placer: see live-kit.js.
export function createRadio(placer, { els, clock, snapped, calm, board, app }) {
  const { layout, scale, placed, edge, fixed, size, put, topOf, arrange, appear } = placer;
  const { radio, radioText, radioMeta } = els;

  // Evens out the rows of a call that wraps.
  function balance(cap) {
    radioText.style.maxWidth = "";
    radio.style.width = "";
    if (radioText.children.length < 3) return;
    const z = scale();
    const cs = getComputedStyle(radio);
    const frame = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 2;
    const ts = getComputedStyle(radioText);
    // On phones who is speaking runs on with the words.
    const flows = ts.display === "contents";
    const gap = parseFloat((flows ? cs : ts).columnGap) || 0;
    const wide = (el) => el.getBoundingClientRect().width / z;
    let inner = cap - frame;
    if (form !== "full" && !flows) inner -= wide(src) + (parseFloat(cs.columnGap) || 0);
    const widths = [...radioText.children].map(wide).filter((w) => w > 0);
    if (flows) widths.unshift(wide(src));
    if (widths.length < 2 || widths.some((w) => w >= inner - 1)) return;
    const total = widths.reduce((a, w) => a + w, 0) + gap * (widths.length - 1);
    if (total <= inner) return;
    const fit = Math.min(inner, balancedWidth(widths, gap, inner) + 2);
    if (flows) radio.style.width = `${Math.ceil(fit + frame)}px`;
    else radioText.style.maxWidth = `${fit}px`;
  }

  radio.hudBalance = balance;

  let form = "full";
  let shaped = ""; // the form and limits the caption is laid out in now
  let sizes = new Map();
  let held = null; // where this caption was put
  let home = null; // where it was before anything moved it
  let fresh = false; // placed, but no frame drawn since
  let watchUntil = 0; // after a resize the camera eases to its new framing
  let seen = null; // the far screen it was placed around
  let veil = null;
  let hearing = null; // the flow whose call is up and may yet be cut

  function shape(f, cap, min) {
    const key = `${f}|${Math.floor(cap)}|${Math.floor(min)}`;
    if (key === shaped && sizes.has(key)) return sizes.get(key);
    form = f;
    shaped = key;
    radio.dataset.form = f;
    radio.style.minWidth = min ? `${Math.floor(Math.min(min, cap) / scale())}px` : "";
    const s = size(radio, cap);
    sizes.set(key, s);
    return s;
  }
  function measure(f, cap, min) {
    return sizes.get(`${f}|${Math.floor(cap)}|${Math.floor(min)}`) || shape(f, cap, min);
  }
  const forget = () => {
    sizes = new Map();
    shaped = "";
  };

  function settle(spot, obs, moved) {
    const W = layout.w;
    const H = layout.h;
    shape(spot.form, spot.cap, spot.min);
    radio.classList.toggle("hud-away", false);
    const panel = panelOf(obs);
    held = { ...spot, W, H, z: scale(), obs, panel, moved };
    if (!moved) home = held;
    return put("radio", radio, spot.left, spot.top, spot.w, spot.h);
  }

  function placeRadio() {
    if (radio.hidden) {
      held = home = null;
      return placed.delete("radio");
    }
    // About to go: it stays put while the dock clears.
    if (placed.has("radio") && snapped()) return layout.rects.set("radio", placed.get("radio"));
    const obs = fixed();
    const z = scale();
    const W = layout.w;
    const H = layout.h;
    const now = { W, H, z, obs };
    // A new screen size: the camera follows on the next frame.
    if (held && (held.W !== W || held.H !== H || held.z !== z)) {
      fresh = true;
      watchUntil = clock.now() + 800;
      held = home = null;
      forget();
    }
    if (!fresh && mayHold(held, now)) {
      // A face that arrived late changes its size.
      if (Math.abs(radio.offsetHeight * z - held.h) < 1.5 && Math.abs(radio.offsetWidth * z - held.w) < 1.5) {
        return put("radio", radio, held.left, held.top, held.w, held.h);
      }
      forget();
      held = home = null;
    }
    if (!fresh && home && home !== held && mayHold(home, now)) return settle(home, obs, false);
    const phone = radioShape(W, H) !== "wide";
    if (board && (phone ? fresh || !home : panelOf(obs))) seen = board(W, H);
    const spot = radioSpot({ W, H, z, edge: edge(), top: topOf(obs), obs, seen, measure });
    if (!spot) {
      radio.classList.toggle("hud-away", true);
      held = null;
      placed.delete("radio");
      layout.rects.delete("radio");
      return null;
    }
    const moved = !fresh && !!home && home.W === W && home.H === H;
    const was = !fresh && held;
    const r = settle(spot, obs, moved);
    // Changing form in place: a short fade, so the swap doesn't pop.
    if (was && (was.form === "full") !== (spot.form === "full") && calm && !calm() && radio.animate) radio.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 140, easing: "ease-out" });
    return r;
  }

  function unveil() {
    clock.cancel(veil);
    veil = null;
    if (radio.dataset.wait) delete radio.dataset.wait;
  }

  // Once a frame, and idle but for a caption's first moments and a call that
  // may be cut. A new snap's call is captioned before the camera has cut to
  // it, so the far screen is read again on the first frame drawn. After that
  // the caption holds.
  function keepClear() {
    if (hearing) catchCut();
    if (!fresh && !watchUntil) return;
    const W = layout.w;
    const H = layout.h;
    if (radio.hidden || !held || !board || radioShape(W, H) === "wide" || snapped()) {
      fresh = false;
      watchUntil = 0;
      return unveil();
    }
    if (watchUntil && clock.now() > watchUntil) watchUntil = 0;
    if (boardJumped(seen, board(W, H), H)) {
      fresh = true;
      arrange();
    }
    fresh = false;
    if (veil) unveil();
  }

  // The snap flow reports a cut only when a new word starts on the same
  // frame, and the toast stays quiet for a caption that is up.
  function catchCut() {
    if (app.flow !== hearing || app.radioShown !== "call" || radio.hidden) hearing = null;
    else if (hearing.cut) cut();
    else if (hearing.stage !== "call") hearing = null;
  }

  const src = radio.querySelector(".radio-src");
  const srcIcon = h("span", { class: "hud-radio-ico" });
  const srcTag = h("span", { class: "hud-radio-tag", "aria-hidden": "true" });
  const cutNote = h("span", { class: "hud-radio-cut", text: CUT });
  const srcNote = h("span", { class: "hud-radio-note" });
  const wave = h("span", { class: "hud-wave", "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i"));
  src.prepend(srcIcon);
  src.append(srcTag, srcNote, wave);
  radio.classList.add("hud-radio");
  radio.dataset.form = form;
  let words = [];
  let groups = [];
  let saidN = -1;
  let total = 0; // lines in the caption
  let replay = false; // the caption is the call heard again
  let source = null; // the flow whose call is up
  let settleT = null;
  const finished = () => {
    radio.classList.add("done");
    for (const g of groups) g.el.classList.remove("now");
    for (const w of words) w.el.classList.remove("now");
  };

  function caption(lines, who, relay) {
    const s = radioSource(who, relay);
    srcIcon.replaceChildren(icon(s.icon));
    radioMeta.textContent = s.name;
    srcTag.textContent = radioTag(who, relay);
    srcNote.textContent = s.note;
    words = [];
    total = (lines || []).length;
    groups = callGroups(lines).map((g) => {
      const el = h(
        "span",
        { class: `hud-cg hud-cg-${g.id}` },
        g.label ? h("span", { class: "hud-cg-label", text: g.label }) : null,
        g.lead ? h("span", { class: "hud-cg-pre", text: g.lead }) : null,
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
      return { el, words: g.words, from: g.words[0].i, to: g.words[g.words.length - 1].i };
    });
    clear(radioText).append(...groups.map((g) => g.el));
    clock.cancel(settleT);
    radio.classList.remove("cut", "whole", "done", "hud-away");
    radio.classList.toggle("relay", !!relay);
    radio.hidden = false;
    const flow = (!relay && app && app.flow) || null;
    source = flow && flow.script && flow.script.lines === lines ? flow : null;
    // Kept here: the flow forgets it was a replay as soon as it ends.
    replay = !relay && (radioTag(who, relay) === "Replay" || !!(source && (source.lineReplay || source.replaying)));
    saidN = -1;
    said(0);
    placed.delete("radio");
    forget();
    held = home = seen = null;
    fresh = true;
    watchUntil = 0;
    hearing = source && !replay && source.plan && !source.plan.noCut ? source : null;
    // A replay of a cut call says so from its first frame and holds its size.
    if (replay && source && source.cut) markCut(true);
    unveil();
    appear();
    // The camera cuts to this snap on the next frame: wait for it there.
    if (fresh && board && app && app.cut && radioShape(layout.w, layout.h) !== "wide") {
      radio.dataset.wait = "1";
      veil = clock.later(unveil, 250);
    }
  }

  function said(n) {
    // When a replay ends the flow reports where the first call was cut,
    // which says nothing of the call heard after a kill or an audible.
    if (replay && source && source.cut && source.stage !== "call") n = total;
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
    if (words.length && n > words[words.length - 1].i) settleT = clock.later(finished, 500);
  }

  function markCut(whole) {
    radio.classList.add("cut");
    radio.classList.toggle("whole", whole);
    srcNote.textContent = CUT;
    // The compact caption says so where the unheard words were.
    for (const g of groups) g.el.classList.toggle("lost", !whole && saidN <= g.from);
    radioText.append(cutNote);
  }

  function cut() {
    hearing = null;
    if (radio.classList.contains("cut")) return;
    // The flow reports an old cut on every replay. Nothing cuts a replay:
    // its words stay and light up as they are spoken.
    if (replay) markCut(true);
    else {
      if (source && source.cut && source.cutAt >= 0) said(source.cutAt);
      clock.cancel(settleT);
      finished();
      markCut(!dropsUnheard(groups, saidN));
    }
    const was = held;
    forget();
    held = home = null;
    // It keeps its place and its edge, shrinking around the words heard.
    if (was && !radio.hidden) {
      let cap = Math.min(was.cap, Math.max(was.w + 2, 240 * was.z));
      let s = shape(was.form, cap, was.min);
      if (s.h > was.h && cap < was.cap) {
        cap = was.cap;
        s = shape(was.form, cap, was.min);
      }
      const left = was.left + (was.w - s.w) / 2;
      const top = was.side === "over" || was.side === "low" ? was.top + was.h - s.h : was.top;
      const next = { ...was, cap, w: s.w, h: s.h, left, top };
      if (mayHold(next, { W: layout.w, H: layout.h, z: scale(), obs: fixed() })) settle(next, was.obs, was.moved);
    }
    arrange();
  }

  return { caption, said, cut, placeRadio, keepClear };
}
