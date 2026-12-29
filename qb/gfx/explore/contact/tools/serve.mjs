// Static server for the repo with optional overrides: node serve.mjs port [charsDir]
import http from "node:http"; import fs from "node:fs"; import path from "node:path";
const root = new URL("../../../../../", import.meta.url).pathname;
const port = +(process.argv[2] || 8741), chars = process.argv[3];
const T = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
http.createServer((q, s) => {
  let u = decodeURIComponent(q.url.split("?")[0]);
  if (u.endsWith("/")) u += "index.html";
  let f = path.join(root, u);
  const m = chars && u.match(/assets\/characters\/(\w+\.glb)$/);
  if (m) f = path.join(chars, m[1]);
  fs.readFile(f, (e, d) => { if (e) { s.writeHead(404); s.end(); return; } s.writeHead(200, { "content-type": T[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" }); s.end(d); });
}).listen(port);
