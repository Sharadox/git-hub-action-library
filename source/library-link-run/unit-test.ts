import { createHash } from "node:crypto";
import { describe, expect, test, vi } from "vitest";
import {
  deployKeyRepositories,
  rewriteManifest,
  runLibraryLink,
} from "@sharadox/git-hub-action-library/library-link-run";
import type { LinkSystem } from "@sharadox/git-hub-action-library/library-link-run/type";

const key = (repository: string, commit: string, manifest: string) =>
  createHash("sha256")
    .update(JSON.stringify([repository, commit, manifest]))
    .digest("hex")
    .slice(0, 16);

describe("rewriteManifest", () => {
  test("points dependencies and development dependencies at their specs, the rest untouched", () => {
    const text = JSON.stringify({
      name: "site",
      dependencies: { "@sharadox/a": "^1.0.0", react: "19" },
      devDependencies: { "@sharadox/b": "^2.0.0" },
      peerDependencies: { "@sharadox/a": ">=1" },
    });
    expect(JSON.parse(rewriteManifest(text, { "@sharadox/a": "file:/a.tgz", "@sharadox/b": "2.1.0" }))).toEqual({
      name: "site",
      dependencies: { "@sharadox/a": "file:/a.tgz", react: "19" },
      devDependencies: { "@sharadox/b": "2.1.0" },
      peerDependencies: { "@sharadox/a": ">=1" },
    });
  });

  test("writes it as Prettier does (two spaces, a final line break), and returns the text itself when nothing changes", () => {
    const text = '{"dependencies":{"@sharadox/a":"^1.0.0"}}';
    expect(rewriteManifest(text, { "@sharadox/a": "1.0.1" })).toBe(
      '{\n  "dependencies": {\n    "@sharadox/a": "1.0.1"\n  }\n}\n',
    );
    expect(rewriteManifest(text, { "@sharadox/b": "1.0.1" })).toBe(text);
  });
});

describe("deployKeyRepositories", () => {
  test("names the repositories a JSON object of deploy keys opens, and none when it is empty", () => {
    expect(deployKeyRepositories('{"a-web-library":"-----BEGIN…","b":"…"}')).toEqual(["a-web-library", "b"]);
    expect(deployKeyRepositories("")).toEqual([]);
    expect(deployKeyRepositories(undefined)).toEqual([]);
  });

  test("refuses anything else without repeating it (it holds keys)", () => {
    expect(() => deployKeyRepositories("-----BEGIN OPENSSH PRIVATE KEY-----")).toThrow(
      "LIBRARY_DEPLOY_KEYS must be a JSON object of repository name: private key",
    );
    expect(() => deployKeyRepositories('{"a":1}')).toThrow("LIBRARY_DEPLOY_KEYS must be a JSON object");
    expect(() => deployKeyRepositories("[]")).toThrow("LIBRARY_DEPLOY_KEYS must be a JSON object");
  });
});

/**
 * A fake GitHub with a design library and a web library on development (both ahead of their releases), and a library
 * whose development is its release. The repository is /work/site: `../library-link` is /work/library-link.
 */
function system(files: Record<string, string>, folder: string[] = []) {
  const written: Record<string, string> = {};
  const appended: string[] = [];
  const built: string[] = [];
  const removed: string[] = [];
  const manifest = (value: object) => JSON.stringify(value);
  const repositories: Record<string, { references: Record<string, string>; manifest: string }> = {
    design: {
      references: { "refs/heads/development": "d1", "refs/tags/v0.4.2": "d0" },
      manifest: manifest({ name: "@sharadox/design", version: "0.4.2" }),
    },
    web: {
      references: { "refs/heads/development": "w1" },
      manifest: manifest({
        name: "@sharadox/web",
        version: "0.70.0",
        dependencies: { "@sharadox/design": "^0.4.0", "@sharadox/released": "^1.0.0" },
      }),
    },
    released: {
      references: { "refs/heads/development": "r1", "refs/tags/v1.2.0": "r0" },
      manifest: manifest({ name: "@sharadox/released", version: "1.2.0" }),
    },
  };
  const value: LinkSystem = {
    references: async (repository) => repositories[repository]?.references ?? null,
    read: async (repository, commit) => ({
      manifest: repositories[repository]!.manifest,
      lockfile: null,
      tree: repository === "released" ? "same" : commit,
    }),
    tree: async (repository) => (repository === "released" ? "same" : "other"),
    readFolder: async () => ({
      manifest: manifest({ name: "@sharadox/design", version: "0.5.0" }),
      lockfile: null,
      tree: "",
    }),
    build: vi.fn(async ({ library, tarball }) => void built.push(`${library.name} ${tarball}`)),
    buildFolder: vi.fn(async (directory, tarball) => void built.push(`folder ${directory} ${tarball}`)),
    hashFile: () => "f".repeat(64),
    exists: (path) => path in files,
    rename: vi.fn((from, to) => void built.push(`rename ${from} ${to}`)),
    resolve: (path) => path.replace(/^\.\.\//, "/work/"),
    list: () => folder,
    remove: (path) => void removed.push(path),
    readText: (path) => files[path] ?? null,
    writeText: (path, text) => void (written[path] = text),
    appendText: (path, text) => void appended.push(`${path} ${text}`),
  };
  return { value, written, appended, built, removed };
}

const site = JSON.stringify({
  name: "site",
  dependencies: { "@sharadox/web": "^0.69.0", "@sharadox/design": "^0.4.0", "@sharadox/released": "^1.0.0" },
});

/** What the fake design library is packed and keyed with: as it is (it depends on no other @sharadox library). */
const designManifest = JSON.stringify({ name: "@sharadox/design", version: "0.4.2" });
const designName = `design-${key("design", "d1", designManifest)}.tgz`;

describe("runLibraryLink", () => {
  test("links nothing on index: package.json stays as it is", async () => {
    const { value, written, appended, built } = system({ "package.json": site });
    const lines: string[] = [];
    const result = await runLibraryLink(
      { GITHUB_REF_NAME: "index", GITHUB_ENV: "/env", GITHUB_OUTPUT: "/output" },
      (line) => lines.push(line),
      value,
    );
    expect(result).toEqual({ linked: false });
    expect(written).toEqual({});
    expect(appended).toEqual(["/output built=false\n"]);
    expect(built).toEqual([]);
    expect(lines).toEqual(["Every @sharadox library comes from npm as locked."]);
  });

  test("a repository that doesn't link (LIBRARY_LINK false: a site on hold) takes releases on every branch", async () => {
    const { value, written, built } = system({ "package.json": site });
    const lines: string[] = [];
    const result = await runLibraryLink(
      { GITHUB_REF_NAME: "development", LIBRARY_LINK: "false" },
      (line) => lines.push(line),
      value,
    );
    expect(result).toEqual({ linked: false });
    expect(written).toEqual({});
    expect(built).toEqual([]);
    expect(lines).toEqual([
      "Linking is off for this repository: releases as locked.",
      "Every @sharadox library comes from npm as locked.",
    ]);
  });

  test("a repository without package.json, or without a branch name, links nothing", async () => {
    expect(await runLibraryLink({ GITHUB_REF_NAME: "development" }, () => {}, system({}).value)).toEqual({
      linked: false,
    });
    const { value, written } = system({ "package.json": site });
    expect(await runLibraryLink({}, () => {}, value)).toEqual({ linked: false });
    expect(written).toEqual({});
  });

  test("builds each library against the ones below it, then points the repository at them", async () => {
    const { value, written, appended, built } = system({ "package.json": site });
    const lines: string[] = [];
    const environment = {
      GITHUB_REF_NAME: "development",
      GITHUB_ENV: "/env",
      GITHUB_OUTPUT: "/output",
      GITHUB_STEP_SUMMARY: "/summary",
    };
    const result = await runLibraryLink(environment, (line) => lines.push(line), value);

    // A library whose branch is its release stays as the lockfile has it (index takes the same one).
    const specs = (folder: string) => ({
      "@sharadox/design": `file:${folder}/${designName}`,
      "@sharadox/released": "^1.0.0",
    });
    const webManifest = (folder: string) =>
      `${JSON.stringify({ name: "@sharadox/web", version: "0.70.0", dependencies: specs(folder) }, null, 2)}\n`;
    // Packed with paths from the repository (the same on every runner); installed with the absolute ones.
    const webName = `web-${key("web", "w1", webManifest("../library-link"))}.tgz`;
    expect(built).toEqual([
      `@sharadox/design /work/library-link/${designName}`,
      `@sharadox/web /work/library-link/${webName}`,
    ]);
    expect(vi.mocked(value.build).mock.calls[1]![0]).toMatchObject({
      manifest: webManifest("../library-link"),
      installManifest: webManifest("/work/library-link"),
    });
    expect(JSON.parse(written["package.json"]!).dependencies).toEqual({
      "@sharadox/web": `file:../library-link/${webName}`,
      "@sharadox/design": `file:../library-link/${designName}`,
      "@sharadox/released": "^1.0.0",
    });
    expect(result).toEqual({ linked: true, originalManifest: site });
    const state = createHash("sha256").update([designName, webName].sort().join("\n")).digest("hex").slice(0, 16);
    expect(appended).toEqual([
      "/env LIBRARY_LINKED=true\n",
      `/output built=true\nkey=${state}\n`,
      "/summary ### Linked libraries\n\n- @sharadox/design: development (d1)\n- @sharadox/web: development (w1)\n",
    ]);
    expect(lines).toContain("Linked: @sharadox/design, @sharadox/web. Every browser test runs.");
  });

  test("the repository is pointed only at the libraries it follows", async () => {
    const held = JSON.stringify({ dependencies: { "@sharadox/web": "^0.69.0", "@sharadox/design": "^0.3.0" } });
    const { value, written } = system({ "package.json": held });
    await runLibraryLink({ GITHUB_REF_NAME: "development" }, () => {}, value);
    const dependencies = JSON.parse(written["package.json"]!).dependencies;
    expect(dependencies["@sharadox/design"]).toBe("^0.3.0");
    expect(dependencies["@sharadox/web"]).toMatch(/^file:\.\.\/library-link\/web-/);
  });

  test("reuses a library built before at the same key, and removes the folder's other packages when asked", async () => {
    const stale = ["design-0000000000000000.tgz", "notes.txt", designName];
    const { value, built, removed, appended } = system(
      { "package.json": site, [`/work/links/${designName}`]: "" },
      stale,
    );
    const lines: string[] = [];
    const environment = {
      GITHUB_REF_NAME: "development",
      LIBRARY_LINK_FOLDER: "../links",
      LIBRARY_LINK_PRUNE: "true",
      GITHUB_OUTPUT: "/output",
    };
    await runLibraryLink(environment, (line) => lines.push(line), value);
    expect(built.map((line) => line.split(" ")[0])).toEqual(["@sharadox/web"]);
    expect(lines).toContain(`@sharadox/design: built before (../links/${designName})`);
    expect(removed).toEqual(["/work/links/design-0000000000000000.tgz"]);
    expect(appended[0]).toMatch(/^\/output built=true\n/);
  });

  test("says nothing was built when every library was there already", async () => {
    const lone = JSON.stringify({ dependencies: { "@sharadox/design": "^0.4.0" } });
    const { value, appended } = system({ "package.json": lone, [`/work/library-link/${designName}`]: "" });
    await runLibraryLink({ GITHUB_REF_NAME: "development", GITHUB_OUTPUT: "/output" }, () => {}, value);
    expect(appended).toEqual([expect.stringMatching(/^\/output built=false\nkey=/)]);
  });

  test("builds a local folder as it is, named after its packed content", async () => {
    const { value, written, built, appended } = system({ "package.json": site });
    const environment = {
      GITHUB_REF_NAME: "login.development",
      GITHUB_STEP_SUMMARY: "/summary",
      LIBRARY_LINK_FOLDERS: JSON.stringify({ design: "/work/design" }),
    };
    await runLibraryLink(environment, () => {}, value);
    const name = `design-${"f".repeat(16)}.tgz`;
    expect(built.slice(0, 2)).toEqual([
      "folder /work/design /work/library-link/design-local.tgz",
      `rename /work/library-link/design-local.tgz /work/library-link/${name}`,
    ]);
    expect(JSON.parse(written["package.json"]!).dependencies["@sharadox/design"]).toBe(`file:../library-link/${name}`);
    expect(appended.at(-1)).toContain("- @sharadox/design: /work/design\n");
  });

  test("a branch whose libraries are all released changes nothing: they come from npm as locked", async () => {
    const { value, written, appended } = system({
      "package.json": JSON.stringify({ dependencies: { "@sharadox/released": "^1.0.0" } }),
    });
    const result = await runLibraryLink({ GITHUB_REF_NAME: "development", GITHUB_ENV: "/env" }, () => {}, value);
    expect(result).toEqual({ linked: false });
    expect(written).toEqual({});
    expect(appended).toEqual([]);
  });

  test("private repositories are the deploy keys' and the listed ones", async () => {
    const { value } = system({
      "package.json": JSON.stringify({ dependencies: { "@sharadox/released": "^1.0.0" } }),
      "pnpm-lock.yaml":
        "importers:\n  .:\n    dependencies:\n      '@sharadox/released':\n        specifier: ^1.0.0\n        version: 1.0.0\n",
    });
    // Listed private, it is built from its release tag (v1.0.0), which the fake GitHub doesn't have.
    await expect(
      runLibraryLink({ GITHUB_REF_NAME: "index", LIBRARY_PRIVATE_REPOSITORIES: "other, released" }, () => {}, value),
    ).rejects.toThrow("@sharadox/released: no release tag v1.0.0");
    await expect(
      runLibraryLink({ GITHUB_REF_NAME: "index", LIBRARY_DEPLOY_KEYS: '{"released":"key"}' }, () => {}, value),
    ).rejects.toThrow("@sharadox/released: no release tag v1.0.0");
  });
});
