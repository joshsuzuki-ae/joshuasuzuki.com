// Runs the oracle (and daily generation, which leans on it) off the main
// thread so snaps and menus never wait on headless simulation.
import { analyzeSnap } from "./oracle.js";
import { createGame, addDailySnap, replaceSnap } from "./game.js";

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === "analyze") {
    self.postMessage({ id: msg.id, analysis: analyzeSnap(msg.setup, { variants: 8 }) });
  } else if (msg.type === "replace") {
    const g = createGame("daily", msg.knobs, { ...msg.options, prebuilt: { scenarios: msg.scenarios, weather: msg.weather } });
    self.postMessage({ id: msg.id, scenario: replaceSnap(g, msg.index, msg.snapOptions) });
  } else if (msg.type === "daily") {
    // The first snap goes out as soon as it's built, so the game can start;
    // the other four follow.
    const g = createGame("daily", msg.knobs, { ...msg.options, firstOnly: true });
    self.postMessage({ id: msg.id, first: true, daily: { scenarios: g.scenarios.slice(), weather: g.weather } });
    while (g.scenarios.length < g.total) addDailySnap(g);
    self.postMessage({ id: msg.id, daily: { scenarios: g.scenarios, weather: g.weather } });
  }
};
