import type { Environment } from "@sharadox/git-hub-action-library/action-output/type";

/** How the install reaches the outside world (replaced in tests). */
export interface InstallSystem {
  /** Runs a program with exactly these variables, its output in the log; returns its exit code. */
  run: (command: string, args: string[], environment: Environment) => number;
  writeText: (path: string, text: string) => void;
  remove: (path: string) => void;
}
