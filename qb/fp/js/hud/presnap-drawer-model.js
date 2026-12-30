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

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Who max protect keeps in, in the fewest words: "2 backs, 1 TE".
function keptWords(men) {
  const ends = men.filter((p) => p.pos === "TE").length;
  const backs = men.length - ends;
  return [backs ? plural(backs, "back", "backs") : "", ends ? plural(ends, "TE", "TEs") : ""].filter(Boolean).join(", ");
}

// How the Mike numbers sit in a grid: as few rows as `most` a row allows,
// the rows evened out.
export function mikeGrid(n, most) {
  if (n <= 0) return { cols: 1, rows: 0 };
  const rows = Math.ceil(n / Math.max(1, most));
  return { cols: Math.ceil(n / rows), rows };
}

// The most Mike numbers one row holds in each shape of the drawer.
export const MIKE_ROW = { wide: 9, short: 4, narrow: 7 };

// Everything the Adjust drawer shows. `brief` is the line beside a group,
// `note` the longer one a pointer or a screen reader gets.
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
  const kept = keptWords(extra);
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
    note: s.audibled ? "Used this snap" : !audibles ? "None for this play" : late ? "Late: may bust route" : audibles === 1 ? "1 play to pick" : `Pick from ${audibles} plays`,
    tip: s.audibled ? "One audible a snap, and you've used it." : !audibles ? "No audibles for this play." : late ? "Under 3 seconds left: a receiver may run the wrong route." : `Open ${plural(audibles, "play", "plays")} to check to. One audible a snap.`,
    off: !!s.audibled || !audibles,
    warn: !s.audibled && !!audibles && late,
  };
  // The play itself stays in the coach's call: the drawer says where to find it.
  const killOff = !!s.killed || !!s.headsetCut || !s.killConcept;
  const inCall = Array.isArray(s.call) && s.call.some((t) => t && t.kind === "kill");
  const kill = {
    id: "kill",
    title: "Kill",
    word: word === "Kill" ? "" : word,
    key: "K",
    cost: costText(COST.kill),
    note: s.killed ? "On the second play" : s.headsetCut ? "Lost when radio cut" : !s.killConcept ? "No second play" : late ? "Late: may bust route" : "Coach's second play",
    tip: s.killed
      ? "Already killed to the second play."
      : s.headsetCut
        ? "The radio cut out: no kill call now."
        : !s.killConcept
          ? "The coach called no second play."
          : late
            ? "Under 3 seconds left: a receiver may run the old route."
            : `Say “${word}, ${word.toLowerCase()}” to switch to the second play in the coach's call, once a snap.${inCall ? " Hear call replays it." : ""}`,
    off: killOff,
    warn: !killOff && late,
  };
  const hard = {
    id: "hardCount",
    title: "Hard count",
    key: "H",
    cost: costText(COST.hardCount),
    note: s.silent ? "Silent on the road" : s.hardCounts ? "No effect again" : "May draw a flinch",
    tip: s.silent ? "Silent count on the road: no hard counts." : s.hardCounts ? "Only the first hard count can fool them. Another just costs clock." : "A fake snap count. The first one may make the defense flinch and show its hand.",
    off: !!s.silent,
    spent: !s.silent && s.hardCounts > 0,
  };
  const dummy = {
    id: "dummy",
    title: "Dummy call",
    key: "D",
    cost: costText(COST.dummy),
    note: s.dummies ? "Weaker now" : "May draw a reset",
    tip: s.dummies ? "Another fake audible is less likely to work, and in a loud stadium your own man may mishear it." : "A fake audible that may make the defense reset into its real look. In a loud stadium your own man may mishear it.",
    off: false,
    spent: s.dummies > 0,
  };

  return {
    by: c.by === "you" ? "Your call" : "Center's call",
    mine: c.by === "you",
    mike: {
      num: c.mike,
      key: "M",
      note: cands.length ? "Line blocks him and slides his way" : "No one to point out",
      brief: cands.length ? "Line blocks him" : "No one to pick",
      men: cands.map((d) => ({ id: d.id, num: numOf(d), on: d.id === s.mikeId })),
    },
    slide: {
      left: sum.left,
      back: backBlocks,
      note: backBlocks ? `Line goes ${way}, back picks up ${other}` : `Line goes ${way}`,
      brief: backBlocks ? `Back goes ${other}` : `Line goes ${way}`,
      options: [
        { id: "left", value: -1, title: "Lion", key: "Q", on: sum.left, name: "Slide Lion, left" },
        { id: "right", value: 1, title: "Ram", key: "E", on: !sum.left, name: "Slide Ram, right" },
      ],
    },
    protect: {
      max: sum.max,
      key: "P",
      off: !extra.length,
      kept: extra.length,
      note: !extra.length ? "No backs or tight ends" : sum.max ? `Max: ${kept} blocking` : `Max keeps in ${kept}`,
      brief: !extra.length ? "No extra blockers" : sum.max ? `${extra.length} kept in` : `Max keeps ${extra.length} in`,
      options: [
        { id: "base", value: false, title: "Base", on: !sum.max, name: "Base protect" },
        { id: "max", value: true, title: "Max", on: sum.max, name: "Max protect" },
      ],
    },
    calls: [audible, kill],
    cadence: [hard, dummy],
  };
}

// The widths the drawer is built for.
export const DRAWER_W = { wide: 672, short: 820, narrow: 420 };
