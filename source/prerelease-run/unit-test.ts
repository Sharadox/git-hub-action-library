import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { runDistTag } from "@sharadox/git-hub-action-library/prerelease-run";

const files = (manifest: object) => {
  const outputs: string[] = [];
  return {
    outputs,
    readPackage: () => JSON.stringify(manifest),
    output: (line: string) => outputs.push(line),
  };
};

test("names a deleted feature's tag to delete, keeping development's and the others'", () => {
  const write = vi.fn();
  const fake = files({ name: "@sharadox/web-library", version: "1.0.0" });
  expect(runDistTag({ BRANCH: "hero.development" }, write, fake)).toBe(0);
  expect(fake.outputs).toEqual(["tag=hero", "name=@sharadox/web-library"]);
  for (const branch of ["development", "index", "v2.development", undefined]) {
    const other = files({ name: "x" });
    expect(runDistTag({ BRANCH: branch }, write, other)).toBe(0);
    expect(other.outputs).toEqual([]);
  }
});

test("reads package.json and writes the step outputs in the working directory by default", () => {
  const directory = mkdtempSync(join(tmpdir(), "prerelease-"));
  const outputs = join(directory, "outputs");
  const previous = process.cwd();
  process.chdir(directory);
  try {
    writeFileSync("package.json", JSON.stringify({ name: "@sharadox/web-library", version: "0.9.0" }));
    expect(runDistTag({ BRANCH: "hero.development", GITHUB_OUTPUT: outputs }, vi.fn())).toBe(0);
    expect(readFileSync(outputs, "utf8")).toBe("tag=hero\nname=@sharadox/web-library\n");
    // Without a step output file, nothing is kept.
    expect(runDistTag({ BRANCH: "hero.development" }, vi.fn())).toBe(0);
  } finally {
    process.chdir(previous);
  }
});
