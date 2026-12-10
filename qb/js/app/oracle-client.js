import { analyzeSnap } from "../sim/oracle.js";
import { createGame } from "../sim/game.js";

// Talks to the oracle worker. Falls back to running inline (deferred to idle
// time) if module workers aren't available.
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
      pending.delete(e.data.id);
      p(e.data);
    };
    worker.onerror = () => {
      worker = null;
    };
  }
  const call = (msg) =>
    new Promise((resolve) => {
      if (worker) {
        const id = nextId++;
        pending.set(id, resolve);
        worker.postMessage({ ...msg, id });
      } else {
        setTimeout(() => {
          if (msg.type === "analyze") resolve({ analysis: analyzeSnap(msg.setup, { variants: 4 }) });
          else {
            const g = createGame("daily", msg.knobs, msg.options);
            resolve({ daily: { scenarios: g.scenarios, weather: g.weather } });
          }
        }, 0);
      }
    });
  return {
    analyze: (setup) => call({ type: "analyze", setup }).then((r) => r.analysis),
    daily: (knobs, options) => call({ type: "daily", knobs, options }).then((r) => r.daily),
  };
}
