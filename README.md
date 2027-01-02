# @sharadox/git-hub-action-library

Reusable GitHub Actions for one branch flow, used by every Sharadox repository and open to anyone:

```
<feature>.development  ──squash──▶  development  ──merge──▶  index (production)
```

- `index` is production, `development` integrates finished features, and each piece of work has its own `<feature>.development` branch.
- Branch names are subdomains. A repository with a base domain serves `index` on `<domain>`, `development` on `development.<domain>` and `<feature>.development` on `<feature>.development.<domain>`.
- The production and integration names are inputs, so other teams can use `main` and `staging`.

| Action              | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `branch-flow`       | Fails when a branch name is outside the flow, or a pull request merges the wrong way.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `verify`            | Checks out, checks that package.json `engines.node` names the current Node.js LTS (`.node-version` is `lts/*`), links the libraries (same-branch linking, below), installs with pnpm (with private packages on npm, using a read-only npm token) and runs Turborepo tasks, the browser tests (`test:end-to-end`) in a Turborepo run of their own. `shard` (`2/4`) runs one shard of the browser tests (Playwright's `--shard`, part of the cache key, so `development` replays each shard). `browser-test-selection: changed` runs, on a `<feature>.development` branch whose change since `development` is only browser test files and their screenshots, just those files (outside the cache, after restoring the build); any other change, linked libraries and every other branch run the whole suite. It can install Playwright's Chromium (on its own when Ubuntu's package mirrors are unreachable, as the runner image already has its libraries) and keep the test results on failure (one artifact per shard). |
| `deploy`            | Links the libraries as `verify` does, then builds the pushed branch once on the runner and deploys that build to Vercel (`vercel build`, then `vercel deploy --prebuilt`), so Vercel never builds: `index` to production, `development` and each feature to a preview served on its branch domain; Dependabot branches never deploy. Vercel sets its system variables only when it builds itself, so the action sets the ones a build reads (`VERCEL_ENV`, `VERCEL_GIT_COMMIT_REF`, `VERCEL_BRANCH_URL`, `VERCEL_PROJECT_PRODUCTION_URL`…) and a `NEXT_DEPLOYMENT_ID` of its own, for Skew Protection. It links the project from the Vercel API (no `vercel pull`, so no runtime secret reaches the disk), and skips a branch whose build would be the same as its last ready deployment unless `force` is `"true"`.                                                                                                                                                                                                     |
| `branch-domain`     | On branch create/delete, adds or removes `<feature>.development.<base-domain>` on a Vercel project. Deployments are kept; Vercel expires them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `publish`           | On a `v<version>` tag on production: checks the tag, runs the checks, publishes to npm (provenance for public packages, Trusted Publishing when no token is given; `npm-publish: "false"` keeps a private package off npm) and attaches the package, packed with the tag's own package.json, to a GitHub release.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `prerelease-delete` | When a `<feature>.development` branch is deleted: deletes its dist-tag (npm keeps the versions) with Trusted Publishing when no token is given. `development`'s tag stays. Prereleases are no longer published (same-branch linking replaced them in 0.5.0): this only clears the tags of features from before.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Until version 0.3.0, `prerelease-delete` was called `prerelease-cleanup` (tags up to v0.2.2 keep that folder). The tool's workflow generator (`sharadox-tool/source/workflow-file`, which writes `uses: …/prerelease-cleanup@…`) switches to `…/prerelease-delete@…` together with the first released tag that has it.

The check names stay `Branch flow` and `Verify`, because the actions are steps inside your own jobs, so rulesets requiring those checks keep working. A sharded suite runs `verify` in several jobs (the checks, then a matrix of browser test shards with `fail-fast: false`, so every shard runs to the end), and one last job named `Verify` passes only when they all did.

## Same-branch linking

On `<feature>.development` and `development`, `verify`, `deploy` and `publish` take unreleased library work straight
from GitHub, so no prerelease ever goes to npm. Before the install, the link step (`library-link-run`) looks at every
`@sharadox/<repository>` dependency and development dependency:

- a library whose branch of the same name exists (else its `development`) and differs from its last release (its files, workflows aside) is
  checked out, built against the libraries linked below it (their own dependencies first), packed into
  `../library-link/<repository>-<key>.tgz` (the key: its commit and its package.json) and the repository's
  package.json points at it (`file:`), in the run's checkout only; the install then updates the lockfile;
- a library whose branch is exactly its last release (the same files as its `v<version>` tag, workflows aside) stays as the lockfile has
  it, as on index;
- a dependent held on an older line (`^0.32.6` when 0.54.1 is out) stays at its locked release;
- on `index` (and tags, and Dependabot's branches) everything comes from npm as locked.
- a repository with `library-link: "false"` (a site on hold) takes releases on every branch, as index does.

Private libraries, which are not on npm, are reached over ssh with read-only deploy keys (`library-deploy-keys`, a JSON
object of repository → private key, given to the link step alone, through an ssh agent, GitHub's host key pinned) and
built from their branch, or from the release tag the lockfile names wherever a release is taken. When anything is
linked, the whole browser test suite runs and the step summary lists what was linked. Built libraries are kept in the
branch's Actions cache, so a later run rebuilds only what changed. Paths are written from the repository, so
Turborepo's cache keys (and the deploy key) change with every linked commit and never replay stale library code.

## Use

```yaml
# .github/workflows/continuous-integration.yml
name: Continuous integration
on:
  push:
  pull_request:
    branches: [index, development]
jobs:
  branch-flow:
    name: Branch flow
    runs-on: ubuntu-latest
    steps:
      - uses: Sharadox/git-hub-action-library/branch-flow@v0.1.0
  verify:
    name: Verify
    if: github.event_name == 'push'
    runs-on: ubuntu-latest
    steps:
      - uses: Sharadox/git-hub-action-library/verify@v0.1.0
        with:
          tasks: format:check lint type-check test:unit build test:end-to-end
          browser: "true"
          npm-install-token: ${{ secrets.NPM_INSTALL_TOKEN }}
          turborepo-token: ${{ secrets.TURBOREPO_TOKEN }}
          turborepo-team: ${{ vars.TURBOREPO_TEAM }}
          turborepo-remote-cache-signature-key: ${{ secrets.TURBOREPO_REMOTE_CACHE_SIGNATURE_KEY }}
```

```yaml
# .github/workflows/branch-domain.yml
name: Branch domain
on: [create, delete]
jobs:
  domain:
    name: Branch domain
    if: github.event.ref_type == 'branch'
    runs-on: ubuntu-latest
    steps:
      - uses: Sharadox/git-hub-action-library/branch-domain@v0.1.0
        with:
          base-domain: ${{ vars.BASE_DOMAIN }}
          vercel-project-id: ${{ vars.VERCEL_PROJECT_ID }}
          vercel-team-id: ${{ vars.VERCEL_TEAM_ID }}
          vercel-token: ${{ secrets.VERCEL_TOKEN }}
```

```yaml
# .github/workflows/publish.yml
name: Publish
on:
  push:
    tags: ["v*"]
permissions:
  contents: write
  id-token: write
jobs:
  publish:
    name: Publish
    runs-on: ubuntu-latest
    steps:
      - uses: Sharadox/git-hub-action-library/publish@v0.1.0
```

A repository that installs private packages from npm passes its read-only `npm-install-token` to `verify`, `deploy` and
`publish` alike; one that links private libraries passes `library-deploy-keys` the same way: each gives it to the install step alone (the publish step gets `npm-token`). All inputs, with defaults,
are in each action's `action.yml`. Every secret and variable belongs to the calling repository; none is shared between repositories.

## The code behind the actions

The decisions are plain TypeScript functions in `source/`, published to npm as `@sharadox/git-hub-action-library`. Use them in your own tools:

| Import                                                            | Exports                                                                                                                                                             |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@sharadox/git-hub-action-library/branch`                         | `parseBranch(branch, names?)` → production, integration, feature (with its name), dependabot or invalid; `DEFAULT_BRANCH_NAMES`                                     |
| `…/branch-flow`                                                   | `checkBranchFlow({ branch, target?, names? })` → list of problems                                                                                                   |
| `…/branch-domain`                                                 | `branchDomain(branch, baseDomain, names?)` → the branch's address, or `undefined`                                                                                   |
| `…/release-tag`                                                   | `checkReleaseTag({ tag, version, isPrivate, onProduction })` → list of problems                                                                                     |
| `…/vercel-domain`                                                 | `updateBranchDomain({ event, domain, branch, project, team, token, fetch? })`                                                                                       |
| `…/deployment-plan`                                               | `deploymentPlan({ branch, commit, owner, repository, baseDomain, runId, runAttempt, names? })` → target, address, build variables and CLI arguments, or `undefined` |
| `…/vercel-project-file`                                           | `vercelProjectFile({ project, team, scripts, configuration? })` → the text of `.vercel/project.json`                                                                |
| `…/action-output`                                                 | `reportErrors(errors, write)` → exit code; `reportNotice(message, write)`                                                                                           |
| `…/branch-flow-run`, `…/branch-domain-run`, `…/release-check-run` | the actions' entry logic, reading environment variables                                                                                                             |

```ts
import { branchDomain } from "@sharadox/git-hub-action-library/branch-domain";

branchDomain("login.development", "platform.sharadox.com"); // "login.development.platform.sharadox.com"
```

The actions run the TypeScript directly with the current Node LTS (`--conditions=sharadox-source`), so there's no build step between a change and a tag. Every function has unit tests at 100% coverage (`pnpm test:unit`).

### Also exported

Smaller parts, mostly building blocks of the main exports:

- `…/deploy-run`: runDeploy(environment, write, system): the deploy action (`VERCEL_VERSION`, `DEPLOYMENT_KEY_VERSION`)
- `…/install-run`: runInstall(environment, system) and installPlan(environment, name?): the install step of `verify` and `deploy` (frozen lockfile, or updated after linking)
- `…/library-link`: planLibraryLinks(input, source), linkReference(branch, references), latestRelease(references), follows(range, latest), lockfileVersion(lockfile, name): what a branch links
- `…/library-link-run`: runLibraryLink(environment, write, system), rewriteManifest(text, specs), deployKeyRepositories(text): the link step
- `…/library-link-git`: createGitLinkSystem(options, spawn, files), repositoryAddress(repository, deployKeys), GITHUB_HOST_KEY: reading and building libraries with git, pnpm and ssh agents
- `…/check-run`: runChecks(environment, write, system): the check step of `verify` (`TASKS`, `SHARD`, `BROWSER_TEST_SELECTION`, `LIBRARY_LINKED`)
- `…/browser-test-select`: browserTestSelect(changed, testFiles) → the browser test files a feature push needs, or null for the whole suite; fileFilter(path) → Playwright's file filter for one path
- `…/prerelease-run`: runDistTag(environment, write, files?): the prerelease-delete action's step

## Develop

`pnpm verify` runs formatting, lint, type-check, tests with coverage and the build. This repository checks itself with its own actions (`uses: ./verify`). Releases are `v<version>` tags on `index`.

## License

Licença de Código Aberto Sharadox (Sharadox Open Source License), versão 0.3.0. See [LICENSE.md](LICENSE.md): the [Portuguese text](source/license/portuguese.md) is the binding one, the [English translation](source/license/english.md) is for convenience.
