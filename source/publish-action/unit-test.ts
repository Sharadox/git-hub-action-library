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
  expect(step("Install")).toContain('NODE_AUTH_TOKEN="$INSTALL_TOKEN" pnpm install "$lockfile"');
  expect(step("Run the checks")).not.toContain("NODE_AUTH_TOKEN");
  expect(step("Publish")).not.toContain("npm-install-token");
});

test("links private libraries before the install (a tag takes releases), the deploy keys reaching that step alone", () => {
  const link = step("Link the libraries");
  expect(action.indexOf("- name: Link the libraries")).toBeLessThan(action.indexOf("- name: Install\n"));
  expect(link).toContain("source/library-link-run/entry/index.ts");
  expect(link).toContain("LIBRARY_DEPLOY_KEYS: ${{ inputs.library-deploy-keys }}");
  expect(link).toContain('NODE_AUTH_TOKEN: "${{ inputs.npm-install-token }}"');
  // Linked, the install updates the lockfile to the built libraries.
  expect(step("Install")).toContain('if [ "$LIBRARY_LINKED" = true ]; then lockfile=--no-frozen-lockfile; fi');
  for (const other of ["Install", "Run the checks", "Pack", "Publish to npm"])
    expect(step(other)).not.toContain("deploy-keys");
  expect(action).toMatch(/\n {2}library-deploy-keys:\n {4}description: .+\n {4}default: ""/);
});

test("packs the tag's own package.json, never the one linking rewrote", () => {
  expect(step("Pack")).toContain("git checkout -- package.json\n        pnpm pack");
  expect(step("Publish to npm")).not.toContain("pnpm pack");
});

test("a package kept off npm (npm-publish false) is attached to its GitHub release alone", () => {
  expect(action).toMatch(/\n {2}npm-publish:\n {4}description: .+\n {4}default: "true"/);
  expect(step("Publish to npm")).toContain("if: inputs.npm-publish != 'false'");
  expect(step("Attach the package to a GitHub release")).not.toContain("if:");
});
