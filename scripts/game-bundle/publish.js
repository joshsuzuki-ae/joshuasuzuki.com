#!/usr/bin/env node
// Publishes the bundled games under their unlisted prefix.
//
//   node scripts/game-bundle/publish.js <bucket> <prefix> [aws options...]
//
// Hashed files go up before the pages that name them. Files of earlier
// deploys stay for RETAIN_DAYS after they were last current, so a page that
// was open across a deploy can still load its lazy file, workers and assets.
"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { bundleGames, GAMES, PAGES, BUNDLES, IMMUTABLE, NO_STORE } = require("./bundle.js");

const RETAIN_DAYS = 7;
const RETENTION = "retention.json";
const DAY = 24 * 60 * 60 * 1000;

// existing: bundle paths now in the bucket. current: this deploy's.
// previous: the last deploy's record, { current: [...], seen: { path: ms } }.
function planRetention({ existing, current, previous, now }) {
  const before = new Set((previous && previous.current) || []);
  const old = (previous && previous.seen) || {};
  const keep = new Set(current);
  const seen = {};
  const drop = [];
  for (const file of current) seen[file] = now;
  for (const file of existing) {
    if (keep.has(file)) continue;
    const last = before.has(file) || typeof old[file] !== "number" ? now : old[file];
    if (now - last > RETAIN_DAYS * DAY) drop.push(file);
    else seen[file] = last;
  }
  return { record: { current: [...current].sort(), seen }, drop };
}

async function publish({ bucket, prefix, aws, root = path.resolve(__dirname, "../.."), now = Date.now() }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "game-bundles-"));
  const out = path.join(tmp, "site");
  try {
    const built = await bundleGames({ root, out, prefix });
    const key = (file) => `${prefix}/${file}`;
    const put = (file, body, cache, type) =>
      aws(["s3api", "put-object", "--bucket", bucket, "--key", file, "--body", body, "--cache-control", cache, "--content-type", type]);

    for (const game of ["qb", "hc", "playbook"]) {
      try { aws(["s3", "rm", `s3://${bucket}/${game}`]); } catch {}
      try { aws(["s3", "rm", `s3://${bucket}/${game}/`, "--recursive"]); } catch {}
    }

    const recordKey = key(`${GAMES[0]}/${BUNDLES}/${RETENTION}`);
    const existing = [];
    for (const game of GAMES) {
      const listed = aws(["s3api", "list-objects-v2", "--bucket", bucket, "--prefix", key(`${game}/${BUNDLES}/`), "--output", "json"]);
      const contents = (listed.trim() && JSON.parse(listed).Contents) || [];
      for (const o of contents) if (o.Key !== recordKey) existing.push(o.Key.slice(prefix.length + 1));
    }
    let previous = null;
    const recordFile = path.join(tmp, RETENTION);
    try {
      aws(["s3api", "get-object", "--bucket", bucket, "--key", recordKey, recordFile]);
      previous = JSON.parse(fs.readFileSync(recordFile, "utf8"));
    } catch {
      previous = null;
    }

    for (const game of GAMES) {
      aws(["s3", "cp", path.join(out, game, BUNDLES), `s3://${bucket}/${key(`${game}/${BUNDLES}/`)}`, "--recursive", "--cache-control", IMMUTABLE, "--only-show-errors"]);
    }

    // The unbundled files stay at their old addresses for pages opened
    // before bundling and for the development pages.
    for (const game of GAMES) {
      const excludes = [`${BUNDLES}/*`];
      for (const { page } of PAGES) {
        if (!page.startsWith(`${game}/`)) continue;
        const file = page.slice(game.length + 1);
        excludes.push(file);
        // A nested page's aliases sit inside the synced folder.
        const dir = path.posix.dirname(file);
        if (dir !== ".") excludes.push(dir, `${dir}/`);
      }
      aws(["s3", "sync", path.join(out, game), `s3://${bucket}/${key(`${game}/`)}`, "--delete", ...excludes.flatMap((e) => ["--exclude", e])]);
    }

    const html = "text/html; charset=utf-8";
    for (const { page } of PAGES) {
      const body = path.join(out, page);
      const dir = key(path.posix.dirname(page));
      for (const k of [key(page), dir, `${dir}/`]) put(k, body, NO_STORE, html);
    }

    const hc = path.join(root, "hc");
    if (fs.existsSync(hc)) {
      aws(["s3", "sync", hc, `s3://${bucket}/${key("hc/")}`, "--delete"]);
      const body = path.join(hc, "index.html");
      if (fs.existsSync(body)) for (const k of [key("hc"), key("hc/")]) put(k, body, NO_STORE, html);
    }

    const { record, drop } = planRetention({ existing, current: built.files, previous, now });
    for (let i = 0; i < drop.length; i += 1000) {
      const Objects = drop.slice(i, i + 1000).map((f) => ({ Key: key(f) }));
      aws(["s3api", "delete-objects", "--bucket", bucket, "--delete", JSON.stringify({ Objects, Quiet: true })]);
    }
    fs.writeFileSync(recordFile, JSON.stringify(record));
    put(recordKey, recordFile, NO_STORE, "application/json");
    console.log(`Published ${built.files.length} hashed game files; removed ${drop.length} retired ones.`);
    return built;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

module.exports = { publish, planRetention, RETAIN_DAYS };

if (require.main === module) {
  const [bucket, prefix, ...extra] = process.argv.slice(2);
  if (!bucket || !prefix) {
    console.error("usage: node scripts/game-bundle/publish.js <bucket> <prefix> [aws options...]");
    process.exit(2);
  }
  const aws = (args) => execFileSync("aws", [...args, ...extra], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  publish({ bucket, prefix, aws }).catch((e) => {
    console.error(e.stderr || e);
    process.exit(1);
  });
}
