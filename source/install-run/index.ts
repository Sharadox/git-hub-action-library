import type { Environment } from "@sharadox/git-hub-action-library/action-output/type";
import type { InstallPlan, InstallSystem } from "@sharadox/git-hub-action-library/install-run/type";

/**
 * How a repository's dependencies are installed: pnpm with Husky's hooks off, the lockfile frozen, or updated after
 * same-branch linking (`LIBRARY_LINKED` is `"true"`: package.json then points at the linked libraries). A read-only
 * npm token for private packages (`NODE_AUTH_TOKEN`) reaches the install through a settings file that names the
 * variable, never its value, at a path of its own (`name` tells installs of one run apart).
 *
 * @example
 * installPlan(process.env).args; // ["install", "--frozen-lockfile"]
 */
export function installPlan(environment: Environment, name?: string): InstallPlan {
  const lockfile = environment.LIBRARY_LINKED === "true" ? "--no-frozen-lockfile" : "--frozen-lockfile";
  const args = ["install", lockfile];
  const variables = { ...environment, HUSKY: "0" };
  if (!environment.NODE_AUTH_TOKEN) return { args, environment: variables };
  const path = `${environment.RUNNER_TEMP ?? "/tmp"}/install-${environment.GITHUB_RUN_ID ?? "0"}${name ? `-${name}` : ""}.npmrc`;
  return {
    args,
    environment: { ...variables, NPM_CONFIG_USERCONFIG: path },
    settings: { path, text: "//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}\n" },
  };
}

/**
 * Installs a repository's dependencies (`installPlan`), the npm token's settings file removed right after, even when
 * the install fails (on the self-hosted runner the work folder stays between runs). Returns pnpm's exit code.
 *
 * @example
 * process.exitCode = runInstall(process.env, system);
 */
export function runInstall(environment: Environment, system: InstallSystem): number {
  const { args, environment: variables, settings } = installPlan(environment);
  if (!settings) return system.run("pnpm", args, variables);
  system.writeText(settings.path, settings.text);
  try {
    return system.run("pnpm", args, variables);
  } finally {
    system.remove(settings.path);
  }
}
