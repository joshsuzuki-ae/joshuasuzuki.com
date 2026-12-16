// Audition page for the QB1 audio engine: one full snap, start to whistle.
// Serve the repo root (python3 -m http.server 8000) and open
// /scripts/qb-audio/demo.html. `?auto` starts without a click (for recording).
import { createGameAudio } from "../../qb/js/audio/engine.js";
import { buildCall } from "../../qb/js/sim/offense.js";
import { crowdTarget } from "../../qb/js/audio/plan.js";

const audio = createGameAudio({ base: "/qb/audio/" });
const $ = (s) => document.querySelector(s);
const now = $("[data-now]");
const log = $("[data-log]");
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
let t0 = 0;

function show(kind, text) {
  now.innerHTML = "";
  const k = document.createElement("small");
  k.textContent = kind;
  now.append(k, text);
  const li = document.createElement("li");
  const ts = document.createElement("span");
  ts.textContent = `${((performance.now() - t0) / 1000).toFixed(1)}s`;
  li.append(ts, `${kind}: ${text}`);
  log.prepend(li);
}

function situation(s) {
  audio.setSituation(s);
  const t = crowdTarget({ ...SIT, ...s });
  $('[data-m="roar"]').style.width = `${t.roar * 100}%`;
  $('[data-m="chant"]').style.width = `${t.chant * 100}%`;
}

const SIT = { down: 3, togo: 6, offenseHome: false, noise: 1 };

export async function runSnap() {
  t0 = performance.now();
  await audio.load();
  audio._seed(() => 0.3);
  situation({ ...SIT, phase: "huddle" });
  show("Crowd", "Third down on the road: DE-FENSE");
  await wait(3.2);

  const call = buildCall({ formation: "gunTrips", dir: 1, concept: "stick", kill: "verts", slide: 1, motion: { label: "Z", type: "across" }, count: 2, system: "westCoast" });
  const text = call.map((t) => t.text).join(", ");
  const c = audio.playCall(call, { down: 3, togo: 6 });
  show(`Coach on the radio (${c.duration.toFixed(1)}s)`, `Third and 6. ${text}`);
  await c.ended;
  await wait(0.5);

  show("QB", "Breaks the huddle: on two");
  await wait(audio.qb.breakHuddle(2) + 0.6);
  situation({ ...SIT, phase: "line" });
  show("Crowd", "At the line: the building gets loud");
  await wait(2.2);
  show("QB", "Mike ID: 54 is the Mike");
  await wait(audio.qb.mike(54) + 0.2);
  show("QB", "Slide right: Ram");
  await wait(audio.qb.slide(1) + 0.9);
  show("QB", "Dummy call: a spare code");
  await wait(audio.qb.code("Peoria") + 0.8);
  show("QB", "Hard count");
  await wait(audio.qb.hardCount("Blue 80! Blue 80! HUT!") + 1.0);
  show("QB", "Cadence: set, hut... hut (on two)");
  await wait(audio.qb.hut({ first: true }) + 0.35);
  audio.qb.hut();
  await wait(0.18);
  audio.sfx("snap");
  audio.sfx("lineClash", { delay: 0.12 });
  situation({ ...SIT, phase: "live" });
  show("Field", "Snap. The line clashes");
  await wait(1.0);
  audio.sfx("hit", { gainValue: 0.6 });
  await wait(1.1);
  show("Field", "Edge rusher wins: sack");
  audio.sfx("sack");
  await wait(0.25);
  audio.react("sack");
  situation({ ...SIT, phase: "dead" });
  show("Crowd", "Home crowd erupts");
  await wait(0.9);
  audio.sfx("whistle");
  show("Field", "Whistle: play over");
  await wait(4.5);
  show("Done", "Fourth down");
  return { callDuration: c.duration, missing: c.missing };
}

$("[data-go]").addEventListener("click", () => {
  audio.unlock();
  runSnap();
});
window.qbAudio = audio;
window.runSnap = runSnap;
if (new URLSearchParams(location.search).has("auto")) {
  window.addEventListener("load", () => {
    audio.unlock();
    window.snapDone = runSnap();
  });
}
