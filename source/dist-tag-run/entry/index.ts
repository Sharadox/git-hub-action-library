// Entry point of the prerelease-delete action (run by Node with --conditions=sharadox-source).
import { runDistTag } from "@sharadox/git-hub-action-library/prerelease-run";

process.exitCode = runDistTag(process.env, console.log);
