import { h, kbd, clear } from "../../qb/js/ui/dom.js";
import { PLAYBOOKS, PLAYBOOK_ORDER } from "../../qb/js/sim/playbooks.js";
import { readColor } from "../../qb/js/render/renderer.js";
import { clockText, downText, spotText } from "./drive.js";

// HC1's panels as plain DOM: the score bug, the play sheet, the draw-up /
// chalkboard studio, the scouting panel, the result card and the overlays.
// No state lives here.

const pct = (v) => `${Math.round(v * 100)}%`;
export const OPTION_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "="];

export function renderBug(el, theme, drive, ours) {
  clear(el);
  const chip = (team, score, cls) => h("span", { class: `team ${cls}`, vars: { "--tc": team.primary, "--ts": team.secondary } }, h("b", { text: team.abbr }), h("i", { text: String(score) }));
  const usHome = !theme.road;
  const home = chip(theme.home, usHome ? drive.us : drive.them, "home");
  const away = chip(theme.away, usHome ? drive.them : drive.us, "away");
  el.append(away, home);
  el.append(h("span", { class: "qtr", text: `Q${drive.quarter} ${clockText(drive.clock)}` }));
  if (!drive.over) el.append(h("span", { class: "dd", text: downText(drive) }), h("span", { class: "soft", text: spotText(drive.los) }));
  el.append(h("span", { class: "to", title: "Timeouts" }, ...[0, 1, 2].map((i) => h("i", { class: i < drive.timeouts ? "" : "used" }))));
  if (ours) el.append(h("span", { class: drive.running ? "run" : "soft", text: drive.running ? "Clock running" : "Clock stopped" }));
}

function option(col, o, i, handlers) {
  const tip = o.disabled && o.why ? o.why : o.blurb || null;
  return h(
    "button",
    { class: `hc-opt${o.on ? " on" : ""}${o.kind ? ` k-${o.kind}` : ""}${o.disabled && o.why ? " has-why" : ""}`, type: "button", disabled: o.disabled, title: tip, onclick: () => handlers.pick(col.id, o.id) },
    h("span", { class: "n", text: OPTION_KEYS[i] || "" }),
    o.kind ? h("span", { class: "dot" }) : null,
    h("span", { class: "t", text: o.text }),
    o.disabled && o.why ? h("span", { class: "why", text: o.why }) : o.x ? h("span", { class: "x", text: o.x }) : null
  );
}

function modeSwitch(mode, chalkboard, handlers) {
  if (chalkboard) {
    return h(
      "div",
      { class: "hc-chalk-badge" },
      h("b", { text: "NO CLOCK" }),
      h("span", { text: "Chalkboard" }),
      h("button", { class: "hc-chalk-back", type: "button", onclick: handlers.exitChalkboard, title: "Return to the huddle (D)" }, "Huddle", kbd("D"))
    );
  }
  return h(
    "div",
    { class: "hc-mode", role: "tablist", "aria-label": "Call mode" },
    h("button", { class: `hc-mtab${mode === "sheet" ? " on" : ""}`, type: "button", role: "tab", "aria-selected": String(mode === "sheet"), onclick: () => handlers.setMode("sheet") }, "Sheet"),
    h("button", { class: `hc-mtab${mode === "build" ? " on" : ""}`, type: "button", role: "tab", "aria-selected": String(mode === "build"), onclick: () => handlers.setMode("build") }, "Draw up", kbd("B"))
  );
}

function savedStrip(saved, m, handlers) {
  const editing = m.editingSlot;
  return h(
    "div",
    { class: `hc-saved${m.pickSaveSlot ? " picking" : ""}`, "aria-label": "Saved custom calls" },
    h("span", { class: "hc-saved-lbl", text: m.pickSaveSlot ? "Replace" : "Saved" }),
    h(
      "div",
      { class: "hc-saved-slots" },
      ...saved.map((slot) => {
        if (!slot.entry) {
          return h(
            "button",
            {
              class: "hc-sv empty",
              type: "button",
              disabled: !m.canSaveToEmpty,
              title: m.canSaveToEmpty ? `Save current custom call to ${slot.key}` : `Empty slot (${slot.key}) — draw up a call to save`,
              onclick: () => handlers.saveSlot(slot.idx),
            },
            kbd(slot.key),
            h("span", { text: m.canSaveToEmpty ? "Save here" : "Empty" })
          );
        }
        if (editing === slot.idx) {
          const inp = h("input", {
            class: "hc-sv-input",
            type: "text",
            value: slot.entry.name,
            maxLength: 28,
            "aria-label": `Rename slot ${slot.key}`,
            onkeydown: (ev) => {
              if (ev.key === "Enter") {
                ev.preventDefault();
                ev.stopPropagation();
                handlers.commitRename(slot.idx, ev.target.value);
              } else if (ev.key === "Escape") {
                ev.preventDefault();
                ev.stopPropagation();
                handlers.cancelRename();
              }
            },
            onblur: (ev) => handlers.commitRename(slot.idx, ev.target.value),
          });
          return h("div", { class: "hc-sv on editing" }, kbd(slot.key), inp);
        }
        const blocked = !m.pickSaveSlot && !!slot.why;
        return h(
          "div",
          { class: `hc-sv-wrap${slot.on ? " on" : ""}${blocked ? " disabled" : ""}` },
          h(
            "button",
            {
              class: `hc-sv${slot.on ? " on" : ""}`,
              type: "button",
              disabled: blocked,
              title: m.pickSaveSlot
                ? `Click or press ${slot.key} to replace "${slot.entry.name}"`
                : blocked
                  ? slot.why
                  : `${slot.entry.name} (${slot.entry.personnel}) — press ${slot.key} to recall`,
              onclick: () => (m.pickSaveSlot ? handlers.saveSlot(slot.idx) : handlers.recallSlot(slot.idx)),
            },
            kbd(slot.key),
            h("span", { class: "hc-sv-name", text: slot.entry.name }),
            blocked ? h("span", { class: "why", text: slot.why }) : h("small", { text: slot.entry.personnel })
          ),
          m.manageSaved
            ? h("button", { class: "hc-sv-act", type: "button", title: "Rename", onclick: () => handlers.startRename(slot.idx) }, "✎")
            : null,
          m.manageSaved
            ? h("button", { class: "hc-sv-act del", type: "button", title: "Delete saved call", onclick: () => handlers.deleteSlot(slot.idx) }, "×")
            : null
        );
      })
    ),
    h(
      "div",
      { class: "hc-saved-right" },
      m.canResumeDraft
        ? h("button", { class: "hc-mini-btn", type: "button", title: "Resume your previous custom draft", onclick: handlers.resumeDraft }, "Resume draft")
        : null,
      m.showSaveBtn
        ? h("button", { class: "hc-mini-btn accent", type: "button", disabled: !!m.invalid, title: m.invalid || "Save this call to a hotkey (N)", onclick: handlers.saveCurrent }, m.pickSaveSlot ? "Pick slot…" : "Save", m.pickSaveSlot ? null : kbd("N"))
        : h("button", { class: "hc-mini-btn accent", type: "button", onclick: () => handlers.setMode("build") }, "Draw up a call", kbd("B")),
      !m.chalkboard
        ? h(
            "button",
            {
              class: "hc-mini-btn",
              type: "button",
              disabled: !m.canChalkboard,
              title: m.canChalkboard ? "Draw up calls with no clock running (D)" : "Clock running — call timeout (O) to pause clock",
              onclick: handlers.openChalkboard,
            },
            "Chalkboard",
            kbd("D"),
            !m.canChalkboard ? h("span", { class: "why", text: m.chalkWhy || "Clock running" }) : null
          )
        : null
    )
  );
}

function runoffSuffix(r) {
  if (!r) return "";
  if (r.hitsTwoMin) return " · 2MW";
  if (r.hitsQuarter) return " · Qtr";
  if (r.expires) return " · expires";
  return ` · -${r.seconds}s`;
}

function footerBar(m, handlers) {
  const sa = m.sitActions;
  const keys = [];
  if (sa) {
    if (!m.chalkboard && !sa.twoPt) {
      if (sa.punt) {
        keys.push(h("button", { class: "hot", type: "button", onclick: handlers.punt, title: "Send out the punt team (P)" }, `Punt${runoffSuffix(sa.kickRunoff)}`, kbd("P")));
      }
      if (sa.fg && sa.fgInfo) {
        const base = `${sa.fgInfo.dist}-yd FG (${pct(sa.fgInfo.p)})`;
        keys.push(h("button", { class: "hot", type: "button", onclick: handlers.kick, title: `${sa.fgInfo.dist}-yard field goal (${pct(sa.fgInfo.p)}) (K)` }, `${base}${runoffSuffix(sa.kickRunoff)}`, kbd("K")));
      }
      if (sa.spike) {
        keys.push(h("button", { type: "button", onclick: handlers.spike, title: "Clock the ball to stop the clock (costs a down) (Y)" }, `Spike${runoffSuffix(sa.spikeRunoff)}`, kbd("Y")));
      }
      if (sa.kneel) {
        keys.push(h("button", { class: sa.canKneelOut ? "ices" : "", type: "button", onclick: handlers.kneel, title: sa.canKneelOut ? "Victory formation kneels ice the game (L)" : "Kneel down to burn clock (-1 yd) (L)" }, sa.canKneelOut ? "Kneel · ices it" : "Kneel", kbd("L")));
      }
      if (sa.timeout) {
        keys.push(h("button", { class: sa.timeoutUrgent ? "urgent" : "", type: "button", onclick: handlers.timeout, title: "Call timeout (O)" }, `Timeout (${sa.timeoutsLeft})`, kbd("O")));
      }
      keys.push(h("button", { type: "button", onclick: handlers.tempo, title: m.tempo.blurb }, `Tempo: ${m.tempo.name}`, kbd("C")));
    }
    keys.push(h("button", { class: m.subs ? "hot" : "", type: "button", disabled: !!m.hurryLock, title: m.hurryLock ? "Hurry-up keeps the same 11 on the field — press C to huddle or O for a timeout." : "Substitute players (S)", onclick: handlers.subs }, "Subs", kbd("S")));
  } else {
    if (!m.chalkboard && m.fourth) keys.push(h("button", { class: "hot", type: "button", onclick: handlers.punt }, "Punt", kbd("P")));
    if (!m.chalkboard && m.fourth && m.fourth.inRange) keys.push(h("button", { class: "hot", type: "button", onclick: handlers.kick, title: `${m.fourth.dist}-yard field goal` }, `Field goal ${m.fourth.dist} yd · ${pct(m.fourth.p)}`, kbd("K")));
    if (!m.chalkboard && m.canTimeout) keys.push(h("button", { type: "button", onclick: handlers.timeout }, "Timeout", kbd("O")));
    if (!m.chalkboard) keys.push(h("button", { type: "button", onclick: handlers.tempo, title: m.tempo.blurb }, `Tempo: ${m.tempo.name}`, kbd("C")));
    keys.push(h("button", { class: m.subs ? "hot" : "", type: "button", disabled: !!m.hurryLock, title: m.hurryLock ? "Hurry-up keeps the same 11 on the field — press C to huddle or O for a timeout." : "Substitute players (S)", onclick: handlers.subs }, "Subs", kbd("S")));
  }

  const multiRow = !!(sa && keys.length >= 5);
  return h(
    "div",
    { class: `hc-foot${multiRow ? " has-sit-keys" : ""}` },
    h(
      "div",
      { class: "hc-lineup", "aria-label": "Lineup" },
      ...m.lineup.map((s) =>
        h(
          "button",
          {
            class: `hc-slot${s.sel ? " sel" : ""}${s.energy < 55 ? " tired" : ""}`,
            type: "button",
            disabled: !!m.hurryLock,
            title: m.hurryLock ? "Hurry-up keeps the same 11 on the field — press C to huddle or O for a timeout." : `${s.name}: ${Math.round(s.energy)}% energy. Click to substitute.`,
            onclick: () => handlers.sub(s.label),
          },
          s.label,
          h("span", { text: s.tag }),
          h("i", {}, h("b", { style: { width: `${Math.round(s.energy)}%` } }))
        )
      )
    ),
    h("div", { class: `hc-hint${m.invalid ? " err" : ""}`, text: m.invalid || m.hint, title: m.invalid || m.hint }),
    h("div", { class: "hc-keys" }, ...keys)
  );
}

export function renderSheet(el, m, handlers) {
  el.classList.remove("is-build");
  clear(el);
  el.append(
    h(
      "div",
      { class: "hc-callbar" },
      modeSwitch("sheet", false, handlers),
      h("div", { class: "hc-section" }, h("b", { text: m.section.title }), h("small", { text: m.section.blurb })),
      h("div", { class: "hc-call", "aria-label": "The call" }, ...m.tokens.map((t) => h("span", { class: `tok tok-${t.kind}`, text: t.text }))),
      h("button", { class: "hc-send", type: "button", disabled: !!m.invalid, title: m.invalid || null, onclick: handlers.send }, "Send it in", kbd("Enter"))
    ),
    h(
      "div",
      { class: "hc-quick", vars: { "--qcount": String(Math.max(1, m.quick.length)) } },
      ...m.quick.map((q) =>
        h(
          "button",
          { class: `hc-q k-${q.kind}${q.on ? " on" : ""}${q.why ? " has-why" : ""}`, type: "button", disabled: !!q.why, title: q.why || null, onclick: () => handlers.quick(q.key) },
          kbd(q.key),
          h("strong", { text: q.title }),
          q.why ? h("small", { class: "why", text: q.why }) : h("small", { text: q.sub })
        )
      )
    ),
    savedStrip(m.saved, { canSaveToEmpty: false, manageSaved: false, showSaveBtn: false, chalkboard: false, canChalkboard: m.canChalkboard, chalkWhy: m.sitActions && m.sitActions.twoPt ? "2-pt try" : null, invalid: m.invalid, editingSlot: m.editingSlot }, handlers),
    h(
      "div",
      { class: "hc-cols" },
      ...m.cols.map((col) =>
        h(
          "div",
          { class: `hc-col${col.focus ? " focus" : ""}`, "data-col": col.id, onpointerdown: () => handlers.focus(col.id) },
          h("h4", {}, col.title, col.extra ? h("span", {}, col.extra.text, col.extra.key ? kbd(col.extra.key) : null) : null),
          h("div", { class: `hc-opts${col.two ? " two" : ""}` }, ...col.options.map((o, i) => option(col, o, i, handlers)))
        )
      )
    ),
    footerBar(m, handlers)
  );
}

// ---------------------------------------------------------------- Draw-Up & Chalkboard studio

function pill(o, onclick) {
  const tip = o.disabled && o.why ? o.why : o.blurb || null;
  return h(
    "button",
    { class: `hc-pill${o.on ? " on" : ""}${o.disabled ? " off" : ""}`, type: "button", disabled: o.disabled, title: tip, onclick },
    o.key ? h("span", { class: "n", text: o.key }) : null,
    h("span", { class: "pt", text: o.text }),
    o.disabled && o.why ? h("span", { class: "why", text: o.why }) : o.x ? h("span", { class: "x", text: o.x }) : null
  );
}

function buildAlignmentCol(b, handlers) {
  return h(
    "div",
    { class: `hc-col hc-bcol${b.focusCol === 0 ? " focus" : ""}`, "data-bcol": "0", onpointerdown: () => handlers.focusCol(0) },
    h("h4", {}, "1 · Alignment", h("span", {}, b.dir > 0 ? "Right" : "Left", kbd("F"))),
    h(
      "div",
      { class: "hc-bgrp" },
      h("div", { class: "hc-blbl-row" }, h("span", { class: "hc-blbl", text: "Personnel" }), b.hurryLock ? h("span", { class: "hc-lock-tag", text: "Hurry-up locked" }) : null),
      h("div", { class: "hc-pills five" }, ...b.personnel.map((o) => pill({ ...o, why: b.hurryLock ? null : o.why }, () => handlers.setPersonnel(o.id))))
    ),
    h("div", { class: "hc-bgrp" }, h("span", { class: "hc-blbl", text: "QB depth" }), h("div", { class: "hc-pills three" }, ...b.qb.map((o) => pill(o, () => handlers.setQb(o.id))))),
    h(
      "div",
      { class: "hc-bgrp" },
      h("span", { class: "hc-blbl", text: "Shell" }),
      h(
        "div",
        { class: "hc-opts two hc-shell-grid" },
        ...b.shells.map((o, i) =>
          h(
            "button",
            { class: `hc-opt${o.on ? " on" : ""}${o.disabled && o.why ? " has-why" : ""}`, type: "button", disabled: o.disabled, title: o.disabled && o.why ? o.why : o.blurb, onclick: () => handlers.setShell(o.id) },
            h("span", { class: "n", text: OPTION_KEYS[i] || "" }),
            h("span", { class: "t", text: o.text }),
            o.disabled && o.why ? h("span", { class: "why", text: o.why }) : null
          )
        )
      )
    ),
    h(
      "div",
      { class: "hc-bgrp hc-toggles" },
      pill({ text: b.dir > 0 ? "Str Right" : "Str Left", on: false, blurb: "Flip formation strength (F)" }, handlers.flipDir),
      pill({ text: "Close splits", on: b.condensed, blurb: "Tighten outside receiver splits" }, handlers.toggleCondensed),
      pill(
        {
          text: b.backSide > 0 ? "Back Strong" : "Back Weak",
          on: !b.backSideWhy && b.backSide > 0,
          disabled: !!b.backSideWhy,
          why: b.backSideWhy,
          blurb: "Set the shotgun back to the strong or weak side",
        },
        handlers.toggleBackSide
      )
    )
  );
}

function buildDesignCol(b, handlers) {
  let body;
  if (b.designTab === "concept") {
    body = h(
      "div",
      { class: "hc-opts two hc-bscroll" },
      ...b.concepts.map((o, i) =>
        h(
          "button",
          { class: `hc-opt${o.on ? " on" : ""}${o.kind ? ` k-${o.kind}` : ""}${o.disabled && o.why ? " has-why" : ""}`, type: "button", disabled: o.disabled, title: o.disabled && o.why ? o.why : o.blurb, onclick: () => handlers.pickConcept(o.id) },
          h("span", { class: "n", text: OPTION_KEYS[i] || "" }),
          o.kind ? h("span", { class: "dot" }) : null,
          h("span", { class: "t", text: o.text }),
          o.disabled && o.why ? h("span", { class: "why", text: o.why }) : null
        )
      )
    );
  } else if (b.designTab === "pair") {
    body = h(
      "div",
      { class: "hc-pair-wrap hc-bscroll" },
      h(
        "div",
        { class: "hc-bgrp" },
        h("span", { class: "hc-blbl", text: "Frontside (strength)" }),
        h("div", { class: "hc-pills wrap" }, ...b.frontPairs.map((o, i) => pill({ ...o, key: OPTION_KEYS[i] || null }, () => handlers.pickFront(o.id))))
      ),
      h(
        "div",
        { class: "hc-bgrp" },
        h("span", { class: "hc-blbl", text: "Backside" }),
        h("div", { class: "hc-pills wrap" }, ...b.backPairs.map((o) => pill(o, () => handlers.pickBack(o.id))))
      ),
      b.hasBack
        ? h(
            "div",
            { class: "hc-bgrp" },
            h("span", { class: "hc-blbl", text: "Back job" }),
            h("div", { class: "hc-pills wrap" }, ...b.backJobs.map((o) => pill(o, () => handlers.pickBackJob(o.id))))
          )
        : null
    );
  } else {
    body = h(
      "div",
      { class: "hc-run-wrap" },
      h(
        "div",
        { class: "hc-opts two" },
        ...b.runs.map((o, i) =>
          h(
            "button",
            { class: `hc-opt k-run${o.on ? " on" : ""}${o.disabled && o.why ? " has-why" : ""}`, type: "button", disabled: o.disabled, title: o.disabled && o.why ? o.why : o.blurb, onclick: () => handlers.pickRun(o.id) },
            h("span", { class: "n", text: OPTION_KEYS[i] || "" }),
            h("span", { class: "dot" }),
            h("span", { class: "t", text: o.text }),
            o.disabled && o.why ? h("span", { class: "why", text: o.why }) : null
          )
        )
      ),
      b.action === "run"
        ? h(
            "div",
            { class: "hc-bgrp" },
            h("span", { class: "hc-blbl", text: "Run direction" }),
            h(
              "div",
              { class: "hc-pills two" },
              pill({ text: `Strong (${b.dir > 0 ? "Right" : "Left"})`, on: b.runDirTag !== "weak" }, () => handlers.setRunSide("strong")),
              pill({ text: `Weak (${b.dir > 0 ? "Left" : "Right"})`, on: b.runDirTag === "weak" }, () => handlers.setRunSide("weak"))
            )
          )
        : null
    );
  }

  return h(
    "div",
    { class: `hc-col hc-bcol${b.focusCol === 1 ? " focus" : ""}`, "data-bcol": "1", onpointerdown: () => handlers.focusCol(1) },
    h("h4", {}, "2 · Play & Action", b.bootOn ? h("button", { class: "hc-inline-btn", type: "button", onclick: handlers.flipBoot }, `Boot ${b.bootSide > 0 ? "Strong" : "Weak"}`) : null),
    h("div", { class: "hc-pills seven" }, ...b.actions.map((o) => pill(o, () => handlers.setAction(o.id)))),
    b.rpoOn
      ? h("div", { class: "hc-rpo-runs" }, h("span", { class: "hc-blbl", text: "RPO run" }), ...b.runs.map((o) => pill({ ...o, text: o.short || o.text }, () => handlers.setRpoRun(o.id))))
      : null,
    h(
      "div",
      { class: "hc-dtabs" },
      h("button", { class: b.designTab === "concept" ? "on" : "", type: "button", onclick: () => handlers.setDesignTab("concept") }, "Concepts (33)"),
      h("button", { class: b.designTab === "pair" ? "on" : "", type: "button", onclick: () => handlers.setDesignTab("pair") }, "Half-Field"),
      h("button", { class: b.designTab === "run" ? "on" : "", type: "button", disabled: !!b.runDisabledWhy, title: b.runDisabledWhy || "Six run schemes", onclick: () => handlers.setDesignTab("run") }, "Runs (6)", b.runDisabledWhy ? h("span", { class: "why", text: b.runDisabledWhy }) : null)
    ),
    body
  );
}

function routeSelect(row, handlers) {
  const sel = h("select", {
    class: "hc-rsel",
    disabled: row.locked,
    title: row.lockWhy || null,
    "aria-label": `${row.label} route`,
    onchange: (ev) => handlers.setRoute(row.role, ev.target.value),
  });
  for (const grp of row.groups) {
    const og = h("optgroup", { label: grp.label });
    for (const opt of grp.options) {
      const el = h("option", {
        value: opt.id,
        disabled: !!opt.why,
        text: opt.why ? `${opt.name} — ${opt.why}` : opt.name,
      });
      if (opt.id === row.route) el.selected = true;
      og.append(el);
    }
    sel.append(og);
  }
  return sel;
}

function buildRouteOrd(row, handlers) {
  return h(
    "div",
    { class: "hc-rord" },
    row.readNum
      ? h("span", { class: "hc-rnum", vars: { "--rc": readColor(row.readNum) }, text: String(row.readNum), title: `Read #${row.readNum}` })
      : h("span", { class: "hc-rnum blk", text: "–", title: "Not in progression" }),
    row.readNum
      ? h(
          "span",
          { class: "hc-rmv" },
          h("button", { type: "button", disabled: !row.canMoveUp, title: "Move earlier in progression (U)", onclick: () => handlers.moveRead(row.role, -1) }, "▲"),
          h("button", { type: "button", disabled: !row.canMoveDown, title: "Move later in progression (J)", onclick: () => handlers.moveRead(row.role, 1) }, "▼")
        )
      : null
  );
}

function buildRouteDepth(row, handlers) {
  return row.depthWhy
    ? h("span", { class: "hc-rfix", title: row.depthWhy, text: row.depthShort })
    : h(
        "div",
        { class: "hc-rdepth", title: `Break depth (${row.depthMin}–${row.depthMax} yd) — defense reacts to depth` },
        h("button", { type: "button", disabled: row.depth <= row.depthMin, onclick: () => handlers.stepDepth(row.role, -1) }, "−"),
        h("span", { class: row.depthCustom ? "mod" : "", text: `${row.depth}y` }),
        h("button", { type: "button", disabled: row.depth >= row.depthMax, onclick: () => handlers.stepDepth(row.role, 1) }, "+")
      );
}

function buildRouteBreak(row, handlers) {
  return row.breakWhy
    ? h("button", { class: "hc-rbrk off", type: "button", disabled: true, title: row.breakWhy, text: row.breakShort })
    : h("button", { class: `hc-rbrk${row.breakMod ? " mod" : ""}`, type: "button", title: row.breakTip, onclick: () => handlers.flipBreak(row.role), text: row.breakLabel });
}

function buildRoutesCol(b, handlers) {
  return h(
    "div",
    { class: `hc-col hc-bcol hc-rcol${b.focusCol === 2 ? " focus" : ""}`, "data-bcol": "2", onpointerdown: () => handlers.focusCol(2) },
    h("h4", {}, "3 · Routes · Depth · Break · Reads", h("span", { text: b.action === "run" ? "Run blocking" : `${b.routesOut} out` })),
    h(
      "div",
      { class: "hc-rrows" },
      ...b.rows.map((row, idx) =>
        h(
          "div",
          { class: `hc-rrow${b.focusCol === 2 && b.focusRow === idx ? " sel" : ""}`, "data-rrow": String(idx), onpointerdown: () => handlers.focusRow(idx) },
          buildRouteOrd(row, handlers),
          h("span", { class: "hc-rwho", title: `${row.label} (${row.pos})` }, h("b", { text: row.label }), h("small", { text: row.pos })),
          routeSelect(row, handlers),
          buildRouteDepth(row, handlers),
          buildRouteBreak(row, handlers),
          h("button", {
            class: `hc-rhot${row.hot ? " on" : ""}`,
            type: "button",
            disabled: !!row.hotWhy,
            title: row.hotWhy || "Hot read against a free rusher",
            onclick: () => handlers.setHot(row.role),
            text: "Hot",
          })
        )
      )
    )
  );
}

// Fast incremental patch for route-row mutations (depth, break, read order, hot,
// non-screen route swap): reuses all five 40-option <select> elements in place
// instead of rebuilding the entire Draw Up panel DOM.
export function patchBuilderRoutes(el, m, handlers) {
  const rowEls = el.querySelectorAll(".hc-rrow");
  if (rowEls.length !== m.rows.length) return false;
  const callEl = el.querySelector(".hc-call");
  if (callEl) callEl.replaceChildren(...m.tokens.map((t) => h("span", { class: `tok tok-${t.kind}`, text: t.text })));
  const sendBtn = el.querySelector(".hc-send");
  if (sendBtn) {
    sendBtn.disabled = !!m.invalid;
    if (m.invalid) sendBtn.title = m.invalid;
    else sendBtn.removeAttribute("title");
  }
  const saveBtn = el.querySelector(".hc-saved-right .hc-mini-btn.accent");
  if (saveBtn) {
    saveBtn.disabled = !!m.invalid;
    saveBtn.title = m.invalid || "Save this call to a hotkey (N)";
  }
  const hintEl = el.querySelector(".hc-hint");
  if (hintEl) {
    hintEl.textContent = m.invalid || m.hint;
    hintEl.classList.toggle("err", !!m.invalid);
  }
  const countEl = el.querySelector(".hc-rcol h4 span");
  if (countEl) countEl.textContent = m.action === "run" ? "Run blocking" : `${m.routesOut} out`;
  if (m.clearedDesignOn) {
    el.querySelectorAll('.hc-bcol[data-bcol="1"] .hc-bscroll .on').forEach((n) => n.classList.remove("on"));
  }
  const slotEls = el.querySelectorAll(".hc-saved-slots > *");
  slotEls.forEach((node, idx) => {
    const isOn = idx === m.activeSavedSlot;
    if (node.classList.contains("hc-sv-wrap")) {
      node.classList.toggle("on", isOn);
      const btn = node.querySelector(".hc-sv");
      if (btn) btn.classList.toggle("on", isOn);
    }
  });
  m.rows.forEach((row, idx) => {
    const rEl = rowEls[idx];
    rEl.classList.toggle("sel", m.focusCol === 2 && m.focusRow === idx && !m.subs);
    const oldOrd = rEl.children[0];
    if (oldOrd) oldOrd.replaceWith(buildRouteOrd(row, handlers));
    const sel = rEl.children[2];
    if (sel && sel.tagName === "SELECT") {
      if (sel.value !== row.route) sel.value = row.route;
      sel.disabled = !!row.locked;
      if (row.lockWhy) sel.title = row.lockWhy;
      else sel.removeAttribute("title");
    }
    const oldDepth = rEl.children[3];
    if (oldDepth) oldDepth.replaceWith(buildRouteDepth(row, handlers));
    const oldBrk = rEl.children[4];
    if (oldBrk) oldBrk.replaceWith(buildRouteBreak(row, handlers));
    const hotBtn = rEl.children[5];
    if (hotBtn) {
      hotBtn.classList.toggle("on", !!row.hot);
      hotBtn.disabled = !!row.hotWhy;
      hotBtn.title = row.hotWhy || "Hot read against a free rusher";
    }
  });
  return true;
}

function buildMotionProtCol(b, handlers) {
  return h(
    "div",
    { class: `hc-col hc-bcol${b.focusCol === 3 ? " focus" : ""}`, "data-bcol": "3", onpointerdown: () => handlers.focusCol(3) },
    h("h4", {}, "4 · Motion & Pro"),
    h(
      "div",
      { class: "hc-bgrp" },
      h("span", { class: "hc-blbl", text: "Motion" }),
      h("div", { class: "hc-opts two hc-motion-grid" }, ...b.motions.map((o, i) =>
        h(
          "button",
          { class: `hc-opt${o.on ? " on" : ""}${o.disabled && o.why ? " has-why" : ""}`, type: "button", disabled: o.disabled, title: o.disabled && o.why ? o.why : o.blurb, onclick: () => handlers.setMotion(o.id) },
          h("span", { class: "n", text: OPTION_KEYS[i] || "" }),
          h("span", { class: "t", text: o.text }),
          o.disabled && o.why ? h("span", { class: "why", text: o.why }) : null
        )
      ))
    ),
    b.motion !== "none"
      ? h(
          "div",
          { class: "hc-bgrp" },
          h("span", { class: "hc-blbl", text: "Motion man" }),
          h(
            "div",
            { class: "hc-pills five hc-motion-men" },
            ...b.motionMen.map((o) =>
              pill(
                {
                  ...o,
                  text: o.short || o.text,
                  why: null,
                  blurb: o.disabled && o.why ? `${o.text} — ${o.why}` : `${o.text}: ${o.blurb}`,
                },
                () => handlers.setMotionRole(o.id)
              )
            )
          )
        )
      : null,
    h(
      "div",
      { class: "hc-bgrp" },
      h("span", { class: "hc-blbl", text: "Protection" }),
      h("div", { class: "hc-opts two hc-prot-grid" }, ...b.protections.map((o) =>
        h(
          "button",
          { class: `hc-opt${o.on ? " on" : ""}${o.disabled && o.why ? " has-why" : ""}`, type: "button", disabled: o.disabled, title: o.disabled && o.why ? o.why : o.x ? `${o.x} protection — ${o.blurb}` : o.blurb, onclick: () => handlers.setProtection(o.id) },
          h("span", { class: "t", text: o.text }),
          o.disabled && o.why ? h("span", { class: "why", text: o.why }) : null
        )
      ))
    )
  );
}

export function renderBuilder(el, m, handlers) {
  el.classList.add("is-build");
  clear(el);
  const b = m.builder;
  el.append(
    h(
      "div",
      { class: `hc-callbar${m.chalkboard ? " chalk" : ""}` },
      modeSwitch("build", m.chalkboard, handlers),
      !m.chalkboard ? h("div", { class: "hc-section" }, h("b", { text: m.section.title }), h("small", { text: m.section.blurb })) : null,
      h("div", { class: "hc-call", "aria-label": "The custom call" }, ...m.tokens.map((t) => h("span", { class: `tok tok-${t.kind}`, text: t.text }))),
      m.chalkboard
        ? h("button", { class: "hc-send", type: "button", disabled: !!m.invalid, title: m.invalid || "Load this call into the huddle", onclick: handlers.exitChalkboard }, "Use in huddle", kbd("Enter"))
        : h("button", { class: "hc-send", type: "button", disabled: !!m.invalid, title: m.invalid || null, onclick: handlers.send }, "Send it in", kbd("Enter"))
    ),
    savedStrip(
      m.saved,
      { canSaveToEmpty: !m.invalid, manageSaved: true, showSaveBtn: true, chalkboard: m.chalkboard, canChalkboard: m.canChalkboard, chalkWhy: m.sitActions && m.sitActions.twoPt ? "2-pt try" : null, invalid: m.invalid, editingSlot: m.editingSlot, pickSaveSlot: !!m.pickSaveSlot, canResumeDraft: !!m.canResumeDraft },
      handlers
    ),
    h(
      "div",
      { class: "hc-build-grid" },
      buildAlignmentCol(b, handlers),
      buildDesignCol(b, handlers),
      buildRoutesCol(b, handlers),
      buildMotionProtCol(b, handlers)
    ),
    footerBar(m, handlers)
  );
}

function tendencyRow(r) {
  return h("div", { class: "hc-row" }, h("span", { text: r.label }), h("div", { class: `track${r.n ? "" : " none"}` }, r.n ? h("i", { style: { width: pct(r.rate) } }) : null), h("em", { text: r.n ? `${r.runs}/${r.n}` : "–" }));
}

export function renderScout(el, m) {
  clear(el);
  const runPct = Math.round(m.pRun * 100);
  const passPct = 100 - runPct;
  el.append(
    m.situation
      ? h(
          "section",
          { class: "hc-sit-scout" },
          h(
            "div",
            { class: "hc-sit-scout-head" },
            h("strong", { text: m.situation.title }),
            h("span", { class: `hc-sit-pill cat-${m.situation.category}`, text: m.situation.needLabel })
          ),
          h("div", { class: "hc-sit-scout-meta", text: `Possession ${m.situation.possession} · TO ${m.situation.offense} ${m.situation.timeouts} – ${m.situation.oppTimeouts} ${m.situation.defense}` })
        )
      : "",
    h(
      "section",
      {},
      h("h3", { text: "Their answer" }),
      h("div", { class: "hc-answer" }, m.answer, h("small", { text: `to your ${m.personnel} personnel` })),
      h("div", { class: "hc-split", title: "What their coordinator expects from this look" }, h("span", { class: "r", text: `Run ${runPct}%` }), h("div", { class: "track" }, h("i", { style: { width: `${runPct}%` } })), h("span", { class: "p", text: `Pass ${passPct}%` })),
      h("p", { class: "hc-note", text: m.note })
    ),
    h(
      "section",
      {},
      h("h3", { text: "Your tendencies (run / plays)" }),
      h("div", { class: "hc-rows" }, ...[...m.scout.downs, ...m.scout.groups, ...m.scout.aligns].map(tendencyRow)),
      m.scout.repeats.length ? h("p", { class: "hc-note", text: `Repeats: ${m.scout.repeats.map((r) => `${r.name} ×${r.n}`).join(", ")}` }) : null
    ),
    m.seen.length ? h("section", {}, h("h3", { text: "What they've shown" }), h("ul", { class: "hc-seen" }, ...m.seen.map((s) => h("li", {}, h("b", { text: s.vs }), ` ${s.text}`)))) : ""
  );
}

export function supportingNotes(fb) {
  const decPart = fb.decider ? fb.decider.part : "";
  const alertText = (fb.alerts || []).map((a) => a.text.toLowerCase()).join(" ");
  const isDuplicate = (text) => {
    const t = text.toLowerCase().replace(/^on this snap:\s*/, "");
    // Skip bullets that restate the Built-for pill, replay percentage, Decider, or visible alerts.
    if (/drawn up for|is a look .* beats|it won \d+% of the replays|^over \d+ (replays|tries):/i.test(t)) return true;
    if (decPart === "BOX" && (/outnumbered up front|you had the numbers|he was playing (run|pass)|^even box \(|run-side blocking leverage/.test(t))) return true;
    if (decPart === "PROTECTION" && (/one came free|blockers picked it up|lost a one-on-one|held up against .* rushers/.test(t))) return true;
    if (/nobody bit on the fake/.test(t) && /nobody bought the fake/.test(alertText)) return true;
    if (/is gassed/.test(t) && /gassed/.test(alertText)) return true;
    if (/seen .* already/.test(t) && /has seen/.test(alertText)) return true;
    return false;
  };
  const list = fb.reasons.filter((r) => !isDuplicate(r.text));
  if (fb.motion && fb.motion.countNote && !list.some((r) => r.text === fb.motion.countNote)) {
    list.unshift({ tone: "info", text: fb.motion.countNote });
  }
  if (fb.motion && !fb.motion.inAlerts && !list.some((r) => r.text === fb.motion.text)) {
    list.unshift({ tone: "info", text: fb.motion.text });
  }
  return list.slice(0, 3);
}

export function renderResult(el, fb, info, onNext) {
  clear(el);
  const g = fb.grade;
  const defLine = `${fb.defense.personnel} · ${fb.defense.coverage}${fb.defense.rushers ? ` · ${fb.defense.rushers} rushed` : ""}`;
  const notes = supportingNotes(fb);
  const alerts = fb.alerts || [];
  const alertTxt = alerts.map((a) => a.text.toLowerCase()).join(" ");
  const defWhy = fb.defense.why
    .filter((w) => !(/backed his safeties off/i.test(w) && /safeties backed off/.test(alertTxt)) && !(/nobody bought the fake/i.test(w) && /nobody bought the fake/.test(alertTxt)))
    .slice(0, 2);
  const norm = (s) => String(s || "").toLowerCase().replace(/2-?point/g, "2pt").replace(/turned it over on downs/g, "turnover on downs").replace(/[^a-z0-9]+/g, "");
  const hNorm = norm(fb.headline.text);
  const nNorm = norm(info.next);
  const showNext = !!(!fb.twoPt && info.next && nNorm && hNorm !== nNorm && !hNorm.includes(nNorm));
  const oddsLine = fb.pending
    ? `Grading ${g.n} ${fb.twoPt ? "tries" : "replays"}…`
    : fb.twoPt
      ? `${pct(g.success)} converted (${g.n}×)`
      : `${pct(g.success)} success · ${g.yards >= 0 ? "+" : ""}${g.yards.toFixed(1)} yd/play (${g.n}×)`;
  el.append(
    fb.call
      ? h(
          "div",
          { class: "hc-matchup" },
          h(
            "div",
            { class: "hc-match-call" },
            h("span", { class: "hc-match-lbl", text: "Your call" }),
            h("span", { class: "hc-match-text", text: fb.call.text }),
            fb.call.custom ? h("span", { class: "hc-badge built", text: "Built" }) : null,
            fb.call.tempo ? h("span", { class: "hc-badge tempo", text: fb.call.tempo }) : null
          ),
          h("span", { class: "hc-match-vs", text: "vs" }),
          h(
            "div",
            { class: "hc-match-def" },
            h("span", { class: "hc-match-lbl", text: "Their look" }),
            h("span", { class: "hc-match-text", text: defLine }),
            fb.defense.disguised ? h("span", { class: "hc-badge disg", text: "Disguised" }) : null
          )
        )
      : null,
    h(
      "div",
      { class: "hc-res-main" },
      h("div", { class: "hc-head" }, h("strong", { class: fb.headline.tone, text: fb.headline.text }), showNext ? h("span", { text: info.next }) : null),
      h(
        "div",
        { class: "hc-verdict" },
        h("span", { class: `hc-grade${fb.pending ? "" : ` g-${fb.letter}`}`, title: "The call's grade against this defense", text: fb.letter }),
        h("span", { class: "hc-verdict-text", text: fb.verdict }),
        h("span", { class: "hc-odds", text: oddsLine })
      ),
      fb.built
        ? h(
            "div",
            { class: `hc-built st-${fb.built.status}` },
            h("span", { class: "hc-built-tag", text: fb.built.badge }),
            h("span", { class: "hc-built-line", text: fb.built.line })
          )
        : null,
      fb.decider
        ? h(
            "div",
            { class: `hc-decider t-${fb.decider.tone}` },
            h(
              "div",
              { class: "hc-dec-top" },
              h("span", { class: "hc-dec-part", text: fb.decider.part }),
              h("strong", { text: fb.decider.headline })
            ),
            fb.decider.detail ? h("p", { class: "hc-dec-detail", text: fb.decider.detail }) : null
          )
        : null,
      alerts.length
        ? h(
            "div",
            { class: "hc-alerts" },
            ...alerts.map((a) => h("div", { class: `hc-alert t-${a.tone}` }, h("span", { class: "hc-alert-tag", text: a.tag }), h("span", { text: a.text })))
          )
        : null,
      notes.length
        ? h(
            "details",
            { class: "hc-more" },
            h("summary", {}, notes.length === 1 ? "Snap note (1)" : `Snap notes (${notes.length})`, kbd("N")),
            h("ul", { class: "hc-why" }, ...notes.map((r) => h("li", { class: r.tone, text: r.text })))
          )
        : null
    ),
    h(
      "div",
      { class: "hc-res-side" },
      h("h3", { text: "What they were in" }),
      h("p", { class: "hc-def-blurb", text: fb.defense.blurb }),
      ...defWhy.map((w) => h("p", { class: "hc-note", text: w })),
      fb.counter && fb.counter.show
        ? h(
            "div",
            { class: `hc-counter${fb.counter.strong ? " strong" : ""}` },
            h("span", { class: "hc-counter-lbl", text: fb.counter.label }),
            h("p", { text: fb.counter.text })
          )
        : null,
      h("div", { class: "hc-next" }, h("span", { text: info.clock }), h("button", { class: "btn primary", type: "button", onclick: onNext }, info.button, kbd("Enter")))
    )
  );
}

// ---------------------------------------------------------------- overlays

export function pickCard(current, onPick, onCancel = null, onSituations = null) {
  const bar = (label, v) => h("div", { class: "pb-bar" }, h("span", { text: label }), h("i", {}, h("b", { style: { width: pct(v) } })), h("em", { text: pct(v) }));
  return h(
    "div",
    { class: "modal hc" },
    h("p", { class: "hc-kicker", text: "HC1" }),
    h("h1", { text: "Pick your playbook" }),
    h("p", { class: "lede", text: "You are the head coach. Each book has its own plays, formations and call language — and you can draw up custom calls from scratch on any snap." }),
    h(
      "div",
      { class: "pb-cards", role: "radiogroup", "aria-label": "Playbook" },
      ...PLAYBOOK_ORDER.map((id, i) => {
        const b = PLAYBOOKS[id];
        return h(
          "button",
          { class: `pb-card${current === id ? " on" : ""}`, type: "button", role: "radio", "aria-checked": String(current === id), vars: { "--pb1": b.colors.primary, "--pb2": b.colors.secondary }, onclick: () => onPick(id) },
          kbd(String(i + 1)),
          h("strong", { text: b.displayName }),
          h("small", { text: b.identity }),
          bar("Under center", b.tendencies.underCenter),
          bar("Play-action", b.tendencies.playAction),
          bar("Motion", b.tendencies.motion)
        );
      })
    ),
    onCancel || onSituations
      ? h(
          "div",
          { class: "cta" },
          onSituations ? h("button", { class: "btn", type: "button", onclick: onSituations }, "Situations · 30 NFL games") : null,
          onCancel ? h("button", { class: "btn", type: "button", onclick: onCancel }, "Cancel", kbd("Esc")) : null
        )
      : null
  );
}

const KEY_ROWS = [
  [["B"], "Switch between the Play Sheet and Draw Up in the huddle"],
  [["D"], "Open the no-clock Chalkboard (before the game, between drives, or after a timeout)"],
  [["N"], "Save your drawn-up call to a one-key slot"],
  [["Z", "X", "A", "G", "H"], "One-key recall of a saved custom call during a drive"],
  [["Q", "W", "E", "R", "T"], "Drop in a full call from the sheet's section for this situation"],
  [["←", "→"], "Move between columns"],
  [["↑", "↓"], "Change the pick in a column (or press its number; [ ] step depth, I flips break, U/J moves read)"],
  [["F"], "Flip the formation's strength"],
  [["C"], "Clock tempo: huddle, hurry-up, or milk it"],
  [["S"], "Substitutions: arrows pick the slot and the man"],
  [["O"], "Timeout (stops the clock, unlocks hurry-up substitutions, and unlocks the Chalkboard — press D); Onside kick after a score in Situations"],
  [["P", "K"], "Punt (4th down) or kick a field goal (4th down in Daily; any down inside 68 yd in Situations)"],
  [["Y", "L"], "Situations: Spike to stop a running clock (Y), or Kneel down when tied/ahead (L); 1 PAT / 2 Go for 2 after a TD"],
  [["Enter"], "Send the call in; skip ahead once the play starts (or click Skip ahead)"],
  [["V"], "Broadcast or all-22 camera"],
];

export function helpCard(onClose, credits = []) {
  return h(
    "div",
    { class: "modal hc" },
    h("p", { class: "hc-kicker", text: "How it works" }),
    h("h1", { text: "Call from the sheet — or draw it up" }),
    h("p", { class: "lede", text: "Use your play sheet or press B to draw up your own alignment, concept, routes, depths, break sides, motion and protection. Use D whenever the clock is stopped to draw and save calls to Z–H with no clock running." }),
    h("dl", { class: "hc-keysheet" }, ...KEY_ROWS.flatMap(([keys, text]) => [h("dt", {}, kbd(...keys)), h("dd", { text })])),
    credits.length
      ? h("div", { class: "hc-credits" }, ...credits.map((line) => h("p", { text: line })))
      : null,
    h("div", { class: "cta" }, h("button", { class: "btn primary", type: "button", onclick: onClose }, "Got it", kbd("Enter")))
  );
}

export function driveCard(game, sc, bookName, onGo, onChalkboard) {
  return h(
    "div",
    { class: "modal hc" },
    h("p", { class: "hc-kicker", text: `Drive ${game.index + 1} of ${game.total} · ${bookName}` }),
    h("h1", { text: sc.name }),
    h("p", { class: "lede", text: sc.goal }),
    h("ul", { class: "hc-list" }, h("li", {}, "Score", h("span", { text: `You ${game.us}, them ${game.them}` })), h("li", {}, "Ball on", h("span", { text: `${spotText(sc.los)}, Q${sc.quarter} ${clockText(sc.clock)}, ${sc.timeouts} timeouts` }))),
    h(
      "div",
      { class: "cta" },
      h("button", { class: "btn primary", type: "button", onclick: onGo }, "Open the play sheet", kbd("Enter")),
      onChalkboard ? h("button", { class: "btn", type: "button", onclick: onChalkboard }, "Draw up calls (no clock)", kbd("D")) : null
    )
  );
}

const ENDS = { td: "Touchdown", fg: "Field goal", fgMiss: "Missed field goal", punt: "Punt", downs: "Turnover on downs", int: "Interception", fumble: "Fumble", clock: "Out of time", safety: "Safety" };

export function driveEndCard(game, drive, answer, onGo, onChalkboard) {
  const yards = Math.round(drive.los - drive.startLos);
  const used = drive.startClock - drive.clock;
  return h(
    "div",
    { class: "modal hc" },
    h("p", { class: "hc-kicker", text: drive.name }),
    h("h1", { text: ENDS[drive.over.kind] || "Drive over" }),
    h("p", { class: "lede", text: `${drive.over.note} ${drive.plays.length} ${drive.plays.length === 1 ? "play" : "plays"}, ${yards} yards${used > 0 ? `, ${clockText(used)} off the clock` : ""}.` }),
    h("div", { class: "hc-score" }, String(game.us), h("small", { text: "you" }), String(game.them), h("small", { text: "them" })),
    answer.theirs ? h("p", { class: "hc-note", text: answer.final ? `They drove for ${answer.theirs === 3 ? "a field goal" : "a touchdown"} with the time you left them.` : `They answered with ${answer.theirs === 3 ? "a field goal" : "a touchdown"}.` }) : answer.final ? null : h("p", { class: "hc-note", text: "Your defense got the ball back." }),
    h(
      "div",
      { class: "cta" },
      h("button", { class: "btn primary", type: "button", onclick: onGo }, game.over ? "Final" : "Next drive", kbd("Enter")),
      !game.over && onChalkboard ? h("button", { class: "btn", type: "button", onclick: onChalkboard }, "Chalkboard (no clock)", kbd("D")) : null
    )
  );
}

export function gameEndCard(game, stats, handlers) {
  const title = game.result === "win" ? "You win" : game.result === "loss" ? "You lose" : "It ends tied";
  return h(
    "div",
    { class: "modal hc" },
    h("p", { class: "hc-kicker", text: "Final" }),
    h("h1", { text: title }),
    h("div", { class: "hc-score" }, String(game.us), h("small", { text: "you" }), String(game.them), h("small", { text: "them" })),
    h(
      "ul",
      { class: "hc-list" },
      ...game.drives.map((d) => {
        const yds = Math.round(d.endLos - d.startLos);
        return h("li", {}, d.name, h("span", { text: `${ENDS[d.over.kind] || d.over.kind} · ${d.plays.length} ${d.plays.length === 1 ? "play" : "plays"}, ${yds} ${Math.abs(yds) === 1 ? "yard" : "yards"}` }));
      }),
      h("li", {}, "Your calls", h("span", { text: `${stats.plays} ${stats.plays === 1 ? "play" : "plays"}, ${stats.runs} ${stats.runs === 1 ? "run" : "runs"}, ${pct(stats.success)} success, call grades ${stats.grades}` }))
    ),
    h("div", { class: "cta" }, h("button", { class: "btn primary", type: "button", onclick: handlers.again }, "Play another game", kbd("Enter")), h("button", { class: "btn", type: "button", onclick: handlers.book }, "Change playbook"))
  );
}

export function menuCard(bookName, handlers, lookEl = null) {
  return h(
    "div",
    { class: "modal hc" },
    h("p", { class: "hc-kicker", text: bookName }),
    h("h1", { text: "Menu" }),
    lookEl ? h("div", { class: "hc-look-row" }, lookEl) : null,
    h(
      "div",
      { class: "cta" },
      h("button", { class: "btn primary", type: "button", onclick: handlers.resume }, "Back to the game", kbd("Esc")),
      handlers.situations ? h("button", { class: "btn", type: "button", onclick: handlers.situations }, "Situations · 30 NFL games") : null,
      handlers.daily ? h("button", { class: "btn", type: "button", onclick: handlers.daily }, "Today's 4-drive game") : null,
      h("button", { class: "btn", type: "button", onclick: handlers.restart }, handlers.restartLabel || "Start the game over"),
      h("button", { class: "btn", type: "button", onclick: handlers.book }, "Change playbook"),
      h("button", { class: "btn", type: "button", onclick: handlers.help }, "How it works")
    )
  );
}
