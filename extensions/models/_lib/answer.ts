/**
 * Says what a run found, and finds the run a name asks for.
 *
 * @module
 */
import { z } from "npm:zod@4";
import type { MutantResult, RunItem } from "./types.ts";

/** The latest run of one repository. */
export const IndexEntrySchema = z.object({
  repository: z.string(),
  shownPath: z.string(),
  record: z.string().describe("The name of the run's record"),
  finishedAt: z.iso.datetime(),
});
/** The latest run of one repository. */
export type IndexEntry = z.infer<typeof IndexEntrySchema>;

/**
 * The repositories a word means: the exact name, or else those whose name
 * ends in "-" and the word.
 */
export function findRepository(
  word: string,
  entries: IndexEntry[],
): IndexEntry[] {
  const low = word.toLowerCase();
  const ways: Array<(name: string) => boolean> = [
    (name) => name === word,
    (name) => name.toLowerCase() === low,
    (name) => name.toLowerCase().endsWith(`-${low}`),
  ];
  for (const way of ways) {
    const found = entries.filter((e) => way(e.repository));
    if (found.length > 0) return found;
  }
  return [];
}

/** What is said when a word means several repositories. */
export function severalText(word: string, entries: IndexEntry[]): string {
  return [
    `Several checked repositories end in "-${word}". Ask again with the full name:`,
    ...entries.map((e) => `- ${e.repository} (${e.shownPath})`),
  ].join("\n");
}

const listed = (heading: string, mutants: MutantResult[]) =>
  mutants.length === 0
    ? []
    : [heading, ...mutants.map((m) => `- ${m.name} (${m.file})`)];

/** The counts of a run, and each mutant that survived or no longer matches. */
export function answerText(run: Omit<RunItem, "text">): string {
  const c = run.counts;
  const when = run.finishedAt.slice(0, 16).replace("T", " ");
  const timeouts = c.caughtByTimeout > 0
    ? ` (${c.caughtByTimeout} by timeout)`
    : "";
  const survived = run.mutants.filter((m) => m.outcome === "survived");
  return [
    `${run.repository} (${run.shownPath}) at ${
      run.commit.slice(0, 7)
    }, checked ${when} UTC: ${c.mutants} ${
      c.mutants === 1 ? "mutant" : "mutants"
    }`,
    `${c.caught} caught${timeouts}, ${c.survived} survived, ${c.noLongerMatch} no longer ${
      c.noLongerMatch === 1 ? "matches" : "match"
    }, ${c.doNotTypeCheck} ${
      c.doNotTypeCheck === 1 ? "doesn't" : "don't"
    } type-check`,
    ...(survived.length > 0
      ? listed("Survived:", survived)
      : ["No mutant survived."]),
    ...listed(
      "No longer match:",
      run.mutants.filter((m) => m.outcome === "no longer matches"),
    ),
    ...(run.typeCheckCommand === ""
      ? ["Not type-checked: no type check command was used."]
      : []),
    ...(run.repositoryChanged
      ? ["The repository changed during the run."]
      : []),
    ...(run.cleanupError ? [run.cleanupError] : []),
  ].join("\n");
}
