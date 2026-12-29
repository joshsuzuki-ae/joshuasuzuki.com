// The Ball card: the ball's way through the play as a short list. Each row is one
// step, and changing a row changes the play.
import { changeTo, dotsOf, hasSteps, holdersOf, isOurs, READS, removeStep, rpoOf, sendTo, setMode, setRead, stepsOf, writeHandoff } from "../sim/ball-steps.js";
import { canCarry, makeOption, matchPlayType, noRoutesNote, setRpo } from "./assign.js";
import { ballWords, troubleOn } from "../render/ball-marks.js";
import { $, app, setHidden, setText } from "./state.js";

const NOBODY = "";
const VERBS = { handoff: "hands to", pitch: "pitches to" };
const NOTE_GAP = 8; // pixels between a control and the note over the settings
const LIFT_MS = 60; // a finger counts as down until a little after its press has ended

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function picker(key, label, entries, value, change) {
  const select = el("select", "ctrl-select");
  select.dataset.ball = key;
  select.setAttribute("aria-label", label);
  for (const [v, text] of entries) select.append(new Option(text, v, false, v === value));
  select.addEventListener("change", () => change(select.value));
  return select;
}

function button(key, className, text, label, press) {
  const b = el("button", className, text);
  b.type = "button";
  b.dataset.ball = key;
  if (label) b.setAttribute("aria-label", label);
  b.addEventListener("click", press);
  return b;
}

const listOf = (names, joint) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} ${joint} ${names[names.length - 1]}` : names[0]);
const nameOf = (id) => app.spec.players.find((p) => p.id === id)?.label || "?";
const menBut = (...ids) => app.spec.players.filter((p) => !ids.includes(p.id)).sort((a, b) => canCarry(b) - canCarry(a)).map((p) => [p.id, p.label]);

// How far the settings have to scroll for the note to leave everything between two
// controls in sight, or as much of it as fits below the first one.
export function scrollPast(box, note, from, to) {
  const covers = note && note.bottom > box.top && note.top < box.bottom && note.right > box.left && note.left < box.right;
  const end = covers ? note.top : box.bottom;
  const top = from.top - NOTE_GAP - box.top;
  return top < 0 ? top : Math.max(0, Math.min(to.bottom + NOTE_GAP - end, top));
}

// edit(change, options) runs a change, redraws from it and saves it.
export function wireBallPanel({ edit }) {
  const line = $("[data-ball-line]");
  const list = $("[data-ball-list]");
  const add = $("[data-ball-option]");
  const settings = $("[data-inspector]");
  const note = $("[data-toast]");
  let shown = "";
  let fingers = 0;
  for (const type of ["touchstart", "touchend", "touchcancel"]) window.addEventListener(type, (ev) => (fingers = ev.touches.length), { capture: true, passive: true });

  const isBusy = () => fingers > 0 || !!app.gesture || !!document.activeElement?.matches("input[type=text], input[type=number], textarea");
  const rect = (node) => node.getBoundingClientRect();
  function keepClear(from, to = from) {
    if (!isBusy()) settings.scrollTop += scrollPast(rect(settings), note.hidden ? null : rect(note), rect(from), rect(to));
  }

  // A path was drawn: when the note about it lies over the option button, the button
  // moves out from under it. One that was out of sight anyway stays there.
  function drawn() {
    setTimeout(() => {
      if (add.hidden || note.hidden) return;
      const [box, over, b] = [settings, note, add].map(rect);
      if (b.bottom > over.top && b.top < over.bottom && b.top < box.bottom && b.right > over.left && b.left < over.right) keepClear(add);
    }, LIFT_MS);
  }

  // A row of a plain run stands for a step that is not written yet, so the change
  // writes it first and then looks it up by its place.
  const onStep = (late, i, change, options) => edit(() => {
    writeHandoff(app.spec);
    const steps = stepsOf(app.spec);
    change(app.spec, (late ? steps.after : steps.before)[i]);
  }, options);

  // Says whose paths the button drew, whose it left alone, and what is still wrong.
  function fix(late, i) {
    const options = {};
    onStep(late, i, (play, step) => {
      const path = (id) => JSON.stringify(dotsOf(play, id));
      const was = play.players.map((p) => path(p.id));
      const own = !isOurs(play, step.actorId);
      const wrong = troubleOn(play, step);
      sendTo(play, step);
      const fresh = play.players.filter((p, k) => path(p.id) !== was[k]);
      const by = nameOf(step.actorId);
      const left = troubleOn(play, step);
      const notes = [];
      if (fresh.length) notes.push(`${listOf(fresh.map((p) => p.label), "and")} ${fresh.length > 1 ? "have new paths" : "has a new path"}.`);
      if (own && !fresh.some((p) => p.id === step.actorId)) notes.push(`${by} keeps the one you drew.`);
      if (left) notes.push(left.kind === wrong?.kind ? `${left.text} Try the ball mark somewhere else on ${by}'s path.` : left.text);
      options.note = notes.join(" ");
    }, options);
  }

  // What a man does when his read says not to give it up.
  function nextFor(step) {
    const mine = stepsOf(app.spec).before.filter((s) => s.actorId === step.actorId);
    const next = mine[mine.findIndex((s) => s.id === step.id) + 1];
    const rpo = rpoOf(app.spec);
    if (next) return `goes on to ${nameOf(next.toId)}`;
    return rpo ? `throws to ${nameOf(rpo.toId)}` : "keeps it";
  }

  function stepRow(step, i, late, plain) {
    const { spec } = app;
    const at = `${late ? "after" : "before"}${i}`;
    const name = nameOf(step.actorId);
    const row = el("li", "ball-row");
    const top = el("div", "ball-line");
    if (!plain) top.append(el("span", "ball-num", String((late ? stepsOf(spec).before.length : 0) + i + 1)));
    top.append(el("span", "ball-who", name));
    if (late) top.append(el("span", "", "laterals to"));
    else top.append(picker(`${at}mode`, `How ${name} gives it up`, Object.entries(VERBS), step.mode, (mode) => onStep(late, i, (play, s) => setMode(play, s, mode))));
    top.append(picker(`${at}to`, `Who gets it from ${name}`, menBut(step.actorId), step.toId, (id) => onStep(late, i, (play, s) => changeTo(play, s, id))));
    if (!plain) top.append(button(`${at}remove`, "btn btn-ghost btn-sm ball-remove", "Remove", `Remove ${name} to ${nameOf(step.toId)}`, () => onStep(late, i, (play, s) => {
      removeStep(play, s.id);
      matchPlayType(play);
    })));
    row.append(top);

    // Only a run reads a defender. A read kept from when this was a run stays in the play.
    if (!late && spec.playType === "run" && step.actorId === spec.ballGraph.snapTo) {
      const reads = el("label", "ball-line ball-sub");
      reads.append(el("span", "", "Reads"));
      reads.append(picker(`${at}read`, `Who ${name} reads`, [[NOBODY, "nobody"], ...Object.entries(READS).map(([k, v]) => [k, v.toLowerCase()])], step.read || NOBODY, (key) => onStep(late, i, (play, s) => setRead(play, s, key || null))));
      row.append(reads);
      if (step.read) row.append(el("p", "ball-note", `If he goes for ${nameOf(step.toId)}, ${name} ${nextFor(step)}.`));
    }
    const trouble = plain ? null : troubleOn(spec, step, { asLast: !!app.gesture });
    if (trouble) {
      const warn = el("div", `ball-warn${trouble.illegal && !app.noFlags ? " is-illegal" : ""}`);
      warn.append(el("span", "", trouble.text));
      if (trouble.kind === "read") warn.append(button(`${at}fix`, "btn btn-ghost btn-sm", `Read the ${READS[trouble.read].toLowerCase()}`, "", () => onStep(late, i, (play, s) => setRead(play, s, trouble.read))));
      else if (!["twice", "never", "late"].includes(trouble.kind)) warn.append(button(`${at}fix`, "btn btn-ghost btn-sm", trouble.kind === "option" ? "Redraw the paths for me" : `Bring ${nameOf(step.toId)} to it`, "", () => fix(late, i)));
      row.append(warn);
    }
    return row;
  }

  // What happens when he has read a defender and still has the ball.
  function keepRow(name) {
    const { spec } = app;
    const { early } = holdersOf(spec);
    const rpo = rpoOf(spec);
    const row = el("li", "ball-row");
    const top = el("div", "ball-line");
    top.append(el("span", "ball-who", name));
    const men = spec.players.filter((p) => !early.has(p.id) && canCarry(p));
    top.append(picker("keep", `What ${name} does when he keeps it`, [[NOBODY, "keeps it and runs"], ...men.map((p) => [p.id, `throws to ${p.label} (RPO)`])], rpo?.toId || NOBODY, (id) => edit(() => setRpo(app.spec, id, !!rpo?.orRun))));
    row.append(top);
    if (rpo) {
      const or = el("label", "check-row");
      const box = el("input");
      box.type = "checkbox";
      box.checked = rpo.orRun;
      box.dataset.ball = "orRun";
      box.addEventListener("change", () => edit(() => setRpo(app.spec, rpo.toId, box.checked)));
      or.append(box, el("span", "", `Runs if ${nameOf(rpo.toId)} is covered`));
      row.append(or);
    }
    return row;
  }

  function endRow(id) {
    const { spec } = app;
    const row = el("li", "ball-row");
    const top = el("div", "ball-line");
    top.append(el("span", "ball-who", nameOf(id)));
    top.append(picker("end", `What ${nameOf(id)} does with the ball`, [["run", "runs with it"], ["pass", "throws it"]], spec.playType, (type) => {
      const options = {};
      edit(() => {
        app.spec.playType = type;
        matchPlayType(app.spec);
        options.note = noRoutesNote(app.spec);
      }, options);
    }));
    row.append(top);
    return row;
  }

  function rows() {
    const { spec } = app;
    const { snapTo } = spec.ballGraph;
    const { last } = holdersOf(spec);
    const { before, after } = stepsOf(spec);
    const out = [];
    const start = el("li", "ball-row");
    start.append(el("div", "ball-line", `Snap to ${nameOf(snapTo)}`));
    out.push(start);
    const plain = !hasSteps(spec) && spec.playType === "run" && last !== snapTo;
    if (plain) out.push(stepRow({ actorId: snapTo, toId: last, mode: "handoff", at: 0 }, 0, false, true));
    before.forEach((s, i) => out.push(stepRow(s, i, false, false)));
    const mine = before.filter((s) => s.actorId === snapTo);
    if (spec.playType === "run" && mine.length && mine[mine.length - 1].read && before.every((s) => s.toId !== snapTo)) out.push(keepRow(nameOf(snapTo)));
    if (before.length && (spec.playType === "pass" || !before[before.length - 1].read)) out.push(endRow(last));
    else if (spec.playType === "pass") {
      const row = el("li", "ball-row");
      row.append(el("div", "ball-line", `${nameOf(last)} throws it`));
      out.push(row);
    }
    after.forEach((s, i) => out.push(stepRow(s, i, true, false)));
    return out;
  }

  add.addEventListener("click", () => {
    const options = {};
    edit(() => (options.note = makeOption(app.spec)), options);
    const read = list.querySelector("[data-ball$='read']");
    if (!read) return;
    read.focus({ preventScroll: true });
    keepClear(read, list);
  });

  // Rebuilt only when what it says has changed, so a drag on the board is cheap.
  function sync() {
    const { spec } = app;
    setText(line, ballWords(spec));
    setHidden(add, hasSteps(spec));
    const { before, after } = stepsOf(spec);
    const key = JSON.stringify([
      app.playId,
      app.noFlags,
      spec.playType,
      spec.ballGraph.snapTo,
      spec.players.map((p) => [p.label, p.pos === "OL" && !p.reportedEligible]),
      [...holdersOf(spec).early],
      rpoOf(spec),
      [...before, null, ...after].map((s) => s && [s.id, s.mode, s.actorId, s.toId, s.read, troubleOn(spec, s, { asLast: !!app.gesture })?.text]),
    ]);
    if (key === shown) return;
    shown = key;
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.ball : null;
    list.replaceChildren(...rows());
    if (focused) list.querySelector(`[data-ball="${focused}"]`)?.focus();
  }

  return { sync, drawn };
}

// Everyone who has the ball at some point, by name, for the hint on the board.
export function carriersOf(spec) {
  const { early, catchers } = holdersOf(spec);
  const names = [...early].map((id) => spec.players.find((p) => p.id === id)?.label);
  if (catchers.size) names.push("a receiver");
  return listOf(names, "or");
}
