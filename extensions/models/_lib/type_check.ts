/**
 * Which command type-checks the copy, when the person gives none.
 *
 * @module
 */
import { parse } from "jsr:@std/jsonc@1.0.2";

/** One `deno check` and nothing else: no second command, no shell syntax. */
const PLAIN = /^deno check(?: +[\w@.,:=/*+-]+)*$/;

/** Whether the project's own check task is one plain `deno check`. */
function hasPlainTask(config: string): boolean {
  let tasks: unknown;
  try {
    tasks = (parse(config) as { tasks?: unknown } | null)?.tasks;
  } catch {
    return false;
  }
  const task = (tasks as Record<string, unknown> | undefined)?.check;
  if (typeof task === "string") return PLAIN.test(task.trim());
  if (task === null || typeof task !== "object") return false;
  const { command, dependencies } = task as Record<string, unknown>;
  return typeof command === "string" && PLAIN.test(command.trim()) &&
    (!Array.isArray(dependencies) || dependencies.length === 0);
}

/** The type check command for a copy; empty when nothing is to be checked. */
export async function typeCheckCommand(
  given: string,
  tree: string,
  files: string[],
): Promise<string> {
  const command = given.trim();
  if (command === "none") return "";
  if (command !== "") return command;
  for (const name of ["deno.json", "deno.jsonc"]) {
    const config = await Deno.readTextFile(`${tree}/${name}`).catch(() => null);
    if (config !== null) {
      return hasPlainTask(config) ? "deno task check" : "deno check";
    }
  }
  if (files.some((f) => /\.[cm]?tsx?$/.test(f))) {
    throw new Error(
      "These mutants change TypeScript, and the commit has no deno.json. Give typeCheckCommand, such as npx tsc --noEmit, or none to skip the type check",
    );
  }
  return "";
}
