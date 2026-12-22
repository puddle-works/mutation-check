/**
 * @puddleworks/mutation-check — Check that tests catch a named set of broken variants
 *
 * For one repository, commit, test command and file of named find-and-replace mutants, apply each mutant in a scratch copy of the commit, confirm it still type-checks, run the tests and record which tests caught it, without changing the repository.
 *
 * Output: One record per run: the repository, the commit, when it ran, and for each mutant caught (with the names of the tests that failed, or by timeout), survived, no longer matches, or does not type-check, with the count of each. The tests must pass on the unchanged commit first; if not, the run stops and says so. Asked for a repository, it answers the latest run: its commit and time, the counts, and each surviving mutant by name, or that no check has been run for it yet.
 *
 * Out of scope:
 * - Generating mutants automatically
 * - Changing the repository's checkout or committing anything
 *
 * Every mutant is tried in a temporary copy of the commit, which is deleted
 * afterwards. The test command runs with your permissions, so only name
 * repositories whose code you trust.
 *
 * @module
 */
import { z } from "npm:zod@4";
import {
  findRepository,
  type IndexEntry,
  IndexEntrySchema,
  severalText,
} from "./_lib/answer.ts";
import { check } from "./_lib/check.ts";
import { everyText, hider, passedNames } from "./_lib/environment.ts";
import { type RunItem, RunItemSchema } from "./_lib/types.ts";

/** Settings fixed once per model instance by the builder, not the person running it. */
export const GlobalArgsSchema = z.object({
  passEnv: z.string().default("").describe(
    "Names of further environment variables the test and type check commands may see, separated by commas. Empty: only the basic ones, such as PATH and HOME.",
  ),
});
/** The settings, as the run method receives them. */
export type GlobalArgs = z.infer<typeof GlobalArgsSchema>;

/** Arguments for `run` — one per specification input. */
export const RunArgsSchema = z.object({
  repository: z.string().min(1).describe(
    "The local git repository, as a full path or starting with ~/.",
  ),
  testCommand: z.string().min(1).describe(
    "The command that runs the tests in the copy, such as deno task test.",
  ),
  mutantsFile: z.string().min(1).describe(
    "The YAML or JSON file of mutants, as a full path or starting with ~/: a list, each with name, file, find and replace.",
  ),
  commit: z.string().default("HEAD").describe(
    "The commit to check: a branch, tag or hash. Default HEAD.",
  ),
  typeCheckCommand: z.string().default("").describe(
    "The command that type-checks the copy. Empty: in a Deno project, its own check task, else deno check. none: no type check.",
  ),
  timeoutSeconds: z.number().int().min(1).max(3600).default(300).describe(
    "How long each test run or type check may take, in seconds, from 1 to 3600. Default 300.",
  ),
});
/** The inputs of one run. */
export type RunArgs = z.infer<typeof RunArgsSchema>;

/**
 * One run's result. One record per run: the repository, the commit, when it ran, and for each mutant caught (with the names of the tests that failed, or by timeout), survived, no longer matches, or does not type-check, with the count of each. The tests must pass on the unchanged commit first; if not, the run stops and says so. Asked for a repository, it answers the latest run: its commit and time, the counts, and each surviving mutant by name, or that no check has been run for it yet.
 */
export const ResultSchema = z.object({
  args: RunArgsSchema,
  items: z.array(RunItemSchema).describe("The run, as one item"),
  ranAt: z.iso.datetime(),
});
/** One run's result, as written to the result resource. */
export type Result = z.infer<typeof ResultSchema>;

/** Arguments for `latest`, the read-only method the recipe calls. */
export const LatestArgsSchema = z.object({
  repository: z.string().min(1).describe(
    "The repository's folder name, or the last part of it: capture finds puddleworks-capture.",
  ),
});
/** The inputs of one `latest`. */
export type LatestArgs = z.infer<typeof LatestArgsSchema>;

/** The latest run of every repository checked. */
export const IndexSchema = z.object({ entries: z.array(IndexEntrySchema) });

/** What `latest` answers: one item of text, or none when nothing was checked. */
export const AnswerSchema = z.object({
  args: LatestArgsSchema,
  items: z.array(z.object({ text: z.string() })),
  ranAt: z.iso.datetime(),
});

/** Checks one repository's tests against a file of mutants, on this machine. */
export async function run(
  args: RunArgs,
  settings: GlobalArgs,
  signal?: AbortSignal,
): Promise<RunItem[]> {
  const env = Deno.env.toObject();
  return [
    await check(
      args,
      settings.passEnv,
      { env, tempDir: env.TMPDIR || "/tmp" },
      signal,
    ),
  ];
}

/** What the run method calls. Tests swap `run` here to check the wiring without the real behaviour. */
export const behaviour = { run };

interface MethodContext {
  globalArgs: GlobalArgs;
  writeResource: (
    specName: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise<{ name: string }>;
  readResource?: (name: string) => Promise<Record<string, unknown> | null>;
  signal?: AbortSignal;
  logger?: { info(message: string, props?: Record<string, unknown>): void };
}

/** The record a repository's runs are kept under. */
export async function recordName(repository: string): Promise<string> {
  const slug = repository.toLowerCase().replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 40);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(repository),
  );
  return `run-${slug || "x"}-${new Uint8Array(digest).toHex().slice(0, 8)}`;
}

async function readIndex(context: MethodContext): Promise<IndexEntry[]> {
  const stored = await context.readResource?.("index");
  return stored ? IndexSchema.parse(stored).entries : [];
}

/** The `@puddleworks/mutation-check` model: `run` checks, `latest` answers from the last run. */
export const model = {
  type: "@puddleworks/mutation-check",
  version: "2026.12.22.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    result: {
      description:
        "One record per run: the repository, the commit, when it ran, and for each mutant caught (with the names of the tests that failed, or by timeout), survived, no longer matches, or does not type-check, with the count of each. The tests must pass on the unchanged commit first; if not, the run stops and says so. Asked for a repository, it answers the latest run: its commit and time, the counts, and each surviving mutant by name, or that no check has been run for it yet.",
      schema: ResultSchema,
      lifetime: "infinite" as const,
      garbageCollection: 50,
    },
    index: {
      description: "Which record holds the latest run of each repository.",
      schema: IndexSchema,
      lifetime: "infinite" as const,
      garbageCollection: 5,
    },
    answer: {
      description:
        "What latest answered: the latest run's commit and time, the counts, and each surviving mutant by name; no item when that repository has not been checked.",
      schema: AnswerSchema,
      lifetime: "infinite" as const,
      garbageCollection: 5,
    },
  },
  methods: {
    run: {
      description:
        "For one repository, commit, test command and file of named find-and-replace mutants, apply each mutant in a scratch copy of the commit, confirm it still type-checks, run the tests and record which tests caught it, without changing the repository.",
      arguments: RunArgsSchema,
      execute: async (args: RunArgs, context: MethodContext) => {
        const { passEnv } = context.globalArgs;
        context.logger?.info("Checking the tests of {repository}", {
          repository: args.repository,
        });
        const items = context.signal
          ? await behaviour.run(args, context.globalArgs, context.signal)
          : await behaviour.run(args, context.globalArgs);
        const hide = hider(Deno.env.toObject(), passedNames(passEnv));
        const result: Result = {
          args: everyText(args, hide),
          items,
          ranAt: new Date().toISOString(),
        };
        const [item] = items;
        const record = item ? await recordName(item.repository) : "result";
        const handles = [
          await context.writeResource("result", record, result),
        ];
        if (item) {
          const others = (await readIndex(context)).filter((e) =>
            e.repository !== item.repository
          );
          const { repository, shownPath, finishedAt } = item;
          handles.push(
            await context.writeResource("index", "index", {
              entries: [
                ...others,
                { repository, shownPath, record, finishedAt },
              ],
            }),
          );
          context.logger?.info(
            "Checked {repository}: {caught} caught, {survived} survived, {noLongerMatch} no longer match, {doNotTypeCheck} don't type-check",
            { repository, ...item.counts },
          );
          if (item.repositoryChanged) {
            context.logger?.info(
              "The repository {repository} changed during the run",
              { repository },
            );
          }
        }
        return { dataHandles: handles };
      },
    },
    latest: {
      description:
        "Read-only: answer from the latest stored run of one repository, with its counts and each surviving mutant by name. Runs no test and calls no model. The recipe calls this.",
      arguments: LatestArgsSchema,
      execute: async (args: LatestArgs, context: MethodContext) => {
        const found = findRepository(args.repository, await readIndex(context));
        const items: Array<{ text: string }> = [];
        if (found.length > 1) {
          items.push({ text: severalText(args.repository, found) });
        } else if (found.length === 1) {
          const stored = await context.readResource?.(found[0].record);
          if (!stored) {
            throw new Error(
              `The latest run of ${found[0].repository} is no longer stored`,
            );
          }
          items.push({ text: ResultSchema.parse(stored).items[0].text });
        }
        context.logger?.info("Found {found} checked repositories for {name}", {
          found: found.length,
          name: args.repository,
        });
        const handle = await context.writeResource("answer", "answer", {
          args,
          items,
          ranAt: new Date().toISOString(),
        });
        return { dataHandles: [handle] };
      },
    },
  },
};
