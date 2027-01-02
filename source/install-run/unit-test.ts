import { describe, expect, test, vi } from "vitest";
import { runInstall } from "@sharadox/git-hub-action-library/install-run";
import type { InstallSystem } from "@sharadox/git-hub-action-library/install-run/type";

function system(status = 0) {
  const events: string[] = [];
  const value: InstallSystem = {
    run: vi.fn((command, args, environment) => {
      events.push(`run ${command} ${args.join(" ")} ${environment.NPM_CONFIG_USERCONFIG ?? "-"}`);
      return status;
    }),
    writeText: vi.fn((path, text) => events.push(`write ${path} ${text}`)),
    remove: vi.fn((path) => events.push(`remove ${path}`)),
  };
  return { value, events };
}

describe("runInstall", () => {
  test("installs the locked dependencies, with Husky's hooks off", () => {
    const { value, events } = system();
    expect(runInstall({ PATH: "/bin" }, value)).toBe(0);
    expect(events).toEqual(["run pnpm install --frozen-lockfile -"]);
    expect(vi.mocked(value.run).mock.calls[0]![2]).toMatchObject({ PATH: "/bin", HUSKY: "0" });
  });

  test("gives the npm token to the install alone, in a settings file naming it, removed afterwards", () => {
    const { value, events } = system();
    const environment = { NODE_AUTH_TOKEN: "secret", RUNNER_TEMP: "/temporary", GITHUB_RUN_ID: "7" };
    expect(runInstall(environment, value)).toBe(0);
    expect(events).toEqual([
      // The file holds the variable's name, never its value.
      "write /temporary/install-7.npmrc //registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}\n",
      "run pnpm install --frozen-lockfile /temporary/install-7.npmrc",
      "remove /temporary/install-7.npmrc",
    ]);
  });

  test("removes the settings file when the install fails, and returns its exit code", () => {
    const { value, events } = system(3);
    expect(runInstall({ NODE_AUTH_TOKEN: "secret" }, value)).toBe(3);
    expect(events.at(-1)).toBe("remove /tmp/install-0.npmrc");
  });
});
