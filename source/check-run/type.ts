import type { Environment } from "@sharadox/git-hub-action-library/action-output/type";

/** How the checks reach the outside world (replaced in tests). */
export interface CheckSystem {
  /** Runs a program with these variables, its output in the log; returns its exit code. */
  run: (command: string, args: string[], environment: Environment) => number;
  /** Runs a program and returns what it printed, or null when it fails. */
  output: (command: string, args: string[], environment: Environment) => string | null;
  /** The files the pushed commit changed since it left development, or null when git can't tell. */
  changedFiles: () => string[] | null;
  /** Every browser test file of the repository. */
  testFiles: () => string[];
}
