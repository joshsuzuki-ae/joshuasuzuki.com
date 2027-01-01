// A pool of worker threads for find-test-pins.mjs. Tasks are named
// functions of plain data. `inOrder` hands results back in the order the
// tasks were listed, however many threads ran them, so a search that stops
// early finds the same thing on one core or on many.
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const MARK = "pin-pool";
export const isPoolWorker = !isMainThread && !!workerData && workerData[MARK] === true;

// In a worker: runs `tasks[name](arg)` for each message.
export function serve(tasks) {
  parentPort.on("message", async ({ name, arg }) => {
    try {
      parentPort.postMessage({ value: await tasks[name](arg) });
    } catch (e) {
      parentPort.postMessage({ error: String((e && e.stack) || e) });
    }
  });
}

// `url`: the module that calls serve() when isPoolWorker.
export function createPool(url, size) {
  const idle = [];
  const all = new Set();
  const lanes = new Map(); // lane -> queued jobs; lanes take turns
  let turn = 0;
  let closed = false;

  const spawn = () => {
    const w = { thread: new Worker(url, { workerData: { [MARK]: true } }), job: null };
    all.add(w);
    w.thread.on("message", (m) => {
      const job = w.job;
      if (!job) return; // cancelled as its result came in
      w.job = null;
      idle.push(w);
      if (m.error !== undefined) job.reject(new Error(m.error));
      else job.resolve(m.value);
      pump();
    });
    const died = (why) => {
      if (!all.delete(w)) return;
      const k = idle.indexOf(w);
      if (k >= 0) idle.splice(k, 1);
      if (w.job) w.job.reject(new Error(why));
      w.job = null;
      pump();
    };
    w.thread.on("error", (e) => died(String((e && e.stack) || e)));
    w.thread.on("exit", (c) => died(`worker exited with ${c}`));
    return w;
  };
  const kill = (w) => {
    all.delete(w);
    w.job = null;
    w.thread.terminate();
  };
  function pump() {
    while (!closed && lanes.size && (idle.length || all.size < size)) {
      const names = [...lanes.keys()];
      const lane = names[turn++ % names.length];
      const q = lanes.get(lane);
      const job = q.shift();
      if (!q.length) lanes.delete(lane);
      const w = idle.pop() || spawn();
      w.job = job;
      job.worker = w;
      w.thread.postMessage({ name: job.name, arg: job.arg });
    }
  }

  function run(name, arg, lane = name) {
    const job = { name, arg, worker: null };
    job.promise = new Promise((resolve, reject) => Object.assign(job, { resolve, reject }));
    job.promise.catch(() => {});
    job.cancel = () => {
      const q = lanes.get(lane);
      if (q && q.includes(job)) {
        q.splice(q.indexOf(job), 1);
        if (!q.length) lanes.delete(lane);
      } else if (job.worker && job.worker.job === job) {
        kill(job.worker);
        pump();
      }
    };
    if (!lanes.has(lane)) lanes.set(lane, []);
    lanes.get(lane).push(job);
    pump();
    return job;
  }

  // Runs `name` on each of `args` and calls take(value, i) in order until
  // take returns true. At most `ahead` tasks are out at once.
  async function inOrder(name, args, take, { lane = name, ahead = size } = {}) {
    const jobs = [];
    let next = 0;
    let done = 0;
    const fill = () => {
      while (next < args.length && next - done < ahead) jobs.push(run(name, args[next++], lane));
    };
    try {
      fill();
      for (; done < args.length; ) {
        const value = await jobs[done].promise;
        const stop = await take(value, done);
        done++;
        if (stop) return true;
        fill();
      }
      return false;
    } finally {
      for (const j of jobs.slice(done)) j.cancel();
    }
  }

  const map = (name, args, lane = name) => Promise.all(args.map((a) => run(name, a, lane).promise));

  async function close() {
    closed = true;
    await Promise.all([...all].map((w) => (all.delete(w), w.thread.terminate())));
  }
  return { size, run: (name, arg, lane) => run(name, arg, lane).promise, inOrder, map, close };
}
