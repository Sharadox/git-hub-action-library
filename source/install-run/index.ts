import type { Environment } from "@sharadox/git-hub-action-library/action-output/type";
import type { InstallSystem } from "@sharadox/git-hub-action-library/install-run/type";

/**
 * Installs a repository's locked dependencies with pnpm, with Husky's hooks off. A read-only npm token for private
 * packages (`NODE_AUTH_TOKEN`) reaches the install alone, through a settings file that names the variable (never its
 * value) and is removed right after, even when the install fails (on the self-hosted runner the work folder stays
 * between runs). Returns pnpm's exit code.
 *
 * @example
 * process.exitCode = runInstall(process.env, system);
 */
export function runInstall(environment: Environment, system: InstallSystem): number {
  const variables = { ...environment, HUSKY: "0" };
  const install = ["install", "--frozen-lockfile"];
  if (!environment.NODE_AUTH_TOKEN) return system.run("pnpm", install, variables);
  const settings = `${environment.RUNNER_TEMP ?? "/tmp"}/install-${environment.GITHUB_RUN_ID ?? "0"}.npmrc`;
  system.writeText(settings, "//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}\n");
  try {
    return system.run("pnpm", install, { ...variables, NPM_CONFIG_USERCONFIG: settings });
  } finally {
    system.remove(settings);
  }
}
