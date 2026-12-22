/** The mutants file: what is read, and what stops the run before anything starts. */
import {
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "jsr:@std/assert@1.0.19";
import { parseMutants } from "./mutants.ts";

const good = { name: "a", file: "src/a.ts", find: "x", replace: "y" };

Deno.test("YAML and JSON are read alike", () => {
  const yaml = `
- name: a
  file: src/a.ts
  find: x
  replace: y
- name: no line
  file: ./src/a.ts
  find: |
    if (x) {
      go();
  replace: ""
`;
  assertEquals(parseMutants(yaml), [good, {
    name: "no line",
    file: "src/a.ts",
    find: "if (x) {\n  go();\n",
    replace: "",
  }]);
  assertEquals(parseMutants(JSON.stringify([good])), [good]);
});

Deno.test("a mutant that can't be used is named, and nothing is guessed", () => {
  const refused = (text: string, ...says: string[]) => {
    const e = assertThrows(() => parseMutants(text), Error);
    for (const s of says) assertStringIncludes(e.message, s);
  };
  const one = (change: Record<string, unknown>) =>
    JSON.stringify([good, { ...good, name: "b", ...change }]);
  refused("a: [", "YAML");
  refused("name: a", "list");
  refused("[]", "no mutants");
  refused("", "list");
  refused(one({ name: "a" }), "a", "twice");
  refused(one({ name: " " }), "name");
  refused(one({ name: "two\nlines" }), "line");
  refused(one({ find: "" }), "b", "find");
  refused(one({ find: 3 }), "b", "find", "text");
  refused(one({ replace: null }), "b", "replace", "text");
  refused(one({ replace: undefined }), "b", "replace");
  refused(one({ replace: "x" }), "b", "same");
  refused(one({ extra: 1 }), "b", "extra");
  refused(one({ file: "/etc/hosts" }), "b", "full path");
  refused(one({ file: "a/../../b" }), "b", "..");
  refused(one({ file: "a\0b" }), "b", "file");
  refused(one({ file: "." }), "b", "file");
  refused(
    JSON.stringify(
      Array.from({ length: 501 }, (_, i) => ({ ...good, name: `${i}` })),
    ),
    "500",
  );
});
