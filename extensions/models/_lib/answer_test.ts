/** AC7: which repository a name means, and what is said about it. */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import {
  answerText,
  findRepository,
  type IndexEntry,
  severalText,
} from "./answer.ts";
import type { MutantResult, RunItem } from "./types.ts";

const entry = (repository: string): IndexEntry => ({
  repository,
  shownPath: `~/dev/${repository}`,
  record: `run-${repository}`,
  finishedAt: "2026-12-22T21:10:00.000Z",
});
const find = (word: string, ...names: string[]) =>
  findRepository(word, names.map(entry)).map((e) => e.repository);

Deno.test("AC7: a word means the exact name first, then the one name ending in it", () => {
  assertEquals(find("capture", "puddleworks-capture", "desk"), [
    "puddleworks-capture",
  ]);
  assertEquals(find("capture", "puddleworks-capture", "capture"), ["capture"]);
  assertEquals(find("Capture", "puddleworks-capture"), ["puddleworks-capture"]);
  assertEquals(find("capture", "a-capture", "b-capture"), [
    "a-capture",
    "b-capture",
  ]);
  assertEquals(find("capture", "recapture", "capture-spec"), []);
  assertEquals(find("dredge", "Dredge", "x-dredge"), ["Dredge"]);
  assertEquals(find("capture"), []);
});

const mutant = (
  name: string,
  outcome: MutantResult["outcome"],
  byTimeout = false,
): MutantResult => ({
  name,
  file: "src/a.ts",
  outcome,
  byTimeout,
  occurrences: 1,
  failedTests: [],
  moreFailedTests: 0,
  note: "",
  outputTail: "",
  durationMs: 1,
});
const run = (
  mutants: MutantResult[],
  more: Partial<RunItem> = {},
): RunItem => ({
  repository: "puddleworks-capture",
  path: "/home/x/dev/puddleworks-capture",
  shownPath: "~/dev/puddleworks-capture",
  commit: "1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d",
  startedAt: "2026-12-22T21:09:00.000Z",
  finishedAt: "2026-12-22T21:10:00.000Z",
  typeCheckCommand: "deno check",
  mutantsSha256: "",
  counts: {
    mutants: mutants.length,
    caught: mutants.filter((m) => m.outcome === "caught").length,
    caughtByTimeout: mutants.filter((m) => m.byTimeout).length,
    survived: mutants.filter((m) => m.outcome === "survived").length,
    noLongerMatch:
      mutants.filter((m) => m.outcome === "no longer matches").length,
    doNotTypeCheck:
      mutants.filter((m) => m.outcome === "does not type-check").length,
  },
  mutants,
  repositoryChanged: false,
  cleanupError: "",
  text: "",
  ...more,
});

Deno.test("AC7: the counts, and every surviving mutant by name", () => {
  assertEquals(
    answerText(run([
      mutant("a", "caught"),
      mutant("b", "caught", true),
      mutant("no duplicates branch", "survived"),
      mutant("no default agent", "survived"),
      mutant("old", "no longer matches"),
    ])),
    `puddleworks-capture (~/dev/puddleworks-capture) at 1a2b3c4, checked 2026-12-22 21:10 UTC: 5 mutants
2 caught (1 by timeout), 2 survived, 1 no longer matches, 0 don't type-check
Survived:
- no duplicates branch (src/a.ts)
- no default agent (src/a.ts)
No longer match:
- old (src/a.ts)`,
  );
});

Deno.test("no survivor says so, and what a reader must know is added", () => {
  assertEquals(
    answerText(
      run([mutant("a", "does not type-check")], {
        typeCheckCommand: "",
        repositoryChanged: true,
      }),
    ),
    `puddleworks-capture (~/dev/puddleworks-capture) at 1a2b3c4, checked 2026-12-22 21:10 UTC: 1 mutant
0 caught, 0 survived, 0 no longer match, 1 doesn't type-check
No mutant survived.
Not type-checked: no type check command was used.
The repository changed during the run.`,
  );
});

Deno.test("AC7: more than twenty survivors are all named", () => {
  const text = answerText(
    run(Array.from({ length: 30 }, (_, i) => mutant(`m${i}`, "survived"))),
  );
  for (let i = 0; i < 30; i++) assertEquals(text.includes(`- m${i} (`), true);
});

Deno.test("several repositories with that ending are listed", () => {
  assertEquals(
    severalText("capture", [entry("a-capture"), entry("b-capture")]),
    `Several checked repositories end in "-capture". Ask again with the full name:
- a-capture (~/dev/a-capture)
- b-capture (~/dev/b-capture)`,
  );
});
