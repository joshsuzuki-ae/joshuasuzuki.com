// What the stadium's scoreboard shows in First Person: the same score,
// clock, down and spot as the score bug, in the same order.
import { clockText, spotText, downText } from "../../../js/sim/series.js";
import { teamByCode } from "../../../js/render/teams.js";
import { liveBoard, boardTeam, downWords, spotWords } from "../../../js/gameday/scoreboard.js";

const OVER = {
  downs: ["TURNOVER ON DOWNS", "bad"],
  td: ["TOUCHDOWN", "good"],
  fg: ["FIELD GOAL GOOD", "good"],
  fgMiss: ["FIELD GOAL MISSED", "bad"],
  punt: ["PUNT", ""],
  int: ["INTERCEPTION", "bad"],
  fumble: ["FUMBLE", "bad"],
  safety: ["SAFETY", "bad"],
};
const LOST = new Set(["downs", "int", "fumble", "safety", "punt", "fgMiss"]);

const up = (s) => String(s ?? "").toUpperCase();
const count = (n) => (Number.isFinite(n) ? n : null);

// The series on show, or after the final whistle the game's last word.
export function seriesShown(game) {
  const g = game && game.sitGame;
  if (!g) return null;
  if (g.series) return g.series;
  if (!g.over) return null;
  return { quarter: g.quarter, clock: g.clock, us: g.us, them: g.them, timeouts: g.timeouts, oppTimeouts: g.oppTimeouts, los: 50, togo: 10, down: 1, over: { kind: "clock", final: true } };
}

function teamsOf(game, theme) {
  const sit = game.situation;
  // (A menu preview has no mode, and its theme is chosen after its board.)
  const fits = game.mode === "situation" && theme && !!theme.road === !!game.road && theme.home && theme.away;
  const mine = (fits && (theme.road ? theme.away : theme.home)) || teamByCode(sit.offense);
  const theirs = (fits && (theme.road ? theme.home : theme.away)) || teamByCode(sit.defense);
  return [mine, theirs];
}

export function newsOf(game, ser) {
  if (game.pendingTwoPt) return ["2-PT TRY", ""];
  if (ser.pendingTry) return ["TOUCHDOWN", "good"];
  if (!ser.over) return ["", ""];
  if (ser.over.kind === "clock") return [ser.quarter === 2 && !ser.over.final ? "HALFTIME" : "FINAL", ""];
  return OVER[ser.over.kind] || ["DRIVE OVER", ""];
}

// `elapsed`: seconds of a play under way (clock.js). `news` and `tone`
// replace the down and spot with a headline.
export function situationBoard(game, theme, { elapsed = null, news = "", tone = "" } = {}) {
  const ser = seriesShown(game);
  if (!ser || !game.situation) return null;
  const [mine, theirs] = teamsOf(game, theme);
  const live = Number.isFinite(elapsed) && !game.pendingTwoPt && !ser.pendingTry && !ser.untimedDown;
  const [said, how] = newsOf(game, ser);
  const open = !said;
  const lost = !!ser.over && LOST.has(ser.over.kind);
  const side = (team, code, points, timeouts, ball) => boardTeam(team || { abbr: code }, { abbr: up(code), points: points || 0, timeouts: count(timeouts), ball });
  return liveBoard({
    teams: [side(mine, game.situation.offense, ser.us, ser.timeouts, !lost && !(ser.over && ser.over.kind === "clock")), side(theirs, game.situation.defense, ser.them, ser.oppTimeouts, lost)],
    quarter: `Q${ser.quarter}`,
    clock: clockText(live ? Math.max(0, ser.clock - elapsed) : ser.clock),
    down: open ? up(downText(ser)) : "",
    spot: open ? spotText(ser.los) : "",
    los: open ? ser.los : null,
    togo: open ? ser.togo : null,
    news: up(news) || said,
    tone: news ? tone : how,
  });
}

// A Daily snap's own score and clock, which stand still as the snap's
// briefing gives them.
export function dailyBoard(sc, s, theme) {
  if (!sc || !s || !theme || !theme.home || !theme.away) return null;
  const [mine, theirs] = theme.road ? [theme.away, theme.home] : [theme.home, theme.away];
  const scored = Number.isFinite(sc.us) && Number.isFinite(sc.them);
  if (!scored) return null;
  return liveBoard({
    teams: [boardTeam(mine, { points: sc.us, ball: true }), boardTeam(theirs, { points: sc.them })],
    quarter: up(sc.quarter),
    clock: String(sc.clock || ""),
    down: downWords(s.down, s.togo, s.los),
    spot: spotWords(s.los),
    los: s.los,
    togo: s.togo,
  });
}

// The board for the frame being drawn, built again only when it changes.
export function createBoardFeed() {
  let last = null, board = null;
  const same = (a, b) => a && a.length === b.length && a.every((v, i) => v === b[i]);
  return function feed(app, elapsed) {
    const game = app.game, s = app.state;
    if (!game || !s) return null;
    let sig, make;
    if (game.mode === "situation") {
      const g = game.sitGame, ser = g && (g.series || g);
      if (!ser) return null;
      const sl = app.sideline && app.sideline.board && app.sideline.board.live;
      if (sl) return app.sideline.board;
      const sec = Math.ceil((Number.isFinite(elapsed) ? Math.max(0, ser.clock - elapsed) : ser.clock) - 1e-9);
      sig = [game, app.theme, ser, ser.us, ser.them, ser.quarter, sec, ser.down, ser.togo, ser.los, ser.timeouts, ser.oppTimeouts, ser.over, ser.pendingTry, game.pendingTwoPt, ser.untimedDown];
      make = () => situationBoard(game, app.theme, { elapsed });
    } else {
      sig = [app.scenario, app.theme, s.down, s.togo, s.los];
      make = () => dailyBoard(app.scenario, s, app.theme);
    }
    if (!same(last, sig)) { last = sig; board = make(); }
    return board;
  };
}

// The board of a sideline view or a menu preview. A line that only gives
// the down and spot is shown as those; any other is a headline.
export function saidBoard(game, theme, sub) {
  const ser = seriesShown(game);
  if (!ser) return null;
  const said = up(sub);
  const plain = !said || said === `${up(downText(ser))} · ${spotText(ser.los)}`;
  const tone = /MISSED/.test(said) ? "bad" : /GOOD|RECOVERED/.test(said) ? "good" : "";
  return situationBoard(game, theme, plain ? {} : { news: said, tone });
}
