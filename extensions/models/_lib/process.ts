/**
 * Runs commands, each in a process group of its own, so that a time limit or
 * a stop ends everything a command started.
 *
 * @module
 */

/** How a command ended. */
export interface Ended {
  /** The exit code. */
  code: number;
  /** What it printed. */
  stdout: string;
  /** What it printed to stderr. */
  stderr: string;
  /** Whether it was stopped at its time limit. */
  timedOut: boolean;
}

/** What a command is given. */
export interface CommandOptions {
  cwd: string;
  env: Record<string, string>;
  limitMs: number;
}

/** What is kept of each end of a stream: test names come first, totals last. */
const KEEP = 10 * 1024 * 1024;
/** How long to wait for a stream that something else still holds open. */
const GRACE_MS = 2_000;

/** Collects a stream, keeping its start and its end when it is very long. */
function collect(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const head: Uint8Array[] = [];
  let tail: Uint8Array[] = [];
  let headSize = 0;
  let tailSize = 0;
  const done = (async () => {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return;
      if (headSize < KEEP) {
        head.push(value);
        headSize += value.length;
        continue;
      }
      tail.push(value);
      tailSize += value.length;
      while (tailSize - tail[0].length > KEEP) {
        tailSize -= tail[0].length;
        tail = tail.slice(1);
      }
    }
  })().catch(() => {});
  return {
    done,
    stop: () => reader.cancel().catch(() => {}),
    text: async () => await new Blob([...head, ...tail] as BlobPart[]).text(),
  };
}

/**
 * Processes whose working folder is `folder` or inside it, on Linux. `find`
 * reads /proc, because Deno may not without every permission.
 */
async function working(folder: string): Promise<number[]> {
  const pattern = folder.replace(/[\\*?[]/g, "\\$&");
  const names = ["-lname", pattern, "-o", "-lname", `${pattern}/*`];
  const depth = ["-mindepth", "2", "-maxdepth", "2", "-name", "cwd"];
  // swamp-quality-ignore deno-command: a fixed find on /proc, with its arguments as a list and no shell
  const out = await new Deno.Command("find", {
    args: ["/proc", ...depth, "(", ...names, ")"],
    cwd: "/",
    stdin: "null",
    stdout: "piped",
    stderr: "null",
  }).output();
  return [
    ...new TextDecoder().decode(out.stdout).matchAll(/^\/proc\/(\d+)\/cwd$/gm),
  ].map((m) => Number(m[1])).filter((pid) => pid !== Deno.pid);
}

/** The commands of one run. */
export class Commands {
  #groups = new Set<number>();
  #stopped = false;

  /** `folder` holds all the run's copies. */
  constructor(private readonly folder: string) {}

  /** Ends every command still running, and lets none start. */
  stop() {
    this.#stopped = true;
    for (const pid of this.#groups) this.#kill(pid);
  }

  /** Throws once the run has been stopped. */
  check() {
    if (this.#stopped) throw new Error("The run was stopped");
  }

  #kill(pid: number) {
    try {
      Deno.kill(-pid, "SIGKILL");
    } catch {
      // Nothing of the group is left.
    }
  }

  /**
   * Ends processes that left their group, such as a server a test started in
   * its own session. Only Linux tells where a process works.
   */
  async #endStrays() {
    if (Deno.build.os !== "linux") return;
    for (let pass = 0; pass < 10; pass++) {
      const pids = await working(this.folder).catch(() => []);
      if (pids.length === 0) return;
      for (const pid of pids) {
        try {
          Deno.kill(pid, "SIGKILL");
        } catch {
          // Already gone.
        }
      }
    }
  }

  /** Runs one command to its end or its time limit, whichever comes first. */
  async run(
    program: string,
    args: string[],
    options: CommandOptions,
  ): Promise<Ended> {
    this.check();
    // swamp-quality-ignore deno-command: running git, cp and the person's own test command is what this extension does
    const child = new Deno.Command(program, {
      args,
      cwd: options.cwd,
      env: options.env,
      clearEnv: true,
      detached: true,
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
    }).spawn();
    this.#groups.add(child.pid);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      this.#kill(child.pid);
    }, options.limitMs);
    const stdout = collect(child.stdout);
    const stderr = collect(child.stderr);
    try {
      const { code } = await child.status;
      clearTimeout(timer);
      // Whatever it left running goes too, and lets go of the streams.
      this.#kill(child.pid);
      await this.#endStrays();
      let grace: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.all([stdout.done, stderr.done]),
        new Promise((r) => grace = setTimeout(r, GRACE_MS)),
      ]);
      clearTimeout(grace);
      await Promise.all([stdout.stop(), stderr.stop()]);
      this.check();
      return {
        code,
        stdout: await stdout.text(),
        stderr: await stderr.text(),
        timedOut,
      };
    } finally {
      clearTimeout(timer);
      this.#groups.delete(child.pid);
    }
  }
}
