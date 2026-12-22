// Playbook Designer (M1) — Interactive 2D All-22 Chalkboard & Hands-Off Sandbox Controller.
import { CENTER_X, FIELD_WIDTH, HASH_LEFT, HASH_RIGHT, NUMBERS_LEFT, NUMBERS_RIGHT } from "../../../qb/js/sim/field.js";
import { COVERAGES } from "../../../qb/js/sim/defense.js";
import { clamp } from "../../../qb/js/sim/geom.js";
import {
  POSITIONS,
  PERSONNEL_PRESETS,
  DROP_STYLES,
  BLOCK_KINDS,
  starterPlays,
  createBlankPlay,
  buildPersonnelPlayers,
  defaultAssignmentsFor,
  clonePlay,
  mirrorPlay,
  serializePlay,
  parsePlay,
} from "../sim/schema.js";
import { checkPlayLegality, LOS_BAND } from "../sim/nfl-rules.js";
import { ROUTE_STAMPS } from "../sim/custom-routes.js";
import { DT, createSandboxPlay, stepSandboxPlay } from "../sim/runner.js";
import { createViewport, fitViewport, fieldToScreen, screenToField, renderChalkboard } from "../render/chalkboard.js";

const DEFAULT_LOS = 30;
const DEFAULT_TOGO = 10;
const DEFAULT_BALL_X = CENTER_X;

const $ = (sel) => document.querySelector(sel);

const dom = {
  playSelect: $("[data-play-select]"),
  newPlay: $("[data-new-play]"),
  mirrorPlay: $("[data-mirror-play]"),
  jsonOpen: $("[data-json-open]"),
  legalityStrip: $("[data-legality-strip]"),
  legalityPills: $("[data-legality-pills]"),
  legalityCard: $("[data-legality-card]"),
  legalityList: $("[data-legality-list]"),
  stageWrap: $("[data-stage-wrap]"),
  canvas: $("[data-canvas]"),
  resultBanner: $("[data-result-banner]"),
  canvasHint: $("[data-canvas-hint]"),
  toolBtns: [...document.querySelectorAll("[data-tool]")],
  snapGuides: $("[data-snap-guides]"),
  previewDef: $("[data-preview-def]"),
  designControls: $("[data-design-controls]"),
  replayControls: $("[data-replay-controls]"),
  runPlay: $("[data-run-play]"),
  covSelect: $("[data-cov-select]"),
  defPers: $("[data-def-pers]"),
  boxTilt: $("[data-box-tilt]"),
  boxTiltVal: $("[data-box-tilt-val]"),
  noFlagsWrap: $("[data-noflags-wrap]"),
  noFlagsToggle: $("[data-noflags-toggle]"),
  noFlagsLabel: $("[data-noflags-label]"),
  replayPlay: $("[data-replay-play]"),
  replayStepBack: $("[data-replay-step-back]"),
  replayStepFwd: $("[data-replay-step-fwd]"),
  replaySpeed: $("[data-replay-speed]"),
  replayScrub: $("[data-replay-scrub]"),
  replayTime: $("[data-replay-time]"),
  coverageReveal: $("[data-coverage-reveal]"),
  rerunPlay: $("[data-rerun-play]"),
  backDesign: $("[data-back-design]"),
  playName: $("[data-play-name]"),
  personnelSelect: $("[data-personnel-select]"),
  playType: $("[data-play-type]"),
  snapKind: $("[data-snap-kind]"),
  dropStyle: $("[data-drop-style]"),
  slideBtns: [...document.querySelectorAll("[data-slide]")],
  playerHeading: $("[data-player-heading]"),
  playerElig: $("[data-player-elig]"),
  pLabel: $("[data-p-label]"),
  pPos: $("[data-p-pos]"),
  pNum: $("[data-p-num]"),
  pRole: $("[data-p-role]"),
  pOnLos: $("[data-p-onlos]"),
  pReported: $("[data-p-reported]"),
  routeSection: $("[data-route-section]"),
  readBtns: [...document.querySelectorAll("[data-read]")],
  pDelay: $("[data-p-delay]"),
  delayVal: $("[data-delay-val]"),
  routeStamps: $("[data-route-stamps]"),
  vertexBox: $("[data-vertex-box]"),
  vertexLabel: $("[data-vertex-label]"),
  vertexAction: $("[data-vertex-action]"),
  vertexDel: $("[data-vertex-del]"),
  clearRoute: $("[data-clear-route]"),
  blockSection: $("[data-block-section]"),
  pBlockKind: $("[data-p-block-kind]"),
  motionSection: $("[data-motion-section]"),
  motionTrigger: $("[data-motion-trigger]"),
  clearMotion: $("[data-clear-motion]"),
  filmCard: $("[data-film-card]"),
  filmSummary: $("[data-film-summary]"),
  jsonModal: $("[data-json-modal]"),
  jsonText: $("[data-json-text]"),
  jsonStatus: $("[data-json-status]"),
  jsonClose: $("[data-json-close]"),
  jsonCopy: $("[data-json-copy]"),
  jsonImport: $("[data-json-import]"),
};

const ctx = dom.canvas.getContext("2d");
const vp = createViewport(DEFAULT_LOS);

const app = {
  plays: starterPlays(),
  activePlayIdx: 0,
  spec: null,
  legality: null,
  previewDefState: null,
  mode: "design", // "design" | "live" | "replay"
  tool: "select", // "select" | "route" | "motion" | "run"
  selectedPlayerId: "p7",
  selectedVertex: null, // { playerId, idx, kind: "route" | "run" }
  drag: null,
  dragInfo: null,
  snapGuides: true,
  showDefensePreview: false,
  coverage: "cover3",
  defPersonnel: "auto",
  runCred: 0.5,
  noFlags: false,
  runSeed: 1,
  simState: null,
  replayIdx: 0,
  replayPlaying: false,
  replaySpeed: 0.5,
  replayAccum: 0,
  showCoverageReveal: true,
  lastRaf: 0,
};

function currentPassNode() {
  let node = (app.spec.ballGraph?.nodes || []).find((n) => n.kind === "pass");
  if (!node) {
    const qb = app.spec.players.find((p) => p.pos === "QB") || app.spec.players[0];
    node = { id: "n_pass", actorId: qb.id, kind: "pass", reads: [], hotId: null, checkdownId: null };
    app.spec.ballGraph.nodes.push(node);
  }
  return node;
}

function getSelectedPlayer() {
  return app.spec.players.find((p) => p.id === app.selectedPlayerId) || app.spec.players[0];
}

function populateStaticSelects() {
  for (const [k, v] of Object.entries(COVERAGES)) {
    const o = document.createElement("option");
    o.value = k;
    o.textContent = v.name;
    dom.covSelect.append(o);
  }
  dom.covSelect.value = app.coverage;

  for (const [k, v] of Object.entries(PERSONNEL_PRESETS)) {
    const o = document.createElement("option");
    o.value = k;
    o.textContent = v.name;
    dom.personnelSelect.append(o);
  }

  for (const [k, v] of Object.entries(DROP_STYLES)) {
    const o = document.createElement("option");
    o.value = k;
    o.textContent = v.label;
    dom.dropStyle.append(o);
  }

  for (const pos of POSITIONS) {
    const o = document.createElement("option");
    o.value = pos;
    o.textContent = pos;
    dom.pPos.append(o);
  }

  for (const [k, label] of Object.entries(BLOCK_KINDS)) {
    const o = document.createElement("option");
    o.value = k;
    o.textContent = label;
    dom.pBlockKind.append(o);
  }

  for (const [k, st] of Object.entries(ROUTE_STAMPS)) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "stamp-btn";
    b.textContent = st.label;
    b.dataset.stamp = k;
    b.addEventListener("click", () => applyRouteStamp(k));
    dom.routeStamps.append(b);
  }
}

function refreshPlayDropdown() {
  dom.playSelect.textContent = "";
  app.plays.forEach((p, idx) => {
    const o = document.createElement("option");
    o.value = String(idx);
    o.textContent = p.name;
    dom.playSelect.append(o);
  });
  dom.playSelect.value = String(app.activePlayIdx);
}

function loadPlay(idx) {
  app.activePlayIdx = clamp(idx, 0, app.plays.length - 1);
  app.spec = clonePlay(app.plays[app.activePlayIdx]);
  app.selectedPlayerId = app.spec.players[7]?.id || app.spec.players[0].id;
  app.selectedVertex = null;
  enterDesignMode();
  refreshPlayDropdown();
  recomputeLegality();
  syncAllControls();
}

function saveActiveSpec() {
  app.plays[app.activePlayIdx] = clonePlay(app.spec);
  const opt = dom.playSelect.options[app.activePlayIdx];
  if (opt) opt.textContent = app.spec.name;
}

function recomputeLegality() {
  app.legality = checkPlayLegality(app.spec);
  if (app.showDefensePreview) {
    app.previewDefState = createSandboxPlay(app.spec, {
      coverage: app.coverage,
      defPersonnel: app.defPersonnel,
      runCred: app.runCred,
      noFlags: true,
      seed: 1,
      los: DEFAULT_LOS,
      ballX: DEFAULT_BALL_X,
    });
  } else {
    app.previewDefState = null;
  }
  renderLegalityUi();
}

function renderLegalityUi() {
  const leg = app.legality;
  dom.legalityStrip.classList.toggle("is-illegal", !leg.legal);
  dom.legalityStrip.classList.toggle("is-warn", leg.legal && leg.warnings.length > 0);
  dom.legalityPills.textContent = "";

  for (const ch of Object.values(leg.checks)) {
    const span = document.createElement("span");
    span.className = `l-pill ${ch.ok ? (ch.warn ? "warn" : "ok") : "err"}`;
    span.textContent = ch.label;
    dom.legalityPills.append(span);
  }

  const hasIssues = leg.errors.length > 0 || leg.warnings.length > 0;
  dom.legalityCard.hidden = !hasIssues;
  dom.legalityList.textContent = "";
  for (const e of leg.errors) {
    const li = document.createElement("li");
    li.className = "is-err";
    li.textContent = `${e.rule} (-${e.yards} yd): ${e.summary}`;
    dom.legalityList.append(li);
  }
  for (const w of leg.warnings) {
    const li = document.createElement("li");
    li.className = "is-warn";
    li.textContent = `${w.rule}: ${w.summary}`;
    dom.legalityList.append(li);
  }
}

function syncAllControls() {
  dom.playName.value = app.spec.name;
  dom.personnelSelect.value = app.spec.personnel;
  dom.playType.value = app.spec.playType;
  dom.snapKind.value = app.spec.ballGraph?.snapKind || "gun";
  dom.dropStyle.value = app.spec.drop?.style || "3step";
  for (const b of dom.slideBtns) {
    b.classList.toggle("is-active", Number(b.dataset.slide) === (app.spec.protection?.slide ?? -1));
  }
  syncPlayerInspector();
}

function syncPlayerInspector() {
  const p = getSelectedPlayer();
  if (!p) return;
  const st = app.legality?.playerStatus?.[p.id];
  const asgn = app.spec.assignments[p.id] || { role: "block", block: { kind: "passPro" } };
  const passNode = currentPassNode();
  const readPos = (passNode.reads || []).indexOf(p.id) + 1;

  dom.playerHeading.textContent = `${p.label} (#${p.num}) Inspector`;
  dom.playerElig.textContent = st?.covered ? "Covered (Inelig)" : st?.eligible ? "Eligible" : "Ineligible";
  dom.playerElig.className = `elig-badge ${st?.covered ? "is-covered" : st?.eligible ? "" : "is-inelig"}`;

  dom.pLabel.value = p.label;
  dom.pPos.value = p.pos;
  dom.pNum.value = String(p.num);
  dom.pRole.value = asgn.role;
  dom.pOnLos.checked = !!p.align.onLos;
  dom.pReported.checked = !!p.reportedEligible;

  dom.routeSection.hidden = asgn.role !== "route";
  dom.blockSection.hidden = asgn.role !== "block";

  if (asgn.role === "route") {
    for (const b of dom.readBtns) {
      b.classList.toggle("is-active", Number(b.dataset.read) === readPos);
    }
    const delay = Number(asgn.route?.releaseDelay || 0);
    dom.pDelay.value = String(Math.round(delay * 10));
    dom.delayVal.textContent = `${delay.toFixed(1)}s`;

    const selV = app.selectedVertex && app.selectedVertex.playerId === p.id && app.selectedVertex.kind === "route" ? app.selectedVertex : null;
    const vPt = selV && asgn.route?.pts?.[selV.idx];
    dom.vertexBox.hidden = !vPt;
    if (vPt) {
      dom.vertexLabel.textContent = `Pt ${selV.idx + 1} (${Math.round(vPt.dy)}y)`;
      dom.vertexAction.value = vPt.action || "run";
    }
  } else if (asgn.role === "block") {
    dom.pBlockKind.value = asgn.block?.kind || "passPro";
  }

  const mStep = (app.spec.presnap || []).find((s) => s.kind === "motion" && s.playerId === p.id);
  dom.motionTrigger.value = mStep?.trigger || "snapAtEnd";
}

function setTool(tool) {
  app.tool = tool;
  for (const b of dom.toolBtns) {
    b.classList.toggle("is-active", b.dataset.tool === tool);
  }
  dom.canvas.classList.toggle("mode-draw", tool !== "select");
  const hints = {
    select: "Drag any player to align (watch the NFL Rules strip). Drag route handles to reshape breaks.",
    route: "Click turf to add route waypoints for the selected player. Click a player to switch selection.",
    motion: "Click in the backfield to draw a pre-snap motion path for the selected player.",
    run: "Click turf to draw the live ball-carrier path for the selected player.",
  };
  dom.canvasHint.textContent = hints[tool] || "";
}

function applyRouteStamp(stampKey) {
  const p = getSelectedPlayer();
  const stamp = ROUTE_STAMPS[stampKey];
  if (!p || !stamp) return;
  const motion = (app.spec.presnap || []).find((s) => s.kind === "motion" && s.playerId === p.id && s.path?.length);
  const startDx = motion ? motion.path[motion.path.length - 1].dx : p.align.dx;
  const side = startDx >= 0 ? 1 : -1;
  const pts = stamp.build(startDx, side).map((pt) => ({
    dx: Math.round(clamp(pt.dx, -24.5, 24.5) * 10) / 10,
    dy: Math.round(clamp(pt.dy, -4, 34) * 10) / 10,
    pace: pt.pace ?? 1.0,
    action: pt.action || "run",
  }));
  const prevDelay = app.spec.assignments[p.id]?.route?.releaseDelay || 0;
  app.spec.assignments[p.id] = { role: "route", route: { releaseDelay: prevDelay, pts } };
  app.selectedVertex = { playerId: p.id, idx: pts.length - 1, kind: "route" };
  saveActiveSpec();
  recomputeLegality();
  syncPlayerInspector();
}

function enterDesignMode() {
  app.mode = "design";
  app.simState = null;
  app.replayPlaying = false;
  dom.designControls.hidden = false;
  dom.replayControls.hidden = true;
  dom.resultBanner.hidden = true;
  dom.filmCard.hidden = true;
  dom.canvasHint.hidden = false;
}

function startSandboxRun() {
  saveActiveSpec();
  app.runSeed += 1;
  app.simState = createSandboxPlay(app.spec, {
    coverage: app.coverage,
    defPersonnel: app.defPersonnel,
    runCred: app.runCred,
    noFlags: app.noFlags,
    seed: 1000 + app.runSeed,
    los: DEFAULT_LOS,
    ballX: DEFAULT_BALL_X,
    down: 1,
    togo: DEFAULT_TOGO,
  });
  app.mode = "live";
  app.replayPlaying = false;
  dom.designControls.hidden = true;
  dom.replayControls.hidden = false;
  dom.resultBanner.hidden = true;
  dom.canvasHint.hidden = true;
  dom.replayPlay.textContent = "Live...";
  dom.replayPlay.disabled = true;
  dom.replayScrub.disabled = true;
}

function enterReplayMode() {
  app.mode = "replay";
  const st = app.simState;
  const maxIdx = Math.max(0, st.tape.length - 1);
  app.replayIdx = maxIdx;
  app.replayPlaying = false;
  dom.replayPlay.disabled = false;
  dom.replayPlay.textContent = "Play";
  dom.replayScrub.disabled = false;
  dom.replayScrub.max = String(maxIdx);
  dom.replayScrub.value = String(maxIdx);
  updateReplayTime();

  // Populate Result Banner
  const res = st.result || { kind: "incomplete", yards: 0, note: "Play ended." };
  dom.resultBanner.hidden = false;
  dom.resultBanner.textContent = res.note;
  dom.resultBanner.className = "result-banner";
  if (res.kind === "penalty") dom.resultBanner.classList.add("is-flag");
  else if (res.kind === "int" || res.kind === "sack") dom.resultBanner.classList.add("is-bad");
  else if (res.td || res.yards >= 4) dom.resultBanner.classList.add("is-good");

  // Populate Post-Play Film Card
  dom.filmCard.hidden = false;
  dom.filmSummary.textContent = "";
  const lines = [
    ["Defense", `${st.coverageReveal.coverageName} (${st.defPersonnel.toUpperCase()}${st.coverageReveal.disguised ? `, disguised from ${st.coverageReveal.shownShell}` : ""})`],
    ["Result", `${res.kind.toUpperCase()} (${res.yards >= 0 ? "+" : ""}${res.yards.toFixed(1)} yds)`],
  ];
  if (st.throwInfo && !st.throwInfo.throwaway) {
    const tgt = st.byId[st.throwInfo.targetId];
    lines.push(["Passer Read", `Threw ${st.throwInfo.type} to ${tgt ? tgt.label : "target"} (${st.throwInfo.why}, sep ${st.throwInfo.sep.toFixed(1)} yd)`]);
  }
  if (res.kind === "penalty" && res.penalty) {
    lines.push(["Penalty", `${res.penalty.rule} (-${res.penalty.yards} yds): ${res.penalty.summary}`]);
  } else if (st.ignoredFlags && st.ignoredFlags.length) {
    lines.push(["Backyard Mode", `Ignored ${st.ignoredFlags.length} NFL flag(s): ${st.ignoredFlags.map((f) => f.rule).join(", ")}`]);
  }
  for (const [k, v] of lines) {
    const row = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = `${k}: `;
    row.append(strong, document.createTextNode(v));
    dom.filmSummary.append(row);
  }
}

function updateReplayTime() {
  const frame = app.simState?.tape?.[app.replayIdx];
  dom.replayTime.textContent = `${(frame ? frame.t : 0).toFixed(2)}s`;
}

// Coordinate snapping when dragging players on the chalkboard.
function snapAlign(dx, dy) {
  if (!app.snapGuides) {
    const clDy = clamp(Math.round(dy * 10) / 10, -11, 2.5);
    return {
      dx: clamp(Math.round(dx * 10) / 10, -25.0, 25.0),
      dy: clDy,
      onLos: Math.abs(clDy) <= LOS_BAND && clDy <= 0.2,
    };
  }
  // Magnetic snap to NFL landmarks (center, hashes, numbers) or 0.5 yd grid
  const marks = [0, HASH_LEFT - DEFAULT_BALL_X, HASH_RIGHT - DEFAULT_BALL_X, NUMBERS_LEFT - DEFAULT_BALL_X, NUMBERS_RIGHT - DEFAULT_BALL_X];
  let sdx = Math.round(dx * 2) / 2;
  for (const m of marks) {
    if (Math.abs(dx - m) < 0.45) {
      sdx = Math.round(m * 100) / 100;
      break;
    }
  }
  sdx = clamp(sdx, -25.0, 25.0);

  let sdy = Math.round(dy * 4) / 4;
  let onLos = false;
  if (dy > -0.85 && dy <= 0.15) {
    sdy = -0.35;
    onLos = true;
  } else if (dy <= -0.85 && dy >= -1.55) {
    sdy = -1.25;
    onLos = false;
  }
  sdy = clamp(sdy, -11, 2.5);
  return { dx: sdx, dy: sdy, onLos };
}

function canvasPoint(ev) {
  const rect = dom.canvas.getBoundingClientRect();
  return { sx: ev.clientX - rect.left, sy: ev.clientY - rect.top };
}

function hitTestDesign(sx, sy) {
  // 1. Check selected player's route / run handles first so vertices are easy to grab.
  const sel = getSelectedPlayer();
  if (sel) {
    const asgn = app.spec.assignments[sel.id];
    const list = asgn?.role === "route" ? asgn.route?.pts : asgn?.role === "runner" ? asgn.run?.pts : null;
    const kind = asgn?.role === "runner" ? "run" : "route";
    if (list) {
      for (let i = 0; i < list.length; i++) {
        const sp = fieldToScreen(vp, DEFAULT_BALL_X + list[i].dx, DEFAULT_LOS + list[i].dy);
        if (Math.hypot(sp.x - sx, sp.y - sy) <= 13) {
          return { type: "vertex", playerId: sel.id, idx: i, kind };
        }
      }
    }
  }
  // 2. Check all 11 offensive players.
  for (const p of app.spec.players) {
    const sp = fieldToScreen(vp, DEFAULT_BALL_X + p.align.dx, DEFAULT_LOS + p.align.dy);
    if (Math.hypot(sp.x - sx, sp.y - sy) <= 18) {
      return { type: "player", playerId: p.id };
    }
  }
  return null;
}

function onPointerDown(ev) {
  if (app.mode !== "design" || ev.button !== 0) return;
  const { sx, sy } = canvasPoint(ev);
  const hit = hitTestDesign(sx, sy);

  if (hit && hit.type === "vertex") {
    app.selectedVertex = { playerId: hit.playerId, idx: hit.idx, kind: hit.kind };
    app.drag = hit;
    dom.canvas.setPointerCapture(ev.pointerId);
    dom.canvas.classList.add("mode-grabbing");
    syncPlayerInspector();
    return;
  }

  if (hit && hit.type === "player") {
    app.selectedPlayerId = hit.playerId;
    app.selectedVertex = null;
    if (app.tool === "select") {
      app.drag = hit;
      dom.canvas.setPointerCapture(ev.pointerId);
      dom.canvas.classList.add("mode-grabbing");
    }
    syncPlayerInspector();
    return;
  }

  // Empty turf click while in a draw tool
  const field = screenToField(vp, sx, sy);
  const dx = Math.round(clamp(field.x - DEFAULT_BALL_X, -25, 25) * 10) / 10;
  const dy = Math.round(clamp(field.y - DEFAULT_LOS, -10, 34) * 10) / 10;
  const p = getSelectedPlayer();
  if (!p) return;

  if (app.tool === "route") {
    const cur = app.spec.assignments[p.id];
    const pts = cur?.role === "route" && Array.isArray(cur.route?.pts) ? [...cur.route.pts] : [];
    const delay = cur?.route?.releaseDelay || 0;
    pts.push({ dx, dy, pace: 1.0, action: pts.length === 0 ? "cut" : "run" });
    app.spec.assignments[p.id] = { role: "route", route: { releaseDelay: delay, pts } };
    app.selectedVertex = { playerId: p.id, idx: pts.length - 1, kind: "route" };
    // Ensure newly drawn route is in read list if under 4 reads
    const passNode = currentPassNode();
    if (!passNode.reads.includes(p.id) && passNode.reads.length < 4 && p.pos !== "QB") {
      passNode.reads.push(p.id);
    }
    saveActiveSpec();
    recomputeLegality();
    syncPlayerInspector();
  } else if (app.tool === "motion") {
    const clampedDy = Math.min(-0.8, dy);
    let mStep = (app.spec.presnap || []).find((s) => s.kind === "motion" && s.playerId === p.id);
    if (!mStep) {
      app.spec.presnap = (app.spec.presnap || []).filter((s) => s.kind !== "motion");
      mStep = { kind: "motion", playerId: p.id, trigger: dom.motionTrigger.value || "snapAtEnd", path: [] };
      app.spec.presnap.push(mStep);
    }
    mStep.path.push({ dx, dy: clampedDy, speedFrac: 0.88 });
    saveActiveSpec();
    recomputeLegality();
    syncPlayerInspector();
  } else if (app.tool === "run") {
    app.spec.playType = "run";
    const cur = app.spec.assignments[p.id];
    const pts = cur?.role === "runner" && Array.isArray(cur.run?.pts) ? [...cur.run.pts] : [];
    pts.push({ dx, dy });
    app.spec.assignments[p.id] = { role: "runner", run: { pts } };
    app.selectedVertex = { playerId: p.id, idx: pts.length - 1, kind: "run" };
    saveActiveSpec();
    recomputeLegality();
    syncAllControls();
  }
}

function onPointerMove(ev) {
  if (app.mode !== "design") return;
  const { sx, sy } = canvasPoint(ev);
  if (!app.drag) {
    if (app.tool === "select") {
      const hit = hitTestDesign(sx, sy);
      dom.canvas.classList.toggle("mode-grab", !!hit);
    }
    return;
  }
  const field = screenToField(vp, sx, sy);
  if (app.drag.type === "player") {
    const p = app.spec.players.find((x) => x.id === app.drag.playerId);
    if (!p) return;
    const prevDx = p.align.dx;
    const snapped = snapAlign(field.x - DEFAULT_BALL_X, field.y - DEFAULT_LOS);
    const shiftX = snapped.dx - prevDx;
    p.align.dx = snapped.dx;
    p.align.dy = snapped.dy;
    p.align.onLos = snapped.onLos;
    // Shift route horizontally with player when dragging pre-snap alignment so custom shape stays intact.
    const asgn = app.spec.assignments[p.id];
    if (asgn?.role === "route" && asgn.route?.pts) {
      for (const pt of asgn.route.pts) pt.dx = Math.round(clamp(pt.dx + shiftX, -25, 25) * 10) / 10;
    }
    app.dragInfo = {
      label: p.label,
      x: DEFAULT_BALL_X + p.align.dx,
      y: DEFAULT_LOS + p.align.dy,
      dx: p.align.dx,
      dy: p.align.dy,
      onLos: p.align.onLos,
    };
    recomputeLegality();
    syncPlayerInspector();
  } else if (app.drag.type === "vertex") {
    const asgn = app.spec.assignments[app.drag.playerId];
    const list = app.drag.kind === "run" ? asgn?.run?.pts : asgn?.route?.pts;
    if (!list || !list[app.drag.idx]) return;
    list[app.drag.idx].dx = Math.round(clamp(field.x - DEFAULT_BALL_X, -25, 25) * 10) / 10;
    list[app.drag.idx].dy = Math.round(clamp(field.y - DEFAULT_LOS, -10, 34) * 10) / 10;
    recomputeLegality();
    syncPlayerInspector();
  }
}

function onPointerUp(ev) {
  if (!app.drag) return;
  try {
    dom.canvas.releasePointerCapture(ev.pointerId);
  } catch {
    // ignore if pointer already released
  }
  app.drag = null;
  app.dragInfo = null;
  dom.canvas.classList.remove("mode-grabbing");
  saveActiveSpec();
}

function wireEvents() {
  dom.canvas.addEventListener("pointerdown", onPointerDown);
  dom.canvas.addEventListener("pointermove", onPointerMove);
  dom.canvas.addEventListener("pointerup", onPointerUp);
  dom.canvas.addEventListener("pointercancel", onPointerUp);

  dom.playSelect.addEventListener("change", () => loadPlay(Number(dom.playSelect.value)));

  dom.newPlay.addEventListener("click", () => {
    const fresh = createBlankPlay({ name: `Custom Play ${app.plays.length + 1}` });
    app.plays.push(fresh);
    loadPlay(app.plays.length - 1);
  });

  dom.mirrorPlay.addEventListener("click", () => {
    app.spec = mirrorPlay(app.spec);
    saveActiveSpec();
    recomputeLegality();
    syncAllControls();
  });

  for (const b of dom.toolBtns) {
    b.addEventListener("click", () => setTool(b.dataset.tool));
  }

  dom.snapGuides.addEventListener("change", () => {
    app.snapGuides = dom.snapGuides.checked;
  });

  dom.previewDef.addEventListener("change", () => {
    app.showDefensePreview = dom.previewDef.checked;
    recomputeLegality();
  });

  dom.covSelect.addEventListener("change", () => {
    app.coverage = dom.covSelect.value;
    if (app.showDefensePreview) recomputeLegality();
  });

  dom.defPers.addEventListener("change", () => {
    app.defPersonnel = dom.defPers.value;
    if (app.showDefensePreview) recomputeLegality();
  });

  dom.boxTilt.addEventListener("input", () => {
    app.runCred = Number(dom.boxTilt.value) / 100;
    dom.boxTiltVal.textContent = `${dom.boxTilt.value}%`;
    if (app.showDefensePreview) recomputeLegality();
  });

  dom.noFlagsToggle.addEventListener("change", () => {
    app.noFlags = dom.noFlagsToggle.checked;
    dom.noFlagsWrap.classList.toggle("is-backyard", app.noFlags);
    dom.noFlagsLabel.textContent = app.noFlags ? "No Flags / Backyard" : "Strict NFL Rules";
  });

  dom.runPlay.addEventListener("click", startSandboxRun);
  dom.rerunPlay.addEventListener("click", startSandboxRun);
  dom.backDesign.addEventListener("click", enterDesignMode);

  dom.replayPlay.addEventListener("click", () => {
    if (app.mode !== "replay" || !app.simState) return;
    if (app.replayIdx >= app.simState.tape.length - 1) app.replayIdx = 0;
    app.replayPlaying = !app.replayPlaying;
    dom.replayPlay.textContent = app.replayPlaying ? "Pause" : "Play";
  });

  dom.replayStepBack.addEventListener("click", () => {
    if (app.mode !== "replay" || !app.simState) return;
    app.replayPlaying = false;
    dom.replayPlay.textContent = "Play";
    app.replayIdx = Math.max(0, app.replayIdx - 1);
    dom.replayScrub.value = String(app.replayIdx);
    updateReplayTime();
  });

  dom.replayStepFwd.addEventListener("click", () => {
    if (app.mode !== "replay" || !app.simState) return;
    app.replayPlaying = false;
    dom.replayPlay.textContent = "Play";
    app.replayIdx = Math.min(app.simState.tape.length - 1, app.replayIdx + 1);
    dom.replayScrub.value = String(app.replayIdx);
    updateReplayTime();
  });

  dom.replaySpeed.addEventListener("change", () => {
    app.replaySpeed = Number(dom.replaySpeed.value) || 0.5;
  });

  dom.replayScrub.addEventListener("input", () => {
    if (app.mode !== "replay" || !app.simState) return;
    app.replayPlaying = false;
    dom.replayPlay.textContent = "Play";
    app.replayIdx = clamp(Number(dom.replayScrub.value), 0, Math.max(0, app.simState.tape.length - 1));
    updateReplayTime();
  });

  dom.coverageReveal.addEventListener("change", () => {
    app.showCoverageReveal = dom.coverageReveal.checked;
  });

  // Play setup inspector
  dom.playName.addEventListener("input", () => {
    app.spec.name = dom.playName.value || "Untitled Play";
    saveActiveSpec();
  });

  dom.personnelSelect.addEventListener("change", () => {
    const pers = dom.personnelSelect.value;
    const snapKind = app.spec.ballGraph?.snapKind || "gun";
    app.spec.personnel = pers;
    app.spec.players = buildPersonnelPlayers(pers, snapKind);
    app.spec.assignments = defaultAssignmentsFor(app.spec.players);
    app.spec.presnap = [];
    const passNode = currentPassNode();
    passNode.reads = app.spec.players
      .filter((p) => app.spec.assignments[p.id]?.role === "route")
      .slice(0, 3)
      .map((p) => p.id);
    app.selectedPlayerId = app.spec.players[7]?.id || app.spec.players[0].id;
    app.selectedVertex = null;
    saveActiveSpec();
    recomputeLegality();
    syncAllControls();
  });

  dom.playType.addEventListener("change", () => {
    app.spec.playType = dom.playType.value;
    saveActiveSpec();
    recomputeLegality();
  });

  dom.snapKind.addEventListener("change", () => {
    const k = dom.snapKind.value;
    app.spec.ballGraph.snapKind = k;
    const qb = app.spec.players.find((p) => p.pos === "QB");
    if (qb) {
      qb.align.dy = k === "under" ? -1.15 : k === "pistol" ? -3.8 : -4.8;
      qb.align.onLos = false;
    }
    saveActiveSpec();
    recomputeLegality();
    syncPlayerInspector();
  });

  dom.dropStyle.addEventListener("change", () => {
    app.spec.drop.style = dom.dropStyle.value;
    saveActiveSpec();
  });

  for (const b of dom.slideBtns) {
    b.addEventListener("click", () => {
      app.spec.protection.slide = Number(b.dataset.slide);
      saveActiveSpec();
      syncAllControls();
    });
  }

  // Player inspector controls
  dom.pLabel.addEventListener("input", () => {
    const p = getSelectedPlayer();
    if (!p) return;
    p.label = dom.pLabel.value.trim() || p.label;
    saveActiveSpec();
    recomputeLegality();
  });

  dom.pPos.addEventListener("change", () => {
    const p = getSelectedPlayer();
    if (!p) return;
    p.pos = dom.pPos.value;
    saveActiveSpec();
    recomputeLegality();
    syncPlayerInspector();
  });

  dom.pNum.addEventListener("input", () => {
    const p = getSelectedPlayer();
    if (!p) return;
    const n = Number(dom.pNum.value);
    if (Number.isFinite(n)) p.num = clamp(Math.round(n), 0, 99);
    saveActiveSpec();
    recomputeLegality();
    syncPlayerInspector();
  });

  dom.pRole.addEventListener("change", () => {
    const p = getSelectedPlayer();
    if (!p) return;
    const role = dom.pRole.value;
    if (role === "route") {
      const prev = app.spec.assignments[p.id]?.route;
      app.spec.assignments[p.id] = {
        role: "route",
        route: prev && prev.pts?.length ? prev : { releaseDelay: 0, pts: [{ dx: p.align.dx, dy: 8, pace: 1.0, action: "cut" }] },
      };
    } else if (role === "block") {
      app.spec.assignments[p.id] = { role: "block", block: { kind: "passPro", dir: 0 } };
    } else if (role === "runner") {
      app.spec.playType = "run";
      app.spec.assignments[p.id] = {
        role: "runner",
        run: { pts: [{ dx: p.align.dx + 1.5, dy: 0.6 }, { dx: p.align.dx + 2.5, dy: 8.0 }] },
      };
    } else {
      app.spec.assignments[p.id] = { role: "passer" };
    }
    app.selectedVertex = null;
    saveActiveSpec();
    recomputeLegality();
    syncAllControls();
  });

  dom.pOnLos.addEventListener("change", () => {
    const p = getSelectedPlayer();
    if (!p) return;
    p.align.onLos = dom.pOnLos.checked;
    p.align.dy = p.align.onLos ? -0.35 : -1.3;
    saveActiveSpec();
    recomputeLegality();
    syncPlayerInspector();
  });

  dom.pReported.addEventListener("change", () => {
    const p = getSelectedPlayer();
    if (!p) return;
    p.reportedEligible = dom.pReported.checked;
    saveActiveSpec();
    recomputeLegality();
    syncPlayerInspector();
  });

  for (const b of dom.readBtns) {
    b.addEventListener("click", () => {
      const p = getSelectedPlayer();
      if (!p) return;
      const num = Number(b.dataset.read);
      const passNode = currentPassNode();
      const reads = (passNode.reads || []).filter((id) => id !== p.id);
      if (num > 0) reads.splice(Math.min(num - 1, reads.length), 0, p.id);
      passNode.reads = reads;
      saveActiveSpec();
      syncPlayerInspector();
    });
  }

  dom.pDelay.addEventListener("input", () => {
    const p = getSelectedPlayer();
    const asgn = p && app.spec.assignments[p.id];
    if (!asgn || asgn.role !== "route") return;
    const sec = Number(dom.pDelay.value) / 10;
    asgn.route.releaseDelay = sec;
    dom.delayVal.textContent = `${sec.toFixed(1)}s`;
    saveActiveSpec();
  });

  dom.vertexAction.addEventListener("change", () => {
    const v = app.selectedVertex;
    const pt = v && app.spec.assignments[v.playerId]?.route?.pts?.[v.idx];
    if (!pt) return;
    pt.action = dom.vertexAction.value;
    saveActiveSpec();
    recomputeLegality();
  });

  dom.vertexDel.addEventListener("click", () => {
    const v = app.selectedVertex;
    const pts = v && app.spec.assignments[v.playerId]?.route?.pts;
    if (!pts || !pts[v.idx]) return;
    pts.splice(v.idx, 1);
    app.selectedVertex = pts.length ? { playerId: v.playerId, idx: Math.max(0, v.idx - 1), kind: "route" } : null;
    saveActiveSpec();
    recomputeLegality();
    syncPlayerInspector();
  });

  dom.clearRoute.addEventListener("click", () => {
    const p = getSelectedPlayer();
    if (!p) return;
    app.spec.assignments[p.id] = { role: "route", route: { releaseDelay: 0, pts: [] } };
    app.selectedVertex = null;
    saveActiveSpec();
    recomputeLegality();
    syncPlayerInspector();
  });

  dom.pBlockKind.addEventListener("change", () => {
    const p = getSelectedPlayer();
    const asgn = p && app.spec.assignments[p.id];
    if (!asgn || asgn.role !== "block") return;
    const kind = dom.pBlockKind.value;
    asgn.block = { kind, dir: kind === "slideLeft" ? -1 : kind === "slideRight" || kind === "runDrive" || kind === "pullLead" ? 1 : 0 };
    saveActiveSpec();
  });

  dom.motionTrigger.addEventListener("change", () => {
    const p = getSelectedPlayer();
    const m = p && (app.spec.presnap || []).find((s) => s.kind === "motion" && s.playerId === p.id);
    if (m) {
      m.trigger = dom.motionTrigger.value;
      saveActiveSpec();
      recomputeLegality();
    }
  });

  dom.clearMotion.addEventListener("click", () => {
    const p = getSelectedPlayer();
    if (!p) return;
    app.spec.presnap = (app.spec.presnap || []).filter((s) => !(s.kind === "motion" && s.playerId === p.id));
    saveActiveSpec();
    recomputeLegality();
  });

  // JSON Import / Export Modal
  dom.jsonOpen.addEventListener("click", () => {
    dom.jsonText.value = serializePlay(app.spec);
    dom.jsonStatus.textContent = "";
    dom.jsonModal.hidden = false;
  });

  dom.jsonClose.addEventListener("click", () => {
    dom.jsonModal.hidden = true;
  });

  dom.jsonCopy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(dom.jsonText.value);
      dom.jsonStatus.textContent = "Copied PlaySpec v1 JSON to clipboard.";
    } catch {
      dom.jsonText.select();
      dom.jsonStatus.textContent = "Selected JSON — press Ctrl/Cmd+C to copy.";
    }
  });

  dom.jsonImport.addEventListener("click", () => {
    try {
      const loaded = parsePlay(dom.jsonText.value);
      app.spec = loaded;
      saveActiveSpec();
      recomputeLegality();
      syncAllControls();
      dom.jsonModal.hidden = true;
    } catch (err) {
      dom.jsonStatus.textContent = `Invalid JSON: ${err.message}`;
    }
  });

  // Keyboard shortcuts
  window.addEventListener("keydown", (ev) => {
    const tag = ev.target && ev.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (ev.code === "Space") {
      ev.preventDefault();
      if (app.mode === "design") startSandboxRun();
      else if (app.mode === "replay") dom.replayPlay.click();
    } else if (ev.code === "Escape" && app.mode !== "design") {
      enterDesignMode();
    } else if (app.mode === "design") {
      if (ev.key === "1") setTool("select");
      else if (ev.key === "2") setTool("route");
      else if (ev.key === "3") setTool("motion");
      else if (ev.key === "4") setTool("run");
      else if (ev.key === "m" || ev.key === "M") dom.mirrorPlay.click();
    }
  });
}

function resizeCanvas() {
  const rect = dom.stageWrap.getBoundingClientRect();
  const W = Math.max(320, Math.round(rect.width));
  const H = Math.max(320, Math.round(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (dom.canvas.width !== Math.round(W * dpr) || dom.canvas.height !== Math.round(H * dpr)) {
    dom.canvas.width = Math.round(W * dpr);
    dom.canvas.height = Math.round(H * dpr);
  }
  fitViewport(vp, W, H, DEFAULT_LOS, 11, 31);
  return dpr;
}

function tickFrame(nowMs) {
  const dt = app.lastRaf ? Math.min(0.05, (nowMs - app.lastRaf) / 1000) : DT;
  app.lastRaf = nowMs;

  if (app.mode === "live" && app.simState) {
    // Advance simulation smoothly at 60 Hz wall-clock pace
    const steps = Math.max(1, Math.min(3, Math.round(dt / DT)));
    for (let i = 0; i < steps && app.simState.phase !== "dead"; i++) {
      stepSandboxPlay(app.simState, DT);
    }
    if (app.simState.phase === "dead") {
      enterReplayMode();
    }
  } else if (app.mode === "replay" && app.replayPlaying && app.simState) {
    app.replayAccum += dt * 30 * app.replaySpeed; // tape recorded at 30 Hz
    while (app.replayAccum >= 1) {
      app.replayAccum -= 1;
      if (app.replayIdx < app.simState.tape.length - 1) {
        app.replayIdx += 1;
      } else {
        app.replayPlaying = false;
        dom.replayPlay.textContent = "Play";
        break;
      }
    }
    dom.replayScrub.value = String(app.replayIdx);
    updateReplayTime();
  }

  const dpr = resizeCanvas();
  const activeFrame =
    app.mode === "live" && app.simState
      ? app.simState.tape[app.simState.tape.length - 1]
      : app.mode === "replay" && app.simState
        ? app.simState.tape[clamp(app.replayIdx, 0, Math.max(0, app.simState.tape.length - 1))]
        : null;

  renderChalkboard(ctx, vp, {
    spec: app.spec,
    legality: app.legality,
    ballX: DEFAULT_BALL_X,
    los: DEFAULT_LOS,
    togo: DEFAULT_TOGO,
    dpr,
    mode: app.mode,
    frame: activeFrame,
    previewDef: app.previewDefState,
    coverageReveal: app.simState?.coverageReveal || null,
    showCoverageReveal: app.mode === "replay" && app.showCoverageReveal,
    ui: {
      selectedPlayerId: app.selectedPlayerId,
      selectedVertex: app.selectedVertex,
      dragInfo: app.dragInfo,
      showDefensePreview: app.showDefensePreview,
    },
  });

  requestAnimationFrame(tickFrame);
}

// Expose read-only inspection hook for automated playtests/captures without polluting gameplay.
window.__playbookDebug = {
  getState: () => ({
    mode: app.mode,
    tool: app.tool,
    selectedPlayerId: app.selectedPlayerId,
    coverage: app.coverage,
    noFlags: app.noFlags,
    legality: app.legality,
    result: app.simState?.result || null,
    tapeLen: app.simState?.tape?.length || 0,
    replayIdx: app.replayIdx,
    showCoverageReveal: app.showCoverageReveal,
  }),
  fieldToCanvasPoint: (dx, dy) => {
    const rect = dom.canvas.getBoundingClientRect();
    const p = fieldToScreen(vp, DEFAULT_BALL_X + dx, DEFAULT_LOS + dy);
    return { x: rect.left + p.x, y: rect.top + p.y };
  },
};

populateStaticSelects();
wireEvents();
loadPlay(0);
setTool("select");
requestAnimationFrame(tickFrame);
