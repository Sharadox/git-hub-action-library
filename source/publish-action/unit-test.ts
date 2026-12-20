import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

/** The shared publish action, read as text: each step by its name. */
const action = readFileSync(new URL("../../publish/action.yml", import.meta.url), "utf8");
const step = (name: string) => {
  const start = action.indexOf(`- name: ${name}`);
  const next = action.indexOf("\n    - ", start + 1);
  return action.slice(start, next === -1 ? undefined : next);
};

test("takes a read-only npm token for the private packages it installs", () => {
  expect(action).toMatch(/\n {2}npm-install-token:\n {4}description: .+\n {4}default: ""/);
});

test("gives the install token to the install alone, and the publish token to the publish alone", () => {
  // setup-node's settings file reads NODE_AUTH_TOKEN, so each step gets only its own token.
  expect(step("Install")).toContain('INSTALL_TOKEN: "${{ inputs.npm-install-token }}"');
  expect(step("Install")).toContain('NODE_AUTH_TOKEN="$INSTALL_TOKEN" pnpm install --frozen-lockfile');
  expect(step("Run the checks")).not.toContain("NODE_AUTH_TOKEN");
  expect(step("Publish")).not.toContain("npm-install-token");
});
