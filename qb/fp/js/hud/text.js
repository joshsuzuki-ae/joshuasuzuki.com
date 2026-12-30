// Writes an element's text. Replacing a text node makes the browser check
// every `:has()` rule over the stage and the body and restyle much of the
// page, so a lone text node is rewritten in place.

// The HUD's layout and the guide watch these elements' children come and go.
const watched = (el) => {
  const up = el.parentNode;
  return !!up && typeof up.hasAttribute === "function" && (up.hasAttribute("data-stage") || el.hasAttribute("data-actions") || el.hasAttribute("data-stage"));
};

export function putText(el, t) {
  const node = el.firstChild;
  if (node && node.nodeType === 3 && node.nextSibling === null && typeof node.data === "string" && node.data !== "" && t !== null && t !== undefined && !watched(el)) {
    const next = String(t);
    if (next !== "") {
      if (node.data !== next) node.data = next;
      return;
    }
  }
  el.textContent = t;
}

export function setText(el, t) {
  if (el.textContent !== t) putText(el, t);
}
