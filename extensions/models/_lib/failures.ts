/**
 * What a test run's output says about failures beyond the shared reader:
 * Deno's own list of what failed, which names each failing step with the tests
 * around it and a file that could not be loaded; and the closing line of a
 * runner whose other output was cut off.
 *
 * @module
 */
import { ANSI } from "./test_output.ts";

/** The names under every FAILURES heading of Deno's, each once. */
export function denoFailures(output: string): string[] {
  const names = new Set<string>();
  let listing = false;
  for (const line of output.replace(ANSI, "").split("\n")) {
    if (line.trim() === "FAILURES") listing = true;
    else if (/^(FAILED|ok) \|/.test(line)) listing = false;
    else if (listing && line.trim() !== "") {
      const place = line.lastIndexOf(" => ");
      names.add((place < 0 ? line : line.slice(0, place)).trim());
    }
  }
  return [...names];
}

/** How each runner closes a run in which something failed. */
const CLOSING = [
  // Deno
  /^FAILED \| \d+ passed/m,
  // pytest, with its rule or without (-q)
  /^(?:=+ )?(?:\d+ [a-z]+, )*[1-9]\d* (?:failed|errors?)(?:, \d+ [a-z]+(?: [a-z]+)*)* in [\d.]+s/m,
  // Node, TAP and spec
  /^(?:#|\u2139) fail [1-9]/m,
  // Jest and Vitest
  /^ *(?:Tests|Test Suites|Test Files):? +(?:\d+ [a-z]+(?:,| \|) )*[1-9]\d* failed/m,
  /"numFailedTestSuites":\s*[1-9]/,
];

/** Whether a runner's closing line says that something failed. */
export function saysFailed(output: string): boolean {
  const text = output.replace(ANSI, "");
  return CLOSING.some((line) => line.test(text));
}

/**
 * The output without what Deno's tests printed themselves, which Deno puts
 * between two lines of its own. A block that was cut off is left as it is.
 */
export function withoutPrinted(output: string): string {
  const kept: string[] = [];
  let printed: string[] = [];
  let depth = 0;
  for (const line of output.replace(ANSI, "").split("\n")) {
    if (/^-+ (?:[a-z-]+ )?output -+$/.test(line)) depth++;
    if (depth === 0) {
      kept.push(line);
      continue;
    }
    printed.push(line);
    if (/-- (?:[a-z-]+ )?output end --/.test(line) && --depth === 0) {
      printed = [];
    }
  }
  return [...kept, ...printed].join("\n");
}
