// The first-time guide's lessons and when each is shown. No DOM and no game
// objects: each frame it is handed a plain reading of the game
// (guide-read.js) and says what to show (guide-copy.js words it).
//
// A play is live for two or three seconds, too short to read in. So each
// live lesson is explained before the snap, on the same card that asks for
// the snap, and in play it shrinks to a few words held in one place.
//
// Those few words say how to throw and never when. The moment a throw is on
// time lasts well under a second on most snaps, less than a newcomer needs
// to read a cue and find a receiver, so any timed cue would lead some of
// them into a bad throw. The line is there from the snap and doesn't change.

import { wayOf, freeFits, freeLate, cueWindow } from "./guide-free.js";

export const GUIDE_STORE = "qb-fp:guide:v1";
export const LESSONS = Object.freeze(["call", "look", "snap", "throw", "grade", "lob", "move"]);
const LIVE = ["throw", "lob", "move"];

export const TUNING = Object.freeze({
  tries: { call: 1, look: 1, snap: 9, throw: 3, grade: 2, lob: 2, move: 2 },
  snaps: 5, // snaps with a live lesson before the guide lets go
  lookNeed: 0.35, // radians of turning that count as looking around
  lookFor: 5, // seconds the look prompt waits
  lookClock: 13, // ...and never past this on the play clock
  lookFrom: 16, // play clock needed to offer it at all
  confirm: 0.85, // seconds a confirmation holds before the next prompt
  confirmLive: 1.3,
  gradeSeen: 1.2, // seconds on the grade card before moving on counts
  moveFrom: 0.9, // shortest drop the move lesson prefers
  moveFor: 0.9, // seconds after he is set that the move reminder gives way to the throw's
  nudge: 3.5,
  farewell: 3.2,
  sideways: 4,
  caption: 20, // longest a lesson waits for the radio caption to clear
  backGrace: 1, // seconds after a menu closes that Backspace is still "back"
});

// Whether the guide runs on this page, and whether it starts over.
export function guideGate({ params, bench = false, nav = null } = {}) {
  const get = (k) => (params && params.get ? params.get(k) : null);
  const has = (k) => !!(params && params.has && params.has(k));
  const asked = get("guide");
  if (asked === "1" || asked === "on") return { on: true, fresh: true };
  if (asked === "0" || asked === "off") return { on: false, fresh: false };
  const automated = !!nav && (nav.webdriver === true || /HeadlessChrome/.test(nav.userAgent || ""));
  const off = !!bench || has("autostart") || has("bench") || has("debug") || automated;
  return { on: !off, fresh: false };
}

// Whether this browser has played first person before the guide existed:
// a day's result, a day left part way, or the mark the old first-snap hint
// left, which is all that Situations leave behind. Settings alone don't count.
export function playedBefore(prefs) {
  if (!prefs || typeof prefs !== "object") return false;
  const some = (v) => !!v && typeof v === "object" && Object.keys(v).length > 0;
  return some(prefs.daily) || some(prefs.dailyResume) || prefs.keysShown === true || prefs.thumbsShown === true || prefs.sidewaysShown === true;
}

export function blankProgress() {
  return { status: "new", learned: [], tries: {}, snaps: 0, sideways: false };
}

export function loadProgress(storage) {
  const p = blankProgress();
  try {
    const raw = JSON.parse((storage && storage.getItem(GUIDE_STORE)) || "null");
    if (!raw || typeof raw !== "object") return p;
    if (["new", "active", "done", "skipped"].includes(raw.status)) p.status = raw.status;
    if (Array.isArray(raw.learned)) p.learned = LESSONS.filter((l) => raw.learned.includes(l));
    if (raw.tries && typeof raw.tries === "object") for (const l of LESSONS) if (Number.isFinite(raw.tries[l]) && raw.tries[l] > 0) p.tries[l] = Math.min(9, Math.floor(raw.tries[l]));
    if (Number.isFinite(raw.snaps) && raw.snaps > 0) p.snaps = Math.min(99, Math.floor(raw.snaps));
    p.sideways = raw.sideways === true;
    if (raw.returning === true) p.returning = true;
    if (raw.asked === true) p.asked = true;
    if (raw.free === true) p.free = true;
  } catch {
    /* unreadable: start fresh */
  }
  return p;
}

export function saveProgress(storage, p) {
  try {
    if (storage) storage.setItem(GUIDE_STORE, JSON.stringify(p));
  } catch {
    /* private mode: remembered for this visit only */
  }
}

// Backspace also backs out of menus, so a press just after one closes, and
// each press that follows close behind it, is let go.
export function createBackGuard(grace = TUNING.backGrace) {
  let left = 0;
  return {
    tick(held, dt) {
      left = held ? grace : Math.max(0, left - Math.max(0, dt || 0));
    },
    // True when this press may skip.
    press(held) {
      if (!held && left <= 0) return true;
      left = grace;
      return false;
    },
  };
}

const isPre = (o) => !!o && (o.phase === "huddle" || o.phase === "line");
// The film camera already shows the whole field.
const lookable = (o) => o.cam !== "sky";

// `returning`: he played before there was a guide. It waits to be started
// from Controls. A guide he has begun or asked for carries on regardless.
export function createSteps({ progress = blankProgress(), enabled = true, returning = false, save = () => {} } = {}) {
  let p = progress;
  let on = enabled;
  let status = p.status === "done" || p.status === "skipped" || (on && p.status === "active") ? p.status : "new";
  if (on && p.status === "new" && returning && !p.returning) {
    p.returning = true;
    save(p);
  }
  let running = on && (status === "active" || (status === "new" && !(p.status === "new" && p.returning)));
  let cur = null; // this snap
  let waitFor = null; // a snap to sit out
  let flash = null; // { id, what, left, live }
  let after = null; // a last word once the lessons are over
  let shown = null;
  let carry = null; // a confirmation owed at the start of the next snap
  let deferred = null; // the snap moving was put off on
  let now = null;
  let hushed = false; // a lesson waits behind the radio caption

  const learned = (l) => p.learned.includes(l);
  const tries = (l) => p.tries[l] || 0;
  const open = (l) => !learned(l) && tries(l) < TUNING.tries[l];
  const persist = () => save(p);
  function learn(l) {
    if (learned(l)) return false;
    p.learned = LESSONS.filter((x) => x === l || learned(x));
    persist();
    return true;
  }
  function miss(l) {
    p.tries[l] = tries(l) + 1;
    persist();
  }
  function end(how) {
    status = how;
    running = false;
    p.status = how;
    flash = carry = null;
    persist();
  }
  const confirm = (id, what, left = TUNING.confirm, live = false) => {
    flash = { id, what, left, live };
  };

  // ------------------------------------------------------------ choosing

  const lookFits = (o) => lookable(o) && !o.urgent && o.clock >= TUNING.lookFrom;
  const moveFits = (o) => o.play.canMove && !o.play.boot && !o.play.drift && !o.urgent && freeFits(o.play);

  function liveFor(o) {
    const play = o.play;
    if (!play) return null;
    if (play.kind === "rpo") return open("throw") ? "throw" : null;
    if (play.kind !== "pass") return null;
    for (const l of LIVE) {
      if (!open(l)) continue;
      if (l === "move") {
        if (!moveFits(o)) continue;
        // A quick throw leaves no room for a step, and deep play action asks
        // for patience: wait one snap for another.
        if ((play.setTime < TUNING.moveFrom || freeLate(play)) && !tries("move") && (deferred === null || deferred === o.key) && !o.last) continue;
      }
      return l;
    }
    return null;
  }

  // What is still worth holding the guide open for.
  function reachable(l, o) {
    if (!open(l)) return false;
    if (l === "call" || l === "look") return false; // never a snap of their own
    if (l === "move") return o.canMoveEver !== false && !o.situation;
    return true;
  }

  function maybeFinish(o, gameOver = false) {
    if (!running || status !== "active") return false;
    const core = !open("throw") && !open("grade");
    const left = LESSONS.some((l) => reachable(l, o));
    // A guide he asked for carries what is left into the next game.
    if (!left || p.snaps >= TUNING.snaps || (gameOver && core && !p.asked)) {
      end("done");
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------ a snap

  function begin(o) {
    cur = {
      key: o.key,
      lesson: liveFor(o),
      sig: o.playSig,
      kind: o.play && o.play.kind,
      inCall: null,
      callShown: 0,
      callDone: false,
      look: 0,
      lookBase: null,
      lookMode: "",
      lookShown: 0,
      lookOver: false,
      lookOffered: false,
      prepared: false,
      firstSnap: !learned("snap"),
      snapped: false,
      threw: null,
      moved: null,
      broke: false,
      settled: false,
      gradeShown: 0,
      gradeOffered: false,
      gradeDone: false,
      gradeAck: 0,
      postFor: 0,
      nudge: null,
      farewell: false,
      hushedFor: 0,
      last: o,
    };
    if (!cur.lesson && deferred === null && o.play && o.play.kind === "pass" && open("move") && moveFits(o)) deferred = o.key;
    // A guide begun under free scrambling, or with moving still to learn
    // there, owes no word that movement has changed.
    const fresh = !p.free && !!(o.play && o.play.free) && (status !== "active" || (!!wayOf(o) && open("move")));
    if (fresh) p.free = true;
    if (status !== "active") {
      status = "active";
      p.status = "active";
      persist();
    } else if (fresh) persist();
    flash = null;
    if (carry && o.phase === "huddle") confirm(carry.id, carry.what);
    carry = null;
  }

  function closeGrade() {
    if (!cur.gradeOffered || cur.gradeDone || !running) return;
    cur.gradeDone = true;
    if (cur.gradeShown >= TUNING.gradeSeen || cur.last.over) {
      learn("grade");
      carry = { id: "grade", what: "grade" };
    } else miss("grade");
  }

  function leave(next) {
    if (!cur) return;
    closeGrade();
    if (running && cur.snapped && maybeFinish(cur.last, cur.last.over) && isPre(next) && learned("throw")) after = { id: "done", left: TUNING.farewell };
    cur = null;
  }

  function onThrow(type, o) {
    if (!cur || cur.threw || !running) return;
    cur.threw = type === "lob" ? "lob" : "bullet";
    const l = cur.lesson;
    learn("throw");
    if (cur.threw === "lob" || l === "lob") learn("lob");
    if (l === "throw") confirm(l, "throw", TUNING.confirmLive, true);
    else if (l === "lob") confirm(l, cur.threw, TUNING.confirmLive, true);
    else if (l === "move" && cur.moved) confirm(l, o && o.onRun && wayOf(o) ? "runThrow" : "move", TUNING.confirmLive, true);
    else flash = null;
  }

  function onMove(how, o) {
    if (!cur || cur.moved || !running || cur.threw) return;
    if (!o.play || o.play.kind !== "pass") return;
    cur.moved = how;
    // His feet are his almost at once now, so a stray step before the lesson
    // doesn't stand in for it. A real scramble does.
    if (cur.lesson !== "move" && (how === "keys" || how === "stick") && wayOf(o)) return;
    learn("move");
    if (cur.lesson === "move") confirm("move", how === "run" ? "run" : "moved", how === "run" ? TUNING.confirmLive : 0.6, true);
  }

  function onBreak(o) {
    if (cur.broke || cur.threw || !cur.moved || !wayOf(o)) return;
    cur.broke = true;
    learn("move");
    if (cur.lesson === "move" && cur.moved !== "run" && o.canPass) confirm("move", "broke", 0.6, true);
  }

  function trackLook(o) {
    const v = o.yaw;
    const mode = `${o.cam}:${o.source}`;
    if (cur.lookBase === null || cur.lookMode !== mode || o.easing) {
      cur.lookBase = v;
      cur.lookMode = mode;
      return;
    }
    cur.look += Math.min(0.5, Math.abs(v - cur.lookBase));
    cur.lookBase = v;
  }

  function preSnap(o, dt) {
    // A changed call at the line changes what can be taught.
    if (o.playSig !== cur.sig) {
      cur.sig = o.playSig;
      cur.kind = o.play && o.play.kind;
      cur.lesson = liveFor(o);
    }
    if (o.phase === "huddle") {
      if (o.stage === "recall") return null;
      // A short screen has no room beside the call: the lesson waits for the line.
      if (o.cramped && !open("call")) return null;
      if (o.stage === "call" || o.stage === "relay") {
        cur.inCall = o.stage;
        if (flash) return null;
        if (open("call")) {
          cur.callShown += dt;
          return { id: "call", mode: "card" };
        }
        // The huddle has time to spare: the next live lesson is read here.
        if (cur.lesson && !cur.firstSnap && !(open("look") && lookFits({ ...o, clock: 20 }))) {
          cur.prepared = true;
          return { id: cur.lesson, mode: "card", pre: "huddle" };
        }
        return null;
      }
    }
    if (cur.inCall && !cur.callDone) {
      cur.callDone = true;
      if (cur.callShown > 0 && learn("call")) {
        confirm("call", cur.inCall === "call" || o.skipped ? "line" : "heard", 1.2);
        return null;
      }
    }
    if (o.phase === "huddle") return !flash && cur.lesson && cur.prepared ? { id: cur.lesson, mode: "card", pre: "walk" } : null;

    // At the line.
    trackLook(o);
    if (hushed) {
      // While the coach is still talking, the control alone in one line.
      if ((o.stage !== "call" && !o.replayed) || o.busy) return null;
      if (!cur.lesson) {
        const special = cur.kind && cur.kind !== "pass";
        if (!special && !cur.firstSnap) return null;
        return { id: "snap", mode: "note", cue: cur.kind === "rpo" ? "quick" : "snap", special: special ? cur.kind : "", brief: true };
      }
      const cue = cur.kind === "rpo" ? "quick" : cur.lesson === "lob" ? "either" : cur.lesson;
      return { id: cur.lesson, mode: "note", cue, brief: true };
    }
    if (open("look") && lookable(o) && cur.look >= TUNING.lookNeed) {
      learn("look");
      if (cur.lookOffered && !cur.lookOver) confirm("look", "look");
      cur.lookOver = true;
    }
    if (o.busy || flash) return null;
    if (open("look") && !cur.lookOver) {
      if (!cur.lookOffered && !o.huts && !cur.prepared && lookFits(o)) {
        cur.lookOffered = true;
        cur.look = 0;
      }
      if (cur.lookOffered) {
        cur.lookShown += dt;
        if (cur.lookShown > TUNING.lookFor || o.clock < TUNING.lookClock || o.huts || !lookable(o)) {
          cur.lookOver = true;
          miss("look");
        } else {
          if (o.upright && !p.sideways) {
            p.sideways = true;
            persist();
          }
          return { id: "look", mode: "card", meter: Math.min(1, cur.look / TUNING.lookNeed) };
        }
      }
    }
    cur.prepared = true;
    if (cur.lesson) return { id: cur.lesson, mode: "card", pre: "line" };
    if (cur.kind && cur.kind !== "pass") return { id: "snap", mode: "card", pre: "line", special: cur.kind };
    if (cur.firstSnap) return { id: "snap", mode: "card", pre: "line" };
    return null;
  }

  function onSnap(o) {
    cur.snapped = true;
    flash = null;
    if (cur.lookOffered && !cur.lookOver && open("look")) {
      cur.lookOver = true;
      miss("look");
    }
    if (cur.inCall && !cur.callDone && cur.callShown > 0) learn("call");
    learn("snap");
    cur.kind = o.play && o.play.kind;
    cur.lesson = liveFor(o);
    if (cur.lesson && cur.kind !== "rpo") {
      p.snaps += 1;
      persist();
    }
  }

  function observe(o) {
    if (o.thrown && !cur.threw) onThrow(o.thrown, o);
    if (o.moved && !cur.moved) onMove(o.moved, o);
    if (o.broke) onBreak(o);
  }

  function live(o) {
    observe(o);
    const l = cur.lesson;
    if (flash) return null;
    const cue = (c) => ({ id: l || "snap", mode: "live", cue: c });
    if (!l) return cur.kind === "option" && o.holding && !o.pulled ? cue("keep") : null;
    if (cur.threw || !o.holding) return null;
    const play = o.play;
    if (o.choosing) return l === "move" && !cur.moved ? cue("choose") : null;
    if (!o.canPass) return null;
    if (l === "move" && wayOf(o)) {
      if (cur.moved) return cue(cur.broke ? "runThrow" : "throw");
      const w = cueWindow(play);
      if (o.t < w.from) return null;
      return cue(o.t > w.until ? "throw" : "move");
    }
    if (l === "move") return cue(cur.moved || o.t > play.setTime + TUNING.moveFor ? "throw" : "move");
    if (o.lobReady) return cue("release");
    if (play.kind === "rpo") return cue("quick");
    return cue(l === "lob" ? "either" : "throw");
  }

  function settle(o) {
    cur.settled = true;
    const l = cur.lesson;
    if (!l || learned(l) || cur.kind === "rpo") return; // handing off is a fair choice on an RPO
    miss(l);
    if (l === "throw" && open("throw") && !o.over && p.snaps < TUNING.snaps) cur.nudge = o.result === "sack" ? "sooner" : "again";
  }

  function post(o, dt) {
    if (!cur.settled) settle(o);
    if (o.phase !== "post") return null;
    flash = null;
    cur.postFor += dt;
    if (open("grade") && o.grade && !cur.gradeDone) {
      cur.gradeOffered = true;
      if (!o.breakdown) {
        cur.gradeShown += dt;
        // The last snap's card leads out of the game: seen is learned.
        if (o.over && cur.gradeShown >= TUNING.gradeSeen) {
          cur.gradeDone = true;
          cur.gradeKept = true;
          learn("grade");
          maybeFinish(o, true);
        }
        return { id: "grade", mode: "card", grade: o.grade };
      }
      learn("grade");
      cur.gradeDone = true;
      cur.gradeAck = 1.6;
    }
    if (cur.gradeKept) return o.breakdown ? null : { id: "grade", mode: "card", grade: o.grade };
    if (cur.gradeAck > 0) {
      cur.gradeAck -= dt;
      return { id: "grade", mode: "ok", what: "grade" };
    }
    if (maybeFinish(o, o.over)) {
      cur.farewell = !o.over && learned("throw");
      cur.postFor = 0;
      return cur.farewell ? { id: "done", mode: "note" } : null;
    }
    if (cur.nudge && !cur.gradeOffered && cur.postFor < TUNING.nudge && !o.breakdown) return { id: "throw", mode: "note", what: cur.nudge };
    return null;
  }

  function aside(o, dt) {
    if (after) {
      if (!isPre(o)) {
        after = null;
        return null;
      }
      after.left -= dt;
      if (after.left > 0) return { id: after.id, mode: "note" };
      after = null;
      return null;
    }
    if (!running && !p.sideways && o.upright && o.phase === "line" && !o.busy && o.play && o.play.kind === "pass" && o.cam !== "sky") {
      p.sideways = true;
      persist();
      after = { id: "sideways", left: TUNING.sideways };
      return { id: "sideways", mode: "note" };
    }
    return null;
  }

  function advance(o, dt) {
    if (!o.key) {
      leave(null);
      return null;
    }
    if (cur && cur.key !== o.key) leave(o);
    if (!cur) {
      if (!running) return aside(o, dt);
      if (waitFor === o.key) return o.phase === "post" && !o.breakdown ? { id: "soon", mode: "note" } : null;
      if (!isPre(o)) {
        waitFor = o.key;
        return null;
      }
      waitFor = null;
      begin(o);
    }
    cur.last = o;
    if (!running) {
      // Over during this snap: what is on screen finishes its moment.
      if (o.phase !== "post") return null;
      if (cur.gradeKept && o.grade && !o.breakdown) return { id: "grade", mode: "card", grade: o.grade };
      if (cur.farewell) {
        cur.postFor += dt;
        return cur.postFor < TUNING.farewell ? { id: "done", mode: "note" } : null;
      }
      return null;
    }
    // On a phone on its side a call read at the line and a card share one strip.
    if (!o.captionUp) cur.hushedFor = 0;
    if (o.phase === "line" && o.captionUp && (o.stage === "call" || o.replayed || cur.hushedFor > 0) && cur.hushedFor < TUNING.caption) {
      cur.hushedFor += dt;
      hushed = true;
    }
    if (flash && !hushed) {
      flash.left -= dt;
      if (flash.left <= 0) flash = null;
    }
    let out;
    if (isPre(o)) out = preSnap(o, dt);
    else {
      if (!cur.snapped) {
        if (o.result === "delay") {
          cur.snapped = cur.settled = true;
          cur.lesson = flash = null;
        } else onSnap(o);
      }
      if (o.phase === "live") out = live(o);
      else {
        observe(o);
        out = post(o, dt);
      }
    }
    if (!out && flash && o.phase !== "post" && !o.busy) out = { id: flash.id, mode: "ok", what: flash.what, live: flash.live };
    return out;
  }

  return {
    get status() {
      return status;
    },
    get step() {
      return shown ? shown.id : null;
    },
    get owns() {
      return on;
    },
    get running() {
      return running;
    },
    get hushed() {
      return hushed;
    },
    // Whether there is nothing left to watch for.
    get idle() {
      return !on || (!running && !cur && !after && p.sideways);
    },
    get resting() {
      return !running && !cur && !after;
    },
    get progress() {
      return p;
    },
    tick(o, dt) {
      now = o;
      hushed = false;
      if (!on) return (shown = null);
      if (o.held) {
        // Leaving the last snap for the summary ends its lesson. A pause
        // looks the same from here, so the card is there if he comes back.
        if (cur && o.over && cur.gradeOffered && running) {
          if (!cur.gradeDone) cur.gradeKept = true;
          closeGrade();
          maybeFinish(o, true);
        }
        return (shown = null);
      }
      shown = advance(o, Math.max(0, Math.min(0.25, dt || 0)));
      if (shown && cur) {
        shown.first = cur.firstSnap;
        shown.retry = tries(shown.id) > 0 && shown.mode === "card";
        shown.done = LESSONS.filter((l) => !open(l)).length;
      }
      return shown;
    },
    // A press the game took, between frames. `o` is the game just after it.
    note(kind, detail, o = now) {
      if (!cur || !running || !o || o.key !== cur.key || isPre(o)) return;
      if (!cur.snapped) onSnap(o);
      if (kind === "throw") {
        if (o.moved && !cur.moved && wayOf(o)) onMove(o.moved, o);
        onThrow(detail && detail.type, o);
      } else if (kind === "move" && detail && ["climb", "left", "right", "run", "stick", "keys"].includes(detail.move)) onMove(detail.move, o);
    },
    replay(o = now) {
      p = { ...blankProgress(), status: "active", asked: true };
      on = running = true;
      status = "active";
      flash = after = carry = shown = cur = null;
      deferred = null;
      // Mid-play or after it, the guide starts with the next snap.
      waitFor = o && o.key && !isPre(o) ? o.key : null;
      persist();
      return true;
    },
    skip() {
      if (!running) return false;
      end("skipped");
      cur = after = shown = null;
      return true;
    },
  };
}
