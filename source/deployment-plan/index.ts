import { DEFAULT_BRANCH_NAMES, parseBranch } from "@sharadox/git-hub-action-library/branch";
import { branchDomain } from "@sharadox/git-hub-action-library/branch-domain";
import type { DeploymentInput, DeploymentPlan } from "@sharadox/git-hub-action-library/deployment-plan/type";

/** The longest deployment identifier Vercel accepts. */
const IDENTIFIER_LENGTH = 32;

/**
 * How continuous integration builds a branch and sends the build to Vercel (`vercel build`, then
 * `vercel deploy --prebuilt`): the production branch to production, `development` and each feature to a preview
 * on its own subdomain; Dependabot's and invalid branches never deploy (undefined). Vercel sets its system variables
 * only when it builds itself, so the plan sets the ones the sites read while building (the environment, the branch,
 * the branch's and the production's domain), and a deployment identifier of its own (`NEXT_DEPLOYMENT_ID`, unique per
 * run, at most 32 characters, never `dpl_`), which keeps Skew Protection working for a build made outside Vercel.
 * The deployment carries GitHub's metadata, so Vercel links it to the commit and serves it on the branch's domains.
 * The build goes up as one archive (`--archive=tgz`, a part per 100 MB): Vercel counts every uploaded file toward a
 * team's 40,000 uploads a day (`api-upload-paid`), and file by file a Next.js build changes about 2,250 of them each
 * time (every prerendered page's files carry the build's identifiers), so about 17 deployments a day used it up.
 *
 * @example
 * deploymentPlan({ branch: "login.development", commit, owner: "Sharadox", repository: "sharadox-web-application",
 *   baseDomain: "sharadox.com", runId: "1", runAttempt: "1" })!.address; // "https://login.development.sharadox.com"
 */
export function deploymentPlan({
  branch,
  commit,
  owner,
  repository,
  baseDomain,
  runId,
  runAttempt,
  names = DEFAULT_BRANCH_NAMES,
}: DeploymentInput): DeploymentPlan | undefined {
  const { kind } = parseBranch(branch, names);
  if (kind === "dependabot" || kind === "invalid") return undefined;
  const target = kind === "production" ? "production" : "preview";
  const domain = baseDomain ? branchDomain(branch, baseDomain, names) : undefined;
  const environment: Record<string, string> = {
    VERCEL_ENV: target,
    VERCEL_TARGET_ENV: target,
    VERCEL_GIT_PROVIDER: "github",
    VERCEL_GIT_REPO_OWNER: owner,
    VERCEL_GIT_REPO_SLUG: repository,
    VERCEL_GIT_COMMIT_REF: branch,
    VERCEL_GIT_COMMIT_SHA: commit,
    ...(baseDomain ? { VERCEL_PROJECT_PRODUCTION_URL: baseDomain } : {}),
    ...(domain && target === "preview" ? { VERCEL_BRANCH_URL: domain } : {}),
    NEXT_DEPLOYMENT_ID: `${commit.slice(0, 12)}-${runId}-${runAttempt}`.slice(0, IDENTIFIER_LENGTH),
  };
  const production = target === "production" ? ["--prod"] : [];
  const meta = {
    githubDeployment: "1",
    githubCommitRef: branch,
    githubCommitSha: commit,
    githubCommitOrg: owner,
    githubCommitRepo: repository,
    githubOrg: owner,
    githubRepo: repository,
  };
  return {
    target,
    address: domain && `https://${domain}`,
    environment,
    buildArguments: ["build", ...production],
    deployArguments: [
      "deploy",
      "--prebuilt",
      "--archive=tgz",
      "--json",
      ...production,
      ...Object.entries(meta).flatMap(([key, value]) => ["--meta", `${key}=${value}`]),
    ],
  };
}
