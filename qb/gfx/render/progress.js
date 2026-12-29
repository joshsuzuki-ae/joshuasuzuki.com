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
