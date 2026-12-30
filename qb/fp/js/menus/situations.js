// The situations picker: a list on one side, what is picked in it on the other.
import { h, svg, icon, button, setLabel, wear, wearVars, over, chip, level, timeouts, tabs, frame, scroller } from "./kit.js";
import { situationGroups, spotWords, dateText, plural } from "./model.js";
import { focusOn, reveal } from "./nav.js";
import { cue } from "./bridge.js";
import { situations } from "./parts.js";
import { FG_RANGE_LOS, fieldGoal } from "../../../js/sim/series.js";
import { dailyNumber } from "../../../js/sim/game.js";

// ------------------------------------------------------------ facts

export const CLEARED_KEY = "qb-fp:menus-cleared:v1";

const count = (v) => {
  const n = typeof v === "string" && /^\d{1,6}$/.test(v) ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.min(99999, Math.floor(n)) : 0;
};
function bestText(v) {
  if (typeof v === "number") return Number.isFinite(v) && Math.abs(v) < 1000 ? v.toFixed(1) : "";
  return typeof v === "string" && /^[\w.+-]{1,6}$/.test(v.trim()) ? v.trim() : "";
}

// What the end screen kept of each situation played. Only known ids with a
// try or a clear on them come through.
export function readCleared(raw, ids) {
  const out = new Map();
  let all = null;
  try {
    all = typeof raw === "string" ? JSON.parse(raw) : null;
  } catch {
    return out;
  }
  if (!all || typeof all !== "object" || Array.isArray(all)) return out;
  for (const id of ids) {
    const r = Object.prototype.hasOwnProperty.call(all, id) ? all[id] : null;
    if (!r || typeof r !== "object" || Array.isArray(r)) continue;
    const cleared = r.cleared === true ? 1 : count(r.cleared);
    const tries = Math.max(count(r.tries), cleared);
    if (!tries) continue;
    out.set(id, { tries, cleared, best: bestText(r.best), last: typeof r.last === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.last) ? r.last : "" });
  }
  return out;
}

export function recordWords(r) {
  if (!r) return null;
  return { done: r.cleared > 0, head: r.cleared > 0 ? "Cleared" : "Not cleared yet", more: [plural(r.tries, "try", "tries"), r.best ? `Best ${r.best}` : ""].filter(Boolean).join(" · ") };
}

// The one asked for, then the one being played, the last looked at, today's.
export function firstPick(all, ...ids) {
  for (const id of ids) {
    const s = id && all.find((x) => x.id === id);
    if (s) return s;
  }
  return all[0];
}

// index.js hands over `at` in place of the featured id, so then it is worked
// out from the day as the start menu does.
export function featuredId(all, { featured = null, at = null, known = null, dateKey = "" } = {}) {
  if (!at || (featured && featured !== at)) return featured || null;
  if (known) return known;
  const n = dateKey ? dailyNumber(dateKey) : NaN;
  const s = Number.isFinite(n) && all.length ? all[(((n * 7) % all.length) + all.length) % all.length] : null;
  return s ? s.id : null;
}

export const SORTS = [
  { id: "date", name: "By date" },
  { id: "easy", name: "Easiest" },
  { id: "hard", name: "Hardest" },
];
// Each kind keeps its place; inside a kind the order follows `how`.
export function sortSituations(all, how) {
  const d = how === "easy" ? 1 : how === "hard" ? -1 : 0;
  if (!d) return all.slice();
  const groups = [...new Set(all.map((s) => s.group))];
  return groups.flatMap((g) =>
    all
      .filter((s) => s.group === g)
      .map((s, i) => [s, i])
      .sort((a, b) => (a[0].difficulty - b[0].difficulty) * d || a[1] - b[1])
      .map(([s]) => s)
  );
}

// The score as it stands, what it takes, and where on the field that is.
export function stakesOf(s) {
  const { start, goal = {}, need } = s.sit;
  const margin = start.us - start.them;
  const los = Math.max(0, Math.min(100, Math.round(start.los)));
  const standing = margin < 0 ? `Down ${-margin}` : margin > 0 ? `Up ${margin}` : "Tied";
  const tone = margin < 0 ? "bad" : margin > 0 ? "good" : "even";
  const line = Math.min(100, los + Math.max(1, Math.round(start.togo)));
  const out = { standing, tone, margin, los, line, kind: "drive", to: 100, range: null, figure: "", label: "", goal: "", note: "" };
  if (need === "run-out") {
    const n = start.oppTimeouts;
    return { ...out, kind: "hold", to: line, figure: String(n), label: n === 1 ? "Timeout against you" : "Timeouts against you", goal: line >= 100 ? "Goal to go" : `${plural(line - los, "yard")} to a first down`, note: `${s.clock} to run off` };
  }
  const points = goal.kind === "score_half" ? goal.targetPoints ?? 3 : Math.max(1, goal.kind === "tie_or_win" ? -margin : 1 - margin);
  Object.assign(out, { figure: String(points), label: points === 1 ? "Point needed" : "Points needed" });
  // (FG_RANGE_LOS is the line the simulation's field-goal drives aim for.)
  if (need === "fg") {
    const kick = fieldGoal({ los: FG_RANGE_LOS });
    const short = Math.max(0, FG_RANGE_LOS - los);
    return { ...out, kind: "kick", to: Math.max(los, FG_RANGE_LOS), range: FG_RANGE_LOS, odds: Math.round(kick.p * 100), goal: short ? `${plural(short, "yard")} to field-goal range` : "In field-goal range", note: `${kick.dist}-yd kick from ${spotWords(FG_RANGE_LOS).toLowerCase()} · ${Math.round(kick.p * 100)}%` };
  }
  return { ...out, goal: `${plural(100 - los, "yard")} to the end zone`, note: goal.kind === "tie_or_win" && margin < 0 ? "A tie forces overtime" : goal.kind === "score_half" ? `Ball on ${s.ball === "Midfield" ? "the 50" : s.ball.toLowerCase()}` : "" };
}

// ------------------------------------------------------------ pieces

const star = () => svg("svg", { class: "qm-icon spk-star", viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { d: "M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z" }));
const posts = () => svg("svg", { class: "qm-icon", viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { d: "M6 3v10h12V3M12 13v8" }));
const orderIcon = () => svg("svg", { class: "qm-icon", viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { d: "M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4" }));
const GOAL_ICON = { kick: posts, hold: () => icon("clock"), drive: () => icon("flag") };
const bars = (n) => h("span", { class: "spk-bars", "data-heat": n >= 4 ? "high" : n === 3 ? "mid" : "low", "aria-hidden": "true" }, [1, 2, 3, 4, 5].map((i) => h("i", { class: i <= n ? "on" : "" })));
const pct = (y) => `${y}%`;

function board(s) {
  const side = (t, n, who) =>
    h(
      "div",
      { class: "spk-side", "data-side": who, vars: wearVars(t) },
      h("div", { class: "spk-who" }, h("b", { class: "spk-code", text: t.code }), h("span", { class: "spk-city", text: t.city }), h("span", { class: "spk-outs" }, who === "us" ? h("span", { class: "spk-you", text: "You" }) : null, timeouts(n, t.city))),
      h("b", { class: "spk-pts", text: String(t.points) })
    );
  const late = s.sit.start.clock <= 60;
  return h(
    "div",
    { class: "spk-board", role: "group", "aria-label": `You, ${s.us.city} ${s.us.points}. ${s.them.city} ${s.them.points}. ${s.clock} left in the ${s.period}.` },
    side(s.us, s.ours, "us"),
    h("div", { class: "spk-mid", "data-late": late ? "" : null }, h("small", { text: s.period }), h("b", { text: s.clock }), h("span", { text: `${s.down} · ${s.ball}` })),
    side(s.them, s.theirs, "them")
  );
}

function stakes(s, k) {
  return h(
    "div",
    { class: "spk-stakes", "data-tone": k.tone },
    h("div", { class: "spk-stand" }, h("b", { text: k.standing })),
    h("div", { class: "spk-need" }, h("span", { text: "You need" }), h("b", { text: s.need })),
    h("div", { class: "spk-fig" }, h("b", { text: k.figure }), h("span", { text: k.label }))
  );
}

// The field from above, own goal on the left.
function field(s, k) {
  const zone = (t, who) => h("div", { class: "spk-zone", "data-side": who, vars: wearVars(t) }, h("span", { text: t.code }));
  const len = k.to - k.los;
  const mid = k.los + len / 2;
  const turf = h(
    "div",
    { class: "spk-turf", vars: { "--los": pct(k.los), "--len": pct(len), "--line": pct(k.line), "--mid": pct(Math.max(14, Math.min(86, mid))) } },
    k.range !== null ? h("div", { class: "spk-range", vars: { "--from": pct(k.range) } }, h("span", {}, posts(), h("b", { text: `FG range · ${k.odds}%+` }))) : null,
    h("div", { class: "spk-nums" }, [10, 20, 30, 40, 50, 40, 30, 20, 10].map((n, i) => h("span", { vars: { "--x": pct((i + 1) * 10) }, text: String(n) }))),
    k.kind !== "hold" && k.line < 100 ? h("i", { class: "spk-first" }) : null,
    h("i", { class: "spk-los" }),
    len > 0 ? h("div", { class: "spk-drive" }, h("i")) : null,
    h("i", { class: "spk-ball" }),
    len > 0 ? h("b", { class: "spk-yds", text: `${len} ${len === 1 ? "yd" : "yds"}` }) : null
  );
  return h(
    "div",
    { class: "spk-field", "data-kind": k.kind },
    h("div", { class: "spk-field-head" }, h("b", {}, GOAL_ICON[k.kind](), h("span", { text: k.goal })), k.note ? h("span", { class: "spk-note", text: k.note }) : null),
    h("div", { class: "spk-pitch", role: "img", "aria-label": `${s.down}, ball on ${s.ball}. ${k.goal}.` }, zone(s.us, "us"), turf, zone(s.them, "them"))
  );
}

// ------------------------------------------------------------ screen

// Where he last was in the list, for as long as the page is open.
let lastId = null;
let lastSort = "date";
let knownFeatured = null;
let knownDay = null;

// Where the list and the pane cover the stadium behind them.
const COVERED = "(max-width: 999px), (max-height: 520px)";

export function situationsScreen({ play, back, preview = null, kicker, playing = null, info = null, featured = null, at: asked = null }) {
  const all = situations();
  const day = (info && info.dateKey) || null;
  if (day !== knownDay) {
    knownFeatured = null;
    knownDay = day;
  }
  const pick = featuredId(all, { featured, at: asked, known: knownFeatured, dateKey: info && info.dateKey });
  if (!asked && featured) knownFeatured = featured;
  let raw = null;
  try {
    raw = window.localStorage.getItem(CLEARED_KEY);
  } catch {
    raw = null;
  }
  const kept = readCleared(raw, all.map((s) => s.id));
  const won = [...kept.values()].filter((r) => r.cleared > 0).length;

  let order = sortSituations(all, lastSort);
  const inGroup = (g) => order.filter((s) => s.group === g);
  let at = firstPick(all, asked, playing, lastId, pick);
  let shownGroup = null;
  let look = 0;

  const rows = h("div", { class: "qm-sit-rows", role: "group", "aria-label": "Situations", "data-nav-list": "y", "data-nav-stop": "" });
  const listBox = scroller("qm-sit-scroll", rows);
  const bar = tabs(situationGroups, at.group, (g) => show(inGroup(g)[0], { focus: !bar.el.contains(document.activeElement) }), "Kinds of situation");

  const sortBtns = SORTS.map((o) => button({ cls: "qm-bare spk-sort-opt", nav: `sort-${o.id}`, "data-sort": o.id, sound: null, go: () => sortBy(o.id) }, h("span", { text: o.name })));
  const sorter = h("div", { class: "spk-sort", role: "group", "aria-label": "Order of the list", "data-nav-list": "x" }, sortBtns);
  const tally = kept.size ? h("p", { class: "spk-tally", "aria-label": `${won} of ${all.length} situations cleared` }, icon("check"), h("b", { text: `${won}/${all.length}` }), h("span", { text: "cleared" })) : null;
  const tools = h("div", { class: "spk-tools" }, sorter, tally);
  // On an upright phone one button in the header steps through the orders.
  const cycle = button({ cls: "spk-cycle", nav: "sort", sound: null, label: "", go: () => sortBy(nextSort()) });
  cycle.prepend(orderIcon());
  const nextSort = () => SORTS[(SORTS.findIndex((o) => o.id === lastSort) + 1) % SORTS.length].id;
  const markSort = () => {
    for (const b of sortBtns) {
      const on = b.dataset.sort === lastSort;
      b.setAttribute("aria-pressed", String(on));
      b.toggleAttribute("data-kept", on);
    }
    const name = SORTS.find((o) => o.id === lastSort).name;
    setLabel(cycle, name);
    cycle.setAttribute("aria-label", `Order: ${name}. Change order`);
  };
  markSort();
  const sortAt = () => (cycle.getClientRects().length ? cycle : sortBtns.find((b) => b.dataset.sort === lastSort));

  const side = (t) => h("span", { class: "qm-sit-team", vars: wearVars(t) }, h("span", { text: t.code }), h("b", { text: String(t.points) }));
  const row = (s) => {
    const r = kept.get(s.id);
    const done = !!r && r.cleared > 0;
    const hot = s.id === pick;
    const said = [s.id === playing ? "In progress." : "", hot ? "Featured." : "", done ? "Cleared." : ""].filter(Boolean).join(" ");
    return button(
      {
        cls: "qm-sit",
        nav: `sit-${s.id}`,
        sound: null,
        "data-id": s.id,
        "data-featured": hot ? "" : null,
        "data-playing": s.id === playing ? "" : null,
        "data-cleared": done ? "" : null,
        vars: { "--spk-wash": s.us.wash, "--spk-glow": s.us.glow },
        "aria-label": `${s.name}. ${s.us.city} ${s.us.points}, ${s.them.city} ${s.them.points}, ${s.clock} left. ${s.need}. ${s.level}. ${said}`.trim(),
        onfocus: () => show(s),
        go: () => show(s, { sound: true }),
        ondblclick: () => start(),
      },
      h(
        "span",
        { class: "qm-sit-words" },
        h("b", { text: s.name }),
        h(
          "small",
          { class: "spk-sub" },
          done ? h("span", { class: "spk-done" }, icon("check")) : null,
          hot ? h("span", { class: "spk-hot" }, star(), h("span", { text: "Featured" })) : null,
          bars(s.difficulty),
          h("span", { class: "spk-sub-need", text: s.id === playing ? "In progress" : s.group === "run-out" ? `${s.level} · ${s.ball}` : s.need })
        )
      ),
      h("span", { class: "qm-sit-score" }, side(s.us), side(s.them)),
      h("span", { class: "qm-sit-clock" }, h("b", { text: s.clock }), h("small", { text: s.quarter }))
    );
  };

  const inner = h("div", { class: "spk-in", "aria-live": "polite" });
  const box = scroller("spk-scroll", inner);
  const go = button({ label: "Play", kind: "primary", nav: "play", glyph: "play", sound: null, hint: "Enter", go: () => start() });
  const facts = h("div", { class: "spk-facts" });
  const detail = h("section", { class: "spk-detail", "aria-label": "Situation details" }, box, h("div", { class: "spk-act" }, facts, go));

  function start() {
    clearTimeout(look);
    cue("start");
    play(at.sit, at);
  }

  const current = () => rows.querySelector('[aria-current="true"]');
  function fill(g) {
    shownGroup = g;
    bar.set(g);
    rows.replaceChildren(...inGroup(g).map(row));
    listBox.scrollTop = 0;
  }
  function markRows() {
    for (const r of rows.children) r.setAttribute("aria-current", String(r.dataset.id === at.id));
  }
  const inSight = (r) => r.offsetTop >= listBox.scrollTop && r.offsetTop + r.offsetHeight <= listBox.scrollTop + listBox.clientHeight;
  // The chosen row near the middle of the list, with a whole row at the top.
  function center() {
    const r = current();
    if (!r || !r.isConnected) return;
    const room = listBox.clientHeight;
    const edge = rows.firstChild.offsetTop;
    let top = 0;
    const end = r.offsetTop + r.offsetHeight;
    const clear = Math.min(28, Math.max(0, (room - r.offsetHeight) / 2));
    if (end > room - clear && listBox.scrollHeight > room) {
      const want = r.offsetTop - (room - r.offsetHeight) / 2;
      let best = Infinity;
      for (const x of rows.children) {
        const t = x.offsetTop - edge;
        if (Math.abs(t - want) < best && end <= t + room - clear) {
          best = Math.abs(t - want);
          top = t;
        }
      }
    }
    listBox.scrollTop = top;
    if (!inSight(r)) reveal(r);
    listBox.sync();
  }

  function sortBy(how) {
    if (how === lastSort) return;
    cue("select");
    const inRows = rows.contains(document.activeElement);
    lastSort = how;
    order = sortSituations(all, how);
    markSort();
    fill(at.group);
    markRows();
    if (inRows) focusOn(current(), { scroll: false });
    center();
  }

  function aim() {
    clearTimeout(look);
    if (!preview || matchMedia(COVERED).matches) return;
    const s = at;
    look = setTimeout(() => el.isConnected && !el.hidden && preview(s.sit), 350);
  }

  function show(s, { focus = false, sound = false } = {}) {
    const fresh = s !== at || !inner.firstChild;
    if (sound && fresh) cue("select");
    at = s;
    lastId = s.id;
    if (shownGroup !== s.group) fill(s.group);
    markRows();
    const r = current();
    if (focus) focusOn(r, { scroll: false });
    // (Focus coming back to the chosen row leaves it where it was put.)
    if (r.isConnected && (fresh || focus || !inSight(r))) reveal(r, Math.min(40, Math.max(8, (listBox.clientHeight - r.offsetHeight) / 2)));
    if (!fresh) return;
    wear(detail, s.us);
    wear(detail, s.them, "--o");
    const k = stakesOf(s);
    const rec = recordWords(kept.get(s.id));
    const day = dateText(s.sit.date, { year: !String(s.event).includes(String(s.sit.date).slice(0, 4)) });
    inner.replaceChildren(
      h(
        "div",
        { class: "spk-hero" },
        h(
          "div",
          { class: "spk-kicker" },
          over(s.event),
          day ? h("span", { class: "spk-date", text: day }) : null,
          h("span", { class: "spk-tags" }, s.id === playing ? chip("In progress", "even") : null, s.id === pick ? h("span", { class: "qm-chip spk-chip", "data-tone": "hot" }, star(), "Featured") : null, rec && rec.done ? h("span", { class: "qm-chip spk-chip", "data-tone": "good" }, icon("check"), "Cleared") : null)
        ),
        h("h2", { class: "qm-title spk-title", "data-long": s.name.length > 21 ? "" : null, text: s.name })
      ),
      h("div", { class: "spk-bug" }, board(s), stakes(s, k)),
      field(s, k),
      h("p", { class: "spk-brief", text: s.brief })
    );
    facts.replaceChildren(
      h("div", { class: "spk-fact" }, h("span", { text: "Difficulty" }), level(s.difficulty, s.level)),
      ...(rec ? [h("div", { class: "spk-fact spk-rec", "data-done": rec.done ? "" : null }, h("span", { text: rec.head }), h("b", { text: rec.more }))] : [])
    );
    setLabel(go, s.id === playing ? "Restart" : "Play");
    box.scrollTop = 0;
    requestAnimationFrame(box.sync);
    aim();
  }

  const { el } = frame(
    { id: "situations", title: "Situations", kicker, back, side: bar.el, keys: [[["↑", "↓"], "Move"], [["←", "→"], "Category"], ["S", "Sort"], ["Enter", "Play"], ["Esc", "Back"]] },
    h("div", { class: "qm-sit-list" }, tools, listBox),
    detail
  );
  const head = el.querySelector(".qm-head");
  head.insertBefore(cycle, head.querySelector(".qm-head-side"));
  if (tally) {
    head.querySelector(".qm-head-title").prepend(h("p", { class: "spk-tally spk-tally-top", text: `${won} of ${all.length} cleared` }));
  }
  show(at);

  // A window that changes shape keeps the chosen row in sight.
  let seen = 0;
  const watch =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(() => {
          const now = listBox.clientHeight;
          if (now && seen && Math.abs(now - seen) > 2) center();
          if (now) seen = now;
        })
      : null;
  if (watch) watch.observe(listBox);

  return {
    id: "situations",
    el,
    first: current,
    shown: (again) => {
      bar.set(at.group);
      if (again) {
        if (!inSight(current())) center();
        aim();
      } else center();
    },
    gone: () => {
      clearTimeout(look);
      if (watch) watch.disconnect();
    },
    left: () => clearTimeout(look),
    go: start,
    tab: (d) => bar.turn(d),
    keys(ev, code, focus) {
      if (code === "KeyS") {
        ev.preventDefault();
        if (!ev.repeat) {
          const was = focus && sorter.contains(focus);
          sortBy(nextSort());
          if (was) focusOn(sortAt());
        }
        return true;
      }
      const step = (to) => {
        ev.preventDefault();
        if (to && to !== focus) {
          cue("move");
          focusOn(to, { scroll: false });
        }
        return true;
      };
      if (focus && bar.el.contains(focus) && (code === "ArrowDown" || code === "Enter" || code === "Space")) {
        ev.preventDefault();
        if (code !== "ArrowDown") focus.click();
        else cue("move");
        focusOn(code === "ArrowDown" && sortAt() !== cycle ? sortAt() : current());
        return true;
      }
      if (focus === cycle && code === "ArrowDown") return step(bar.el.querySelector('[aria-selected="true"]'));
      if (focus && sorter.contains(focus)) {
        if (code === "ArrowDown") return step(current());
        if (code === "ArrowUp") return step(bar.el.querySelector('[aria-selected="true"]'));
        if (code === "ArrowRight" && focus === sortBtns[sortBtns.length - 1]) return step(go);
        return false;
      }
      if (focus === go && (code === "ArrowLeft" || code === "ArrowUp")) return step(code === "ArrowUp" ? sortAt() : current());
      if (!focus || !rows.contains(focus)) return false;
      if (code === "Enter" || code === "Space") {
        ev.preventDefault();
        if (!ev.repeat) start();
        return true;
      }
      const d = { ArrowUp: -1, ArrowDown: 1 }[code];
      if (d) {
        const to = order[order.indexOf(at) + d];
        if (!to && d < 0) return step(sortAt());
        ev.preventDefault();
        if (to) {
          cue("move");
          show(to, { focus: true });
        }
        return true;
      }
      const t = { ArrowLeft: -1, ArrowRight: 1 }[code];
      if (t) {
        const g = situationGroups[situationGroups.findIndex((x) => x.id === at.group) + t];
        if (!g && t > 0) return step(go);
        ev.preventDefault();
        if (g) {
          cue("tab");
          show(inGroup(g.id)[0], { focus: true });
        }
        return true;
      }
      return false;
    },
  };
}
