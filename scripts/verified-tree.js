"use strict";

// Decides whether the nine CI checks may be skipped for the checked-out
// commit: only when an earlier CI run (.github/workflows/ci.yml) ran all nine
// on a commit with the identical git tree and every one concluded success.
// Anything else, errors included, answers skip=false so the checks run.

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");

const CI_WORKFLOW = ".github/workflows/ci.yml";
const EVENTS = new Set(["pull_request", "push", "workflow_dispatch"]);
const MAX_CANDIDATES = 4;
const DEADLINE_MS = 90_000;
const SHA = /^[0-9a-f]{40}$/;

// Each of ci.yml's nine check jobs and the steps that do its checking.
const CHECKS = {
  verify: ["Verify"],
  "simulation 0 of 4": ["Verify"],
  "simulation 1 of 4": ["Verify"],
  "simulation 2 of 4": ["Verify"],
  "simulation 3 of 4": ["Verify"],
  "flow 0 of 2": ["Verify"],
  "flow 1 of 2": ["Verify"],
  world: ["Verify"],
  "first snaps": [
    "Check every shipped date (four shards at once)",
    "Check first person's verdicts on every shipped date (four shards at once)",
  ],
};

const succeeded = (item) => item.status === "completed" && item.conclusion === "success";

// The commit a job's checkout step put in its workspace, read from the
// start of the job's log. Null unless the fetch, the checkout and the
// final `git log -1` all name the same commit.
function checkedOutCommit(log, repo) {
  const lines = log
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /, ""));
  const start = lines.findIndex((line) => line.startsWith("##[group]Run "));
  if (start < 0 || !/^##\[group\]Run actions\/checkout@[0-9a-f]{40}$/.test(lines[start])) {
    return null;
  }
  const inputsEnd = lines.indexOf("##[endgroup]", start);
  if (inputsEnd < 0) return null;
  const inputs = lines.slice(start + 1, inputsEnd).map((line) => line.trim());
  if (!inputs.includes(`repository: ${repo}`)) return null;
  if (inputs.some((line) => /^(ref|path|sparse-checkout):/.test(line))) return null;

  let end = lines.findIndex((line, i) => i > start && line.startsWith("##[group]Run "));
  if (end < 0) end = lines.length;
  const section = lines.slice(inputsEnd + 1, end);

  const fetches = section.filter((line) => /^\[command\]\S*git .* fetch /.test(line));
  const checkouts = section.filter((line) => /^\[command\]\S*git checkout /.test(line));
  const logs = section
    .map((line, i) => (/^\[command\]\S*git log -1 --format=%H$/.test(line) ? i : -1))
    .filter((i) => i >= 0);
  if (fetches.length !== 1 || checkouts.length !== 1 || logs.length !== 1) return null;

  const fetched = fetches[0].match(/ origin \+([0-9a-f]{40}):(refs\/remotes\/\S+)$/);
  if (!fetched) return null;
  const [, sha, ref] = fetched;
  if (!checkouts[0].endsWith(` ${ref}`)) return null;
  if (section[logs[0] + 1] !== sha) return null;
  return { sha, ref };
}

function jobsPassed(jobs) {
  const names = Object.keys(CHECKS);
  if (jobs.length !== names.length) return false;
  return names.every((name) => {
    const matches = jobs.filter((job) => job.name === name);
    if (matches.length !== 1 || !succeeded(matches[0])) return false;
    const steps = matches[0].steps || [];
    if (steps.some((step) => step.conclusion !== "success" && step.conclusion !== "skipped")) {
      return false;
    }
    return ["Checkout", ...CHECKS[name]].every((stepName) => {
      const found = steps.filter((step) => step.name === stepName);
      return found.length === 1 && succeeded(found[0]);
    });
  });
}

function fromThisRepo(run, repo) {
  return (
    run.path === CI_WORKFLOW &&
    EVENTS.has(run.event) &&
    run.repository?.full_name === repo &&
    run.head_repository?.full_name === repo &&
    SHA.test(run.head_sha || "")
  );
}

async function findVerifiedTree({ api, repo, sha, tree, runId, log = () => {} }) {
  const base = `/repos/${repo}`;
  const runsPath = `${base}/actions/workflows/ci.yml/runs`;
  const commit = await api.json(`${base}/git/commits/${sha}`);
  if (commit.sha !== sha || commit.tree?.sha !== tree) {
    throw new Error("the checked-out commit does not match GitHub's");
  }

  const heads = new Set();
  const pulls = await api.json(`${base}/commits/${sha}/pulls`);
  for (const pull of pulls) {
    if (pull.merge_commit_sha === sha && pull.head?.repo?.full_name === repo) {
      heads.add(pull.head.sha);
    }
  }
  for (const parent of commit.parents || []) heads.add(parent.sha);

  const recent = (await api.json(`${runsPath}?per_page=100`)).workflow_runs || [];
  for (const run of recent) {
    if (run.head_commit?.tree_id === tree) heads.add(run.head_sha);
  }

  const candidates = [];
  for (const head of heads) {
    if (!SHA.test(head || "")) continue;
    const runs = (await api.json(`${runsPath}?head_sha=${head}&per_page=20`)).workflow_runs || [];
    const latest = runs
      .filter((run) => run.head_sha === head && String(run.id) !== String(runId))
      .sort((a, b) => b.id - a.id)[0];
    if (latest && fromThisRepo(latest, repo) && succeeded(latest)) candidates.push(latest);
  }
  candidates.sort((a, b) => {
    const sameA = a.head_commit?.tree_id === tree ? 1 : 0;
    const sameB = b.head_commit?.tree_id === tree ? 1 : 0;
    return sameB - sameA || b.id - a.id;
  });

  for (const run of candidates.slice(0, MAX_CANDIDATES)) {
    try {
      const reason = await inspectRun({ api, base, repo, run, tree });
      if (!reason) return run;
      log(`CI run ${run.id}: ${reason}`);
    } catch (error) {
      log(`CI run ${run.id}: ${error.message}`);
    }
  }
  return null;
}

// Null when the run proves the tree, else why it does not.
async function inspectRun({ api, base, repo, run, tree }) {
  const listed = await api.json(`${base}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
  const jobs = listed.jobs || [];
  if (listed.total_count !== jobs.length || !jobsPassed(jobs)) {
    return "not all nine checks ran and succeeded";
  }
  if (jobs.some((job) => job.head_sha !== run.head_sha || job.run_id !== run.id)) {
    return "a job belongs to another run";
  }

  const checkoutOf = async (job) =>
    checkedOutCommit(await api.text(`${base}/actions/jobs/${job.id}/logs`), repo);
  const first = await checkoutOf(jobs[0]);
  if (!first) return "could not read a job's checkout";
  const { sha, ref } = first;

  const tested = await api.json(`${base}/git/commits/${sha}`);
  if (tested.sha !== sha) return "could not read the tested commit";
  if (run.event === "pull_request") {
    const parents = tested.parents || [];
    if (!/^refs\/remotes\/pull\/\d+\/merge$/.test(ref)) return "not a pull request merge";
    if (parents.length !== 2 || parents[1].sha !== run.head_sha) {
      return "the merge does not hold the run's head";
    }
  } else if (sha !== run.head_sha) {
    return "the checkout is not the run's head";
  }
  if (tested.tree?.sha !== tree) return `tested tree ${tested.tree?.sha} differs`;

  const rest = await Promise.all(jobs.slice(1).map(checkoutOf));
  if (rest.some((checkout) => !checkout)) return "could not read a job's checkout";
  if (rest.some((checkout) => checkout.sha !== sha || checkout.ref !== ref)) {
    return "the jobs checked out different commits";
  }
  return null;
}

function githubApi(token, apiUrl, signal) {
  async function get(path) {
    const response = await fetch(`${apiUrl}${path}`, {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "x-github-api-version": "2022-11-28",
      },
      signal,
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}`);
    return response;
  }
  return {
    json: async (path) => (await get(path)).json(),
    text: async (path) => (await get(path)).text(),
  };
}

async function main(env = process.env) {
  let run = null;
  let tree = "";
  try {
    const git = (rev) => execFileSync("git", ["rev-parse", rev], { encoding: "utf8" }).trim();
    const sha = git("HEAD");
    tree = git("HEAD^{tree}");
    if (sha !== env.GITHUB_SHA) throw new Error("HEAD is not GITHUB_SHA");
    if (!env.GITHUB_TOKEN || !env.GITHUB_REPOSITORY) throw new Error("no GitHub token or repository");
    const api = githubApi(
      env.GITHUB_TOKEN,
      env.GITHUB_API_URL || "https://api.github.com",
      AbortSignal.timeout(DEADLINE_MS)
    );
    run = await findVerifiedTree({
      api,
      repo: env.GITHUB_REPOSITORY,
      sha,
      tree,
      runId: env.GITHUB_RUN_ID,
      log: (line) => console.log(line),
    });
  } catch (error) {
    console.log(`Could not look for a verified tree: ${error.message}`);
    run = null;
  }

  const message = run
    ? `Skipping the nine checks: tree ${tree} passed all nine in ${run.html_url}`
    : "No earlier CI run passed all nine checks on this tree; running them.";
  console.log(message);
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `skip=${run ? "true" : "false"}\n`);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${message}\n`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { CHECKS, checkedOutCommit, findVerifiedTree, jobsPassed };
