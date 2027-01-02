// What one player's body should be doing this frame. The choice between
// locomotion and the bridge, the hand targets and the hold on the ball all
// read this. It uses only the present and the past: a throw is known once
// the quarterback loads up.
import { overShoulder, releaseLag, playLead, isFlip } from "../../js/gameday/motion.js";
import { snapDuration, snapBall } from "../../js/gameday/ball.js";
import { clamp, smooth } from "./locomotion/math.js";

// Pose kinds locomotion may take. Anything else stays on the bridge.
export const FREE = new Set(["run", "stand", "backpedal", "shuffle", "carry", "rush", "wait"]);
const TWO_HANDS = new Set(["clap", "huddle", "huddleQb", "qbGun", "qbUnder", "mesh", "ride", "flip", "catch", "pocket", "load", "throw"]);
const STANCE = new Set(["three", "two", "wr", "rb", "lb", "db"]);
const GET_UP = 0.45; // seconds captured.js takes off the turf without changing its key

export const createIntent = () => ({
  source: "bridge", // "locomotion" | "bridge"
  legs: false, // locomotion has his legs
  over: "", // part of him the bridge keeps over those legs: "upper" or "right"
  why: "", // what keeps him on the bridge
  x: 0, y: 0, vx: 0, vy: 0, face: 0, speed: 0,
  kind: "", key: "", stance: "", down: false, eyes: false,
  look: 0, chest: 0, bow: 0,
  rising: 0, floored: false,
  hands: { pin: 0, world: 0, meet: 0, press: 0, open: 0, reach: 0 },
  ball: { held: false, on: 0, style: "", both: 0 },
  partner: null, // { id, role } of the other man in a contact
});

// Whether the holder has the ball in his hands, as the game draws it.
export function inHands(s, holder, p, lead) {
  if (!holder || holder.id !== p.id || s.phase === "presnap") return false;
  const b = s.ball;
  if (b.state !== "held" && b.state !== "carried") return false;
  return !snapBall(s, null, [0, 0, 0], lead, { qbHeld: p === s.qb });
}

// it: driver item. f: { play, ctx, holder, dt, cut, made(id), down(id) }.
export function readIntent(o, it, f) {
  const p = it.p, q = it.pose, s = f.play, ctx = f.ctx, b = s.ball, key = (o.key = f.made(p.id) || "pose"), kind = (o.kind = q.kind || "stand");
  const dead = s.phase === "dead", slow = !dead ? 1 : ctx.replay ? 0 : Math.max(0, 1 - (ctx.deadFor || 0) * 2.2), v = it.v || it.joltV;
  const lead = playLead(ctx);
  o.x = it.x; o.y = it.y; o.vx = v ? v[0] : (p.vx || 0) * slow; o.vy = v ? v[1] : (p.vy || 0) * slow;
  if (it.swayV) { o.vx += it.swayV[0]; o.vy += it.swayV[1]; }
  o.face = Number.isFinite(q.face) ? q.face : Number.isFinite(p.facing) ? p.facing : 0;
  if (it.bend) o.face += it.bend;
  const sp = (o.speed = Math.hypot(o.vx, o.vy));
  o.down = kind === "down" || !!f.down(p.id) || key === "up" || key === "sitUp";
  o.eyes = !!it.headless;
  o.stance = STANCE.has(kind) ? kind : "";
  o.partner = q.handTarget || null;
  if (f.cut) { o.rising = 0; o.floored = false; }
  o.rising = Math.max(0, o.rising - f.dt);
  const floored = kind === "down" && q.role === "floored";
  if (o.floored && !floored && !o.down) o.rising = GET_UP;
  o.floored = floored;
  const catching = key.endsWith(":catch") || kind === "catch";

  // The ball. Close the hands just before the snap arrives and keep the
  // throwing hand closed until it has gone.
  const held = inHands(s, f.holder, p, ctx.lead || 0);
  const lag = isFlip(s) ? 0 : releaseLag(b);
  const since = s.throwInfo ? s.t - s.throwInfo.t + lead : -1;
  const swing = p === s.qb && b.state === "air" && kind === "throw" && since >= 0 && since < lag + 0.02;
  const arriving = f.holder === p && p === s.qb && s.phase === "live" && b.state === "held" && !s.carrier && s.t + lead > snapDuration(s) * 0.55;
  const on = (held || arriving || swing) && s.phase !== "presnap";
  const both = kind === "load" || kind === "throw" ? 0 : q.tuck != null ? clamp(q.tuck, 0, 1) : q.grip === "both" || kind === "catch" || kind === "pocket" ? 1 : 0;
  let style = "";
  if (on) {
    if (kind === "throw") style = since > lag * 0.45 ? "release" : "load";
    else if (kind === "load") style = "load";
    else if (o.eyes) style = "eyes";
    else if (kind === "ride" || kind === "flip" || kind === "mesh" || (kind === "pocket" && s.qbPulled)) style = "belly";
    else style = both > 0.5 ? (kind === "pocket" ? "pocket" : "both") : "tuck";
  }
  o.ball.held = held; o.ball.on = on ? 1 : 0; o.ball.style = style; o.ball.both = both;

  [o.chest, o.look] = Math.abs(q.look || 0) > 0.01 || q.chest != null ? overShoulder(q.look || 0, q.chest ?? null) : [0, 0];
  o.bow = q.low ? 1 - smooth(2.2, 3.2, sp) : 0;

  const H = o.hands, role = o.partner ? o.partner.role : "";
  const contact = !!role && role !== "sackReach";
  H.world = 0;
  if (kind === "catch" && b.state === "air") H.world = 1 - smooth(0.02, 0.28, b.T - (s.t - b.releaseT) - lead);
  else if (kind === "carry" && s.catchFrom && s.catchFrom.id === p.id) H.world = 1 - smooth(0, 0.15, s.t - s.catchFrom.t + lead + (dead && !ctx.replay ? ctx.deadFor || 0 : 0));
  else if (kind === "ride") H.world = 0.5;
  H.pin = contact || (kind === "catch" && b.state === "air") ? 1 : Math.min(1, H.world * 3);
  H.meet = TWO_HANDS.has(kind) || catching || (on && both > 0) || !!q.grip ? 1 : 0;
  H.press = contact ? 1 : 0;
  H.open = catching ? 1 : role === "sackReach" || (kind === "qbGun" && s.phase === "presnap") ? 0.8 : 0;
  H.reach = q.reach > 0.03 ? smooth(0.03, 0.2, q.reach) : 0;

  const gait = key.startsWith("free") || key.startsWith("still") || (key.startsWith("held") && (kind === "carry" || (kind === "rush" && sp > 2 && !(q.rise < 0.5))));
  o.why = o.eyes ? "eyes" : o.down ? "down" : o.rising > 0 ? "rising" : Math.abs(q.fall || 0) > 0.05 ? "fall"
    : catching ? "catch" : !FREE.has(kind) ? kind : !gait ? (kind === "rush" ? "rush" : key)
    : q.engaged || role ? "contact" : (q.freed && q.freed.by) || q.beaten ? "shed"
    : it.v && !dead ? "shoved" : on && kind !== "carry" ? "ball" : q.rise < 0.5 ? "rise" : "";
  o.over = o.why === "catch" && gait ? "upper" : !o.why && H.reach > 0 && !on ? "right" : "";
  o.source = o.why ? "bridge" : "locomotion";
  o.legs = !o.why || o.over === "upper";
  return o;
}
