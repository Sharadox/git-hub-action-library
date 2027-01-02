import { appendFileSync, readFileSync } from "node:fs";
import type { Environment, Write } from "@sharadox/git-hub-action-library/action-output/type";
import { distTagOf } from "@sharadox/git-hub-action-library/prerelease";

/** How the prerelease-delete step touches files: package.json and the step's outputs (replaced in tests). */
export interface PrereleaseFiles {
  readPackage: () => string;
  output: (line: string) => void;
}

const DEFAULT_FILES = (environment: Environment): PrereleaseFiles => ({
  readPackage: () => readFileSync("package.json", "utf8"),
  output: (line) => appendFileSync(environment.GITHUB_OUTPUT ?? "/dev/null", `${line}\n`),
});

/**
 * The prerelease-delete action's first step, when a branch is deleted: outputs the dist-tag its prereleases went under (`tag`) and
 * the package's `name`, so the tag can be deleted; nothing for branches without prereleases. Returns the exit code.
 */
export function runDistTag(environment: Environment, write: Write, files = DEFAULT_FILES(environment)): number {
  let tag;
  try {
    tag = distTagOf(environment.BRANCH ?? "");
  } catch {
    tag = null;
  }
  if (!tag || tag === "development") {
    write(`${environment.BRANCH} keeps its tags.`);
    return 0;
  }
  files.output(`tag=${tag}`);
  files.output(`name=${(JSON.parse(files.readPackage()) as { name: string }).name}`);
  return 0;
}
