/** A browser test file: `end-to-end-test.ts`, or `<name>-end-to-end-test.ts`. */
const TEST_FILE = /(^|\/)([^/]*-)?end-to-end-test\.ts$/;

/** A screenshot a browser test compares with: `<folder>/snapshot/<project>/<name>`, shared by the folder's test files. */
const SNAPSHOT = /^(.*)\/snapshot\/[^/]+\/[^/]+$/;

const folderOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf("/"), 0));

/**
 * The browser tests a feature push needs, from the files it changed since development: when it changed only browser
 * test files and their screenshots, those test files (a screenshot counts for every test file of its folder, which
 * share the snapshot folder); otherwise null, the whole suite. The tests visit the running site, so no import graph
 * says which of them a source file affects: any other change, no change (the libraries may differ), an unknown change
 * (null) or nothing left to run (a deleted test file) runs them all.
 *
 * @example
 * browserTestSelect(["src/app/[locale]/license/end-to-end-test.ts"], testFiles); // ["src/app/[locale]/license/end-to-end-test.ts"]
 * browserTestSelect(["src/app/[locale]/license/page.tsx"], testFiles); // null
 */
export function browserTestSelect(changed: string[] | null, testFiles: string[]): string[] | null {
  if (!changed?.length) return null;
  const selected = new Set<string>();
  for (const path of changed) {
    const snapshot = SNAPSHOT.exec(path);
    if (snapshot) {
      const folder = testFiles.filter((file) => folderOf(file) === snapshot[1]);
      if (!folder.length) return null;
      folder.forEach((file) => selected.add(file));
    } else if (TEST_FILE.test(path)) {
      if (testFiles.includes(path)) selected.add(path);
    } else return null;
  }
  return selected.size ? testFiles.filter((file) => selected.has(file)) : null;
}

/**
 * A test file as the regular expression Playwright's command line matches files with: every special character
 * escaped (`[locale]`), and the end anchored, so `end-to-end-test.ts` never picks its folder's
 * `visual-end-to-end-test.ts`.
 *
 * @example
 * fileFilter("src/app/[locale]/end-to-end-test.ts"); // "src/app/\\[locale\\]/end-to-end-test\\.ts$"
 */
export function fileFilter(path: string): string {
  return `${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;
}
