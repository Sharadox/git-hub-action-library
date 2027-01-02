import { describe, expect, test } from "vitest";
import { vercelProjectFile } from "@sharadox/git-hub-action-library/vercel-project-file";

const project = {
  id: "prj_1",
  name: "sharadox-web-application",
  framework: "nextjs",
  nodeVersion: "26.x",
  rootDirectory: null,
  outputDirectory: null,
  directoryListing: false,
  devCommand: null,
  buildCommand: "ignored",
  installCommand: "ignored",
};

describe("vercelProjectFile", () => {
  test("links the build to the project without pulling its variables: the site's own build, no second install", () => {
    expect(JSON.parse(vercelProjectFile({ project, team: "team_1", scripts: ["build", "lint"] }))).toEqual({
      projectId: "prj_1",
      orgId: "team_1",
      projectName: "sharadox-web-application",
      settings: {
        framework: "nextjs",
        nodeVersion: "26.x",
        rootDirectory: null,
        outputDirectory: null,
        directoryListing: false,
        devCommand: null,
        installCommand: "",
        buildCommand: "pnpm run build",
      },
    });
  });

  test("a site without a build script leaves the build to vercel.json or the framework", () => {
    const file = JSON.parse(vercelProjectFile({ project, team: "team_1", scripts: [], configuration: {} }));
    expect(file.settings.buildCommand).toBeNull();
  });

  test("keeps vercel.json's no-op commands (mail policy sites)", () => {
    const configuration = { installCommand: "true", buildCommand: "true", outputDirectory: "public" };
    expect(() => vercelProjectFile({ project, team: "team_1", scripts: [], configuration })).not.toThrow();
  });

  test("refuses a vercel.json that would build or install again", () => {
    expect(() =>
      vercelProjectFile({
        project,
        team: "team_1",
        scripts: ["build"],
        configuration: { buildCommand: "pnpm exec turbo run build" },
      }),
    ).toThrow(/buildCommand/);
    expect(() =>
      vercelProjectFile({
        project,
        team: "team_1",
        scripts: ["build"],
        configuration: { installCommand: "pnpm install --frozen-lockfile" },
      }),
    ).toThrow(/installCommand/);
  });

  test("missing project settings are null", () => {
    const file = JSON.parse(vercelProjectFile({ project: { id: "prj_1", name: "x" }, team: "team_1", scripts: [] }));
    expect(file.settings).toEqual({
      framework: null,
      nodeVersion: null,
      rootDirectory: null,
      outputDirectory: null,
      directoryListing: false,
      devCommand: null,
      installCommand: "",
      buildCommand: null,
    });
  });
});
