# mutation-check

Break your code on purpose, in ways you name, and see which of your tests
notice.

## Why you would use it

A test that passes proves little until you have seen it fail. The usual way to
check is by hand: break the code, run the tests, put the file back, one change
at a time. That is slow, it is easy to leave a file broken, and nothing records
which test caught which mistake.

Give this extension a repository, a commit, the command that runs your tests
and a file of named changes (mutants). It tries each change in a temporary copy
of the commit and records, for each one:

- **caught**, with the names of the tests that failed, or **by timeout** when
  the change made the tests hang;
- **survived**: no test noticed. This is the list to act on;
- **no longer matches**: the text to change isn't in the file any more, so
  nothing was run for it;
- **does not type-check**: the compiler stops this mistake, so it says nothing
  about your tests.

Your checkout, its branches and its uncommitted work are not touched, and the
copy is deleted afterwards. No model is called.

## Install

```bash
swamp extension pull @puddleworks/mutation-check
swamp behavior create @puddleworks/mutation-check mutation-check-model
```

## Write the mutants

A YAML or JSON file, kept wherever you like:

```yaml
- name: a failed check no longer stops the run
  file: src/check.ts
  find: if (failed.length > 0) {
  replace: if (false) {
- name: the total leaves out tax
  file: src/total.ts
  find: "net + tax"
  replace: "net"
```

- `file` is the path from the repository's root.
- `find` is plain text, matched exactly, line breaks included. Every place that
  holds it is changed, and the record says how many there were.
- `replace` is what goes there. Use `""` to delete the text.

A file can hold up to 500 mutants. All of it is checked before anything runs.

## Run it

```bash
swamp workflow run @puddleworks/mutation-check \
  --input repository=~/dev/my-repo \
  --input testCommand="deno task test" \
  --input mutantsFile=~/dev/my-repo/mutants.yaml
```

| Input              | What it is                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------- |
| `repository`       | The local git repository, as a full path or starting with `~/`                                |
| `testCommand`      | The command that runs the tests, run with `sh -c` in the copy                                 |
| `mutantsFile`      | The mutants, as a full path or starting with `~/`                                             |
| `commit`           | Optional. A branch, tag or commit hash. Default `HEAD`; uncommitted work is not included      |
| `typeCheckCommand` | Optional. See below                                                                           |
| `timeoutSeconds`   | Optional. How long each test run or type check may take, from 1 to 3600. Default 300          |

Then ask for the latest run, with the repository's folder name or the last part
of it. With `@puddleworks/recipes` and puddlerouter installed, type:

> mutation check results for my-repo

Or run `swamp behavior run mutation-check-model latest --input repository=my-repo`.
Either answers like this:

```text
my-repo (~/dev/my-repo) at 1a2b3c4, checked 2026-12-22 21:10 UTC: 12 mutants
9 caught (1 by timeout), 2 survived, 1 no longer matches, 0 don't type-check
Survived:
- the total leaves out tax (src/total.ts)
- no default agent (src/agent.ts)
No longer match:
- old spelling (src/names.ts)
```

"capture" finds `puddleworks-capture`: the exact folder name comes first, then
the one checked repository whose name ends in "-capture". If several do, they
are listed. A run in a linked worktree is filed under its main checkout's name.
Two repositories with the same folder name share a record, and the newest run
answers; the path in the answer shows which one it was.

## How a run goes

1. The commit is copied into a temporary folder, without a `.git` folder. The
   repository's hooks and filters don't run, and nothing is fetched.
2. The type check and the tests run on the unchanged copy, and the tests once
   more in a second copy. If they don't pass, or no test ran, the run stops, says
   why, and stores nothing. Otherwise a broken suite would make every mutant look
   caught.
3. Each mutant gets a fresh copy as the first test run left it, so an installed
   `node_modules` is there and what another mutant's tests left behind isn't.

A run takes about as long as your type check and tests, times the number of
mutants plus two. Put any install step in the test command, such as
`[ -d node_modules ] || npm ci; npx vitest run --reporter=json`.

## Type check

- Give `typeCheckCommand` to use your own, such as `npx tsc --noEmit`, or
  `none` to skip it.
- Left empty, a commit with a `deno.json` or `deno.jsonc` uses `deno task check`
  if that task is one plain `deno check`, and `deno check` otherwise. A task that
  also lints isn't used: a lint error is not a type error.
- Without either file, mutants that change TypeScript need a command. Others are
  not type-checked, and the answer says so.

## Which tests are named

Test names are read from the output of Deno, Node's test runner (spec or TAP),
Jest and Vitest (`--json`, `--reporter=json`) and pytest (`-v` or `-rA`). With
anything else, a non-zero exit still counts as caught, and the record keeps the
end of the output instead of names.

A pipe hides the exit code: `deno test | tail` always exits with 0. A failure is
then seen only in the lines the pipe lets through, so leave pipes out.

## What the commands can see

The test and type check commands get only `PATH`, `HOME`, `USER`, `LOGNAME`,
`SHELL`, `LANG`, `LC_*`, `TZ` and `DENO_DIR` from your environment, with
`CI=true` and a `TMPDIR` of their own. When `PATH` has no `deno`, the folder of
swamp's own copy is added at its end. To let more through, name the variables:

```bash
swamp behavior create @puddleworks/mutation-check mutation-check-model \
  --global-arg passEnv=DATABASE_URL,API_TOKEN
```

Their values are replaced by their names in everything stored or logged, except
values shorter than 6 characters.

**Only use this on repositories whose code you trust.** The tests run with your
permissions, as they do by hand, and with a mistake put in on purpose. They can
read your home folder and write wherever you can. The run compares the
repository's commit, branch and `git status` before and after, and says so if
anything changed. In a repository with git filters, such as LFS, an ordinary
`git status` of yours during the run can cause that message too.

## Limits

- A test that fails now and then makes a mutant look caught.
  `@puddleworks/flaky-test-finder` finds such tests.
- The workflow allows 2 hours. If that runs out, the copy is deleted and nothing
  is stored.
- The tests run without a git repository, so a suite that needs one doesn't pass
  on the unchanged copy.
- A process a test starts in a session of its own outlives the time limit on
  macOS; on Linux it is stopped too.
- A line in the output that reads like a runner's closing failure line, or
  Deno's "error: Type checking failed", counts as one.
- Submodules aren't copied, and Git LFS files are copied as their pointers.
- It needs `git`, `sh` and `cp`, and doesn't run on Windows.

## For developers

```bash
make test
make contracts-check guardrails-check
swamp extension push manifest.yaml --dry-run --json
```

`extensions/models/_lib/test_output.ts` is a verbatim copy of the reader in
`@puddleworks/test-proves-change`; a test fails if it changes here. The agreed
spec is in `spec/`.

## Licence

MIT.
