import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { Board } from "../dist/store.js";
import { encode, parse, row, inbox, snapshot } from "../dist/protocol.js";
import { tasks, fixture } from "../dist/fixture.js";
import { run } from "../dist/run.js";
const [cart, pricing] = tasks;
function setup(t) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "baton-")),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (cwd, ...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=test@example.invalid",
        ...args,
      ],
      { cwd, encoding: "utf8" },
    );
  git(root, "init", "-q");
  git(root, "commit", "-qm", "seed", "--allow-empty");
  const board = new Board(root, true);
  board.spawn("pricing", "Test prices");
  const dir = board.workspace("pricing");
  const update = (task) =>
    fs.writeFileSync(path.join(dir, "STATUS.md"), encode(task));
  return { root, board, git, dir, update };
}
test("strict protocol and safe YAML", () => {
  const s = encode(cart);
  assert.deepEqual(parse(s, "cart"), cart);
  for (const bad of [
    s.replace("60", "101"),
    s.replace("00Z", "00"),
    s.replace("false", "true"),
    s.replace("cart", "!custom cart"),
    s.replace("Rejected:", "Why:"),
    s.replace("cart", "unknown"),
    s.replace("id:", "id: foo\nid:"),
  ])
    assert.throws(() => parse(bad, "cart"));
});
test("stale working boundary and deterministic snapshot", () => {
  const time = Date.parse(cart.updated) + 1800000;
  assert.equal(row(cart, time - 1).stale, false);
  assert.equal(row(cart, time).stale, true);
  assert.equal(row(pricing, time).stale, false);
  assert.deepEqual(
    inbox(fixture()).map((r) => r.id),
    ["pricing", "receipt"],
  );
  assert.equal(snapshot(fixture()), snapshot(fixture()));
});
test("ignored linked worktrees and keyed answers", (t) => {
  const { root, board, git, dir, update } = setup(t);
  update(pricing);
  const [q] = inbox(board.list());
  assert.throws(() => board.answer(q.id, "invalid", "Stop"));
  assert.equal(board.answer(q.id, q.key, "Stop"), "Answer recorded");
  assert.equal(board.answer(q.id, q.key, "Stop"), "Already answered");
  assert.throws(() => board.answer(q.id, q.key, "Go"));
  assert.deepEqual(inbox(board.dashboard()), []);
  const snap = () =>
    fs.readFileSync(path.join(board.dir, "DASHBOARD.md"), "utf8");
  const first = snap();
  board.dashboard();
  assert.equal(snap(), first);
  assert.match(first, /Answer: Stop/);
  update({ ...pricing, next: "New question?" });
  assert.throws(() => board.answer(q.id, q.key, "Stop"));
  assert.equal(inbox(board.list()).length, 1);
  for (const cwd of [root, path.dirname(dir)])
    assert.equal(git(cwd, "status", "--porcelain"), "");
});
test("reject path escapes and linked files", (t) => {
  const { board, dir, root } = setup(t);
  for (const id of ["../foo", "/tmp", "a/b", ".git", "-x"])
    assert.throws(() => board.spawn(id, "example"));
  fs.symlinkSync(root, path.join(board.jobs, "other"));
  assert.throws(() => board.task("other"));
  const file = path.join(dir, "ANSWERS.md");
  fs.unlinkSync(file);
  fs.symlinkSync(path.join(dir, "STATUS.md"), file);
  assert.throws(() => board.task("pricing"));
});
test("opt-in executor, timeout, failure, checkpoint, human stop", async (t) => {
  const { board, dir, update } = setup(t);
  const fake = (code) => (cmd, args, opts) => {
    assert.equal(cmd, "codex");
    assert.equal(opts.cwd, path.dirname(dir));
    assert.equal(opts.shell, false);
    assert.equal(args[args.indexOf("--sandbox") + 1], "workspace-write");
    return spawn(process.execPath, ["-e", code], opts);
  };
  await assert.rejects(
    run(board, "pricing", fake("setTimeout(()=>{},10000)"), 100),
    /timed out/,
  );
  await assert.rejects(
    run(board, "pricing", fake("process.exit(1)")),
    /failed/,
  );
  await assert.rejects(run(board, "pricing", fake("")), /No newer/);
  const result = await run(board, "pricing", (...args) => {
    update({ ...pricing, updated: new Date().toISOString() });
    return fake("")(...args);
  });
  assert.equal(result.state, "blocked");
  await assert.rejects(run(board, "pricing", fake("")), /awaiting/);
});
test("refuse excess capacity and mismatched branch metadata", (t) => {
  const { board, root } = setup(t);
  for (let i = 0; i < 4; i++) fs.mkdirSync(path.join(board.dir, "slot-" + i));
  return assert
    .rejects(
      run(board, "pricing", () => assert.fail()),
      /occupied/,
    )
    .then(() => {
      fs.writeFileSync(
        path.join(root, ".git/worktrees/pricing/HEAD"),
        "ref: refs/heads/main\n",
      );
      assert.throws(() => board.task("pricing"));
    });
});
