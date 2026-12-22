/**
 * Small git repositories for the tests, made in a temporary folder.
 *
 * @module
 */
import { check, type Inputs } from "./check.ts";
import type { MutantResult, RunItem } from "./types.ts";

/** One mutant as written in a mutants file. */
export interface Written {
  name: string;
  file: string;
  find: string;
  replace: string;
}

/** Runs a program and returns what it printed; an error when it fails. */
export async function sh(
  cwd: string,
  program: string,
  ...args: string[]
): Promise<string> {
  const out = await new Deno.Command(program, {
    args,
    cwd,
    stdout: "piped",
    stderr: "piped",
  }).output();
  const text = new TextDecoder().decode(out.stdout);
  if (!out.success) {
    throw new Error(`${program}: ${new TextDecoder().decode(out.stderr)}`);
  }
  return text;
}

/** A repository with one commit, a place for temporary copies, and a way to check it. */
export class Fixture implements AsyncDisposable {
  /** Where everything of this fixture is. */
  root = "";
  /** The repository. */
  repo = "";
  /** Where the check makes its copies. */
  temp = "";
  /** The environment the check starts from. */
  env: Record<string, string> = {};

  /** Makes a repository holding `files`, all committed. */
  static async make(
    files: Record<string, string>,
    name = "widgets",
  ): Promise<Fixture> {
    const f = new Fixture();
    f.root = await Deno.realPath(await Deno.makeTempDir());
    f.repo = `${f.root}/dev/${name}`;
    f.temp = `${f.root}/temp`;
    await Deno.mkdir(f.repo, { recursive: true });
    await Deno.mkdir(f.temp);
    await sh(f.repo, "git", "init", "-q", "-b", "main");
    await sh(f.repo, "git", "config", "user.name", "Test");
    await sh(f.repo, "git", "config", "user.email", "test@example.com");
    for (const [path, text] of Object.entries(files)) await f.write(path, text);
    await f.commit();
    const real = Deno.env.toObject();
    const deno = Deno.execPath();
    f.env = {
      HOME: real.HOME,
      PATH: `${deno.slice(0, deno.lastIndexOf("/"))}:${real.PATH}`,
      ...(real.DENO_DIR ? { DENO_DIR: real.DENO_DIR } : {}),
    };
    return f;
  }

  /** Writes one file in the repository. */
  async write(path: string, text: string) {
    const full = `${this.repo}/${path}`;
    await Deno.mkdir(full.slice(0, full.lastIndexOf("/")), { recursive: true });
    await Deno.writeTextFile(full, text);
  }

  /** Commits everything. */
  async commit() {
    await sh(this.repo, "git", "add", "-A");
    await sh(this.repo, "git", "commit", "-q", "--allow-empty", "-m", "x");
  }

  /** Checks the repository with these mutants. */
  async check(
    mutants: Written[] | string,
    inputs: Partial<Inputs> & { testCommand: string },
    options: { passEnv?: string; signal?: AbortSignal } = {},
  ): Promise<RunItem> {
    const mutantsFile = `${this.root}/mutants.yaml`;
    await Deno.writeTextFile(
      mutantsFile,
      typeof mutants === "string" ? mutants : JSON.stringify(mutants),
    );
    return await check(
      {
        repository: this.repo,
        mutantsFile,
        commit: "HEAD",
        typeCheckCommand: "",
        timeoutSeconds: 60,
        ...inputs,
      },
      options.passEnv ?? "",
      { env: this.env, tempDir: this.temp },
      options.signal,
    );
  }

  /** What is left where the check makes its copies. */
  left(): string[] {
    return [...Deno.readDirSync(this.temp)].map((e) => e.name);
  }

  /** A hash of every file under a folder, with links and modes, .git included. */
  async hash(dir = this.repo): Promise<string> {
    const lines: string[] = [];
    const walk = async (path: string) => {
      for (const e of [...Deno.readDirSync(path)]) {
        const full = `${path}/${e.name}`;
        const info = Deno.lstatSync(full);
        if (e.isDirectory) {
          lines.push(`${full} dir`);
          await walk(full);
        } else if (e.isSymlink) {
          lines.push(`${full} -> ${Deno.readLinkSync(full)}`);
        } else {
          const digest = await crypto.subtle.digest(
            "SHA-256",
            Deno.readFileSync(full),
          );
          lines.push(
            `${full} ${info.mode} ${info.mtime?.getTime()} ${
              new Uint8Array(digest).toHex()
            }`,
          );
        }
      }
    };
    await walk(dir);
    return lines.sort().join("\n");
  }

  async [Symbol.asyncDispose]() {
    await Deno.remove(this.root, { recursive: true });
  }
}

/** Whether a process still runs; one that ended but was not collected doesn't. */
export async function alive(pid: number): Promise<boolean> {
  const out = await new Deno.Command("ps", {
    args: ["-o", "stat=", "-p", String(pid)],
    stderr: "null",
  }).output();
  const state = new TextDecoder().decode(out.stdout).trim();
  return state !== "" && !state.startsWith("Z");
}

/** One mutant's entry, by name. */
export function named(item: RunItem, name: string): MutantResult {
  const found = item.mutants.find((m) => m.name === name);
  if (!found) throw new Error(`no entry for ${name}`);
  return found;
}
