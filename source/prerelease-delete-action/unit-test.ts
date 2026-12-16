import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

/** The shared prerelease delete action, read as text. */
const action = readFileSync(new URL("../../prerelease-delete/action.yml", import.meta.url), "utf8");

test("is named by its verb", () => {
  expect(action).toMatch(/^name: Prerelease delete$/m);
});

test("runs an entry module that exists", () => {
  const entry = action.match(/source\/([a-z-]+)\/entry\/index\.ts/)?.[1];
  expect(entry).toBe("dist-tag-run");
  expect(existsSync(new URL(`../${entry}/entry/index.ts`, import.meta.url))).toBe(true);
});

test("deletes the tag with npm Trusted Publishing when no token is given", () => {
  expect(action).not.toContain("required: true");
  expect(action).toMatch(/npm-token:[\s\S]*default: ""/);
  // Deleting a dist-tag through Trusted Publishing needs npm 11.21 or later.
  expect(action).toMatch(/npm install --global npm@11\.(2[1-9]|[3-9]\d)\.\d+[\s\S]*npm dist-tag rm/);
});
