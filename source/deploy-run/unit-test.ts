import { describe, expect, test, vi } from "vitest";
import { DEPLOYMENT_KEY_VERSION, runDeploy, VERCEL_VERSION } from "@sharadox/git-hub-action-library/deploy-run";
import type { DeploySystem } from "@sharadox/git-hub-action-library/deploy-run/type";

const environment = {
  GITHUB_REF_NAME: "login.development",
  GITHUB_SHA: "be751d55bec7e55a46140c19bdcdef1a1f103c31",
  GITHUB_REPOSITORY: "Sharadox/sharadox-web-application",
  GITHUB_RUN_ID: "20612345678",
  GITHUB_RUN_ATTEMPT: "1",
  GITHUB_STEP_SUMMARY: "/summary",
  BASE_DOMAIN: "sharadox.com",
  VERCEL_PROJECT_ID: "prj_1",
  VERCEL_TEAM_ID: "team_1",
  VERCEL_TOKEN: "secret",
};

const project = { id: "prj_1", name: "sharadox-web-application", framework: "nextjs", nodeVersion: "26.x" };
const ready = (meta: Record<string, string>) => ({ deployments: [{ url: "old.vercel.app", meta }] });
const response = (body: unknown, ok = true) => ({
  ok,
  status: ok ? 200 : 403,
  text: () => Promise.resolve(JSON.stringify(body)),
  json: () => Promise.resolve(body),
});
const deployed = JSON.stringify({
  status: "ok",
  deployment: { url: "https://sharadox-web-application-abc-sharadox.vercel.app", readyState: "READY" },
});

/** A system where the site has a build script and vercel.json, and the branch's last deployment differs. */
function system(overrides: Partial<DeploySystem> = {}, files: Record<string, string> = {}) {
  const written: Record<string, string> = {};
  const appended: string[] = [];
  const calls: { command: string; args: string[]; environment: Record<string, string | undefined> }[] = [];
  const text: Record<string, string> = {
    "package.json": JSON.stringify({ scripts: { build: "next build", lint: "eslint ." } }),
    "vercel.json": JSON.stringify({ framework: "nextjs", git: { deploymentEnabled: false } }),
    ...files,
  };
  const value: DeploySystem = {
    fetch: vi.fn(async (url: string) =>
      response(url.includes("/v9/projects/") ? project : ready({ deploymentKey: "another" })),
    ),
    run: vi.fn((command, args, options) => {
      calls.push({ command, args, environment: options.environment });
      if (args.includes("--dry=json"))
        return { status: 0, output: JSON.stringify({ tasks: [{ task: "build", hash: "turbohash" }] }) };
      if (command === "git") return { status: 0, output: "treehash\n" };
      if (args.includes("deploy")) return { status: 0, output: deployed };
      return { status: 0, output: "" };
    }),
    readText: (path) => text[path],
    writeText: (path, content) => {
      written[path] = content;
    },
    appendText: (path, content) => {
      appended.push(`${path}:${content}`);
    },
    ...overrides,
  };
  return { value, written, appended, calls };
}

describe("runDeploy", () => {
  test("builds a feature branch once and deploys that build as a preview on the branch's domain", async () => {
    const { value, written, appended, calls } = system();
    const write = vi.fn();
    expect(await runDeploy(environment, write, value)).toBe(0);
    // The project is linked from the API, with none of its variables on disk.
    expect(JSON.parse(written[".vercel/project.json"]!)).toMatchObject({
      projectId: "prj_1",
      orgId: "team_1",
      settings: { framework: "nextjs", installCommand: "", buildCommand: "pnpm run build" },
    });
    const build = calls.find((call) => call.args.includes("build") && call.command === "npx")!;
    expect(build.args).toEqual(["--yes", `vercel@${VERCEL_VERSION}`, "build"]);
    expect(build.environment).toMatchObject({
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "login.development",
      VERCEL_BRANCH_URL: "login.development.sharadox.com",
      VERCEL_TOKEN: "secret",
      // The CLI takes the project from the environment only with its team beside it.
      VERCEL_PROJECT_ID: "prj_1",
      VERCEL_ORG_ID: "team_1",
    });
    const deploy = calls.find((call) => call.args.includes("deploy"))!;
    expect(deploy.args.slice(0, 6)).toEqual([
      "--yes",
      `vercel@${VERCEL_VERSION}`,
      "deploy",
      "--prebuilt",
      "--archive=tgz",
      "--json",
    ]);
    expect(deploy.args).toContain("githubCommitRef=login.development");
    const key = deploy.args.find((argument) => argument.startsWith("deploymentKey="))!;
    expect(key).toMatch(/^deploymentKey=[0-9a-f]{64}$/);
    expect(write).toHaveBeenCalledWith(
      "::notice::login.development is deployed on https://login.development.sharadox.com (Vercel team only)",
    );
    expect(appended.join("")).toContain("https://login.development.sharadox.com");
    expect(appended.join("")).toContain("sharadox-web-application-abc-sharadox.vercel.app");
  });

  test("asks Vercel for the branch's last ready deployment, with the token in a header", async () => {
    const { value } = system();
    await runDeploy(environment, vi.fn(), value);
    const [url, init] = vi.mocked(value.fetch).mock.calls[1]!;
    expect(url).toBe(
      "https://api.vercel.com/v6/deployments?teamId=team_1&projectId=prj_1&state=READY&limit=1&meta-githubCommitRef=login.development",
    );
    expect(init.headers.Authorization).toBe("Bearer secret");
  });

  test("skips a deployment whose build would be the same as the branch's last one", async () => {
    const first = system();
    await runDeploy(environment, vi.fn(), first.value);
    const key = first.calls
      .find((call) => call.args.includes("deploy"))!
      .args.find((argument) => argument.startsWith("deploymentKey="))!
      .slice("deploymentKey=".length);
    const { value, calls } = system({
      fetch: vi.fn(async (url: string) =>
        response(url.includes("/v9/projects/") ? project : ready({ deploymentKey: key })),
      ),
    });
    const write = vi.fn();
    expect(await runDeploy(environment, write, value)).toBe(0);
    expect(calls.some((call) => call.command === "npx")).toBe(false);
    expect(write).toHaveBeenCalledWith(
      "::notice::login.development is unchanged since https://old.vercel.app: nothing to deploy (run the workflow by hand to deploy anyway)",
    );
  });

  test("deploys an unchanged build when asked to (a workflow started by hand)", async () => {
    const { value, calls } = system({
      fetch: vi.fn(async (url: string) => response(url.includes("/v9/projects/") ? project : ready({}))),
    });
    // Every key matches nothing here, but FORCE also skips the question.
    expect(await runDeploy({ ...environment, FORCE: "true" }, vi.fn(), value)).toBe(0);
    expect(vi.mocked(value.fetch)).toHaveBeenCalledTimes(1);
    expect(calls.some((call) => call.args.includes("deploy"))).toBe(true);
  });

  test("the key changes with vercel.json, the build and the key's own version", async () => {
    const keyOf = async (files: Record<string, string>, hash = "turbohash") => {
      const { value, calls } = system(
        {
          run: vi.fn((command, args) => {
            calls.push({ command, args, environment: {} });
            if (args.includes("--dry=json"))
              return { status: 0, output: JSON.stringify({ tasks: [{ task: "build", hash }] }) };
            return { status: 0, output: deployed };
          }),
        },
        files,
      );
      await runDeploy(environment, vi.fn(), value);
      return calls
        .find((call) => call.args.includes("deploy"))!
        .args.find((argument) => argument.startsWith("deploymentKey="));
    };
    const base = await keyOf({});
    expect(await keyOf({})).toBe(base);
    expect(await keyOf({ "vercel.json": "{}" })).not.toBe(base);
    expect(await keyOf({}, "other")).not.toBe(base);
    expect(DEPLOYMENT_KEY_VERSION).toBeTruthy();
  });

  test("a site without a build script (a mail policy) is keyed by its commit's tree and keeps vercel.json's commands", async () => {
    const { value, calls, written } = system(
      {},
      {
        "package.json": JSON.stringify({}),
        "vercel.json": JSON.stringify({ installCommand: "true", buildCommand: "true", outputDirectory: "public" }),
      },
    );
    expect(await runDeploy(environment, vi.fn(), value)).toBe(0);
    expect(calls.some((call) => call.args.includes("--dry=json"))).toBe(false);
    expect(calls.find((call) => call.command === "git")!.args).toEqual(["rev-parse", "HEAD^{tree}"]);
    expect(JSON.parse(written[".vercel/project.json"]!).settings.buildCommand).toBeNull();
  });

  test("a site without vercel.json or package.json deploys too", async () => {
    const { value } = system({ readText: (path) => (path === "package.json" ? "{}" : undefined) });
    expect(await runDeploy(environment, vi.fn(), value)).toBe(0);
    const bare = system({ readText: () => undefined });
    expect(await runDeploy({ ...environment, GITHUB_REPOSITORY: "Sharadox" }, vi.fn(), bare.value)).toBe(0);
  });

  test("index deploys to production, asking for production's last deployment", async () => {
    const { value, calls } = system();
    const write = vi.fn();
    expect(await runDeploy({ ...environment, GITHUB_REF_NAME: "index" }, write, value)).toBe(0);
    expect(vi.mocked(value.fetch).mock.calls[1]![0]).toContain("&target=production&");
    expect(calls.find((call) => call.command === "npx")!.args).toEqual([
      "--yes",
      `vercel@${VERCEL_VERSION}`,
      "build",
      "--prod",
    ]);
    expect(calls.find((call) => call.args.includes("deploy"))!.args).toContain("--prod");
    expect(write).toHaveBeenCalledWith("::notice::index is deployed on https://sharadox.com");
  });

  test("a site without a domain names its deployment's own address", async () => {
    const { value } = system();
    const write = vi.fn();
    expect(await runDeploy({ ...environment, BASE_DOMAIN: "" }, write, value)).toBe(0);
    expect(write).toHaveBeenCalledWith(
      "::notice::login.development is deployed on https://sharadox-web-application-abc-sharadox.vercel.app (Vercel team only)",
    );
  });

  test("Dependabot's branches never deploy", async () => {
    const { value } = system();
    const write = vi.fn();
    expect(
      await runDeploy({ ...environment, GITHUB_REF_NAME: "dependabot/npm_and_yarn/next-16.5.0" }, write, value),
    ).toBe(0);
    expect(value.fetch).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledWith("dependabot/npm_and_yarn/next-16.5.0 never deploys.");
    expect(await runDeploy({}, write, value)).toBe(0);
  });

  test("needs the project, the team and the token", async () => {
    const write = vi.fn();
    expect(await runDeploy({ GITHUB_REF_NAME: "development" }, write, system().value)).toBe(1);
    expect(write).toHaveBeenCalledWith("::error::vercel-project-id, vercel-team-id and vercel-token are required.");
  });

  test("reports what Vercel refuses: the project, a failed build, a failed deployment", async () => {
    const refused = system({ fetch: vi.fn(async () => response({ error: { message: "Forbidden" } }, false)) });
    const write = vi.fn();
    expect(await runDeploy(environment, write, refused.value)).toBe(1);
    expect(write).toHaveBeenCalledWith(
      expect.stringMatching(/^::error::Vercel refused to read the project prj_1: 403/),
    );

    const broken = system({
      run: vi.fn((_, args) => ({
        status: args.includes("build") && !args.includes("--dry=json") ? 1 : 0,
        output: JSON.stringify({ tasks: [{ task: "build", hash: "h" }] }),
      })),
    });
    const write2 = vi.fn();
    expect(await runDeploy(environment, write2, broken.value)).toBe(1);
    expect(write2).toHaveBeenCalledWith("::error::vercel build failed (exit code 1).");

    const failed = JSON.stringify({
      status: "error",
      reason: "deploy_failed",
      message: "A deployment with that id exists.",
    });
    const undeployed = system({
      run: vi.fn((_, args) =>
        args.includes("deploy")
          ? { status: 0, output: failed }
          : { status: 0, output: JSON.stringify({ tasks: [{ task: "build", hash: "h" }] }) },
      ),
    });
    const write3 = vi.fn();
    expect(await runDeploy(environment, write3, undeployed.value)).toBe(1);
    expect(write3).toHaveBeenCalledWith("::error::vercel deploy failed: A deployment with that id exists.");

    const silent = system({
      run: vi.fn((_, args) =>
        args.includes("deploy")
          ? { status: 2, output: "not json" }
          : { status: 0, output: JSON.stringify({ tasks: [{ task: "build", hash: "h" }] }) },
      ),
    });
    const write4 = vi.fn();
    expect(await runDeploy(environment, write4, silent.value)).toBe(1);
    expect(write4).toHaveBeenCalledWith("::error::vercel deploy failed: exit code 2.");
  });

  test("reads the deployment's address in either of the CLI's answers, and logs an answer it can't read", async () => {
    const answered = (output: string) =>
      system({
        run: vi.fn((_, args) =>
          args.includes("deploy")
            ? { status: 0, output }
            : { status: 0, output: JSON.stringify({ tasks: [{ task: "build", hash: "h" }] }) },
        ),
      }).value;
    const write = vi.fn();
    expect(
      await runDeploy({ ...environment, BASE_DOMAIN: "" }, write, answered(JSON.stringify({ url: "bare.vercel.app" }))),
    ).toBe(0);
    expect(write).toHaveBeenCalledWith(
      "::notice::login.development is deployed on https://bare.vercel.app (Vercel team only)",
    );
    const unreadable = vi.fn();
    expect(await runDeploy(environment, unreadable, answered(JSON.stringify({ status: "ok" })))).toBe(1);
    expect(unreadable).toHaveBeenCalledWith('The Vercel CLI answered: {"status":"ok"}');
    expect(unreadable).toHaveBeenCalledWith("::error::vercel deploy failed: no deployment address in its answer.");
  });

  test("a vercel.json that would build again is refused before anything runs", async () => {
    const { value, calls } = system(
      {},
      { "vercel.json": JSON.stringify({ buildCommand: "pnpm exec turbo run build" }) },
    );
    const write = vi.fn();
    expect(await runDeploy(environment, write, value)).toBe(1);
    expect(calls).toHaveLength(0);
    expect(write).toHaveBeenCalledWith(expect.stringMatching(/^::error::vercel.json's buildCommand/));
  });

  test("a build hash Turborepo doesn't give is an error", async () => {
    const { value } = system({ run: vi.fn(() => ({ status: 0, output: JSON.stringify({ tasks: [] }) })) });
    const write = vi.fn();
    expect(await runDeploy(environment, write, value)).toBe(1);
    expect(write).toHaveBeenCalledWith("::error::Turborepo gave no hash for the build task.");
  });

  test("the summary is skipped without a summary file", async () => {
    const { value, appended } = system();
    expect(await runDeploy({ ...environment, GITHUB_STEP_SUMMARY: undefined }, vi.fn(), value)).toBe(0);
    expect(appended).toHaveLength(0);
  });
});
