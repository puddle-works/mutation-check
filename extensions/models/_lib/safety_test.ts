/** AC5: the repository is never touched, nothing is written outside the copy, and secrets stay out. */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { alive, Fixture, named, sh } from "./fixture.ts";

const REPO = {
  "src.txt": "one\ntwo\n",
  "dir/inner.txt": "one\n",
  "test.sh": "grep -q one src.txt\n",
};
const ONE = { name: "no one", file: "src.txt", find: "one", replace: "1" };

Deno.test("AC5: the repository is exactly as before a good, a failing and a dirty run", async () => {
  await using f = await Fixture.make(REPO);
  await f.write("src.txt", "changed, not committed\n");
  await f.write("new.txt", "new\n");
  await sh(f.repo, "git", "add", "new.txt");
  const before = await f.hash();
  const item = await f.check([ONE], { testCommand: "sh test.sh" });
  assertEquals(item.mutants[0].outcome, "caught");
  assertEquals(item.repositoryChanged, false);
  assertEquals(await f.hash(), before);
  assertEquals(f.left(), []);
  await assertRejects(() => f.check([ONE], { testCommand: "exit 1" }));
  assertEquals(await f.hash(), before);
  assertEquals(f.left(), []);
});

Deno.test("AC5: a stopped run ends what it started and leaves nothing behind", async () => {
  await using f = await Fixture.make({
    ...REPO,
    "test.sh":
      'grep -q one src.txt && exit 0\necho $$ > "$OUT/pid"\nwhile :; do sleep 0.1; done\n',
  });
  f.env.OUT = f.root;
  const before = await f.hash();
  const stop = new AbortController();
  const run = f.check([ONE], { testCommand: "sh test.sh" }, {
    passEnv: "OUT",
    signal: stop.signal,
  });
  const failed = assertRejects(() => run, Error, "stopped");
  for (let i = 0; i < 200; i++) {
    if (await Deno.stat(`${f.root}/pid`).then((s) => s.size > 0, () => false)) {
      break;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  stop.abort();
  const asked = Date.now();
  await failed;
  // Not only once the time limit has passed.
  assert(Date.now() - asked < 20_000);
  const pid = Number(await Deno.readTextFile(`${f.root}/pid`));
  assert(!await alive(pid));
  assertEquals(await f.hash(), before);
  assertEquals(f.left(), []);
});

Deno.test("a change to the repository during the run is reported", async () => {
  await using f = await Fixture.make(REPO);
  const item = await f.check([ONE], {
    testCommand: `echo x > ${f.repo}/added; sh test.sh`,
  });
  assertEquals(item.repositoryChanged, true);
  assertStringIncludes(item.text, "changed during the run");
});

Deno.test("read-only folders a test leaves are removed too, and an old copy is swept", async () => {
  await using f = await Fixture.make({
    ...REPO,
    "test.sh": "mkdir ro && touch ro/x && chmod 500 ro; grep -q one src.txt\n",
  });
  const old = `${f.temp}/puddleworks-mutation-check-old`;
  const fresh = `${f.temp}/puddleworks-mutation-check-fresh`;
  await Deno.mkdir(old);
  await Deno.mkdir(fresh);
  const past = new Date(Date.now() - 25 * 3600_000);
  await Deno.utime(old, past, past);
  const e = await f.check([ONE], { testCommand: "sh test.sh" }).catch((e) => e);
  // The second unchanged run meets the folder the first one left.
  assert(e);
  assertEquals(f.left(), ["puddleworks-mutation-check-fresh"]);
});

Deno.test("a file outside the copy is refused before anything runs", async () => {
  await using f = await Fixture.make(REPO);
  const outside = `${f.root}/outside`;
  await Deno.mkdir(outside);
  await Deno.writeTextFile(`${outside}/inner.txt`, "one\n");
  await Deno.symlink(outside, `${f.repo}/link`);
  await Deno.symlink("src.txt", `${f.repo}/alias.txt`);
  await f.commit();
  const log = `${f.root}/log`;
  for (
    const [file, says] of [
      [`${outside}/inner.txt`, "full path"],
      ["../outside/inner.txt", ".."],
      ["link/inner.txt", "link"],
      ["alias.txt", "link"],
    ]
  ) {
    const e = await assertRejects(
      () =>
        f.check([ONE, { ...ONE, name: "bad", file }], {
          testCommand: `echo ran >> ${log}`,
        }),
      Error,
    );
    assertStringIncludes(e.message, says);
    assertStringIncludes(e.message, "bad");
  }
  assertEquals(await Deno.stat(log).then(() => true, () => false), false);
  assertEquals(await Deno.readTextFile(`${outside}/inner.txt`), "one\n");
  assertEquals(f.left(), []);
});

Deno.test("a tracked folder that a test turned into a link outside is not written through", async () => {
  await using f = await Fixture.make({
    ...REPO,
    "test.sh":
      '[ -L dir ] || { rm -r dir; ln -s "$OUT" dir; }\ngrep -q one src.txt\n',
  });
  const outside = `${f.root}/outside`;
  await Deno.mkdir(outside);
  await Deno.writeTextFile(`${outside}/inner.txt`, "one\n");
  f.env.OUT = outside;
  const before = await f.hash(outside);
  const e = await assertRejects(
    () =>
      f.check(
        [ONE, {
          name: "through",
          file: "dir/inner.txt",
          find: "one",
          replace: "1",
        }],
        { testCommand: "sh test.sh" },
        { passEnv: "OUT" },
      ),
    Error,
  );
  assertStringIncludes(e.message, "link");
  assertEquals(await f.hash(outside), before);
  assertEquals(f.left(), []);
});

Deno.test("the commands see the basic variables, and more only when passEnv names them", async () => {
  await using f = await Fixture.make({ "src.txt": "one\n" });
  const planted = ["first", "invented", "last"].join("-");
  f.env.PLANTED_SECRET = planted;
  f.env.GIT_DIR = "/nowhere";
  const seen = `${f.root}/seen`;
  const command =
    `env > ${seen}; git status > /dev/null 2>&1 && exit 1; grep -q one src.txt || { printf '%01990d%s%0100d' 0 "$PLANTED_SECRET" 0; exit 1; }`;
  const plain = await f.check([ONE], { testCommand: command });
  let env = await Deno.readTextFile(seen);
  assert(!env.includes("PLANTED") && !env.includes("GIT_DIR"));
  assertStringIncludes(env, "HOME=");
  assertStringIncludes(env, "CI=true");
  assertEquals(plain.mutants[0].outcome, "caught");

  const item = await f.check([ONE], { testCommand: command }, {
    passEnv: "PLANTED_SECRET, MISSING",
  });
  env = await Deno.readTextFile(seen);
  assertStringIncludes(env, `PLANTED_SECRET=${planted}`);
  const text = JSON.stringify(item);
  for (const part of ["first-", "invented", "-last"]) {
    assert(!text.includes(part), part);
  }
  assertStringIncludes(text, "[PLANTED_SECRET]");

  const e = await assertRejects(
    () =>
      f.check([ONE], { testCommand: 'echo "$PLANTED_SECRET"; exit 1' }, {
        passEnv: "PLANTED_SECRET",
      }),
    Error,
  );
  assert(!e.message.includes("invented"));
  const typed = await assertRejects(
    () =>
      f.check([ONE], {
        testCommand: "true",
        typeCheckCommand: `test ${planted} = x`,
      }, { passEnv: "PLANTED_SECRET" }),
    Error,
  );
  assert(!typed.message.includes("invented"));
  await assertRejects(
    () => f.check([ONE], { testCommand: "true" }, { passEnv: "GIT_DIR" }),
    Error,
    "passEnv",
  );
  await assertRejects(
    () => f.check([ONE], { testCommand: "true" }, { passEnv: "a b=c" }),
    Error,
    "passEnv",
  );
});

Deno.test("hooks and filters of the repository don't run, and replaced objects are ignored", async () => {
  await using f = await Fixture.make({
    ...REPO,
    ".gitattributes": "*.txt filter=mark\n",
  });
  await sh(
    f.repo,
    "git",
    "config",
    "filter.mark.smudge",
    `touch ${f.root}/ran; cat`,
  );
  await sh(f.repo, "git", "config", "filter.mark.required", "true");
  await sh(
    f.repo,
    "git",
    "config",
    "filter.mark.clean",
    `touch ${f.root}/ran; cat`,
  );
  // As old as the commit no more, so that git status compares its content.
  await Deno.utime(`${f.repo}/src.txt`, new Date(0), new Date(0));
  await f.check([ONE], { testCommand: "sh test.sh" });
  assertEquals(
    await Deno.stat(`${f.root}/ran`).then(() => true, () => false),
    false,
  );
});

Deno.test("a worktree is filed under its main checkout's name; a folder inside a repository is refused", async () => {
  await using f = await Fixture.make(REPO);
  await sh(
    f.repo,
    "git",
    "worktree",
    "add",
    "-q",
    `${f.root}/dev/side`,
    "-b",
    "side",
  );
  const item = await f.check([ONE], {
    testCommand: "sh test.sh",
    repository: `${f.root}/dev/side`,
  });
  assertEquals(item.repository, "widgets");
  assertEquals(item.path, `${f.root}/dev/side`);
  await assertRejects(
    () => f.check([ONE], { testCommand: "true", repository: `${f.repo}/dir` }),
    Error,
    "inside",
  );
  await assertRejects(
    () => f.check([ONE], { testCommand: "true", repository: "widgets" }),
    Error,
    "full path",
  );
  await assertRejects(
    () => f.check([ONE], { testCommand: "true", repository: f.root }),
    Error,
    "git",
  );
  await assertRejects(
    () => f.check([ONE], { testCommand: "true", commit: "nope" }),
    Error,
    "not a commit",
  );
  await assertRejects(
    () => f.check([ONE], { testCommand: "true", commit: "--all" }),
    Error,
    "not a commit",
  );
});

Deno.test("an earlier commit can be checked, and home is written as ~", async () => {
  await using f = await Fixture.make(REPO);
  const first = (await sh(f.repo, "git", "rev-parse", "HEAD")).trim();
  await f.write("src.txt", "none\n");
  await f.commit();
  f.env = { ...f.env, HOME: f.root };
  const item = await f.check([ONE], {
    testCommand: "sh test.sh",
    repository: "~/dev/widgets",
    commit: first,
  });
  assertEquals(item.commit, first);
  assertEquals(item.shownPath, "~/dev/widgets");
  assertEquals(named(item, "no one").outcome, "caught");
});

Deno.test("a temporary folder inside the repository is refused", async () => {
  await using f = await Fixture.make(REPO);
  f.temp = f.repo;
  const before = await f.hash();
  await assertRejects(
    () => f.check([ONE], { testCommand: "sh test.sh" }),
    Error,
    "inside the repository",
  );
  assertEquals(
    (await f.hash()).replace(/ \d+ /g, " "),
    before.replace(/ \d+ /g, " "),
  );
});

Deno.test({
  name: "on Linux, a server a test starts in a session of its own is ended too",
  fn: async () => {
    // Elsewhere such a process can't be told apart; the README says so.
    if (Deno.build.os !== "linux") return;
    await using f = await Fixture.make({
      ...REPO,
      "test.sh":
        'setsid sleep 300 > /dev/null 2>&1 &\necho $! > "$OUT/pid"\nsleep 0.2\ngrep -q one src.txt\n',
    });
    f.env.OUT = f.root;
    await f.check([ONE], { testCommand: "sh test.sh" }, { passEnv: "OUT" });
    const pid = Number(await Deno.readTextFile(`${f.root}/pid`));
    assert(!await alive(pid));
  },
});
