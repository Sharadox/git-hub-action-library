import { describe, expect, test, vi } from "vitest";
import { runChecks } from "@sharadox/git-hub-action-library/check-run";
import type { CheckSystem } from "@sharadox/git-hub-action-library/check-run/type";

const TESTS = ["src/app/[locale]/end-to-end-test.ts", "src/app/[locale]/license/end-to-end-test.ts"];

const GRAPH = JSON.stringify({ tasks: [{ task: "type-check" }, { task: "build" }, { task: "test:end-to-end" }] });

function system({ status = [0, 0, 0], changed = [] as string[] | null, graph = GRAPH as string | null } = {}) {
  const runs: string[] = [];
  const lines: string[] = [];
  let call = 0;
  const value: CheckSystem = {
    run: vi.fn((command, args) => {
      runs.push(`${command} ${args.join(" ")}`);
      return status[call++] ?? 0;
    }),
    output: vi.fn(() => graph),
    changedFiles: vi.fn(() => changed),
    testFiles: vi.fn(() => TESTS),
  };
  return { value, runs, lines, write: (line: string) => lines.push(line) };
}

const FEATURE = { GITHUB_REF_NAME: "menu.development" };

describe("runChecks", () => {
  test("runs every task in one Turborepo run when there are no browser tests", () => {
    const { value, runs, write } = system();
    expect(runChecks({ TASKS: "format:check lint  build" }, write, value)).toBe(0);
    expect(runs).toEqual(["pnpm exec turbo run format:check lint build"]);
  });

  test("runs nothing without tasks", () => {
    const { value, runs, write } = system();
    expect(runChecks({}, write, value)).toBe(0);
    expect(runs).toEqual([]);
  });

  test("runs the browser tests in a Turborepo run of their own, so their arguments reach them alone", () => {
    const { value, runs, write } = system();
    expect(runChecks({ TASKS: "lint build test:end-to-end" }, write, value)).toBe(0);
    expect(runs).toEqual(["pnpm exec turbo run lint build", "pnpm exec turbo run test:end-to-end"]);
    expect(value.changedFiles).not.toHaveBeenCalled();
  });

  test("runs one shard of the browser tests, the shard part of Turborepo's cache key", () => {
    const { value, runs, write } = system();
    expect(runChecks({ TASKS: "test:end-to-end", SHARD: "2/4" }, write, value)).toBe(0);
    expect(runs).toEqual(["pnpm exec turbo run test:end-to-end -- --shard=2/4"]);
  });

  test("runs the browser tests even when another check failed, so every failure is reported, and fails", () => {
    const { value, runs, write } = system({ status: [1, 0] });
    expect(runChecks({ TASKS: "lint test:end-to-end" }, write, value)).toBe(1);
    expect(runs).toHaveLength(2);
    const failing = system({ status: [0, 2] });
    expect(runChecks({ TASKS: "lint test:end-to-end" }, failing.write, failing.value)).toBe(2);
  });

  test("on a feature branch, a change to browser test files alone runs just those files, outside the cache", () => {
    const { value, runs, lines, write } = system({ changed: ["src/app/[locale]/license/end-to-end-test.ts"] });
    const environment = { ...FEATURE, TASKS: "test:end-to-end", SHARD: "1/2", BROWSER_TEST_SELECTION: "changed" };
    expect(runChecks(environment, write, value)).toBe(0);
    expect(value.output).toHaveBeenCalledWith(
      "pnpm",
      ["exec", "turbo", "run", "test:end-to-end", "--dry=json"],
      environment,
    );
    expect(runs).toEqual([
      // What the browser tests need (the build), under the same cache keys as everywhere: restored, not redone.
      "pnpm exec turbo run type-check build",
      // A shard may get none of the chosen tests. Development runs the whole suite, so this run is never replayed.
      "pnpm exec playwright test --shard=1/2 --pass-with-no-tests src/app/\\[locale\\]/license/end-to-end-test\\.ts$",
    ]);
    expect(lines.join("\n")).toContain("Only the changed browser tests: src/app/[locale]/license/end-to-end-test.ts");
  });

  test("a selection with nothing to build first runs the browser tests alone, and returns their exit code", () => {
    const graph = JSON.stringify({ tasks: [{ task: "test:end-to-end" }] });
    const { value, runs, write } = system({ changed: ["source/end-to-end-test.ts"], graph, status: [4] });
    value.testFiles = () => ["source/end-to-end-test.ts"];
    const environment = { ...FEATURE, TASKS: "test:end-to-end", BROWSER_TEST_SELECTION: "changed" };
    expect(runChecks(environment, write, value)).toBe(4);
    expect(runs).toEqual(["pnpm exec playwright test --pass-with-no-tests source/end-to-end-test\\.ts$"]);
  });

  test("runs the whole suite through Turborepo when its task graph can't be read", () => {
    const { value, runs, write } = system({ changed: ["src/app/[locale]/end-to-end-test.ts"], graph: null });
    const environment = { ...FEATURE, TASKS: "test:end-to-end", BROWSER_TEST_SELECTION: "changed" };
    expect(runChecks(environment, write, value)).toBe(0);
    expect(runs).toEqual(["pnpm exec turbo run test:end-to-end"]);
  });

  test("on a feature branch, any other change runs the whole suite, and says so", () => {
    const { value, runs, lines, write } = system({ changed: ["src/app/page.tsx"] });
    const environment = { ...FEATURE, TASKS: "test:end-to-end", BROWSER_TEST_SELECTION: "changed" };
    expect(runChecks(environment, write, value)).toBe(0);
    expect(runs).toEqual(["pnpm exec turbo run test:end-to-end"]);
    expect(lines.join("\n")).toContain("The whole browser test suite");
  });

  test("a feature branch with linked libraries runs the whole suite: their changes reach every page", () => {
    const { value, runs, lines, write } = system({ changed: ["src/app/[locale]/end-to-end-test.ts"] });
    const environment = {
      ...FEATURE,
      TASKS: "test:end-to-end",
      BROWSER_TEST_SELECTION: "changed",
      LIBRARY_LINKED: "true",
    };
    expect(runChecks(environment, write, value)).toBe(0);
    expect(runs).toEqual(["pnpm exec turbo run test:end-to-end"]);
    expect(value.changedFiles).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("The whole browser test suite: libraries are linked");
  });

  test("development, index and any other branch always run the whole suite", () => {
    for (const branch of ["development", "index", "dependabot/npm_and_yarn/x"]) {
      const { value, runs, write } = system({ changed: ["src/app/[locale]/end-to-end-test.ts"] });
      const environment = { GITHUB_REF_NAME: branch, TASKS: "test:end-to-end", BROWSER_TEST_SELECTION: "changed" };
      expect(runChecks(environment, write, value)).toBe(0);
      expect(runs).toEqual(["pnpm exec turbo run test:end-to-end"]);
      expect(value.changedFiles).not.toHaveBeenCalled();
    }
  });
});
