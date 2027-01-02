// Entry point of the check step of the verify action (run by Node with --conditions=sharadox-source).
import { spawnSync } from "node:child_process";
import { runChecks } from "@sharadox/git-hub-action-library/check-run";

/** A git command's output lines, or null when it fails (no development branch fetched, a shallow history). */
const git = (...args: string[]) => {
  const result = spawnSync("git", args, { encoding: "utf8" });
  return result.status === 0 ? result.stdout.split("\n").filter(Boolean) : null;
};

process.exitCode = runChecks(process.env, console.log, {
  run: (command, args, environment) => spawnSync(command, args, { env: environment, stdio: "inherit" }).status ?? 1,
  output: (command, args, environment) => {
    const result = spawnSync(command, args, { env: environment, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return result.status === 0 ? result.stdout : null;
  },
  changedFiles: () => git("diff", "--name-only", "origin/development...HEAD"),
  testFiles: () => git("ls-files", "*end-to-end-test.ts") ?? [],
});
