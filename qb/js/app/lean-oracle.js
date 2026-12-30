import { pack } from "./first-snaps.js";

// The oracle client (oracle-client.js) for a game that seldom needs it:
// no worker starts until there is work, an idle one is reused and then let
// go, and a key asked for twice is made once. The same three lanes as
// there: Dailies one at a time, keys one at a time, and the latest key
// asked for at the line, each on a worker of its own while they overlap.

// Long enough to span the snaps of a drive, so the next key finds it warm.
export const IDLE_MS = 45000;
const KEPT = 48;

const copy = (v) => (v && typeof structuredClone === "function" ? structuredClone(v) : v);
function markOf(setup) {
  try {
    return JSON.stringify(pack(setup));
  } catch {
    return null;
  }
}

export function createLeanOracle({ spawn, inline, idleMs = IDLE_MS, workerUrl = null }) {
  const workers = new Set();
  const lanes = { draw: { queue: [], job: null }, keys: { queue: [], job: null }, line: { queue: [], job: null } };
  const kept = new Map();
  let here = false; // Workers failed or were given up on: everything is worked out in the page.
  let fetched = false;

  const end = (w) => {
    clearTimeout(w.timer);
    workers.delete(w);
    w.channel.cancel();
  };

  function goHere() {
    if (here) return;
    here = true;
    for (const w of [...workers]) {
      clearTimeout(w.timer);
      if (w.channel.busy) w.channel.giveUp();
      else end(w);
    }
    for (const lane of Object.values(lanes)) for (const job of lane.queue.splice(0)) inline(job.msg, job.resolve, job.onFirst);
  }

  function worker() {
    let w = [...workers].find((x) => !x.channel.busy);
    if (w) clearTimeout(w.timer);
    else {
      fetched = true;
      const channel = spawn();
      if (!channel) return null;
      const giveUp = channel.giveUp;
      channel.giveUp = () => {
        giveUp();
        goHere();
      };
      w = { channel, timer: null };
      workers.add(w);
    }
    return w;
  }

  function rest(w) {
    if (here) return;
    w.timer = setTimeout(() => end(w), idleMs);
    if (w.timer && w.timer.unref) w.timer.unref();
  }

  function next(lane) {
    if (lane.job || !lane.queue.length) return;
    const w = here ? null : worker();
    if (!w) return goHere();
    const job = (lane.job = lane.queue.shift());
    job.w = w;
    w.channel.send(
      job.msg,
      (r) => {
        if (lane.job !== job) return;
        lane.job = null;
        rest(w);
        job.resolve(r);
        next(lane);
      },
      job.onFirst
    );
  }

  const call = (lane, msg, onFirst) =>
    new Promise((resolve) => {
      if (here) return inline(msg, resolve, onFirst);
      lane.queue.push({ msg, resolve, onFirst });
      next(lane);
    });

  function cancelLine() {
    const job = lanes.line.job;
    if (!job || here) return;
    lanes.line.job = null;
    end(job.w);
    job.resolve({ analysis: null });
  }

  // A key is kept once made. One still being made in the keys lane is
  // shared; one at the line may be cancelled, so it isn't.
  function analyze(setup, { latestOnly = false } = {}) {
    const mark = markOf(setup);
    if (latestOnly) cancelLine();
    const had = mark && kept.get(mark);
    if (had) return had.then(copy);
    const made = call(latestOnly ? lanes.line : lanes.keys, { type: "analyze", setup }).then((r) => r.analysis);
    if (!mark) return made;
    const keep = () => {
      kept.set(mark, made.then(copy));
      if (kept.size > KEPT) kept.delete(kept.keys().next().value);
    };
    if (!latestOnly) keep();
    else made.then((a) => a && keep());
    return made;
  }

  return {
    warmKeys() {},
    // Brings the worker's script into the browser's cache without starting
    // one, so a first key asked for at the line doesn't wait on the network.
    prefetch() {
      if (fetched || !workerUrl || typeof Worker !== "function" || typeof fetch !== "function") return;
      fetched = true;
      const t = setTimeout(() => fetch(workerUrl(), { priority: "low" }).then((r) => r.arrayBuffer()).catch(() => {}), 3000);
      if (t && t.unref) t.unref();
    },
    analyze,
    cancelLine,
    replace: (game, index, snapOptions) => {
      const { prebuilt, ...options } = game.options;
      const scenarios = game.scenarios.map((sc) => ({ ...sc, analysisPromise: null }));
      return call(lanes.keys, { type: "replace", knobs: game.knobs, options, scenarios, weather: game.weather, index, snapOptions }).then((r) => r.scenario);
    },
    daily: (knobs, options, { onFirst } = {}) => call(lanes.draw, { type: "daily", knobs, options }, onFirst).then((r) => r.daily),
    drawHere: () => {
      if ([...workers].some((w) => w.channel.busy)) goHere();
    },
  };
}
