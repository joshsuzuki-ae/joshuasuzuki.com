// Runs Real Situations batch matchups off the main thread so the comparison
// modal counts smoothly without dropping frames on slower devices.
import { checkPlayLegality } from "./nfl-rules.js";
import { runSandboxPlay } from "./runner.js";
import {
  COMPARISON_SNAPS,
  compareMatchup,
  comparisonSeeds,
  createMatchupAcc,
  recordMatchupSnap,
  situationById,
  situationRunOptions,
  snapshotMatchupAcc,
} from "./situations.js";

const REPORT_EVERY = 5;

self.onmessage = (e) => {
  const { jobId, situationId, playerSpec, snaps = COMPARISON_SNAPS } = e.data || {};
  const sit = situationById(situationId);
  if (!sit || !playerSpec) return;

  const seeds = comparisonSeeds(snaps);
  const playerLegal = checkPlayLegality(playerSpec).legal;
  const playerAcc = createMatchupAcc();
  const coachAcc = createMatchupAcc();

  for (let i = 0; i < seeds.length; i++) {
    const seed = seeds[i];
    const opts = { ...situationRunOptions(sit, seed), recordTape: false };
    recordMatchupSnap(playerAcc, sit, runSandboxPlay(playerSpec, opts), seed);
    recordMatchupSnap(coachAcc, sit, runSandboxPlay(sit.coach.play, opts), seed);

    const done = i + 1;
    if (done < seeds.length && done % REPORT_EVERY === 0) {
      self.postMessage({
        jobId,
        type: "progress",
        done,
        snaps: seeds.length,
        player: snapshotMatchupAcc(playerAcc, playerLegal),
        coach: snapshotMatchupAcc(coachAcc, true),
      });
    }
  }

  const player = snapshotMatchupAcc(playerAcc, playerLegal);
  const coach = snapshotMatchupAcc(coachAcc, true);
  self.postMessage({
    jobId,
    type: "done",
    done: seeds.length,
    snaps: seeds.length,
    player,
    coach,
    verdict: compareMatchup(player, coach),
  });
};
