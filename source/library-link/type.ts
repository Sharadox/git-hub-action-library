/** The parts of a package.json that linking reads and rewrites. */
export interface Manifest {
  name?: string;
  version?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  publishConfig?: { access?: string };
}

/** What a commit (or a local folder) holds for linking: its package.json, its pnpm-lock.yaml (null without one). */
export interface LibraryFiles {
  manifest: string;
  lockfile: string | null;
  /** The commit's tree hash: equal trees mean equal files (empty for a local folder). */
  tree: string;
}

/** Where linking reads libraries from (GitHub through git, or local folders; replaced in tests). */
export interface LinkSource {
  /** A repository's branches and tags (`refs/heads/…`, `refs/tags/…`, tags peeled to their commit), or null when it can't be reached. */
  references: (repository: string) => Promise<Record<string, string> | null>;
  /** A commit's package.json, lockfile and tree. */
  read: (repository: string, commit: string) => Promise<LibraryFiles>;
  /** A commit's tree hash. */
  tree: (repository: string, commit: string) => Promise<string>;
  /** A local folder's package.json and lockfile. */
  readFolder: (directory: string) => Promise<LibraryFiles>;
}

/** A library a branch builds from its source instead of taking it from npm. */
export interface LinkedLibrary {
  /** The package name, `@sharadox/<repository>`. */
  name: string;
  repository: string;
  /** What is built: `refs/heads/<branch>` or `refs/tags/v<version>` on GitHub, or a local folder's path. */
  reference: string;
  /** The commit built (empty for a local folder). */
  commit: string;
  /** A local folder (a sibling worktree) built in place instead of a commit from GitHub. */
  directory?: string;
  manifest: Manifest;
  /** Its package.json as written (rewritten for the build). */
  manifestText: string;
  /** Taken at a released version (a private package, which isn't on npm): only its private dependencies are linked. */
  released: boolean;
  /** The @sharadox dependencies it is built against (linked ones, built before it, and released ones). */
  dependencies: string[];
}

/** What a branch links: the libraries to build (dependencies first) and the released versions taken from npm. */
export interface LinkPlan {
  libraries: LinkedLibrary[];
  /** Released libraries taken at an exact version (a branch equal to its release), by package name. */
  versions: Record<string, string>;
  /** One line per library looked at, for the log. */
  notes: string[];
  /** The repository's own @sharadox dependencies pointed at what the branch links (or at an exact release). */
  dependencies: string[];
}

/** What planning needs besides the source. */
export interface LinkInput {
  /** The branch being checked or built (`index`, `development`, `<feature>.development`). */
  branch: string;
  /** The repository's own package.json and lockfile. */
  manifest: Manifest;
  lockfile: string | null;
  /** Repositories whose packages aren't on npm for this run (private ones): always built from GitHub. */
  privateRepositories: ReadonlySet<string>;
  /** Local folders (sibling worktrees of the same feature) by repository, built in place. */
  folders?: Readonly<Record<string, string>>;
}
