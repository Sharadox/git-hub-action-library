import { createHash } from "node:crypto";
import { basename, dirname } from "node:path";
import type { Environment } from "@sharadox/git-hub-action-library/action-output/type";
import { installPlan } from "@sharadox/git-hub-action-library/install-run";
import type {
  GitFiles,
  GitLinkOptions,
  GitLinkSystem,
  Spawn,
} from "@sharadox/git-hub-action-library/library-link-git/type";
import type { Manifest } from "@sharadox/git-hub-action-library/library-link/type";

/** GitHub's published ed25519 host key: ssh to github.com trusts this one alone. */
export const GITHUB_HOST_KEY =
  "github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl";

/**
 * Where git reaches a Sharadox repository: over ssh when there is a deploy key for it, else over https.
 *
 * @example
 * repositoryAddress("web-library", {}); // "https://github.com/Sharadox/web-library.git"
 */
export function repositoryAddress(repository: string, deployKeys: Readonly<Record<string, string>>): string {
  return repository in deployKeys
    ? `git@github.com:Sharadox/${repository}.git`
    : `https://github.com/Sharadox/${repository}.git`;
}

/**
 * Linking's GitHub side (`LinkSource` and the builds), through git and pnpm. References come from `git ls-remote`;
 * files from a bare partial clone per repository (commits and trees fetched, a file's content only when read). A build
 * fetches the one commit, replaces package.json (absolute paths to the linked libraries), installs (the lockfile
 * updated: `installPlan`), runs the `build` script when there is one, then packs into the tarball's path with the
 * package.json the repository being linked reads (its own paths). A repository with a deploy key is reached over ssh
 * through an ssh agent of its own (the key reaches `ssh-add` on stdin, never a file or a command line), trusting only
 * GitHub's host key; `close` stops the agents. A token (the tool's) goes to git as an https header in its environment.
 *
 * @example
 * const system = createGitLinkSystem({ folder, environment: process.env, deployKeys }, spawn, files);
 */
export function createGitLinkSystem(options: GitLinkOptions, spawn: Spawn, files: GitFiles): GitLinkSystem {
  const { folder, deployKeys } = options;
  const header = options.token
    ? {
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
        GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${options.token}`).toString("base64")}`,
      }
    : {};
  const base: Environment = { ...options.environment, GIT_TERMINAL_PROMPT: "0", ...header };
  // pnpm runs dependencies' own scripts: it never gets the token or an agent.
  const plain: Environment = { ...options.environment, HUSKY: "0" };
  const agents = new Map<string, Promise<Environment>>();
  const agentProcesses: string[] = [];
  const once = new Map<string, Promise<void>>();

  const memo = (key: string, work: () => Promise<void>) => {
    if (!once.has(key)) once.set(key, work());
    return once.get(key)!;
  };

  /** git's variables for a repository: its agent's socket and pinned host key when it has a deploy key. */
  const environmentOf = (repository: string): Promise<Environment> => {
    const key = deployKeys[repository];
    if (key === undefined) return Promise.resolve(base);
    if (!agents.has(repository)) {
      const number = agents.size;
      agents.set(
        repository,
        (async () => {
          const knownHosts = `${folder}/known_hosts`;
          files.makeFolder(`${folder}/agent`);
          files.writeText(knownHosts, `${GITHUB_HOST_KEY}\n`);
          // Numbered, not named: a Unix socket's path holds 107 bytes, and a runner's folder with a seven-digit
          // process id and a long repository name went past it ("ssh-agent didn't start").
          const socket = `${folder}/agent/${number}.sock`;
          const started = await spawn("ssh-agent", ["-a", socket], { environment: base, capture: true });
          const process = started.output.match(/SSH_AGENT_PID=(\d+)/)?.[1];
          if (started.status !== 0 || !process) throw new Error(`${repository}: ssh-agent didn't start`);
          agentProcesses.push(process);
          const environment = {
            ...base,
            SSH_AUTH_SOCK: socket,
            GIT_SSH_COMMAND: `ssh -o UserKnownHostsFile=${knownHosts} -o StrictHostKeyChecking=yes`,
          };
          const added = await spawn("ssh-add", ["-q", "-"], {
            environment: { ...base, SSH_AUTH_SOCK: socket },
            input: `${key.trimEnd()}\n`,
          });
          if (added.status !== 0)
            throw new Error(`${repository}: the deploy key was refused (ssh-add exit code ${added.status})`);
          return environment;
        })(),
      );
    }
    return agents.get(repository)!;
  };

  const run = async (
    repository: string,
    command: string,
    args: string[],
    extra: { cwd?: string; capture?: boolean; environment?: Environment } = {},
  ) => {
    const environment = extra.environment ?? (await environmentOf(repository));
    const result = await spawn(command, args, {
      environment,
      ...(extra.cwd ? { cwd: extra.cwd } : {}),
      capture: extra.capture ?? false,
    });
    if (result.status !== 0)
      throw new Error(`${repository}: ${command} ${args.join(" ")} failed (exit code ${result.status})`);
    return result.output;
  };

  const clone = (repository: string) => `${folder}/git/${repository}.git`;
  const fetch = (repository: string, commit: string) =>
    memo(`${repository}@${commit}`, async () => {
      await memo(repository, async () => {
        await run(repository, "git", ["init", "--quiet", "--bare", clone(repository)]);
        await run(repository, "git", [
          "-C",
          clone(repository),
          "remote",
          "add",
          "origin",
          repositoryAddress(repository, deployKeys),
        ]);
      });
      await run(repository, "git", [
        "-C",
        clone(repository),
        "fetch",
        "--quiet",
        "--depth=1",
        "--filter=blob:none",
        "origin",
        commit,
      ]);
    });
  const show = async (repository: string, commit: string, path: string) => {
    const result = await spawn("git", ["-C", clone(repository), "show", `${commit}:${path}`], {
      environment: await environmentOf(repository),
      capture: true,
    });
    return result.status === 0 ? result.output : null;
  };
  /** What a commit's files are, its workflows left out (`.github/` changes no package): its top level, hashed. */
  const tree = async (repository: string, commit: string) => {
    await fetch(repository, commit);
    const listing = await run(repository, "git", ["-C", clone(repository), "ls-tree", commit], { capture: true });
    const kept = listing.split("\n").filter((line) => line && !line.endsWith("\t.github"));
    return createHash("sha256").update(kept.join("\n")).digest("hex");
  };

  /** Packs a folder into the tarball's path (pnpm pack names the file itself: it is moved there). */
  const pack = async (repository: string, directory: string, tarball: string) => {
    const destination = `${folder}/pack/${basename(tarball, ".tgz")}`;
    files.remove(destination);
    files.makeFolder(destination);
    // Quiet: pnpm pack lists every file.
    await run(repository, "pnpm", ["pack", "--pack-destination", destination], {
      cwd: directory,
      environment: plain,
      capture: true,
    });
    const packed = files.list(destination).find((name) => name.endsWith(".tgz"));
    if (!packed) throw new Error(`${repository}: pnpm pack wrote no package`);
    files.makeFolder(dirname(tarball));
    files.rename(`${destination}/${packed}`, tarball);
    files.remove(destination);
  };
  const buildScript = async (repository: string, manifest: Manifest, directory: string) => {
    if (manifest.scripts?.build)
      await run(repository, "pnpm", ["run", "build"], { cwd: directory, environment: plain });
  };

  return {
    references: async (repository) => {
      const result = await spawn("git", ["ls-remote", repositoryAddress(repository, deployKeys)], {
        environment: await environmentOf(repository),
        capture: true,
      });
      if (result.status !== 0) return null;
      const references: Record<string, string> = {};
      for (const line of result.output.split("\n").filter(Boolean)) {
        const [commit, name] = line.split("\t") as [string, string];
        references[name.replace(/\^\{\}$/, "")] = commit;
      }
      return references;
    },
    read: async (repository, commit) => {
      await fetch(repository, commit);
      return {
        manifest: (await show(repository, commit, "package.json"))!,
        lockfile: await show(repository, commit, "pnpm-lock.yaml"),
        tree: await tree(repository, commit),
      };
    },
    tree,
    readFolder: async (directory) => {
      const manifest = files.readText(`${directory}/package.json`);
      if (manifest === null) throw new Error(`${directory} has no package.json`);
      return { manifest, lockfile: files.readText(`${directory}/pnpm-lock.yaml`), tree: "" };
    },
    build: async ({ library, manifest, installManifest, tarball }) => {
      const { repository, commit } = library;
      const directory = `${options.buildParent}/library-link-build-${repository}-${commit.slice(0, 12)}`;
      files.remove(directory);
      try {
        await run(repository, "git", ["init", "--quiet", directory]);
        await run(repository, "git", [
          "-C",
          directory,
          "remote",
          "add",
          "origin",
          repositoryAddress(repository, deployKeys),
        ]);
        await run(repository, "git", ["-C", directory, "fetch", "--quiet", "--depth=1", "origin", commit]);
        await run(repository, "git", ["-C", directory, "checkout", "--quiet", "FETCH_HEAD"]);
        files.writeText(`${directory}/package.json`, installManifest);
        const install = installPlan({ ...options.environment, LIBRARY_LINKED: "true" }, repository);
        if (install.settings) files.writeText(install.settings.path, install.settings.text);
        try {
          await run(repository, "pnpm", install.args, { cwd: directory, environment: install.environment });
        } finally {
          if (install.settings) files.remove(install.settings.path);
        }
        await buildScript(repository, library.manifest, directory);
        // Installed with absolute paths; packed with the paths from the repository being linked.
        files.writeText(`${directory}/package.json`, manifest);
        await pack(repository, directory, tarball);
      } finally {
        // Gone even when a step failed: a checkout left behind would look like a repository.
        files.remove(directory);
      }
    },
    buildFolder: async (directory, tarball) => {
      // readFolder read it while planning; a worktree removed since (merged meanwhile) has none any more.
      const text = files.readText(`${directory}/package.json`);
      if (text === null)
        throw new Error(`${directory} has no package.json any more (was its worktree removed while linking?)`);
      const manifest = JSON.parse(text) as Manifest;
      const repository = basename(tarball, ".tgz");
      await buildScript(repository, manifest, directory);
      await pack(repository, directory, tarball);
    },
    close: async () => {
      for (const process of agentProcesses)
        await spawn("ssh-agent", ["-k"], { environment: { ...base, SSH_AGENT_PID: process } });
    },
  };
}
