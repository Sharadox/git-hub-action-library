// Entry point of the link step of the verify and deploy actions, and of the tool's worktree-link (run by Node with
// --conditions=sharadox-source).
import { spawn as spawnProcess } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { reportErrors } from "@sharadox/git-hub-action-library/action-output";
import { createGitLinkSystem } from "@sharadox/git-hub-action-library/library-link-git";
import type { Spawn } from "@sharadox/git-hub-action-library/library-link-git/type";
import {
  DEFAULT_LINK_FOLDER,
  deployKeyRepositories,
  runLibraryLink,
} from "@sharadox/git-hub-action-library/library-link-run";

const spawn: Spawn = (command, args, { cwd, environment, input, capture }) =>
  new Promise((resolve) => {
    const child = spawnProcess(command, args, {
      cwd,
      env: environment,
      stdio: [input === undefined ? "ignore" : "pipe", capture ? "pipe" : "inherit", capture ? "pipe" : "inherit"],
    });
    let output = "";
    child.stdout?.on("data", (data: Buffer) => (output += data.toString()));
    child.on("error", () => resolve({ status: 127, output }));
    child.on("close", (code) => resolve({ status: code ?? 1, output }));
    if (input !== undefined) child.stdin!.end(input);
  });

const readText = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : null);

async function main(): Promise<number> {
  // The secrets stay here: the programs linking starts (git, pnpm and the scripts it runs) never see them.
  // The tool's own GitHub tokens (on the server) stay here too.
  const { LIBRARY_DEPLOY_KEYS, LIBRARY_LINK_GIT_TOKEN } = process.env;
  const environment = { ...process.env };
  for (const name of ["LIBRARY_DEPLOY_KEYS", "LIBRARY_LINK_GIT_TOKEN", "GITHUB_TOKEN", "GITHUB_PULL_REQUEST_TOKEN"])
    delete environment[name];
  deployKeyRepositories(LIBRARY_DEPLOY_KEYS);
  const deployKeys = (LIBRARY_DEPLOY_KEYS?.trim() ? JSON.parse(LIBRARY_DEPLOY_KEYS) : {}) as Record<string, string>;
  // On disk, beside the packages (never a memory-backed /tmp): a runner's own temporary folder, else the packages'.
  const packages = resolve(process.env.LIBRARY_LINK_FOLDER || DEFAULT_LINK_FOLDER);
  const folder = `${process.env.RUNNER_TEMP ?? `${packages}-work`}/library-link-${process.pid}`;
  const git = createGitLinkSystem(
    {
      folder,
      buildParent: dirname(packages),
      environment,
      deployKeys,
      ...(LIBRARY_LINK_GIT_TOKEN ? { token: LIBRARY_LINK_GIT_TOKEN } : {}),
    },
    spawn,
    {
      readText,
      writeText: (path, text) => writeFileSync(path, text, { mode: 0o600 }),
      remove: (path) => rmSync(path, { recursive: true, force: true }),
      makeFolder: (path) => void mkdirSync(path, { recursive: true }),
      list: (path) => readdirSync(path),
      rename: (from, to) => renameSync(from, to),
    },
  );
  try {
    await runLibraryLink({ ...environment, LIBRARY_DEPLOY_KEYS }, console.log, {
      ...git,
      hashFile: (path) => createHash("sha256").update(readFileSync(path)).digest("hex"),
      exists: existsSync,
      rename: renameSync,
      resolve: (path) => resolve(path),
      list: (path) => (existsSync(path) ? readdirSync(path) : []),
      remove: (path) => rmSync(path, { recursive: true, force: true }),
      readText,
      writeText: (path, text) => writeFileSync(path, text),
      appendText: (path, text) => appendFileSync(path, text),
    });
    return 0;
  } catch (error) {
    return reportErrors([(error as Error).message], console.log);
  } finally {
    await git.close();
    rmSync(folder, { recursive: true, force: true });
  }
}

process.exitCode = await main();
