#!/usr/bin/env bash
# Local + CI verification. No AWS credentials or SAM CLI required.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: node is required." >&2
  exit 1
fi

echo "==> Syntax check"
node --check fantasy/app.js
node --check fantasy/config.js
node --check fantasy/data.js
node --check fantasy/espn-client.js
node --check fantasy/espn-connector.js
node --check fantasy/source-client.js
node --check fantasy/trade-engine.js
node --check fantasy/football-data.js
node --check fantasy/football-value.js
node --check fantasy/football-trade.js
node --check fantasy/football/app.js
node --check fantasy-insights/service/core.js
node --check fantasy-insights/service/api.js
node --check fantasy-insights/service/worker.js
node --check fantasy-backend/import-league/index.js
node --check sunset/app.js
node --check sunset/score-engine.js
node --check admin.js
node --check admin-backend/admin-login/index.js
node --check admin-backend/admin-messages/index.js
node --check theme-init.js
node --check script.js
node --check home.js
node --check space.js
for f in $(git ls-files 'qb/*.js' 'qb/**/*.js'); do
  node --check "${f}"
done

echo "==> Unit tests"
node scripts/fantasy-trade-engine.test.js
node scripts/fantasy-espn-client.test.js
node scripts/fantasy-espn-connector.test.js
node scripts/fantasy-source-client.test.js
node scripts/fantasy-insights.test.js
node scripts/fantasy-private-import.test.js
node scripts/fantasy-relay-client.test.js
node --test scripts/fantasy-football-trade.test.js
node scripts/sunset-score-engine.test.js
node scripts/site-security.test.js
node scripts/qb-state-dice.test.js
# The simulation suite runs as four shards at once (scripts/qb-sim.test.js
# places its tests); each shard's output follows when they're all done.
sim_logs=()
sim_pids=()
for shard in 0 1 2 3; do
  log="$(mktemp)"
  sim_logs+=("${log}")
  QB_SIM_SHARD="${shard}/4" node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-sim.test.js >"${log}" 2>&1 &
  sim_pids+=("$!")
done
sim_failed=0
for k in 0 1 2 3; do
  wait "${sim_pids[$k]}" || sim_failed=1
  echo "==> Simulation suite, shard ${k} of 4"
  cat "${sim_logs[$k]}"
  rm -f "${sim_logs[$k]}"
done
if [ "${sim_failed}" -ne 0 ]; then
  echo "ERROR: a simulation suite shard failed (see above)." >&2
  exit 1
fi
# The concept keys' test (all simulation) runs beside the tests below.
keys_log="$(mktemp)"
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-concept-keys.test.js >"${keys_log}" 2>&1 &
keys_pid="$!"
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-audio.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-comparison.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-snap-flow.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-gameday.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-players.test.js
keys_failed=0
wait "${keys_pid}" || keys_failed=1
echo "==> Concept keys"
cat "${keys_log}"
rm -f "${keys_log}"
if [ "${keys_failed}" -ne 0 ]; then
  echo "ERROR: the concept keys' test failed (see above)." >&2
  exit 1
fi

echo "==> ESPN connector"
npm run check --prefix extensions/rosterlab-espn
npm test --prefix extensions/rosterlab-espn

echo "==> Verify passed"
