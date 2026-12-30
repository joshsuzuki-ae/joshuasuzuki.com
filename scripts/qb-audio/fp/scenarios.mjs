// What bench.mjs renders. Each step is [seconds, code]; `win` is the window measured.
const CALL = "12 Tight Right, Shift to Bunch, Y Orbit, 6-Jet Long Dig";
const sit = (home, down, phase) => `a.setSituation({down:${down},togo:8,offenseHome:${home},phase:"${phase}",noise:${home ? 0.4 : 0.8},redZone:false,lateClose:false,playClock:null});`;
const call = `a.playCall("${CALL}",{down:3,togo:8});`;
const line = [[4, "a.qb.mike(54);"], [6, "a.qb.slide(1);"]];

export const scenarios = [];
const add = (name, len, steps, win, extra = {}) => scenarios.push({ name, len, steps, win, ...extra });

for (const [h, d, p] of [[1, 1, "huddle"], [1, 1, "live"], [0, 3, "line"], [0, 3, "live"]]) add(`crowd-${h ? "home" : "road"}-d${d}-${p}`, 10, [[0, sit(h, d, p)]], [4, 6]);
add("voice-coach", 10, [[0, sit(1, 1, "huddle")], [1, call]], [1, 4.5], { solo: "voice" });
add("voice-relay", 8, [[0, sit(1, 1, "huddle")], [1, `a.playRelay("${CALL}");`]], [1, 2.8], { solo: "voice" });
add("voice-line", 8, [[0, sit(1, 1, "line")], ...line], [4, 3.1], { solo: "voice" });
add("mix-road-d3-line", 10, [[0, sit(0, 3, "line")], ...line], [4, 3.1]);
for (const s of ["whistle", "whistleShort", "snap", "throw", "catch", "hit", "sack", "lineClash", "bounce"]) add(`sfx-${s}`, 3, [[0.5, `a.sfx("${s}");`]], [0.4, 2], { solo: "effects" });
for (const [h, k] of [[1, "td"], [1, "bigPlay"], [1, "sack"], [0, "sack"]]) add(`react-${h ? "home" : "road"}-${k}`, 9, [[0, sit(h, 3, "live")], [4, `a.react("${k}");`]], [4, 3]);
add("worst-case-stack", 9, [[0, sit(0, 3, "live")], [4, `a.sfx("whistle"); a.sfx("sack"); a.sfx("catch"); a.react("int"); a.qb.hardCount("Blue 80! Blue 80! HUT!");`]], [4, 3]);

// Transitions.
add("pause-held", 10, [[0, sit(0, 3, "line")], [4, "a.setPaused(true);"]], [5.5, 4]);
add("pause-and-back", 10, [[0, sit(1, 1, "huddle")], [3, call], [5, "a.setPaused(true);"], [7, "a.setPaused(false);"]], [3, 7]);
add("call-cut", 6, [[0, sit(1, 1, "huddle")], [1, call], [2.35, "a.stopCall();"]], [1, 3], { solo: "voice" });
add("slow-motion", 10, [[0, sit(0, 3, "live")], [4, "a.setFocus(1);"], [8, "a.setFocus(0);"]], [5, 3]);

// Interface.
const CUES = ["move", "select", "start", "back", "open", "close", "tab", "toggleOn", "toggleOff", "adjust", "error", "notify", "arm", "scrub"];
add("ui-tour", 12, CUES.map((c, i) => [0.5 + i * 0.8, `ui.cue("${c}");`]), [0.4, 11.5], { solo: "ui", fpOnly: true });
for (const c of ["select", "start", "notify"]) add(`ui-${c}`, 2, [[0.5, `ui.cue("${c}");`]], [0.4, 1.5], { solo: "ui", fpOnly: true });
for (const t of ["good", "even", "bad"]) add(`end-${t}`, 4, [[0.3, `sound.finish("${t}");`]], [0.3, 3.5], { solo: "effects", fpOnly: true });
add("volume-half", 10, [[0, sit(0, 3, "live") + 'ui.setVolume("master", 0.5);']], [4, 6], { fpOnly: true });

// The recorded bank, one sound at a time, and whole plays.
add("crowd-home-d1-line", 10, [[0, sit(1, 1, "line")]], [4, 6]);
add("crowd-road-d1-huddle", 10, [[0, sit(0, 1, "huddle")]], [4, 6]);
add("crowd-home-lift", 10, [[0, sit(1, 1, "live")], [3, "sound.stage.crowd.setLift(0.45);"]], [5, 5], { fpOnly: true });
add("sfx-tick", 2, [[0.5, 'a.sfx("tick",{accent:true});']], [0.4, 1], { solo: "effects" });
add("sfx-clap", 2, [[0.5, 'a.sfx("teamClap");']], [0.4, 1], { solo: "effects" });
const FIELD = ["snap", "snapUnder", "throw", "lob", "catch", "tip", "bounce", "handoff", "kick", "hit", "hitHeavy", "hitLight", "clash", "scuffle", "sack", "bodyfall", "slide", "step", "stepWet", "stepSnow", "plant", "gear", "breath", "whistle", "whistleLong", "clap", "heartbeat", "slowIn", "slowOut", "whoosh"];
add("field-tour", FIELD.length * 1.6 + 1, FIELD.map((n, i) => [0.5 + i * 1.6, `sound.stage.field.play("${n}");`]), [0, FIELD.length * 1.6], { solo: "effects", fpOnly: true, parts: FIELD.map((n, i) => [n, 0.4 + i * 1.6, 1.5]) });
for (const [n, x, y] of [["left", 14, 5], ["right", 39, 5], ["far", 26.65, 35], ["behind", 26.65, -15]]) add(`place-${n}`, 3, [[0.5, `sound.stage.field.play("hit",{x:${x},y:${y}});`]], [0.4, 2], { solo: "effects", fpOnly: true });
for (const [h, k] of [[1, "firstDown"], [1, "complete"], [1, "incomplete"], [1, "int"], [0, "td"], [0, "incomplete"], [0, "int"]]) add(`react-${h ? "home" : "road"}-${k}`, 9, [[0, sit(h, 3, "live")], [4, `a.react("${k}");`]], [4, 3]);
for (const kind of ["rain", "wind", "snow"]) add(`weather-${kind}`, 10, [[0, sit(1, 1, "huddle")]], [4, 6], { solo: "effects", fpOnly: true, game: { weather: { kind, mph: kind === "wind" ? 20 : 8, wind: { x: 5, y: 2 } } } });
add("slow-in-out", 6, [[0, sit(1, 1, "live")], [1, "a.setFocus(1);"], [4, "a.setFocus(0);"]], [1, 4], { solo: "effects", fpOnly: true });
add("replay-in", 3, [[0.5, 'app.state.phase="dead"; app.loopReplay={speed:1,paused:false}; flow.loopTape={t:0};']], [0.4, 2], { solo: "effects", fpOnly: true });
for (const [n, date, book, how] of [["big", "2026-12-29", "reid", "best"], ["pick", "2026-12-29", "mcvay", "lob"], ["scramble", "2026-12-29", "johnson", "run"], ["sack-road", "2026-12-27", "shanahan", "hold"], ["miss-road", "2026-12-28", "mccarthy", "lob"]]) {
  add(`play-${n}`, 18, [], [3, 8], { play: { date, book, how, at: 3 } });
}
add("play-big-field", 12, [], [3, 8], { play: { date: "2026-12-29", book: "reid", how: "best", at: 3 }, solo: "effects" });
