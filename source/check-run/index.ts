import type { Environment, Write } from "@sharadox/git-hub-action-library/action-output/type";
import { browserTestSelect, fileFilter } from "@sharadox/git-hub-action-library/browser-test-select";
import type { CheckSystem } from "@sharadox/git-hub-action-library/check-run/type";

const BROWSER_TESTS = "test:end-to-end";

/** The tasks the browser tests wait for (the build), from Turborepo's task graph, or null when it can't be read. */
function browserTestNeeds(environment: Environment, system: CheckSystem): string[] | null {
  const graph = system.output("pnpm", ["exec", "turbo", "run", BROWSER_TESTS, "--dry=json"], environment);
  if (graph === null) return null;
  const { tasks } = JSON.parse(graph) as { tasks: { task: string }[] };
  return tasks.map(({ task }) => task).filter((task) => task !== BROWSER_TESTS);
}

/**
 * Runs a repository's checks through Turborepo: the tasks in `TASKS` (space-separated), then the browser tests
 * (`test:end-to-end`) in a Turborepo run of their own, so Playwright's arguments reach them alone. `SHARD` (`2/4`)
 * runs one shard of them, the shard part of the cache key, so development replays each shard. With
 * `BROWSER_TEST_SELECTION` `changed`, a feature branch (`<feature>.development`) whose change since development is only
 * browser test files and screenshots (`browserTestSelect`) restores the build through Turborepo and runs just those
 * files with Playwright, outside the cache (development runs the whole suite, so nothing would replay them); any other
 * change, linked libraries (`LIBRARY_LINKED`, from same-branch linking), and every other branch (development,
 * index), run the whole suite. The browser tests run even when another
 * check failed, so one run reports every failure. Returns the first failing exit code, or 0.
 *
 * @example
 * process.exitCode = runChecks(process.env, console.log, system);
 */
export function runChecks(environment: Environment, write: Write, system: CheckSystem): number {
  const tasks = (environment.TASKS ?? "").split(/\s+/).filter(Boolean);
  const others = tasks.filter((task) => task !== BROWSER_TESTS);
  const statuses: number[] = [];
  const run = (command: string, args: string[]) => statuses.push(system.run(command, args, environment));
  const turbo = (args: string[]) => run("pnpm", ["exec", "turbo", "run", ...args]);
  if (others.length) turbo(others);
  if (!tasks.includes(BROWSER_TESTS)) return statuses.find((status) => status !== 0) ?? 0;
  const playwright = environment.SHARD ? [`--shard=${environment.SHARD}`] : [];
  const feature = environment.GITHUB_REF_NAME?.endsWith(".development") ?? false;
  const changing = environment.BROWSER_TEST_SELECTION === "changed" && feature;
  // Linked libraries (same-branch linking) change what every page shows: no import graph says which tests they reach.
  const linked = environment.LIBRARY_LINKED === "true";
  const selected = changing && !linked ? browserTestSelect(system.changedFiles(), system.testFiles()) : null;
  const needs = selected && browserTestNeeds(environment, system);
  if (selected && needs) {
    write(`Only the changed browser tests: ${selected.join(", ")}`);
    if (needs.length) turbo(needs);
    run("pnpm", ["exec", "playwright", "test", ...playwright, "--pass-with-no-tests", ...selected.map(fileFilter)]);
  } else {
    if (changing && linked) write("The whole browser test suite: libraries are linked (same-branch linking).");
    else if (changing) write("The whole browser test suite: only a change to browser test files alone runs fewer.");
    turbo(playwright.length ? [BROWSER_TESTS, "--", ...playwright] : [BROWSER_TESTS]);
  }
  return statuses.find((status) => status !== 0) ?? 0;
}
