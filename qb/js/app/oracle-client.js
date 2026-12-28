import { analyzeSnap } from "../sim/oracle.js";
import { createGame, addDailySnap, replaceSnap } from "../sim/game.js";

// Talks to the oracle workers: one draws Dailies, the other keys snaps
// (analyze, replace), so a key asked for while a Daily is being drawn waits
// behind nothing. The key worker starts on first use (QB1's Daily comes
// keyed and never asks). Falls back to running inline (deferred to idle
// time) if module workers aren't available, or when one fails.
// What goes to a worker: no promises or functions.
const plain = (sc) => ({ ...sc, analysisPromise: null });
function stripPrebuilt(options) {
  const { prebuilt, ...rest } = options;
  return rest;
}

const later = (fn) => new Promise((resolve) => setTimeout(() => resolve(fn()), 0));
// `answered`: whether a worker got there first, so the rest needn't be drawn here.
function inline(msg, resolve, onFirst, answered = () => false) {
  if (msg.type === "analyze") {
    later(() => ({ analysis: analyzeSnap(msg.setup, { variants: 8 }) })).then(resolve);
  } else if (msg.type === "replace") {
    later(() => {
      const g = createGame("daily", msg.knobs, { ...msg.options, prebuilt: { scenarios: msg.scenarios, weather: msg.weather } });
      return { scenario: replaceSnap(g, msg.index, msg.snapOptions) };
    }).then(resolve);
  } else {
    // One snap per idle slot, so the page keeps painting between them.
    later(() => createGame("daily", msg.knobs, { ...msg.options, firstOnly: true })).then(async (g) => {
      if (onFirst) onFirst({ scenarios: g.scenarios.slice(), weather: g.weather });
      while (g.scenarios.length < g.total && !answered()) await later(() => addDailySnap(g));
      if (!answered()) resolve({ daily: { scenarios: g.scenarios, weather: g.weather } });
    });
  }
}

function spawn() {
  let worker;
  try {
    worker = new Worker(new URL("../sim/oracle-worker.js", import.meta.url), { type: "module" });
  } catch {
    return null;
  }
  let nextId = 1;
  const pending = new Map();
  worker.onmessage = (e) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    // A Daily's first snap arrives ahead of the rest.
    if (e.data.first) return p.onFirst && p.onFirst(e.data.daily);
    pending.delete(e.data.id);
    p.resolve(e.data);
  };
  const channel = {
    alive: true,
    get busy() {
      return pending.size > 0;
    },
    send: (msg, resolve, onFirst) => {
      const id = nextId++;
      pending.set(id, { msg, resolve, onFirst });
      worker.postMessage({ ...msg, id });
    },
    cancel: () => {
      channel.alive = false;
      worker.terminate();
      for (const p of pending.values()) p.resolve({ analysis: null });
      pending.clear();
    },
    // It failed, or has gone quiet: nothing more is asked of it, and what it still owes is worked out here as well.
    giveUp: () => {
      channel.alive = false;
      for (const [id, p] of pending) {
        if (p.inline) continue;
        p.inline = true;
        inline(p.msg, (r) => (pending.delete(id), p.resolve(r)), p.onFirst, () => !pending.has(id));
      }
    },
  };
  worker.onerror = channel.giveUp;
  return channel;
}

// `recover`: after drawHere, later reads go to fresh workers, each given
// `patience` ms before the page works the read out itself.
export function createOracle({ recover = false, patience = 8000 } = {}) {
  let draws = spawn();
  let keys;
  let lineKeys = null;
  let recovered = false;
  let retried = false;
  const send = (channel, msg, resolve, onFirst) => {
    if (!recovered) return channel.send(msg, resolve, onFirst);
    const timer = setTimeout(() => {
      recovered = false;
      for (const c of [channel, draws, keys, lineKeys]) if (c && c.alive) c.giveUp();
    }, msg.type === "daily" ? patience * 4 : patience);
    channel.send(msg, (r) => (clearTimeout(timer), resolve(r)), onFirst);
  };
  const keyChannel = () => {
    if (keys === undefined) keys = draws && draws.alive ? spawn() : null;
    return keys && keys.alive ? keys : draws && draws.alive ? draws : null;
  };
  const cancelLine = () => {
    if (lineKeys && lineKeys.busy) {
      lineKeys.cancel();
      lineKeys = null;
    }
  };
  const callLatest = (msg) =>
    new Promise((resolve) => {
      if (!draws || !draws.alive) return inline(msg, resolve);
      cancelLine();
      if (!lineKeys || !lineKeys.alive) lineKeys = spawn();
      if (lineKeys && lineKeys.alive) send(lineKeys, msg, resolve);
      else inline(msg, resolve);
    });
  const call = (msg, onFirst) =>
    new Promise((resolve) => {
      const channel = msg.type === "daily" ? (draws && draws.alive ? draws : null) : keyChannel();
      if (channel) send(channel, msg, resolve, onFirst);
      else inline(msg, resolve, onFirst);
    });
  return {
    warmKeys: () => {
      keyChannel();
    },
    analyze: (setup, { latestOnly = false } = {}) => (latestOnly ? callLatest({ type: "analyze", setup }) : call({ type: "analyze", setup })).then((r) => r.analysis),
    cancelLine,
    // A Daily snap drawn again under a game's own options (game.js replaceSnap).
    replace: (game, index, snapOptions) => call({ type: "replace", knobs: game.knobs, options: stripPrebuilt(game.options), scenarios: game.scenarios.map(plain), weather: game.weather, index, snapOptions }).then((r) => r.scenario),
    // Resolves with the whole Daily; `onFirst` gets its first snap as soon as it's built.
    daily: (knobs, options, { onFirst } = {}) => call({ type: "daily", knobs, options }, onFirst).then((r) => r.daily),
    // The Dailies and keys still to come are worked out here too: for one that is long overdue.
    drawHere: () => {
      if (draws) draws.giveUp();
      if (keys) keys.giveUp();
      if (lineKeys) lineKeys.giveUp();
      if (recover && draws && !recovered && !retried) {
        retried = true;
        const fresh = spawn();
        if (fresh) {
          draws = fresh;
          keys = undefined;
          lineKeys = null;
          recovered = true;
        }
      }
    },
  };
}
