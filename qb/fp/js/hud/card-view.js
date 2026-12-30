// Draws the play card into the place the layout gives it.
import { put } from "./presnap-kit.js";
import { cue } from "./kit.js";
import { renderPlayCard, playDiagram } from "../play-card.js";
import { clear } from "../../../js/ui/dom.js";

// deps: as for createPresnap. `covered()` says a panel is open.
export function createCardView(deps, covered) {
  const { play } = deps;
  let diagram = null;
  let diagramKey = "";
  let look = "";
  let called = "";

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
    const want2 = `${key}|${c.dw}x${c.dh}|${c.expanded}|${c.side}|${hear}`;
    const call = `${s.concept}|${s.killed ? 1 : 0}|${s.audibled || ""}`;
    const fresh = !!called && call !== called;
    called = call;
    if (want2 !== look || !play.firstChild) {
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
    play.hidden = false;
  }
  return { invalidate, read, draw };
}
