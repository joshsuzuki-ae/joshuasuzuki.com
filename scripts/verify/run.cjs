"use strict";
// Runs the commands verify.sh queued, up to VERIFY_JOBS (4) at once, the
// longest first. Each command's output is printed whole when it ends, and
// any failure fails the run.
//
//   node scripts/verify/run.cjs <queue file>
//
// The queue holds one command a line. A first word "@sim=0,2" runs those
// quarters of qb-sim's parts; "@then" joins two commands run in turn.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const { spawn } = require("node:child_process");
const { TIMES, PARTS, ROOM, BURST, UNKNOWN, placer } = require("./plan.cjs");

const JOBS = Math.max(1, Math.min(4, Number(process.env.VERIFY_JOBS) || 4));
const CAN_SPLIT = typeof Module.registerHooks === "function";
const PRELOAD = path.join(__dirname, "part.cjs");
const SLOW = 300;

function tasksOf(line) {
  let words = line.trim().split(/\s+/);
  let quarters = null;
  if (words[0].startsWith("@sim=")) quarters = words.shift().slice(5).split(",").map(Number);
  const steps = [[]];
  for (const w of words) w === "@then" ? steps.push([]) : steps[steps.length - 1].push(w);
  const file = words.find((w) => w.endsWith(".test.js"));
  const id = file ? path.basename(file, ".test.js") : words.join(" ");
  const room = ROOM[id] || 1;
  const slots = room === "alone" ? JOBS : Math.min(JOBS, room);
  const guess = (TIMES.files && TIMES.files[id]) || UNKNOWN;
  const n = CAN_SPLIT && PARTS[id];
  if (!n) {
    if (!quarters && BURST[id]) return [{ id, steps, slots: Math.min(JOBS, BURST[id]), after: slots, guess }];
    if (!quarters) return [{ id, steps, slots, guess }];
    return quarters.map((q) => ({ id: `${id} shard ${q} of 4`, steps, slots, guess: guess / 4, env: { QB_SIM_SHARD: `${q}/4` } }));
  }
  const { expected } = placer(id, n);
  const per = n / 4;
  const out = [];
  for (let i = 0; i < n; i++) {
    if (quarters && !quarters.includes(Math.floor(i / per))) continue;
    const split = steps.map((s) => s.flatMap((w) => (w === "--test" ? [w, "--require", PRELOAD] : [w])));
    out.push({ id: `${id} part ${i + 1} of ${n}`, steps: split, slots, guess: expected[i] + UNKNOWN, env: { VERIFY_PART: `${i}/${n}` } });
  }
  return out;
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-"));
const live = new Set();
const going = new Map(); // log file -> task, for those still running
const clean = () => fs.rmSync(dir, { recursive: true, force: true });
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    for (const c of live) c.kill(sig);
    // Stopped part way (a CI timeout): show what was still running.
    for (const [log, task] of going) {
      fs.writeSync(1, `==> ${task.id} (stopped after ${((Date.now() - task.t0) / 1000).toFixed(0)} s)\n`);
      fs.writeSync(1, fs.readFileSync(log));
    }
    clean();
    process.exit(1);
  });
}

function step(words, fd, env) {
  return new Promise((done) => {
    const c = spawn(words[0], words.slice(1), { stdio: ["ignore", fd, fd], env: { ...process.env, ...env } });
    live.add(c);
    c.on("error", (e) => {
      fs.writeSync(fd, `ERROR: ${words.join(" ")}: ${e.message}\n`);
      live.delete(c);
      done(1);
    });
    c.on("exit", (code, sig) => {
      live.delete(c);
      done(code === null ? `killed by ${sig}` : code);
    });
  });
}

async function run(task, k, freed) {
  const log = path.join(dir, String(k));
  let timer = null;
  if (task.after) {
    // Holds `slots` places until it writes this file, then `after`.
    const file = `${log}.release`;
    task.env = { ...task.env, VERIFY_RELEASE: file };
    timer = setInterval(() => {
      if (!fs.existsSync(file)) return;
      clearInterval(timer);
      const n = task.slots - task.after;
      task.slots = task.after;
      freed(n);
    }, 500);
  }
  const fd = fs.openSync(log, "w");
  const t0 = (task.t0 = Date.now());
  going.set(log, task);
  let code = 0;
  for (const s of task.steps) if ((code = await step(s, fd, task.env))) break;
  clearInterval(timer);
  fs.closeSync(fd);
  going.delete(log);
  task.secs = (Date.now() - t0) / 1000;
  task.code = code;
  process.stdout.write(`==> ${task.id} (${task.secs.toFixed(1)} s${code ? `, FAILED: ${code}` : ""})\n`);
  const out = fs.readFileSync(log);
  process.stdout.write(out);
  if (out.length && out[out.length - 1] !== 10) process.stdout.write("\n");
  fs.rmSync(log);
}

async function main() {
  const tasks = fs.readFileSync(process.argv[2], "utf8").split("\n").filter((l) => l.trim()).flatMap(tasksOf);
  // Those that run alone go first, then those that take two places, so
  // that shorter ones filling gaps can't hold them up.
  const queue = [...tasks].sort((a, b) => b.slots - a.slots || b.guess - a.guess);
  const t0 = Date.now();
  let used = 0;
  let k = 0;
  await new Promise((finished, stop) => {
    const next = () => {
      if (!queue.length && !used) return finished();
      for (let j; (j = queue.findIndex((t) => used + t.slots <= JOBS)) >= 0; ) {
        const [t] = queue.splice(j, 1);
        used += t.slots;
        const freed = (n) => {
          used -= n;
          next();
        };
        run(t, k++, freed).then(() => freed(t.slots), stop);
      }
    };
    next();
  });
  clean();
  const total = (Date.now() - t0) / 1000;
  console.log(`==> ${tasks.length} commands in ${total.toFixed(0)} s, ${JOBS} at a time. Slowest:`);
  for (const t of [...tasks].sort((a, b) => b.secs - a.secs).slice(0, 5)) console.log(`    ${t.secs.toFixed(0).padStart(4)} s  ${t.id}`);
  if (total > SLOW) console.log(`WARNING: over ${SLOW} s. A slow CI runner may come near its ten-minute limit.`);
  const failed = tasks.filter((t) => t.code);
  if (failed.length) {
    console.error(`ERROR: ${failed.length} failed (see above): ${failed.map((t) => t.id).join(", ")}`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  clean();
  process.exit(1);
});
