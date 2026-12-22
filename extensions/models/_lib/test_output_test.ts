/** The copied output reader is unchanged, and Deno's list of failures is read. */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { denoFailures } from "./deno_failures.ts";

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
