// Runs the oracle (and daily generation, which leans on it) off the main
// thread so snaps and menus never wait on headless simulation.
import { analyzeSnap } from "./oracle.js";
import { createGame } from "./game.js";

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === "analyze") {
    self.postMessage({ id: msg.id, analysis: analyzeSnap(msg.setup, { variants: 4 }) });
  } else if (msg.type === "daily") {
    const g = createGame("daily", msg.knobs, msg.options);
    self.postMessage({ id: msg.id, daily: { scenarios: g.scenarios, weather: g.weather } });
  }
};
