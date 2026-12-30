// The replay transport: timeline, play controls and camera switch.
import { setText, setAttr, show, button } from "./result-kit.js";
import { h, kbd, clear } from "../../../js/ui/dom.js";
import { cue, icon, replayAngles } from "./kit.js";
import { timelineMarks, transportState, clockOf } from "./result-transport-model.js";
import { putText } from "./text.js";
import { createGlide, GLIDE } from "./transport-glide.js";
import { LEAN, thins, leanTenth, touched } from "./transport-lean.js";

const speedText = (v) => `${v}×`;

// Whether the game runs in real time, so the bar may glide (transport-glide.js).
export const glides = (host) => !!host.realtime && host.realtime();

// A timeline: a native range over a drawn track, so pointer, touch and
// assistive tech all work, with the fill and thumb moved by transform.
function timeline({ label, onSeek, onGrab, onDrop, dataset }) {
  const fill = h("i", { class: "rs-fill" });
  const thumb = h("i", { class: "rs-thumb" });
  const marks = h("div", { class: "rs-marks", "aria-hidden": "true" });
  const range = h("input", { class: "rs-range", type: "range", min: "0", max: "1", step: "0.016", value: "0", dataset, "aria-label": label });
  const slide = h("div", { class: "rs-slide" }, thumb);
  const el = h("div", { class: "rs-track" }, h("div", { class: "rs-rail" }, h("div", { class: "rs-bar" }, fill), marks, slide), range);
  const glide = createGlide(fill, slide);
  let dur = 1;
  let drawn = -1;
  let dragging = false;
  let owed = null; // where a running bar is, not yet told to the range
  let toldAt = 0;
  let thinned = false; // whether the range input is being left behind
  const always = touched();
  const tell = () => {
    if (owed === null) return;
    range.value = owed.toFixed(3);
    owed = null;
  };
  const rest = () => {
    if (glide.stop()) drawn = -1;
    owed = null;
    thinned = false;
  };
  range.addEventListener("focus", tell);
  range.addEventListener("keydown", tell);
  const drop = () => {
    if (!dragging) return;
    dragging = false;
    el.classList.remove("drag");
    if (onDrop) onDrop();
  };
  range.addEventListener("pointerdown", () => {
    tell();
    dragging = true;
    el.classList.add("drag");
    onGrab();
  });
  range.addEventListener("input", () => (owed = null));
  range.addEventListener("input", (ev) => onSeek(Number(ev.target.value)));
  range.addEventListener("change", drop);
  range.addEventListener("pointerup", drop);
  range.addEventListener("pointercancel", drop);
  range.addEventListener("lostpointercapture", drop);
  return {
    el,
    range,
    get dragging() {
      return dragging;
    },
    rest,
    reset() {
      rest();
      dragging = false;
      el.classList.remove("drag");
    },
    setup(d, list) {
      rest();
      dur = d;
      drawn = -1;
      range.max = d.toFixed(3);
      el.classList.toggle("marked", list.length > 0);
      // Neighbours lean away from each other so their labels stay apart.
      clear(marks).append(
        ...list.map((m, i) => {
          const prev = list[i - 1];
          const next = list[i + 1];
          const lean = next && next.at - m.at < 0.22 ? " lean-l" : prev && m.at - prev.at < 0.22 ? " lean-r" : m.at > 0.94 ? " lean-l" : m.at < 0.06 ? " lean-r" : "";
          return h("span", { class: `rs-mark ${m.kind}${lean}`, vars: { "--at": `${(m.at * 100).toFixed(2)}%` } }, h("em", { text: m.label }));
        })
      );
    },
    // `rate` is how fast `t` runs in real time, or 0 to draw it here and now.
    draw(t, held, rate = 0, lean = false) {
      const was = glide.on;
      const thin = lean && rate > 0 && !dragging && !held;
      if (glide.follow(t, dur, dragging || held || thin ? 0 : rate)) {
        owed = t;
        thinned = false;
        const now = glide.now();
        if (always || !was || now - toldAt >= GLIDE.range) {
          toldAt = now;
          tell();
        }
        return;
      }
      if (was) {
        drawn = -1;
        owed = null;
      }
      if (thin) {
        owed = t;
        const now = performance.now();
        if (always || !thinned || now - toldAt >= LEAN.range) {
          toldAt = now;
          tell();
        }
        thinned = true;
      } else if (thinned) {
        thinned = false;
        drawn = -1;
        owed = null;
      }
      const f = Math.round((Math.min(dur, Math.max(0, t)) / dur) * 1000) / 10;
      if (f === drawn) return;
      drawn = f;
      const x = `translateX(${f}%)`;
      fill.style.transform = `scaleX(${f / 100})`;
      slide.style.transform = x;
      if (!dragging && !held && !thin) range.value = t.toFixed(3);
    },
  };
}

export function transport({ what, onToggle, onRestart, onSpeed, onSeek, onGrab, onDrop, dataset = {}, lean = null }) {
  const play = button("sm rs-play", { dataset: dataset.toggle, "aria-keyshortcuts": "P", title: "Play or pause (P)", onclick: onToggle }, icon("play", "rs-i-play"), icon("pause", "rs-i-pause"), kbd("P"));
  const restart = button("sm icon quiet rs-restart", { "aria-label": `Restart ${what}`, "aria-keyshortcuts": "Home", title: "Restart (Home)", onclick: onRestart }, icon("restart"));
  const track = timeline({ label: `${what === "replay" ? "All-22 replay" : "Teach tape"} timeline`, onSeek, onGrab, onDrop, dataset: dataset.range });
  const time = h("span", { class: "rs-time hud-num", dataset: dataset.time });
  const speedLabel = h("span", { class: "hud-num" });
  const speed = button("sm rs-speed", { dataset: dataset.speed, "aria-keyshortcuts": "H", title: "Playback speed (H)", onclick: onSpeed }, speedLabel, kbd("H"));
  let state = "";
  let tenth = -1;
  let pace = 0;
  return {
    play,
    restart,
    track,
    time,
    speed,
    reset() {
      state = "";
      tenth = -1;
      pace = 0;
      track.reset();
    },
    draw(t, dur, want, held, rate = 0) {
      const thin = rate > 0 && !held && !track.dragging && t < dur && !!lean && lean();
      track.draw(t, held, rate, thin);
      const n = thin ? leanTenth(t, dur, rate) : Math.round(Math.min(dur, Math.max(0, t)) * 10);
      if (n !== tenth) {
        tenth = n;
        putText(time, clockOf(n / 10, dur));
      }
      if (want !== state) {
        state = want;
        play.dataset.state = want;
        play.setAttribute("aria-label", `${want === "play" ? "Play" : "Pause"} ${what}`);
      }
    },
    pace(v, changed) {
      if (v === pace) return;
      pace = v;
      putText(speedLabel, speedText(v));
      speed.setAttribute("aria-pressed", String(changed));
      speed.setAttribute("aria-label", `Speed ${v}×`);
    },
  };
}

// The replay's deck and camera switch. `built()` says a play's bar is up.
export function createDeck(host, built) {
  const { app, flow, dt } = host;
  const loopDur = (lt) => Math.max(dt, lt.duration || app.frames.length * dt);
  const loop = transport({
    what: "replay",
    lean: thins(host),
    dataset: { toggle: { all22Toggle: "" }, range: { all22Range: "" }, time: { all22Time: "" }, speed: { all22Speed: "" } },
    onToggle: () => toggleLoop(),
    onRestart: () => restartLoop(),
    onSpeed: () => host.toggleSpeed(),
    onGrab: () => {
      host.dragging(true);
      flow.toggleLoopPause(true);
      sync();
    },
    onDrop: () => host.dragging(false),
    onSeek: (t) => {
      flow.setLoopTime(t);
      cue("scrub");
      sync();
      host.scrubbed();
    },
  });
  const cams = h("div", { class: "rs-cams", role: "group", "aria-label": "Replay camera" });
  const shot = h("span", { class: "rs-shot", hidden: true });
  const teach = button(
    "sm quiet rs-teach",
    {
      "aria-label": "Teach tape",
      "aria-keyshortcuts": "R",
      title: "Teach tape (R)",
      onclick: () => {
        if (!app.lastEntry || !flow.loopTape) return;
        cue("select");
        flow.startReplay();
      },
    },
    icon("film"),
    h("span", { text: "Teach tape" }),
    kbd("R")
  );
  const deck = h("div", { class: "rs-deck" }, loop.play, loop.restart, loop.track.el, loop.time, loop.speed, teach, cams);

  let deckFor = null;
  let camsKey = "";
  let camBtns = [];
  let camCycle = null;
  let angles = null;
  let unsub = null;

  function toggleLoop() {
    const lt = flow.loopTape;
    if (!lt) return;
    // Held on the last frame the button offers play, and play starts over.
    if (transportState(lt) === "play") {
      if (lt.holding && !lt.paused) flow.setLoopTime(0);
      flow.toggleLoopPause(false);
      cue("toggleOn");
    } else {
      flow.toggleLoopPause(true);
      cue("toggleOff");
    }
    host.redraw();
    sync();
  }

  function restartLoop() {
    if (!flow.loopTape) return;
    flow.setLoopTime(0);
    flow.toggleLoopPause(false);
    cue("select");
    host.redraw();
    sync();
  }

  function sync() {
    const lt = built() ? flow.loopTape : null;
    if (!lt) return loop.track.rest();
    const dur = loopDur(lt);
    const lp = app.loopReplay;
    loop.draw(Math.min(dur, lt.t), dur, transportState(lt), host.dragging(), lp && !lt.holding && !lt.paused && glides(host) ? lp.speed : 0);
    const v = host.speed();
    loop.pace(v, v !== 1);
  }

  // ------------------------------------------------------------ the cameras
  function watchAngles() {
    const a = replayAngles();
    if (a === angles) return;
    if (unsub) unsub();
    unsub = null;
    angles = a;
    camsKey = "";
    if (!a) return;
    a.ownControl = true;
    if (typeof a.subscribe === "function") unsub = a.subscribe(() => built() && syncCams());
  }

  const offered = () => (angles && angles.available && typeof angles.list === "function" ? angles.list() || [] : []);

  function pickCam(id) {
    if (offered().length) {
      if (angles.current === id) return;
      if (angles.select(id) === false) return cue("error");
    } else if ((host.cam() === "sky") !== (id === "all22")) host.toggleCam();
    else return;
    cue("tab");
    syncCams();
    host.redraw();
    host.refresh();
  }

  function nextCam() {
    if (!offered().length) return false;
    angles.next();
    cue("tab");
    syncCams();
    host.redraw();
    host.refresh();
    return true;
  }

  function syncCams() {
    const extra = offered();
    const list = extra.length
      ? extra
      : [
          { id: "all22", label: "All-22", title: "Film camera over the whole field" },
          { id: "helmet", label: "Helmet", title: "Helmet camera" },
        ];
    const cur = extra.length ? angles.current : host.cam() === "sky" ? "all22" : "helmet";
    const key = list.map((c) => `${c.id}:${c.label}`).join("|");
    if (key !== camsKey) {
      camsKey = key;
      camBtns = list.map((c) => {
        const b = h("button", { class: "rs-cam", type: "button", title: c.title || c.label, "aria-label": c.title || c.label, "aria-pressed": "false", onclick: () => pickCam(c.id) }, c.label);
        b.camId = c.id;
        return b;
      });
      const cyc = h("span");
      camCycle = button("sm rs-cycle", { onclick: () => nextCam() || pickCam(host.cam() === "sky" ? "helmet" : "all22") }, icon("camera"), cyc, kbd("V"));
      camCycle.label = cyc;
      clear(cams).append(h("div", { class: "rs-seg" }, camBtns), h("span", { class: "rs-seg-key" }, kbd("V")), camCycle);
      deck.classList.toggle("many", list.length > 2);
    }
    for (const b of camBtns) setAttr(b, "aria-pressed", String(b.camId === cur));
    const now = list.find((c) => c.id === cur) || list[0];
    setText(camCycle.label, now.label);
    setAttr(camCycle, "aria-label", `Camera: ${now.label}. Switch camera`);
    const name = extra.length && angles.shot ? String(angles.shot) : "";
    setText(shot, name);
    show(shot, !!name);
  }

  function reset() {
    deckFor = null;
    loop.reset();
  }

  function render(v) {
    const { s, entry } = v;
    show(teach, !!entry);
    const lt = flow.loopTape;
    const has = !!lt && app.frames.length > 0;
    // While the grade is awaited the deck keeps its room, so the bar holds still.
    show(deck, has || (!!v.grading && app.frames.length > 0));
    deck.classList.toggle("idle", !has);
    deck.inert = !has;
    if (has) {
      const key = `${app.frames.length}:${entry ? 1 : 0}`;
      if (deckFor !== key) {
        deckFor = key;
        loop.reset();
        const dur = loopDur(lt);
        loop.track.setup(dur, timelineMarks(host.footprint(s), dur, dt, s, entry));
      }
      syncCams();
      sync();
    } else {
      loop.track.rest();
      show(shot, false);
    }
  }

  function key(ev, code, take) {
    const lt = flow.loopTape;
    if (!lt) return;
    if (code === "Home") take(restartLoop);
    else if (code === "KeyP") take(toggleLoop);
    else if (code === "KeyV" && offered().length) take(nextCam);
    else if (!ev.repeat && code === "KeyV") cue("tab");
    else if (!ev.repeat && code === "KeyR" && app.lastEntry) cue("select");
  }

  watchAngles();
  return { deck, shot, render, sync, reset, watchAngles, key, close: () => loop.reset() };
}
