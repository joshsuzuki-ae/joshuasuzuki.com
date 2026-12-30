// Draws the play card into the place the layout gives it.
import { put } from "./presnap-kit.js";
import { cue } from "./kit.js";
import { renderPlayCard, fitPlayCard, playDiagram } from "../play-card.js";
import { clear } from "../../../js/ui/dom.js";

// deps: as for createPresnap. `covered()` says a panel is open.
export function createCardView(deps, covered) {
  const { play } = deps;
  let diagram = null;
  let diagramKey = "";
  let look = "";
  let called = "";
  let waiting = false;

  // Fits the head of the card now drawn. A head measured before its face
  // arrived is fitted again once it has.
  function fit() {
    const el = play.firstChild;
    if (!el || play.hidden) return;
    const touch = document.body.classList.contains("touch");
    if (!fitPlayCard(el, { touch }) || waiting || !document.fonts || document.fonts.status !== "loading") return;
    waiting = true;
    document.fonts.ready.then(() => {
      waiting = false;
      fit();
    });
  }

  const invalidate = () => {
    diagramKey = look = called = "";
  };
  // `key` names what the card shows.
  function read(s, key) {
    if (key !== diagramKey || !diagram) {
      diagramKey = key;
      diagram = deps.diagram ? deps.diagram(s) : playDiagram(s, null);
    }
    return diagram;
  }
  function draw(s, key, c, hear) {
    put(play, c);
    play.classList.toggle("wide", c.expanded);
    const want2 = `${key}|${c.dw}x${c.dh}|${c.expanded}|${c.side}|${hear}|${deps.app && deps.app.touch ? 1 : 0}`;
    const call = `${s.concept}|${s.killed ? 1 : 0}|${s.audibled || ""}`;
    const fresh = !!called && call !== called;
    called = call;
    const redraw = want2 !== look || !play.firstChild;
    if (redraw) {
      look = want2;
      const was = !play.hidden && play.firstChild ? play.firstChild.classList.contains("big") : null;
      const el = renderPlayCard(diagram, {
          onExpand: () => {
            cue(c.expanded ? "close" : "open");
            if (c.expanded) deps.card.hold(false);
            else if (covered() && deps.card.expanded) deps.dismiss();
            deps.card.expand(!c.expanded);
            deps.sync();
          },
          onHear: hear ? deps.hear : null,
          expanded: c.expanded,
          side: c.side,
          w: c.dw,
          h: c.dh,
        });
      if (was !== null && was !== c.expanded) el.classList.add(c.expanded ? "grow" : "shrink");
      // A new play called at the line is marked on the card.
      if (fresh) el.classList.add("fresh");
      clear(play).append(el);
    }
    const shown = play.hidden;
    play.hidden = false;
    if (redraw || shown) fit();
  }
  return { invalidate, read, draw };
}
