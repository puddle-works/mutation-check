/**
 * What the test and type check commands may see of the environment, and how
 * the values a person lets through are kept out of what is stored.
 *
 * @module
 */
import { ANSI } from "./test_output.ts";

/** Passed on whenever they are set; LC_* too. */
const BASIC = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "TZ",
  "DENO_DIR",
];
/** Values shorter than this aren't hidden: they would match by chance. */
const SHORTEST_HIDDEN = 6;

/** The names in the passEnv setting. */
export function passedNames(setting: string): string[] {
  const names = setting.split(",").map((n) => n.trim()).filter((n) => n !== "");
  for (const name of names) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      throw new Error(
        `passEnv must be names of environment variables separated by commas; "${name}" isn't one`,
      );
    }
    if (/^(GIT_.*|TMPDIR|CI)$/.test(name)) {
      throw new Error(
        `passEnv can't name ${name}: the run sets it, or it could point git at your repository`,
      );
    }
  }
  return [...new Set(names)];
}

/** The environment for the commands, but for what the run itself sets. */
export function commandEnvironment(
  env: Record<string, string>,
  passed: string[],
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) =>
      BASIC.includes(name) || name.startsWith("LC_") || passed.includes(name)
    ),
  );
}

/** Replaces the passed variables' values by their names, and drops colours. */
export function hider(
  env: Record<string, string>,
  passed: string[],
): (text: string) => string {
  const values = passed
    .map((name) => ({ name, value: env[name] ?? "" }))
    .filter(({ value }) => value.length >= SHORTEST_HIDDEN)
    .sort((a, b) => b.value.length - a.value.length);
  return (text) => {
    let hidden = text.replace(ANSI, "");
    for (const { name, value } of values) {
      hidden = hidden.replaceAll(value, () => `[${name}]`);
    }
    return hidden;
  };
}

/** The same value with `change` applied to every text in it. */
export function everyText<T>(value: T, change: (text: string) => string): T {
  if (typeof value === "string") return change(value) as T;
  if (Array.isArray(value)) {
    return value.map((v) => everyText(v, change)) as T;
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, everyText(v, change)]),
    ) as T;
  }
  return value;
}
