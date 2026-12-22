/** The recipe's tag: the phrase it answers, and those it leaves alone. */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { parse } from "jsr:@std/yaml@1.0.10";

const workflow = parse(
  await Deno.readTextFile(
    new URL(
      "../../../workflows/workflow-mutation-check-recipe.yaml",
      import.meta.url,
    ),
  ),
) as {
  tags: { puddlerouterRecipe: string };
  jobs: Array<{ steps: Array<{ task: { methodName: string } }> }>;
};
const tag = JSON.parse(workflow.tags.puddlerouterRecipe);
// As @puddleworks/recipes compiles it.
const pattern = new RegExp(`^(?:${tag.pattern})$`, "i");
const word = (phrase: string) =>
  pattern.exec(phrase)?.[tag.inputs.repository.capture];

Deno.test("AC7: the agreed phrase matches, with and without closing punctuation", () => {
  for (const end of ["", ".", "?", "!", " ?", "..."]) {
    assertEquals(word(`mutation check results for capture${end}`), "capture");
    assertEquals(
      word(`Mutation check results for my.repo.js${end}`),
      "my.repo.js",
    );
  }
});

Deno.test("near misses are left alone", () => {
  for (
    const phrase of [
      "mutation check results",
      "mutation check results for",
      "mutation check results for a b",
      "mutation check results for ../x",
      "mutation check results for a/b",
      "mutation check results for ..",
      "run mutation check results for capture",
      "fix the mutation check results for capture",
      `mutation check results for ${"x".repeat(65)}`,
    ]
  ) assertEquals(word(phrase), undefined, phrase);
});

Deno.test("it answers from the stored run, and with the agreed words when there is none", () => {
  assertEquals(
    tag.empty,
    "No mutation check has been run for that repository yet.",
  );
  assertEquals([tag.dataName, tag.each.path, tag.each.line], [
    "answer",
    "items",
    "{text}",
  ]);
  assertEquals(
    workflow.jobs.flatMap((j) => j.steps.map((s) => s.task.methodName)),
    ["latest"],
  );
});
