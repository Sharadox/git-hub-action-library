import { describe, expect, test } from "vitest";
import {
  follows,
  latestRelease,
  linkReference,
  lockfileVersion,
  planLibraryLinks,
} from "@sharadox/git-hub-action-library/library-link";
import type { LinkSource, Manifest } from "@sharadox/git-hub-action-library/library-link/type";

/** A repository on the fake GitHub: its references, and each commit's files. */
interface FakeRepository {
  references: Record<string, string>;
  commits: Record<string, { manifest: Manifest; lockfile?: string; tree?: string }>;
}

function source(repositories: Record<string, FakeRepository>, folders: Record<string, Manifest> = {}) {
  const reads: string[] = [];
  const value: LinkSource = {
    references: async (repository) => repositories[repository]?.references ?? null,
    read: async (repository, commit) => {
      reads.push(`${repository}@${commit}`);
      const files = repositories[repository]!.commits[commit]!;
      return { manifest: JSON.stringify(files.manifest), lockfile: files.lockfile ?? null, tree: files.tree ?? commit };
    },
    tree: async (repository, commit) => repositories[repository]!.commits[commit]?.tree ?? commit,
    readFolder: async (directory) => ({ manifest: JSON.stringify(folders[directory]), lockfile: null, tree: "" }),
  };
  return { value, reads };
}

const lockfile = (entries: Record<string, string>) =>
  `lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n${Object.entries(entries)
    .map(
      ([name, version]) =>
        `      '${name}':\n        specifier: ^${version}\n        version: ${version}(react@19.3.1)\n`,
    )
    .join("")}\npackages:\n`;

/** A public library whose development is ahead of its last release (0.2.0, tag commit `released`). */
const unreleased = (dependencies: Record<string, string> = {}, devDependencies: Record<string, string> = {}) => ({
  references: { "refs/heads/development": "d1", "refs/tags/v0.2.0": "released" },
  commits: {
    d1: { manifest: { name: "x", version: "0.2.0", dependencies, devDependencies }, tree: "t-development" },
    released: { manifest: { version: "0.2.0" }, tree: "t-released" },
  },
});

describe("linkReference", () => {
  const references = { "refs/heads/development": "d", "refs/heads/login.development": "f" };

  test("a feature links the library's branch of the same name, else its development", () => {
    expect(linkReference("login.development", references)).toBe("refs/heads/login.development");
    expect(linkReference("other.development", references)).toBe("refs/heads/development");
  });

  test("development links development; other branches and a library without development link nothing", () => {
    expect(linkReference("development", references)).toBe("refs/heads/development");
    expect(linkReference("index", references)).toBeUndefined();
    expect(linkReference("dependabot/npm_and_yarn/x", references)).toBeUndefined();
    expect(linkReference("login.development", {})).toBeUndefined();
  });
});

describe("lockfileVersion", () => {
  test("reads the version the repository's own lockfile resolves a dependency to", () => {
    const text = lockfile({ "@sharadox/a": "0.32.6", "@sharadox/b": "1.0.0-development.3" });
    expect(lockfileVersion(text, "@sharadox/a")).toBe("0.32.6");
    expect(lockfileVersion(text, "@sharadox/b")).toBe("1.0.0-development.3");
  });

  test("is undefined without a lockfile or an entry", () => {
    expect(lockfileVersion(null, "@sharadox/a")).toBeUndefined();
    expect(lockfileVersion(lockfile({}), "@sharadox/a")).toBeUndefined();
  });
});

describe("latestRelease", () => {
  test("is the highest v<major>.<minor>.<patch> tag, prereleases and other references left out", () => {
    const references = {
      "refs/tags/v0.9.0": "a",
      "refs/tags/v0.10.0": "b",
      "refs/tags/v0.10.1-login.3": "c",
      "refs/heads/development": "d",
      "refs/tags/v0.2.11": "e",
    };
    expect(latestRelease(references)).toBe("0.10.0");
    expect(latestRelease({ "refs/heads/development": "d" })).toBeUndefined();
  });
});

describe("follows", () => {
  test("a range that takes the last release follows the library's branch", () => {
    expect(follows("^0.4.0", "0.4.2")).toBe(true);
    expect(follows("^1.2.0", "1.9.0")).toBe(true);
    expect(follows("^0.0.3", "0.0.3")).toBe(true);
    expect(follows("0.4.2", "0.4.2")).toBe(true);
    expect(follows(">=0.3.0", "0.9.0")).toBe(true);
    expect(follows("~0.4.1", "0.4.9")).toBe(true);
  });

  test("a range held below the last release stays there", () => {
    expect(follows("^0.32.6", "0.54.1")).toBe(false);
    expect(follows("^1.2.0", "2.0.0")).toBe(false);
    expect(follows("^0.0.3", "0.0.4")).toBe(false);
    expect(follows("0.4.1", "0.4.2")).toBe(false);
    expect(follows("~0.4.1", "0.5.0")).toBe(false);
    expect(follows(">=1.0.0", "0.9.0")).toBe(false);
  });

  test("a prerelease pin, a never released library and a range it can't read follow", () => {
    expect(follows("0.12.1-development.117", "0.12.0")).toBe(true);
    expect(follows("^0.1.0", undefined)).toBe(true);
    expect(follows("workspace:*", "1.0.0")).toBe(true);
    expect(follows(undefined, "1.0.0")).toBe(true);
  });
});

describe("planLibraryLinks", () => {
  const input = (branch: string, manifest: Manifest, extra: object = {}) => ({
    branch,
    manifest,
    lockfile: null,
    privateRepositories: new Set<string>(),
    ...extra,
  });

  test("index takes every public library from npm as locked, reading nothing", async () => {
    const { value, reads } = source({ a: unreleased() });
    const plan = await planLibraryLinks(input("index", { dependencies: { "@sharadox/a": "^0.1.0" } }), value);
    expect(plan).toEqual({ libraries: [], versions: {}, notes: [], dependencies: [] });
    expect(reads).toEqual([]);
  });

  test("a feature links each library's same-named branch, else its development, and ignores other packages", async () => {
    const { value } = source({
      a: {
        references: { "refs/heads/development": "a1", "refs/heads/login.development": "a2" },
        commits: { a2: { manifest: { version: "0.3.0" } } },
      },
      b: unreleased(),
    });
    const manifest = {
      dependencies: { "@sharadox/a": "^0.2.0", react: "19" },
      devDependencies: { "@sharadox/b": "^0.2.0" },
    };
    const plan = await planLibraryLinks(input("login.development", manifest), value);
    expect(plan.libraries.map(({ name, reference, commit }) => `${name} ${reference} ${commit}`)).toEqual([
      "@sharadox/a refs/heads/login.development a2",
      "@sharadox/b refs/heads/development d1",
    ]);
    expect(plan.libraries[0]).toMatchObject({ repository: "a", released: false, dependencies: [] });
    expect(plan.notes).toEqual([
      "@sharadox/a: login.development (a2) built from GitHub",
      "@sharadox/b: development (d1) built from GitHub",
    ]);
  });

  test("a library whose branch is its release comes from npm at that exact version, its dependencies unread", async () => {
    const { value, reads } = source({
      a: {
        references: { "refs/heads/development": "a1", "refs/tags/v0.4.2": "a0" },
        commits: {
          a1: { manifest: { version: "0.4.2", dependencies: { "@sharadox/b": "^1.0.0" } }, tree: "same" },
          a0: { manifest: { version: "0.4.2" }, tree: "same" },
        },
      },
      b: unreleased(),
    });
    const plan = await planLibraryLinks(input("development", { dependencies: { "@sharadox/a": "^0.4.0" } }), value);
    expect(plan.libraries).toEqual([]);
    expect(plan.versions).toEqual({ "@sharadox/a": "0.4.2" });
    expect(plan.notes).toEqual(["@sharadox/a: development is its release 0.4.2, from npm"]);
    expect(reads).toEqual(["a@a1"]);
  });

  test("links dependencies and development dependencies of linked libraries, dependencies first", async () => {
    const { value } = source({
      a: unreleased({ "@sharadox/b": "^0.2.0", "@sharadox/c": "^0.2.0" }),
      b: unreleased({}, { "@sharadox/c": "^0.2.0" }),
      c: unreleased(),
    });
    const plan = await planLibraryLinks(
      input("development", { dependencies: { "@sharadox/a": "^0.2.0", "@sharadox/c": "^0.2.0" } }),
      value,
    );
    expect(plan.libraries.map(({ name, dependencies }) => `${name} ${dependencies.join(",")}`)).toEqual([
      "@sharadox/c ",
      "@sharadox/b @sharadox/c",
      "@sharadox/a @sharadox/b,@sharadox/c",
    ]);
  });

  test("a library built against a released one names it among its dependencies", async () => {
    const { value } = source({
      a: unreleased({ "@sharadox/b": "^1.0.0" }),
      b: {
        references: { "refs/heads/development": "b1", "refs/tags/v1.0.0": "b0" },
        commits: { b1: { manifest: { version: "1.0.0" }, tree: "same" }, b0: { manifest: {}, tree: "same" } },
      },
    });
    const plan = await planLibraryLinks(input("development", { dependencies: { "@sharadox/a": "^0.2.0" } }), value);
    expect(plan.libraries.map(({ name, dependencies }) => `${name} ${dependencies.join(",")}`)).toEqual([
      "@sharadox/a @sharadox/b",
    ]);
    expect(plan.versions).toEqual({ "@sharadox/b": "1.0.0" });
  });

  test("a dependency cycle is cut: the library reached again is built against its released version", async () => {
    const { value } = source({
      a: unreleased({}, { "@sharadox/b": "^0.2.0" }),
      b: unreleased({}, { "@sharadox/a": "^0.2.0" }),
    });
    const plan = await planLibraryLinks(input("development", { dependencies: { "@sharadox/a": "^0.2.0" } }), value);
    expect(plan.libraries.map(({ name, dependencies }) => `${name} ${dependencies.join(",")}`)).toEqual([
      "@sharadox/b ",
      "@sharadox/a @sharadox/b",
    ]);
  });

  test("skips a library it can't reach (private, no access) or without a development branch", async () => {
    const { value } = source({ b: { references: { "refs/heads/index": "i" }, commits: {} } });
    const plan = await planLibraryLinks(
      input("development", { dependencies: { "@sharadox/a": "^1.0.0", "@sharadox/b": "^1.0.0" } }),
      value,
    );
    expect(plan.libraries).toEqual([]);
    expect(plan.notes).toEqual([
      "@sharadox/a: not reachable on GitHub, from npm as locked",
      "@sharadox/b: no development branch, from npm as locked",
    ]);
  });

  test("a private library is built from its branch even when the branch is its release", async () => {
    const { value } = source({
      a: {
        references: { "refs/heads/development": "a1", "refs/tags/v1.0.0": "a0" },
        commits: { a1: { manifest: { version: "1.0.0", publishConfig: { access: "restricted" } }, tree: "same" } },
      },
    });
    const plan = await planLibraryLinks(input("development", { dependencies: { "@sharadox/a": "^1.0.0" } }), value);
    expect(plan.libraries.map(({ name }) => name)).toEqual(["@sharadox/a"]);
  });

  test("a local folder of the same feature is built in place instead of GitHub's branch", async () => {
    const { value, reads } = source({}, { "/work/a": { version: "0.3.0", dependencies: { "@sharadox/b": "^1.0.0" } } });
    const plan = await planLibraryLinks(
      input("login.development", { dependencies: { "@sharadox/a": "^0.2.0" } }, { folders: { a: "/work/a" } }),
      value,
    );
    expect(plan.libraries).toEqual([
      expect.objectContaining({ name: "@sharadox/a", reference: "/work/a", commit: "", directory: "/work/a" }),
    ]);
    expect(plan.notes).toEqual([
      "@sharadox/a: the local folder /work/a",
      "@sharadox/b: not reachable on GitHub, from npm as locked",
    ]);
    expect(reads).toEqual([]);
  });

  test("a dependent held on an older line than the library's last release stays there, from npm as locked", async () => {
    const { value, reads } = source({ b: unreleased() });
    const plan = await planLibraryLinks(input("development", { dependencies: { "@sharadox/b": "^0.1.0" } }), value);
    expect(plan.libraries).toEqual([]);
    expect(plan.notes).toEqual(["@sharadox/b: held at ^0.1.0 below its release 0.2.0, from npm as locked"]);
    expect(reads).toEqual([]);
  });

  test("only the dependents that follow a library are pointed at it", async () => {
    const { value } = source({ a: unreleased({ "@sharadox/b": "^0.2.0" }), b: unreleased() });
    const plan = await planLibraryLinks(
      input("development", { dependencies: { "@sharadox/a": "0.2.1-development.4", "@sharadox/b": "^0.1.0" } }),
      value,
    );
    expect(plan.libraries.map(({ name, dependencies }) => `${name} ${dependencies.join(",")}`)).toEqual([
      "@sharadox/b ",
      "@sharadox/a @sharadox/b",
    ]);
    expect(plan.dependencies).toEqual(["@sharadox/a"]);
  });

  describe("private libraries (not on npm)", () => {
    const privateLibrary = {
      references: { "refs/heads/development": "p9", "refs/tags/v0.32.6": "p6" },
      commits: {
        p6: {
          manifest: {
            version: "0.32.6",
            dependencies: { "@sharadox/brand": "^0.5.0", "@sharadox/public": "^1.0.0" },
          },
          lockfile: lockfile({ "@sharadox/brand": "0.5.0", "@sharadox/public": "1.2.0" }),
        },
      },
    };
    const brand = {
      references: { "refs/tags/v0.5.0": "b5" },
      commits: { b5: { manifest: { version: "0.5.0" } } },
    };
    const privateRepositories = new Set(["private", "brand"]);

    test("index builds each at the version its dependent's lockfile resolves, from its release tag", async () => {
      const { value } = source({ private: privateLibrary, brand });
      const plan = await planLibraryLinks(
        {
          branch: "index",
          manifest: { dependencies: { "@sharadox/private": "^0.32.6", "@sharadox/public": "^1.0.0" } },
          lockfile: lockfile({ "@sharadox/private": "0.32.6" }),
          privateRepositories,
        },
        value,
      );
      expect(
        plan.libraries.map(({ name, reference, released, dependencies }) => [name, reference, released, dependencies]),
      ).toEqual([
        ["@sharadox/brand", "refs/tags/v0.5.0", true, []],
        ["@sharadox/private", "refs/tags/v0.32.6", true, ["@sharadox/brand"]],
      ]);
      expect(plan.notes).toEqual([
        "@sharadox/private: release 0.32.6 built from GitHub",
        "@sharadox/brand: release 0.5.0 built from GitHub",
      ]);
    });

    test("a private library held on an older line is built from its locked release tag on every branch", async () => {
      const heldBack = {
        ...privateLibrary,
        references: { ...privateLibrary.references, "refs/tags/v0.54.1": "p54" },
      };
      const { value } = source({ private: heldBack, brand, public: unreleased() });
      const plan = await planLibraryLinks(
        {
          branch: "login.development",
          manifest: { dependencies: { "@sharadox/private": "^0.32.6" } },
          lockfile: lockfile({ "@sharadox/private": "0.32.6" }),
          privateRepositories,
        },
        value,
      );
      expect(plan.libraries.map(({ name, reference }) => `${name} ${reference}`)).toEqual([
        "@sharadox/brand refs/tags/v0.5.0",
        "@sharadox/private refs/tags/v0.32.6",
      ]);
      expect(plan.dependencies).toEqual(["@sharadox/private"]);
      expect(plan.notes[0]).toBe(
        "@sharadox/private: held at ^0.32.6 below its release 0.54.1: release 0.32.6 built from GitHub",
      );
    });

    test("fails when the locked version has no release tag, or the lockfile has none", async () => {
      const { value } = source({ private: { ...privateLibrary, references: {} } });
      const run = (text: string | null) =>
        planLibraryLinks(
          {
            branch: "index",
            manifest: { dependencies: { "@sharadox/private": "^0.32.6" } },
            lockfile: text,
            privateRepositories,
          },
          value,
        );
      await expect(run(lockfile({ "@sharadox/private": "0.32.6" }))).rejects.toThrow(
        "@sharadox/private: no release tag v0.32.6 on GitHub (is it released?)",
      );
      await expect(run(null)).rejects.toThrow("@sharadox/private: the lockfile has no version of it");
    });

    test("fails when a private library can't be reached", async () => {
      const { value } = source({});
      await expect(
        planLibraryLinks(
          {
            branch: "index",
            manifest: { dependencies: { "@sharadox/private": "^0.32.6" } },
            lockfile: lockfile({ "@sharadox/private": "0.32.6" }),
            privateRepositories,
          },
          value,
        ),
      ).rejects.toThrow("@sharadox/private: not reachable on GitHub");
    });
  });
});
