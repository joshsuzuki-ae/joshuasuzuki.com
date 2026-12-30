// QB1's picture under ?gfx=new: what look.js holds in place of the Gameday
// host (host.js). It has the same surface and hands each game to one of two
// hosts, today's renderer or the new one from qb/gfx/qb1/. Each host brings
// its own canvas. If the new one fails to load, fails to draw or loses its
// context, today's takes over for the rest of the visit; losing that one
// reaches `onLost` as it always has.
//
//   gate          from createGate(), loading qb/gfx/qb1/index.js
//   current(opts) makes today's host
//   page          what the game tells the new renderer (look.js, initLook)
//   veil(on)      covers the field while a stadium is built
//   options       passed on to the new renderer's createNext()
//
// page.game(), if given, is the game being played: each new one is judged
// again, also in the same stadium.
// page.wayOut(offer), if given, shows the player a way out of a long load
// ({ say, leave, wait, go() }) and takes it away again with null.

import { followRow } from "./gfx-row.js";

const keyOf = (t) => `${t.key}|${t.road ? 1 : 0}`;
export const WAY_OUT_MS = 10000;
export const WAY_OUT = Object.freeze({
  say: "The new graphics are still loading. The game starts by itself when they're ready, or you can play now with the standard graphics.",
  leave: "Use standard graphics",
  wait: "Keep waiting",
});
const NONE = { calls: 0, triangles: 0, rung: 0, width: 0, height: 0, players: { ready: false, error: "", near: 0 } };

export function createGfxSwitch({ gate, current, page, onLost = () => {}, veil = () => {}, later = (fn) => setTimeout(fn, 0), options = {}, wayOutMs = WAY_OUT_MS }) {
  let cur = null;    // what draws: { host, kind, back }
  let coming = null; // a new host still loading
  let want = null;   // the theme last decided for
  let busy = false, down = false, turn = 0, jump = false, gone = false;
  let choice = { renderer: "current", look: null, reason: "pending" };

  let offerIn = null, offered = false;
  let theme = null, again = false, game = null, due = false;
  // Whoever shows setting() hears when it may have changed.
  const watchers = new Set();
  const tell = (left = false) => { for (const fn of [...watchers]) fn(left); };
  // The player's choice in the settings applies on the next frame, behind
  // a menu too. Until then setting() already shows it.
  const detach = gate.attach ? gate.attach({
    now: () => ({ theme, drawing: !again && choice.renderer === "new" && !down && !gate.failed }),
    apply: (value) => { again = !(value === "enhanced" && choice.renderer === "new" && !down && !gate.failed); tell(); },
  }) : () => {};

  // The offer comes after WAY_OUT_MS of a load the player waits on, and
  // again after as long when he keeps waiting. ?gfx=force is for test
  // machines, whose builds may take minutes.
  const step = Math.min(1000, wayOutMs);
  function arm(left = wayOutMs) {
    clearTimeout(offerIn);
    offerIn = null;
    if (!page.wayOut || gate.forced || !busy || gone || offered) return;
    offerIn = setTimeout(() => {
      if (gone || !busy) return;
      const more = page.covered() ? left : left - step;
      if (more > 0 || page.covered()) return arm(more);
      offered = true;
      page.wayOut({ ...WAY_OUT, go: () => busy && fall("skipped", "the player chose today's renderer"), closed: () => { offered = false; arm(); } });
    }, step);
  }
  const wait = (on) => {
    if (busy === on) return;
    veil((busy = on));
    page.hold(on);
    if (on) return arm();
    clearTimeout(offerIn);
    offerIn = null;
    if (offered) {
      offered = false;
      page.wayOut(null);
    }
  };
  const changed = () => {
    if (!gone) page.changed();
  };
  const free = (h) => {
    if (!h || h.dead) return;
    h.dead = true;
    try { h.host.dispose(); } catch (e) { console.warn(e); }
  };
  function toCurrent(reason) {
    turn++;
    down = false;
    choice = { renderer: "current", look: null, reason };
    tell();
    free(coming);
    coming = null;
    wait(false);
    if (cur && cur.kind === "current") return;
    free(cur);
    cur = null;
    const h = { kind: "current" };
    try {
      h.host = current({ onLost: () => !h.dead && onLost() });
    } catch (e) {
      console.warn("Gameday could not start; using the 2D look.", e);
      later(() => !gone && onLost());
      return;
    }
    cur = h;
    jump = true;
    changed();
  }
  function fall(reason, why, soon = false) {
    if (gone || down) return;
    gate.fail(why, reason);
    if (!soon) return toCurrent(reason);
    down = true;
    tell();
    const mine = ++turn;
    // Never from inside the renderer's own frame.
    later(() => { if (!gone && mine === turn) toCurrent(reason); });
  }
  function decide(t, s) {
    want = keyOf(t);
    due = false;
    const pick = gate.choose(t);
    if (pick.renderer !== "new") return toCurrent(pick.reason);
    choice = pick;
    tell();
    const mine = ++turn;
    const live = () => !gone && mine === turn;
    coming ||= cur;  // rebuilt in place, so its compiled programs stay
    cur = null;
    if (coming && coming.kind === "current") { free(coming); coming = null; }
    wait(true);
    const job = (async () => {
      let h = coming;
      if (!h) {
        const mod = await gate.load();
        if (!live()) return;
        h = { kind: "new" };
        const made = mod.createNext({
          ...options, strict: !gate.forced, forced: gate.forced, page, past: gate.past,
          onLost: () => !h.dead && fall("context-lost", "the WebGL context was lost"),
          // `ended`: on a game's last play. The next game gets today's.
          onSpent: (ended = false) => {
            if (h.dead || down || gone) return;
            gate.tooSlow();
            if (ended && page.game) { due = true; return; }
            down = true;
            tell();
            const at = ++turn;
            later(() => { if (!gone && at === turn) toCurrent("too-slow"); });
          },
        });
        h.host = made.host;
        h.back = made.back;
        coming = h;
      }
      await h.back.prepare(t, s);
      if (!live()) return;
      cur = h;
      coming = null;
      jump = true;
      wait(false);
      changed();
    })();
    gate.wait(job).catch((e) => { if (live()) fall("load-failed", e); });
  }

  function consider(t, s) {
    if (!t || gone || down) return;
    theme = t;
    const now = page.game ? page.game() : null;
    if (again) { again = false; game = now; return decide(t, s); }
    // A switch made after an earlier failure (3D turned on again) still
    // decides once, for today's renderer.
    if (gate.failed && want !== null) return;
    // Behind a menu the field is scenery, and browsing Situations asks for
    // other teams on every row: the picture there stays.
    if (want !== null && page.covered()) return;
    const fresh = !!now && now !== game;
    if (now) game = now;
    if (fresh && due) { due = false; want = keyOf(t); return toCurrent("too-slow"); }
    if (want === keyOf(t)) {
      // Another game in the same stadium: the window may have changed.
      if (!fresh) return;
      const pick = gate.choose(t);
      if (pick.renderer === choice.renderer) { choice = pick; tell(); return; }
    }
    decide(t, s);
  }

  function call(fn, alt) {
    if (!cur) return alt;
    if (cur.kind !== "new") return fn(cur.host);
    if (busy || down) return alt;
    try { return fn(cur.host); } catch (e) { fall("draw-failed", e, true); return alt; }
  }
  const back = () => (cur && cur.kind === "new" && !busy && !down ? cur.back : null);

  const api = {
    // True while the new renderer draws or loads: it minds its own pace.
    get paced() { return !cur || cur.kind === "new" || busy; },
    // True while the game should wait for its picture.
    get holding() { return busy || down; },
    cameraGoal: (...a) => (jump ? null : call((h) => h.cameraGoal(...a), null)),
    ease(cam, goal, dt, snap) {
      if (goal && !jump) call((h) => h.ease(cam, goal, dt, snap));
      return cam;
    },
    project: (x, y, z) => (cur && !jump ? cur.host.project(x, y, z) : null),
    unproject: (x, y) => (cur ? cur.host.unproject(x, y) : null),
    render(cam, state, view, w, h, now, cheer) {
      consider(view.theme, state);
      // The camera of a host that just arrived has yet to be placed.
      if (jump && cur) {
        jump = false;
        call((host) => host.ease(cam, host.cameraGoal(cam, state, w / h, !!view.replay, { huddle: !!view.huddle, ...page.framing() }), 0, true));
      }
      call((host) => host.render(cam, state, view, w, h, now, cheer));
    },
    canReplay: (s) => !!back() && back().canReplay(s),
    replay: (s) => !!back() && call(() => back().replay(s), false),
    skip: () => !!back() && call(() => back().skip(), false),
    drawn: () => (cur ? cur.host.drawn() : {}),
    stats: () => ({ ...NONE, renderer: cur ? cur.kind : "new", ...(cur ? cur.host.stats() : null), why: choice.reason, loading: busy }),
    setting: () => (gate.setting ? gate.setting() : null),
    // Calls fn() when setting() may have changed, and fn(true) on dispose.
    watch(fn) {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
    // Keeps the row of an open settings sheet current (gfx-row.js).
    follow: (ask) => followRow(ask, api),
    dispose() {
      gone = true;
      detach();
      tell(true);
      watchers.clear();
      turn++;
      wait(false);
      free(coming);
      free(cur);
      cur = coming = null;
    },
  };
  return api;
}

// The cover over the field while a stadium is built. It wears the
// picture's class, which keeps it in sight behind the menu.
export function createVeil(stage) {
  let el = null;
  return (on) => {
    if (!on) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement("div");
      el.className = "gameday-view";
      el.setAttribute("role", "status");
      el.textContent = "Setting the field…";
      Object.assign(el.style, { zIndex: "1", display: "grid", placeItems: "center", pointerEvents: "auto", background: "radial-gradient(ellipse at 50% 60%, #13241a 0%, #0b0f15 70%)", color: "rgba(255,255,255,0.8)", font: "700 22px/1.2 var(--qb-face, sans-serif)", letterSpacing: "0.08em", textTransform: "uppercase" });
    }
    stage.append(el);
  };
}
