// Reading the keyboard the same way on every layout.

const NAMED = { " ": "Space", Spacebar: "Space", Esc: "Escape", Left: "ArrowLeft", Right: "ArrowRight", Up: "ArrowUp", Down: "ArrowDown" };

// The physical key, or the one its character names where the browser gives
// no code (some remote desktops and on-screen keyboards).
export function keyCode(ev) {
  let code = ev.code && ev.code !== "Unidentified" ? ev.code : "";
  if (!code) {
    const key = ev.key || "";
    if (/^[a-z]$/i.test(key)) code = `Key${key.toUpperCase()}`;
    else if (/^\d$/.test(key)) code = `Digit${key}`;
    else code = NAMED[key] || key;
  }
  return code.replace(/^Numpad(\d)$/, "Digit$1").replace(/^NumpadEnter$/, "Enter");
}

// The key that throws to the receiver with that letter. Where Z and Y trade
// places, as on a German keyboard, the printed letter counts.
export function throwCode(code, key) {
  const letter = typeof key === "string" ? key.toUpperCase() : "";
  if ((code === "KeyY" && letter === "Z") || (code === "KeyZ" && letter === "Y")) return `Key${letter}`;
  return code;
}

// Whether a focused control should take Enter itself.
export function ownsEnter(el) {
  if (!el || !el.closest || el === el.ownerDocument?.body) return false;
  if (el.hasAttribute && el.hasAttribute("data-all22-range")) return false;
  return !!el.closest("button, a[href], summary, select, textarea, input, [role='button'], [contenteditable='true']");
}
