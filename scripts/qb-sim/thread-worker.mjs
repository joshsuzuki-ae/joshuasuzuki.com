// The page's Web Worker, in Node: `new ThreadWorker(url)` runs a module
// worker (qb/js/sim/oracle-worker.js) on its own thread behind the same
// postMessage / onmessage interface, so oracle-client.js can be tested with
// real workers working at the same time. Set `globalThis.Worker` to it before
// `createOracle()`, and call `endThreads()` when done.
import { Worker as NodeWorker } from "node:worker_threads";

const SCOPE = new URL("./thread-worker-scope.mjs", import.meta.url).href;
const running = new Set();

export class ThreadWorker {
  constructor(url) {
    const boot = `import ${JSON.stringify(SCOPE)};\nimport ${JSON.stringify(String(url))};\nimport { parentPort } from "node:worker_threads";\nparentPort.on("message", (data) => self.onmessage({ data }));\n`;
    this.thread = new NodeWorker(new URL(`data:text/javascript,${encodeURIComponent(boot)}`));
    this.thread.on("message", (data) => this.onmessage && this.onmessage({ data }));
    this.thread.on("error", (e) => this.onerror && this.onerror(e));
    running.add(this.thread);
  }
  postMessage(msg) {
    this.thread.postMessage(msg);
  }
}

// How many threads were started, and ends them.
export async function endThreads() {
  const n = running.size;
  await Promise.all([...running].map((t) => t.terminate()));
  running.clear();
  return n;
}
