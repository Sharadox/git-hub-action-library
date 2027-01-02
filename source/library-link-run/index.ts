import { createHash } from "node:crypto";
import type { Environment, Write } from "@sharadox/git-hub-action-library/action-output/type";
import { planLibraryLinks } from "@sharadox/git-hub-action-library/library-link";
import type { LinkedLibrary, Manifest } from "@sharadox/git-hub-action-library/library-link/type";
import type { LinkResult, LinkSystem } from "@sharadox/git-hub-action-library/library-link-run/type";

/** Where the built libraries go, from the repository, unless `LIBRARY_LINK_FOLDER` says otherwise. */
export const DEFAULT_LINK_FOLDER = "../library-link";

/**
 * A package.json with some dependencies (and development dependencies) pointed elsewhere: `file:` a built
 * library. Written as Prettier writes package.json; the text itself when nothing
 * changes.
 *
 * @example
 * rewriteManifest(text, { "@sharadox/web-library": "file:../library-link/web-library-0123456789abcdef.tgz" });
 */
export function rewriteManifest(text: string, specs: Readonly<Record<string, string>>): string {
  const manifest = JSON.parse(text) as Record<string, unknown>;
  let changed = false;
  for (const field of ["dependencies", "devDependencies"]) {
    const dependencies = manifest[field] as Record<string, string> | undefined;
    for (const name of Object.keys(dependencies ?? {})) {
      const spec = specs[name];
      if (spec === undefined || dependencies![name] === spec) continue;
      dependencies![name] = spec;
      changed = true;
    }
  }
  return changed ? `${JSON.stringify(manifest, null, 2)}\n` : text;
}

/**
 * The repositories a `LIBRARY_DEPLOY_KEYS` secret opens: a JSON object of repository name → read-only deploy key
 * (private key). Anything else is refused without repeating it, as it holds keys.
 *
 * @example
 * deployKeyRepositories('{"luis-pires-decor-web-library":"-----BEGIN OPENSSH PRIVATE KEY-----…"}'); // ["luis-pires-decor-web-library"]
 */
export function deployKeyRepositories(text: string | undefined): string[] {
  if (!text?.trim()) return [];
  const refuse = () => new Error("LIBRARY_DEPLOY_KEYS must be a JSON object of repository name: private key");
  let keys: unknown;
  try {
    keys = JSON.parse(text);
  } catch {
    throw refuse();
  }
  if (!keys || typeof keys !== "object" || Array.isArray(keys)) throw refuse();
  if (Object.values(keys).some((value) => typeof value !== "string")) throw refuse();
  return Object.keys(keys);
}

/** How a library is named in the log: its branch, its release or its folder, and its commit. */
function describe({ reference, commit }: LinkedLibrary): string {
  const name = reference.replace(/^refs\/heads\//, "").replace(/^refs\/tags\/v/, "release ");
  return commit ? `${name} (${commit.slice(0, 7)})` : name;
}

/** A short hexadecimal SHA-256 of a text. */
const shortHash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/**
 * Same-branch linking, the first step of every install in continuous integration (and of the tool's
 * `worktree-link`): plans the @sharadox libraries of the branch `GITHUB_REF_NAME` (`planLibraryLinks`), builds each
 * linked one against those below it and packs it into `LIBRARY_LINK_FOLDER` (`../library-link`, from the repository),
 * named after its repository and a key of its commit and package.json (a library built before at the same key is
 * reused), then points the repository's package.json at them (`file:` the packed library); released libraries stay as the lockfile has them, so development builds what index will.
 * Paths are written from the repository, so they read the same on every runner (and in Turborepo's cache keys, which
 * then change with every linked commit). Never committed: only the run's checkout changes.
 * `LIBRARY_DEPLOY_KEYS` (names only are read here) and `LIBRARY_PRIVATE_REPOSITORIES` (comma-separated) name the
 * private repositories; `LIBRARY_LINK_FOLDERS` (JSON, repository → folder) local folders built in place;
 * `LIBRARY_LINK` `"false"` turns linking off (a site on hold: releases as on index, private ones still from their tags);
 * `LIBRARY_LINK_PRUNE` `"true"` removes the folder's other packages (a folder restored from a cache). When anything is
 * linked, `LIBRARY_LINKED=true` goes to `GITHUB_ENV` (the install then updates the lockfile, and the checks run the
 * whole browser test suite), `built` (whether anything was built) and `key` (of the packages used) to
 * `GITHUB_OUTPUT`, and the list to the step summary.
 *
 * @example
 * const { linked } = await runLibraryLink(process.env, console.log, system);
 */
export async function runLibraryLink(environment: Environment, write: Write, system: LinkSystem): Promise<LinkResult> {
  const manifestText = system.readText("package.json");
  if (manifestText === null) return { linked: false };
  const folder = environment.LIBRARY_LINK_FOLDER || DEFAULT_LINK_FOLDER;
  const absolute = system.resolve(folder);
  const privateRepositories = new Set([
    ...deployKeyRepositories(environment.LIBRARY_DEPLOY_KEYS),
    ...(environment.LIBRARY_PRIVATE_REPOSITORIES ?? "").split(",").map((name) => name.trim()),
  ]);
  // A repository that doesn't link (a site on hold) takes releases everywhere, as index does.
  const off = environment.LIBRARY_LINK === "false";
  if (off) write("Linking is off for this repository: releases as locked.");
  const plan = await planLibraryLinks(
    {
      branch: off ? "index" : (environment.GITHUB_REF_NAME ?? ""),
      manifest: JSON.parse(manifestText) as Manifest,
      lockfile: system.readText("pnpm-lock.yaml"),
      privateRepositories,
      folders: JSON.parse(environment.LIBRARY_LINK_FOLDERS || "{}") as Record<string, string>,
    },
    system,
  );
  for (const note of plan.notes) write(note);

  /** Each linked library's package file name; a spec is then `file:<folder>/<name>`. */
  const names: Record<string, string> = {};
  // Only linked libraries: a released one stays as the lockfile has it, so development builds what index will.
  const specsFor = (dependencies: string[], base: string) =>
    Object.fromEntries(dependencies.filter((name) => names[name]).map((name) => [name, `file:${base}/${names[name]}`]));
  let built = false;
  for (const library of plan.libraries) {
    if (library.directory) {
      const local = `${absolute}/${library.repository}-local.tgz`;
      await system.buildFolder(library.directory, local);
      names[library.name] = `${library.repository}-${system.hashFile(local).slice(0, 16)}.tgz`;
      system.rename(local, `${absolute}/${names[library.name]}`);
      built = true;
      continue;
    }
    const manifest = rewriteManifest(library.manifestText, specsFor(library.dependencies, folder));
    const name = `${library.repository}-${shortHash(JSON.stringify([library.repository, library.commit, manifest]))}.tgz`;
    names[library.name] = name;
    const tarball = `${absolute}/${name}`;
    if (system.exists(tarball)) {
      write(`${library.name}: built before (${folder}/${name})`);
      continue;
    }
    const installManifest = rewriteManifest(library.manifestText, specsFor(library.dependencies, absolute));
    await system.build({ library, manifest, installManifest, tarball });
    built = true;
  }

  if (environment.LIBRARY_LINK_PRUNE === "true") {
    const used = new Set(Object.values(names));
    for (const entry of system.list(absolute))
      if (entry.endsWith(".tgz") && !used.has(entry)) system.remove(`${absolute}/${entry}`);
  }
  const linked = plan.libraries.length > 0;
  const output = linked
    ? `built=${built}\nkey=${shortHash(Object.values(names).sort().join("\n"))}\n`
    : "built=false\n";

  const linkedManifest = rewriteManifest(manifestText, specsFor(plan.dependencies, folder));
  if (linkedManifest === manifestText) {
    write("Every @sharadox library comes from npm as locked.");
    if (environment.GITHUB_OUTPUT) system.appendText(environment.GITHUB_OUTPUT, output);
    return { linked: false };
  }
  // package.json changes only to point at built libraries: something is linked.
  system.writeText("package.json", linkedManifest);
  write(`Linked: ${plan.libraries.map(({ name }) => name).join(", ")}. Every browser test runs.`);
  if (environment.GITHUB_ENV) system.appendText(environment.GITHUB_ENV, "LIBRARY_LINKED=true\n");
  if (environment.GITHUB_OUTPUT) system.appendText(environment.GITHUB_OUTPUT, output);
  if (environment.GITHUB_STEP_SUMMARY) {
    const lines = plan.libraries.map((library) => `- ${library.name}: ${describe(library)}`);
    system.appendText(environment.GITHUB_STEP_SUMMARY, `### Linked libraries\n\n${lines.join("\n")}\n`);
  }
  return { linked: true, originalManifest: manifestText };
}
