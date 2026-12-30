// Carries a tag across the field. Moving a tag itself makes the browser
// restyle it and everything in it; moving a bare box around it doesn't.

// How high a tag stands over the others, as hud-tags.css stacks them.
export function liftOf(cls) {
  const c = ` ${cls} `;
  if (c.includes(" fp-target ") && (c.includes(" on ") || c.includes(" holding "))) return "2";
  if (c.includes(" fp-pill ") && c.includes(" hold ")) return "3";
  return "";
}

// Puts `e` in `root` inside a carrier and returns the carrier. With `watch`
// the carrier keeps the height of the tag's classes, whoever sets them.
export function carry(root, e, watch = false) {
  const box = document.createElement("div");
  box.className = "fp-tag-carry";
  box.append(e);
  root.append(box);
  if (watch && typeof MutationObserver === "function") {
    let z = "";
    new MutationObserver(() => {
      const now = liftOf(e.className);
      if (now === z) return;
      z = now;
      box.style.zIndex = now;
    }).observe(e, { attributes: true, attributeFilter: ["class"] });
  }
  return box;
}
