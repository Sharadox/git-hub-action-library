import type { Fetch } from "@sharadox/git-hub-action-library/vercel-domain/type";

/** What a program run by the deploy action gives back. */
export interface RunResult {
  /** The exit code. */
  status: number;
  /** What it wrote to its standard output, when captured (otherwise it goes to the log). */
  output: string;
}

/** How the deploy action reaches the outside world (replaced in tests). */
export interface DeploySystem {
  fetch: Fetch;
  /** Runs a program with exactly these variables; `capture` keeps its standard output instead of logging it. */
  run: (
    command: string,
    args: string[],
    options: { environment: Record<string, string | undefined>; capture?: boolean },
  ) => RunResult;
  /** A file's text, or undefined when it doesn't exist. */
  readText: (path: string) => string | undefined;
  /** Writes a file, making its folder. */
  writeText: (path: string, text: string) => void;
  /** Adds to a file (the job summary). */
  appendText: (path: string, text: string) => void;
}
