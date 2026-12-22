/**
 * Deno's own list of what failed, at the end of a test run. Unlike the lines
 * printed as tests run, it names each failing step with the tests around it,
 * and a test file that could not be loaded.
 *
 * @module
 */
import { ANSI } from "./test_output.ts";

/** The names under Deno's FAILURES heading, each once; none without one. */
export function denoFailures(output: string): string[] {
  const lines = output.replace(ANSI, "").split("\n");
  const start = lines.findLastIndex((l) => l.trim() === "FAILURES");
  if (start < 0) return [];
  const names = new Set<string>();
  for (const line of lines.slice(start + 1)) {
    if (/^(FAILED|ok) \|/.test(line)) break;
    if (line.trim() === "") continue;
    const place = line.lastIndexOf(" => ");
    names.add((place < 0 ? line : line.slice(0, place)).trim());
  }
  return [...names];
}
