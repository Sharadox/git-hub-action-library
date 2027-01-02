// Entry point of the deploy action (run by Node with --conditions=sharadox-source).
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { runDeploy } from "@sharadox/git-hub-action-library/deploy-run";

process.exitCode = await runDeploy(process.env, console.log, {
  fetch: (url, init) => globalThis.fetch(url, init),
  run: (command, args, { environment, capture }) => {
    // Standard input is closed: the Vercel CLI must never wait for an answer.
    const result = spawnSync(command, args, {
      env: environment,
      stdio: ["ignore", capture ? "pipe" : "inherit", "inherit"],
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    return { status: result.status ?? 1, output: result.stdout ?? "" };
  },
  readText: (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined),
  writeText: (path, text) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  },
  appendText: (path, text) => appendFileSync(path, text),
});
