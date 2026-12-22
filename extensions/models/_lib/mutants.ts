/**
 * Reads a file of named find-and-replace mutants. All of it is checked before
 * anything runs.
 *
 * @module
 */
import { parse } from "jsr:@std/yaml@1.0.10";

/** One named change to one file. */
export interface Mutant {
  name: string;
  /** From the repository's root, without "." parts. */
  file: string;
  /** Plain text, matched exactly. */
  find: string;
  replace: string;
}

const FIELDS = ["name", "file", "find", "replace"] as const;
const MOST = 500;

/** The path without "." parts; an error when it could leave the copy. */
function relativePath(file: string, who: string): string {
  if (file.startsWith("/") || file.startsWith("~")) {
    throw new Error(
      `${who}: file must be a path from the repository's root, not a full path`,
    );
  }
  const parts = file.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.includes("..")) {
    throw new Error(`${who}: file can't have a ".." part`);
  }
  if (parts.length === 0 || file.includes("\0")) {
    throw new Error(`${who}: file isn't the path of a file`);
  }
  return parts.join("/");
}

/** The mutants in a YAML or JSON text; an error naming the first bad one. */
export function parseMutants(text: string): Mutant[] {
  let list: unknown;
  try {
    // JSON is YAML too.
    list = parse(text);
  } catch (e) {
    throw new Error(
      `The mutants file is not valid YAML or JSON: ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
  }
  if (!Array.isArray(list)) {
    throw new Error(
      "The mutants file must be a list, each entry with name, file, find and replace",
    );
  }
  if (list.length === 0) throw new Error("The mutants file has no mutants");
  if (list.length > MOST) {
    throw new Error(
      `The mutants file has ${list.length} mutants; ${MOST} is the most one run takes`,
    );
  }
  const seen = new Set<string>();
  return list.map((entry, i) => {
    const place = `Mutant ${i + 1}`;
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`${place} must have name, file, find and replace`);
    }
    const fields = entry as Record<string, unknown>;
    const who = typeof fields.name === "string" && fields.name.trim() !== ""
      ? `${place} ("${fields.name.trim()}")`
      : place;
    for (const field of FIELDS) {
      if (typeof fields[field] !== "string") {
        throw new Error(
          `${who}: ${field} must be text${
            fields[field] === undefined
              ? ", and is missing"
              : "; put it in quotes"
          }`,
        );
      }
    }
    const unknown = Object.keys(fields).find((k) =>
      !(FIELDS as readonly string[]).includes(k)
    );
    if (unknown !== undefined) {
      throw new Error(`${who} has a field this doesn't know: ${unknown}`);
    }
    const { name, file, find, replace } = fields as Record<string, string>;
    const trimmed = name.trim();
    if (trimmed === "") throw new Error(`${place}: name is empty`);
    if (/[\r\n]/.test(trimmed)) {
      throw new Error(`${place}: name must be on one line`);
    }
    if (seen.has(trimmed)) {
      throw new Error(`${who}: the name is used twice`);
    }
    seen.add(trimmed);
    if (find === "") throw new Error(`${who}: find is empty`);
    if (find === replace) {
      throw new Error(`${who}: find and replace are the same`);
    }
    return { name: trimmed, file: relativePath(file, who), find, replace };
  });
}
