/** What becomes of each mutant: AC1 to AC4, AC6, and the unchanged code first. */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { DENO_REPO, shellRepo } from "./deno_repo.ts";
import { alive, Fixture, named } from "./fixture.ts";

Deno.test("AC1, AC2, AC4: caught with its tests' names, survived, not type-checking", async () => {
  await using f = await Fixture.make({
    ...DENO_REPO,
    "uses.ts":
      `import { twice } from "./sum.ts";\nexport const n: number = twice(1);\n`,
  });
  const item = await f.check([
    { name: "minus", file: "sum.ts", find: "a + b", replace: "a - b" },
    {
      name: "twice is thrice",
      file: "sum.ts",
      find: "a * 2",
      replace: "a * 3",
    },
    {
      name: "text returned",
      file: "sum.ts",
      find: "return a + b",
      replace: 'return "x"',
    },
    {
      name: "breaks its user only",
      file: "sum.ts",
      find: "twice(a: number): number {\n  return a * 2;",
      replace: "twice(a: number): string {\n  return String(a);",
    },
    {
      name: "breaks loading",
      file: "sum.ts",
      find: "export function add",
      replace:
        'if (Date.now() > 0) throw new Error("boom");\nexport function add',
    },
  ], { testCommand: "deno test" });

  const minus = named(item, "minus");
  assertEquals(minus.outcome, "caught");
  assertEquals(minus.byTimeout, false);
  assertEquals(minus.failedTests, [
    "adds",
    "adding ... small numbers",
    "adding ... large numbers",
  ]);
  assertEquals(minus.outputTail, "");
  assertEquals(named(item, "twice is thrice").outcome, "survived");
  assertEquals(named(item, "text returned").outcome, "does not type-check");
  assertStringIncludes(named(item, "text returned").outputTail, "TS2322");
  assertEquals(
    named(item, "breaks its user only").outcome,
    "does not type-check",
  );
  const loading = named(item, "breaks loading");
  assertEquals(loading.outcome, "caught");
  assertEquals(loading.failedTests, ["./sum_test.ts (uncaught error)"]);
  assertEquals(item.counts, {
    mutants: 5,
    caught: 2,
    caughtByTimeout: 0,
    survived: 1,
    noLongerMatch: 0,
    doNotTypeCheck: 2,
  });
  assertEquals(item.typeCheckCommand, "deno check");
  assertEquals(f.left(), []);
});

Deno.test("AC1: a failure that names no test says so, with the end of the output", async () => {
  await using f = await Fixture.make(
    shellRepo("grep -q one src.txt || { echo it broke; exit 3; }\n"),
  );
  const item = await f.check([
    { name: "no one", file: "src.txt", find: "one", replace: "1" },
  ], { testCommand: "sh test.sh" });
  assertEquals(item.mutants[0].outcome, "caught");
  assertEquals(item.mutants[0].failedTests, []);
  assertStringIncludes(item.mutants[0].note, "no test could be named");
  assertStringIncludes(item.mutants[0].outputTail, "it broke");
});

Deno.test("AC3: a mutant that no longer matches runs nothing", async () => {
  await using f = await Fixture.make(DENO_REPO);
  await f.write("data.bin", "a\0b");
  await f.commit();
  const log = `${f.root}/log`;
  const item = await f.check([
    { name: "text gone", file: "sum.ts", find: "a ** b", replace: "a - b" },
    { name: "file gone", file: "old/sum.ts", find: "a + b", replace: "a - b" },
    { name: "a folder", file: "dir", find: "a", replace: "b" },
    { name: "not text", file: "data.bin", find: "a", replace: "c" },
  ], {
    testCommand: `echo tests >> ${log}; exit 0`,
    typeCheckCommand: `echo types >> ${log}`,
  });
  assertEquals(item.mutants.map((m) => m.outcome), [
    "no longer matches",
    "no longer matches",
    "no longer matches",
    "no longer matches",
  ]);
  assertEquals(item.counts.noLongerMatch, 4);
  // Only the unchanged code: its type check, and its tests twice.
  assertEquals(await Deno.readTextFile(log), "types\ntests\ntests\n");
});

Deno.test("AC6: a hanging mutant is stopped with all it started, and caught by timeout", async () => {
  await using f = await Fixture.make(
    shellRepo(
      `grep -q one src.txt && exit 0
sh -c 'trap "" TERM; echo $$ > "$OUT/child"; while :; do sleep 0.1; done' &
echo $$ > "$OUT/parent"
while :; do sleep 0.1; done
`,
    ),
  );
  f.env.OUT = f.root;
  const item = await f.check(
    [
      { name: "hangs", file: "src.txt", find: "one", replace: "1" },
      { name: "fine", file: "src.txt", find: "two", replace: "2" },
    ],
    { testCommand: "sh test.sh", timeoutSeconds: 2 },
    { passEnv: "OUT" },
  );
  const hangs = named(item, "hangs");
  assertEquals([hangs.outcome, hangs.byTimeout], ["caught", true]);
  assertEquals(named(item, "fine").outcome, "survived");
  assertEquals([item.counts.caught, item.counts.caughtByTimeout], [1, 1]);
  for (const who of ["child", "parent"]) {
    const pid = Number(await Deno.readTextFile(`${f.root}/${who}`));
    assert(!await alive(pid), `${who} still runs`);
  }
});

Deno.test("the unchanged code must pass first: failing, hanging, no tests, broken types", async () => {
  await using f = await Fixture.make(DENO_REPO);
  const m = [{ name: "m", file: "sum.ts", find: "a + b", replace: "a - b" }];
  const refused = async (
    inputs: {
      testCommand: string;
      typeCheckCommand?: string;
      timeoutSeconds?: number;
    },
    says: string,
  ) => {
    const e = await assertRejects(() => f.check(m, inputs), Error);
    assertStringIncludes(e.message, says);
    assertEquals(f.left(), []);
  };
  await refused(
    { testCommand: "echo nope; exit 1", typeCheckCommand: "none" },
    "nope",
  );
  await refused(
    { testCommand: "sleep 30", typeCheckCommand: "none", timeoutSeconds: 1 },
    "took longer than 1 second",
  );
  await refused(
    { testCommand: "deno test sum.ts", typeCheckCommand: "none" },
    "no test ran",
  );
  await refused(
    { testCommand: "deno test", typeCheckCommand: "echo bad types; exit 1" },
    "bad types",
  );
});
