// The list of plays and everything done to a whole play: opening, saving by
// itself, undoing, naming, deleting, and passing one in or out as text.
import { clonePlay, createBlankPlay, nameWith, parsePlay, serializePlay, starterPlays } from "../sim/schema.js";
import { snapPlay } from "./grid.js";
import { leftToBring, uniqueName } from "./library.js";
import { $, $$, app, setHidden, setText, setValue } from "./state.js";

const UNDO_MS = 20000;
const NOTE_MS = 4500;
const MERGE_MS = 1500;
const RETRY_MS = 300;
const MAX_UNDO = 100;

const WARNINGS = {
  full: "Not saved: this browser is out of storage space. Delete a play you do not need, or use More, then Export, to keep this one.",
  blocked: "Not saved: this browser is not letting the page keep anything, which is usual in a private window. Use More, then Export, to keep this play.",
};

// Two plays drawn the same, whatever they are called.
const sameDrawing = (a, b) => serializePlay({ ...a, id: "x", name: "x" }) === serializePlay({ ...b, id: "x", name: "x" });
const samePlay = (a, b) => a.name === b.name && sameDrawing(a, b);

export function wirePlays({ library, show }) {
  const dom = {
    select: $("[data-play-select]"),
    saved: $("[data-saved]"),
    warning: $("[data-save-warning]"),
    undo: $("[data-undo]"),
    redo: $("[data-redo]"),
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
    toastClose: $("[data-toast-close]"),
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
  // Notes that stay for a while, or null: [{ text, step }], where `step` is the
  // play that the button brings back.
  let kept = null;
  let retry = 0;
  const late = new Set();

  // Undo: the play before each change, the play now, and the ones undone. A play
  // taken off the list is a step too, { gone: entry }.
  const past = [];
  const future = [];
  let current = null;
  let opened = null;
  let lastMerge = "";
  let lastAt = 0;
  // Active Real Situation play context: { sitId, sitTitle, ownsPlayId, draft } or null in Free Lab.
  let sitContext = null;

  const isOwn = () => library.has(app.playId);
  const canEditInPlace = () => isOwn() && !sitContext?.draft;

  function situationMap() {
    const raw = library.setting("situationPlays");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? { ...raw } : {};
  }

  function rememberSituationPlay(sitId, playId) {
    const map = situationMap();
    if (playId) map[sitId] = playId;
    else delete map[sitId];
    library.saveSetting("situationPlays", map);
  }

  function say(text, { label = "", action = null, ms = NOTE_MS } = {}) {
    clearTimeout(toastTimer);
    const step = kept?.find((n) => n.step)?.step;
    if (step && !action) [label, action] = ["Bring it back", () => bringBack(step)];
    toastAction = action;
    const all = (kept || []).map((n) => n.text).join(" ");
    setText(dom.toastText, [all, text].join(" ").trim());
    setText(dom.toastAction, label);
    dom.toastAction.hidden = !action;
    dom.toast.hidden = false;
    // A small note beside a kept one goes at its usual time and leaves the kept one.
    if (kept && text) toastTimer = setTimeout(() => {
      setText(dom.toastText, all);
      toastTimer = setTimeout(hideToast, UNDO_MS - ms);
    }, ms);
    else toastTimer = setTimeout(hideToast, kept ? UNDO_MS : ms);
  }

  // Says something the next small note is added to and does not replace: that
  // two versions of a play were kept, or with `step`, that a play is gone and can
  // be brought back. Only the last play gone has the button.
  function sayAndKeep(text, step = null) {
    const joins = kept && !(step && kept.some((n) => n.step));
    kept = [...(joins ? kept : []), { text, step }];
    say("");
  }

  function hideToast() {
    // Nobody has read it yet if the tab is behind another one.
    if (kept && document.hidden) {
      toastTimer = setTimeout(hideToast, UNDO_MS);
      return;
    }
    clearTimeout(toastTimer);
    kept = null;
    toastAction = null;
    dom.toast.hidden = true;
  }

  // A note that offers nothing is out of the way once a play runs.
  function clearNote() {
    if (!toastAction && !kept) hideToast();
  }

  function runToast() {
    const act = toastAction;
    hideToast();
    act?.();
  }

  // An Undo button in the note is about the last step, and there is a newer one.
  function dropUndoNote() {
    if (toastAction === undo) kept ? say("") : hideToast();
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
    dom.undo.disabled = !past.length;
    dom.redo.disabled = !future.length;
    for (const b of dom.reverts) b.disabled = !app.changed;
    const own = canEditInPlace() ? library.get(app.playId) : null;
    const starter = own && starters.get(own.from);
    dom.rename.disabled = dom.remove.disabled = !own;
    dom.rename.title = dom.remove.title = own ? "" : "Edit or duplicate this play to make it yours first";
    dom.restore.disabled = !starter || sameDrawing(own.play, starter);
    setText(dom.restoreNote, starter ? `Back to the original "${starter.name}"` : own ? "Only for a play made from a starter" : "This one is the original");
    renderStatus(library.status);
  }

  function renderStatus(status) {
    const trouble = WARNINGS[status];
    // With no storage at all there is nothing to lose until the first change.
    setHidden(dom.warning, !trouble || (status === "blocked" && !library.list().length));
    if (trouble) setText(dom.warning, trouble);
    setText(dom.saved, !canEditInPlace() ? "" : trouble ? "Not saved" : status === "saving" ? "Saving" : "Saved");
    dom.saved.classList.toggle("is-trouble", !!trouble);
  }

  // Everything needed to put a play back exactly as it is now.
  const snapshot = () => ({
    id: app.playId,
    spec: clonePlay(app.spec),
    changed: app.changed,
    entry: canEditInPlace() ? library.get(app.playId) : null,
    drawing: app.drawing,
    sitDraft: !!sitContext?.draft,
  });

  // `gone` is what Undo can still bring back once this play is open.
  function open(ids, gone = [], { remember = !sitContext } = {}) {
    const id = ids.find((i) => library.has(i) || starters.has(i));
    const source = library.get(id)?.play || starters.get(id) || starters.values().next().value;
    app.playId = source.id;
    app.spec = clonePlay(source);
    app.changed = false;
    app.drawing = null;
    if (sitContext) sitContext.draft = source.id !== sitContext.ownsPlayId;
    current = opened = snapshot();
    past.length = future.length = 0;
    past.push(...gone);
    lastMerge = "";
    if (remember) library.rememberPlay(source.id);
    renderList();
    syncButtons();
    show({ opened: true });
  }

  function remember(merge = "") {
    const at = performance.now();
    const joins = merge && merge === lastMerge && at - lastAt < MERGE_MS && past.length;
    // Whether its path was still being drawn may change later, so a step has its own copy.
    if (!joins) past.push({ ...current, drawing: current.drawing && { ...current.drawing } });
    if (past.length > MAX_UNDO) past.shift();
    future.length = 0;
    lastMerge = merge;
    lastAt = at;
    current = snapshot();
  }

  // Saves the play on screen. The first change to a starter makes a copy of it
  // and leaves the starter as it was. In a Real Situation, the first change to
  // a draft copy saves a separate play named for the moment so the Free Lab
  // play is never overwritten. `merge` names a run of small changes, such as
  // typing a name, that one Undo takes back together.
  function commit({ renamed = false, merge = "", note = "", undoable = false } = {}) {
    app.changed = true;
    let said = note;
    if (canEditInPlace()) {
      library.update(app.playId, app.spec);
      const option = [...dom.select.options].find((o) => o.value === app.playId);
      if (option) setText(option, app.spec.name);
    } else if (sitContext) {
      const from = starters.has(app.playId) ? app.playId : library.get(app.playId)?.from || null;
      if (!renamed) app.spec.name = uniqueName(sitContext.sitTitle, library.names());
      const entry = library.add(app.spec, { from, named: renamed });
      app.playId = app.spec.id = entry.id;
      sitContext.ownsPlayId = entry.id;
      sitContext.draft = false;
      rememberSituationPlay(sitContext.sitId, entry.id);
      renderList();
      if (!renamed) setValue(dom.name, app.spec.name);
      said = `${note} Saved as "${app.spec.name}". Your Free Lab play is unchanged.`.trim();
    } else {
      const from = app.playId;
      if (!renamed) app.spec.name = uniqueName(`My ${app.spec.name}`, library.names());
      const entry = library.add(app.spec, { from, named: renamed });
      app.playId = app.spec.id = entry.id;
      library.rememberPlay(entry.id);
      renderList();
      if (!renamed) setValue(dom.name, app.spec.name);
      said = `${note} Saved as "${app.spec.name}". The starter play is unchanged.`.trim();
    }
    remember(merge);
    dropUndoNote();
    if (said && undoable && !kept) say(said, { label: "Undo", action: undo, ms: NOTE_MS * 2 });
    else if (said) say(said);
    syncButtons();
  }

  // Shows the play as it is in a snapshot. Going back past the first change to a
  // starter takes the copy it made off the list, and going forward returns it.
  function goTo(to) {
    if (to.id === app.playId) {
      if (canEditInPlace()) library.update(to.id, to.spec);
    } else {
      if (canEditInPlace()) {
        const removing = app.playId;
        library.remove(removing);
        if (sitContext && sitContext.ownsPlayId === removing) {
          sitContext.ownsPlayId = null;
          rememberSituationPlay(sitContext.sitId, null);
        }
      }
      if (to.entry) {
        library.restore({ ...to.entry, play: clonePlay(to.spec) });
        if (sitContext && !to.sitDraft) {
          sitContext.ownsPlayId = to.id;
          rememberSituationPlay(sitContext.sitId, to.id);
        }
      }
    }
    app.playId = to.id;
    app.spec = clonePlay(to.spec);
    app.changed = to.changed;
    if (sitContext) sitContext.draft = !!to.sitDraft;
    current = to;
    lastMerge = "";
    if (!sitContext) library.rememberPlay(to.id);
    renderList();
    syncButtons();
    show({ drawing: to.drawing });
  }

  function undo() {
    const to = past.at(-1);
    if (!to) return;
    if (to.gone) {
      hideToast();
      bringBack(to);
      return;
    }
    past.pop();
    future.push(current);
    hideToast();
    goTo(to);
  }

  function redo() {
    let to = future.pop();
    if (!to) return;
    // Undo had taken this play off the list. If another tab has brought it back
    // and gone on with it, that version is the one to show.
    if (to.entry && to.id !== app.playId) {
      library.sync([to.id]);
      const there = library.get(to.id);
      if (there && !samePlay(there.play, to.spec)) {
        to = { ...to, spec: clonePlay(there.play), entry: there };
        future.length = 0;
      }
    }
    past.push(current);
    hideToast();
    goTo(to);
  }

  const goneSteps = () => past.filter((s) => s.gone);

  // A play has left the list and another one is open. Undo brings it back in its
  // turn, after anything done since, and the button in the note does at any time.
  function offerBack(entry, text, sitOwned = null) {
    const step = { gone: entry, sitOwned };
    past.push(step);
    sayAndKeep(text, step);
    syncButtons();
  }

  // Other tabs have brought back plays that this one still offers.
  function dropOffers(changes) {
    for (const { id, before, after } of changes) {
      const step = !before && after && past.find((s) => s.gone?.id === id);
      if (!step) continue;
      const left = leftToBring(step.gone, after);
      if (left) {
        step.gone = left;
        continue;
      }
      past.splice(past.indexOf(step), 1);
      if (!kept?.some((n) => n.step === step)) continue;
      const rest = kept.filter((n) => n.step !== step);
      kept = rest.length ? rest : null;
      say(`"${after.play.name}" is back in the list.`);
    }
  }

  function bringBack(step) {
    const last = step === past.at(-1);
    // Another tab may have done it a moment ago, and gone on with the play.
    library.sync([step.gone.id]);
    const i = past.indexOf(step);
    if (i >= 0) past.splice(i, 1);
    const { id, play: { name } } = step.gone;
    const already = library.has(id);
    const back = library.bringBack(step.gone);
    library.flush();
    // The situation's own play is its own again, unless another has taken its place.
    if (step.sitOwned && !library.has(situationMap()[step.sitOwned])) {
      rememberSituationPlay(step.sitOwned, back.id);
      if (sitContext?.sitId === step.sitOwned) sitContext.ownsPlayId = back.id;
    }
    if (last) open([back.id], goneSteps());
    else {
      renderList();
      syncButtons();
    }
    if (already) say(`"${back.play.name}" was already brought back in your other tab.`);
    else say(`"${name}" is back${last ? "" : " in the list"}${back.play.name === name ? "" : ` as "${back.play.name}"`}.`);
  }

  function goToNew(to, text) {
    past.push(current);
    future.length = 0;
    goTo(to);
    say(text, { label: "Undo", action: undo });
  }

  // Changing a starter made a copy of it. Going back to the starter's drawing
  // keeps that copy, and its name, in the list.
  function revert() {
    if (!app.changed) return;
    const { id, spec } = app.playId === opened.id ? opened : app;
    const to = id === opened.id
      ? opened
      : { ...opened, id: app.playId, spec: { ...clonePlay(opened.spec), id: app.playId, name: spec.name }, entry: library.get(app.playId), sitDraft: false };
    goToNew(to, "Back to how this play was when you opened it.");
  }

  function restoreStarter() {
    const own = canEditInPlace() ? library.get(app.playId) : null;
    const starter = own && starters.get(own.from);
    if (!starter) return;
    const spec = { ...clonePlay(starter), id: own.id, name: own.play.name };
    goToNew({ id: own.id, spec, changed: true, entry: own, sitDraft: false }, `"${own.play.name}" is the original "${starter.name}" again.`);
  }

  // The play on screen has another id or name from here on, and so does
  // everything that can be undone or brought back.
  function relabel(id, from, next) {
    const move = (s) =>
      s.id !== id ? s : { ...s, id: next.id, spec: { ...s.spec, id: next.id, name: s.spec.name === from ? next.name : s.spec.name }, entry: s.entry && { ...s.entry, id: next.id } };
    for (const steps of [past, future]) steps.forEach((s, i) => (steps[i] = move(s)));
    current = move(current);
    opened = move(opened);
    app.playId = app.spec.id = next.id;
    app.spec.name = next.name;
    setValue(dom.name, next.name);
  }

  // Other tabs changed the list. When it is the play on screen, it is shown as
  // they left it, and one Undo shows it as it was here.
  function takeOutside(changes, renamed) {
    dropOffers(changes);
    for (const { id, from, to } of renamed) {
      if (id !== app.playId) continue;
      relabel(id, from, { id, name: to });
      say(`Your other tab also made a play called "${from}", so this one is now "${to}".`);
    }
    const shown = changes.find((c) => c.id === app.playId);
    if (!shown) {
      renderList();
      syncButtons();
      return;
    }
    const { before, after } = shown;
    if (!after) {
      open([library.list().at(-1)?.id, before.from], goneSteps());
      offerBack(before, `"${before.play.name}" was deleted in another tab.`);
      return;
    }
    const same = samePlay(after.play, app.spec);
    app.spec = clonePlay(after.play);
    if (!same) {
      app.changed = true;
      remember("another tab");
      dropUndoNote();
    }
    renderList();
    syncButtons();
    if (same) return;
    show({});
    if (!document.hidden && !toastAction) say("Updated with the changes from your other tab.");
  }

  // The play on screen goes on as the copy, with everything that can be undone.
  function takeClash({ id, name, copy, deleted }) {
    if (!copy) {
      sayAndKeep(`"${name}" was changed in another tab, so it was not deleted.`);
    } else {
      const copyName = copy.play.name;
      if (id === app.playId) {
        relabel(id, name, { id: copy.id, name: copyName });
        library.rememberPlay(copy.id);
      }
      sayAndKeep(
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
    if (kept) {
      clearTimeout(toastTimer);
      toastTimer = setTimeout(hideToast, UNDO_MS);
    }
    sync();
  }

  function addOwn(play, from = null) {
    const entry = library.add(play, { from });
    if (sitContext) {
      sitContext.ownsPlayId = entry.id;
      sitContext.draft = false;
      rememberSituationPlay(sitContext.sitId, entry.id);
    }
    open([entry.id], goneSteps());
    library.flush();
  }

  function newPlay() {
    const names = library.names();
    if (sitContext) {
      addOwn(createBlankPlay({ name: uniqueName(sitContext.sitTitle, names) }));
      return;
    }
    let n = 1;
    while (names.has(`My Play ${n}`)) n += 1;
    addOwn(createBlankPlay({ name: `My Play ${n}` }));
  }

  function duplicate() {
    const { name } = app.spec;
    const from = library.get(app.playId)?.from || (starters.has(app.playId) ? app.playId : null);
    addOwn({ ...clonePlay(app.spec), name: uniqueName(nameWith(name, " copy"), library.names()) }, from);
    say(`This is a copy of "${name}".`);
  }

  function removePlay() {
    if (!canEditInPlace()) return;
    const list = library.list();
    const i = list.findIndex((e) => e.id === app.playId);
    const next = list[i + 1] || list[i - 1];
    const entry = library.remove(app.playId);
    let sitOwned = null;
    if (sitContext && sitContext.ownsPlayId === entry.id) {
      sitOwned = sitContext.sitId;
      sitContext.ownsPlayId = null;
      rememberSituationPlay(sitContext.sitId, null);
    }
    library.flush();
    if (library.has(entry.id)) return open([entry.id]);
    open([next?.id, entry.from], goneSteps());
    offerBack(entry, `Deleted "${entry.play.name}".`, sitOwned);
  }

  const menuItems = () => [...dom.menu.querySelectorAll("button:not(:disabled)")].filter((b) => b.offsetParent);

  function setMenu(on) {
    dom.menu.hidden = !on;
    dom.menuButton.setAttribute("aria-expanded", String(on));
    if (on) menuItems()[0]?.focus();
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
    let moved = 0;
    try {
      const read = parsePlay(dom.modalText.value);
      const spots = read.players.map((p) => `${p.align.dx},${p.align.dy}`);
      play = snapPlay(read);
      moved = play.players.filter((p, i) => `${p.align.dx},${p.align.dy}` !== spots[i]).length;
    } catch (err) {
      dom.modalStatus.classList.add("is-trouble");
      setText(dom.modalStatus, `${err.message} Nothing was changed.`);
      return;
    }
    play.name = uniqueName(play.name, new Set([...library.names(), ...[...starters.values()].map((s) => s.name)]));
    dom.modal.close();
    addOwn(play);
    say(`Imported "${play.name}".${moved ? ` Players stand on whole yards here, so ${moved === 1 ? "one of them" : `${moved} of them`} moved to the nearest one.` : ""}`);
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
    if (!kept) hideToast();
    library.flush();
    open([id], goneSteps());
  });
  $("[data-new-play]").addEventListener("click", newPlay);
  dom.undo.addEventListener("click", undo);
  dom.redo.addEventListener("click", redo);
  for (const b of dom.reverts) b.addEventListener("click", revert);
  dom.restore.addEventListener("click", restoreStarter);
  $("[data-duplicate-play]").addEventListener("click", duplicate);
  dom.toastAction.addEventListener("click", runToast);
  dom.toastClose.addEventListener("click", hideToast);
  dom.menuButton.addEventListener("click", () => setMenu(dom.menu.hidden));
  document.addEventListener("pointerdown", (ev) => {
    if (!dom.menu.hidden && !ev.target.closest(".menu")) setMenu(false);
  });
  dom.menu.addEventListener("click", (ev) => {
    if (ev.target.closest("button")) setMenu(false);
  });
  // The arrow keys walk the menu and never reach the man picked on the board.
  function menuKey(ev) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
    if (!step && ev.key !== "Home" && ev.key !== "End") return;
    if (dom.menu.hidden) {
      if (!step) return;
      setMenu(true);
    } else {
      const items = menuItems();
      const i = items.indexOf(document.activeElement);
      const to = ev.key === "Home" ? 0 : ev.key === "End" ? items.length - 1 : (i + step + items.length) % items.length;
      items[to]?.focus();
    }
    ev.preventDefault();
    ev.stopPropagation();
  }
  dom.menu.addEventListener("keydown", menuKey);
  dom.menuButton.addEventListener("keydown", menuKey);
  dom.menu.addEventListener("keydown", (ev) => {
    if (ev.key !== "Tab") return;
    const items = menuItems();
    if (document.activeElement === (ev.shiftKey ? items[0] : items.at(-1))) {
      setMenu(false);
      dom.menuButton.focus();
    }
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
  dom.modal.addEventListener("click", (ev) => {
    if (ev.target === dom.modal && dom.modalText.readOnly) dom.modal.close();
  });
  dom.copy.addEventListener("click", copyPlay);
  dom.load.addEventListener("click", importPlay);

  function start() {
    library.load();
    open(library.lastPlays());
    const lost = library.unreadable;
    if (lost) say(`${lost === 1 ? "One saved play" : `${lost} saved plays`} could not be read and ${lost === 1 ? "was" : "were"} left out of the list.`, { ms: UNDO_MS });
    else if (library.newer) say("Some of your plays were saved by a newer version of this page. Reload to see them.", { ms: UNDO_MS });
  }

  function captureSession() {
    library.flush();
    const copyStep = (s) => (s.gone ? { gone: s.gone } : { ...s, spec: clonePlay(s.spec), drawing: s.drawing && { ...s.drawing } });
    return {
      playId: app.playId,
      spec: clonePlay(app.spec),
      changed: app.changed,
      drawing: app.drawing && { ...app.drawing },
      selectedId: app.selectedId,
      past: past.map(copyStep),
      future: future.map(copyStep),
      current: current && copyStep(current),
      opened: opened && copyStep(opened),
      lastMerge,
      lastAt,
    };
  }

  function enterSituationPlay({ sitId, sitTitle, basePlayId, baseSpec }) {
    library.flush();
    const savedId = situationMap()[sitId];
    if (savedId && library.has(savedId)) {
      sitContext = { sitId, sitTitle, ownsPlayId: savedId, draft: false };
      open([savedId], [], { remember: false });
      return;
    }
    sitContext = { sitId, sitTitle, ownsPlayId: null, draft: true };
    const fallback = starters.get(basePlayId) || starters.values().next().value;
    const source = baseSpec ? clonePlay(baseSpec) : clonePlay(fallback);
    app.playId = basePlayId && (library.has(basePlayId) || starters.has(basePlayId)) ? basePlayId : fallback.id;
    app.spec = source;
    app.changed = false;
    app.drawing = null;
    current = opened = snapshot();
    past.length = future.length = 0;
    lastMerge = "";
    renderList();
    syncButtons();
    show({ opened: true });
  }

  function restoreSession(saved) {
    library.flush();
    sitContext = null;
    if (!saved) return;
    const copyStep = (s) => (s.gone ? { gone: s.gone } : { ...s, spec: clonePlay(s.spec), drawing: s.drawing && { ...s.drawing } });
    const exists = library.has(saved.playId) || starters.has(saved.playId);
    if (!exists) {
      open(library.lastPlays());
      return;
    }
    app.playId = saved.playId;
    app.spec = clonePlay(library.get(saved.playId)?.play || saved.spec);
    app.changed = saved.changed;
    app.drawing = saved.drawing && { ...saved.drawing };
    app.selectedId = saved.selectedId;
    past.length = 0;
    past.push(...saved.past.map(copyStep));
    future.length = 0;
    future.push(...saved.future.map(copyStep));
    current = saved.current && copyStep(saved.current);
    opened = saved.opened && copyStep(saved.opened);
    lastMerge = saved.lastMerge;
    lastAt = saved.lastAt;
    // The play was changed while it was away, inside the situation or in another
    // tab. That is a step of its own, so Undo takes back only what came after it.
    if (current && !samePlay(current.spec, app.spec)) {
      app.changed = true;
      app.drawing = null;
      remember();
    }
    library.rememberPlay(app.playId);
    renderList();
    syncButtons();
    show({ drawing: app.drawing });
  }

  // Closes whatever is open over the board. Returns false when nothing was.
  function dismiss() {
    if (dom.menu.hidden) return false;
    setMenu(false);
    dom.menuButton.focus();
    return true;
  }

  return {
    start,
    commit,
    undo,
    redo,
    say,
    sayAndKeep,
    clearNote,
    dismiss,
    menuOpen: () => !dom.menu.hidden,
    renderStatus,
    sync,
    wake,
    takeOutside,
    takeClash,
    captureSession,
    enterSituationPlay,
    restoreSession,
  };
}
