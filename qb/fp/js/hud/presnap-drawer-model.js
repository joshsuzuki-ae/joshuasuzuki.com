// What the Adjust drawer says.
import { mikeCandidates } from "../../../js/sim/engine.js";
import { killWord } from "../../../js/sim/audible-codes.js";
import { CONCEPTS } from "../../../js/sim/offense.js";
import { protectionCalls } from "../line.js";
import { COST, costText, numOf, keepsIn } from "./presnap-shared.js";

// The protection in force, in a few characters for the Adjust button.
export function protectionSummary(s) {
  const c = protectionCalls(s);
  const left = c.slide < 0;
  const max = !!s.maxProtect;
  const way = left ? "Slide left" : "Slide right";
  const parts = [c.mike ? `Mike ${c.mike}` : "", way, max ? "Max" : ""].filter(Boolean);
  // A phone has room for two of the three.
  const brief = max ? [c.mike ? `Mike ${c.mike}` : way, "Max"].join(" · ") : parts.join(" · ");
  return {
    mike: c.mike,
    left,
    word: c.word,
    max,
    mine: c.by === "you" || max,
    text: parts.join(" · "),
    brief,
    spoken: [c.mike ? `Mike ${c.mike}` : "", `slide ${left ? "left" : "right"}`, max ? "max protect" : "base protection"].filter(Boolean).join(", "),
  };
}

// Everything the Adjust drawer shows.
export function drawerModel(s) {
  const c = protectionCalls(s);
  const sum = protectionSummary(s);
  const cands = mikeCandidates(s).slice();
  const cur = s.byId[s.mikeId];
  if (cur && !cands.includes(cur)) {
    cands.push(cur);
    cands.sort((a, b) => a.x - b.x);
  }
  const extra = s.offense.filter(keepsIn);
  const backBlocks = s.offense.some((p) => (p.pos === "RB" || p.pos === "FB") && (p.routeKey === "block" || p.routeKey === "checkdown"));
  const way = sum.left ? "left" : "right";
  const other = sum.left ? "right" : "left";
  const word = killWord(s.book && s.book.id);
  const audibles = (s.audibles || []).filter((k) => CONCEPTS[k]).length;
  const late = s.playClock < 3;

  const audible = {
    id: "audible",
    title: "Audible",
    key: "A",
    cost: costText(COST.audible),
    note: s.audibled ? "Used on this play" : !audibles ? "None for this play" : late ? "Late: risky call" : "Pick another play",
    off: !!s.audibled || !audibles,
    warn: !s.audibled && !!audibles && late,
  };
  const killOff = !!s.killed || !!s.headsetCut || !s.killConcept;
  const kill = {
    id: "kill",
    title: "Kill",
    word: word === "Kill" ? "" : word,
    key: "K",
    cost: costText(COST.kill),
    note: s.killed ? "Backup play is on" : s.headsetCut ? "Lost when radio cut" : !s.killConcept ? "No backup play" : late ? "Late: risky call" : "Go to backup play",
    off: killOff,
    warn: !killOff && late,
  };
  const hard = {
    id: "hardCount",
    title: "Hard count",
    key: "H",
    cost: costText(COST.hardCount),
    note: s.silent ? "Silent on the road" : s.hardCounts ? "Used: no effect now" : "Draw them offside",
    off: !!s.silent,
    spent: !s.silent && s.hardCounts > 0,
  };
  const dummy = {
    id: "dummy",
    title: "Dummy call",
    key: "D",
    cost: costText(COST.dummy),
    note: s.dummies ? "Used: weaker now" : "Bait with fake call",
    off: false,
    spent: s.dummies > 0,
  };

  return {
    by: c.by === "you" ? "Your call" : "Center's call",
    mine: c.by === "you",
    mike: {
      num: c.mike,
      key: "M",
      note: cands.length ? "Extra man your line blocks" : "No one to point out",
      brief: cands.length ? "Extra man to block" : "No one to point out",
      men: cands.map((d) => ({ id: d.id, num: numOf(d), on: d.id === s.mikeId })),
    },
    slide: {
      left: sum.left,
      note: backBlocks ? `Line goes ${way}, back picks up ${other}` : `Line goes ${way}`,
      brief: backBlocks ? `Line ${way}, back ${other}` : `Line goes ${way}`,
      options: [
        { id: "left", value: -1, title: "Lion", sub: "Left", key: "Q", on: sum.left, name: "Slide Lion, left" },
        { id: "right", value: 1, title: "Ram", sub: "Right", key: "E", on: !sum.left, name: "Slide Ram, right" },
      ],
    },
    protect: {
      max: sum.max,
      key: "P",
      off: !extra.length,
      note: !extra.length ? "No backs or tight ends" : sum.max ? "Backs and tight ends block" : "As the play was called",
      brief: !extra.length ? "No extra blockers" : sum.max ? "All stay in" : "As called",
      options: [
        { id: "base", value: false, title: "Base", sub: "Standard", on: !sum.max, name: "Base protect" },
        { id: "max", value: true, title: "Max", sub: "Extra blockers", on: sum.max, name: "Max protect" },
      ],
    },
    calls: [audible, kill],
    cadence: [hard, dummy],
  };
}


// The widths the drawer is built for.
export const DRAWER_W = { wide: 680, short: 820, narrow: 420 };
