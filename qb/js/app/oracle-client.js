import { analyzeSnap } from "../sim/oracle.js";
import { createGame, addDailySnap, replaceSnap } from "../sim/game.js";

// Talks to the oracle worker. Falls back to running inline (deferred to idle
// time) if module workers aren't available.
// What goes to the worker: no promises or functions.
const plain = (sc) => ({ ...sc, analysisPromise: null });
function stripPrebuilt(options) {
  const { prebuilt, ...rest } = options;
  return rest;
}

export function createOracle() {
  let worker = null;
  try {
    worker = new Worker(new URL("../sim/oracle-worker.js", import.meta.url), { type: "module" });
  } catch {
    worker = null;
  }
  let nextId = 1;
  const pending = new Map();
  if (worker) {
    worker.onmessage = (e) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      // A Daily's first snap arrives ahead of the rest.
      if (e.data.first) return p.onFirst && p.onFirst(e.data.daily);
      pending.delete(e.data.id);
      p.resolve(e.data);
    };
    worker.onerror = () => {
      worker = null;
    };
  }
  const later = (fn) => new Promise((resolve) => setTimeout(() => resolve(fn()), 0));
  const call = (msg, onFirst) =>
    new Promise((resolve) => {
      if (worker) {
        const id = nextId++;
        pending.set(id, { resolve, onFirst });
        worker.postMessage({ ...msg, id });
      } else if (msg.type === "analyze") {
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
          while (g.scenarios.length < g.total) await later(() => addDailySnap(g));
          resolve({ daily: { scenarios: g.scenarios, weather: g.weather } });
        });
      }
    });
  return {
    analyze: (setup) => call({ type: "analyze", setup }).then((r) => r.analysis),
    // A Daily snap drawn again under a game's own options (game.js replaceSnap).
    replace: (game, index, snapOptions) => call({ type: "replace", knobs: game.knobs, options: stripPrebuilt(game.options), scenarios: game.scenarios.map(plain), weather: game.weather, index, snapOptions }).then((r) => r.scenario),
    // Resolves with the whole Daily; `onFirst` gets its first snap as soon as it's built.
    daily: (knobs, options, { onFirst } = {}) => call({ type: "daily", knobs, options }, onFirst).then((r) => r.daily),
  };
}
