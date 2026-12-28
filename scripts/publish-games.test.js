"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.resolve(__dirname, "..");

// The AWS CLI's filters: the last pattern that matches decides.
function included(file, filters) {
  let keep = true;
  for (const [kind, pattern] of filters) {
    const source = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    if (new RegExp(`^${source}$`).test(file)) keep = kind === "--include";
  }
  return keep;
}

function publish() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "publish-games-"));
  const log = path.join(dir, "calls");
  const fake = path.join(dir, "aws");
  fs.writeFileSync(fake, `#!/usr/bin/env bash\nprintf '%s\\x1f' "$@" >> "${log}"\necho >> "${log}"\n`);
  fs.chmodSync(fake, 0o755);
  execFileSync("bash", ["scripts/publish-games.sh", "bucket", "games"], {
    cwd: ROOT,
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
  });
  const calls = fs.readFileSync(log, "utf8").trim().split("\n").map((line) => line.split("\x1f").slice(0, -1));
  fs.rmSync(dir, { recursive: true });
  return calls;
}

function filtersOf(args) {
  const filters = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--include" || args[i] === "--exclude") filters.push([args[i], args[i + 1]]);
  }
  return filters;
}

test("every game file is uploaded once with its Cache-Control, notes and dev pages never", () => {
  const uploads = publish().filter((args) => args[0] === "s3" && args[1] === "cp");
  const files = execFileSync("git", ["ls-files", "qb", "hc", "playbook"], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
  files.push("qb/fp/dev/trial.html", "qb/notes.md", "qb/dev/font.woff2");
  let shipped = 0;
  for (const file of files) {
    const [game, ...rest] = file.split("/");
    const rel = rest.join("/");
    const hits = uploads.filter((args) => args[2] === game && included(rel, filtersOf(args)));
    if (rel.endsWith(".md") || `/${rel}`.includes("/dev/")) {
      assert.equal(hits.length, 0, `${file} must stay out of the bucket`);
      continue;
    }
    assert.equal(hits.length, 1, `${file} is uploaded once`);
    const cache = hits[0][hits[0].indexOf("--cache-control") + 1];
    const expected = rel.endsWith(".html")
      ? "no-cache, no-store, must-revalidate"
      : rel.endsWith(".woff2")
        ? "public, max-age=604800"
        : "no-cache";
    assert.equal(cache, expected, file);
    shipped++;
  }
  assert.ok(shipped > 0);
});

test("both deploys keep notes and dev pages out and publish games the same way", () => {
  for (const file of [".github/workflows/deploy.yml", "deploy.sh"]) {
    const text = fs.readFileSync(path.join(ROOT, file), "utf8");
    for (const pattern of ["*.md", "dev/*", "*/dev/*"]) {
      assert.ok(text.includes(`--exclude "${pattern}"`), `${file} excludes ${pattern}`);
      assert.ok(text.includes(`--include "${pattern}"`), `${file} purges ${pattern}`);
    }
    assert.ok(text.includes('./scripts/publish-games.sh "${S3_BUCKET}" "${GAMES_PREFIX}"'), file);
  }
});
