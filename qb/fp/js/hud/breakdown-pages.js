// How the breakdown's sections are dealt into pages. Pure.

const FRONT = new Set(["screen", "decision", "timing", "notes", "reads"]);

// Roughly how many lines of text a column beside the table takes.
const lines = (t) => (t ? Math.ceil(t.length / 44) : 0);
function tall(x) {
  const rows = Math.ceil((x.stats || []).length / 3);
  return 1.5 + rows * 2 + lines(x.why) + lines(x.basis) + (x.eyes ? lines(x.eyes.text) + 1 : 0) + (x.answer ? 1 + x.answer.rows.length * 1.5 + x.answer.notes.reduce((n, t) => n + lines(t), 0) : 0) + (x.notes || []).reduce((n, t) => n + lines(t), 0);
}

// [{ id, label, lead: [sections], side: [sections] }]
// The first page holds the decision and timing beside the table of reads;
// the second the coverage and the protection. Without a table everything
// shares one page.
export function pagesOf(sections) {
  const front = sections.filter((x) => FRONT.has(x.id) && x.id !== "reads");
  const reads = sections.find((x) => x.id === "reads") || null;
  // Coverage leads its page even when protection came first.
  const back = sections.filter((x) => !FRONT.has(x.id)).sort((a, b) => (b.id === "defense") - (a.id === "defense"));
  const defense = back.find((x) => x.id === "defense");
  const prot = back.find((x) => x.id === "protection");
  // A protection miss is part of the decision: its fix shows up front,
  // unless the calls over the table already give it.
  const advice = prot ? (prot.urgent ? prot.notes : prot.advice) || [] : [];
  const fix = advice.filter((n) => !(reads && reads.calls && / before the snap to buy time\.$/.test(n)));
  // A pocket that held earns no praise over the cost of holding it.
  const verdict = prot && prot.verdict && (prot.urgent || prot.verdict.tone !== "good") ? prot.verdict : null;
  const alert = fix.length ? { id: "alert", title: prot.title, verdict, stats: [], notes: fix } : null;
  if (!reads) {
    if (!front.length) return [{ id: "defense", label: "Defense", lead: back.slice(0, 1), side: back.slice(1) }];
    return [{ id: "read", label: "Your play", lead: front, side: back }];
  }
  // It goes in whichever column keeps the page lower.
  const sum = (xs) => xs.reduce((n, x) => n + tall(x), 0);
  const left = sum(front);
  const right = 1 + reads.rows.length * 1.5 + (reads.under || reads.calls ? 1 : 0) + (reads.notes || []).length;
  const below = !!alert && reads.hasOdds && front.length > 0 && right + tall(alert) * 0.7 < left + tall(alert) - 1;
  const pages = [{ id: "read", label: "Reads", lead: alert && !below ? [...front, alert] : front, side: below ? [reads, alert] : [reads] }];
  if (back.length) {
    const flag = prot && prot.verdict && prot.verdict.tone === "bad" ? "bad" : (defense && defense.disguised) || advice.length ? "warn" : "";
    pages.push({ id: "defense", label: "Defense", name: defense ? defense.name : "", flag, lead: back.slice(0, 1), side: back.slice(1) });
  }
  return pages;
}

// The page a key moves to, or -1.
export function pageFor(code, at, count) {
  if (count < 2) return -1;
  if (code === "KeyE") return (at + 1) % count;
  if (code === "KeyQ") return (at + count - 1) % count;
  return -1;
}
