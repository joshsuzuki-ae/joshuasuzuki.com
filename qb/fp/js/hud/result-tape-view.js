// The teach tape's caption and controls.
import { setText, setAttr, show, button } from "./result-kit.js";
import { h, kbd, clear } from "../../../js/ui/dom.js";
import { cue, icon } from "./kit.js";
import { tapeCaption, holdFor, closingBeat } from "./result-tape-model.js";
import { createTapeControl, BEAT_HOLD_MS } from "./result-tape.js";
import { transport, glides } from "./result-transport.js";
import { thins } from "./transport-lean.js";

export function createTapeView(host) {
  const { app, flow, tapeEl, dt } = host;
  tapeEl.classList.add("rs-tape");
  tapeEl.setAttribute("data-fp-ui", "");
  const tape = createTapeControl({ app, flow, now: host.now, dt });
  tapeEl.setAttribute("role", "region");
  tapeEl.setAttribute("aria-label", "Teach tape");
  let captions = [];
  let shownBeat = -2;
  const keep = (t) => t.replace(/(\d) (s|yd)\b/g, "$1\u00a0$2");
  const tCount = h("span", { class: "rs-t-count hud-sr" });
  const tStep = h("span", { class: "rs-t-step" });
  const tHead = h("strong", { class: "rs-t-head" });
  const tAside = h("span", { class: "rs-chip rs-t-aside" });
  const tText = h("span", { class: "rs-t-text" });
  const tLine = h("p", { class: "rs-t-line" }, tCount, tStep, " ", tHead, " ", tAside, " ", tText);
  // Unseen copies of every caption share the live one's cell, so the strip
  // keeps the height of the tallest from step to step.
  const tCap = h("div", { class: "rs-t-cap", "aria-live": "polite" });
  const roomFor = (c) =>
    h(
      "p",
      { class: "rs-t-room", "aria-hidden": "true" },
      h("span", { class: "rs-t-r-step", text: c.closing ? "" : c.title }),
      " ",
      h("strong", { class: "rs-t-r-head", text: keep(c.head) }),
      " ",
      c.aside ? h("span", { class: "rs-t-r-aside", text: c.aside }) : null,
      " ",
      keep(c.text)
    );
  const steps = h("div", { class: "rs-steps", role: "group", "aria-label": "Teach tape moments" });
  const act = (fn, sound = "select") => () => {
    if (fn() === false) return cue("error");
    cue(sound);
    host.redraw();
    syncTape();
  };
  const tToggle = () => {
    tape.toggle();
    cue(tape.paused ? "toggleOff" : "toggleOn");
    syncTape();
  };
  const tSpeed = act(() => tape.setSpeed(tape.speed === 0.5 ? 1 : 0.5), "adjust");
  const tRestart = act(() => tape.restart());
  const tNext = act(() => tape.next(), "tab");
  const tPrev = act(() => tape.prev(), "tab");
  const deckT = transport({
    what: "tape",
    lean: thins(host),
    dataset: { range: { all22Range: "" } },
    onToggle: tToggle,
    onRestart: tRestart,
    onSpeed: tSpeed,
    onGrab: () => {
      tape.pause();
      syncTape();
    },
    onSeek: (t) => {
      tape.seek(t);
      cue("scrub");
      host.redraw();
      syncTape();
    },
  });
  const prevBtn = button("sm icon quiet rs-t-prev", { "aria-label": "Previous moment", "aria-keyshortcuts": "ArrowLeft", title: "Previous moment (←)", onclick: tPrev }, icon("chevLeft"));
  const nextBtn = button("sm icon quiet rs-t-next", { "aria-label": "Next moment", "aria-keyshortcuts": "ArrowRight", title: "Next moment (→)", onclick: tNext }, icon("chevRight"));
  const turnCam = () => {
    cue("tab");
    host.toggleCam();
  };
  const tCamLabel = h("span");
  const tCam = button("sm rs-t-cam", { title: "Switch camera (V)", onclick: turnCam }, icon("camera"), tCamLabel, kbd("V"));
  const stopTape = () => {
    if (host.stopTape() !== false) cue("close");
  };
  const tStop = button("sm rs-t-stop", { "aria-label": "Stop tape", "aria-keyshortcuts": "Space", title: "Stop tape (Space)", onclick: () => stopTape() }, icon("stop"), h("span", { text: "Stop" }), kbd("Space"));
  const tRoot = h("div", { class: "rs-t-root" }, tCap, steps, h("div", { class: "rs-deck rs-t-deck" }, prevBtn, deckT.play, nextBtn, deckT.restart, deckT.track.el, deckT.time, deckT.speed, tCam, tStop));
  // The pointer over the tape's controls leaves the helmet's view alone.
  tRoot.addEventListener("pointermove", (ev) => {
    if (ev.pointerType === "mouse") ev.stopPropagation();
  });

  // The strip's height on the stage, for what sits above it (the yardage
  // readout on short screens). Measured only when the strip changes size.
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(([e]) => {
      const box = e.borderBoxSize && e.borderBoxSize[0];
      const tall = Math.ceil(box ? box.blockSize : e.contentRect.height);
      if (tall > 0 && tapeEl.parentElement) tapeEl.parentElement.style.setProperty("--rs-tape-h", `${tall}px`);
    }).observe(tapeEl, { box: "border-box" });
  }

  function openTape() {
    if (!app.replay) return false;
    const s = app.state;
    const entry = app.lastEntry;
    if (tape.attach((beats, dur) => closingBeat(beats, s, entry, dur))) {
      captions = tape.beats.map((b) => ({ ...tapeCaption(b, s, entry, b.title === "Release" ? host.eyes(s) : null), closing: !!b.closing }));
      tape.setHolds(captions.map((c) => holdFor(c, BEAT_HOLD_MS)));
      shownBeat = -2;
      deckT.reset();
      const dur = Math.max(dt, tape.duration);
      deckT.track.setup(
        dur,
        tape.beats.map((b, k) => ({ at: tape.timeOf(k) / dur, label: "", kind: "beat" }))
      );
      deckT.track.el.classList.remove("marked");
      clear(tCap).append(tLine, ...captions.map(roomFor));
      clear(steps).append(...captions.map((c, k) => h("button", { class: "rs-step", type: "button", "aria-label": `${k + 1}. ${c.title}`, title: c.title, onclick: act(() => tape.jump(k), "tab") }, h("i", { text: String(k + 1) }), h("span", { text: c.title }))));
      host.quiet();
    }
    if (tRoot.parentNode !== tapeEl) clear(tapeEl).append(tRoot);
    show(tapeEl, true);
    setText(tCamLabel, host.cam() === "sky" ? "All-22" : "Helmet");
    setAttr(tCam, "aria-label", `Camera: ${tCamLabel.textContent}. Switch camera`);
    syncTape();
    return true;
  }

  function closeTape() {
    if (tRoot.parentNode !== tapeEl) return;
    tape.detach();
    deckT.reset();
    tapeEl.hidden = true;
    clear(tapeEl);
  }

  function onTape(beat) {
    if (!app.replay) return closeTape();
    if (!app.lastEntry) return;
    openTape();
    tape.reached(!!beat);
    syncTape();
  }

  function syncTape() {
    if (!tape.active) return deckT.track.rest();
    deckT.draw(tape.t, Math.max(dt, tape.duration), tape.paused ? "play" : "pause", false, !tape.paused && !tape.holding && glides(host) ? tape.speed : 0);
    deckT.pace(tape.speed, tape.speed !== 0.5);
    const k = tape.beat;
    if (tRoot.classList.contains("between") === tape.holding) tRoot.classList.toggle("between", !tape.holding);
    if (k === shownBeat) return;
    shownBeat = k;
    const c = captions[Math.max(0, k)] || { title: "", head: "", text: "", aside: "" };
    setText(tCount, captions.length ? `${Math.max(0, k) + 1} / ${captions.length}` : "");
    setText(tStep, c.title);
    // "Sacked -8" names its own step.
    tStep.classList.toggle("quiet", !!c.closing);
    setText(tHead, keep(c.head));
    setText(tAside, c.aside);
    show(tAside, !!c.aside);
    setText(tText, keep(c.text));
    // Two names for one fade start it over without measuring anything.
    setAttr(tLine, "data-in", tLine.dataset.in === "a" ? "b" : "a");
    [...steps.children].forEach((b, i) => {
      b.classList.toggle("on", i === k);
      b.classList.toggle("past", i < k);
      setAttr(b, "aria-current", i === k ? "step" : "false");
    });
    nextBtn.disabled = k >= captions.length - 1;
  }

  // True when the tape is up and the key is its to hear.
  function key(ev, code, take) {
    if (!tape.active) return false;
    if (code === "KeyP") take(tToggle);
    else if (code === "KeyH") take(tSpeed);
    else if (code === "Home") take(tRestart);
    else if (code === "ArrowRight") take(tNext);
    else if (code === "ArrowLeft") take(tPrev);
    // The game itself stops the tape and turns the camera on these.
    else if (!ev.repeat && (code === "Space" || code === "KeyR" || code === "Escape")) cue("close");
    else if (!ev.repeat && code === "KeyV") cue("tab");
    return true;
  }

  return { openTape, closeTape, onTape, syncTape, key, active: () => !!tape.active };
}
