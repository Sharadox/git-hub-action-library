import { describe, expect, test } from "vitest";
import { deploymentPlan } from "@sharadox/git-hub-action-library/deployment-plan";

const input = {
  branch: "login.development",
  commit: "be751d55bec7e55a46140c19bdcdef1a1f103c31",
  owner: "Sharadox",
  repository: "sharadox-web-application",
  baseDomain: "sharadox.com",
  runId: "20612345678",
  runAttempt: "1",
};

describe("deploymentPlan", () => {
  test("a feature branch is a preview on its own subdomain, with the variables Vercel would have set", () => {
    const plan = deploymentPlan(input)!;
    expect(plan.target).toBe("preview");
    expect(plan.address).toBe("https://login.development.sharadox.com");
    expect(plan.environment).toEqual({
      VERCEL_ENV: "preview",
      VERCEL_TARGET_ENV: "preview",
      VERCEL_GIT_PROVIDER: "github",
      VERCEL_GIT_REPO_OWNER: "Sharadox",
      VERCEL_GIT_REPO_SLUG: "sharadox-web-application",
      VERCEL_GIT_COMMIT_REF: "login.development",
      VERCEL_GIT_COMMIT_SHA: "be751d55bec7e55a46140c19bdcdef1a1f103c31",
      VERCEL_PROJECT_PRODUCTION_URL: "sharadox.com",
      VERCEL_BRANCH_URL: "login.development.sharadox.com",
      NEXT_DEPLOYMENT_ID: "be751d55bec7-20612345678-1",
    });
    expect(plan.buildArguments).toEqual(["build"]);
    expect(plan.deployArguments).toEqual([
      "deploy",
      "--prebuilt",
      // One archive (a part per 100 MB) in place of every changed file: each file counts toward Vercel's 40,000
      // uploads a day, and a Next.js build changes about 2,250 of them.
      "--archive=tgz",
      "--json",
      "--meta",
      "githubDeployment=1",
      "--meta",
      "githubCommitRef=login.development",
      "--meta",
      "githubCommitSha=be751d55bec7e55a46140c19bdcdef1a1f103c31",
      "--meta",
      "githubCommitOrg=Sharadox",
      "--meta",
      "githubCommitRepo=sharadox-web-application",
      "--meta",
      "githubOrg=Sharadox",
      "--meta",
      "githubRepo=sharadox-web-application",
    ]);
  });

  test("development is a preview on development.<domain>", () => {
    const plan = deploymentPlan({ ...input, branch: "development" })!;
    expect(plan.target).toBe("preview");
    expect(plan.address).toBe("https://development.sharadox.com");
    expect(plan.environment.VERCEL_BRANCH_URL).toBe("development.sharadox.com");
  });

  test("index is production on the domain itself, with no branch address", () => {
    const plan = deploymentPlan({ ...input, branch: "index" })!;
    expect(plan.target).toBe("production");
    expect(plan.address).toBe("https://sharadox.com");
    expect(plan.environment.VERCEL_ENV).toBe("production");
    expect(plan.environment.VERCEL_TARGET_ENV).toBe("production");
    expect(plan.environment).not.toHaveProperty("VERCEL_BRANCH_URL");
    expect(plan.buildArguments).toEqual(["build", "--prod"]);
    expect(plan.deployArguments.slice(0, 5)).toEqual(["deploy", "--prebuilt", "--archive=tgz", "--json", "--prod"]);
  });

  test("Dependabot's and invalid branches never deploy", () => {
    expect(deploymentPlan({ ...input, branch: "dependabot/npm_and_yarn/next-16.5.0" })).toBeUndefined();
    expect(deploymentPlan({ ...input, branch: "Login.development" })).toBeUndefined();
    expect(deploymentPlan({ ...input, branch: "main" })).toBeUndefined();
  });

  test("without a base domain the deployment keeps Vercel's own addresses", () => {
    const plan = deploymentPlan({ ...input, baseDomain: "" })!;
    expect(plan.address).toBeUndefined();
    expect(plan.environment).not.toHaveProperty("VERCEL_BRANCH_URL");
    expect(plan.environment).not.toHaveProperty("VERCEL_PROJECT_PRODUCTION_URL");
  });

  test("the deployment identifier is what Vercel accepts: at most 32 letters, digits and hyphens, never dpl_", () => {
    const plan = deploymentPlan({ ...input, runId: "123456789012345678901234", runAttempt: "12" })!;
    expect(plan.environment.NEXT_DEPLOYMENT_ID).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
    expect(plan.environment.NEXT_DEPLOYMENT_ID).not.toMatch(/^dpl_/);
    expect(plan.environment.NEXT_DEPLOYMENT_ID).toHaveLength(32);
  });

  test("another integration branch name is followed", () => {
    const plan = deploymentPlan({
      ...input,
      branch: "login.staging",
      names: { production: "main", integration: "staging" },
    })!;
    expect(plan.address).toBe("https://login.staging.sharadox.com");
  });
});
