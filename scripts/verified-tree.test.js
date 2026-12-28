"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { CHECKS, checkedOutCommit, findVerifiedTree } = require("./verified-tree.js");

const ROOT = path.resolve(__dirname, "..");
const REPO = "owner/site";
const sha = (c) => c.repeat(40);
const MERGED = sha("a");
const BASE = sha("b");
const HEAD = sha("c");
const TESTED = sha("d");
const TREE = sha("e");
const OTHER_TREE = sha("f");

function checkoutLog(commit, ref, extra = []) {
  const lines = [
    "Current runner version: '2.338.2'",
    `##[group]Run actions/checkout@${sha("1")}`,
    "with:",
    `  repository: ${REPO}`,
    "  fetch-depth: 1",
    ...extra,
    "##[endgroup]",
    `[command]/usr/bin/git -c protocol.version=2 fetch --no-tags --prune --no-recurse-submodules --depth=1 origin +${commit}:${ref}`,
    `[command]/usr/bin/git checkout --progress --force ${ref}`,
    "[command]/usr/bin/git log -1 --format=%H",
    commit,
    `##[group]Run actions/setup-node@${sha("2")}`,
  ];
  return lines.map((line) => `2026-12-24T05:58:53.5458043Z ${line}`).join("\n");
}

function fixture() {
  const run = {
    id: 10,
    path: ".github/workflows/ci.yml",
    event: "pull_request",
    head_sha: HEAD,
    head_commit: { tree_id: OTHER_TREE },
    status: "completed",
    conclusion: "success",
    repository: { full_name: REPO },
    head_repository: { full_name: REPO },
    html_url: "https://github.com/owner/site/actions/runs/10",
  };
  const jobs = Object.entries(CHECKS).map(([name, steps], i) => ({
    id: 100 + i,
    run_id: run.id,
    head_sha: HEAD,
    name,
    status: "completed",
    conclusion: "success",
    steps: ["Checkout", "Look for a verified identical tree", ...steps].map((step) => ({
      name: step,
      status: "completed",
      conclusion: step.startsWith("Look") ? "skipped" : "success",
    })),
  }));
  const state = {
    runs: [run],
    jobs,
    logs: new Map(jobs.map((job) => [job.id, checkoutLog(TESTED, "refs/remotes/pull/7/merge")])),
    commits: {
      [MERGED]: { sha: MERGED, tree: { sha: TREE }, parents: [{ sha: BASE }, { sha: HEAD }] },
      [TESTED]: { sha: TESTED, tree: { sha: TREE }, parents: [{ sha: BASE }, { sha: HEAD }] },
    },
    pulls: [{ merge_commit_sha: MERGED, head: { sha: HEAD, repo: { full_name: REPO } } }],
  };
  const api = {
    async json(url) {
      const { pathname, searchParams } = new URL(url, "https://api.github.com");
      const route = pathname.slice(`/repos/${REPO}`.length);
      let m;
      if ((m = route.match(/^\/git\/commits\/(\w+)$/))) {
        if (!state.commits[m[1]]) throw new Error("404");
        return state.commits[m[1]];
      }
      if (route === `/commits/${MERGED}/pulls`) return state.pulls;
      if (route === "/actions/workflows/ci.yml/runs") {
        const head = searchParams.get("head_sha");
        return { workflow_runs: state.runs.filter((r) => !head || r.head_sha === head) };
      }
      if (route === `/actions/runs/${run.id}/jobs`) {
        return { total_count: state.jobs.length, jobs: state.jobs };
      }
      throw new Error(`unexpected ${url}`);
    },
    async text(url) {
      const id = Number(url.match(/jobs\/(\d+)\/logs$/)[1]);
      if (!state.logs.has(id)) throw new Error("410");
      return state.logs.get(id);
    },
  };
  const find = (runId = 99) => findVerifiedTree({ api, repo: REPO, sha: MERGED, tree: TREE, runId });
  return { run, state, find };
}

test("reuses a pull request run whose tested merge has the same tree", async () => {
  const { run, find } = fixture();
  assert.equal(await find(), run);
});

test("runs the checks when the tested merge's tree differs", async () => {
  const { run, state, find } = fixture();
  run.head_commit.tree_id = TREE;
  state.commits[TESTED].tree.sha = OTHER_TREE;
  assert.equal(await find(), null);
});

test("runs the checks unless all nine jobs succeeded", async () => {
  for (const conclusion of ["failure", "cancelled", "skipped", "timed_out", "neutral"]) {
    const { state, find } = fixture();
    state.jobs[3].conclusion = conclusion;
    assert.equal(await find(), null, conclusion);
  }
  const { state, find } = fixture();
  state.jobs.pop();
  assert.equal(await find(), null);
});

test("does not reuse a run that skipped its checks", async () => {
  const { state, find } = fixture();
  state.jobs[0].steps.find((step) => step.name === "Verify").conclusion = "skipped";
  assert.equal(await find(), null);
});

test("does not reuse a run whose jobs checked out different commits", async () => {
  const { state, find } = fixture();
  state.logs.set(state.jobs[5].id, checkoutLog(HEAD, "refs/remotes/pull/7/merge"));
  assert.equal(await find(), null);
  state.logs.delete(state.jobs[5].id);
  assert.equal(await find(), null);
});

test("only the latest run of a head counts, and never the current run", async () => {
  const { run, state, find } = fixture();
  assert.equal(await find(run.id), null);
  state.runs.push({ ...run, id: 11, conclusion: "failure" });
  assert.equal(await find(), null);
});

test("ignores runs from forks and other workflows", async () => {
  const fork = fixture();
  fork.run.head_repository = { full_name: "someone/site" };
  assert.equal(await fork.find(), null);
  const other = fixture();
  other.run.path = ".github/workflows/deploy.yml";
  assert.equal(await other.find(), null);
});

test("reuses a push run of the same tree", async () => {
  const { run, state, find } = fixture();
  run.event = "push";
  state.commits[HEAD] = { sha: HEAD, tree: { sha: TREE }, parents: [{ sha: BASE }] };
  for (const job of state.jobs) state.logs.set(job.id, checkoutLog(HEAD, "refs/remotes/origin/main"));
  assert.equal(await find(), run);
});

test("reads the checkout only from the checkout step", () => {
  const ref = "refs/remotes/pull/7/merge";
  assert.deepEqual(checkedOutCommit(checkoutLog(TESTED, ref), REPO), { sha: TESTED, ref });
  assert.equal(checkedOutCommit(checkoutLog(TESTED, ref), "other/site"), null);
  assert.equal(checkedOutCommit(checkoutLog(TESTED, ref, ["  ref: main"]), REPO), null);
  const spoofed = checkoutLog(TESTED, ref).replace(`Z ${TESTED}`, `Z ${HEAD}`);
  assert.equal(checkedOutCommit(spoofed, REPO), null);
});

test("the nine checks match ci.yml", () => {
  const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  for (const [name, steps] of Object.entries(CHECKS)) {
    const job = name.replace(/ (\d) of (\d)$/, " ${{ matrix.shard }} of $2");
    assert.ok(ci.includes(`    name: ${job}\n`), job);
    for (const step of steps) assert.ok(ci.includes(`      - name: ${step}\n`), step);
  }
  assert.equal(ci.match(/run: node scripts\/verified-tree\.js/g).length, 5);
});
