import { teamByCode } from "../../../qb/js/render/teams.js";
import { checkPlayLegality } from "../sim/nfl-rules.js";
import { createSandboxPlay, runSandboxPlay } from "../sim/runner.js";
import {
  COMPARISON_SEED_BASE,
  COMPARISON_SNAPS,
  REAL_SITUATIONS,
  compareMatchup,
  comparisonSeeds,
  createMatchupAcc,
  formatDownDistance,
  judgeSituationPlay,
  recordMatchupSnap,
  situationById,
  situationCoverageName,
  situationRunOptions,
  snapshotMatchupAcc,
} from "../sim/situations.js";
import { boardTeams, renderPlayFieldSvg, renderRateBarSvg, renderTeamChipSvg } from "../render/compare-svg.js";
import { ballWords } from "../render/ball-marks.js";
import { resultWords } from "./film-words.js";
import { $, app, BALL_X, LOS, TOGO, setHidden, setText } from "./state.js";

const CATEGORIES = [
  { id: "all", label: "All" },
  { id: "goal-line", label: "Goal Line" },
  { id: "4th-short", label: "4th & Short" },
  { id: "last-seconds", label: "Last Seconds" },
];

const CATEGORY_LABEL = {
  "goal-line": "Goal Line",
  "4th-short": "4th & Short",
  "last-seconds": "Last Seconds",
};

const PERSONNEL_LABEL = {
  base: "Base 4-3",
  nickel: "Nickel (5 DB)",
  dime: "Dime (6 DB)",
};

function el(tag, className = "", text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = String(text);
  return node;
}

function pct(rate) {
  return Math.round((Number(rate) || 0) * 100);
}

function signedYds(y) {
  const n = Number(y) || 0;
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)} yds`;
}

function shortGoal(sit) {
  return sit.winKind === "td" ? "Need: TD" : `Need: 1st Down (${sit.togo}+ yds)`;
}

function baseSeedFor(sit) {
  const idx = REAL_SITUATIONS.findIndex((s) => s.id === sit.id);
  return COMPARISON_SEED_BASE + (idx >= 0 ? idx * 1009 : 0);
}

export function createSituationsUi({
  board,
  plays,
  refresh,
  reset,
  startCoachRun,
  syncHint,
  syncDefenseControls,
  syncReveal,
  redraw,
  library = null,
}) {
  const dom = {
    shell: $(".app"),
    openBtn: $("[data-situations-btn]"),
    bar: $("[data-sit-bar]"),
    barTeams: $("[data-sit-bar-teams]"),
    barClock: $("[data-sit-bar-clock]"),
    barSpot: $("[data-sit-bar-spot]"),
    barGoal: $("[data-sit-bar-goal]"),
    barSwitch: $("[data-sit-switch]"),
    barCompare: $("[data-sit-open-cmp]"),
    barExit: $("[data-sit-exit]"),
    defHint: $("[data-sit-def-hint]"),
    replayCompare: $("[data-sit-compare]"),
    pickerModal: $("[data-sit-modal]"),
    pickerClose: $("[data-sit-modal-close]"),
    pickerTabs: $("[data-sit-tabs]"),
    pickerGrid: $("[data-sit-grid]"),
    pickerExit: $("[data-sit-modal-exit]"),
    cmpModal: $("[data-cmp-modal]"),
    cmpClose: $("[data-cmp-close]"),
    cmpTitle: $("[data-cmp-title]"),
    cmpMeta: $("[data-cmp-meta]"),
    cmpVerdict: $("[data-cmp-verdict]"),
    cmpDefReveal: $("[data-cmp-def-reveal]"),
    cmpPlayerName: $("[data-cmp-player-name]"),
    cmpPlayerField: $("[data-cmp-player-field]"),
    cmpPlayerSide: $("[data-cmp-player-side]"),
    cmpCoachSide: $("[data-cmp-coach-side]"),
    coachName: $("[data-coach-name]"),
    coachCall: $("[data-coach-call]"),
    coachBall: $("[data-coach-ball]"),
    coachStory: $("[data-coach-story]"),
    coachBack: $("[data-coach-back]"),
    cmpPlayerStats: $("[data-cmp-player-stats]"),
    cmpCoachName: $("[data-cmp-coach-name]"),
    cmpCoachField: $("[data-cmp-coach-field]"),
    cmpCoachNote: $("[data-cmp-coach-note]"),
    cmpCoachStats: $("[data-cmp-coach-stats]"),
    cmpRealBadge: $("[data-cmp-real-badge]"),
    cmpRealMeta: $("[data-cmp-real-meta]"),
    cmpRealSummary: $("[data-cmp-real-summary]"),
    cmpMatchupCall: $("[data-cmp-matchup-call]"),
    cmpSimProgress: $("[data-cmp-progress]"),
    cmpTweak: $("[data-cmp-tweak]"),
    cmpWatchCoach: $("[data-cmp-watch-coach]"),
    cmpSwitch: $("[data-cmp-switch]"),
    cmpDone: $("[data-cmp-done]"),
  };

  let activeId = null;
  let activeCategory = "all";
  let freeLabBackup = null;
  let pickerOpen = false;
  let compareOpen = false;
  let attemptCount = 0;
  let lastLiveSeed = 0;
  let lastRunData = null; // { sitId, playerSpec, run, verdict, comparison }
  let compareJobId = 0;
  let compareRaf = 0;
  let compareWorker = null;
  let compareWorkerBusy = false;
  let workerBroken = false;
  let openTimer = 0;
  const triedIds = new Set();
  function loadTried() {
    const saved = library?.setting("situationsPlayed");
    if (Array.isArray(saved)) for (const id of saved) if (situationById(id)) triedIds.add(id);
  }

  let coachAttempt = 0;
  let suppressCmpFocus = false;
  let pickerFocusBoard = false;

  function focusBoard() {
    const target = $("[data-canvas]") || $("[data-stage-wrap]");
    if (!target || typeof target.focus !== "function") return;
    target.focus({ preventScroll: true });
  }

  function active() {
    return activeId ? situationById(activeId) : null;
  }

  function dropWorker() {
    if (!compareWorker) return;
    try {
      compareWorker.terminate();
    } catch (_) {
      // Already closed
    }
    compareWorker = null;
    compareWorkerBusy = false;
  }

  function cancelJobs() {
    if (openTimer) {
      clearTimeout(openTimer);
      openTimer = 0;
    }
    if (compareRaf) {
      cancelAnimationFrame(compareRaf);
      compareRaf = 0;
    }
    if (compareWorkerBusy) dropWorker();
    compareJobId += 1;
  }

  function showDialog(modal, kind) {
    if (!modal) return;
    if (kind === "picker") pickerOpen = true;
    else compareOpen = true;
    try {
      if (typeof modal.showModal === "function") modal.showModal();
    } catch (_) {
      // Already open or stubbed DOM in tests
    }
  }

  function closeDialog(modal, kind) {
    if (kind === "picker") pickerOpen = false;
    else {
      compareOpen = false;
      if (openTimer) {
        clearTimeout(openTimer);
        openTimer = 0;
      }
    }
    try {
      if (typeof modal?.close === "function") modal.close();
    } catch (_) {
      // Stubbed DOM
    }
  }

  function buildMatchupHeader(sit, compact = false) {
    const offTeam = teamByCode(sit.offense);
    const defTeam = teamByCode(sit.defense);
    const wrap = el("span", compact ? "sit-score-inline" : "sit-score-row");
    wrap.append(
      renderTeamChipSvg(sit.offense, offTeam),
      el("span", "sit-score-num", String(sit.offenseScore)),
      el("span", "sit-score-dash", "–"),
      el("span", "sit-score-num", String(sit.defenseScore)),
      renderTeamChipSvg(sit.defense, defTeam)
    );
    return wrap;
  }

  function renderPickerTabs() {
    const counts = { all: REAL_SITUATIONS.length };
    for (const s of REAL_SITUATIONS) {
      for (const c of s.categories || []) counts[c] = (counts[c] || 0) + 1;
    }
    dom.pickerTabs.replaceChildren(
      ...CATEGORIES.map((cat) => {
        const btn = el("button", `sit-tab${activeCategory === cat.id ? " is-active" : ""}`, `${cat.label} (${counts[cat.id] || 0})`);
        btn.type = "button";
        btn.dataset.sitCat = cat.id;
        btn.setAttribute("aria-pressed", String(activeCategory === cat.id));
        btn.addEventListener("click", () => {
          activeCategory = cat.id;
          renderPickerTabs();
          renderPickerGrid();
        });
        return btn;
      })
    );
  }

  function renderPickerGrid() {
    const list = activeCategory === "all"
      ? REAL_SITUATIONS
      : REAL_SITUATIONS.filter((s) => (s.categories || []).includes(activeCategory));

    dom.pickerGrid.replaceChildren(
      ...list.map((sit) => {
        const card = el("button", `sit-card${sit.id === activeId ? " is-current" : ""}`);
        card.type = "button";
        card.dataset.sitId = sit.id;

        const top = el("div", "sit-card-top");
        top.append(el("span", "sit-card-game", `${sit.game} · ${sit.date}`));
        for (const c of sit.categories || []) {
          top.append(el("span", "sit-card-cat", CATEGORY_LABEL[c] || c));
        }
        if (triedIds.has(sit.id)) top.append(el("span", "sit-card-tried", "Played"));

        const scoreLine = el("div", "sit-card-scoreline");
        scoreLine.append(
          buildMatchupHeader(sit, false),
          el("span", "sit-card-clock", `${sit.quarter} · ${sit.clock}`)
        );

        const spotLine = el("div", "sit-card-spotline");
        spotLine.append(
          el("strong", "sit-card-down", `${formatDownDistance(sit.down, sit.togo, sit.los)} · ${sit.spotLabel}`),
          el("span", "sit-card-goal", shortGoal(sit))
        );

        const stakes = el("p", "sit-card-stakes", sit.stakes);

        card.append(top, scoreLine, spotLine, stakes);
        card.addEventListener("click", () => {
          pickerFocusBoard = true;
          enterSituation(sit.id);
          closeDialog(dom.pickerModal, "picker");
        });
        return card;
      })
    );
    setHidden(dom.pickerExit, !activeId);
  }

  function syncHud() {
    const sit = active();
    const inSit = !!sit;
    dom.shell.classList.toggle("is-situation", inSit);
    dom.openBtn.classList.toggle("is-active", inSit);
    setHidden(dom.bar, !inSit);
    setHidden(dom.defHint, !inSit);

    if (!sit) {
      setHidden(dom.barCompare, true);
      setHidden(dom.replayCompare, true);
      return;
    }

    dom.barTeams.replaceChildren(buildMatchupHeader(sit, true));
    setText(dom.barClock, `${sit.quarter} ${sit.clock}`);
    setText(dom.barSpot, `${formatDownDistance(sit.down, sit.togo, sit.los)} · ${sit.spotLabel}`);
    setText(dom.barGoal, shortGoal(sit));

    const persText = PERSONNEL_LABEL[sit.defSetup.defPersonnel] || sit.defSetup.defPersonnel;
    setText(dom.defHint, `${persText} lined up · Call hidden · Strict NFL`);
    dom.defHint.title = sit.stakes;

    const hasResult = !!(lastRunData && lastRunData.sitId === sit.id);
    setHidden(dom.barCompare, !hasResult);
    setHidden(dom.replayCompare, !hasResult);
  }

  function enterSituation(id) {
    const sit = situationById(id);
    if (!sit) return;
    cancelJobs();

    if (!activeId) {
      freeLabBackup = {
        coverage: app.coverage,
        defPersonnel: app.defPersonnel,
        runCred: app.runCred,
        noFlags: app.noFlags,
        showShell: app.showShell,
        showReveal: app.showReveal,
        session: plays?.captureSession ? plays.captureSession() : null,
      };
    }

    activeId = sit.id;
    attemptCount = 0;
    lastRunData = null;
    app.situationId = sit.id;
    app.watchingCoach = false;
    app.coachSpec = null;
    app.coachLegality = null;
    app.los = sit.los;
    app.togo = sit.togo;
    app.down = sit.down;
    app.ballX = sit.ballX;
    app.showShell = true;
    app.noFlags = false;

    reset();
    board.setSpot({ ballX: sit.ballX, los: sit.los, togo: sit.togo, teams: boardTeams(teamByCode(sit.offense), teamByCode(sit.defense)) });
    if (plays?.enterSituationPlay) {
      plays.enterSituationPlay({
        sitId: sit.id,
        sitTitle: sit.title,
        basePlayId: freeLabBackup?.session?.playId ?? app.playId,
        baseSpec: freeLabBackup?.session?.spec ?? app.spec,
      });
    }
    syncHud();
    refresh();
    syncHint();
  }

  function exitSituation() {
    if (!activeId) return;
    cancelJobs();
    dropWorker();
    closeDialog(dom.pickerModal, "picker");
    closeDialog(dom.cmpModal, "compare");

    activeId = null;
    lastRunData = null;
    app.situationId = null;
    app.watchingCoach = false;
    app.coachSpec = null;
    app.coachLegality = null;
    app.los = LOS;
    app.togo = TOGO;
    app.down = 1;
    app.ballX = BALL_X;

    const saved = freeLabBackup;
    freeLabBackup = null;
    if (saved) {
      app.coverage = saved.coverage;
      app.defPersonnel = saved.defPersonnel;
      app.runCred = saved.runCred;
      app.noFlags = saved.noFlags;
      app.showShell = saved.showShell;
      app.showReveal = saved.showReveal;
      syncDefenseControls();
      syncReveal?.();
    }

    reset();
    board.setSpot({ ballX: BALL_X, los: LOS, togo: TOGO });
    if (saved?.session && plays?.restoreSession) {
      plays.restoreSession(saved.session);
    }
    syncHud();
    refresh();
    syncHint();
  }

  function defenseOptions() {
    const sit = active();
    if (!sit) return null;
    // The same defense the next snap will face.
    return situationRunOptions(sit, nextSeed(sit));
  }

  const nextSeed = (sit) => (baseSeedFor(sit) + attemptCount * 9973) >>> 0;

  function runOptions() {
    const sit = active();
    if (!sit) return null;
    lastLiveSeed = nextSeed(sit);
    attemptCount += 1;
    return situationRunOptions(sit, lastLiveSeed);
  }

  function renderStatsBlock(container, summary, tone, doneCount, totalCount) {
    if (!summary || !doneCount) {
      container.replaceChildren(el("div", "cmp-stat-pending", `Running ${totalCount} snaps…`));
      return;
    }
    const ratePct = pct(summary.winRate);
    const headline = el("div", "cmp-stat-head");
    headline.append(
      el("span", "cmp-stat-pct", `${ratePct}%`),
      el("span", "cmp-stat-frac", `${summary.wins} of ${summary.snaps} won`)
    );

    const barWrap = el("div", "cmp-stat-bar");
    barWrap.append(renderRateBarSvg(ratePct, tone));

    const meta = el("div", "cmp-stat-meta");
    meta.append(
      el("span", "", `Avg ${signedYds(summary.avgYards)}`),
      el("span", "", `${summary.tds} TD`),
      el("span", "", `${summary.turnovers} TO`)
    );
    if (summary.penalties > 0 || summary.legal === false) {
      meta.append(el("span", "cmp-stat-flags", `${summary.penalties || 0} flags`));
    }

    container.replaceChildren(headline, barWrap, meta);
  }

  function buildShellDefenders(sit, spec) {
    try {
      const preview = createSandboxPlay(spec, { ...situationRunOptions(sit, baseSeedFor(sit)), noFlags: true });
      return (preview.defense || []).map((d) => ({
        x: d.show?.x ?? d.x,
        y: d.show?.y ?? d.y,
        pos: d.pos || d.role,
        role: d.role,
      }));
    } catch (_) {
      return [];
    }
  }

  function renderComparisonReadout(cmp, covName) {
    const complete = !!cmp?.complete;
    const winner = complete ? cmp?.verdict?.winner || "tie" : "pending";
    const playerTone = winner === "player" ? "win" : "player";
    const coachTone = winner === "coach" ? "coach-win" : "coach";

    renderStatsBlock(dom.cmpPlayerStats, cmp?.player, playerTone, cmp?.done || 0, COMPARISON_SNAPS);
    renderStatsBlock(dom.cmpCoachStats, cmp?.coach, coachTone, cmp?.done || 0, COMPARISON_SNAPS);

    if (complete && cmp?.verdict) {
      dom.cmpMatchupCall.className = `cmp-matchup-call is-${winner}`;
      setText(dom.cmpMatchupCall, cmp.verdict.summary);
    } else {
      dom.cmpMatchupCall.className = "cmp-matchup-call is-pending";
      setText(dom.cmpMatchupCall, `Simulating ${cmp?.done || 0} of ${COMPARISON_SNAPS} snaps…`);
    }
    setText(dom.cmpSimProgress, `Both calls were simulated ${COMPARISON_SNAPS} times against ${covName} under the same conditions.`);
  }

  function populateComparisonModal(data) {
    const sit = situationById(data.sitId);
    if (!sit) return;
    const offTeam = teamByCode(sit.offense);
    const defTeam = teamByCode(sit.defense);
    const covName = situationCoverageName(sit);

    setText(dom.cmpTitle, sit.title);
    dom.cmpMeta.replaceChildren(
      buildMatchupHeader(sit, true),
      el("span", "cmp-meta-sep", "·"),
      el("span", "", `${sit.quarter} ${sit.clock}`),
      el("span", "cmp-meta-sep", "·"),
      el("span", "", `${formatDownDistance(sit.down, sit.togo, sit.los)} at ${sit.spotLabel}`),
      el("span", "cmp-meta-sep", "·"),
      el("span", "cmp-meta-goal", sit.winLabel)
    );

    dom.cmpVerdict.className = `cmp-verdict ${data.verdict.won ? "is-win" : "is-loss"}`;
    const words = resultWords(data.run);
    setText(dom.cmpVerdict, `Your snap: ${words.head}${words.yards ? ` ${words.yards} yds` : ""}. ${outcomeWords(data.verdict, false)}.`);

    dom.cmpDefReveal.replaceChildren(
      el("strong", "", "Defense revealed: "),
      document.createTextNode(covName),
      el("span", "cmp-drawing-note", `· ${sit.defSetup.lookNote}`)
    );

    const playerDef = buildShellDefenders(sit, data.playerSpec);
    const coachDef = buildShellDefenders(sit, sit.coach.play);

    setText(dom.cmpPlayerSide, "Your play");
    setText(dom.cmpPlayerName, data.playerSpec.name || "Untitled Play");
    dom.cmpPlayerField.replaceChildren(
      renderPlayFieldSvg({
        spec: data.playerSpec,
        shellDefense: playerDef,
        los: sit.los,
        togo: sit.togo,
        ballX: sit.ballX,
        offenseTeam: offTeam,
        defenseTeam: defTeam,
        title: `Your play diagram: ${data.playerSpec.name || "Untitled Play"}`,
      })
    );
    setText(dom.cmpCoachSide, "Coach's call");
    setText(dom.cmpCoachName, sit.coach.callName);
    dom.cmpCoachField.replaceChildren(
      renderPlayFieldSvg({
        spec: sit.coach.play,
        shellDefense: coachDef,
        los: sit.los,
        togo: sit.togo,
        ballX: sit.ballX,
        offenseTeam: offTeam,
        defenseTeam: defTeam,
        title: `Coach's real call diagram: ${sit.coach.callName}`,
      })
    );

    if (sit.coach.drawingNote) {
      dom.cmpCoachNote.replaceChildren(
        el("span", "cmp-drawing-tag", "Our drawing"),
        el("span", "cmp-drawing-note", sit.coach.drawingNote)
      );
      setHidden(dom.cmpCoachNote, false);
    } else {
      dom.cmpCoachNote.replaceChildren();
      setHidden(dom.cmpCoachNote, true);
    }

    dom.cmpRealBadge.className = `cmp-real-badge ${sit.coach.worked ? "is-worked" : "is-failed"}`;
    setText(dom.cmpRealBadge, sit.coach.worked ? "WORKED IN REAL LIFE" : "FAILED IN REAL LIFE");
    setText(dom.cmpRealMeta, `${sit.date} · ${sit.game} · ${sit.coach.name}`);
    setText(dom.cmpRealSummary, sit.coach.realSummary);

    renderComparisonReadout(data.comparison, covName);
  }

  function runComparisonMainThread(data, sit, jobId, covName) {
    const seeds = comparisonSeeds(COMPARISON_SNAPS);
    const playerAcc = createMatchupAcc();
    const coachAcc = createMatchupAcc();
    const playerLegal = checkPlayLegality(data.playerSpec).legal;
    let idx = 0;

    const step = () => {
      if (jobId !== compareJobId) return;
      const frameStart = performance.now();
      do {
        const seed = seeds[idx];
        const opts = { ...situationRunOptions(sit, seed), recordTape: false };
        recordMatchupSnap(playerAcc, sit, runSandboxPlay(data.playerSpec, opts), seed);
        recordMatchupSnap(coachAcc, sit, runSandboxPlay(sit.coach.play, opts), seed);
        idx++;
      } while (idx < seeds.length && performance.now() - frameStart < 10);

      const playerSummary = snapshotMatchupAcc(playerAcc, playerLegal);
      const coachSummary = snapshotMatchupAcc(coachAcc, true);
      const complete = idx >= seeds.length;
      const verdict = complete ? compareMatchup(playerSummary, coachSummary) : null;

      data.comparison = {
        snaps: COMPARISON_SNAPS,
        done: idx,
        complete,
        player: playerSummary,
        coach: coachSummary,
        verdict,
      };

      if (compareOpen && lastRunData === data) {
        renderComparisonReadout(data.comparison, covName);
      }

      if (!complete) {
        compareRaf = requestAnimationFrame(step);
      } else {
        compareRaf = 0;
      }
    };

    compareRaf = requestAnimationFrame(step);
  }

  function startComparisonBatch(data) {
    const sit = situationById(data.sitId);
    if (!sit) return;
    cancelJobs();
    const jobId = compareJobId;
    const covName = situationCoverageName(sit);

    data.comparison = {
      snaps: COMPARISON_SNAPS,
      done: 0,
      complete: false,
      player: null,
      coach: null,
      verdict: null,
    };

    if (typeof Worker !== "undefined" && !workerBroken) {
      try {
        if (!compareWorker) {
          compareWorker = new Worker(new URL("../sim/situations-worker.js", import.meta.url), { type: "module" });
        }
        compareWorkerBusy = true;
        compareWorker.onmessage = (ev) => {
          const msg = ev.data;
          if (!msg || msg.jobId !== compareJobId) return;
          const complete = msg.type === "done";
          if (complete) compareWorkerBusy = false;
          data.comparison = {
            snaps: msg.snaps,
            done: msg.done,
            complete,
            player: msg.player,
            coach: msg.coach,
            verdict: complete ? msg.verdict : null,
          };
          if (compareOpen && lastRunData === data) {
            renderComparisonReadout(data.comparison, covName);
          }
        };
        compareWorker.onerror = () => {
          workerBroken = true;
          dropWorker();
          if (jobId === compareJobId && !data.comparison?.complete) {
            runComparisonMainThread(data, sit, jobId, covName);
          }
        };
        compareWorker.postMessage({
          jobId,
          situationId: sit.id,
          playerSpec: data.playerSpec,
          snaps: COMPARISON_SNAPS,
        });
        return;
      } catch (_) {
        workerBroken = true;
        dropWorker();
      }
    }

    runComparisonMainThread(data, sit, jobId, covName);
  }

  function openCompare() {
    if (!lastRunData) return;
    if (openTimer) {
      clearTimeout(openTimer);
      openTimer = 0;
    }
    populateComparisonModal(lastRunData);
    showDialog(dom.cmpModal, "compare");
    const cmp = lastRunData.comparison;
    if (!cmp || (!cmp.complete && !compareWorkerBusy && !compareRaf)) {
      startComparisonBatch(lastRunData);
    }
  }

  function openPicker() {
    loadTried();
    renderPickerTabs();
    renderPickerGrid();
    showDialog(dom.pickerModal, "picker");
  }

  // What the snap meant for the situation, without saying the result twice.
  function outcomeWords(verdict, coach) {
    const short = /stopped ([\d.]+) yds short of the (goal line|sticks)/i.exec(verdict.reason);
    if (short) return `${short[1]} yds short of the ${short[2]}`;
    if (verdict.won) return coach ? "Coach's call wins the down" : "You win the down";
    return coach ? "Defense stops the coach's call" : "Defense holds";
  }

  function outcome(verdict, coach) {
    return {
      head: { "1ST DOWN": "First down", SHORT: "Stopped short" }[verdict.badge] || "",
      filmLabel: outcomeWords(verdict, coach),
      tone: verdict.won ? "is-good" : "is-bad",
      verdict,
    };
  }

  function showCoach(sit) {
    setText(dom.coachName, sit.coach.name);
    setText(dom.coachCall, sit.coach.callName);
    setText(dom.coachBall, ballWords(sit.coach.play));
    setText(dom.coachStory, `${sit.coach.worked ? "Worked in real life." : "Failed in real life."} ${sit.coach.realSummary}`);
  }

  function onRunFinished(run, spec) {
    const sit = active();
    if (!sit) return null;

    if (app.watchingCoach) return outcome(judgeSituationPlay(sit, run?.result, { actor: "coach" }), true);

    const verdict = judgeSituationPlay(sit, run?.result, { actor: "player" });
    loadTried();
    if (!triedIds.has(sit.id)) {
      triedIds.add(sit.id);
      library?.saveSetting("situationsPlayed", [...triedIds]);
    }
    const data = {
      sitId: sit.id,
      playerSpec: structuredClone(spec),
      run,
      verdict,
      comparison: null,
    };
    lastRunData = data;
    syncHud();
    startComparisonBatch(data);

    openTimer = setTimeout(() => {
      openTimer = 0;
      if (activeId === sit.id && app.mode === "replay" && !app.watchingCoach && lastRunData === data) {
        populateComparisonModal(data);
        showDialog(dom.cmpModal, "compare");
      }
    }, 620);

    return outcome(verdict, false);
  }

  function rerunCoach() {
    const sit = active();
    if (!sit || !app.watchingCoach) return false;
    coachAttempt += 1;
    const seed = ((lastLiveSeed || baseSeedFor(sit)) + coachAttempt * 7919) >>> 0;
    app.coachSpec = structuredClone(sit.coach.play);
    app.coachLegality = checkPlayLegality(app.coachSpec);
    app.showReveal = true;
    board.specChanged();
    startCoachRun(app.coachSpec, situationRunOptions(sit, seed));
    redraw();
    return true;
  }

  function onBeforeReset() {
    cancelJobs();
    if (app.watchingCoach) {
      app.watchingCoach = false;
      app.coachSpec = null;
      app.coachLegality = null;
      board.specChanged();
    }
  }

  function onPlayChanged() {
    if (!activeId) return;
    cancelJobs();
    if (lastRunData) {
      lastRunData = null;
      syncHud();
    }
  }

  function isModalOpen() {
    return pickerOpen || compareOpen;
  }

  function closeAll() {
    if (pickerOpen) closeDialog(dom.pickerModal, "picker");
    if (compareOpen) closeDialog(dom.cmpModal, "compare");
  }

  function debugState() {
    const sit = active();
    return {
      situationId: activeId,
      title: sit?.title || null,
      los: app.los,
      togo: app.togo,
      down: app.down,
      pickerOpen,
      compareOpen,
      watchingCoach: app.watchingCoach,
      lastVerdict: lastRunData?.verdict || null,
      comparison: lastRunData?.comparison
        ? {
            snaps: lastRunData.comparison.snaps,
            done: lastRunData.comparison.done,
            complete: lastRunData.comparison.complete,
            player: lastRunData.comparison.player,
            coach: lastRunData.comparison.coach,
            verdict: lastRunData.comparison.verdict,
          }
        : null,
    };
  }

  dom.openBtn.addEventListener("click", openPicker);
  dom.barSwitch.addEventListener("click", openPicker);
  dom.barCompare.addEventListener("click", openCompare);
  dom.barExit.addEventListener("click", exitSituation);
  dom.replayCompare.addEventListener("click", openCompare);

  dom.pickerClose.addEventListener("click", () => closeDialog(dom.pickerModal, "picker"));
  dom.pickerExit.addEventListener("click", exitSituation);
  dom.pickerModal.addEventListener("close", () => {
    pickerOpen = false;
    if (pickerFocusBoard) {
      pickerFocusBoard = false;
      requestAnimationFrame(focusBoard);
    }
  });
  dom.pickerModal.addEventListener("click", (ev) => {
    if (ev.target === dom.pickerModal) closeDialog(dom.pickerModal, "picker");
  });

  dom.cmpClose.addEventListener("click", () => closeDialog(dom.cmpModal, "compare"));
  dom.cmpDone.addEventListener("click", () => closeDialog(dom.cmpModal, "compare"));
  dom.cmpModal.addEventListener("close", () => {
    compareOpen = false;
    if (openTimer) {
      clearTimeout(openTimer);
      openTimer = 0;
    }
    if (suppressCmpFocus) {
      suppressCmpFocus = false;
      return;
    }
    requestAnimationFrame(focusBoard);
  });
  dom.cmpModal.addEventListener("click", (ev) => {
    if (ev.target === dom.cmpModal) closeDialog(dom.cmpModal, "compare");
  });

  dom.coachBack.addEventListener("click", () => {
    reset();
    focusBoard();
  });

  dom.cmpTweak.addEventListener("click", () => {
    closeDialog(dom.cmpModal, "compare");
    reset();
  });

  dom.cmpSwitch.addEventListener("click", () => {
    suppressCmpFocus = true;
    closeDialog(dom.cmpModal, "compare");
    openPicker();
  });

  dom.cmpWatchCoach.addEventListener("click", () => {
    const sit = active();
    if (!sit) return;
    cancelJobs();
    closeDialog(dom.cmpModal, "compare");
    coachAttempt = 0;
    app.watchingCoach = true;
    app.coachSpec = structuredClone(sit.coach.play);
    app.coachLegality = checkPlayLegality(app.coachSpec);
    app.showReveal = true;
    showCoach(sit);
    board.specChanged();
    const opts = situationRunOptions(sit, lastLiveSeed || baseSeedFor(sit));
    startCoachRun(app.coachSpec, opts);
    redraw();
  });

  syncHud();

  return {
    active,
    shellSeed: () => (active() ? baseSeedFor(active()) : 1),
    defenseOptions,
    runOptions,
    openPicker,
    openCompare,
    enterSituation,
    exitSituation,
    onRunFinished,
    onBeforeReset,
    onPlayChanged,
    rerunCoach,
    isModalOpen,
    closeAll,
    debugState,
  };
}
