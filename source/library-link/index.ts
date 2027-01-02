import { parseBranch } from "@sharadox/git-hub-action-library/branch";
import type {
  LibraryFiles,
  LinkedLibrary,
  LinkInput,
  LinkPlan,
  LinkSource,
  Manifest,
} from "@sharadox/git-hub-action-library/library-link/type";

const SCOPE = "@sharadox/";

/**
 * The branch of a library a branch links: on `<feature>.development` the library's branch of the same name when it
 * has one, else its `development`; on `development` its `development`; on every other branch (index, Dependabot's)
 * none, as releases come from npm there. Undefined too when the library has no such branch.
 *
 * @example
 * linkReference("login.development", { "refs/heads/development": "…" }); // "refs/heads/development"
 */
export function linkReference(branch: string, references: Record<string, string>): string | undefined {
  const { kind } = parseBranch(branch);
  const candidates =
    kind === "feature"
      ? [`refs/heads/${branch}`, "refs/heads/development"]
      : kind === "integration"
        ? ["refs/heads/development"]
        : [];
  return candidates.find((reference) => reference in references);
}

/**
 * The version a pnpm lockfile resolves one of the repository's own dependencies to (its `importers` entry), or
 * undefined without a lockfile or an entry.
 *
 * @example
 * lockfileVersion(readFileSync("pnpm-lock.yaml", "utf8"), "@sharadox/web-library"); // "0.14.0"
 */
export function lockfileVersion(lockfile: string | null, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const match = lockfile?.match(new RegExp(`'?${escaped}'?:\\n\\s+specifier: [^\\n]*\\n\\s+version: ([^(\\s]+)`));
  return match?.[1];
}

const RELEASE_TAG = /^refs\/tags\/v(\d+)\.(\d+)\.(\d+)$/;

/** A version's numbers, compared one after the other. */
const compare = (left: number[], right: number[]) =>
  left.map((part, index) => part - right[index]!).find((difference) => difference !== 0) ?? 0;

/**
 * A library's last release: its highest `v<major>.<minor>.<patch>` tag (prerelease tags left out), or undefined
 * when it was never released.
 *
 * @example
 * latestRelease({ "refs/tags/v0.9.0": "…", "refs/tags/v0.10.0": "…" }); // "0.10.0"
 */
export function latestRelease(references: Readonly<Record<string, string>>): string | undefined {
  const versions = Object.keys(references)
    .map((reference) => reference.match(RELEASE_TAG)?.slice(1).map(Number))
    .filter((version): version is number[] => version !== undefined)
    .sort(compare);
  return versions.at(-1)?.join(".");
}

/**
 * Whether a dependent's range for a library follows the library's work: it takes the last release (`^`, `~`, `>=`
 * or the exact version), or pins a prerelease, or the library was never released (or the range isn't one of those).
 * A dependent held on an older line (`^0.32.6` when 0.54.1 is out) stays at its locked release instead.
 *
 * @example
 * follows("^0.4.0", "0.4.2"); // true
 * follows("^0.32.6", "0.54.1"); // false
 */
export function follows(range: string | undefined, latest: string | undefined): boolean {
  const match = range?.match(/^(\^|~|>=)?(\d+)\.(\d+)\.(\d+)$/);
  if (!match || !latest) return true;
  const [operator = "", ...parts] = match.slice(1);
  const wanted = parts.map(Number);
  const released = latest.split(".").map(Number);
  const [major = 0, minor = 0] = wanted;
  const atLeast = compare(released, wanted) >= 0;
  const same = (count: number) => compare(released.slice(0, count), wanted.slice(0, count)) === 0;
  if (operator === ">=") return atLeast;
  if (operator === "~") return atLeast && same(2);
  if (operator === "^") return atLeast && same(major > 0 ? 1 : minor > 0 ? 2 : 3);
  return same(3);
}

/** The @sharadox packages a manifest depends on, development dependencies included. */
function sharadoxDependencies(manifest: Manifest): string[] {
  const names = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
  return names.filter((name) => name.startsWith(SCOPE));
}

/** A package waiting to be looked at: the range and lockfile of the package that asked for it. */
interface Wanted {
  name: string;
  range: string | undefined;
  /** The lockfile of the package that depends on it (where a released version is read). */
  lockfile: string | null;
  /** It must stay at its locked release (on index, or under a released library). */
  released: boolean;
}

/** What was decided for one package, with its last release when known. */
type Decision = { latest?: string } & (
  | { kind: "link"; library: LinkedLibrary; lockfile: string | null; next: string[] }
  | { kind: "version"; version: string }
  | { kind: "skip"; held?: boolean }
);

/** A dependent's range for a dependency (dependencies first, then development dependencies). */
const rangeOf = (manifest: Manifest, name: string) => manifest.dependencies?.[name] ?? manifest.devDependencies?.[name];

/**
 * Plans how a branch takes its @sharadox libraries (same-branch linking). On a feature or development, every
 * library the repository follows (its range takes the library's last release: `follows`) is built from its branch
 * (`linkReference`) on GitHub, or from a local folder of the same feature, unless that branch is exactly its last
 * release (the same files as its `v<version>` tag, workflows aside), which then stays as the lockfile has it (as on index); each built library's
 * own dependencies and development dependencies are planned the same way. A library a dependent holds on an older
 * line, and every library on index, stays at the release the dependent's lockfile has: from npm when public, built
 * from its release tag when private (`privateRepositories`, or `publishConfig.access` `restricted` on its branch), as
 * private packages aren't on npm. Each manifest is pointed only at the libraries it follows (and the private releases
 * it needs): `dependencies` for the repository itself, each library's own. The libraries come back dependencies
 * first; a dependency cycle is cut where a library is reached again (it is built against that one's release).
 *
 * @example
 * const plan = await planLibraryLinks({ branch: "login.development", manifest, lockfile, privateRepositories }, source);
 * plan.libraries.map(({ name }) => name); // ["@sharadox/sharadox-design-web-library", "@sharadox/sharadox-web-library"]
 */
export async function planLibraryLinks(input: LinkInput, source: LinkSource): Promise<LinkPlan> {
  const { kind } = parseBranch(input.branch);
  const linking = kind === "feature" || kind === "integration";
  const notes: string[] = [];
  const decisions = new Map<string, Decision>();

  const link = (
    name: string,
    reference: string,
    commit: string,
    files: LibraryFiles,
    flags: { released: boolean; directory?: string; latest?: string },
  ): Decision => {
    const manifest = JSON.parse(files.manifest) as Manifest;
    const library: LinkedLibrary = {
      name,
      repository: name.slice(SCOPE.length),
      reference,
      commit,
      ...(flags.directory ? { directory: flags.directory } : {}),
      manifest,
      manifestText: files.manifest,
      released: flags.released,
      dependencies: [],
    };
    const next = sharadoxDependencies(manifest);
    return { kind: "link", library, lockfile: files.lockfile, next, latest: flags.latest };
  };

  /** A private library at the release its dependent's lockfile has, built from the release tag. */
  const release = async (
    name: string,
    lockfile: string | null,
    references: Record<string, string> | null,
    why = "",
  ) => {
    const repository = name.slice(SCOPE.length);
    const version = lockfileVersion(lockfile, name);
    if (!version) throw new Error(`${name}: the lockfile has no version of it`);
    const found = references ?? (await source.references(repository));
    if (!found) throw new Error(`${name}: not reachable on GitHub`);
    const commit = found[`refs/tags/v${version}`];
    if (!commit) throw new Error(`${name}: no release tag v${version} on GitHub (is it released?)`);
    notes.push(`${name}: ${why}release ${version} built from GitHub`);
    return link(name, `refs/tags/v${version}`, commit, await source.read(repository, commit), { released: true });
  };

  const decide = async ({ name, range, lockfile, released: stays }: Wanted): Promise<Decision> => {
    const repository = name.slice(SCOPE.length);
    const isListedPrivate = input.privateRepositories.has(repository);
    const folder = input.folders?.[repository];
    if (folder && !stays) {
      notes.push(`${name}: the local folder ${folder}`);
      return link(name, folder, "", await source.readFolder(folder), { released: false, directory: folder });
    }
    if (stays) return isListedPrivate ? release(name, lockfile, null) : { kind: "skip" };
    const references = await source.references(repository);
    if (!references) {
      notes.push(`${name}: not reachable on GitHub, from npm as locked`);
      return { kind: "skip" };
    }
    const latest = latestRelease(references);
    if (!follows(range, latest)) {
      const held = `held at ${range} below its release ${latest}`;
      if (isListedPrivate) return release(name, lockfile, references, `${held}: `);
      notes.push(`${name}: ${held}, from npm as locked`);
      return { kind: "skip", held: true, latest };
    }
    const reference = linkReference(input.branch, references);
    if (!reference) {
      notes.push(`${name}: no development branch, from npm as locked`);
      return { kind: "skip" };
    }
    const commit = references[reference]!;
    const files = await source.read(repository, commit);
    const manifest = JSON.parse(files.manifest) as Manifest;
    const isPrivate = isListedPrivate || manifest.publishConfig?.access === "restricted";
    const branch = reference.slice("refs/heads/".length);
    const tag = references[`refs/tags/v${manifest.version}`];
    if (!isPrivate && tag && (await source.tree(repository, tag)) === files.tree) {
      notes.push(`${name}: ${branch} is its release ${manifest.version}, from npm`);
      return { kind: "version", version: manifest.version!, latest };
    }
    notes.push(`${name}: ${branch} (${commit.slice(0, 7)}) built from GitHub`);
    return link(name, reference, commit, files, { released: false, latest });
  };

  const wanted = (manifest: Manifest, lockfile: string | null, stays: boolean): Wanted[] =>
    sharadoxDependencies(manifest).map((name) => ({ name, range: rangeOf(manifest, name), lockfile, released: stays }));
  let wave = wanted(input.manifest, input.lockfile, !linking);
  while (wave.length) {
    // A library held back by one dependent is looked at again for a dependent that follows it.
    const open = ({ name, range }: Wanted) => {
      const previous = decisions.get(name);
      return !previous || (previous.kind === "skip" && previous.held === true && follows(range, previous.latest));
    };
    const opened = wave.filter(open);
    const fresh = opened.filter((item, index) => opened.findIndex((other) => other.name === item.name) === index);
    const decided = await Promise.all(fresh.map(decide));
    wave = [];
    fresh.forEach(({ name }, index) => {
      const decision = decided[index]!;
      decisions.set(name, decision);
      if (decision.kind === "link")
        wave.push(...wanted(decision.library.manifest, decision.lockfile, decision.library.released));
    });
  }

  /** Whether a manifest is pointed at a library: a private release it needs, or one it follows. */
  const applies = (manifest: Manifest, name: string, released: boolean) => {
    const decision = decisions.get(name);
    if (decision?.kind === "link" && decision.library.released) return true;
    if (released || decision === undefined || decision.kind === "skip") return false;
    return follows(rangeOf(manifest, name), decision.latest);
  };

  // Dependencies first; a library reached again while its own dependencies are being ordered is a cycle, cut there.
  const libraries: LinkedLibrary[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (name: string) => {
    const decision = decisions.get(name);
    if (decision?.kind !== "link") return;
    const { library } = decision;
    state.set(name, "visiting");
    for (const next of decision.next) {
      if (!applies(library.manifest, next, library.released) || state.get(next) === "visiting") continue;
      if (!state.has(next)) visit(next);
      library.dependencies.push(next);
    }
    state.set(name, "done");
    libraries.push(library);
  };
  for (const name of decisions.keys()) if (!state.has(name)) visit(name);

  const versions: Record<string, string> = {};
  for (const [name, decision] of decisions) if (decision.kind === "version") versions[name] = decision.version;
  const dependencies = sharadoxDependencies(input.manifest).filter((name) => applies(input.manifest, name, !linking));
  return { libraries, versions, notes, dependencies };
}
