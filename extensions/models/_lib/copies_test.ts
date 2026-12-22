/** Each mutant starts from the same saved copy, and tools that compare times see it. */
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { shellRepo } from "./deno_repo.ts";
import { Fixture, named } from "./fixture.ts";

Deno.test("AC3: text is looked for in the file as committed, not as the tests left it", async () => {
  await using f = await Fixture.make(
    shellRepo(
      "sed 's/two/2/' src.txt > n && mv n src.txt && grep -q one src.txt\n",
    ),
  );
  const item = await f.check([
    { name: "two", file: "src.txt", find: "two", replace: "three" },
    { name: "one", file: "src.txt", find: "one", replace: "1" },
  ], { testCommand: "sh test.sh" });
  assertEquals(named(item, "two").outcome, "survived");
  assertEquals(named(item, "one").outcome, "caught");
});

Deno.test("tests that don't pass twice in a row stop the run", async () => {
  await using f = await Fixture.make(
    shellRepo("test ! -e left && touch left\n"),
  );
  const e = await assertRejects(
    () =>
      f.check([
        { name: "m", file: "src.txt", find: "one", replace: "1" },
      ], { testCommand: "sh test.sh" }),
    Error,
  );
  assertStringIncludes(e.message, "second time");
  assertEquals(f.left(), []);
});

Deno.test("what one mutant's tests leave behind doesn't reach the next", async () => {
  await using f = await Fixture.make(shellRepo(
    `test ! -e state && test ! -e "$TMPDIR/state" || exit 1
touch state "$TMPDIR/state"
grep -q one src.txt || exit 1
rm state "$TMPDIR/state"
`,
  ));
  const item = await f.check([
    { name: "caught", file: "src.txt", find: "one", replace: "1" },
    { name: "survivor", file: "src.txt", find: "two", replace: "2" },
  ], { testCommand: "sh test.sh" });
  assertEquals(item.mutants.map((m) => m.outcome), ["caught", "survived"]);
});

Deno.test("what the first test run installs is there for every mutant", async () => {
  await using f = await Fixture.make(shellRepo(
    `[ -e deps/x ] || { echo install >> "$LOG"; mkdir deps; touch deps/x; }
grep -q one src.txt
`,
  ));
  f.env.LOG = `${f.root}/log`;
  await f.check(
    [
      { name: "a", file: "src.txt", find: "one", replace: "1" },
      { name: "b", file: "src.txt", find: "two", replace: "2" },
    ],
    { testCommand: "sh test.sh" },
    { passEnv: "LOG" },
  );
  assertEquals(await Deno.readTextFile(f.env.LOG), "install\n");
});

/** Builds `out` from `src.txt` only when the source is newer in whole seconds. */
const BUILDS = `
mtime() { stat -c %Y "$1" 2>/dev/null || stat -f %m "$1"; }
if [ ! -e out ] || [ "$(mtime src.txt)" -gt "$(mtime out)" ]; then [ -e out ] || WAIT; cp src.txt out; touch out; fi
grep -q one out
`;
for (
  const [when, wait] of [["long after the source", "sleep 3"], [
    "just before the first mutant",
    ":",
  ]]
) {
  Deno.test(`a test command that builds only newer sources sees each mutant, built ${when}`, async () => {
    await using f = await Fixture.make(shellRepo(BUILDS.replace("WAIT", wait)));
    // The commit's files are as old as the copy, so date the first build itself.
    const item = await f.check([
      { name: "a", file: "src.txt", find: "one", replace: "1" },
      { name: "b", file: "src.txt", find: "one", replace: "uno" },
      { name: "c", file: "src.txt", find: "two", replace: "2" },
    ], { testCommand: "sh test.sh" });
    assertEquals(item.mutants.map((m) => m.outcome), [
      "caught",
      "caught",
      "survived",
    ]);
  });
}

/** Whether this computer has Python; starting a missing program throws. */
async function hasPython(): Promise<boolean> {
  try {
    return (await new Deno.Command("python3", {
      args: ["--version"],
      stdout: "null",
      stderr: "null",
    }).output()).success;
  } catch {
    return false;
  }
}
Deno.test({
  name:
    "same-length Python mutants are seen, not the compiled code of the last one",
  ignore: !await hasPython(),
  fn: async () => {
    await using f = await Fixture.make({
      "less.py": "def less(a):\n    return a < 3\n",
      "test.py": "import less\nassert less.less(1)\nassert not less.less(5)\n",
    });
    const flip = (n: number) => ({
      name: `m${n}`,
      file: "less.py",
      find: "a < 3",
      replace: n % 2 ? "a > 3" : "a < 9",
    });
    const item = await f.check([1, 2, 3, 4, 5, 6].map(flip), {
      testCommand: "python3 test.py",
    });
    assertEquals(item.mutants.map((m) => m.outcome), Array(6).fill("caught"));
  },
});

Deno.test("text is plain, every place that holds it changes, and the count is kept", async () => {
  await using f = await Fixture.make(
    shellRepo("grep -q '^one$' src.txt\n", "one\none\nend\n"),
  );
  const item = await f.check([
    { name: "all", file: "src.txt", find: "one", replace: "1" },
    { name: "dollar", file: "src.txt", find: "end", replace: "$&one$1" },
    { name: "keeps one", file: "src.txt", find: "end\n", replace: "" },
  ], { testCommand: "sh test.sh && ! grep -q 'endone' src.txt" });
  assertEquals(named(item, "all").occurrences, 2);
  assertEquals(named(item, "all").outcome, "caught");
  assertEquals(named(item, "dollar").outcome, "survived");
  assertEquals(named(item, "keeps one").outcome, "survived");
});
