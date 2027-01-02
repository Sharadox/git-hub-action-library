import { createHash } from "node:crypto";
import { reportErrors, reportNotice } from "@sharadox/git-hub-action-library/action-output";
import type { Environment, Write } from "@sharadox/git-hub-action-library/action-output/type";
import { deploymentPlan } from "@sharadox/git-hub-action-library/deployment-plan";
import type { DeploySystem } from "@sharadox/git-hub-action-library/deploy-run/type";
import { vercelProjectFile } from "@sharadox/git-hub-action-library/vercel-project-file";
import type { VercelConfiguration, VercelProject } from "@sharadox/git-hub-action-library/vercel-project-file/type";

/** The Vercel CLI every deployment uses, pinned so a new release can't change a deployment unannounced. */
export const VERCEL_VERSION = "69.12.0";

/** Part of every deployment key: raised when the way a build is made changes, so every branch deploys again. */
export const DEPLOYMENT_KEY_VERSION = "1";

const API = "https://api.vercel.com";

/** What `vercel deploy --json` writes. */
interface DeployAnswer {
  status?: string;
  message?: string;
  /** The deployment (the CLI's answer in non-interactive mode). */
  deployment?: { url?: string };
  /** The deployment's address, in older answers. */
  url?: string;
}

/** The hash of what a build is made from: Turborepo's build task hash, or the commit's tree without a build. */
function sourceHash(system: DeploySystem, scripts: readonly string[], environment: Environment): string {
  if (!scripts.includes("build")) {
    return system.run("git", ["rev-parse", "HEAD^{tree}"], { environment, capture: true }).output.trim();
  }
  const dry = system.run("pnpm", ["exec", "turbo", "run", "build", "--dry=json"], { environment, capture: true });
  const task = (JSON.parse(dry.output) as { tasks: { task: string; hash: string }[] }).tasks.find(
    ({ task }) => task === "build",
  );
  if (!task) throw new Error("Turborepo gave no hash for the build task.");
  return task.hash;
}

/**
 * The deploy action: builds the pushed branch once on the runner and deploys that build to Vercel
 * (`vercel build`, then `vercel deploy --prebuilt --archive=tgz`), so Vercel never builds. `index` goes to production, `development`
 * and each `<feature>.development` to a preview on its own domain; Dependabot's branches never deploy. The project is
 * linked from the Vercel API (`.vercel/project.json`, without pulling its variables, so no runtime secret reaches the
 * disk). A branch whose build would be the same as its last ready deployment (the same deployment key: Turborepo's
 * build hash, or the commit's tree for a site without a build, with `vercel.json`) isn't deployed again, unless
 * `FORCE` is `"true"`. Reads `GITHUB_REF_NAME`, `GITHUB_SHA`, `GITHUB_REPOSITORY`, `GITHUB_RUN_ID`,
 * `GITHUB_RUN_ATTEMPT`, `GITHUB_STEP_SUMMARY`, `BASE_DOMAIN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID`, `VERCEL_TOKEN`
 * and `FORCE`. Returns the exit code.
 */
export async function runDeploy(environment: Environment, write: Write, system: DeploySystem): Promise<number> {
  const branch = environment.GITHUB_REF_NAME ?? "";
  const [owner, repository = ""] = (environment.GITHUB_REPOSITORY ?? "").split("/") as [string, string?];
  const plan = deploymentPlan({
    branch,
    commit: environment.GITHUB_SHA ?? "",
    owner,
    repository,
    baseDomain: environment.BASE_DOMAIN ?? "",
    runId: environment.GITHUB_RUN_ID ?? "0",
    runAttempt: environment.GITHUB_RUN_ATTEMPT ?? "1",
  });
  if (!plan) {
    write(`${branch} never deploys.`);
    return 0;
  }
  const { VERCEL_PROJECT_ID: projectId, VERCEL_TEAM_ID: team, VERCEL_TOKEN: token } = environment;
  if (!projectId || !team || !token) {
    return reportErrors(["vercel-project-id, vercel-team-id and vercel-token are required."], write);
  }
  try {
    const scripts = Object.keys(
      (JSON.parse(system.readText("package.json") ?? "{}") as { scripts?: object }).scripts ?? {},
    );
    const configurationText = system.readText("vercel.json") ?? "";
    const configuration = (configurationText ? JSON.parse(configurationText) : {}) as VercelConfiguration;
    const headers = { Authorization: `Bearer ${token}` };
    const answer = await system.fetch(`${API}/v9/projects/${projectId}?teamId=${team}`, { method: "GET", headers });
    if (!answer.ok) {
      throw new Error(`Vercel refused to read the project ${projectId}: ${answer.status} ${await answer.text()}`);
    }
    const projectFile = vercelProjectFile({
      project: (await answer.json()) as VercelProject,
      team,
      scripts,
      configuration,
    });
    const key = createHash("sha256")
      .update([DEPLOYMENT_KEY_VERSION, sourceHash(system, scripts, environment), configurationText].join("\n"))
      .digest("hex");
    if (environment.FORCE !== "true") {
      const target = plan.target === "production" ? "&target=production" : "";
      const latest = await system.fetch(
        `${API}/v6/deployments?teamId=${team}&projectId=${projectId}${target}&state=READY&limit=1&meta-githubCommitRef=${encodeURIComponent(branch)}`,
        { method: "GET", headers },
      );
      const last = ((await latest.json()) as { deployments?: { url: string; meta?: Record<string, string> }[] })
        .deployments?.[0];
      if (last?.meta?.deploymentKey === key) {
        reportNotice(
          `${branch} is unchanged since https://${last.url}: nothing to deploy (run the workflow by hand to deploy anyway)`,
          write,
        );
        return 0;
      }
    }
    system.writeText(".vercel/project.json", projectFile);
    // The CLI reads the project from the environment only with its team beside it (VERCEL_ORG_ID).
    const variables = { ...environment, ...plan.environment, VERCEL_ORG_ID: team };
    const cli = ["--yes", `vercel@${VERCEL_VERSION}`];
    const build = system.run("npx", [...cli, ...plan.buildArguments], { environment: variables });
    if (build.status !== 0) throw new Error(`vercel build failed (exit code ${build.status}).`);
    const deploy = system.run("npx", [...cli, ...plan.deployArguments, "--meta", `deploymentKey=${key}`], {
      environment: variables,
      capture: true,
    });
    let deployed: DeployAnswer = {};
    try {
      deployed = JSON.parse(deploy.output) as DeployAnswer;
    } catch {
      deployed = { status: "error", message: `exit code ${deploy.status}.` };
    }
    if (deployed.status === "error") throw new Error(`vercel deploy failed: ${deployed.message}`);
    const host = deployed.deployment?.url ?? deployed.url;
    if (!host) {
      // The answer holds addresses and states only, never a secret: logged so a new answer's shape can be read.
      write(`The Vercel CLI answered: ${deploy.output.trim()}`);
      throw new Error("vercel deploy failed: no deployment address in its answer.");
    }
    const url = host.startsWith("https://") ? host : `https://${host}`;
    const address = plan.address ?? url;
    reportNotice(`${branch} is deployed on ${address}${plan.target === "preview" ? " (Vercel team only)" : ""}`, write);
    if (environment.GITHUB_STEP_SUMMARY) {
      system.appendText(
        environment.GITHUB_STEP_SUMMARY,
        `### Deployed\n\n- Address: ${address}\n- Deployment: ${url}\n- Target: ${plan.target}\n`,
      );
    }
    return 0;
  } catch (error) {
    return reportErrors([(error as Error).message], write);
  }
}
