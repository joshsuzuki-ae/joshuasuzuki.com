// Counts the signs that a load is getting on, so that a host waiting on
// it can tell a slow connection from a dead one (js/gameday/gfx-gate.js).

let steps = 0;
export const progressed = () => { steps++; };
export const loadProgress = () => steps;

// A response's body, each piece of it counted.
export async function readBody(res) {
  progressed();
  if (!res.body || !res.body.getReader) return res.arrayBuffer();
  const reader = res.body.getReader(), parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    n += value.byteLength;
    progressed();
  }
  const out = new Uint8Array(n);
  for (let i = 0, at = 0; i < parts.length; at += parts[i].byteLength, i++) out.set(parts[i], at);
  return out.buffer;
}

// Where each stage of a build starts and ends on the way from 0 to 1.
export const STAGES = Object.freeze({ code: [0, 0.1], assets: [0.1, 0.45], build: [0.45, 0.65], shaders: [0.65, 0.98], ready: [1, 1] });

// How far one build has come, for a loading bar. `now` is
// { stage, share } or null between builds, and share never goes back.
//   begin(stage)        starts over, unless a build is under way
//   at(stage, part)     `part` (0..1) of the way through `stage`
//   creep(stage, ms)    moves on by itself for about `ms`, short of the end
//   end()
export function createStages(clock = () => performance.now()) {
  let stage = null, share = 0, from = 0, span = 0, base = 0;
  const put = (s, part) => {
    const [a, b] = STAGES[s];
    if (STAGES[stage] && a < STAGES[stage][0]) return;
    stage = s;
    share = Math.max(share, a + (b - a) * Math.max(0, Math.min(1, part)));
  };
  const settle = () => { if (stage && span) put(stage, base + (0.9 - base) * (1 - Math.exp((from - clock()) / span))); };
  return {
    get now() { if (!stage) return null; settle(); return { stage, share }; },
    begin(s = "assets") {
      if (!stage || stage === "ready") share = 0;
      stage = null; span = 0;
      put(s, 0);
    },
    at(s, part = 0) {
      if (!stage) return;
      settle();
      if (s !== stage) span = 0;
      put(s, part);
      if (span && part > base) { base = Math.min(0.9, part); from = clock(); }
    },
    creep(s, ms) {
      if (!stage) return;
      settle();
      put(s, 0);
      const [a, b] = STAGES[stage];
      base = Math.min(0.9, (share - a) / (b - a || 1));
      from = clock();
      span = ms;
    },
    end() { stage = null; span = 0; },
  };
}
