// Entry point of the install step of the verify and deploy actions (run by Node with --conditions=sharadox-source).
import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { runInstall } from "@sharadox/git-hub-action-library/install-run";

process.exitCode = runInstall(process.env, {
  run: (command, args, environment) => spawnSync(command, args, { env: environment, stdio: "inherit" }).status ?? 1,
  writeText: (path, text) => writeFileSync(path, text, { mode: 0o600 }),
  remove: (path) => rmSync(path, { force: true }),
});
