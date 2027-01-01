import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

/** The shared deploy action, read as text: each step by its name. */
const action = readFileSync(new URL("../../deploy/action.yml", import.meta.url), "utf8");
const step = (name: string) => {
  const start = action.indexOf(`- name: ${name}`);
  const next = action.indexOf("\n    - ", start + 1);
  return action.slice(start, next === -1 ? undefined : next);
};

test("installs through the shared install step, with the npm token for the install alone", () => {
  const install = step("Install");
  expect(install).toContain("source/install-run/entry/index.ts");
  expect(install).toContain('NODE_AUTH_TOKEN: "${{ inputs.npm-install-token }}"');
  expect(step("Build and deploy")).not.toContain("npm-install-token");
});

test("gives the Vercel token to the deploy step alone, through its environment, never an argument", () => {
  expect(step("Build and deploy")).toContain("VERCEL_TOKEN: ${{ inputs.vercel-token }}");
  expect(step("Install")).not.toContain("vercel-token");
  expect(action).not.toContain("--token");
  expect(step("Build and deploy")).toContain("source/deploy-run/entry/index.ts");
});

test("a run started by hand deploys even an unchanged build", () => {
  expect(action).toMatch(/\n {2}force:\n {4}description: .+\n {4}default: "false"/);
  expect(step("Build and deploy")).toContain("FORCE: ${{ inputs.force }}");
});
