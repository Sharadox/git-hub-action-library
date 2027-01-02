import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

/** Every root action folder and the entry modules its steps run. */
const actions = ["branch-domain", "branch-flow", "deploy", "prerelease", "prerelease-delete", "publish", "verify"];

test.each(actions)("%s runs entry modules that exist, named object then verb", (folder) => {
  const action = readFileSync(new URL(`../../${folder}/action.yml`, import.meta.url), "utf8");
  for (const [, entry] of action.matchAll(/source\/([a-z-]+)\/entry\/index\.ts/g)) {
    expect(entry).not.toMatch(/^run-/);
    expect(existsSync(new URL(`../${entry}/entry/index.ts`, import.meta.url)), entry).toBe(true);
  }
});
