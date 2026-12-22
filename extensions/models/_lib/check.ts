/**
 * One run: copies a commit, makes sure its tests pass unchanged, then tries
 * each mutant in a fresh copy and says what became of it.
 *
 * @module
 */
import { answerText } from "./answer.ts";
import {
  type Committed,
  copyTree,
  makeScratch,
  readCommitted,
  removeTree,
  writeChanged,
} from "./copies.ts";
import { denoFailures, saysFailed, withoutPrinted } from "./failures.ts";
import {
  commandEnvironment,
  everyText,
  hider,
  passedNames,
} from "./environment.ts";
import { type Mutant, parseMutants } from "./mutants.ts";
import { Commands, type Ended } from "./process.ts";
import {
  copyCommit,
  expandHome,
  findCommit,
  findRepository,
  Git,
  repositoryState,
  shortenHome,
} from "./repository.ts";
import { parseTestOutput } from "./test_output.ts";
import { typeCheckCommand } from "./type_check.ts";
import type { Counts, MutantResult, RunItem } from "./types.ts";

/** What a run takes from the machine it runs on. */
export interface Machine {
  /** The environment it starts from. */
  env: Record<string, string>;
  /** Where temporary copies go. */
  tempDir: string;
}

/** What a run is asked to do. */
export interface Inputs {
  repository: string;
  testCommand: string;
  mutantsFile: string;
  commit: string;
  typeCheckCommand: string;
  timeoutSeconds: number;
}

const LARGEST_FILE = 5 * 1024 * 1024;
/** Characters of a command's output kept. */
const TAIL = 2000;
const MOST_NAMES = 200;
const LONGEST_NAME = 500;

const isFile = (path: string) =>
  Deno.stat(path).then((s) => s.isFile, () => false);

/** PATH, with swamp's own Deno at its end when it has none. */
async function pathWithDeno(env: Record<string, string>): Promise<string> {
  const path = env.PATH ?? "/usr/local/bin:/usr/bin:/bin";
  for (const dir of path.split(":")) {
    if (dir && await isFile(`${dir}/deno`)) return path;
  }
  const own = `${env.HOME}/.swamp/deno`;
  return env.HOME && await isFile(`${own}/deno`) ? `${path}:${own}` : path;
}

/** The end of what a command printed. */
const tail = (ended: Ended) =>
  `${ended.stdout}\n${ended.stderr}`.trim().slice(-TAIL);

/** What a test run says. */
interface Verdict {
  passed: boolean;
  /** Names of failed tests, each once. */
  failed: string[];
  /** Whether the output says that no test ran. */
  empty: boolean;
  /** Whether Deno stopped on type errors and no test failed. */
  typeErrors: boolean;
}

function judge(ended: Ended, tree: string): Verdict {
  const stdout = withoutPrinted(ended.stdout);
  const stderr = withoutPrinted(ended.stderr);
  const output = `${stdout}\n${stderr}`;
  const parsed = parseTestOutput(stdout, stderr, tree);
  const read = parsed.results.filter((r) => r.outcome === "failed")
    .map((r) => r.name);
  const listed = denoFailures(output);
  const failed = listed.length === 0
    ? read
    // Deno's list names the steps; the reader only the tests around them.
    : parsed.format === "deno"
    ? listed
    : [...listed, ...read];
  const anyFailed = failed.length > 0 || (parsed.failed ?? 0) > 0 ||
    saysFailed(output);
  const ranSome = (parsed.passed ?? 0) > 0 ||
    parsed.results.some((r) => r.outcome === "passed");
  // With exit 0 another program's words in the output are no reason, once
  // tests ran.
  const typeErrors = /^error: Type checking failed/m.test(output) &&
    !anyFailed && (ended.code !== 0 || !ranSome);
  return {
    passed: !ended.timedOut && ended.code === 0 && !anyFailed && !typeErrors,
    failed: [...new Set(failed)],
    empty: parsed.format !== "exit-code" && !ranSome && !anyFailed &&
      !typeErrors && ended.code === 0,
    typeErrors,
  };
}

/** Runs the type check and the tests in the copy. */
class Checker {
  constructor(
    private readonly commands: Commands,
    private readonly folder: string,
    readonly tree: string,
    private readonly env: Record<string, string>,
    private readonly hide: (text: string) => string,
    private readonly seconds: number,
  ) {}

  /** Runs one of the person's commands; its output comes back hidden. */
  async command(command: string): Promise<Ended> {
    const temp = `${this.folder}/tmp`;
    if (!removeTree(temp)) throw new Error("Could not empty the tests' TMPDIR");
    Deno.mkdirSync(temp);
    const ended = await this.commands.run("sh", ["-c", command], {
      cwd: this.tree,
      env: {
        ...this.env,
        CI: "true",
        TMPDIR: temp,
        // git finds no repository above the copy.
        GIT_CEILING_DIRECTORIES: this.folder,
      },
      limitMs: this.seconds * 1000,
    });
    return {
      ...ended,
      stdout: this.hide(ended.stdout),
      stderr: this.hide(ended.stderr),
    };
  }

  /** Stops the run unless the unchanged code's tests pass. */
  async mustPass(command: string, again: boolean) {
    const which = again ? "The tests, run a second time," : "The tests";
    const ended = await this.command(command);
    if (ended.timedOut) {
      throw new Error(
        `${which} took longer than ${this.seconds} ${
          this.seconds === 1 ? "second" : "seconds"
        } on the unchanged commit, so no mutant was tried`,
      );
    }
    const verdict = judge(ended, this.tree);
    if (verdict.empty) {
      throw new Error(
        "The test command passed, but no test ran on the unchanged commit, so no mutant was tried",
      );
    }
    if (verdict.passed) return;
    const names = verdict.failed.slice(0, 5).join("; ");
    throw new Error(
      `${which} did not pass on the unchanged commit, so no mutant was tried${
        names ? `. Failed: ${names}` : ""
      }. The end of the output:\n${tail(ended)}`,
    );
  }
}

/** One mutant's entry, with what isn't given left empty. */
function entry(
  mutant: Mutant,
  outcome: MutantResult["outcome"],
  more: Partial<MutantResult> = {},
): MutantResult {
  return {
    name: mutant.name,
    file: mutant.file,
    outcome,
    byTimeout: false,
    occurrences: 0,
    failedTests: [],
    moreFailedTests: 0,
    note: "",
    outputTail: "",
    durationMs: 0,
    ...more,
  };
}

/** Tries one mutant in a copy that is ready for it. */
async function tryMutant(
  mutant: Mutant,
  original: Committed,
  occurrences: number,
  checker: Checker,
  typeCheck: string,
  testCommand: string,
): Promise<MutantResult> {
  const start = Date.now();
  writeChanged(
    checker.tree,
    mutant.file,
    original.text!.split(mutant.find).join(mutant.replace),
    original,
    mutant.name,
  );
  const done = (
    outcome: MutantResult["outcome"],
    more: Partial<MutantResult> = {},
  ) =>
    entry(mutant, outcome, {
      occurrences,
      durationMs: Date.now() - start,
      ...more,
    });
  if (typeCheck !== "") {
    const types = await checker.command(typeCheck);
    if (types.timedOut || types.code !== 0) {
      return done("does not type-check", {
        note: types.timedOut ? "The type check passed its time limit" : "",
        outputTail: tail(types),
      });
    }
  }
  const tests = await checker.command(testCommand);
  if (tests.timedOut) {
    return done("caught", {
      byTimeout: true,
      note: "The tests passed their time limit and were stopped",
    });
  }
  const verdict = judge(tests, checker.tree);
  if (verdict.passed) return done("survived");
  if (verdict.typeErrors) {
    return done("does not type-check", {
      note: "The test command stopped on type errors",
      outputTail: tail(tests),
    });
  }
  const names = verdict.failed.map((n) => n.slice(0, LONGEST_NAME));
  return done("caught", {
    failedTests: names.slice(0, MOST_NAMES),
    moreFailedTests: Math.max(0, names.length - MOST_NAMES),
    ...(names.length === 0
      ? {
        note: "Caught, but no test could be named",
        outputTail: tail(tests),
      }
      : {}),
  });
}

function count(mutants: MutantResult[]): Counts {
  const of = (outcome: MutantResult["outcome"]) =>
    mutants.filter((m) => m.outcome === outcome).length;
  return {
    mutants: mutants.length,
    caught: of("caught"),
    caughtByTimeout: mutants.filter((m) => m.byTimeout).length,
    survived: of("survived"),
    noLongerMatch: of("no longer matches"),
    doNotTypeCheck: of("does not type-check"),
  };
}

/** Waits until the clock is in a later whole second than `time`. */
async function laterSecond(time: number, commands: Commands) {
  while (Math.floor(Date.now() / 1000) <= Math.floor(time / 1000)) {
    await new Promise((r) => setTimeout(r, 1000 - Date.now() % 1000));
    commands.check();
  }
}

/** Reads the mutants file, and its digest. */
async function readMutants(path: string, env: Record<string, string>) {
  const full = expandHome(path, env);
  if (!full.startsWith("/")) {
    throw new Error("mutantsFile must be a full path or start with ~/");
  }
  if (!await isFile(full)) throw new Error(`There is no file ${path}`);
  if ((await Deno.stat(full)).size > LARGEST_FILE) {
    throw new Error("The mutants file is larger than 5 MB");
  }
  const bytes = await Deno.readFile(full);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return {
    mutants: parseMutants(new TextDecoder().decode(bytes)),
    sha256: new Uint8Array(digest).toHex(),
  };
}

/**
 * Runs `body` and removes the scratch folder, whatever happens; when swamp
 * stops the run, or the process is told to end, it cleans up first.
 */
async function cleaningUp<T>(
  folder: string,
  commands: Commands,
  signal: AbortSignal | undefined,
  body: () => Promise<T>,
): Promise<{ value: T; cleanupError: string }> {
  const stop = () => commands.stop();
  signal?.addEventListener("abort", stop);
  if (signal?.aborted) stop();
  const names: Deno.Signal[] = ["SIGINT", "SIGTERM"];
  const handlers = names.map((name) => {
    const handler = () => {
      stop();
      // If it can't, a later run sweeps it.
      removeTree(folder);
      Deno.removeSignalListener(name, handler);
      Deno.kill(Deno.pid, name);
    };
    Deno.addSignalListener(name, handler);
    return { name, handler };
  });
  let removed = true;
  let value: T;
  try {
    value = await body();
  } finally {
    commands.stop();
    signal?.removeEventListener("abort", stop);
    for (const h of handlers) Deno.removeSignalListener(h.name, h.handler);
    removed = removeTree(folder);
  }
  return {
    value,
    cleanupError: removed ? "" : `Could not remove the copy: ${folder}`,
  };
}

/** Checks one repository's tests against a file of mutants. */
export async function check(
  inputs: Inputs,
  passEnv: string,
  machine: Machine,
  signal?: AbortSignal,
): Promise<RunItem> {
  const { env } = machine;
  const startedAt = new Date().toISOString();
  const seconds = inputs.timeoutSeconds;
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) {
    throw new Error("timeoutSeconds must be a whole number from 1 to 3600");
  }
  if (inputs.testCommand.trim() === "") throw new Error("testCommand is empty");
  const passed = passedNames(passEnv);
  const hide = hider(env, passed);
  const { mutants, sha256 } = await readMutants(inputs.mutantsFile, env);

  const named = expandHome(inputs.repository, env);
  if (!named.startsWith("/")) {
    throw new Error("repository must be a full path or start with ~/");
  }
  const dir = await Deno.realPath(named).catch(() => {
    throw new Error(`There is no folder ${inputs.repository}`);
  });
  const looking = new Commands(dir);
  const git = new Git(looking, dir, env);
  const repository = await findRepository(git, dir);
  const commit = await findCommit(git, inputs.commit);
  const before = await repositoryState(git);

  const folder = await makeScratch(machine.tempDir, repository.places);
  const commands = new Commands(folder);
  const { value, cleanupError } = await cleaningUp(
    folder,
    commands,
    signal,
    async () => {
      const tree = `${folder}/tree`;
      const saved = `${folder}/saved`;
      await copyCommit(
        new Git(commands, dir, env),
        commit,
        tree,
        `${folder}/index`,
      );
      const originals = new Map<string, Committed>();
      for (const m of mutants) {
        if (!originals.has(m.file)) {
          originals.set(m.file, readCommitted(tree, m.file, m.name));
        }
      }
      const typeCheck = await typeCheckCommand(
        inputs.typeCheckCommand,
        tree,
        mutants.map((m) => m.file),
      );
      const checker = new Checker(
        commands,
        folder,
        tree,
        { ...commandEnvironment(env, passed), PATH: await pathWithDeno(env) },
        hide,
        seconds,
      );

      if (typeCheck !== "") {
        const types = await checker.command(typeCheck);
        if (types.timedOut || types.code !== 0) {
          throw new Error(
            `The type check (${hide(typeCheck)}) ${
              types.timedOut ? "passed its time limit" : "did not pass"
            } on the unchanged commit, so no mutant was tried. Give another typeCheckCommand, or none to skip it. The end of the output:\n${
              tail(types)
            }`,
          );
        }
      }
      await checker.mustPass(inputs.testCommand, false);
      Deno.renameSync(tree, saved);
      const builtAt = Date.now();
      // The tests may only pass where they haven't run before.
      await copyTree(commands, saved, tree, env);
      await checker.mustPass(inputs.testCommand, true);

      const results: MutantResult[] = [];
      for (const mutant of mutants) {
        commands.check();
        const original = originals.get(mutant.file)!;
        const occurrences = original.text === null
          ? 0
          : original.text.split(mutant.find).length - 1;
        if (occurrences === 0) {
          results.push(entry(mutant, "no longer matches", {
            note: original.reason || "The text to find isn't in the file",
          }));
          continue;
        }
        await copyTree(commands, saved, tree, env);
        await laterSecond(builtAt, commands);
        results.push(
          await tryMutant(
            mutant,
            original,
            occurrences,
            checker,
            typeCheck,
            inputs.testCommand,
          ),
        );
      }
      return { typeCheck, results };
    },
  );

  const run: Omit<RunItem, "text"> = everyText({
    repository: repository.name,
    path: repository.path,
    shownPath: shortenHome(repository.path, env),
    commit,
    startedAt,
    finishedAt: new Date().toISOString(),
    typeCheckCommand: value.typeCheck,
    mutantsSha256: sha256,
    counts: count(value.results),
    mutants: value.results,
    repositoryChanged: await repositoryState(git) !== before,
    cleanupError,
  }, hide);
  return { ...run, text: answerText(run) };
}
