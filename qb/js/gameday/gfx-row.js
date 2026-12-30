// Keeps the Graphics row of QB1's settings sheet in step with the picture
// while the sheet is open. main.js draws the row once, under the Look row,
// when it opens the sheet. From there this marks the choice in use, shows
// or clears the note under it, takes the row away in 2D and puts it back
// with 3D. The row's own buttons stay, so keyboard focus and the sheet's
// scroll position hold. It stops when the sheet leaves the page.
//
//   ask.sheet    the open sheet
//   ask.choice   tv.choice(), which draws a row
//   ask.resized  called when the sheet's height may have changed
//   ask.closed   called once the sheet is gone
//   host         the switch (gfx-switch.js): setting(), watch(fn)

let live = null; // the one sheet followed

const kids = (el) => [...el.children];
const has = (el, name) => !!el && el.classList.contains(name);
const labelOf = (el) => (has(el, "tv-choice") && el.children[0] ? el.children[0].textContent : null);
const radios = (row) => kids(row.children[1]).map((l) => l.children[0]);
const focusOn = (el) => el && el.focus({ preventScroll: true });

// Follows `host` in the sheet of `ask`, taking the sheet up the first time.
export function followRow(ask, host) {
  if (live && live.ask !== ask) live.stop();
  if (!ask.sheet || !ask.sheet.isConnected) return ask.closed();
  live ||= createRow(ask);
  if (live) live.join(host);
  else ask.closed();
}

function createRow(ask) {
  const { sheet } = ask;
  const look = kids(sheet).find((el) => labelOf(el) === "Look");
  if (!look) return null;
  const doc = sheet.ownerDocument;
  let host = null, unwatch = null, now = null, due = false, over = false;
  let row = null, note = null;

  // The row main.js drew, if there was one.
  const all = kids(sheet), at = all.indexOf(look);
  if (labelOf(all[at + 1]) === "Graphics") {
    row = all[at + 1];
    if (has(all[at + 2], "tv-note")) note = all[at + 2];
  }

  const set = (v) => {
    if (now) now.set(v);
    sync();
  };
  const drop = () => {
    if (note) note.remove();
    if (row) row.remove();
    row = note = null;
  };

  function draw(next) {
    const held = row && radios(row).includes(doc.activeElement);
    if (!next) {
      if (!row) return false;
      drop();
      if (held) focusOn(radios(look).find((r) => r.checked) || radios(look)[0]);
      return true;
    }
    let grew = false;
    if (!row) {
      row = ask.choice({ ...next, set });
      look.after(row);
      grew = true;
    }
    for (const r of radios(row)) {
      const on = r.value === next.value;
      if (r.checked !== on) r.checked = on;
      // In a group of radio buttons the focus goes with the choice.
      if (on && held && doc.activeElement !== r) focusOn(r);
    }
    if (!next.note) {
      if (note) {
        note.remove();
        note = null;
        grew = true;
      }
    } else if (!note) {
      note = doc.createElement("p");
      note.className = "tv-note";
      note.textContent = next.note;
      row.after(note);
      grew = true;
    } else if (note.textContent !== next.note) {
      note.textContent = next.note;
      grew = true;
    }
    return grew;
  }

  function sync() {
    due = false;
    if (over) return;
    if (!sheet.isConnected) return stop();
    now = host ? host.setting() : null;
    const top = sheet.scrollTop;
    if (!draw(now)) return;
    if (sheet.scrollTop !== top) sheet.scrollTop = top;
    if (ask.resized) ask.resized();
  }
  // After whatever changed the picture has settled, and before it paints.
  const soon = () => {
    if (due || over) return;
    due = true;
    queueMicrotask(sync);
  };

  const leave = () => {
    if (unwatch) unwatch();
    host = unwatch = null;
  };
  // Every way out of the sheet takes it, or the page it sits on, away.
  const watch = new MutationObserver(() => { if (!sheet.isConnected) stop(); });
  for (let up = sheet.parentNode; up && up !== doc; up = up.parentNode) watch.observe(up, { childList: true });

  function stop() {
    if (over) return;
    over = true;
    leave();
    watch.disconnect();
    now = row = note = null;
    if (live && live.ask === ask) live = null;
    ask.closed();
  }

  return {
    ask,
    stop,
    // `host` is the switch now drawing. It calls back with true when it goes.
    join(h) {
      if (over || h === host) return;
      leave();
      host = h;
      unwatch = h.watch((gone) => {
        if (gone) leave();
        soon();
      });
      sync();
    },
  };
}
