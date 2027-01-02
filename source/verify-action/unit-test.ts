import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

/** The shared verify action, read as text: each step by its name. */
const action = readFileSync(new URL("../../verify/action.yml", import.meta.url), "utf8");
const step = (name: string) => {
  const start = action.indexOf(`- name: ${name}`);
  const next = action.indexOf("\n    - ", start + 1);
  return action.slice(start, next === -1 ? undefined : next);
};

test("installs only Chromium on the self-hosted runner, whose system libraries are already there", () => {
  const browser = step("Install the browser");
  expect(browser).toContain("runner.environment");
  expect(browser).toMatch(/self-hosted[\s\S]*pnpm exec playwright install chromium/);
  // GitHub's own runners still get the system libraries with the browser.
  expect(browser).toContain("playwright install --with-deps chromium");
});

test("gives the npm token to the install alone, through the shared install step", () => {
  expect(action).not.toContain("registry-url");
  const install = step("Install");
  expect(install).toContain('NODE_AUTH_TOKEN: "${{ inputs.npm-install-token }}"');
  // install-run writes the settings file naming the variable and removes it afterwards (its own tests).
  expect(install).toContain("source/install-run/entry/index.ts");
  expect(step("Run the checks")).not.toContain("NODE_AUTH_TOKEN");
});

test("runs the checks through check-run, which takes one shard and the browser test selection", () => {
  const checks = step("Run the checks");
  expect(checks).toContain("source/check-run/entry/index.ts");
  expect(checks).toContain("SHARD: ${{ inputs.shard }}");
  expect(checks).toContain("BROWSER_TEST_SELECTION: ${{ inputs.browser-test-selection }}");
  // The whole suite unless a workflow asks for the selection.
  expect(action).toMatch(/\n {2}browser-test-selection:\n {4}description: .+\n {4}default: "all"/);
});

test("fetches development's history only when the changed browser tests are chosen", () => {
  expect(action).toContain("fetch-depth: \"${{ inputs.browser-test-selection == 'changed' && '0' || '1' }}\"");
});

test("keeps each shard's browser test results under a name of its own", () => {
  expect(step("Name the browser test results")).toContain('echo "name=playwright${SHARD:+-${SHARD%%/*}}"');
  expect(step("Keep the browser test results")).toContain('name: "${{ steps.result.outputs.name }}"');
});
