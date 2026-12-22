// Copied verbatim from @puddleworks/test-proves-change
// (https://swamp-club.com/extensions/@puddleworks/test-proves-change) at commit e0b5453161f69a467e400f0ba13b323478861a86, file
// extensions/models/test_output.ts. sha256 of everything below this header:
// f5d85a51d455916c657bafdb34515bf3b4ca0e2fd9fed00460b85163a6649bd1
// Do not edit it here: change it in test-proves-change, then copy it again and
// record the new hash in _lib/test_output_test.ts, which fails
// otherwise.
// ---- end of copy header ----
/**
 * Reading a test run's output: Jest or Vitest JSON, Deno, Node's TAP or spec
 * reporter, or pytest, falling back to the exit code for anything else.
 *
 * Shared by @puddleworks/test-proves-change and @puddleworks/flaky-test-finder
 * so both read a run the same way. This file has no imports; flaky-test-finder
 * carries a verbatim copy of it, checked against a recorded hash. Change it
 * here first, then copy it there (see docs/adr/0010).
 *
 * @module
 */

/** How one test ended in one run. */
export type Outcome = "passed" | "failed" | "skipped";

/** Which reader understood a run's output; `exit-code` means none did. */
export type Format =
  | "deno"
  | "node-spec"
  | "node-tap"
  | "jest-json"
  | "pytest"
  | "exit-code";

/** One test as a runner reported it. */
export interface TestResult {
  file?: string;
  name: string;
  /** The test's own name, as written in its source file. */
  leaf: string;
  /** The titles of the describe blocks or classes it sits in, outermost first. */
  scope?: string[];
  outcome: Outcome;
}

/** What one run's output says. */
export interface Parsed {
  format: Format;
  passed: number | null;
  failed: number | null;
  results: TestResult[];
}

/** Terminal colour codes, which runners add to their output. */
export const ANSI = new RegExp(
  String.fromCharCode(27) + "\\[[0-9;]*[A-Za-z]",
  "g",
);

function count(text: string, pattern: RegExp): number | null {
  const m = text.match(pattern);
  return m ? Number(m[1]) : null;
}

function tally(results: TestResult[], outcome: Outcome): number {
  return results.filter((r) => r.outcome === outcome).length;
}

function relative(path: string, copyDir: string): string {
  const p = path.replace(/^file:\/\//, "");
  return p.startsWith(copyDir + "/") ? p.slice(copyDir.length + 1) : p;
}

function jestReport(json: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(json);
    return parsed && Array.isArray(parsed.testResults) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Finds Jest or Vitest's JSON report. Only lines naming "testResults" are
 * tried, each on its own and then once from the last of them to the end, so
 * a run that logs many JSON lines is still read in linear time.
 */
function jestJson(stdout: string): Record<string, unknown> | undefined {
  const lines = stdout.split("\n");
  const found: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('"testResults"')) found.push(i);
  }
  if (found.length === 0) return undefined;
  for (const i of found.toReversed()) {
    const report = jestReport(lines[i]);
    if (report) return report;
  }
  return jestReport(lines.slice(found.at(-1)).join("\n"));
}

function parseJest(report: Record<string, unknown>, copyDir: string): Parsed {
  const results: TestResult[] = [];
  for (const file of report.testResults as Array<Record<string, unknown>>) {
    const path = typeof file.name === "string"
      ? relative(file.name, copyDir)
      : undefined;
    const tests = Array.isArray(file.assertionResults)
      ? file.assertionResults
      : [];
    for (const t of tests as Array<Record<string, unknown>>) {
      const leaf = String(t.title ?? t.fullName ?? "");
      const scope = Array.isArray(t.ancestorTitles)
        ? t.ancestorTitles.map(String)
        : [];
      results.push({
        ...(path ? { file: path } : {}),
        name: String(t.fullName ?? leaf),
        leaf,
        ...(scope.length > 0 ? { scope } : {}),
        outcome: t.status === "passed"
          ? "passed"
          : t.status === "failed"
          ? "failed"
          : "skipped",
      });
    }
  }
  const num = (k: string) =>
    typeof report[k] === "number" ? report[k] as number : null;
  return {
    format: "jest-json",
    passed: num("numPassedTests") ?? tally(results, "passed"),
    failed: num("numFailedTests") ?? tally(results, "failed"),
    results,
  };
}

function parseDeno(text: string): Parsed {
  const results: TestResult[] = [];
  let file: string | undefined;
  for (const line of text.split("\n")) {
    const header = line.match(/^running \d+ tests? from (.+)$/);
    if (header) {
      file = header[1].trim().replace(/^\.\//, "");
      continue;
    }
    if (line.startsWith("ERRORS") || line.startsWith("FAILURES")) break;
    const m = line.match(/^(\S.*?) \.\.\. (ok|FAILED|ignored)\b/);
    if (!m) continue;
    results.push({
      ...(file ? { file } : {}),
      name: m[1],
      leaf: m[1],
      outcome: m[2] === "ok"
        ? "passed"
        : m[2] === "FAILED"
        ? "failed"
        : "skipped",
    });
  }
  return {
    format: "deno",
    passed: count(text, /\| (\d+) passed/) ?? tally(results, "passed"),
    failed: count(text, /\| (\d+) failed/) ?? tally(results, "failed"),
    results,
  };
}

/**
 * Node prints a describe block or a test with subtests after its children,
 * indented less than them: an entry right after a deeper one is a parent and
 * is left out.
 */
function isParent(indent: number, previous: number | undefined): boolean {
  return previous !== undefined && previous > indent;
}

function parseNodeTap(text: string): Parsed {
  const results: TestResult[] = [];
  let previous: number | undefined;
  for (const line of text.split("\n")) {
    const m = line.match(
      /^(\s*)(not ok|ok) \d+ - (.+?)(?: # (SKIP|TODO)\b.*)?$/,
    );
    if (!m) continue;
    const parent = isParent(m[1].length, previous);
    previous = m[1].length;
    if (parent) continue;
    results.push({
      name: m[3],
      leaf: m[3],
      outcome: m[4] ? "skipped" : m[2] === "ok" ? "passed" : "failed",
    });
  }
  return {
    format: "node-tap",
    passed: count(text, /^# pass (\d+)/m) ?? tally(results, "passed"),
    failed: count(text, /^# fail (\d+)/m) ?? tally(results, "failed"),
    results,
  };
}

function parseNodeSpec(text: string): Parsed {
  const results: TestResult[] = [];
  let previous: number | undefined;
  for (const line of text.split("\n")) {
    if (/^✖ failing tests:/.test(line)) break;
    const m = line.match(
      /^(\s*)([✔✖﹣]) (.+?) \([\d.]+m?s\)(?: # (SKIP|TODO)\b.*)?$/,
    );
    if (!m) continue;
    const parent = isParent(m[1].length, previous);
    previous = m[1].length;
    if (parent) continue;
    results.push({
      name: m[3],
      leaf: m[3],
      outcome: m[4] || m[2] === "﹣"
        ? "skipped"
        : m[2] === "✔"
        ? "passed"
        : "failed",
    });
  }
  return {
    format: "node-spec",
    passed: count(text, /^ℹ pass (\d+)/m) ?? tally(results, "passed"),
    failed: count(text, /^ℹ fail (\d+)/m) ?? tally(results, "failed"),
    results,
  };
}

const PYTEST_OUTCOME: Record<string, Outcome> = {
  PASSED: "passed",
  XPASS: "passed",
  FAILED: "failed",
  ERROR: "failed",
  SKIPPED: "skipped",
  XFAIL: "skipped",
};

function parsePytest(text: string): Parsed | undefined {
  const results: TestResult[] = [];
  const seen = new Map<string, TestResult>();
  const add = (id: string, word: string) => {
    const earlier = seen.get(id);
    if (earlier) {
      // A test that passed and then failed in teardown (PASSED, then ERROR)
      // failed.
      if (PYTEST_OUTCOME[word] === "failed") earlier.outcome = "failed";
      return;
    }
    // Parameters, in brackets, may hold anything, "::" and spaces included.
    const bracket = id.indexOf("[");
    const [file, ...rest] = (bracket < 0 ? id : id.slice(0, bracket))
      .split("::");
    const result: TestResult = {
      file,
      name: id.slice(file.length + 2),
      leaf: rest.at(-1) ?? "",
      ...(rest.length > 1 ? { scope: rest.slice(0, -1) } : {}),
      outcome: PYTEST_OUTCOME[word],
    };
    seen.set(id, result);
    results.push(result);
  };
  const words = "PASSED|FAILED|ERROR|SKIPPED|XFAIL|XPASS";
  // The progress field: `[ 50%]`, `[1/5]` (console_output_style = count), a
  // time such as `213.0us` (times), or nothing (classic).
  const progress =
    `(?:\\[[ \\d]+(?:%|/ ?\\d+ ?)\\]|\\d[\\d.]*(?:us|ms|s)|\\d+[hm] \\d+[ms])`;
  const verboseLine = new RegExp(
    `^(\\S+?::.+?) (${words})(?: \\(.*\\))?(?: +${progress})?$`,
  );
  // pytest 9 runs unittest `subTest` itself: the test prints PASSED, and each
  // failed subtest adds `SUBFAILED(i=0) file::test` or `SUBFAILED[msg] …`.
  // pytest 8's pytest-subtests plugin prints `[msg] (i=0) SUBFAIL file::test`.
  const subFailed =
    `SUBFAILED(?:\\[.*?\\])?(?: ?\\(.*?\\))?|(?:\\[.*?\\] )?(?:\\(.*?\\) )?SUBFAIL`;
  // pytest-xdist (`-n`) prints `[gw0] [ 50%] PASSED file::test` instead, and
  // leaves the progress field out with `-s`.
  const summaryLine = new RegExp(
    `^(?:\\[gw\\d+\\] (?:${progress} )?)?(${words}|${subFailed}) (\\S+?::.+?)(?: - .*)?$`,
  );
  for (const line of text.split("\n")) {
    const trimmed = line.trimEnd();
    const verbose = trimmed.match(verboseLine);
    if (verbose) {
      add(verbose[1], verbose[2]);
      continue;
    }
    const summary = trimmed.match(summaryLine);
    if (summary) {
      add(
        summary[2],
        summary[1].includes("SUBFAIL") ? "FAILED" : summary[1],
      );
    }
  }
  if (results.length === 0) return undefined;
  const totals = text.match(
    /^=+ (.*\d+ (?:passed|failed|error).*) in [\d.]+s/m,
  );
  const of = (word: string) =>
    totals
      ? Number(totals[1].match(new RegExp(`(\\d+) ${word}`))?.[1] ?? 0)
      : null;
  return {
    format: "pytest",
    passed: totals ? of("passed") : tally(results, "passed"),
    failed: totals
      ? (of("failed") ?? 0) + (of("errors?") ?? 0)
      : tally(results, "failed"),
    results,
  };
}

/**
 * Reads a test run's output: Jest or Vitest JSON on stdout, Deno, Node's
 * TAP or spec reporter, or pytest; anything else falls back to the exit code.
 */
export function parseTestOutput(
  stdout: string,
  stderr: string,
  copyDir: string,
): Parsed {
  const out = stdout.replace(ANSI, "");
  const text = `${out}\n${stderr.replace(ANSI, "")}`;
  const json = jestJson(out);
  if (json) return parseJest(json, copyDir);
  if (/^running \d+ tests? from /m.test(text)) return parseDeno(text);
  if (/^TAP version \d+/m.test(text)) return parseNodeTap(text);
  const pytest = parsePytest(text);
  if (pytest) return pytest;
  if (/^ℹ (tests|pass) \d+/m.test(text)) return parseNodeSpec(text);
  return { format: "exit-code", passed: null, failed: null, results: [] };
}
