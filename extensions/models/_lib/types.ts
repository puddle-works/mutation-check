/**
 * The shapes a run stores and an answer is made from.
 *
 * @module
 */
import { z } from "npm:zod@4";

/** What became of one mutant. */
export const OUTCOMES = [
  "caught",
  "survived",
  "no longer matches",
  "does not type-check",
] as const;

/** One mutant's entry in a run's record. */
export const MutantResultSchema = z.object({
  name: z.string(),
  file: z.string().describe("The file it changes, from the repository's root"),
  outcome: z.enum(OUTCOMES),
  byTimeout: z.boolean().describe(
    "Whether it was caught because its test run passed the time limit",
  ),
  occurrences: z.number().int().describe(
    "How many places held the text to find; all of them were changed",
  ),
  failedTests: z.array(z.string()).describe(
    "The names of the tests that failed, 200 at most",
  ),
  moreFailedTests: z.number().int().describe("How many more tests failed"),
  note: z.string().describe("Anything to know about the outcome, or empty"),
  outputTail: z.string().describe(
    "The end of the output, only when the mutant did not type-check or was caught with no test named",
  ),
  durationMs: z.number().int(),
});
/** One mutant's entry in a run's record. */
export type MutantResult = z.infer<typeof MutantResultSchema>;

/** How many mutants ended each way. */
export const CountsSchema = z.object({
  mutants: z.number().int(),
  caught: z.number().int().describe("Those caught by timeout included"),
  caughtByTimeout: z.number().int(),
  survived: z.number().int(),
  noLongerMatch: z.number().int(),
  doNotTypeCheck: z.number().int(),
});
/** How many mutants ended each way. */
export type Counts = z.infer<typeof CountsSchema>;

/** One completed run. */
export const RunItemSchema = z.object({
  repository: z.string().describe("The repository's folder name"),
  path: z.string().describe("Its full path"),
  shownPath: z.string().describe("Its path with the home folder as ~"),
  commit: z.string().describe("The full SHA of the commit checked"),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  typeCheckCommand: z.string().describe(
    "The command that type-checked each mutant; empty when none did",
  ),
  mutantsSha256: z.string().describe("The SHA-256 of the mutants file"),
  counts: CountsSchema,
  mutants: z.array(MutantResultSchema),
  repositoryChanged: z.boolean().describe(
    "Whether the repository's commit, branch or git status changed during the run",
  ),
  cleanupError: z.string().describe(
    "The folder that could not be removed, or empty",
  ),
  text: z.string().describe("The answer to a question about this run"),
});
/** One completed run. */
export type RunItem = z.infer<typeof RunItemSchema>;
