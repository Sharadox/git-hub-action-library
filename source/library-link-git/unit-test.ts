import { describe, expect, test } from "vitest";
import {
  createGitLinkSystem,
  GITHUB_HOST_KEY,
  repositoryAddress,
} from "@sharadox/git-hub-action-library/library-link-git";
import type { GitFiles, Spawn } from "@sharadox/git-hub-action-library/library-link-git/type";
import type { LinkedLibrary } from "@sharadox/git-hub-action-library/library-link/type";

/** A fake shell: each call recorded (with the variables that matter), answered by the first matching rule. */
function shell(rules: [RegExp, { status?: number; output?: string }][] = []) {
  const calls: string[] = [];
  const inputs: string[] = [];
  const spawn: Spawn = async (command, args, options) => {
    const line = `${options.cwd ? `${options.cwd} ` : ""}$ ${command} ${args.join(" ")}`;
    const variables = ["SSH_AUTH_SOCK", "GIT_CONFIG_COUNT", "NPM_CONFIG_USERCONFIG", "SSH_AGENT_PID"]
      .filter((name) => options.environment[name])
      .map((name) => `${name}=${options.environment[name]}`);
    calls.push([line, ...variables].join(" | "));
    if (options.input !== undefined) inputs.push(options.input);
    const rule = rules.find(([pattern]) => pattern.test(line));
    return { status: rule?.[1].status ?? 0, output: rule?.[1].output ?? "" };
  };
  return { spawn, calls, inputs };
}

function disk(initial: Record<string, string> = {}) {
  const texts: Record<string, string> = { ...initial };
  const events: string[] = [];
  const files: GitFiles = {
    readText: (path) => texts[path] ?? null,
    writeText: (path, text) => {
      texts[path] = text;
      events.push(`write ${path}`);
    },
    remove: (path) => void events.push(`remove ${path}`),
    makeFolder: (path) => void events.push(`mkdir ${path}`),
    list: () => ["notes.txt", "sharadox-design-0.4.2.tgz"],
    rename: (from, to) => void events.push(`rename ${from} ${to}`),
  };
  return { files, texts, events };
}

const library = (extra: Partial<LinkedLibrary> = {}): LinkedLibrary => ({
  name: "@sharadox/design",
  repository: "design",
  reference: "refs/heads/development",
  commit: "0123456789abcdef",
  manifest: { scripts: { build: "library-build" } },
  manifestText: "{}",
  released: false,
  dependencies: [],
  ...extra,
});

describe("repositoryAddress", () => {
  test("a repository with a deploy key is reached over ssh, any other over https", () => {
    expect(repositoryAddress("design", {})).toBe("https://github.com/Sharadox/design.git");
    expect(repositoryAddress("private", { private: "key" })).toBe("git@github.com:Sharadox/private.git");
  });
});

describe("createGitLinkSystem", () => {
  const options = { folder: "/work", buildParent: "/parent", environment: { PATH: "/bin" }, deployKeys: {} };

  test("lists a repository's branches and tags, annotated tags peeled to their commit", async () => {
    const { spawn, calls } = shell([
      [/ls-remote/, { output: "a1\trefs/heads/development\nt1\trefs/tags/v1.0.0\nc1\trefs/tags/v1.0.0^{}\nb\tHEAD\n" }],
    ]);
    const system = createGitLinkSystem(options, spawn, disk().files);
    expect(await system.references("design")).toEqual({
      "refs/heads/development": "a1",
      "refs/tags/v1.0.0": "c1",
      HEAD: "b",
    });
    expect(calls).toEqual(["$ git ls-remote https://github.com/Sharadox/design.git"]);
  });

  test("a repository git can't reach (private, no access) has no references", async () => {
    const { spawn } = shell([[/ls-remote/, { status: 128 }]]);
    expect(await createGitLinkSystem(options, spawn, disk().files).references("private")).toBeNull();
  });

  test("reads a commit's package.json, lockfile and tree from a partial clone, fetched once", async () => {
    const listing = "040000 tree t1\t.github\n100644 blob b1\tpackage.json\n040000 tree t2\tsource\n";
    const { spawn, calls } = shell([
      [/show abc:package\.json/, { output: '{"version":"1.0.0"}' }],
      [/show abc:pnpm-lock\.yaml/, { status: 128 }],
      [/ls-tree abc/, { output: listing }],
      [/ls-tree other/, { output: listing.replace("t1", "t9") }],
    ]);
    const system = createGitLinkSystem(options, spawn, disk().files);
    const read = await system.read("design", "abc");
    expect(read).toEqual({ manifest: '{"version":"1.0.0"}', lockfile: null, tree: expect.any(String) });
    // The tree leaves the workflows out: a branch that changed only .github/ is still its release.
    expect(await system.tree("design", "other")).toBe(read.tree);
    expect(calls).toEqual([
      "$ git init --quiet --bare /work/git/design.git",
      "$ git -C /work/git/design.git remote add origin https://github.com/Sharadox/design.git",
      "$ git -C /work/git/design.git fetch --quiet --depth=1 --filter=blob:none origin abc",
      "$ git -C /work/git/design.git show abc:package.json",
      "$ git -C /work/git/design.git show abc:pnpm-lock.yaml",
      "$ git -C /work/git/design.git ls-tree abc",
      "$ git -C /work/git/design.git fetch --quiet --depth=1 --filter=blob:none origin other",
      "$ git -C /work/git/design.git ls-tree other",
    ]);
  });

  test("a failing git command names the repository and the command", async () => {
    const { spawn } = shell([[/fetch/, { status: 128 }]]);
    await expect(createGitLinkSystem(options, spawn, disk().files).read("design", "abc")).rejects.toThrow(
      "design: git -C /work/git/design.git fetch --quiet --depth=1 --filter=blob:none origin abc failed (exit code 128)",
    );
  });

  test("a deploy key reaches git through an agent of its own, the key on stdin, GitHub's host key pinned", async () => {
    const { spawn, calls, inputs } = shell([
      [
        /ssh-agent -a/,
        {
          output: "SSH_AUTH_SOCK=/work/agent/0.sock; export SSH_AUTH_SOCK;\nSSH_AGENT_PID=42; export SSH_AGENT_PID;\n",
        },
      ],
      [/ls-remote/, { output: "a1\trefs/heads/development\n" }],
    ]);
    const { files, texts } = disk();
    const system = createGitLinkSystem({ ...options, deployKeys: { private: "PRIVATE KEY" } }, spawn, files);
    await Promise.all([system.references("private"), system.references("private")]);
    await system.close();
    // ssh-add refuses a key without its final line break ("error in libcrypto"), as secrets are often stored trimmed.
    expect(inputs).toEqual(["PRIVATE KEY\n"]);
    expect(texts["/work/known_hosts"]).toBe(`${GITHUB_HOST_KEY}\n`);
    expect(calls).toEqual([
      "$ ssh-agent -a /work/agent/0.sock",
      "$ ssh-add -q - | SSH_AUTH_SOCK=/work/agent/0.sock",
      "$ git ls-remote git@github.com:Sharadox/private.git | SSH_AUTH_SOCK=/work/agent/0.sock",
      "$ git ls-remote git@github.com:Sharadox/private.git | SSH_AUTH_SOCK=/work/agent/0.sock",
      "$ ssh-agent -k | SSH_AGENT_PID=42",
    ]);
  });

  test("an agent's socket is numbered, so its path stays within a Unix socket's 107 bytes", async () => {
    // A runner's temporary folder with a seven-digit process id, and a long private repository's name.
    const folder = "/home/actions-runner/runner-1/_work/_temp/library-link-1038168";
    const repository = "luis-pires-decor-brand-web-library";
    const { spawn, calls } = shell([[/ssh-agent -a/, { output: "SSH_AGENT_PID=42;\n" }]]);
    const system = createGitLinkSystem(
      { ...options, folder, deployKeys: { [repository]: "KEY" } },
      spawn,
      disk().files,
    );
    await system.references(repository);
    const socket = calls[0]!.slice("$ ssh-agent -a ".length);
    expect(socket).toBe(`${folder}/agent/0.sock`);
    expect(Buffer.byteLength(socket)).toBeLessThanOrEqual(107);
  });

  test("fails when the agent doesn't start or refuses the key, never showing the key", async () => {
    const keys = { deployKeys: { private: "PRIVATE KEY" } };
    const noAgent = shell([[/ssh-agent -a/, { status: 1 }]]);
    await expect(
      createGitLinkSystem({ ...options, ...keys }, noAgent.spawn, disk().files).references("private"),
    ).rejects.toThrow("private: ssh-agent didn't start");
    const refused = shell([
      [/ssh-agent -a/, { output: "SSH_AGENT_PID=7;" }],
      [/ssh-add/, { status: 1 }],
    ]);
    const error = await createGitLinkSystem({ ...options, ...keys }, refused.spawn, disk().files)
      .references("private")
      .catch((caught: Error) => caught.message);
    expect(error).toBe("private: the deploy key was refused (ssh-add exit code 1)");
  });

  test("an https token goes to git as a header in its environment, never in the address", async () => {
    const { spawn, calls } = shell([[/ls-remote/, { output: "" }]]);
    const system = createGitLinkSystem({ ...options, token: "secret" }, spawn, disk().files);
    await system.references("design");
    expect(calls).toEqual(["$ git ls-remote https://github.com/Sharadox/design.git | GIT_CONFIG_COUNT=1"]);
    // pnpm runs dependencies' scripts: the token goes to git alone.
    await system.build({ library: library(), manifest: "{}", installManifest: "{}", tarball: "/links/design-1.tgz" });
    expect(calls.filter((call) => call.includes("GIT_CONFIG_COUNT")).every((call) => call.includes("$ git "))).toBe(
      true,
    );
    expect(calls.filter((call) => call.includes("$ pnpm"))).toHaveLength(3);
  });

  test("builds a library: its commit checked out, package.json replaced, installed, built and packed", async () => {
    const { spawn, calls } = shell();
    const { files, events, texts } = disk();
    const system = createGitLinkSystem({ ...options, environment: { NODE_AUTH_TOKEN: "npm" } }, spawn, files);
    await system.build({
      library: library(),
      manifest: '{"name":"@sharadox/design"}',
      installManifest: '{"name":"@sharadox/design","install":true}',
      tarball: "/links/design-1.tgz",
    });
    const folder = "/parent/library-link-build-design-0123456789ab";
    expect(calls).toEqual([
      `$ git init --quiet ${folder}`,
      `$ git -C ${folder} remote add origin https://github.com/Sharadox/design.git`,
      `$ git -C ${folder} fetch --quiet --depth=1 origin 0123456789abcdef`,
      `$ git -C ${folder} checkout --quiet FETCH_HEAD`,
      `${folder} $ pnpm install --no-frozen-lockfile | NPM_CONFIG_USERCONFIG=/tmp/install-0-design.npmrc`,
      `${folder} $ pnpm run build`,
      `${folder} $ pnpm pack --pack-destination /work/pack/design-1`,
    ]);
    expect(texts[`${folder}/package.json`]).toBe('{"name":"@sharadox/design"}');
    expect(events).toEqual([
      `remove ${folder}`,
      `write ${folder}/package.json`,
      "write /tmp/install-0-design.npmrc",
      "remove /tmp/install-0-design.npmrc",
      // Installed with absolute paths, packed with the repository's own.
      `write ${folder}/package.json`,
      "remove /work/pack/design-1",
      "mkdir /work/pack/design-1",
      "mkdir /links",
      "rename /work/pack/design-1/sharadox-design-0.4.2.tgz /links/design-1.tgz",
      "remove /work/pack/design-1",
      `remove ${folder}`,
    ]);
  });

  test("a library without a build script is packed as it is; a failing step names the library", async () => {
    const { spawn, calls } = shell([[/pnpm install/, { status: 1 }]]);
    const system = createGitLinkSystem(options, spawn, disk().files);
    await expect(
      system.build({
        library: library({ manifest: {} }),
        manifest: "{}",
        installManifest: "{}",
        tarball: "/links/design-1.tgz",
      }),
    ).rejects.toThrow("design: pnpm install --no-frozen-lockfile failed (exit code 1)");
    const quiet = shell();
    await createGitLinkSystem(options, quiet.spawn, disk().files).build({
      library: library({ manifest: {} }),
      manifest: "{}",
      installManifest: "{}",
      tarball: "/links/design-1.tgz",
    });
    expect(quiet.calls.some((call) => call.includes("pnpm run build"))).toBe(false);
    expect(calls).toHaveLength(5);
  });

  test("fails when packing leaves no package", async () => {
    const { spawn } = shell();
    const { files } = disk();
    files.list = () => [];
    await expect(
      createGitLinkSystem(options, spawn, files).build({
        library: library(),
        manifest: "{}",
        installManifest: "{}",
        tarball: "/links/x.tgz",
      }),
    ).rejects.toThrow("design: pnpm pack wrote no package");
  });

  test("builds and packs a local folder as it is, reading its files from disk", async () => {
    const { spawn, calls } = shell();
    const { files } = disk({
      "/w/design/package.json": '{"scripts":{"build":"x"}}',
      "/w/design/pnpm-lock.yaml": "lock",
    });
    const system = createGitLinkSystem(options, spawn, files);
    expect(await system.readFolder("/w/design")).toEqual({
      manifest: '{"scripts":{"build":"x"}}',
      lockfile: "lock",
      tree: "",
    });
    await system.buildFolder("/w/design", "/links/design-local.tgz");
    expect(calls).toEqual([
      "/w/design $ pnpm run build",
      "/w/design $ pnpm pack --pack-destination /work/pack/design-local",
    ]);
    await expect(system.readFolder("/w/missing")).rejects.toThrow("/w/missing has no package.json");
    const bare = disk({ "/w/plain/package.json": "{}" });
    const plain = shell();
    await createGitLinkSystem(options, plain.spawn, bare.files).buildFolder("/w/plain", "/links/plain-local.tgz");
    expect(plain.calls).toEqual(["/w/plain $ pnpm pack --pack-destination /work/pack/plain-local"]);
  });

  test("a local folder gone after planning (its worktree removed meanwhile) is named, not a null manifest", async () => {
    const { spawn, calls } = shell();
    const { files } = disk();
    await expect(
      createGitLinkSystem(options, spawn, files).buildFolder("/w/removed", "/links/removed-local.tgz"),
    ).rejects.toThrow("/w/removed has no package.json any more (was its worktree removed while linking?)");
    expect(calls).toEqual([]);
  });
});
