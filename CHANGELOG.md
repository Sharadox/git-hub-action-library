# Changelog

What changed in each version of `@sharadox/git-hub-action-library`, newest first.

## 0.5.1

Same-branch linking: a local folder gone after planning (its worktree removed meanwhile) is named instead of failing on a null manifest. Documentation from its JSDoc (documentation.json, llms.txt, a short README); a shorter agent guide. A deploy key's ssh-agent socket is numbered (`agent/0.sock`), so its path stays within a Unix socket's 107 bytes: with a seven-digit process id and a long repository name it went past them, and linking failed with "ssh-agent didn't start". deploy sends the build as one archive (`vercel deploy --prebuilt --archive=tgz`): Vercel counts each uploaded file toward a team's 40,000 uploads a day, a Next.js build changed about 2,250 files each time, and about 17 deployments used up the day.

## 0.5.0

New deploy action: builds a branch once on the runner and deploys that build to Vercel with vercel deploy --prebuilt (index to production, development and features to previews on their branch domains, Dependabot never), skipping unchanged builds. verify and deploy share one install step (install-run). The library's own workflows turn telemetry off. verify runs the browser tests in a Turborepo run of their own (check-run): one Playwright shard with `shard`, only the changed browser test files on a feature branch with `browser-test-selection: changed`, and one results artifact per shard.

Same-branch linking replaces prereleases: verify, deploy and publish build unreleased @sharadox libraries straight from GitHub (the same-named branch, else development; private ones over ssh with `library-deploy-keys`) and point package.json at them in the run's checkout, keeping the built libraries in the branch's cache; linked, the whole browser test suite runs. A library whose branch is its release, and a dependent held on an older line, stay as the lockfile has them. publish packs the tag's own package.json and takes `npm-publish: "false"` to keep a private package off npm. `library-link: "false"` turns linking off (a site on hold takes releases on every branch). The prerelease action is removed (prerelease-delete stays, for older features' tags).

## 0.4.0

prerelease and publish take npm-install-token, a read-only token for private dependencies, given to the install step alone.

## 0.3.0

Actions and modules named by their verb, object then verb. The root action `prerelease-cleanup` is now `prerelease-delete` (named Prerelease delete; its last step is Delete the tag); tags up to v0.2.2 keep the old folder. The tool's workflow generator (`sharadox-tool/source/workflow-file`, `uses: …/prerelease-cleanup@…`) must switch to `prerelease-delete` together with the next released tag. Entry modules renamed: `run-branch-domain` → `branch-domain-run`, `run-branch-flow` → `branch-flow-run`, `run-dist-tag` → `dist-tag-run`, `run-prerelease` → `prerelease-run`, `run-release-check` → `release-check-run` (export paths change; function names stay).

## 0.2.2

Prerelease cleanup removes a feature's npm tag with Trusted Publishing when no token is given (npm 11.21, whose Trusted Publishing can change dist-tags), so packages need no npm token at all.

## 0.2.1

Verify installs only Chromium on the self-hosted runner (its system libraries are installed already; `--with-deps` failed there on every run), and gives the npm token to the install alone through a settings file it removes, instead of a token setting every later step warned about.

## 0.2.0

- Prereleases: development and feature branches publish to npm under their own tag (0.2.0) (#15)

## 0.1.6

- Third-party actions pinned to commits; security policy (0.1.6) (#11)

## 0.1.5

- A deleted branch removes only its domain (0.1.5) (#9)

## 0.1.4

- A deleted branch leaves no deployments behind (0.1.4) (#7)

## 0.1.3

- Check engines follows the Node.js LTS; American English (0.1.3) (#5)

## 0.1.2

- Install Chromium alone when the package mirrors are down (0.1.2) (#3)

## 0.1.1

- Retry the browser install (0.1.1) (#1)

## 0.1.0

- Reusable actions for the index / development / <feature>.development flow (0.1.0)
