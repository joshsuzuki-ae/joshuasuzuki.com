#!/usr/bin/env bash
# Local + CI verification. No AWS credentials or SAM CLI required.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: node is required." >&2
  exit 1
fi

# QB_SUITES says which of QB1's heavy suites to run. With nothing set this
# script runs everything, in the order below. CI runs it as three jobs
# (.github/workflows/ci.yml), since one job running everything was within a
# minute of its ten-minute limit:
#   QB_SUITES=skip          everything but QB1's heavy suites: the syntax
#                           check, the site's and RosterLab's tests, QB1's
#                           small suites (state dice, the simulation's math,
#                           audio, first person), the ESPN connector
#   QB_SUITES=sim           only the simulation suite, in its four shards,
#                           and the concept keys' test (QB_SIM_SHARDS takes
#                           some of the shards: CI runs each in a job of its
#                           own, the concept keys with shard 0)
#   QB_SUITES="flow world"  only the comparison and snap-flow suites (flow,
#                           split into two shards via QB_FLOW_SHARDS, the
#                           second also running playbook-ball) and
#                           the Gameday and players suites (world); either
#                           may be given alone
QB_SUITES="${QB_SUITES:-}"
for suite in ${QB_SUITES}; do
  case "${suite}" in
    skip | sim | flow | world) ;;
    *)
      echo "ERROR: QB_SUITES has no \"${suite}\" (skip, sim, flow, world)." >&2
      exit 2
      ;;
  esac
done
# QB_SIM_SHARDS: which of the simulation suite's four shards a sim run takes
# (all four at once if unset).
QB_SIM_SHARDS="${QB_SIM_SHARDS:-0 1 2 3}"
for shard in ${QB_SIM_SHARDS}; do
  case "${shard}" in
    0 | 1 | 2 | 3) ;;
    *)
      echo "ERROR: QB_SIM_SHARDS has no \"${shard}\" (0 to 3)." >&2
      exit 2
      ;;
  esac
done
# QB_FLOW_SHARDS: which of the flow suite's two shards a flow run takes
# (both if unset).
QB_FLOW_SHARDS="${QB_FLOW_SHARDS:-0 1}"
for shard in ${QB_FLOW_SHARDS}; do
  case "${shard}" in
    0 | 1) ;;
    *)
      echo "ERROR: QB_FLOW_SHARDS has no \"${shard}\" (0 or 1)." >&2
      exit 2
      ;;
  esac
done
if [[ " ${QB_SUITES} " == *" skip "* && "${QB_SUITES}" != "skip" ]]; then
  echo "ERROR: QB_SUITES=skip goes alone." >&2
  exit 2
fi
# wants <part>: whether this run includes it. "rest" is everything that is
# not one of QB1's heavy suites.
wants() {
  if [ -z "${QB_SUITES}" ]; then return 0; fi
  if [ "$1" = "rest" ]; then [ "${QB_SUITES}" = "skip" ]; return; fi
  [[ " ${QB_SUITES} " == *" $1 "* ]]
}

if wants rest; then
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
node --check dir-boot.js
node --check script.js
node --check home.js
node --check space.js
for f in $(git ls-files 'qb/*.js' 'qb/**/*.js'); do
  node --check "${f}"
done
for f in $(git ls-files 'playbook/*.js' 'playbook/**/*.js'); do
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
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-paths.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-smooth.test.js
node scripts/qb-state-dice.test.js
# The simulation's own math (qb/js/sim/math.js): its six functions held to
# recorded bits, and nothing in qb/js/sim using the engine's.
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-sim-math.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-situations.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/playbook-sim.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/playbook-app.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/playbook-random-plays.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/playbook-page.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/playbook-situations.test.js
fi

if wants sim; then
# The simulation suite runs as four shards (scripts/qb-sim.test.js places its
# tests), those QB_SIM_SHARDS takes at once; each shard's output follows when
# they're all done.
sim_shards=(${QB_SIM_SHARDS})
sim_logs=()
sim_pids=()
for shard in "${sim_shards[@]}"; do
  log="$(mktemp)"
  sim_logs+=("${log}")
  QB_SIM_SHARD="${shard}/4" node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-sim.test.js >"${log}" 2>&1 &
  sim_pids+=("$!")
done
sim_failed=0
for k in "${!sim_shards[@]}"; do
  wait "${sim_pids[$k]}" || sim_failed=1
  echo "==> Simulation suite, shard ${sim_shards[$k]} of 4"
  cat "${sim_logs[$k]}"
  rm -f "${sim_logs[$k]}"
done
if [ "${sim_failed}" -ne 0 ]; then
  echo "ERROR: a simulation suite shard failed (see above)." >&2
  exit 1
fi
fi

# The concept keys' test (all simulation, so it goes with the simulation
# suite, and with its shard 0) runs beside the tests below.
if wants sim && [[ " ${QB_SIM_SHARDS} " == *" 0 "* ]]; then
keys_log="$(mktemp)"
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-concept-keys.test.js >"${keys_log}" 2>&1 &
keys_pid="$!"
fi

if wants rest; then
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-audio.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-fp.test.js
fi

run_flow_shard() {
  case "$1" in
    0)
      node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-snap-flow.test.js
      # The shipped first snaps: a spread of three dates checked here; every date
      # is checked in CI's "first snaps" job (build-first-snaps.mjs --check).
      node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-first-snaps.test.js
      node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-oracle.test.js
      node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-situations-flow.test.js
      # First Person presentation tests run on this lighter shard.
      for t in scripts/qb-polish-*.test.js; do
        [ -e "$t" ] || continue
        node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON "$t"
      done
      ;;
    1)
      node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-comparison.test.js
      node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-calls.test.js
      node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-clock-grading.test.js
      node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-end-zone-scoring.test.js
      # The Playbook designer's ball handling, moved here from the verify job,
      # which was within a minute of its ten-minute limit on slow runners.
      node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/playbook-ball.test.js
      # Renderer tests for each part of qb/gfx run on this lighter shard.
      for t in scripts/qb-render-*.test.js; do
        [ -e "$t" ] || continue
        node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON "$t"
      done
      ;;
  esac
}

if wants flow; then
flow_shards=(${QB_FLOW_SHARDS})
if [ "${#flow_shards[@]}" -eq 1 ]; then
  run_flow_shard "${flow_shards[0]}"
else
  flow_logs=()
  flow_pids=()
  for shard in "${flow_shards[@]}"; do
    log="$(mktemp)"
    flow_logs+=("${log}")
    run_flow_shard "${shard}" >"${log}" 2>&1 &
    flow_pids+=("$!")
  done
  flow_failed=0
  for k in "${!flow_shards[@]}"; do
    wait "${flow_pids[$k]}" || flow_failed=1
    echo "==> Flow suite, shard ${flow_shards[$k]} of 2"
    cat "${flow_logs[$k]}"
    rm -f "${flow_logs[$k]}"
  done
  if [ "${flow_failed}" -ne 0 ]; then
    echo "ERROR: a flow suite shard failed (see above)." >&2
    exit 1
  fi
fi
fi

if wants world; then
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-gfx-qb1.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-gameday.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-players.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-gfx.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-gfx-overlay.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-player-looks.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-gfx-weather.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-football.test.js
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-quarterback.test.js
# The deployed bundles of the games: built as deploy builds them, and loaded.
./scripts/game-bundle/install.sh
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/game-bundle.test.js
fi

if wants sim && [[ " ${QB_SIM_SHARDS} " == *" 0 "* ]]; then
keys_failed=0
wait "${keys_pid}" || keys_failed=1
echo "==> Concept keys"
cat "${keys_log}"
rm -f "${keys_log}"
if [ "${keys_failed}" -ne 0 ]; then
  echo "ERROR: the concept keys' test failed (see above)." >&2
  exit 1
fi
fi

if wants rest; then
echo "==> ESPN connector"
npm run check --prefix extensions/rosterlab-espn
npm test --prefix extensions/rosterlab-espn
fi

if [ -z "${QB_SUITES}" ]; then
  echo "==> Verify passed"
else
  echo "==> Verify passed (QB_SUITES=${QB_SUITES})"
fi
