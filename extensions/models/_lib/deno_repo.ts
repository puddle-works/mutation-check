/** A small Deno project for the tests, and one in plain shell. @module */
/** Two functions, one of them untested. */
export const DENO_REPO = {
  "deno.json": "{}",
  "sum.ts":
    "export function add(a: number, b: number): number {\n  return a + b;\n}\nexport function twice(a: number): number {\n  return a * 2;\n}\n",
  "sum_test.ts": `import { add } from "./sum.ts";
Deno.test("adds", () => { if (add(1, 2) !== 3) throw new Error("no"); });
Deno.test("adding", async (t) => {
  await t.step("small numbers", () => { if (add(1, 1) !== 2) throw new Error("no"); });
  await t.step("large numbers", () => { if (add(900, 1) !== 901) throw new Error("no"); });
});
Deno.test("nothing", () => {});
`,
};

/** A repository in plain shell: each line of `tests` is a name and a command. */
export const shellRepo = (tests: string, source = "one\ntwo\n") => ({
  "src.txt": source,
  "test.sh": tests,
});
