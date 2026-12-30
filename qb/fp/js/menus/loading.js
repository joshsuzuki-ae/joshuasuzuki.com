// The wait before a game, and the sheet a long wait puts up.
import { h, icon, button, wearVars, over, mark, legend } from "./kit.js";
import { loadProgress } from "./bridge.js";

const TIPS = [
  ["Read the safeties", "One deep or two tells you most of what the coverage can be."],
  ["Throw on time", "The ball should be out as the receiver breaks, before the window closes."],
  ["Point the Mike", "Set your protection on the right linebacker and the line picks up the blitz."],
  ["Climb the pocket", "A step up buys time when the rush comes around the edge."],
  ["Live for the next down", "A throwaway grades better than a sack or a forced throw."],
  ["Watch the replay", "After the whistle, scrub the All-22 to see who was open."],
];
let tip = Math.floor(Date.now() / 60000) % TIPS.length;
let tipAt = 0;

// `about`: { over, title, match } for what is being made ready, or null.
export function loadingView({ text, about, picture = null }) {
  // (One wait often follows another: the tip stays through them.)
  if (Date.now() - tipAt > 20000) tip = (tip + 1) % TIPS.length;
  tipAt = Date.now();
  const m = about && about.match;
  const side = (t) => h("div", { class: "qm-load-team", vars: wearVars(t) }, h("b", { text: t.code }), h("span", { text: t.city }));
  const words = h("p", { text });
  const share = h("b", { class: "qm-load-share", hidden: true });
  const fill = h("i");
  const bar = h("div", { class: "qm-load-bar", "aria-hidden": "true" }, fill);
  const el = h(
    "div",
    { class: "tv-loading qm-load", role: "status" },
    h("div", { class: "qm-load-glow", "aria-hidden": "true", vars: m ? { "--a": m.us.wash, "--b": m.them.wash } : null }),
    mark(),
    h(
      "div",
      { class: "qm-load-mid" },
      about ? over(about.over) : null,
      about ? h("p", { class: "qm-load-title", text: about.title }) : null,
      m ? h("div", { class: "qm-load-match" }, side(m.us), h("span", { class: "qm-load-vs", text: m.joiner }), side(m.them)) : null,
      m && m.kickoff ? h("p", { class: "qm-load-sky", text: `${m.kickoff} · ${m.sky}` }) : null
    ),
    h("div", { class: "qm-load-foot" }, h("div", { class: "qm-load-tip" }, h("b", { text: TIPS[tip][0] }), h("span", { text: TIPS[tip][1] })), h("div", { class: "qm-load-wait" }, h("span", { class: "qm-spin", "aria-hidden": "true" }), words, share)),
    bar
  );
  if (picture) follow(el, picture, { text, words, share, fill, bar });
  return el;
}

// The bar follows the renderer's progress where it gives one, and runs on
// its own where it doesn't.
function follow(el, picture, { text, words, share, fill, bar }) {
  let most = 0;
  let over = 0;
  let seen = false;
  const tick = () => {
    if (!el.isConnected) {
      if (seen) return;
      seen = true;
      return void setTimeout(tick, 100);
    }
    seen = true;
    const p = loadProgress(picture());
    if (p) {
      over = 0;
      most = Math.max(most, p.share);
      bar.dataset.known = "";
      fill.style.transform = `scaleX(${most.toFixed(3)})`;
      share.hidden = false;
      share.textContent = `${Math.round(most * 100)}%`;
      const say = p.words ? `${p.words}…` : text;
      if (words.textContent !== say) words.textContent = say;
    } else if (bar.hasAttribute("data-known")) {
      // The renderer is done. A frame or a snap may still be to come.
      if (most < 1 || !over) {
        most = 1;
        over = Date.now();
        fill.style.transform = "scaleX(1)";
        share.textContent = "100%";
        words.textContent = text;
      }
      if (Date.now() - over < 1200) return void setTimeout(tick, 120);
      over = 0;
      delete bar.dataset.known;
      fill.style.transform = "";
      share.hidden = true;
      words.textContent = text;
      most = 0;
    }
    setTimeout(tick, 120);
  };
  tick();
}

// The sheet a long wait puts up. Its body comes from the shared slow-build
// code, and the new renderer may swap buttons in it.
// What the menus know about the game, for the sheet below.
let known = () => null;
export const knowFor = (info) => (known = info);

export function slowSheet(title, close, ...body) {
  const shut = button({ cls: "qm-round qm-dialog-x", glyph: "close", nav: "close", sound: "back", "aria-label": "Close", go: close });
  return h(
    "section",
    { class: "qm-dialog qm-slow", role: "dialog", "aria-modal": "true", "aria-label": title, tabindex: "-1" },
    h("span", { class: "qm-dialog-icon" }, icon("clock")),
    h("h2", { text: title }),
    ...body,
    shut,
    legend([[["←", "→"], "Move"], ["Enter", "Select"], ["Esc", "Close"]])
  );
}
