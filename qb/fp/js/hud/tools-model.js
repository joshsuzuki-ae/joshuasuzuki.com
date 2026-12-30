// The Situation tools before the snap.
import { kneel, runoff } from "../../../js/sim/series.js";
import { wantsTwo, wantsOnside } from "../../../js/ui/situations-ui.js";
import { costText } from "./presnap-shared.js";

// What letting the clock run costs.
export function runoffWords(r) {
  if (!r) return { text: "", tone: "" };
  if (r.hitsTwoMin) return { text: "To 2:00 warning", tone: "info", long: "Stops at the two-minute warning" };
  if (r.expires) return { text: "Clock runs out", tone: "bad", long: "The clock runs out first" };
  if (r.hitsQuarter) return { text: "Ends quarter", tone: "warn", long: "The quarter ends first" };
  const sec = Math.max(1, Math.round(r.seconds || 0));
  return { text: costText(sec), tone: "", long: `Uses ${sec} ${sec === 1 ? "second" : "seconds"}` };
}

const afterTry = (s, pts) => {
  const m = s.us + pts - s.them;
  return m === 0 ? "Ties it" : m > 0 ? `Up ${m}` : `Down ${-m}`;
};

// Whether pressing Kneel on fourth down hands the ball over. Plays it out on
// a copy as the controller's doKneel does: running the play clock down first
// can stop at the two-minute warning or end the half before the snap.
export function kneelGivesAway(s) {
  if (!s || !(s.down >= 4)) return false;
  const c = { ...s, plays: [], deadBallTimeout: { ...s.deadBallTimeout } };
  if (c.running && c.playClock > 2) {
    const pre = runoff(c, c.playClock - 2);
    if (pre === "twoMinute" || c.over) return false;
  }
  kneel(c);
  return !!c.over && (c.over.kind === "downs" || c.over.kind === "safety");
}

function kneelWords(info) {
  if (info.canKneelOut) return { sub: "Wins it", tone: "good", title: "Kneel to run out the clock and win" };
  if (kneelGivesAway(info.series)) return { sub: "Loses ball", title: "Kneeling on fourth down gives the ball away" };
  return { sub: "Burn clock", title: "Take a knee to run clock" };
}

// The same choices as QB1's situationClockTools, in First Person's words.
// `run` names the controller call; `group` is "main" for the choices that
// move the game on and "tool" for the clock tools.
export function situationTools(info, { phase, tempoKey = "T" } = {}) {
  if (!info) return [];
  const main = (id, label, key, o = {}) => ({ id, label, key, group: "main", sub: "", tone: "", primary: false, ...o });
  const tool = (id, label, key, o = {}) => ({ id, label, key, group: "tool", sub: "", tone: "", primary: false, ...o });
  if (info.recap) return [main("next", "Take the field", "Space", { primary: true })];
  const s = info.series;
  if (info.pendingTry) {
    const two = wantsTwo(s);
    const known = s && Number.isFinite(s.us) && Number.isFinite(s.them);
    return [
      main("pat", "Kick extra point", "1", { sub: known ? afterTry(s, 1) : "1 point", primary: !two }),
      main("two", "Go for 2", "2", { sub: known ? afterTry(s, 2) : "Live snap", primary: two }),
    ];
  }
  if (s && s.over) {
    if (info.canOnside) {
      const onside = wantsOnside(s);
      return [main("onside", "Onside kick", "O", { sub: "7.5% chance", primary: onside }), main("kickoff", "Kickoff", "Space", { sub: "Deep kick", primary: !onside })];
    }
    return [main("kickoff", "Continue", "Space", { primary: true })];
  }
  if (info.pendingTwoPt) return [];
  if (phase !== "presnap" && phase !== "dead") return [];

  const out = [];
  const stops = (r) => !!(r && (r.hitsTwoMin || r.expires || r.hitsQuarter));
  if (info.timeout) {
    const urgent = phase === "dead" && !!(info.nextRunoff && info.nextRunoff.expires);
    out.push(tool("timeout", "Timeout", "O", { sub: `${s.timeouts} left`, pips: Math.max(0, Math.min(3, s.timeouts | 0)), primary: urgent, title: `Call timeout (${s.timeouts} left)` }));
  }
  if (info.spike) {
    const r = runoffWords(info.spikeRunoff);
    out.push(tool("spike", "Spike", "X", { sub: r.text || "Stop clock", tone: r.tone, title: `Spike the ball to stop the clock${r.long ? `. ${r.long}` : ""}` }));
  }
  if (info.kneelOffered) {
    out.push(tool("kneel", "Kneel", "N", kneelWords(info)));
  }
  const kr = info.kickRunoff;
  const k = runoffWords(kr);
  if (info.fg && info.fgInfo) {
    const pct = Math.round(info.fgInfo.p * 100);
    const sub = stops(kr) ? k.text : `${pct}%${kr ? ` · ${k.text}` : ""}`;
    out.push(tool("fg", `${info.fgInfo.dist}-yd FG`, "G", { sub, tone: k.tone, title: `${info.fgInfo.dist}-yard field goal, ${pct}% to make${k.long ? `. ${k.long}` : ""}` }));
  }
  if (info.punt) out.push(tool("punt", "Punt", "U", { sub: k.text || "Kick away", tone: k.tone, title: `Send out the punt team${k.long ? `. ${k.long}` : ""}` }));
  out.push(tool("tempo", "Tempo", tempoKey, { sub: info.tempo ? "Hurry-up" : "Huddle", on: !!info.tempo, title: info.tempo ? "Hurry-up, no huddle. Switch to huddling" : "Huddling between plays. Switch to hurry-up" }));
  return out;
}
