/** The copied output reader is unchanged, and Deno's list of failures is read. */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { denoFailures, saysFailed, withoutPrinted } from "./failures.ts";

Deno.test("test_output.ts is the copy its header names", async () => {
  const text = await Deno.readTextFile(
    new URL("./test_output.ts", import.meta.url),
  );
  const body = text.slice(
    text.indexOf("\n", text.indexOf("// ---- end of copy header ----")) + 1,
  );
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(body),
  );
  assertEquals(
    new Uint8Array(digest).toHex(),
    "f5d85a51d455916c657bafdb34515bf3b4ca0e2fd9fed00460b85163a6649bd1",
  );
});

Deno.test("each failing step is named once, colours or not", () => {
  const out = `
top ... FAILED (1ms)

 ERRORS 

top => ./a_test.ts:1:6
error: Error: a => b

\u001b[0m\u001b[1m\u001b[37m\u001b[41m FAILURES \u001b[0m

top \u001b[0m\u001b[38;5;245m=> ./a_test.ts:1:6\u001b[0m
suite ... has a => b in its name => https://jsr.io/x.ts:415:15
suite ... has a => b in its name => https://jsr.io/x.ts:415:15
./b_test.ts (uncaught error)

\u001b[31mFAILED\u001b[0m | 1 passed (2 steps) | 3 failed (1 step) (1s)

error: Test failed
`;
  assertEquals(denoFailures(out), [
    "top",
    "suite ... has a => b in its name",
    "./b_test.ts (uncaught error)",
  ]);
  assertEquals(denoFailures("ok | 3 passed | 0 failed"), []);
});

Deno.test("a runner's closing line says that something failed, and passing ones don't", () => {
  for (
    const failed of [
      "FAILED | 2 passed | 1 failed (3 steps) (2ms)",
      "=== 1 failed, 2 passed in 0.10s ===",
      "1 failed, 2 passed in 0.10s",
      "1 failed, 2 passed, 3 subtests passed in 0.01s",
      "==== 2 passed, 1 error in 0.10s ====",
      "# fail 1",
      "ℹ fail 12",
      "Tests:       1 failed, 2 passed, 3 total",
      "Test Suites: 1 failed, 1 passed, 2 total",
      " Test Files  1 failed | 1 passed (2)",
      "      Tests  1 failed | 2 passed (3)",
      '{"numFailedTestSuites":1,"success":false,"testResults":[]}',
    ]
  ) assertEquals(saysFailed(`some output\n${failed}\n`), true, failed);
  for (
    const passed of [
      "ok | 2 passed | 0 failed (2ms)",
      "=== 2 passed in 0.10s ===",
      "2 passed, 1 xfailed in 0.10s",
      "# fail 0",
      "ℹ fail 0",
      "Tests:       2 passed, 2 total",
      '{"numFailedTestSuites":0,"success":true,"testResults":[]}',
      '{"success":false}',
      "the build FAILED | then passed",
      "a job with 1 failed step is retried",
      "1 failed login retried in 3.2s",
      "Test Suites: 2 passed, 2 total",
      " Test Files  2 passed (2)",
    ]
  ) assertEquals(saysFailed(`some output\n${passed}\n`), false, passed);
});

Deno.test("what a Deno test itself prints is no failure and no type error", () => {
  const printed = `running 1 test from ./a_test.ts
prints ...
------- output -------
FAILED | 0 passed | 1 failed (1ms)
error: Type checking failed.
----- output end -----
prints ... ok (1ms)
`;
  assertEquals(
    withoutPrinted(printed),
    "running 1 test from ./a_test.ts\nprints ...\nprints ... ok (1ms)\n",
  );
  // A test that runs Deno prints such lines too.
  assertEquals(
    withoutPrinted(
      `a\n------- output -------\n${printed}----- output end -----\nb\n`,
    ),
    "a\nb\n",
  );
  const cut = "------- output -------\nFAILED | 0 passed | 1 failed (1ms)\n";
  assertEquals(withoutPrinted(cut), cut);
});
