import type { BranchNames } from "@sharadox/git-hub-action-library/branch/type";

/** What a deployment is made from: the pushed branch and commit, the repository, and the site's domain. */
export interface DeploymentInput {
  /** The pushed branch (`index`, `development`, `<feature>.development`). */
  branch: string;
  /** The pushed commit's full hash. */
  commit: string;
  /** The repository's owner on GitHub (`Sharadox`). */
  owner: string;
  /** The repository's name. */
  repository: string;
  /** The site's production domain (the repository's `BASE_DOMAIN`); empty keeps Vercel's own addresses. */
  baseDomain: string;
  /** The workflow run's id (`GITHUB_RUN_ID`), which makes the deployment identifier unique. */
  runId: string;
  /** The workflow run's attempt (`GITHUB_RUN_ATTEMPT`). */
  runAttempt: string;
  /** The branch names, `index` and `development` by default. */
  names?: BranchNames;
}

/** How a branch is built and deployed on Vercel. */
export interface DeploymentPlan {
  /** Production for the production branch, a preview for every other one. */
  target: "production" | "preview";
  /** The address the deployment is served on (the branch's domain), when the site has a domain. */
  address: string | undefined;
  /** The variables Vercel sets when it builds itself, for `vercel build` and the site's build. */
  environment: Record<string, string>;
  /** The Vercel CLI's arguments for the build. */
  buildArguments: string[];
  /** The Vercel CLI's arguments for the deployment of that build. */
  deployArguments: string[];
}
