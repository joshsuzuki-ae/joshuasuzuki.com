// The teach tape's caption and controls.
import { setText, setAttr, show, button } from "./result-kit.js";
import { h, kbd, clear } from "../../../js/ui/dom.js";
import { cue, icon } from "./kit.js";
import { tapeCaption, holdFor } from "./result-tape-model.js";
import { createTapeControl, BEAT_HOLD_MS } from "./result-tape.js";
import { transport } from "./result-transport.js";

export function createTapeView(host) {
  const { app, flow, tapeEl, dt } = host;
  tapeEl.classList.add("rs-tape");
  tapeEl.setAttribute("data-fp-ui", "");
  const tape = createTapeControl({ app, flow, now: host.now, dt });
  let captions = [];
  let shownBeat = -2;
  const tStep = h("span", { class: "rs-t-step" });
  const tCount = h("span", { class: "rs-t-count hud-num" });
  const tHead = h("strong", { class: "rs-t-head" });
  const tAside = h("span", { class: "rs-chip" });
  const tText = h("p", { class: "rs-t-text" });
  const tCap = h("div", { class: "rs-t-cap", "aria-live": "polite" }, h("div", { class: "rs-t-title" }, h("span", { class: "rs-t-meta" }, icon("film"), h("span", { class: "hud-label", text: "Teach tape" }), tCount), tStep, tHead, tAside), tText);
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
  const prevBtn = button("sm icon quiet", { "aria-label": "Previous moment", "aria-keyshortcuts": "ArrowLeft", title: "Previous moment (←)", onclick: tPrev }, icon("chevLeft"));
  const nextBtn = button("sm icon quiet", { "aria-label": "Next moment", "aria-keyshortcuts": "ArrowRight", title: "Next moment (→)", onclick: tNext }, icon("chevRight"));
  const turnCam = () => {
    cue("tab");
    host.toggleCam();
  };
  const tCamLabel = h("span");
  const tCam = button("sm rs-t-cam", { title: "Switch camera (V)", onclick: turnCam }, icon("camera"), tCamLabel, kbd("V"));
  const stopTape = () => {
    if (host.stopTape() !== false) cue("close");
  };
  const tStop = button("sm rs-t-stop", { "aria-keyshortcuts": "Space", onclick: () => stopTape() }, icon("stop"), "Stop tape", kbd("Space"));
  const tRoot = h("div", { class: "rs-t-root" }, tCap, steps, h("div", { class: "rs-deck rs-t-deck" }, prevBtn, deckT.play, nextBtn, deckT.restart, deckT.track.el, deckT.time, deckT.speed, tCam, tStop));
  // The pointer over the tape's controls leaves the helmet's view alone.
  tRoot.addEventListener("pointermove", (ev) => {
    if (ev.pointerType === "mouse") ev.stopPropagation();
  });

  function openTape() {
    if (!app.replay) return false;
    if (tape.attach()) {
      const s = app.state;
      const entry = app.lastEntry;
      captions = tape.beats.map((b) => tapeCaption(b, s, entry, b.title === "Release" ? host.eyes(s) : null));
      tape.setHolds(captions.map((c) => holdFor(c, BEAT_HOLD_MS)));
      shownBeat = -2;
      deckT.reset();
      const dur = Math.max(dt, tape.duration);
      deckT.track.setup(
        dur,
        tape.beats.map((b, k) => ({ at: tape.timeOf(k) / dur, label: "", kind: "beat" }))
      );
      deckT.track.el.classList.remove("marked");
      clear(steps).append(...tape.beats.map((b, k) => h("button", { class: "rs-step", type: "button", onclick: act(() => tape.jump(k), "tab") }, h("i", { text: String(k + 1) }), h("span", { text: b.title }))));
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
    if (!tape.active) return;
    deckT.draw(tape.t, Math.max(dt, tape.duration), tape.paused ? "play" : "pause", false);
    deckT.pace(tape.speed, tape.speed !== 0.5);
    const k = tape.beat;
    if (tRoot.classList.contains("between") === tape.holding) tRoot.classList.toggle("between", !tape.holding);
    if (k === shownBeat) return;
    shownBeat = k;
    const c = captions[Math.max(0, k)] || { title: "", head: "", text: "", aside: "" };
    setText(tStep, c.title);
    setText(tCount, captions.length ? `${Math.max(0, k) + 1} / ${captions.length}` : "");
    setText(tHead, c.head);
    setText(tAside, c.aside);
    show(tAside, !!c.aside);
    setText(tText, c.text);
    [...steps.children].forEach((b, i) => {
      b.classList.toggle("on", i === k);
      b.classList.toggle("past", i < k);
      setAttr(b, "aria-current", i === k ? "step" : "false");
    });
    nextBtn.disabled = k >= captions.length - 1;
    tCap.classList.remove("in");
    void tCap.offsetWidth;
    tCap.classList.add("in");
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
