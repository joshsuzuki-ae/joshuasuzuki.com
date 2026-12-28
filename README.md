# joshuasuzuki.com

Personal website and RosterLab fantasy baseball analyzer built with vanilla
HTML, CSS, and JavaScript.

## Local development

No install step for the static site. Use any local static server, or open
files directly in a browser.

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000/`, `/fantasy/`, `/fantasy/football/`,
`/sunset/`, or `/qb/`.

**Gotcha:** the ESPN connector extension matches production RosterLab URLs
only. It does not activate on localhost. See
`extensions/rosterlab-espn/README.md`.

### Verify

Requires Node 22+. No AWS credentials.

```sh
./scripts/verify.sh
# or
npm test
```

GitHub Actions runs the same script on every pull request, as three jobs
(`.github/workflows/ci.yml`): **verify**, **simulation**, and **flow and
world**. Each runs one part of it (`QB_SUITES`, at the top of the script).
Production deploy is separate
(`.github/workflows/deploy.yml`) and only assumes the AWS role after
verify + `sam validate` succeed.

If deploy fails with `AssumeRoleWithWebIdentity`, check the trust policy on
IAM role `GitHubActionsDeployPersonalSite`. The repo uses GitHub's immutable
OIDC subjects, so the `sub` claim must be
`repo:joshsuzuki-ae@272345758/joshuasuzuki.com@1121822714:ref:refs/heads/main`.

Mark **CI / verify**, **CI / simulation** and **CI / flow and world** as
required status checks on `main` (Settings → Branches). The GitHub API from this environment cannot set branch
protection.

## Architecture
- Static site hosted on S3
- Served via CloudFront
- Custom domain: joshuasuzuki.com
- Backend APIs via AWS API Gateway + Lambdas (contact form + admin)
- Optional Manifest V3 browser connector for private ESPN fantasy leagues
- RosterLab private ESPN imports via a stateless API Gateway + Lambda relay
- Cache-backed, cited Firecrawl research for current baseball player news

## Projects
- `/fantasy/`: RosterLab fantasy baseball trade analysis
- `/fantasy/football/`: Redraft football trade calculator
- `/sunset/`: Afterglow sunset quality forecast
- `/qb/`: QB1, a daily quarterback game (hear the call, read the defense, throw on time)

Deploy bundles QB1, First Person and Playbook Designer into content-hashed
files under each game's `bundles/` folder (`scripts/game-bundle/`). Local
development serves the plain modules as before. To build the deployed copy:
`./scripts/game-bundle/install.sh && node scripts/game-bundle/bundle.js --out /tmp/games`.
