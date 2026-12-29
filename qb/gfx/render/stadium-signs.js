// Everything lettered in the stadium: video boards, ribbon boards, wall
// padding and banners. Words and plain shapes only; the businesses named
// are made up.
import { THREE, dice } from "./shared.js";
import { FONT } from "../turf/marks.js";
import { ATLAS, signs } from "./stadium-build.js";
import { boardLines } from "../../js/gameday/stadium.js";

const SANS = "'Helvetica Neue', Helvetica, Arial, sans-serif", SERIF = "Georgia, 'Times New Roman', serif";
const INK = "#0d1118";

const luminance = (hex) => { const c = new THREE.Color(hex); return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; };
const onColor = (hex) => (luminance(hex) > 0.32 ? INK : "#f4f4f2");
const tint = (hex, to, k) => `#${new THREE.Color(hex).lerp(new THREE.Color(to), k).getHexString()}`;

// Given `only`, a list of group names, repaints just those onto `cv`.
function paint(cv, { theme, snap }, only = null) {
  const g = cv.getContext("2d");
  // A message of the game's own, such as the score between possessions.
  const said = snap.board && snap.board.main ? boardLines(snap) : null;
  const { boxes } = signs();
  const rnd = dice(12);
  const P = theme.home.primary, Q = theme.home.secondary || "#c8c8c8", A = theme.away.primary;
  const deep = tint(P, INK, 0.82), mid = tint(P, INK, 0.4);
  const home = (theme.home.label || "HOME").toUpperCase(), away = (theme.away.label || "AWAY").toUpperCase();
  const dd = `${["1ST", "2ND", "3RD", "4TH"][(snap.down || 1) - 1] || "1ST"} & ${snap.los + snap.togo >= 100 ? "GOAL" : Math.max(1, Math.round(snap.togo ?? 10))}`;

  const each = (name, fn) => (only && !only.includes(name) ? [] : boxes[name]).forEach(([x, y, w, h], i) => {
    if (only && name === "ribbon" && i % 4 !== 2) return;
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.translate(x, y); fn(w, h, i); g.restore();
  });
  const fill = (c, x, y, w, h) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  const grad = (x, y, w, h, c0, c1, diag = 0) => { const l = g.createLinearGradient(x, y, x + w * diag, y + h); l.addColorStop(0, c0); l.addColorStop(1, c1); fill(l, x, y, w, h); };
  const text = (s, x, y, size, c, { font = `800 ${size}px ${FONT}`, max = 4000, align = "center", track = 0 } = {}) => {
    g.font = font; g.fillStyle = c; g.textAlign = align; g.textBaseline = "middle";
    if ("letterSpacing" in g) g.letterSpacing = `${track}px`;
    g.fillText(s, x + (align === "center" ? track / 2 : 0), y + size * 0.04, max);
    if ("letterSpacing" in g) g.letterSpacing = "0px";
  };
  const IT = (s) => `italic 700 ${s}px ${FONT}`, LT = (s) => `600 ${s}px ${FONT}`;
  const slants = (w, h, n, c) => {
    g.fillStyle = c;
    for (let i = 0; i < n; i++) { const x = rnd() * (w + h) - h, k = 10 + rnd() * 90; g.beginPath(); g.moveTo(x, h); g.lineTo(x + h * 0.6, 0); g.lineTo(x + h * 0.6 + k, 0); g.lineTo(x + k, h); g.fill(); }
  };
  const chev = (x, y, s, c, dir = 1) => { g.fillStyle = c; g.beginPath(); g.moveTo(x, y - s); g.lineTo(x + dir * s * 0.5, y - s); g.lineTo(x + dir * s * 1.2, y); g.lineTo(x + dir * s * 0.5, y + s); g.lineTo(x, y + s); g.lineTo(x + dir * s * 0.7, y); g.fill(); };

  // Made-up advertisers, each with its own type.
  const ADS = [
    ["#12324a", "#f3efe6", "Northline Rail", (s) => `600 ${s * 0.72}px ${SANS}`, "ACROSS THE PLAINS BY DAY OR NIGHT"],
    ["#e9e4d8", "#8a2d1c", "KESTREL COFFEE", (s) => `700 ${s * 0.7}px ${SERIF}`, "SLOW ROASTED"],
    ["#0f5c55", "#ffffff", "verde&co", (s) => `italic 700 ${s * 0.85}px ${SERIF}`, "GARDEN SUPPLY"],
    ["#e8a317", "#1b1b1b", "BOLTWAY", (s) => IT(s * 1.05), "HARDWARE & TOOL"],
    ["#22252b", "#7fd1ff", "HALCYON AIR", (s) => `300 ${s * 0.7}px ${SANS}`, "FLY THE QUIET WAY"],
    ["#f2f2f2", "#1d3c8f", "Meridian Bank", (s) => `700 ${s * 0.72}px ${SANS}`, "YOUR NEIGHBORHOOD BANK"],
  ];

  each("ribbon", (w, h, i) => {
    const k = i % 4; // 0 cheer, 1 advert, 2 game, 3 mixed
    if (k === 1 || i === 7 || i === 15) {
      const [bg, fg, name, font, tag] = ADS[[1, 5, 7, 9, 13, 15].indexOf(i)];
      fill(bg, 0, 0, w, h); fill(fg, 0, h - 8, w, 8);
      text(name, w * 0.27, h / 2, 96, fg, { font: font(96), max: 900 });
      fill(fg, w / 2, 28, 4, h - 64);
      text(tag, w * 0.75, h / 2, 54, fg, { font: LT(54), max: 900, track: 6 });
    } else if (k === 0 || i === 11) {
      grad(0, 0, w, h, P, mid); slants(w, h, 26, "rgba(255,255,255,0.07)"); fill(Q, 0, h - 10, w, 10);
      const words = { 0: [home, "FOOTBALL", home], 4: ["DEFENSE", "DEFENSE", "DEFENSE"], 8: ["LOUDER", "LOUDER", "LOUDER"], 11: ["LET'S GO", home, "LET'S GO"], 12: ["GET LOUD", "GET LOUD", "GET LOUD"] }[i];
      words.forEach((s, j) => text(s, (j + 0.5) * (w / 3), h / 2, 104, onColor(P), { font: IT(104), max: 560 }));
    } else if (k === 2) {
      fill(INK, 0, 0, w, h); fill(P, 0, 0, 760, h); fill(Q, 760, 0, 16, h); fill(tint(A, INK, 0.1), 1288, 0, 760, h); fill(Q, 1272, 0, 16, h);
      text(home, 380, h / 2, 84, onColor(P), { max: 680 }); text(said ? said.main : dd, 1024, h / 2, 96, "#fff", { max: 480 }); text(away, 1668, h / 2, 84, onColor(A), { max: 680 });
    } else {
      fill(Q, 0, 0, w, h);
      const c = onColor(Q);
      for (let j = 0; j < 6; j++) { chev(60 + j * 70, h / 2, 40, c); chev(w - 60 - j * 70, h / 2, 40, c, -1); }
      text("GAMEDAY", w / 2, h / 2, 96, c, { max: 1000, track: 14 });
    }
  });

  // Wall padding: 17 yards by 2.7, eight cushions to a panel.
  each("pad", (w, h, i) => {
    fill(i === 1 ? mid : i === 3 ? "#1c2027" : deep, 0, 0, w, h);
    if (i === 1) for (const [y, t] of [[18, 10], [36, 4], [120, 4], [132, 10]]) fill(Q, 0, y, w, t);
    else if (i === 3) { fill(P, 0, 50, w, 60); fill(Q, 0, 44, w, 5); fill(Q, 0, 111, w, 5); }
    else if (i !== 0) {
      const ads = { 4: 0, 6: 1, 8: 2, 9: 3, 10: 4, 11: 5 };
      if (i in ads) {
        const [bg, fg, name, font] = ADS[ads[i]];
        fill(tint(bg, "#555", 0.25), 192, 30, 640, 100); fill(fg, 192, 124, 640, 6);
        text(name, w / 2, 78, 74, fg, { font: font(74), max: 580 });
      } else if (i === 2) {
        fill(mid, 0, 0, w, h); text(home, w / 2, h / 2, 112, onColor(P), { font: IT(112), max: 800 }); fill(Q, 0, 140, w, 12);
      } else if (i === 5) {
        for (let j = 0; j < 9; j++) chev(70 + j * 100, h / 2, 52, j % 3 === 1 ? Q : P);
      } else text("FOOTBALL", w / 2, h / 2, 70, "rgba(255,255,255,0.75)", { font: LT(70), track: 40 });
    }
    for (let x = 0; x < w; x += 128) {
      const l = g.createLinearGradient(x, 0, x + 128, 0);
      l.addColorStop(0, "rgba(0,0,0,0.55)"); l.addColorStop(0.08, "rgba(255,255,255,0.07)"); l.addColorStop(0.5, "rgba(255,255,255,0.02)"); l.addColorStop(0.93, "rgba(0,0,0,0.12)"); l.addColorStop(1, "rgba(0,0,0,0.6)");
      fill(l, x, 0, 128, h); fill("rgba(0,0,0,0.7)", x, 0, 3, h);
    }
    grad(0, 0, w, 22, "rgba(0,0,0,0.5)", "rgba(0,0,0,0)"); grad(0, h - 40, w, 40, "rgba(0,0,0,0)", "rgba(10,8,4,0.55)");
  });

  // Main screens.
  const rays = (w, h, c) => { g.fillStyle = c; for (let j = 0; j < 18; j++) { const a = (j / 18) * 6.283; g.beginPath(); g.moveTo(w / 2, h / 2); g.arc(w / 2, h / 2, 1600, a, a + 0.16); g.fill(); } };
  each("screen", (w, h, i) => {
    if (i === 0 && !said) {
      grad(0, 0, w, h, P, deep, 0.5);
      rays(w, h, "rgba(255,255,255,0.06)");
      const r = g.createRadialGradient(w / 2, 420, 50, w / 2, 420, 900); r.addColorStop(0, "rgba(255,255,255,0.12)"); r.addColorStop(1, "rgba(0,0,0,0.6)"); fill(r, 0, 0, w, h);
      text("GAMEDAY AT HOME", w / 2, 170, 100, "#fff", { font: LT(100), track: 24 });
      text(home, w / 2 + 14, 430 + 14, 380, "rgba(0,0,0,0.5)", { font: IT(380), max: 1800 });
      text(home, w / 2, 430, 380, "#fff", { font: IT(380), max: 1800 });
      fill(Q, 324, 640, 1400, 22);
    } else if (said) {
      grad(0, 0, w, h, mid, "#0e141c", 0.5);
      text(said.top, w / 2, 150, 110, "#fff", { font: LT(110), max: 1800, track: 16 });
      text(said.main, w / 2, 400, 300, "#fff", { font: IT(300), max: 1840 });
      fill(Q, 424, 590, 1200, 14);
      if (said.sub) text(said.sub, w / 2, 700, 110, "#fff", { font: LT(110), max: 1800 });
    } else {
      fill("#0e141c", 0, 0, w, h);
      // A diagram of the field with the ball's spot.
      const fx = 184, fy = 150, fw = 1680, fh = 480;
      fill("#24502a", fx, fy, fw, fh); fill(P, fx, fy, 140, fh); fill(A, fx + fw - 140, fy, 140, fh);
      for (let j = 0; j <= 20; j++) fill(j % 2 ? "rgba(255,255,255,0.35)" : "#fff", fx + 140 + j * 70 - 2, fy, 4, fh);
      const bx = fx + 140 + (snap.los || 50) * 14;
      fill("#3fa0ff", bx - 6, fy, 12, fh); fill("#ffd21f", Math.min(fx + fw - 140, bx + (snap.togo || 10) * 14) - 6, fy, 12, fh);
      text("ON THE FIELD", w / 2, 80, 90, "#fff", { track: 20 });
      text(`${home}  VS  ${away}`, w / 2, 725, 96, "#fff", { font: IT(96), max: 1800 });
    }
    fill(INK, 0, 820, w, 204); fill(P, 0, 820, 720, 204); fill(A, w - 720, 820, 720, 204); fill(Q, 0, 808, w, 12);
    text(home, 360, 922, 130, onColor(P), { max: 640 }); text(said && said.main.length > 9 ? "LIVE" : said ? said.main : dd, w / 2, 922, 150, "#fff", { max: 560 }); text(away, w - 360, 922, 130, onColor(A), { max: 640 });
  });
  each("wing", (w, h, i) => {
    fill(INK, 0, 0, w, h);
    const rows = i ? [["MAKE", Q], ["SOME", "#fff"], ["NOISE", Q]] : [["THIS", "#fff"], ["IS", Q], ["OURS", Q]];
    grad(0, 0, w, 680, tint(P, INK, 0.2), deep); slants(w, h, 10, "rgba(255,255,255,0.06)");
    rows.forEach(([s, c], j) => text(s, w / 2, 150 + j * 200, 190, c === Q && luminance(Q) < 0.25 ? "#fff" : c, { font: IT(190), max: 440 }));
    const [bg, fg, name, font] = ADS[i ? 5 : 1];
    fill(bg, 0, 700, w, 324); text(name, w / 2, 860, 110, fg, { font: font(110), max: 460 });
  });
  each("board", (w, h, i) => {
    const list = [["HOME", P, onColor(P)], ["LOCKER ROOM", INK, "#fff"], ["VISITORS", tint(A, INK, 0.2), onColor(A)], ["FIELD LEVEL", INK, Q], ["EXIT", "#14325a", "#fff"], ["EXIT", "#14325a", "#fff"]];
    const [s, bg, fg] = list[i];
    fill(bg, 0, 0, w, h); fill(i > 3 ? "#fff" : Q, 0, h - 24, w, 24); text(s, w / 2, h / 2 - 10, 150, fg, { max: 440, track: 8 });
  });
  each("banner", (w, h, i) => {
    const bg = i % 2 ? Q : P, fg = onColor(bg);
    fill(bg, 0, 0, w, h); fill(fg, 14, 14, w - 28, 6); fill(fg, 14, h - 60, w - 28, 6); fill(fg, 0, h - 36, w, 36);
    text(["TITLE", "LEAGUE", "CROWN", "HONOR"][i], w / 2, 80, 62, fg, { max: 210 });
    g.strokeStyle = fg; g.lineWidth = 8; g.strokeRect(58, 170, 140, 140); g.lineWidth = 4; g.strokeRect(80, 192, 96, 96);
    for (let j = 0; j < 4; j++) fill(fg, 56 + (j % 2) * 20, 380 + j * 40, 144 - (j % 2) * 40, 14);
  });
  each("low", (w, h, i) => {
    fill(INK, 0, 0, w, h); slants(w, h, 30, "rgba(255,255,255,0.05)"); fill(P, 0, 0, 40, h); fill(P, w - 40, 0, 40, h);
    text(i ? `${home} WELCOMES ${away}` : "LOUDEST HOUSE IN FOOTBALL", w / 2, h / 2, 130, "#fff", { font: IT(130), max: 1360 });
  });
}

export function signTexture(o) {
  const cv = document.createElement("canvas");
  cv.width = cv.height = ATLAS;
  paint(cv, o);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.userData.redraw = (next) => { paint(cv, next, ["ribbon", "screen"]); t.needsUpdate = true; };
  return t;
}
