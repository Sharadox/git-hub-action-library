import { parseBranch } from "@sharadox/git-hub-action-library/branch";

/**
 * The npm dist-tag a branch's prereleases went under (until 2027-01, when same-branch linking replaced them): `development` for the integration branch, the feature's name for
 * `<feature>.development`, none for anything else (production publishes real versions from its tags). Throws for a
 * feature name npm can't use as a tag: one that reads as a version (`v2`, `1-x`) or `latest`.
 *
 * @example
 * distTagOf("hero.development"); // "hero"
 */
export function distTagOf(branch: string): string | null {
  const parsed = parseBranch(branch);
  if (parsed.kind === "integration") return "development";
  if (parsed.kind !== "feature") return null;
  if (/^v?\d/.test(parsed.feature) || parsed.feature === "latest")
    throw new Error(
      `The feature name "${parsed.feature}" can't be an npm tag: start it with a letter, and not "latest".`,
    );
  return parsed.feature;
}
