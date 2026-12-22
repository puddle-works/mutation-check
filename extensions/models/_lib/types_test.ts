/** The type check: which command, and what it changes in the outcome. */
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { DENO_REPO } from "./deno_repo.ts";
import { Fixture, named } from "./fixture.ts";

Deno.test("AC4: type errors only the test command reports are not a catch", async () => {
  await using f = await Fixture.make(DENO_REPO);
  const item = await f.check([
    {
      name: "text returned",
      file: "sum.ts",
      find: "return a + b",
      replace: 'return "x"',
    },
  ], { testCommand: "deno test", typeCheckCommand: "none" });
  assertEquals(item.mutants[0].outcome, "does not type-check");
  assertEquals(item.typeCheckCommand, "");
});

Deno.test("AC1: a failed test in the output is a catch even when the command exits 0", async () => {
  await using f = await Fixture.make(DENO_REPO);
  const item = await f.check([
    { name: "minus", file: "sum.ts", find: "a + b", replace: "a - b" },
    { name: "thrice", file: "sum.ts", find: "a * 2", replace: "a * 3" },
  ], { testCommand: "deno test 2>&1 | tail -40" });
  assertEquals(named(item, "minus").outcome, "caught");
  assertEquals(named(item, "minus").failedTests.length, 3);
  assertEquals(named(item, "thrice").outcome, "survived");
});

Deno.test("a Deno check task is used only when it is one plain deno check", async () => {
  const lint = "if (add(1, 1) === 2) {";
  const files = (task: string) => ({
    ...DENO_REPO,
    "deno.json": JSON.stringify({ tasks: { check: task } }),
    "sum.ts": `${
      DENO_REPO["sum.ts"]
    }\nexport function odd(): number {\n  ${lint}\n    return 1;\n  }\n  return 2;\n}\n`,
  });
  const mutant = [{
    name: "always",
    file: "sum.ts",
    find: lint,
    replace: "if (true) {",
  }];
  {
    await using f = await Fixture.make(files("deno lint && deno check"));
    const item = await f.check(mutant, { testCommand: "deno test" });
    assertEquals(item.mutants[0].outcome, "survived");
    assertEquals(item.typeCheckCommand, "deno check");
  }
  {
    await using f = await Fixture.make(files("deno check sum.ts"));
    const item = await f.check(mutant, { testCommand: "deno test" });
    assertEquals(item.typeCheckCommand, "deno task check");
    assertEquals(item.mutants[0].outcome, "survived");
  }
});

Deno.test("TypeScript outside a Deno project needs a type check command; other files need none", async () => {
  await using f = await Fixture.make({ "a.ts": "one\n", "b.txt": "one\n" });
  const e = await assertRejects(
    () =>
      f.check([{ name: "m", file: "a.ts", find: "one", replace: "1" }], {
        testCommand: "true",
      }),
    Error,
  );
  assertStringIncludes(e.message, "typeCheckCommand");
  const item = await f.check([{
    name: "m",
    file: "b.txt",
    find: "one",
    replace: "1",
  }], { testCommand: "true" });
  assertEquals(item.typeCheckCommand, "");
  assertStringIncludes(item.text, "Not type-checked");
});
