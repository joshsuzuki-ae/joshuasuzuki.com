// A stand-in for a worker's global scope, so qb/js/sim/oracle-worker.js can
// be imported and run in Node. Import this before the worker module (imports
// run in order). A Daily request stops at its first snap: the post throws
// `FIRST_POSTED` once it has kept it, so the other four aren't drawn.
export const FIRST_POSTED = Symbol("first posted");
export const posts = [];
globalThis.self = {
  postMessage(msg) {
    posts.push(structuredClone(msg));
    if (msg.first) throw FIRST_POSTED;
  },
};
