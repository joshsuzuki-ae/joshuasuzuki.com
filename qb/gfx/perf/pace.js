// Lets the page answer input and paint while a world is being built.
import { progressed } from "../render/progress.js";

// Resolves in a later task, so the browser can draw, take input and run
// timers in between. A message port waits its turn among those without a
// timer's delay. (scheduler.yield() goes ahead of them and starves both.)
export function breathe() {
  if (typeof MessageChannel !== "function" || typeof document === "undefined") return new Promise((r) => setTimeout(r, 0));
  return new Promise((r) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => { c.port1.close(); r(); };
    c.port2.postMessage(0);
  });
}

// Returns rest(), which breathes once `ms` of work have passed since the
// last breath. `alive()` false makes rest() throw.
export function createSlicer(ms = 24, alive = () => true, clock = () => performance.now()) {
  let since = clock();
  const check = () => { if (!alive()) throw new Error("cancelled"); };
  const rest = async (always = false) => {
    if (always || clock() - since >= ms) {
      await breathe();
      since = clock();
    }
    check();
  };
  rest.mark = () => { since = clock(); };
  return rest;
}

// Thrown by a rest() that should stop without failing.
export const STOPPED = new Error("stopped");

// Waits, without holding the page, for programs still compiling. Gives
// up after `most` ms and leaves the rest to whoever asks next.
export async function awaitShaders(renderer, rest, most = 20000, clock = () => performance.now()) {
  const until = clock() + most;
  let left = renderer.info.programs.filter((p) => p.program && p.isReady && !p.isReady());
  while (left.length && clock() < until) {
    await new Promise((r) => setTimeout(r, 10));
    await rest();
    progressed();
    if (renderer.getContext().isContextLost()) return;
    left = left.filter((p) => p.program && !p.isReady());
  }
}

// three.js asks after each program at its first use. This asks ahead, a
// few at a time, and then lets the page breathe before the first frame.
export async function settleShaders(renderer, rest, stages) {
  stages.at("shaders", 0.8);
  await awaitShaders(renderer, rest);
  rest.mark();
  const all = [...renderer.info.programs];
  for (let i = 0; i < all.length; i++) {
    if (all[i].program) all[i].getUniforms();
    stages.at("shaders", 0.8 + (0.15 * (i + 1)) / all.length);
    await rest();
  }
  await rest(true);
}
