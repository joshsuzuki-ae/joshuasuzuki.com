// Builds several Dailies at once on worker threads, for a test file that
// reads many of them. `buildDailies([{ dateKey, playbook }, ...])` resolves
// to { dateKey, playbook, scenarios, weather } for each, in the order asked.
// The game takes its own Dailies from a worker the same way
// (qb/js/sim/oracle-worker.js).
import fs from "node:fs";
import os from "node:os";
import { createGame } from "../../qb/js/sim/game.js";
import { KNOBS } from "../../qb/js/sim/knobs.js";
import { createPool, isPoolWorker, serve } from "./pin-pool.mjs";

// As many threads as verify.sh runs commands at once.
const THREADS = 4;

function build({ dateKey, playbook }) {
  const g = createGame("daily", KNOBS, { dateKey, playbook });
  return { dateKey, playbook, scenarios: g.scenarios, weather: g.weather };
}

if (isPoolWorker) serve({ build });

export async function buildDailies(days) {
  const pool = createPool(new URL(import.meta.url), Math.max(1, Math.min(THREADS, days.length, os.availableParallelism())));
  try {
    return await pool.map("build", days);
  } finally {
    await pool.close();
    // Under verify.sh this hands back the places held for the threads
    // (BURST in scripts/verify/plan.cjs).
    if (process.env.VERIFY_RELEASE) fs.writeFileSync(process.env.VERIFY_RELEASE, "");
  }
}
