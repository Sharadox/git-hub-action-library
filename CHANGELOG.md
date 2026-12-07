# Changelog

What changed in each version of `@sharadox/git-hub-action-library`, newest first.

## 0.3.0

Actions and modules named by their verb, object then verb. The root action `prerelease-cleanup` is now `prerelease-delete` (named Prerelease delete; its last step is Delete the tag); tags up to v0.2.2 keep the old folder. The tool's workflow generator (`sharadox-tool/source/workflow-file`, `uses: …/prerelease-cleanup@…`) must switch to `prerelease-delete` together with the next released tag. Entry modules renamed: `run-branch-domain` → `branch-domain-run`, `run-branch-flow` → `branch-flow-run`, `run-dist-tag` → `dist-tag-run`, `run-prerelease` → `prerelease-run`, `run-release-check` → `release-check-run` (export paths change; function names stay).

## 0.2.2

Prerelease cleanup removes a feature's npm tag with Trusted Publishing when no token is given (npm 11.21, whose Trusted Publishing can change dist-tags), so packages need no npm token at all.

## 0.2.1

Verify installs only Chromium on the self-hosted runner (its system libraries are installed already; `--with-deps` failed there on every run), and gives the npm token to the install alone through a settings file it removes, instead of a token setting every later step warned about.
