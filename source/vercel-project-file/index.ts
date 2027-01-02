import type { VercelProjectFileInput } from "@sharadox/git-hub-action-library/vercel-project-file/type";

/** Install commands that do nothing: continuous integration has installed the repository already. */
const NO_INSTALL = new Set(["", "true"]);

/**
 * The text of `.vercel/project.json`, which `vercel build` needs to build a project: the project's settings from the
 * Vercel API, written without `vercel pull`, so none of the project's variables (runtime secrets) reach the runner's
 * disk. The build doesn't install again (continuous integration did) and runs the site's own `build` script, never a
 * Turborepo build: Turborepo's cache key leaves out the branch, so it would replay another branch's build, with that
 * branch's addresses. A `vercel.json` that would install or build with Turborepo is refused, naming the key.
 *
 * @example
 * writeFileSync(".vercel/project.json", vercelProjectFile({ project, team: "team_…", scripts: ["build"] }));
 */
export function vercelProjectFile({ project, team, scripts, configuration = {} }: VercelProjectFileInput): string {
  const { installCommand, buildCommand } = configuration;
  if (installCommand !== undefined && !NO_INSTALL.has(installCommand.trim())) {
    throw new Error(
      `vercel.json's installCommand ("${installCommand}") installs again: remove it, continuous integration installs.`,
    );
  }
  if (buildCommand?.includes("turbo")) {
    throw new Error(
      `vercel.json's buildCommand ("${buildCommand}") builds with Turborepo, whose cache would replay another branch's ` +
        "build: remove it, the site's own build script runs.",
    );
  }
  return JSON.stringify({
    projectId: project.id,
    orgId: team,
    projectName: project.name,
    settings: {
      framework: project.framework ?? null,
      nodeVersion: project.nodeVersion ?? null,
      rootDirectory: project.rootDirectory ?? null,
      outputDirectory: project.outputDirectory ?? null,
      directoryListing: project.directoryListing ?? false,
      devCommand: project.devCommand ?? null,
      installCommand: "",
      buildCommand: scripts.includes("build") ? "pnpm run build" : null,
    },
  });
}
