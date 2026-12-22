// The list of plays and everything done to a whole play: opening, saving by
// itself, undoing, naming, deleting, and passing one in or out as text.
import { clonePlay, createBlankPlay, parsePlay, serializePlay, starterPlays } from "../sim/schema.js";
import { snapPlay } from "./grid.js";
import { uniqueName } from "./library.js";
import { $, $$, app, setHidden, setText, setValue } from "./state.js";

const UNDO_MS = 20000;
const NOTE_MS = 6000;
const MERGE_MS = 1500;
const RETRY_MS = 300;
const MAX_UNDO = 100;

const WARNINGS = {
  full: "Not saved: this browser is out of storage space. Delete a play you do not need, or use More, then Export, to keep this one.",
  blocked: "Not saved: this browser is not letting the page keep anything, which is usual in a private window. Use More, then Export, to keep this play.",
};

// Two plays drawn the same, whatever they are called.
const sameDrawing = (a, b) => serializePlay({ ...a, id: "x", name: "x" }) === serializePlay({ ...b, id: "x", name: "x" });

export function wirePlays({ library, show }) {
  const dom = {
    select: $("[data-play-select]"),
    saved: $("[data-saved]"),
    warning: $("[data-save-warning]"),
    undo: $("[data-undo]"),
    reverts: $$("[data-revert]"),
    restore: $("[data-restore-starter]"),
    restoreNote: $("[data-restore-note]"),
    name: $("[data-play-name]"),
    menuButton: $("[data-menu-open]"),
    menu: $("[data-menu]"),
    rename: $("[data-rename-play]"),
    remove: $("[data-delete-play]"),
    toast: $("[data-toast]"),
    toastText: $("[data-toast-text]"),
    toastAction: $("[data-toast-action]"),
    modal: $("[data-json-modal]"),
    modalTitle: $("[data-json-title]"),
    modalText: $("[data-json-text]"),
    modalStatus: $("[data-json-status]"),
    copy: $("[data-json-copy]"),
    load: $("[data-json-import]"),
  };
  const starters = new Map(starterPlays().map((p) => [p.id, p]));
  let toastTimer = 0;
  let toastAction = null;
  let clashNote = "";
  let retry = 0;
  const late = new Set();

  // Undo: the play before each change, the play now, and the ones undone.
  const past = [];
  const future = [];
  let current = null;
  let opened = null;
  let lastMerge = "";
  let lastAt = 0;

  const isOwn = () => library.has(app.playId);

  function say(text, { label = "", action = null, ms = NOTE_MS } = {}) {
    clearTimeout(toastTimer);
    toastAction = action;
    setText(dom.toastText, clashNote && text !== clashNote ? `${clashNote} ${text}` : text);
    setText(dom.toastAction, label);
    dom.toastAction.hidden = !action;
    dom.toast.hidden = false;
    dom.undo.disabled = !past.length && !action;
    toastTimer = setTimeout(hideToast, clashNote ? UNDO_MS : ms);
  }

  // Two versions of a play being kept is never lost under the next small note.
  function sayClash(text) {
    clashNote = clashNote ? `${clashNote} ${text}` : text;
    say(clashNote);
  }

  function hideToast() {
    // Nobody has read it yet if the tab is behind another one.
    if (clashNote && document.hidden) {
      toastTimer = setTimeout(hideToast, UNDO_MS);
      return;
    }
    clearTimeout(toastTimer);
    clashNote = "";
    toastAction = null;
    dom.toast.hidden = true;
    dom.undo.disabled = !past.length;
  }

  function runToast() {
    const act = toastAction;
    hideToast();
    act?.();
  }

  function renderList() {
    const group = (label, plays) => {
      const g = document.createElement("optgroup");
      g.label = label;
      for (const p of plays) {
        const o = document.createElement("option");
        o.value = p.id;
        o.textContent = p.name;
        g.append(o);
      }
      return g;
    };
    const mine = library.list().map((e) => e.play);
    dom.select.replaceChildren(...(mine.length ? [group("My plays", mine)] : []), group("Starter plays", starters.values()));
    dom.select.value = app.playId;
  }

  function syncButtons() {
    dom.undo.disabled = !past.length && !toastAction;
    for (const b of dom.reverts) b.disabled = !app.changed;
    const own = library.get(app.playId);
    const starter = own && starters.get(own.from);
    dom.rename.disabled = dom.remove.disabled = !own;
    dom.restore.disabled = !starter || sameDrawing(own.play, starter);
    setText(dom.restoreNote, starter ? `Back to the original "${starter.name}"` : own ? "Only for a play made from a starter" : "This one is the original");
    renderStatus(library.status);
  }

  function renderStatus(status) {
    const trouble = WARNINGS[status];
    // With no storage at all there is nothing to lose until the first change.
    setHidden(dom.warning, !trouble || (status === "blocked" && !library.list().length));
    if (trouble) setText(dom.warning, trouble);
    setText(dom.saved, !isOwn() ? "" : trouble ? "Not saved" : status === "saving" ? "Saving" : "Saved");
    dom.saved.classList.toggle("is-trouble", !!trouble);
  }

  // Everything needed to put a play back exactly as it is now.
  const snapshot = () => ({ id: app.playId, spec: clonePlay(app.spec), changed: app.changed, entry: library.get(app.playId) });

  function open(...ids) {
    const id = ids.find((i) => library.has(i) || starters.has(i));
    const source = library.get(id)?.play || starters.get(id) || starters.values().next().value;
    app.playId = source.id;
    app.spec = clonePlay(source);
    app.changed = false;
    current = opened = snapshot();
    past.length = future.length = 0;
    lastMerge = "";
    library.rememberPlay(source.id);
    renderList();
    syncButtons();
    show({ opened: true });
  }

  function remember(merge = "") {
    const at = performance.now();
    const joins = merge && merge === lastMerge && at - lastAt < MERGE_MS && past.length;
    if (!joins) past.push(current);
    if (past.length > MAX_UNDO) past.shift();
    future.length = 0;
    lastMerge = merge;
    lastAt = at;
    current = snapshot();
  }

  // Saves the play on screen. The first change to a starter makes a copy of it
  // and leaves the starter as it was. `merge` names a run of small changes, such
  // as typing a name, that one Undo takes back together.
  function commit({ renamed = false, merge = "", note = "" } = {}) {
    app.changed = true;
    let said = note;
    if (isOwn()) {
      library.update(app.playId, app.spec);
      const option = [...dom.select.options].find((o) => o.value === app.playId);
      if (option) setText(option, app.spec.name);
    } else {
      const from = app.playId;
      if (!renamed) app.spec.name = uniqueName(`My ${app.spec.name}`, library.names());
      const entry = library.add(app.spec, { from });
      app.playId = app.spec.id = entry.id;
      library.rememberPlay(entry.id);
      renderList();
      if (!renamed) setValue(dom.name, app.spec.name);
      said = `${note} Saved as "${app.spec.name}". The starter play is unchanged.`.trim();
    }
    remember(merge);
    if (said) say(said);
    syncButtons();
  }

  // Shows the play as it is in a snapshot. Going back past the first change to a
  // starter takes the copy it made off the list, and going forward returns it.
  function goTo(to) {
    if (to.id === app.playId) {
      if (isOwn()) library.update(to.id, to.spec);
    } else {
      if (isOwn()) library.remove(app.playId);
      if (to.entry) library.restore({ ...to.entry, play: clonePlay(to.spec) });
    }
    app.playId = to.id;
    app.spec = clonePlay(to.spec);
    app.changed = to.changed;
    current = to;
    lastMerge = "";
    library.rememberPlay(to.id);
    renderList();
    syncButtons();
    show({});
  }

  function undo() {
    if (toastAction) return runToast();
    const to = past.pop();
    if (!to) return;
    future.push(current);
    hideToast();
    goTo(to);
  }

  function redo() {
    const to = future.pop();
    if (!to) return;
    past.push(current);
    hideToast();
    goTo(to);
  }

  function goToNew(to, text) {
    past.push(current);
    future.length = 0;
    goTo(to);
    say(text, { label: "Undo", action: undo });
  }

  function revert() {
    if (app.changed) goToNew(opened, "Back to how this play was when you opened it.");
  }

  function restoreStarter() {
    const own = library.get(app.playId);
    const starter = own && starters.get(own.from);
    if (!starter) return;
    const spec = { ...clonePlay(starter), id: own.id, name: own.play.name };
    goToNew({ id: own.id, spec, changed: true, entry: own }, `"${own.play.name}" is the original "${starter.name}" again.`);
  }

  // Other tabs changed the list. When it is the play on screen, it is shown as
  // they left it, and one Undo shows it as it was here.
  function takeOutside(changes) {
    const shown = changes.find((c) => c.id === app.playId);
    if (!shown) {
      renderList();
      syncButtons();
      return;
    }
    const { before, after } = shown;
    if (!after) {
      open(library.list().at(-1)?.id, before.from);
      say(`"${before.play.name}" was deleted in another tab.`, {
        label: "Bring it back",
        ms: UNDO_MS,
        action: () => {
          library.restore(before);
          library.flush();
          open(before.id);
        },
      });
      return;
    }
    const same = after.play.name === app.spec.name && sameDrawing(after.play, app.spec);
    app.spec = clonePlay(after.play);
    if (!same) {
      app.changed = true;
      remember("another tab");
    }
    renderList();
    syncButtons();
    if (same) return;
    show({});
    if (!document.hidden && !toastAction && !clashNote) say("Updated with the changes from your other tab.");
  }

  // The play on screen goes on as the copy, with everything that can be undone.
  function takeClash({ id, name, copy, deleted }) {
    if (!copy) {
      sayClash(`"${name}" was changed in another tab, so it was not deleted.`);
    } else {
      const copyName = copy.play.name;
      if (id === app.playId) {
        const move = (s) =>
          s.id !== id ? s : { ...s, id: copy.id, spec: { ...s.spec, id: copy.id, name: s.spec.name === name ? copyName : s.spec.name }, entry: s.entry && { ...s.entry, id: copy.id } };
        for (const steps of [past, future]) steps.forEach((s, i) => (steps[i] = move(s)));
        current = move(current);
        opened = move(opened);
        app.playId = app.spec.id = copy.id;
        app.spec.name = copyName;
        setValue(dom.name, copyName);
        library.rememberPlay(copy.id);
      }
      sayClash(
        deleted
          ? `"${name}" was deleted in another tab. Your version is kept as a new play, "${copyName}".`
          : `"${name}" was also changed in another tab, so both are kept. Your version is now "${copyName}".`
      );
    }
    renderList();
    syncButtons();
  }

  // Looks at what other tabs have saved, and again a little later for a play
  // that is being drawn or watched here.
  function sync(ids) {
    for (const id of library.sync(ids)) late.add(id);
    if (!late.size || retry) return;
    retry = setTimeout(() => {
      const again = [...late];
      retry = 0;
      late.clear();
      sync(again);
    }, RETRY_MS);
  }

  // The tab is in front again: it may have slept through what others saved.
  function wake() {
    if (clashNote) {
      clearTimeout(toastTimer);
      toastTimer = setTimeout(hideToast, UNDO_MS);
    }
    sync();
  }

  function addOwn(play, from = null) {
    const entry = library.add(play, { from });
    open(entry.id);
    library.flush();
  }

  function newPlay() {
    const names = library.names();
    let n = 1;
    while (names.has(`My Play ${n}`)) n += 1;
    addOwn(createBlankPlay({ name: `My Play ${n}` }));
  }

  function duplicate() {
    const { name } = app.spec;
    const from = library.get(app.playId)?.from || (starters.has(app.playId) ? app.playId : null);
    addOwn({ ...clonePlay(app.spec), name: uniqueName(`${name.slice(0, 43)} copy`, library.names()) }, from);
    say(`This is a copy of "${name}".`);
  }

  function removePlay() {
    if (!isOwn()) return;
    const list = library.list();
    const i = list.findIndex((e) => e.id === app.playId);
    const next = list[i + 1] || list[i - 1];
    const entry = library.remove(app.playId);
    library.flush();
    if (library.has(entry.id)) return open(entry.id);
    open(next?.id, entry.from);
    say(`Deleted "${entry.play.name}".`, {
      label: "Undo",
      ms: UNDO_MS,
      action: () => {
        library.restore(entry);
        library.flush();
        open(entry.id);
      },
    });
  }

  function setMenu(on) {
    dom.menu.hidden = !on;
    dom.menuButton.setAttribute("aria-expanded", String(on));
    if (on) dom.menu.querySelector("button:not(:disabled)").focus();
  }

  function openModal(importing) {
    setText(dom.modalTitle, importing ? "Import a play" : `Export "${app.spec.name}"`);
    dom.modalText.value = importing ? "" : serializePlay(app.spec);
    dom.modalText.readOnly = !importing;
    dom.modalText.placeholder = importing ? "Paste a play exported from the Playbook Designer." : "";
    dom.copy.hidden = importing;
    dom.load.hidden = !importing;
    dom.modalStatus.classList.remove("is-trouble");
    setText(dom.modalStatus, "");
    dom.modal.showModal();
    dom.modalText.focus();
    if (!importing) dom.modalText.select();
  }

  function importPlay() {
    let play = null;
    try {
      play = snapPlay(parsePlay(dom.modalText.value));
    } catch (err) {
      dom.modalStatus.classList.add("is-trouble");
      setText(dom.modalStatus, `${err.message} Nothing was changed.`);
      return;
    }
    play.name = uniqueName(play.name, library.names());
    dom.modal.close();
    addOwn(play);
    say(`Imported "${play.name}".`);
  }

  async function copyPlay() {
    dom.modalStatus.classList.remove("is-trouble");
    try {
      await navigator.clipboard.writeText(dom.modalText.value);
      setText(dom.modalStatus, "Copied.");
    } catch {
      dom.modalText.select();
      setText(dom.modalStatus, "Selected. Press Ctrl or Cmd + C to copy it.");
    }
  }

  dom.select.addEventListener("change", () => {
    const id = dom.select.value;
    hideToast();
    library.flush();
    open(id);
  });
  $("[data-new-play]").addEventListener("click", newPlay);
  dom.undo.addEventListener("click", undo);
  for (const b of dom.reverts) b.addEventListener("click", revert);
  dom.restore.addEventListener("click", restoreStarter);
  $("[data-duplicate-play]").addEventListener("click", duplicate);
  dom.toastAction.addEventListener("click", runToast);
  dom.toast.addEventListener("click", (ev) => {
    if (ev.target !== dom.toastAction) hideToast();
  });
  dom.menuButton.addEventListener("click", () => setMenu(dom.menu.hidden));
  document.addEventListener("pointerdown", (ev) => {
    if (!dom.menu.hidden && !ev.target.closest(".menu")) setMenu(false);
  });
  dom.menu.addEventListener("click", (ev) => {
    if (ev.target.closest("button")) setMenu(false);
  });
  dom.rename.addEventListener("click", () => {
    dom.name.scrollIntoView({ block: "nearest" });
    dom.name.focus();
    dom.name.select();
  });
  dom.remove.addEventListener("click", removePlay);
  $("[data-export-play]").addEventListener("click", () => openModal(false));
  $("[data-import-play]").addEventListener("click", () => openModal(true));
  $("[data-json-close]").addEventListener("click", () => dom.modal.close());
  dom.modal.addEventListener("close", () => dom.menuButton.focus());
  dom.copy.addEventListener("click", copyPlay);
  dom.load.addEventListener("click", importPlay);

  function start() {
    library.load();
    open(...library.lastPlays());
    const lost = library.unreadable;
    if (lost) say(`${lost === 1 ? "One saved play" : `${lost} saved plays`} could not be read and ${lost === 1 ? "was" : "were"} left out of the list.`, { ms: UNDO_MS });
    else if (library.newer) say("Some of your plays were saved by a newer version of this page. Reload to see them.", { ms: UNDO_MS });
  }

  // Closes whatever is open over the board. Returns false when nothing was.
  function dismiss() {
    if (dom.menu.hidden) return false;
    setMenu(false);
    dom.menuButton.focus();
    return true;
  }

  return { start, commit, undo, redo, say, dismiss, renderStatus, sync, wake, takeOutside, takeClash };
}
