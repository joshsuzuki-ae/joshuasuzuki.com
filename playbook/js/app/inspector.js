// The panels beside the board: the play's setup, the selected player, and the
// rules strip above them.
import { BLOCK_KINDS, buildPersonnelPlayers, defaultAssignmentsFor, defaultReads, DROP_STYLES, PERSONNEL_PRESETS, POSITIONS, QB_DEPTH } from "../sim/schema.js";
import { ROUTE_STAMPS } from "../sim/custom-routes.js";
import { dropDot, hasSteps, holdersOf, isStep, keepAsDrawn, redrawerOf } from "../sim/ball-steps.js";
import { motionOf, passReads, routesRun, runSide } from "../render/chalk.js";
import { forgetJobs, giveBall, isOut, joinReads, keepJob, matchPlayType, passNode, restoreJob, setReads, switchPlayType } from "./assign.js";
import { carryRoutes, nearestSpot, placePlayer, routeStarts, takenSpots } from "./grid.js";
import { $, $$, app, motionStep, pathPoints, selectedPlayer, setClass, setHidden, setText, setValue } from "./state.js";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round1 = (v) => Math.round(v * 10) / 10;

function fill(select, entries) {
  for (const [value, label] of entries) {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = label;
    select.append(o);
  }
}

// Shorter names than the simulation's, so each fits its menu on a phone.
const PERSONNEL_NAMES = { heavy: "Heavy (6 OL, 1 RB, 1 TE)" };
const DROP_NAMES = { quick: "Quick Drop" };
const BLOCK_NAMES = { passPro: "Pass Protection" };

// A label no other man on the play has: "X" becomes "X2".
export function freeLabel(spec, id, label) {
  const taken = new Set(spec.players.filter((p) => p.id !== id).map((p) => p.label.toUpperCase()));
  if (!taken.has(label.toUpperCase())) return label;
  for (let n = 2; ; n++) {
    const next = `${label.slice(0, 6 - String(n).length)}${n}`;
    if (!taken.has(next.toUpperCase())) return next;
  }
}

// Which way the line slides. The men set to slide turn with it, so the board
// and the play agree.
export function slideLine(spec, dir) {
  spec.protection.slide = dir;
  for (const { block } of Object.values(spec.assignments)) {
    if (block?.kind === "slideLeft" || block?.kind === "slideRight") Object.assign(block, { kind: dir > 0 ? "slideRight" : "slideLeft", dir });
  }
}

// edit(change, options) runs a change, redraws from it and saves it. The options
// are the ones commit() takes in plays.js.
export function wireInspector({ edit }) {
  const dom = {
    strip: $("[data-legality-strip]"),
    pills: $("[data-legality-pills]"),
    card: $("[data-status-card]"),
    title: $("[data-legality-title]"),
    list: $("[data-legality-list]"),
    name: $("[data-play-name]"),
    personnel: $("[data-personnel-select]"),
    playType: $("[data-play-type]"),
    snapKind: $("[data-snap-kind]"),
    drop: $("[data-drop-style]"),
    slides: $$("[data-slide]"),
    heading: $("[data-player-heading]"),
    eligible: $("[data-player-elig]"),
    label: $("[data-p-label]"),
    pos: $("[data-p-pos]"),
    num: $("[data-p-num]"),
    role: $("[data-p-role]"),
    onLos: $("[data-p-onlos]"),
    reported: $("[data-p-reported]"),
    routeSection: $("[data-route-section]"),
    reads: $$("[data-read]"),
    delay: $("[data-p-delay]"),
    delayVal: $("[data-delay-val]"),
    stamps: $("[data-route-stamps]"),
    dotBox: $("[data-dot-section]"),
    dotLabel: $("[data-vertex-label]"),
    dotAction: $("[data-vertex-action]"),
    blockSection: $("[data-block-section]"),
    blockKind: $("[data-p-block-kind]"),
    trigger: $("[data-motion-trigger]"),
    clearMotion: $("[data-clear-motion]"),
    passer: $("[data-p-role] option[value=passer]"),
    routeOption: $("[data-p-role] option[value=route]"),
    passOnly: $$("[data-pass-only]"),
    blockDirs: $$("[data-block-dir]"),
    blockDirBox: $("[data-block-dir-box]"),
    readRow: $("[data-read-row]"),
    delayRow: $("[data-delay-row]"),
    idleNote: $("[data-idle-route]"),
  };

  fill(dom.personnel, Object.entries(PERSONNEL_PRESETS).map(([k, v]) => [k, PERSONNEL_NAMES[k] || v.name]));
  fill(dom.drop, Object.entries(DROP_STYLES).map(([k, v]) => [k, DROP_NAMES[k] || v.label]));
  fill(dom.pos, POSITIONS.map((p) => [p, p]));
  fill(dom.blockKind, Object.entries(BLOCK_KINDS).map(([k, v]) => [k, BLOCK_NAMES[k] || v]));
  for (const [key, stamp] of Object.entries(ROUTE_STAMPS)) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "stamp-btn";
    b.textContent = stamp.label;
    b.dataset.stamp = key;
    dom.stamps.append(b);
  }

  const pills = new Map();
  let listed = "";

  function syncRules() {
    const { legality } = app;
    setClass(dom.strip, `legality-strip${legality.legal ? (legality.warnings.length ? " is-warn" : "") : " is-illegal"}`);
    for (const [key, check] of Object.entries(legality.checks)) {
      let pill = pills.get(key);
      if (!pill) {
        pill = document.createElement("span");
        pills.set(key, pill);
        dom.pills.append(pill);
      }
      setClass(pill, `l-pill ${check.ok ? (check.warn ? "warn" : "ok") : "err"}`);
      setText(pill, check.label);
    }
    const lines = [
      ...legality.errors.map((e) => ["is-err", `${e.rule} (-${e.yards} yd): ${e.summary}`]),
      ...legality.warnings.map((w) => ["is-warn", `${w.rule}: ${w.summary}`]),
    ];
    const flagged = legality.errors.length || legality.checks.passes.warn;
    setText(dom.title, flagged && app.noFlags ? "Illegal, but No Flags is on" : legality.errors.length ? "Illegal: this draws a flag" : legality.checks.passes.warn ? "This lateral draws a flag" : legality.warnings.length ? "Legal, but check this" : "Legal formation");
    dom.card.classList.toggle("is-illegal", legality.errors.length > 0 && !app.noFlags);
    dom.card.classList.toggle("is-clear", !lines.length);
    if (!lines.length) lines.push(["is-ok", "Seven or more on the line, everyone else back, and nobody covered."]);
    const key = lines.join("\n");
    if (key === listed) return;
    listed = key;
    dom.list.replaceChildren(
      ...lines.map(([kind, text]) => {
        const li = document.createElement("li");
        li.className = kind;
        li.textContent = text;
        return li;
      })
    );
  }

  function syncPlay() {
    const { spec } = app;
    if (document.activeElement !== dom.name) setValue(dom.name, spec.name);
    setValue(dom.personnel, spec.personnel);
    setValue(dom.playType, spec.playType);
    setValue(dom.snapKind, spec.ballGraph.snapKind || "gun");
    setValue(dom.drop, spec.drop.style);
    for (const b of dom.slides) b.classList.toggle("is-active", Number(b.dataset.slide) === spec.protection.slide);
    for (const box of dom.passOnly) setHidden(box, spec.playType === "run");
  }

  function syncPlayer() {
    const p = selectedPlayer();
    const st = app.legality.playerStatus[p.id];
    const a = app.spec.assignments[p.id] || { role: "block", block: { kind: "passPro" } };
    setText(dom.heading, `${p.label} · #${p.num}`);
    setText(dom.eligible, st?.covered ? "Covered" : st?.eligible ? "Eligible" : "Ineligible");
    setClass(dom.eligible, `elig-badge${st?.covered ? " is-covered" : st?.eligible ? "" : " is-inelig"}`);
    if (document.activeElement !== dom.label) setValue(dom.label, p.label);
    if (document.activeElement !== dom.num) setValue(dom.num, String(p.num));
    setValue(dom.pos, p.pos);
    setValue(dom.role, a.role);
    const throws = p.id === app.spec.ballGraph.snapTo || (hasSteps(app.spec) && holdersOf(app.spec).last === p.id);
    dom.passer.disabled = !throws && a.role !== "passer";
    dom.passer.hidden = dom.passer.disabled;
    setText(dom.routeOption, app.spec.playType === "run" ? "Route (RPO)" : "Pass Route");
    dom.onLos.checked = p.align.dy === 0;
    dom.reported.checked = !!p.reportedEligible;
    setHidden(dom.routeSection, a.role !== "route");
    setHidden(dom.blockSection, a.role !== "block");

    if (a.role === "route") {
      const only = routesRun(app.spec);
      setHidden(dom.readRow, !!only);
      setHidden(dom.delayRow, !!only);
      setHidden(dom.idleNote, !only || only.has(p.id));
      const read = passReads(app.spec).indexOf(p.id) + 1;
      for (const b of dom.reads) b.classList.toggle("is-active", Number(b.dataset.read) === read);
      const delay = Number(a.route.releaseDelay || 0);
      setValue(dom.delay, String(Math.round(delay * 10)));
      setText(dom.delayVal, `${delay.toFixed(1)}s`);
    } else if (a.role === "block") {
      setValue(dom.blockKind, a.block?.kind || "passPro");
      const sided = a.block?.kind === "runDrive" || a.block?.kind === "pullLead";
      setHidden(dom.blockDirBox, !sided);
      for (const b of dom.blockDirs) b.classList.toggle("is-active", Number(b.dataset.blockDir) === (a.block?.dir || 1));
    }
    const v = app.vertex?.playerId === p.id ? app.vertex : null;
    const dot = v && pathPoints(p.id, v.kind)?.[v.idx];
    setHidden(dom.dotBox, !dot);
    setHidden(dom.dotAction, v?.kind !== "route");
    if (dot) {
      setText(dom.dotLabel, v.kind === "motion" ? `Motion point ${v.idx + 1}` : `Point ${v.idx + 1}, ${Math.round(dot.dy)} yd`);
      setValue(dom.dotAction, dot.action || "run");
    }
    const motion = motionStep(p.id);
    dom.trigger.disabled = dom.clearMotion.disabled = !motion;
    setValue(dom.trigger, motion?.trigger || "snapAtEnd");
  }

  const player = (change, options) => edit(() => change(selectedPlayer()), options);
  // Typing in a box or dragging a slider is one change for Undo.
  const typing = (field) => ({ merge: `${field}:${app.selectedId}` });

  dom.name.addEventListener("input", () => edit(() => {
    app.spec.name = dom.name.value.trim() || "Untitled Play";
  }, { renamed: true, merge: "name" }));
  dom.name.addEventListener("blur", () => setValue(dom.name, app.spec.name));
  dom.name.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") dom.name.blur();
  });

  dom.personnel.addEventListener("change", () => edit(() => {
    const { spec } = app;
    forgetJobs();
    spec.personnel = dom.personnel.value;
    spec.players = buildPersonnelPlayers(spec.personnel, spec.ballGraph.snapKind || "gun");
    spec.assignments = defaultAssignmentsFor(spec.players);
    spec.presnap = [];
    setReads(spec, defaultReads(spec.players, spec.assignments));
    spec.ballGraph.nodes = spec.ballGraph.nodes.filter((n) => !isStep(n));
    matchPlayType(spec);
    app.selectedId = spec.players[7].id;
    app.vertex = null;
    app.drawing = null;
  }, { note: "The formation starts over for the new personnel. Undo brings the old one back." }));

  dom.playType.addEventListener("change", () => {
    const options = {};
    edit(() => {
      const runner = switchPlayType(app.spec, dom.playType.value);
      app.vertex = null;
      app.drawing = null;
      if (!runner) return;
      app.selectedId = runner.id;
      options.note = `${runner.label} carries the ball. Use Run Path to draw where he goes.`;
    }, options);
  });

  dom.snapKind.addEventListener("change", () => edit(() => {
    const { spec } = app;
    spec.ballGraph.snapKind = dom.snapKind.value;
    const qb = spec.players.find((p) => p.pos === "QB");
    if (!qb) return;
    const depth = QB_DEPTH[dom.snapKind.value];
    const redrawPaths = redrawerOf(spec);
    placePlayer(spec, qb, nearestSpot(0, depth, takenSpots(spec, qb.id)));
    redrawPaths();
  }));

  dom.drop.addEventListener("change", () => edit(() => {
    app.spec.drop.style = dom.drop.value;
  }));

  for (const b of dom.slides) {
    b.addEventListener("click", () => edit(() => {
      slideLine(app.spec, Number(b.dataset.slide));
    }));
  }

  dom.label.addEventListener("input", () => player((p) => {
    p.label = dom.label.value.trim() || p.label;
  }, typing("label")));
  dom.label.addEventListener("blur", () => {
    const p = selectedPlayer();
    const free = freeLabel(app.spec, p.id, p.label);
    if (free !== p.label) edit(() => (p.label = free), { note: `Another man is already ${p.label}, so this one is ${free}.` });
    setValue(dom.label, selectedPlayer().label);
  });
  dom.pos.addEventListener("change", () => player((p) => {
    p.pos = dom.pos.value;
  }));
  dom.num.addEventListener("input", () => player((p) => {
    if (dom.num.value !== "") p.num = clamp(Math.round(Number(dom.num.value)) || 0, 0, 99);
  }, typing("num")));
  dom.num.addEventListener("blur", () => setValue(dom.num, String(selectedPlayer().num)));

  dom.role.addEventListener("change", () => player((p) => {
    const { assignments } = app.spec;
    const role = dom.role.value;
    const out = isOut(app.spec, p.id);
    keepJob(app.spec, p.id);
    const back = (role === "route" || role === "block") && restoreJob(app.spec, p.id, role);
    if (role === "route" && !back) {
      assignments[p.id] = { role, route: { auto: true, releaseDelay: 0, pts: [{ dx: p.align.dx, dy: 8, pace: 1, action: "cut" }] } };
      joinReads(app.spec, p.id, out);
    } else if (role === "block" && !back) {
      assignments[p.id] = { role, block: { kind: "passPro", dir: 0 } };
    } else if (role === "runner") {
      for (const q of app.spec.players) if (assignments[q.id]?.role === "runner") keepJob(app.spec, q.id);
      giveBall(app.spec, p);
      if (!hasSteps(app.spec)) restoreJob(app.spec, p.id, "runner");
    } else if (role === "passer") {
      assignments[p.id] = { role: "passer" };
    }
    app.vertex = null;
    app.drawing = null;
  }));

  dom.onLos.addEventListener("change", () => player((p) => {
    const row = dom.onLos.checked ? 0 : -1;
    const spot = nearestSpot(p.align.dx, row, takenSpots(app.spec, p.id), { row });
    if (!spot) return;
    const redrawPaths = redrawerOf(app.spec);
    placePlayer(app.spec, p, spot);
    redrawPaths();
  }));

  dom.reported.addEventListener("change", () => player((p) => {
    p.reportedEligible = dom.reported.checked;
  }));

  for (const b of dom.reads) {
    b.addEventListener("click", () => player((p) => {
      const place = Number(b.dataset.read);
      const reads = passNode(app.spec).reads.filter((id) => id !== p.id);
      if (place > 0) reads.splice(Math.min(place - 1, reads.length), 0, p.id);
      setReads(app.spec, reads);
    }));
  }

  dom.delay.addEventListener("input", () => player((p) => {
    const a = app.spec.assignments[p.id];
    if (a.role === "route") a.route.releaseDelay = Number(dom.delay.value) / 10;
  }, typing("delay")));

  dom.stamps.addEventListener("click", (ev) => {
    const stamp = ROUTE_STAMPS[ev.target.closest("[data-stamp]")?.dataset.stamp];
    if (!stamp) return;
    player((p) => {
      const motion = motionOf(app.spec, p.id);
      const dx = motion ? motion.path[motion.path.length - 1].dx : p.align.dx;
      const pts = stamp.build(dx, dx >= 0 ? 1 : -1).map((pt) => ({
        dx: round1(clamp(pt.dx, -24.5, 24.5)),
        dy: round1(clamp(pt.dy, -4, 34)),
        pace: pt.pace ?? 1,
        action: pt.action || "run",
      }));
      const releaseDelay = app.spec.assignments[p.id]?.route?.releaseDelay || 0;
      const out = isOut(app.spec, p.id);
      app.spec.assignments[p.id] = { role: "route", route: { releaseDelay, pts } };
      joinReads(app.spec, p.id, out);
      app.vertex = { playerId: p.id, idx: pts.length - 1, kind: "route" };
      app.drawing = { playerId: p.id, kind: "route", done: true };
    });
  });

  dom.dotAction.addEventListener("change", () => {
    const pt = app.vertex?.kind === "route" ? pathPoints(app.vertex.playerId, "route")?.[app.vertex.idx] : null;
    if (pt) edit(() => {
      pt.action = dom.dotAction.value;
      keepAsDrawn(app.spec, app.vertex.playerId);
    });
  });
  const dropMotion = (id) => {
    app.spec.presnap = app.spec.presnap.filter((s) => !(s.kind === "motion" && s.playerId === id));
  };

  // Takes the chosen dot off its path. Returns false when none is chosen.
  function removeDot() {
    const v = app.vertex;
    const pts = v && pathPoints(v.playerId, v.kind);
    if (!pts?.[v.idx]) return false;
    edit(() => {
      const starts = routeStarts(app.spec);
      pts.splice(v.idx, 1);
      if (v.kind !== "motion") {
        dropDot(app.spec, v.playerId, v.idx);
        keepAsDrawn(app.spec, v.playerId);
      }
      if (v.kind === "motion") {
        if (!pts.length) dropMotion(v.playerId);
        carryRoutes(app.spec, starts);
      }
      app.vertex = pts.length ? { ...v, idx: Math.max(0, v.idx - 1) } : null;
      if (!pts.length) app.drawing = null;
    });
    return true;
  }
  $("[data-vertex-del]").addEventListener("click", removeDot);
  $("[data-clear-route]").addEventListener("click", () => player((p) => {
    app.spec.assignments[p.id] = { role: "route", route: { releaseDelay: 0, pts: [] } };
    app.vertex = null;
    app.drawing = null;
  }));

  dom.blockKind.addEventListener("change", () => player((p) => {
    const kind = dom.blockKind.value;
    const dir = kind === "slideLeft" ? -1 : kind === "slideRight" ? 1 : kind === "runDrive" || kind === "pullLead" ? runSide(app.spec) : 0;
    app.spec.assignments[p.id] = { role: "block", block: { kind, dir } };
  }));
  for (const b of dom.blockDirs) {
    b.addEventListener("click", () => player((p) => {
      const block = app.spec.assignments[p.id]?.block;
      if (block) block.dir = Number(b.dataset.blockDir);
    }));
  }

  dom.trigger.addEventListener("change", () => player((p) => {
    const motion = motionStep(p.id);
    if (motion) motion.trigger = dom.trigger.value;
  }));
  dom.clearMotion.addEventListener("click", () => player((p) => {
    const starts = routeStarts(app.spec);
    dropMotion(p.id);
    carryRoutes(app.spec, starts);
    app.drawing = null;
    if (app.vertex?.kind === "motion") app.vertex = null;
  }));

  return { syncRules, syncPlay, syncPlayer, removeDot };
}
