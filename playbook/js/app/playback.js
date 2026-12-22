// Watching a play: how fast the clock runs and where everyone is drawn between
// simulation steps. The simulation itself always steps at 60 Hz, so a play ends
// the same way at every speed; only how long it takes to watch changes.
import { DT, stepSandboxPlay } from "../sim/runner.js";

export const SPEEDS = [0.5, 0.75, 1];
export const DEFAULT_SPEED = 0.75;

const TICKS_PER_SEC = 60;
// The set-and-wait before the snap has nothing to watch, so it runs at no less
// than this and the play gets going soon after the button is pressed.
const STILL_RATE = 1.8;
const BALL_JUMP = 2.5;

// Everyone's place at one instant: offense first, then defense, then the ball.
export function createScene() {
  return {
    count: 0,
    x: new Float64Array(24),
    y: new Float64Array(24),
    ballX: 0,
    ballY: 0,
    ballZ: 0,
    ball: null,
    phase: "presnap",
    carrier: null,
    activeReadId: null,
    eyes: NaN,
    penalty: null,
  };
}

function readBall(state, out, at) {
  const b = state.ball;
  const holder = b.x === undefined || b.x === null ? state.byId[state.carrier] || state.qb : b;
  out[at] = holder.x;
  out[at + 1] = holder.y;
  out[at + 2] = b.z ?? 1.4;
}

function readPlaces(state, out) {
  let i = 0;
  for (const p of state.offense) {
    out[i++] = p.x;
    out[i++] = p.y;
  }
  for (const d of state.defense) {
    out[i++] = d.x;
    out[i++] = d.y;
  }
  readBall(state, out, i);
}

const isStill = (phase, state) => phase === "presnap" && !state.motion;

export function createLiveRun(state) {
  const size = (state.offense.length + state.defense.length) * 2 + 3;
  const run = { state, clock: 0, tick: 0, before: new Float64Array(size), after: new Float64Array(size), over: false };
  readPlaces(state, run.before);
  run.after.set(run.before);
  return run;
}

// Moves the clock on by `seconds` of real time, stepping the simulation each
// time it passes a tick. Returns true once the whole play has been shown.
export function advanceLive(run, seconds, speed) {
  const { state } = run;
  let left = seconds;
  while (!run.over) {
    const rate = TICKS_PER_SEC * (isStill(state.phase, state) ? Math.max(speed, STILL_RATE) : speed);
    const wait = (run.tick - run.clock) / rate;
    if (left < wait) {
      run.clock += left * rate;
      break;
    }
    left -= wait;
    run.clock = run.tick;
    if (state.phase === "dead") {
      run.over = true;
      break;
    }
    const spare = run.before;
    run.before = run.after;
    run.after = spare;
    stepSandboxPlay(state, DT);
    readPlaces(state, run.after);
    run.tick += 1;
  }
  return run.over;
}

export function liveScene(run, scene) {
  const { state, before, after } = run;
  const f = run.over ? 1 : 1 - (run.tick - run.clock);
  const n = state.offense.length + state.defense.length;
  for (let i = 0; i < n; i++) {
    scene.x[i] = before[i * 2] + (after[i * 2] - before[i * 2]) * f;
    scene.y[i] = before[i * 2 + 1] + (after[i * 2 + 1] - before[i * 2 + 1]) * f;
  }
  scene.count = n;
  placeBall(scene, before[n * 2], before[n * 2 + 1], before[n * 2 + 2], after[n * 2], after[n * 2 + 1], after[n * 2 + 2], f);
  scene.ball = state.ball;
  scene.phase = state.phase;
  scene.carrier = state.carrier;
  scene.activeReadId = state.passerAi ? state.passerAi.activeReadId : null;
  scene.eyes = state.qbEyes ? state.qbEyes.angle : NaN;
  scene.penalty = state.penalty;
  return scene;
}

// A catch or a dead ball can move it further than it could fly in one step;
// that is a new place, not a path.
function placeBall(scene, ax, ay, az, bx, by, bz, f) {
  const jumped = Math.abs(bx - ax) + Math.abs(by - ay) > BALL_JUMP;
  scene.ballX = jumped ? bx : ax + (bx - ax) * f;
  scene.ballY = jumped ? by : ay + (by - ay) * f;
  scene.ballZ = jumped ? bz : az + (bz - az) * f;
}

// Tape frames per second of game time.
export function tapeRate(state) {
  const stride = Math.max(1, Math.round(state.tickCount / Math.max(1, state.tape.length - 1)));
  return TICKS_PER_SEC / stride;
}

// Moves a replay position (a frame number with a fraction) on by `seconds`.
export function advanceReplay(state, position, seconds, speed) {
  const { tape } = state;
  const last = tape.length - 1;
  const perSecond = tapeRate(state);
  let at = position;
  let left = seconds;
  while (at < last && left > 1e-9) {
    const i = Math.floor(at);
    const rate = perSecond * (isStill(tape[i].phase, state) ? Math.max(speed, STILL_RATE) : speed);
    const wait = (i + 1 - at) / rate;
    if (left < wait) return at + left * rate;
    left -= wait;
    at = i + 1;
  }
  return Math.min(at, last);
}

export function replayScene(state, position, scene) {
  const { tape } = state;
  const i = Math.max(0, Math.min(tape.length - 1, Math.floor(position)));
  const a = tape[i];
  const b = tape[Math.min(tape.length - 1, i + 1)];
  const f = Math.max(0, Math.min(1, position - i));
  let n = 0;
  for (let k = 0; k < a.offense.length; k++, n++) {
    scene.x[n] = a.offense[k].x + (b.offense[k].x - a.offense[k].x) * f;
    scene.y[n] = a.offense[k].y + (b.offense[k].y - a.offense[k].y) * f;
  }
  for (let k = 0; k < a.defense.length; k++, n++) {
    scene.x[n] = a.defense[k].x + (b.defense[k].x - a.defense[k].x) * f;
    scene.y[n] = a.defense[k].y + (b.defense[k].y - a.defense[k].y) * f;
  }
  scene.count = n;
  placeBall(scene, a.ball.x, a.ball.y, a.ball.z, b.ball.x, b.ball.y, b.ball.z, f);
  scene.ball = a.ball;
  scene.phase = a.phase;
  scene.carrier = a.carrier;
  scene.activeReadId = a.activeReadId;
  scene.eyes = a.qbEyes ? a.qbEyes.angle : NaN;
  scene.penalty = a.penalty;
  return scene;
}
