// NFL Rule Legality Checker (live Designer validator + pre-snap & live referee).
// Pure simulation logic — zero DOM dependencies, uses qb/js/sim/math.js only.
import { hypot } from "../../../qb/js/sim/math.js";
import { drawnWrong, hasSteps, isStep, rpoOf } from "./ball-steps.js";

export const LOS_BAND = 0.95; // yards behind LOS that still counts as "on the line"
export const SHIFT_SET_MIN = 1.0; // NFL Rule 7-4-7: 1 full second set after a shift
export const IMD_LIMIT = 1.0; // NFL Rule 8-3-1: ineligible player >1 yd downfield on forward pass past LOS

export function isLinemanNumber(num) {
  return num >= 50 && num <= 79;
}

// Compute final pre-snap alignment of every player after any shifts / completed motions.
function finalPresnapState(spec) {
  const pos = new Map();
  for (const p of spec.players || []) {
    pos.set(p.id, {
      dx: p.align.dx,
      dy: p.align.dy,
      onLos: Math.abs(p.align.dy) <= LOS_BAND && p.align.dy <= 0.25 && (p.align.onLos || Math.abs(p.align.dy) <= 0.65),
      inMotionAtSnap: false,
      motionSnapVy: 0,
      motionStartsOnLos: false,
    });
  }
  for (const step of spec.presnap || []) {
    if (step.kind === "shift" && Array.isArray(step.moves)) {
      for (const mv of step.moves) {
        const cur = pos.get(mv.playerId);
        const pts = mv.path || [];
        if (!cur || !pts.length) continue;
        const last = pts[pts.length - 1];
        cur.dx = last.dx;
        cur.dy = last.dy;
        cur.onLos = mv.endOnLos !== undefined ? !!mv.endOnLos : Math.abs(last.dy) <= LOS_BAND && last.dy <= 0.25;
      }
    } else if (step.kind === "motion") {
      const cur = pos.get(step.playerId);
      const pts = step.path || [];
      if (!cur || !pts.length) continue;
      if (cur.onLos) cur.motionStartsOnLos = true;
      const from = pts.length >= 2 ? pts[pts.length - 2] : { dx: cur.dx, dy: cur.dy };
      const to = pts[pts.length - 1];
      const segLen = hypot(to.dx - from.dx, to.dy - from.dy);
      const speed = (to.speedFrac ?? 0.85) * 8.2;
      const vy = segLen > 1e-4 ? ((to.dy - from.dy) / segLen) * speed : 0;
      if (step.trigger === "snapOnCross") {
        cur.inMotionAtSnap = true;
        cur.motionSnapVy = vy;
      }
      cur.dx = to.dx;
      cur.dy = to.dy;
      cur.onLos = Math.abs(to.dy) <= 0.65 && to.dy <= 0.25 && !cur.inMotionAtSnap;
    }
  }
  return pos;
}

// Validate a PlaySpec against NFL alignment, eligibility, shift, motion, and
// pass-structure rules. Returns:
//   {
//     legal: boolean,
//     errors: [{ code, rule, yards, summary, playerIds }],
//     warnings: [{ code, rule, summary, playerIds }],
//     primaryPenalty: error | null,
//     checks: { players, los, eligibility, shift, motion, passes },
//     playerStatus: { [id]: { onLos, positionallyEligible, numberEligible, eligible, covered, issues } }
//   }
export function checkPlayLegality(spec) {
  const players = spec?.players || [];
  const errors = [];
  const warnings = [];
  const playerStatus = {};
  const finalPos = finalPresnapState(spec);

  const addError = (code, rule, yards, summary, playerIds = []) => {
    errors.push({ code, rule, yards, summary, playerIds });
    for (const id of playerIds) {
      if (playerStatus[id]) playerStatus[id].issues.push({ level: "error", code, summary });
    }
  };
  const addWarning = (code, rule, summary, playerIds = []) => {
    warnings.push({ code, rule, summary, playerIds });
    for (const id of playerIds) {
      if (playerStatus[id]) playerStatus[id].issues.push({ level: "warning", code, summary });
    }
  };

  for (const p of players) {
    const fp = finalPos.get(p.id);
    const onLos = fp ? fp.onLos : !!p.align?.onLos;
    playerStatus[p.id] = {
      id: p.id,
      label: p.label,
      onLos,
      positionallyEligible: !onLos,
      numberEligible: !isLinemanNumber(p.num) || !!p.reportedEligible,
      eligible: false,
      covered: false,
      issues: [],
    };
  }

  // 1. Player count: exactly 11 offensive players.
  const countOk = players.length === 11;
  if (!countOk) {
    addError(
      "playerCount",
      "Illegal Substitution / Formation",
      5,
      players.length > 11 ? `${players.length} men on the field (max 11).` : `Only ${players.length} men on the field (need 11).`,
      players.map((p) => p.id)
    );
  }

  // 2. Neutral zone check (nobody lined up across the LOS).
  const offsideIds = players.filter((p) => (finalPos.get(p.id)?.dy ?? p.align.dy) > 0.25).map((p) => p.id);
  if (offsideIds.length) {
    addError("offside", "Offense Offside", 5, "Offensive player lined up past the line of scrimmage.", offsideIds);
  }

  // 3. Line of scrimmage count: >= 7 on LOS, <= 4 in backfield.
  const onLosList = players
    .filter((p) => playerStatus[p.id].onLos)
    .sort((a, b) => (finalPos.get(a.id)?.dx ?? a.align.dx) - (finalPos.get(b.id)?.dx ?? b.align.dx));
  const backfieldList = players.filter((p) => !playerStatus[p.id].onLos);
  const losOk = onLosList.length >= 7 && backfieldList.length <= 4;
  if (onLosList.length < 7) {
    const offBallNonQb = backfieldList.filter((p) => p.pos !== "QB").map((p) => p.id);
    addError(
      "illegalFormationLos",
      "Illegal Formation",
      5,
      `Only ${onLosList.length} on the line of scrimmage (NFL requires at least 7).`,
      offBallNonQb.length ? offBallNonQb : backfieldList.map((p) => p.id)
    );
  }

  // 4. Covered-receiver & jersey eligibility rules.
  // On the LOS, only the outermost left (index 0) and outermost right (index n-1)
  // are positionally eligible; every interior player is covered / ineligible.
  if (onLosList.length >= 1) {
    const leftEndId = onLosList[0].id;
    const rightEndId = onLosList[onLosList.length - 1].id;
    for (const p of onLosList) {
      const st = playerStatus[p.id];
      const isEnd = p.id === leftEndId || p.id === rightEndId;
      st.positionallyEligible = isEnd;
      st.covered = !isEnd && p.pos !== "OL";
    }
  }

  // On a run only the man an RPO throws to can catch a forward pass.
  const rpo = rpoOf(spec);
  for (const p of players) {
    const st = playerStatus[p.id];
    const linemanNum = isLinemanNumber(p.num);
    st.numberEligible = !linemanNum || !!p.reportedEligible;
    // NFL Rule 5-1-2: A QB under center is ineligible on a forward pass unless
    // off the line in backfield (gun/pistol/split). We keep under-center QB marked
    // ineligible as a receiver if directly behind C (|dx|<0.6 && dy>-1.4), else eligible.
    const fp = finalPos.get(p.id);
    const underCenterQb = p.pos === "QB" && fp && Math.abs(fp.dx) < 0.7 && fp.dy > -1.45;
    st.eligible = st.positionallyEligible && st.numberEligible && !underCenterQb;

    // Tackle-eligible reporting check: #50-79 reported eligible must line up in an eligible spot!
    if (linemanNum && p.reportedEligible && !st.positionallyEligible) {
      addError(
        "coveredReportedEligible",
        "Illegal Formation (Covered Eligible)",
        5,
        `${p.label} (#${p.num}) reported eligible but is covered on the interior of the line.`,
        [p.id]
      );
    }

    // Covered receiver warning / error if assigned a downfield pass route.
    const assign = spec.assignments?.[p.id];
    const routePts = assign?.role === "route" && assign.route?.pts ? assign.route.pts : [];
    const maxRouteDy = routePts.length ? Math.max(...routePts.map((pt) => pt.dy)) : 0;
    const canCatch = spec.playType !== "run" || rpo?.toId === p.id;
    if (st.covered) {
      if (assign?.role === "route" && maxRouteDy > IMD_LIMIT && canCatch) {
        addError(
          "coveredReceiverRoute",
          "Illegal Formation / Ineligible Downfield",
          5,
          `${p.label} (#${p.num}) is covered on the LOS and cannot run a route past 1 yd.`,
          [p.id]
        );
      } else {
        addWarning(
          "coveredReceiver",
          "Covered Receiver",
          `${p.label} (#${p.num}) is covered by a wider man on the LOS (ineligible).`,
          [p.id]
        );
      }
    } else if (!st.eligible && assign?.role === "route" && maxRouteDy > IMD_LIMIT && canCatch) {
      if (linemanNum && !p.reportedEligible) {
        addError(
          "ineligibleNumberRoute",
          "Ineligible Number on Route",
          5,
          `${p.label} (#${p.num}) wears an OL number (50-79): toggle "Report Eligible" or assign a block.`,
          [p.id]
        );
      }
    }
  }

  // 5. Shift rules: 2+ movers must set motionless for >= 1.0s before the snap.
  let shiftOk = true;
  for (const step of spec.presnap || []) {
    if (step.kind === "shift" && Array.isArray(step.moves) && step.moves.length >= 2) {
      const pause = Number(step.setPause ?? 0);
      if (pause < SHIFT_SET_MIN - 1e-6) {
        shiftOk = false;
        addError(
          "illegalShift",
          "Illegal Shift",
          5,
          `Shift set pause is ${pause.toFixed(2)}s (NFL requires at least 1.0s set before snap).`,
          step.moves.map((m) => m.playerId)
        );
      }
    }
  }

  // 6. Motion rules: max 1 moving at snap, must start in backfield, never moving toward LOS at snap.
  let motionOk = true;
  const motionSteps = (spec.presnap || []).filter((s) => s.kind === "motion");
  const liveMotions = [];
  for (const ms of motionSteps) {
    const fp = finalPos.get(ms.playerId);
    const p = players.find((x) => x.id === ms.playerId);
    if (!fp || !p) continue;
    if (fp.motionStartsOnLos) {
      motionOk = false;
      addError(
        "illegalMotionOnLos",
        "Illegal Motion",
        5,
        `${p.label} starts on the LOS; only a backfield player may go in motion.`,
        [p.id]
      );
    }
    if (ms.trigger === "snapOnCross") {
      liveMotions.push(ms);
      if (fp.motionSnapVy > 0.15) {
        motionOk = false;
        addError(
          "illegalMotionForward",
          "Illegal Motion",
          5,
          `${p.label} is moving toward the LOS at the snap (must move parallel or away).`,
          [p.id]
        );
      }
    }
  }
  if (liveMotions.length > 1) {
    motionOk = false;
    addError(
      "multipleMotion",
      "Illegal Motion",
      5,
      `${liveMotions.length} players in motion at the snap (NFL allows at most 1).`,
      liveMotions.map((m) => m.playerId)
    );
  }

  // 7. Forward pass graph structure check (max 1 forward pass node per play).
  const passNodes = (spec.ballGraph?.nodes || []).filter((n) => n.kind === "pass");
  const passesOk = passNodes.length <= 1;
  if (!passesOk) {
    addError(
      "multipleForwardPasses",
      "Illegal Forward Pass",
      5,
      `Play wires ${passNodes.length} forward passes (NFL allows at most 1 per down).`,
      passNodes.map((n) => n.actorId).filter(Boolean)
    );
  }

  // A lateral drawn forward is only a foul if it leaves his hand that way.
  if (hasSteps(spec)) {
    const name = (id) => players.find((p) => p.id === id).label;
    for (const n of spec.ballGraph.nodes) {
      const trouble = isStep(n) && drawnWrong(spec, n);
      if (trouble && trouble.illegal) addWarning("forwardLateral", "Illegal Forward Pass", `${name(n.actorId)} sends it forward to ${name(n.toId)}, who is ahead of him.`);
    }
  }

  const forwardLateral = warnings.some((w) => w.code === "forwardLateral");

  const eligOk = !errors.some(
    (e) => e.code === "coveredReportedEligible" || e.code === "coveredReceiverRoute" || e.code === "ineligibleNumberRoute"
  );

  return {
    legal: errors.length === 0,
    errors,
    warnings,
    primaryPenalty: errors[0] || null,
    checks: {
      players: { ok: countOk, label: `${players.length}/11 Men` },
      los: { ok: losOk && !offsideIds.length, label: `${onLosList.length} on LOS` },
      eligibility: {
        ok: eligOk,
        warn: eligOk && warnings.some((w) => w.code === "coveredReceiver"),
        label: eligOk ? (warnings.some((w) => w.code === "coveredReceiver") ? "Covered WR" : "Eligible OK") : "Ineligible",
      },
      motion: { ok: motionOk && shiftOk, label: motionOk && shiftOk ? "Motion OK" : "Illegal Motion" },
      passes: { ok: passesOk, warn: passesOk && forwardLateral, label: !passesOk ? "2+ Passes" : forwardLateral ? "Forward Lateral" : "1 Pass Max" },
    },
    playerStatus,
  };
}

// Runtime live-play check when a forward pass is thrown or caught.
export function checkLivePassLegality(state, { passer, targetY, catcherId = null }) {
  if (passer && state.way?.forward > 0) {
    return {
      code: "secondForwardPass",
      rule: "Illegal Forward Pass",
      yards: 5,
      summary: `${passer.label} threw the second forward pass of the play.`,
      playerIds: [passer.id],
    };
  }
  if (passer && passer.y > state.los + 0.5) {
    return {
      code: "illegalForwardPassPastLos",
      rule: "Illegal Forward Pass",
      yards: 5,
      summary: `${passer.label} threw a forward pass past the line of scrimmage.`,
      playerIds: [passer.id],
    };
  }
  // Ineligible Man Downfield applies only when the forward pass crosses the LOS.
  if (targetY > state.los + 0.1) {
    const downfieldInelig = state.offense.filter((p) => !p.eligible && p.y > state.los + IMD_LIMIT);
    if (downfieldInelig.length) {
      return {
        code: "ineligibleDownfield",
        rule: "Ineligible Man Downfield",
        yards: 5,
        summary: `${downfieldInelig[0].label} (#${downfieldInelig[0].num}) was ${(downfieldInelig[0].y - state.los).toFixed(1)} yds downfield on a forward pass.`,
        playerIds: downfieldInelig.map((p) => p.id),
      };
    }
  }
  if (catcherId) {
    const catcher = state.byId[catcherId];
    if (catcher && !catcher.eligible) {
      return {
        code: "illegalTouching",
        rule: "Illegal Touching",
        yards: 5,
        summary: `Ineligible receiver ${catcher.label} (#${catcher.num}) caught a forward pass.`,
        playerIds: [catcher.id],
      };
    }
  }
  return null;
}
