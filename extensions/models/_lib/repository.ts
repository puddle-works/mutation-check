/**
 * Finds a repository and a commit, and copies the commit's files out of it.
 * Nothing here writes to the repository.
 *
 * @module
 */
import type { Commands } from "./process.ts";

const GIT_LIMIT_MS = 10 * 60_000;

/** A repository, and what it is called. */
export interface Repository {
  /** The top folder of its checkout, or the folder of a bare one. */
  path: string;
  /** Its folder's name; a linked worktree has its main checkout's. */
  name: string;
  /** Folders a temporary copy must not be in. */
  places: string[];
}

/** The path with a leading `~` replaced by the home folder. */
export function expandHome(path: string, env: Record<string, string>): string {
  if (path !== "~" && !path.startsWith("~/")) return path;
  if (!env.HOME) throw new Error("HOME is not set, so ~ can't be used");
  return env.HOME + path.slice(1);
}

/** The path with the home folder written as `~`. */
export function shortenHome(path: string, env: Record<string, string>): string {
  const home = env.HOME?.replace(/\/+$/, "");
  if (!home) return path;
  if (path === home) return "~";
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/** Git on one repository, changing nothing in it and fetching nothing. */
export class Git {
  readonly #env: Record<string, string>;

  constructor(
    private readonly commands: Commands,
    private readonly dir: string,
    env: Record<string, string>,
  ) {
    this.#env = {
      // Git's own variables could point it at another repository.
      ...Object.fromEntries(
        Object.entries(env).filter(([k]) => !k.startsWith("GIT_")),
      ),
      LC_ALL: "C",
      GIT_TERMINAL_PROMPT: "0",
      GIT_NO_LAZY_FETCH: "1",
      GIT_ALLOW_PROTOCOL: "none",
      GIT_NO_REPLACE_OBJECTS: "1",
    };
  }

  /** What a git command printed, or null when it failed. */
  async ask(
    args: string[],
    env: Record<string, string> = {},
  ): Promise<string | null> {
    return await this.must(args, env).catch(() => null);
  }

  /** What a git command printed; an error when it failed. */
  async must(
    args: string[],
    env: Record<string, string> = {},
  ): Promise<string> {
    const ended = await this.commands.run("git", [
      "--no-optional-locks",
      "--literal-pathspecs",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.hooksPath=/dev/null",
      ...args,
    ], {
      cwd: this.dir,
      env: { ...this.#env, ...env },
      limitMs: GIT_LIMIT_MS,
    });
    if (ended.timedOut) throw new Error("git took too long");
    if (ended.code !== 0) {
      throw new Error(`git failed: ${ended.stderr.trim().slice(0, 300)}`);
    }
    return ended.stdout;
  }
}

const lastPart = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The repository at a folder that is its top one. */
export async function findRepository(
  git: Git,
  dir: string,
): Promise<Repository> {
  const line = async (...args: string[]) =>
    (await git.ask(["rev-parse", ...args]))?.replace(/\n$/, "") ?? null;
  const gitDir = await line("--absolute-git-dir");
  if (gitDir === null) throw new Error(`${dir} is not a git repository`);
  const common = await line("--path-format=absolute", "--git-common-dir") ??
    gitDir;
  const top = await line("--show-toplevel");
  if (top === null) {
    if (await Deno.realPath(gitDir) !== dir) {
      throw new Error(`${dir} is inside a git folder; name the repository`);
    }
    return {
      path: dir,
      name: lastPart(dir).replace(/\.git$/, ""),
      places: [dir],
    };
  }
  const path = await Deno.realPath(top);
  if (path !== dir) {
    throw new Error(`${dir} is a folder inside the repository ${path}`);
  }
  const main = common === gitDir
    ? path
    : lastPart(common) === ".git"
    ? common.slice(0, -"/.git".length)
    : common.replace(/\.git$/, "");
  return {
    path,
    name: lastPart(main),
    places: [path, await Deno.realPath(gitDir), await Deno.realPath(common)],
  };
}

/** The full SHA of a commit, all of whose files are in the repository. */
export async function findCommit(git: Git, ref: string): Promise<string> {
  const none = new Error(`"${ref}" is not a commit in this repository`);
  if (ref === "" || ref.startsWith("-")) throw none;
  // Before the commit is read: that would fetch one a partial clone lacks.
  const listed = await git.ask([
    "rev-list",
    "--no-walk",
    "--objects",
    "--missing=print",
    ref,
    "--",
  ]);
  if (listed === null) throw none;
  if (/^\?/m.test(listed)) {
    throw new Error(
      `Not all files of "${ref}" are in the repository (a partial clone), and fetching them would change it. Check the commit out once, or use a full clone`,
    );
  }
  const sha = await git.ask([
    "rev-parse",
    "--verify",
    "--quiet",
    `${ref}^{commit}`,
  ]);
  if (sha === null) throw none;
  return sha.trim();
}

/**
 * Settings that switch off the repository's filters, which are commands of its
 * own: git would run them to copy a file, and to compare one for its status.
 */
async function withoutFilters(git: Git): Promise<Record<string, string>> {
  const filters = new Set(["lfs"]);
  const listed = await git.ask([
    "config",
    "-z",
    "--name-only",
    "--get-regexp",
    "^filter\\..+\\.(clean|smudge|process)$",
  ]);
  for (const key of (listed ?? "").split("\0")) {
    if (key) filters.add(key.slice("filter.".length, key.lastIndexOf(".")));
  }
  const off = [...filters].flatMap((name) => [
    [`filter.${name}.clean`, ""],
    [`filter.${name}.smudge`, ""],
    [`filter.${name}.process`, ""],
    [`filter.${name}.required`, "false"],
  ]);
  const env: Record<string, string> = { GIT_CONFIG_COUNT: String(off.length) };
  off.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  return env;
}

/** What must be the same after a run: the commit, the branch and the status. */
export async function repositoryState(git: Git): Promise<string> {
  return JSON.stringify([
    await git.ask(["rev-parse", "--verify", "-q", "HEAD"]),
    await git.ask(["symbolic-ref", "-q", "HEAD"]),
    await git.ask(
      ["status", "--porcelain=v1", "-z", "--untracked-files=all"],
      await withoutFilters(git),
    ),
  ]);
}

/** Copies a commit's files into `dir` as committed, with an index of its own. */
export async function copyCommit(
  git: Git,
  sha: string,
  dir: string,
  index: string,
): Promise<void> {
  await Deno.mkdir(dir);
  const env = {
    ...await withoutFilters(git),
    GIT_INDEX_FILE: index,
    GIT_LFS_SKIP_SMUDGE: "1",
  };
  await git.must(["read-tree", sha], env);
  await git.must([`--work-tree=${dir}`, "checkout-index", "-a", "-f"], env);
}
