import type { LinkedLibrary, LinkSource } from "@sharadox/git-hub-action-library/library-link/type";

/** One library to build: checked out (or its local folder), its package.json replaced, built and packed. */
export interface LibraryBuild {
  library: LinkedLibrary;
  /**
   * The package.json it is packed with: its @sharadox dependencies pointed at what the branch links, as paths from the
   * repository being linked (the same on every runner).
   */
  manifest: string;
  /** The same package.json with absolute paths, for the library's own install. */
  installManifest: string;
  /** Where the packed library goes. */
  tarball: string;
}

/** How linking reaches the outside world (replaced in tests). */
export interface LinkSystem extends LinkSource {
  /** Builds and packs a library from GitHub (checkout, package.json replaced, install, build, pack) to its tarball. */
  build: (build: LibraryBuild) => Promise<void>;
  /** Builds and packs a local folder as it is (its own install) to the tarball. */
  buildFolder: (directory: string, tarball: string) => Promise<void>;
  /** A file's SHA-256, in hexadecimal. */
  hashFile: (path: string) => string;
  exists: (path: string) => boolean;
  rename: (from: string, to: string) => void;
  /** A path from the repository being linked, made absolute. */
  resolve: (path: string) => string;
  /** The names in a folder (none when it isn't there). */
  list: (folder: string) => string[];
  remove: (path: string) => void;
  readText: (path: string) => string | null;
  writeText: (path: string, text: string) => void;
  appendText: (path: string, text: string) => void;
}

/** What linking did to the repository. */
export interface LinkResult {
  /** Whether any library is built from its source (the whole browser test suite then runs). */
  linked: boolean;
  /** package.json before linking, when linking changed it. */
  originalManifest?: string;
}
