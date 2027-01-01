/** The project settings the Vercel API gives (`GET /v9/projects/<id>`), the ones a build reads. */
export interface VercelProject {
  id: string;
  name: string;
  framework?: string | null;
  nodeVersion?: string | null;
  rootDirectory?: string | null;
  outputDirectory?: string | null;
  directoryListing?: boolean;
  devCommand?: string | null;
}

/** The commands a repository's `vercel.json` may set. */
export interface VercelConfiguration {
  installCommand?: string;
  buildCommand?: string;
}

/** What `.vercel/project.json` is written from. */
export interface VercelProjectFileInput {
  /** The project, from the Vercel API. */
  project: VercelProject;
  /** The Vercel team (`team_…`). */
  team: string;
  /** The names of the repository's package.json scripts. */
  scripts: readonly string[];
  /** The repository's `vercel.json`, when it has one. */
  configuration?: VercelConfiguration;
}
