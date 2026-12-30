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
