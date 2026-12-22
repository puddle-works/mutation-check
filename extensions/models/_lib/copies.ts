/**
 * The scratch folder of one run: the commit's files, the saved copy each
 * mutant starts from, and the writing of a changed file, never outside it.
 *
 * @module
 */
import type { Commands } from "./process.ts";

const PREFIX = "puddleworks-mutation-check-";
const STALE_MS = 24 * 60 * 60 * 1000;
const COPY_LIMIT_MS = 10 * 60_000;

/** A new folder for one run, outside the given places. */
export async function makeScratch(
  tempDir: string,
  places: string[],
): Promise<string> {
  const temp = await Deno.realPath(tempDir);
  if (places.some((p) => temp === p || temp.startsWith(`${p}/`))) {
    throw new Error(
      `The temporary folder ${temp} is inside the repository; set TMPDIR to one outside it`,
    );
  }
  // Git takes a list split at ":" for where to stop looking for a repository.
  if (temp.includes(":")) {
    throw new Error(
      `The temporary folder ${temp} has ":" in its path; set TMPDIR to one without`,
    );
  }
  sweep(temp);
  return await Deno.makeTempDir({ dir: temp, prefix: PREFIX });
}

/** Deletes what a killed run left behind more than a day ago. */
function sweep(temp: string) {
  try {
    for (const e of Deno.readDirSync(temp)) {
      if (!e.isDirectory || !e.name.startsWith(PREFIX)) continue;
      const path = `${temp}/${e.name}`;
      const { mtime } = Deno.lstatSync(path);
      if (mtime && Date.now() - mtime.getTime() > STALE_MS) removeTree(path);
    }
  } catch {
    // Leftovers never stop a run.
  }
}

/**
 * Deletes a folder with all in it, also where a test left folders read-only.
 * Links are deleted, not followed. False when something is left.
 */
export function removeTree(path: string): boolean {
  const remove = () => {
    try {
      Deno.removeSync(path, { recursive: true });
      return true;
    } catch (e) {
      return e instanceof Deno.errors.NotFound;
    }
  };
  if (remove()) return true;
  try {
    openFolders(path);
  } catch {
    // Removing it below tells whether that mattered.
  }
  return remove();
}

/** Makes a folder and those in it writable, so that they can be emptied. */
function openFolders(folder: string) {
  Deno.chmodSync(folder, 0o700);
  for (const e of Deno.readDirSync(folder)) {
    if (e.isDirectory) openFolders(`${folder}/${e.name}`);
  }
}

/**
 * Copies a folder with the system's own cp: links stay links, times and modes
 * are kept, and blocks are shared where the disk can.
 */
export async function copyTree(
  commands: Commands,
  from: string,
  to: string,
  env: Record<string, string>,
): Promise<void> {
  const ways = Deno.build.os === "darwin"
    ? [["-cRp"], ["-Rp"]]
    : [["-a", "--reflink=auto"], ["-a"], ["-Rp"]];
  let why = "";
  for (const way of ways) {
    if (!removeTree(to)) throw new Error(`Could not remove ${to}`);
    const ended = await commands.run("cp", [...way, from, to], {
      cwd: "/",
      env,
      limitMs: COPY_LIMIT_MS,
    });
    if (ended.timedOut) throw new Error("Making a copy took over 10 minutes");
    if (ended.code === 0) return;
    why = ended.stderr.trim().slice(0, 300);
  }
  throw new Error(`Could not make a copy for a mutant: ${why}`);
}

/** A file as committed: its text, or null when it is missing or not text. */
export interface Committed {
  text: string | null;
  /** Why there is no text. */
  reason: string;
  mode: number;
  mtime: Date;
}

/** Throws when the file is, or lies behind, a link in the copy. */
function refuseLinks(tree: string, file: string, say: string) {
  let path = tree;
  for (const part of file.split("/")) {
    path += `/${part}`;
    let info: Deno.FileInfo;
    try {
      info = Deno.lstatSync(path);
    } catch (e) {
      if (
        e instanceof Deno.errors.NotFound ||
        e instanceof Deno.errors.NotADirectory
      ) return;
      throw e;
    }
    if (info.isSymlink) throw new Error(say);
  }
}

/** Reads a mutant's file from the copy just made of the commit. */
export function readCommitted(
  tree: string,
  file: string,
  mutant: string,
): Committed {
  refuseLinks(
    tree,
    file,
    `Mutant "${mutant}": ${file} is a link in the commit, or lies behind one; name the real file`,
  );
  const none = { text: null, mode: 0, mtime: new Date(0) };
  let info: Deno.FileInfo;
  try {
    info = Deno.lstatSync(`${tree}/${file}`);
  } catch {
    return { ...none, reason: "The file isn't in the commit" };
  }
  if (!info.isFile) return { ...none, reason: "It isn't a file in the commit" };
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
      .decode(Deno.readFileSync(`${tree}/${file}`));
  } catch {
    return { ...none, reason: "The file isn't plain text" };
  }
  if (text.includes("\0")) {
    return { ...none, reason: "The file isn't plain text" };
  }
  return {
    text,
    reason: "",
    mode: info.mode ?? 0o644,
    mtime: info.mtime ?? new Date(),
  };
}

/**
 * Writes a changed file into the copy as a new file, so that nothing it was
 * linked to changes. It is dated now, or 2 seconds after the original if that
 * is later, for tools that compare times.
 */
export function writeChanged(
  tree: string,
  file: string,
  text: string,
  original: Committed,
  mutant: string,
) {
  refuseLinks(
    tree,
    file,
    `Mutant "${mutant}": the tests turned ${file}, or a folder it is in, into a link, so it can't be changed safely`,
  );
  const path = `${tree}/${file}`;
  Deno.mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  if (!removeTree(path)) {
    throw new Error(`Could not replace ${file} in the copy`);
  }
  Deno.writeTextFileSync(path, text, { createNew: true });
  Deno.chmodSync(path, original.mode & 0o777);
  const when = new Date(Math.max(Date.now(), original.mtime.getTime() + 2000));
  Deno.utimeSync(path, when, when);
}
