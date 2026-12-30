// What stands in front of everything else: a question or a fault.
import { h, icon, button, link, mark } from "./kit.js";
import { cue } from "./bridge.js";
import { firstInput } from "./shell.js";

const card = (cls, props, ...kids) => h("div", { class: `qm-dialog ${cls}`.trim(), role: "alertdialog", "aria-modal": "true", ...props }, ...kids);

// A question before something that can't be undone. The safe answer leads.
export function askView(q, answer) {
  // (With no way to say no, it only tells.)
  const no = q.no ? button({ label: q.no, kind: "primary", nav: "no", sound: "back", go: () => answer(false) }) : null;
  const yes = button({ label: q.yes, kind: !no ? "primary" : q.danger ? "danger" : "", nav: "yes", sound: "select", go: () => answer(true) });
  // Only a press that began beside the card cancels, and not a double click's second half.
  let beside = false;
  const el = h(
    "div",
    { class: "qm-ask", onpointerdown: (ev) => (beside = ev.target === el), onclick: (ev) => ev.target === el && beside && ev.detail < 2 && (cue("back"), answer(false)) },
    card(
      "qm-ask-card",
      { "aria-labelledby": "qm-ask-title", "aria-describedby": "qm-ask-say", "data-tone": q.danger ? "bad" : null },
      h("span", { class: "qm-dialog-icon" }, icon(q.danger ? "warn" : "info")),
      h("h2", { id: "qm-ask-title", text: q.title }),
      h("p", { id: "qm-ask-say", class: "qm-prose", text: q.say }),
      h("div", { class: "qm-acts", "data-nav-list": "x" }, no, yes)
    )
  );
  return { el, first: no || yes };
}

// Something went wrong and there is a way on. `acts` are buttons, the first leading.
export function faultScreen({ id, glyph = "warn", title, say, acts, plain = false }) {
  const el = h(
    "section",
    { class: "qm-screen qm-fault", "data-fault": id },
    mark(),
    card(
      "qm-fault-card",
      { "aria-label": title, "aria-describedby": "qm-fault-say" },
      h("span", { class: "qm-dialog-icon" }, icon(glyph)),
      h("h1", { class: plain ? "qm-plain" : "", text: title }),
      h("p", { id: "qm-fault-say", class: "qm-prose", text: say }),
      h("div", { class: "qm-acts" }, acts)
    )
  );
  return { id, el, first: () => acts[0], go: () => acts[0].click(), back: () => {} };
}

export const unsupportedScreen = (href) =>
  faultScreen({
    id: "unsupported",
    glyph: "screen",
    plain: true,
    title: "First person needs WebGL 2",
    say: "The first-person view draws real 3D, and this browser didn't give it a WebGL 2 context. Current Safari, Chrome, Edge and Firefox all have it; check that hardware acceleration is on.",
    acts: [link({ label: "Play the main game", href, kind: "primary" })],
  });

// The layer shown while the 3D picture is gone. Returns { el, go }.
export function lostLayer({ again, inGame, restore, reload, href }) {
  const go = button({ label: inGame ? "Resume" : "Try again", kind: "primary", nav: "restore", sound: "start", go: () => restore(go) });
  const s = faultScreen({
    id: "lost",
    glyph: "screen",
    title: "Graphics interrupted",
    say: again ? "The browser still isn't giving the game its 3D graphics. Wait a moment and try again, or reload the page." : `The browser interrupted the 3D graphics, which can happen after switching apps.${inGame ? " Your game is paused where you left it." : ""}`,
    acts: [go, again ? button({ label: "Reload", nav: "reload", glyph: "restart", go: reload }) : null, link({ label: "Play the main game", href })].filter(Boolean),
  });
  const el = h("div", { class: "tv qm", dataset: { kind: "fault", input: firstInput() }, "data-audio-cue": "none" }, h("div", { class: "qm-shade", "aria-hidden": "true" }), s.el);
  return { el, go };
}
