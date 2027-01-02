import type { Environment } from "@sharadox/git-hub-action-library/action-output/type";
import type { LinkSystem } from "@sharadox/git-hub-action-library/library-link-run/type";

/** What a program run gives back: its exit code, and what it printed when asked (`capture`). */
export interface CommandResult {
  status: number;
  output: string;
}

/** Runs a program (replaced in tests): in `cwd`, with exactly these variables, `input` on its stdin. */
export type Spawn = (
  command: string,
  args: string[],
  options: { cwd?: string; environment: Environment; input?: string; capture?: boolean },
) => Promise<CommandResult>;

/** The file operations git linking needs (replaced in tests). */
export interface GitFiles {
  readText: (path: string) => string | null;
  /** Writes a file only its owner can read. */
  writeText: (path: string, text: string) => void;
  /** Removes a file or a folder and everything in it, if there. */
  remove: (path: string) => void;
  /** Makes a folder and its parents. */
  makeFolder: (path: string) => void;
  list: (folder: string) => string[];
  rename: (from: string, to: string) => void;
}

/** How git linking reaches GitHub. */
export interface GitLinkOptions {
  /** A work folder of the run's own (partial clones, packing, agents). */
  folder: string;
  /**
   * Where libraries are checked out to be built: the folder holding the packages' folder, so the paths packed
   * libraries carry (`../library-link/…`, resolved from the project installing them) reach it from a build too.
   */
  buildParent: string;
  /** The variables every program gets (the npm install token among them, when there is one). */
  environment: Environment;
  /** Read-only deploy keys (private keys) by repository: those repositories are reached over ssh. */
  deployKeys: Readonly<Record<string, string>>;
  /** A GitHub token for https (the tool's, on the server), sent as a header through git's environment. */
  token?: string;
}

/** Linking's GitHub side: reading and building libraries with git, pnpm and ssh agents (`close` stops the agents). */
export type GitLinkSystem = Pick<
  LinkSystem,
  "references" | "read" | "tree" | "readFolder" | "build" | "buildFolder"
> & {
  close: () => Promise<void>;
};
