import { describe, expect, test } from "vitest";
import { browserTestSelect, fileFilter } from "@sharadox/git-hub-action-library/browser-test-select";

const TESTS = [
  "src/app/[locale]/end-to-end-test.ts",
  "src/app/[locale]/visual-end-to-end-test.ts",
  "src/app/[locale]/license/end-to-end-test.ts",
];

describe("browserTestSelect", () => {
  test("a change to browser test files alone runs just those files", () => {
    expect(browserTestSelect(["src/app/[locale]/license/end-to-end-test.ts"], TESTS)).toEqual([
      "src/app/[locale]/license/end-to-end-test.ts",
    ]);
  });

  test("a changed screenshot runs every test file of its folder, as they share the snapshot folder", () => {
    expect(browserTestSelect(["src/app/[locale]/snapshot/phone/home.png"], TESTS)).toEqual([
      "src/app/[locale]/end-to-end-test.ts",
      "src/app/[locale]/visual-end-to-end-test.ts",
    ]);
    expect(
      browserTestSelect(
        ["src/app/[locale]/license/snapshot/desktop/license.png", "src/app/[locale]/license/end-to-end-test.ts"],
        TESTS,
      ),
    ).toEqual(["src/app/[locale]/license/end-to-end-test.ts"]);
  });

  test("any other change runs the whole suite: the browser tests visit the running site, so no import graph says which", () => {
    expect(browserTestSelect(["src/app/[locale]/license/page.tsx"], TESTS)).toBeNull();
    expect(browserTestSelect(["src/app/[locale]/end-to-end-test.ts", "package.json"], TESTS)).toBeNull();
    expect(browserTestSelect(["playwright.config.ts"], TESTS)).toBeNull();
    // A helper the tests import is shared by many of them.
    expect(browserTestSelect(["src/test/page-open.ts"], TESTS)).toBeNull();
  });

  test("no change, an unknown one or nothing left to run runs the whole suite", () => {
    // No difference from development can still mean different libraries (linked on the same branch).
    expect(browserTestSelect([], TESTS)).toBeNull();
    expect(browserTestSelect(null, TESTS)).toBeNull();
    // A deleted test file leaves nothing to run; a screenshot whose folder holds no test file is unknown.
    expect(browserTestSelect(["src/app/[locale]/gone-end-to-end-test.ts"], TESTS)).toBeNull();
    expect(browserTestSelect(["src/app/other/snapshot/desktop/x.png"], TESTS)).toBeNull();
  });
});

describe("fileFilter", () => {
  test("turns a path into the regular expression Playwright matches files with, brackets and dots escaped", () => {
    const filter = fileFilter("src/app/[locale]/end-to-end-test.ts");
    expect(filter).toBe("src/app/\\[locale\\]/end-to-end-test\\.ts$");
    expect(new RegExp(filter).test("/work/site/src/app/[locale]/end-to-end-test.ts")).toBe(true);
    // Never its neighbors: a visual test file ends the same way.
    expect(new RegExp(filter).test("/work/site/src/app/[locale]/visual-end-to-end-test.ts")).toBe(false);
  });
});
