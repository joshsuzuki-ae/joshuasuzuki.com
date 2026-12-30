// Lets the shared clock writer (js/ui/situations-ui.js) write a clock whose
// quarter stands apart (splitClock in hud.js). The writer sees the whole
// line, "Q4 9:55", and the page is touched only when the clock changes.

const WHOLE = /^(Q\d+)( \d+:\d\d)$/;

// What to hand the writer in place of the score bug.
export function clockCell(bug) {
  const el = bug && bug.querySelector("[data-sit-clock]");
  const text = el && el.lastChild;
  const q = text && text.nodeType === 3 ? el.querySelector(".sb-q") : null;
  if (!q || WHOLE.test(text.nodeValue)) return bug;
  const line = {
    nodeType: 3,
    get nodeValue() {
      return q.textContent + text.nodeValue;
    },
    set nodeValue(v) {
      const m = WHOLE.exec(v);
      if (!m) {
        text.nodeValue = v;
        return;
      }
      if (q.textContent !== m[1]) q.textContent = m[1];
      if (text.nodeValue !== m[2]) text.nodeValue = m[2];
    },
  };
  const cell = { classList: el.classList, lastChild: line };
  return { querySelector: (sel) => (sel === "[data-sit-clock]" ? cell : bug.querySelector(sel)) };
}
