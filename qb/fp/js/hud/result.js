// After the whistle: the result, its grade and breakdown, and the replay controls.
// The bar is built once a play and patched in place after that.
import { h, kbd, clear } from "../../../js/ui/dom.js";
import { cue, icon, replayAngles } from "./kit.js";
import { keyCode } from "../controls/keys.js";
import { outcomeOf, gradeOf, reasonOf, breakdownOf, tapeCaption, timelineMarks, transportState, clockOf, holdFor, toolOf } from "./result-model.js";
import { breakdownHead, breakdownBody, chip, situationCard } from "./result-breakdown.js";
import { situationOf } from "./result-situation.js";
import { createTapeControl, BEAT_HOLD_MS } from "./result-tape.js";

export const part = "result";
export { cue };

const setText = (el, t) => {
  if (el.textContent !== t) el.textContent = t;
};
const setAttr = (el, k, v) => {
  if (el.getAttribute(k) !== v) el.setAttribute(k, v);
};
const show = (el, on) => {
  if (el.hidden === !!on) el.hidden = !on;
};
const speedText = (v) => `${v}×`;

function button(cls, props, ...kids) {
  return h("button", { class: `hud-btn ${cls}`, type: "button", ...props }, ...kids);
}

// A timeline: a native range over a drawn track, so pointer, touch and
// assistive tech all work, with the fill and thumb moved by transform.
function timeline({ label, onSeek, onGrab, onDrop, dataset }) {
  const fill = h("i", { class: "rs-fill" });
  const thumb = h("i", { class: "rs-thumb" });
  const marks = h("div", { class: "rs-marks", "aria-hidden": "true" });
  const range = h("input", { class: "rs-range", type: "range", min: "0", max: "1", step: "0.016", value: "0", dataset, "aria-label": label });
  const el = h("div", { class: "rs-track" }, h("div", { class: "rs-rail" }, h("div", { class: "rs-bar" }, fill), marks, h("div", { class: "rs-slide" }, thumb)), range);
  let dur = 1;
  let drawn = -1;
  let dragging = false;
  const drop = () => {
    if (!dragging) return;
    dragging = false;
    el.classList.remove("drag");
    if (onDrop) onDrop();
  };
  range.addEventListener("pointerdown", () => {
    dragging = true;
    el.classList.add("drag");
    onGrab();
  });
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
    reset() {
      dragging = false;
      el.classList.remove("drag");
    },
    setup(d, list) {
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
    draw(t, held) {
      const f = Math.round((Math.min(dur, Math.max(0, t)) / dur) * 1000) / 10;
      if (f === drawn) return;
      drawn = f;
      const x = `translateX(${f}%)`;
      fill.style.transform = `scaleX(${f / 100})`;
      thumb.parentNode.style.transform = x;
      if (!dragging && !held) range.value = t.toFixed(3);
    },
  };
}

function transport({ what, onToggle, onRestart, onSpeed, onSeek, onGrab, onDrop, dataset = {} }) {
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
    draw(t, dur, want, held) {
      track.draw(t, held);
      const n = Math.round(Math.min(dur, Math.max(0, t)) * 10);
      if (n !== tenth) {
        tenth = n;
        time.textContent = clockOf(n / 10, dur);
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
      speedLabel.textContent = speedText(v);
      speed.setAttribute("aria-pressed", String(changed));
      speed.setAttribute("aria-label", `Speed ${v}×`);
    },
  };
}

function headline(o) {
  return [
    h("strong", { class: `rs-what${o.tone ? ` ${o.tone}` : ""}`, text: o.title }),
    o.yards ? h("span", { class: "rs-yds hud-num" }, o.yards, h("small", { text: o.yards === "+1" || o.yards === "-1" ? "yd" : "yds" })) : null,
    o.target ? h("span", { class: "rs-to" }, h("small", { text: "to" }), h("b", { class: "rs-man", text: o.target })) : null,
    ...o.tags.map((t) => chip(t.text, t.tone)),
  ].filter(Boolean);
}

// A Situation's button, reworded in place as a name over its detail.
function dress(b) {
  const first = b.firstChild;
  if (!first || first.nodeType !== 3) return "";
  const label = first.textContent;
  const t = toolOf(label);
  if (!t.detail && t.name === label) return t.group;
  b.setAttribute("aria-label", label);
  first.replaceWith(h("span", { class: "rs-tool-text" }, h("span", { text: t.name }), t.detail ? h("small", { class: t.tone, text: t.detail }) : null));
  return t.group;
}

const GROUP = { clock: "Clock", kick: "Kick" };
function dressTools(el) {
  if (!el.classList.contains("sit-tools")) return dress(el), el;
  const groups = new Map();
  for (const b of [...el.children]) {
    const g = dress(b);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(b);
  }
  clear(el).append(...[...groups].map(([g, list]) => h("div", { class: "rs-tool-group", role: "group", "aria-label": GROUP[g] || "Options" }, GROUP[g] ? h("span", { class: "hud-label", "aria-hidden": "true", text: GROUP[g] }) : null, list)));
  return el;
}

// host: { app, flow, bar, panel, scroll, foot, tapeEl, lowerEl, dt, now(),
//   keysFree(), active(), speed(), dragging(on?), toggleBreakdown(), toggleSpeed(),
//   primary(), toggleCam(), cam(), stopTape(), eyes(s), footprint(s),
//   scrubbed(), redraw(), refresh(), quiet() }
export function createResultHud(host) {
  const { app, flow, bar, panel, scroll, foot, tapeEl, lowerEl, dt } = host;
  bar.classList.add("rs-slab");
  tapeEl.classList.add("rs-tape");
  tapeEl.setAttribute("data-fp-ui", "");
  lowerEl.classList.add("rs-lower");

  // ---------------------------------------------------------------- the bar
  const line = h("div", { class: "rs-line" });
  const why = h("p", { class: "rs-reason" });
  const cov = h("span", { class: "rs-cov" });
  const gradeNum = h("b", { class: "hud-num" });
  const gradeWord = h("span");
  const grade = h("div", { class: "fp-all22-grade rs-grade", role: "status" }, h("small", { class: "rs-grade-name", text: "Decision grade" }), gradeNum, gradeWord);
  const more = button("rs-more", { dataset: { breakdownBtn: "" }, "aria-expanded": "false", "aria-keyshortcuts": "B", onclick: () => host.toggleBreakdown() }, icon("list"), h("span", { text: "Breakdown" }), kbd("B"));
  const nextLabel = h("span");
  const nextSub = h("small", { class: "hud-num" });
  const next = button("primary rs-next", { "aria-keyshortcuts": "Space", onclick: () => host.primary() }, h("span", { class: "rs-next-text" }, nextLabel, nextSub), kbd("Space"));
  const actions = h("div", { class: "rs-actions" }, more, next);
  const top = h("div", { class: "rs-top" }, h("div", { class: "rs-say" }, h("div", { class: "rs-headline" }, line, h("div", { class: "rs-covbox" }, cov)), why), grade, actions);

  const loopDur = (lt) => Math.max(dt, lt.duration || app.frames.length * dt);
  const loop = transport({
    what: "replay",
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
  const tools = h("div", { class: "rs-tools", hidden: true });
  const root = h("div", { class: "rs-root" }, shot, top, deck, tools);

  let builtFor = null;
  let said = {};
  let toolsKey = "";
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
    if (tape.active) return syncTape();
    if (bar.hidden || !builtFor) return;
    const lt = flow.loopTape;
    if (!lt) return;
    const dur = loopDur(lt);
    loop.draw(Math.min(dur, lt.t), dur, transportState(lt), host.dragging());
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
    if (typeof a.subscribe === "function") unsub = a.subscribe(() => builtFor && syncCams());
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

  // ----------------------------------------------------------- fill the bar
  // v: { s, entry, grading, slow, open, next: { label, sub, quiet } | null, tools: [el] | null, over }
  function render(v) {
    const { s, entry } = v;
    watchAngles();
    if (builtFor !== s || root.parentNode !== bar) {
      builtFor = s;
      said = {};
      toolsKey = null;
      deckFor = null;
      loop.reset();
      clear(tools);
      for (const old of actions.querySelectorAll(".rs-hold")) old.remove();
      clear(bar).append(root);
      bar.classList.remove("enter");
      bar.classList.add("enter");
    }
    const overKind = v.over ? v.over.kind : "";
    if (said.entry !== entry || said.grading !== v.grading || said.slow !== v.slow || said.over !== overKind) {
      said = { entry, grading: v.grading, slow: v.slow, over: overKind };
      const o = outcomeOf(s, entry, { over: v.over });
      const g = entry ? gradeOf(entry.grade) : null;
      const r = g ? reasonOf(s, entry) : null;
      // A tag the reason goes on to explain is left to the reason.
      if (r) o.tags = o.tags.filter((t) => !(r.link && o.kind === "incomplete" && !t.tone) && !r.text.toLowerCase().includes(t.text.toLowerCase()));
      clear(line).append(...headline(o));
      bar.dataset.tier = g ? g.tier : "none";
      bar.dataset.kind = o.kind;
      bar.classList.toggle("rs-wait", !!v.grading);
      setText(cov, (entry && entry.grade.coverage) || (v.grading ? "" : s.coverageName || ""));
      show(grade, !!(g || v.grading));
      grade.className = `fp-all22-grade rs-grade ${g ? `g-${g.tier}` : "grading"}`;
      if (g) {
        setText(gradeNum, g.text);
        setText(gradeWord, g.label);
        grade.setAttribute("aria-label", `Decision grade ${g.text}, ${g.label}`);
        clear(why).append(...(r.link ? [r.text, " ", h("span", { class: "rs-link" }, h("i", { "aria-hidden": "true" }), r.link)] : r.tag ? [h("span", { class: "rs-qual", text: r.tag }), " ", r.text] : [r.text]));
        why.title = r.full;
      } else {
        setText(gradeNum, "");
        setText(gradeWord, v.slow ? "Still grading…" : "Grading…");
        grade.setAttribute("aria-label", gradeWord.textContent);
        clear(why).append(v.grading ? (v.slow ? "The answer key for your calls is still being worked out." : "Checking this play against the answer key.") : "");
        why.title = "";
      }
      show(why, !!why.firstChild && why.textContent !== "");
    }

    show(more, !!(entry || v.grading));
    show(teach, !!entry);
    if (more.disabled !== !!v.grading) more.disabled = !!v.grading;
    setAttr(more, "aria-expanded", String(!!v.open));

    show(next, !!v.next);
    if (v.next) {
      setText(nextLabel, v.next.label);
      setText(nextSub, v.next.sub || "");
      show(nextSub, !!v.next.sub);
      next.classList.toggle("primary", !v.next.quiet);
      if (next.disabled !== !!v.grading) next.disabled = !!v.grading;
    }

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
    } else show(shot, false);

    // A drive's one way on takes the primary action's place; a choice of two
    // gets a row of its own under the result.
    const list = v.tools || [];
    const key = list.map((el) => el.outerHTML).join("");
    if (key !== toolsKey) {
      toolsKey = key;
      for (const old of actions.querySelectorAll(".rs-hold")) old.remove();
      clear(tools);
      const choice = !v.next && list.length > 1;
      tools.classList.toggle("rs-choice", choice);
      root.classList.toggle("choosing", choice);
      if (choice) top.after(tools);
      else root.append(tools);
      list.forEach(dressTools);
      tools.classList.toggle("crowded", !choice && list.reduce((n, el) => n + (el.classList.contains("sit-tools") ? el.querySelectorAll("button").length : 1), 0) > 4);
      if (!v.next && list.length === 1) {
        list[0].classList.add("rs-hold");
        actions.append(list[0]);
      } else tools.append(...list);
    }
    show(tools, tools.childElementCount > 0);
  }

  function close() {
    if (!builtFor && !bar.firstChild) return;
    builtFor = null;
    loop.reset();
    clear(bar);
  }

  // ---------------------------------------------------------- the breakdown
  const head = h("div", { class: "rs-head" });
  let card = null;
  let cardFor = null;

  function breakdown(s, entry) {
    if (cardFor !== entry) {
      const model = breakdownOf(s, entry, { eyes: host.eyes(s) });
      cardFor = entry;
      card = breakdownBody(model);
      clear(head).append(...breakdownHead(model, () => host.toggleBreakdown()));
      panel.dataset.tier = model.grade.tier;
    }
    return card;
  }

  // The main game's Situation card gives way to the HUD's own.
  function ownCard(el) {
    if (!el || !el.classList.contains("sit-panel") || !app.game || !app.game.sitGame) return el;
    return situationCard(situationOf(app.game, { compact: el.classList.contains("sit-panel-compact") }));
  }

  // Put the cards in the side panel. The same breakdown stays as it is,
  // scrolled where it was. True when something new went in.
  function fill(cards, own) {
    panel.classList.toggle("rs-panel", !!own);
    panel.classList.toggle("rs-drive", !own);
    if (own) {
      if (head.parentNode !== panel) panel.prepend(head);
    } else {
      head.remove();
      delete panel.dataset.tier;
    }
    if (scroll.parentNode !== panel) panel.append(scroll, foot);
    const list = cards.filter(Boolean).map(ownCard);
    if (own && scroll.firstChild === own) {
      const rest = [...scroll.children].slice(1);
      const want = list.slice(1);
      if (rest.map((e) => e.outerHTML).join() !== want.map((e) => e.outerHTML).join()) {
        for (const e of rest) e.remove();
        scroll.append(...want);
      }
      return false;
    }
    clear(scroll).append(...list);
    scroll.scrollTop = 0;
    return true;
  }

  // --------------------------------------------------------- the teach tape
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

  // ---------------------------------------------------------- the lower third
  function lower(entry, s) {
    const o = outcomeOf(s, entry);
    const g = gradeOf(entry.grade);
    const r = reasonOf(s, entry);
    lowerEl.dataset.tier = g.tier;
    clear(lowerEl).append(
      h("span", { class: "rs-l-main" }, h("strong", { class: o.tone, text: o.title }), o.yards ? h("span", { class: "rs-yds hud-num", text: o.yards }) : null, o.target ? h("b", { class: "rs-man", text: o.target }) : null),
      h("span", { class: "rs-l-grade" }, h("b", { class: "hud-num", text: g.text }), h("span", {}, h("small", { text: "Decision grade" }), chip(r.tag || g.label)))
    );
  }

  // ------------------------------------------------------------------ keys
  // Keys the game leaves free after the whistle, and the ones whose meaning
  // these controls extend. Heard first, so the game's own handler never
  // acts on the same press.
  window.addEventListener(
    "keydown",
    (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || !host.keysFree()) return;
      const t = ev.target;
      if (t && (t.tagName === "SELECT" || t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && t.type !== "range"))) return;
      const code = keyCode(ev);
      const take = (fn, repeat = false) => {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (repeat || !ev.repeat) fn();
      };
      if (tape.active) {
        if (code === "KeyP") take(tToggle);
        else if (code === "KeyH") take(tSpeed);
        else if (code === "Home") take(tRestart);
        else if (code === "ArrowRight") take(tNext);
        else if (code === "ArrowLeft") take(tPrev);
        // The game itself stops the tape and turns the camera on these.
        else if (!ev.repeat && (code === "Space" || code === "KeyR" || code === "Escape")) cue("close");
        else if (!ev.repeat && code === "KeyV") cue("tab");
        return;
      }
      if (!builtFor || bar.hidden || !host.active()) return;
      if ((code === "ArrowUp" || code === "ArrowDown" || code === "PageUp" || code === "PageDown") && !panel.hidden && panel.classList.contains("rs-panel")) {
        const by = code.startsWith("Page") ? 320 : 90;
        return take(() => scroll.scrollBy({ top: code.endsWith("Up") ? -by : by }), true);
      }
      const lt = flow.loopTape;
      if (!lt) return;
      if (code === "Home") take(restartLoop);
      else if (code === "KeyP") take(toggleLoop);
      else if (code === "KeyV" && offered().length) take(nextCam);
      else if (!ev.repeat && code === "KeyV") cue("tab");
      else if (!ev.repeat && code === "KeyR" && app.lastEntry) cue("select");
    },
    { capture: true }
  );

  watchAngles();

  return { render, close, sync, breakdown, fill, onTape, openTape, closeTape, lower };
}
