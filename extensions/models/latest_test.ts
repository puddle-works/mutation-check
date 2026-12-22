/** AC7 through the model: a run is stored, and the latest one answers. */
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { stub } from "jsr:@std/testing@1.0.21/mock";
import { Fixture } from "./_lib/fixture.ts";
import {
  AnswerSchema,
  behaviour,
  IndexSchema,
  model,
  recordName,
  ResultSchema,
  RunArgsSchema,
} from "./mutation_check.ts";

/** A store like swamp's, and the two methods on it. */
function store(passEnv = "") {
  const data = new Map<string, Record<string, unknown>>();
  const logs: string[] = [];
  const context = {
    globalArgs: { passEnv },
    writeResource: (
      spec: string,
      name: string,
      value: Record<string, unknown>,
    ) => {
      const schema = {
        result: ResultSchema,
        index: IndexSchema,
        answer: AnswerSchema,
      }[spec]!;
      data.set(name, schema.parse(JSON.parse(JSON.stringify(value))));
      return Promise.resolve({ name });
    },
    readResource: (name: string) => Promise.resolve(data.get(name) ?? null),
    logger: {
      info: (m: string, p?: Record<string, unknown>) => {
        logs.push(`${m} ${JSON.stringify(p)}`);
      },
    },
  };
  return {
    data,
    logs,
    run: async (args: Record<string, unknown>) =>
      await model.methods.run.execute(RunArgsSchema.parse(args), context),
    ask: async (repository: string) => {
      await model.methods.latest.execute({ repository }, context);
      return AnswerSchema.parse(data.get("answer")).items.map((i) => i.text);
    },
  };
}

Deno.test("AC7: the latest completed run answers, by name or by its ending", async () => {
  await using f = await Fixture.make({
    "src.txt": "one\ntwo\n",
    "test.sh": "grep -q one src.txt\n",
  }, "puddleworks-widgets");
  const mutantsFile = `${f.root}/m.json`;
  const write = (names: string[]) =>
    Deno.writeTextFile(
      mutantsFile,
      JSON.stringify(
        names.map((name) => ({
          name,
          file: "src.txt",
          find: "two",
          replace: name,
        })),
      ),
    );
  const s = store();
  const args = { repository: f.repo, testCommand: "sh test.sh", mutantsFile };
  assertEquals(await s.ask("widgets"), []);

  await write(["old"]);
  await s.run(args);
  await write(["new a", "new b"]);
  await s.run(args);
  // A run that stops stores nothing, so the last completed one still answers.
  await assertRejects(() => s.run({ ...args, testCommand: "exit 1" }));

  for (const name of ["widgets", "puddleworks-widgets", "Widgets"]) {
    const [text, ...more] = await s.ask(name);
    assertEquals(more, []);
    assertStringIncludes(text, "0 caught, 2 survived");
    assertStringIncludes(text, "- new a (src.txt)\n- new b (src.txt)");
    assertEquals(text.includes("- old ("), false);
  }
  assertEquals(await s.ask("gadgets"), []);
  assertEquals(
    [...s.data.keys()].sort(),
    [
      "answer",
      "index",
      await recordName("puddleworks-widgets"),
    ].sort(),
  );
});

Deno.test("a stop from swamp reaches the run, and passEnv values stay out of the stored arguments", async () => {
  const signal = new AbortController().signal;
  let given: AbortSignal | undefined;
  using _run = stub(behaviour, "run", (_args, _settings, s?: AbortSignal) => {
    given = s;
    return Promise.resolve([]);
  });
  using _env = stub(Deno.env, "toObject", () => ({ TOKEN_X: "planted-value" }));
  const writes: unknown[] = [];
  await model.methods.run.execute(
    RunArgsSchema.parse({
      repository: "/r",
      testCommand: "t planted-value",
      mutantsFile: "/m",
    }),
    {
      globalArgs: { passEnv: "TOKEN_X" },
      signal,
      writeResource: (_spec, name, data) => {
        writes.push(data);
        return Promise.resolve({ name });
      },
    },
  );
  assertEquals(given, signal);
  assertStringIncludes(JSON.stringify(writes), "t [TOKEN_X]");
  assertEquals(JSON.stringify(writes).includes("planted"), false);
});
