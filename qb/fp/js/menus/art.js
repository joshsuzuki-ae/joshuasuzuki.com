// Drawn art for the hub: the stand-in stadium, route diagrams, the field strip.
import { svg } from "./kit.js";

// A night bowl in CSS and SVG, shown until the 3D stadium is drawn.
export function fallbackStadium() {
  const wrap = document.createElement("div");
  wrap.className = "hb-fallback";
  wrap.setAttribute("aria-hidden", "true");
  const lines = [];
  for (let i = -8; i <= 8; i++) lines.push(svg("path", { d: `M${800 + i * 70} 470 L${800 + i * 260} 900`, class: "fb-line" }));
  for (const y of [500, 540, 595, 670, 770]) lines.push(svg("path", { d: `M-100 ${y} H1700`, class: "fb-line" }));
  const bank = (x, y) => {
    const g = svg("g", { transform: `translate(${x} ${y})` });
    g.append(svg("ellipse", { rx: 260, ry: 150, class: "fb-halo" }));
    for (let r = 0; r < 3; r++) for (let c = -5; c <= 5; c++) g.append(svg("circle", { cx: c * 16, cy: r * 14, r: 5, class: "fb-lamp" }));
    return g;
  };
  const s = svg(
    "svg",
    { viewBox: "0 0 1600 900", preserveAspectRatio: "xMidYMid slice" },
    svg(
      "defs",
      {},
      svg("radialGradient", { id: "hb-halo" }, svg("stop", { offset: "0", "stop-color": "#dfe9ff", "stop-opacity": "0.55" }), svg("stop", { offset: "1", "stop-color": "#dfe9ff", "stop-opacity": "0" })),
      svg("linearGradient", { id: "hb-turf", x1: 0, y1: 0, x2: 0, y2: 1 }, svg("stop", { offset: "0", "stop-color": "#1d4a2c" }), svg("stop", { offset: "1", "stop-color": "#0b1f13" })),
      svg("linearGradient", { id: "hb-bowl", x1: 0, y1: 0, x2: 0, y2: 1 }, svg("stop", { offset: "0", "stop-color": "#1a2030" }), svg("stop", { offset: "1", "stop-color": "#2a2230" }))
    ),
    svg("path", { d: "M-50 120 Q800 330 1650 120 V520 H-50z", fill: "url(#hb-bowl)" }),
    [0, 1, 2, 3, 4, 5, 6].map((i) => svg("path", { d: `M-50 ${150 + i * 48} Q800 ${350 + i * 18} 1650 ${150 + i * 48}`, class: i === 3 ? "fb-ribbon" : "fb-tier" })),
    svg("path", { d: "M-50 470 Q800 440 1650 470 V950 H-50z", fill: "url(#hb-turf)" }),
    lines,
    bank(260, 110),
    bank(1340, 110),
    bank(800, 150)
  );
  wrap.append(s);
  return wrap;
}

// A chalk diagram in each book's manner. Coordinates in a 320×200 box, line of scrimmage at y=150.
const PLAYS = {
  shanahan: { ol: 160, qb: 164, men: [[70, 150, "M70 150 L70 90 L150 40"], [250, 150, "M250 150 L250 110 L110 100"], [205, 156, "M205 156 L215 120 L285 105"], [160, 182, "M160 182 Q120 185 80 150"]] },
  mcvay: { ol: 160, qb: 164, men: [[95, 150, "M95 150 L95 60 L60 30"], [112, 158, "M112 158 L112 80 L200 80"], [225, 150, "M225 150 L225 70 L180 30"], [160, 182, "M160 182 Q230 185 270 120"]] },
  mccarthy: { ol: 160, qb: 180, men: [[40, 150, "M40 150 L40 128 L90 90"], [85, 156, "M85 156 L85 135 L30 125"], [280, 150, "M280 150 L280 128 L230 90"], [235, 156, "M235 156 L235 135 L290 125"]] },
  reid: { ol: 150, qb: 180, men: [[50, 150, "M50 150 L50 115 L170 110"], [225, 150, "M225 150 L215 120 L90 122"], [245, 158, "M245 158 L250 80 L295 50"], [205, 160, "M205 160 Q240 170 290 140"], [125, 180, "M125 180 L140 140 L120 100 L150 95"]] },
  johnson: { ol: 160, qb: 164, men: [[60, 150, "M60 150 L60 100 L230 45"], [260, 150, "M260 150 L260 100 L90 45"], [205, 156, "M205 156 L205 40"], [160, 182, "M160 182 L190 160 L270 140"]] },
};

export function routeArt(id) {
  const p = PLAYS[id] || PLAYS.reid;
  const s = svg("svg", { class: "hb-routes", viewBox: "0 0 320 200", preserveAspectRatio: "xMidYMid meet", "aria-hidden": "true" });
  for (let y = 30; y < 200; y += 30) s.append(svg("path", { d: `M-200 ${y} H520`, class: y === 150 ? "los" : "yd" }));
  for (let i = -2; i <= 2; i++) s.append(svg("circle", { cx: p.ol + i * 15, cy: 154, r: 5, class: "ol" }));
  s.append(svg("circle", { cx: p.ol, cy: p.qb + 2, r: 5, class: "ol" }));
  p.men.forEach(([x, y, d], i) => {
    s.append(svg("path", { d, class: i === 0 ? "rt hot" : "rt", pathLength: 1 }), svg("circle", { cx: x, cy: y, r: 6, class: i === 0 ? "man hot" : "man" }));
  });
  return s;
}

// Where the ball sits on a 100-yard strip, driving right.
export function fieldStrip(los) {
  const s = svg("svg", { class: "hb-field", viewBox: "0 0 240 28", preserveAspectRatio: "none", "aria-hidden": "true" });
  const x = (y) => 20 + y * 2;
  s.append(svg("rect", { x: 0, y: 0, width: 240, height: 28, class: "turf" }));
  s.append(svg("rect", { x: 0, y: 0, width: 20, height: 28, class: "ez us" }), svg("rect", { x: 220, y: 0, width: 20, height: 28, class: "ez them" }));
  s.append(svg("rect", { x: x(los), y: 0, width: x(100) - x(los), height: 28, class: "drive" }));
  for (let y = 10; y < 100; y += 10) s.append(svg("path", { d: `M${x(y)} 0 V28`, class: y === 50 ? "yd mid" : "yd" }));
  s.append(svg("path", { d: `M${x(los)} 0 V28`, class: "ball" }));
  return s;
}

// A perspective field for the hero while there is no live frame.
export function heroField() {
  const s = svg("svg", { class: "hb-hero-field", viewBox: "0 0 800 400", preserveAspectRatio: "xMidYMax slice", "aria-hidden": "true" });
  for (let i = -10; i <= 10; i++) s.append(svg("path", { d: `M${400 + i * 30} 170 L${400 + i * 160} 420` }));
  for (let k = 0; k < 9; k++) {
    const y = 170 + Math.pow(k / 8, 1.8) * 240;
    s.append(svg("path", { d: `M0 ${y} H800` }));
  }
  return s;
}
