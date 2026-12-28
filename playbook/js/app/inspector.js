// The panels beside the board: the play's setup, the selected player, and the
// rules strip above them.
import { BLOCK_KINDS, buildPersonnelPlayers, defaultAssignmentsFor, defaultReads, DROP_STYLES, PERSONNEL_PRESETS, POSITIONS, QB_DEPTH } from "../sim/schema.js";
import { ROUTE_STAMPS } from "../sim/custom-routes.js";
import { dropDot, isStep, keepAsDrawn, redrawerOf, startOf } from "../sim/ball-steps.js";
import { blockDir, holeOf, motionOf, passReads } from "../render/chalk.js";
import { stampIcon } from "../render/compare-svg.js";
import { giveBall, isOut, joinReads, keepBall, matchPlayType, noRoutesNote, passerOf, passNode, runnerOf, setReads } from "./assign.js";
import { carryRoutes, nearestSpot, placePlayer, routeStarts, takenSpots } from "./grid.js";
import { $, $$, app, motionStep, pathPoints, selectedPlayer, setClass, setHidden, setText, setValue } from "./state.js";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round1 = (v) => Math.round(v * 10) / 10;

function option(value, label) {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = label;
  return o;
}

function fill(select, entries) {
  for (const [value, label] of entries) select.append(option(value, label));
}

// A choice the simulation does nothing with is left out of its menu, unless the
// man already has it from before.
function spareChoice(select, value, label) {
  const o = option(value, label);
  let shown = false;
  return (on) => {
    if (on === shown) return;
    shown = on;
    if (on) select.append(o);
    else o.remove();
  };
}

const ROLES = [["route", "Pass Route"], ["block", "Block"], ["runner", "Ball Carrier"]];
const POSITION_NAMES = { OL: "Lineman", QB: "Quarterback", RB: "Running back", FB: "Fullback", WR: "Receiver", TE: "Tight end" };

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
    routeMore: $("[data-route-more]"),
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
    sub: $("[data-player-sub]"),
    details: $("[data-player-details]"),
    dropBox: $("[data-drop-box]"),
    bootBox: $("[data-boot-box]"),
    boots: $$("[data-boot]"),
    dirBox: $("[data-block-dir-box]"),
    dirs: $$("[data-block-dir]"),
    blockNote: $("[data-block-note]"),
    motionBox: $("[data-motion-box]"),
    drawMotion: $("[data-draw-motion]"),
    drawRun: $("[data-draw-run]"),
  };

  fill(dom.personnel, Object.entries(PERSONNEL_PRESETS).map(([k, v]) => [k, v.name]));
  const drops = Object.fromEntries(Object.entries(DROP_STYLES).map(([k, v]) => [k, option(k, v.label)]));
  dom.drop.append(...Object.values(drops));
  fill(dom.pos, POSITIONS.map((p) => [p, p]));
  fill(dom.blockKind, Object.entries(BLOCK_KINDS).filter(([k]) => k !== "chipRelease"));
  const spareChip = spareChoice(dom.blockKind, "chipRelease", "Chip & Release (saved)");
  fill(dom.role, ROLES);
  const sparePasser = spareChoice(dom.role, "passer", "Passer");
  for (const [key, stamp] of Object.entries(ROUTE_STAMPS)) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "stamp-btn";
    const name = document.createElement("span");
    name.textContent = stamp.label;
    b.append(stampIcon(stamp.build(0, 1)), name);
    b.dataset.stamp = key;
    dom.stamps.append(b);
  }

  const pills = new Map();
  let listed = null;
  let shownFor = "";

  function syncRules() {
    const legality = app.watchingCoach && app.coachLegality ? app.coachLegality : app.legality;
    const off = app.noFlags;
    setClass(dom.strip, `legality-strip${off ? " is-sandbox" : legality.legal ? (legality.warnings.length ? " is-warn" : "") : " is-illegal"}`);
    for (const [key, check] of Object.entries(legality.checks)) {
      let pill = pills.get(key);
      if (!pill) {
        pill = document.createElement("span");
        pills.set(key, pill);
        dom.pills.append(pill);
      }
      const state = check.ok ? (check.warn ? "warn" : "ok") : "err";
      setClass(pill, `l-pill ${off && state !== "ok" ? "off" : state}`);
      setText(pill, check.label);
    }
    let lines;
    let title;
    if (off) {
      const ignored = [...new Set(legality.errors.map((e) => e.rule))];
      title = `Sandbox: flags off${ignored.length ? ` (${ignored.join(", ")} ignored)` : ""}`;
      lines = [];
    } else {
      lines = [
        ...legality.errors.map((e) => ["is-err", `${e.rule} (-${e.yards} yd): ${e.summary}`]),
        ...legality.warnings.map((w) => ["is-warn", `${w.rule}: ${w.summary}`]),
      ];
      title = legality.errors.length ? "Illegal: this draws a flag" : legality.checks.passes.warn ? "This lateral draws a flag" : legality.warnings.length ? "Legal, but check this" : "Legal formation";
    }
    setText(dom.title, title);
    dom.card.classList.toggle("is-illegal", !off && legality.errors.length > 0);
    dom.card.classList.toggle("is-warn", !off && !legality.errors.length && legality.warnings.length > 0);
    dom.card.classList.toggle("is-sandbox", off);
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
    setText(drops["3step"], spec.ballGraph.snapKind === "under" ? "3-Step" : DROP_STYLES["3step"].label);
    setValue(dom.drop, spec.drop.style);
    setHidden(dom.dropBox, spec.playType === "run");
    setHidden(dom.bootBox, spec.playType === "run" || !DROP_STYLES[spec.drop.style]?.boot);
    light(dom.boots, "boot", spec.drop.bootDir === -1 ? -1 : 1);
    light(dom.slides, "slide", spec.protection.slide);
  }

  function light(buttons, key, value) {
    for (const b of buttons) {
      const on = Number(b.dataset[key]) === value;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", String(on));
    }
  }

  function syncPlayer() {
    const p = selectedPlayer();
    const st = app.legality.playerStatus[p.id];
    const a = app.spec.assignments[p.id] || { role: "block", block: { kind: "passPro" } };
    setText(dom.heading, p.label);
    setText(dom.sub, `#${p.num} · ${POSITION_NAMES[p.pos] || p.pos}`);
    setText(dom.eligible, st?.covered ? "Covered" : st?.eligible ? "Eligible" : "Ineligible");
    setClass(dom.eligible, `elig-badge${st?.covered ? " is-covered" : st?.eligible ? "" : " is-inelig"}`);
    if (document.activeElement !== dom.label) setValue(dom.label, p.label);
    if (document.activeElement !== dom.num) setValue(dom.num, String(p.num));
    setValue(dom.pos, p.pos);
    sparePasser(a.role === "passer" || passerOf(app.spec) === p.id);
    setValue(dom.role, a.role);
    setHidden(dom.drawRun, a.role !== "runner");
    // A man who could be reported eligible has that choice in sight.
    if (p.pos === "OL" && (a.role === "route" || p.reportedEligible) && shownFor !== `${p.id}${a.role}`) dom.details.open = true;
    shownFor = `${p.id}${a.role}`;
    dom.onLos.checked = p.align.dy === 0;
    dom.reported.checked = !!p.reportedEligible;
    setHidden(dom.routeSection, a.role !== "route");
    setHidden(dom.routeMore, a.role !== "route");
    setHidden(dom.blockSection, a.role !== "block");

    if (a.role === "route") {
      dom.stamps.classList.toggle("is-left", startOf(app.spec, p).dx < 0);
      const read = passReads(app.spec).indexOf(p.id) + 1;
      for (const b of dom.reads) {
        if (b.dataset.extra === undefined) continue;
        setHidden(b, read < 5);
        b.dataset.read = String(Math.max(5, read));
        setText(b, String(Math.max(5, read)));
      }
      light(dom.reads, "read", read);
      const delay = Number(a.route.releaseDelay || 0);
      setValue(dom.delay, String(Math.round(delay * 10)));
      setText(dom.delayVal, `${delay.toFixed(1)}s`);
    } else if (a.role === "block") {
      const kind = a.block?.kind || "passPro";
      spareChip(kind === "chipRelease");
      setValue(dom.blockKind, kind);
      const follows = kind === "pullLead" && holeOf(app.spec) !== null;
      const aimed = (kind === "runDrive" || kind === "pullLead") && !follows && (app.spec.playType === "run" || !!DROP_STYLES[app.spec.drop.style]?.fake);
      setHidden(dom.dirBox, !aimed);
      if (aimed) light(dom.dirs, "blockDir", blockDir(app.spec, p, a.block));
      const note = follows ? "He pulls toward where the run hits the line." : kind === "chipRelease" ? "This plays as Pass Pro. For a delayed release, give him a Pass Route and set its delay." : "";
      setText(dom.blockNote, note);
      setHidden(dom.blockNote, !note);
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
    setHidden(dom.motionBox, !motion);
    setHidden(dom.clearMotion, !motion);
    setText(dom.drawMotion, motion ? "Redraw" : "Draw");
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
      app.spec.playType = dom.playType.value;
      const runner = matchPlayType(app.spec);
      app.vertex = null;
      app.drawing = null;
      options.note = noRoutesNote(app.spec);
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
  dom.label.addEventListener("blur", () => setValue(dom.label, selectedPlayer().label));
  dom.pos.addEventListener("change", () => player((p) => {
    p.pos = dom.pos.value;
  }));
  dom.num.addEventListener("input", () => player((p) => {
    if (dom.num.value !== "") p.num = clamp(Math.round(Number(dom.num.value)) || 0, 0, 99);
  }, typing("num")));
  dom.num.addEventListener("blur", () => setValue(dom.num, String(selectedPlayer().num)));

  for (const b of dom.boots) b.addEventListener("click", () => edit(() => {
    app.spec.drop.bootDir = Number(b.dataset.boot);
  }));

  dom.role.addEventListener("change", () => {
    const options = {};
    const role = dom.role.value;
    if (!role) return;
    player((p) => {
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
  dom.label.addEventListener("blur", () => setValue(dom.label, selectedPlayer().label));
  dom.pos.addEventListener("change", () => player((p) => {
    p.pos = dom.pos.value;
  }));
  dom.num.addEventListener("input", () => player((p) => {
    if (dom.num.value !== "") p.num = clamp(Math.round(Number(dom.num.value)) || 0, 0, 99);
  }, typing("num")));
  dom.num.addEventListener("blur", () => setValue(dom.num, String(selectedPlayer().num)));

  for (const b of dom.boots) b.addEventListener("click", () => edit(() => {
    app.spec.drop.bootDir = Number(b.dataset.boot);
  }));

  dom.role.addEventListener("change", () => {
    const options = {};
    const role = dom.role.value;
    if (!role) return;
    player((p) => {
    const { assignments } = app.spec;
    const carried = runnerOf(app.spec)?.id === p.id;
    if (role === "passer" && passerOf(app.spec) !== p.id) return;
    if (role === "route") {
      const out = isOut(app.spec, p.id);
      assignments[p.id] = { role, route: { auto: true, releaseDelay: 0, pts: [{ dx: startOf(app.spec, p).dx, dy: 8, pace: 1, action: "cut" }] } };
      joinReads(app.spec, p.id, out);
    } else if (role === "block") {
      assignments[p.id] = { role, block: { kind: "passPro", dir: 0 } };
    } else if (role === "runner") {
      giveBall(app.spec, p);
    } else {
      assignments[p.id] = { role: "passer" };
    }
    const next = carried && role !== "runner" ? keepBall(app.spec, p.id) : null;
    if (next) options.note = next.id === app.spec.ballGraph.snapTo ? `${next.label} keeps the ball now. Use Run Path to give it to someone else.` : `${next.label} carries the ball now. Use Run Path to change that.`;
    app.vertex = null;
    app.drawing = null;
    }, options);
  });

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
      const maxDy = Math.min(34, Math.max(4, 108.5 - app.los));
      const pts = stamp.build(dx, dx >= 0 ? 1 : -1).map((pt) => ({
        dx: round1(clamp(pt.dx, -24.5, 24.5)),
        dy: round1(clamp(pt.dy, -4, maxDy)),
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

  dom.blockKind.addEventListener("change", () => {
    const kind = dom.blockKind.value;
    if (!kind) return;
    player((p) => {
      const hole = holeOf(app.spec);
      const flow = hole !== null ? (hole >= 0 ? 1 : -1) : app.spec.protection.slide === -1 ? -1 : 1;
      const dir = kind === "slideLeft" ? -1 : kind === "slideRight" ? 1 : kind === "runDrive" || kind === "pullLead" ? flow : 0;
      app.spec.assignments[p.id] = { role: "block", block: { kind, dir } };
    });
  });
  for (const b of dom.dirs) b.addEventListener("click", () => player((p) => {
    const block = app.spec.assignments[p.id]?.block;
    if (block) block.dir = Number(b.dataset.blockDir);
  }));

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
