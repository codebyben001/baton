import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { fileURLToPath } from "node:url";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { Board } from "../dist/store.js";
import { encode, parse, row, inbox, snapshot } from "../dist/protocol.js";
import {
  tasks,
  fixture,
  migrationTasks,
  migrationFixture,
  migrationHandoff,
} from "../dist/fixture.js";
import { run } from "../dist/run.js";
import { localApp } from "../dist/server.js";
const [cart, pricing] = tasks;
const host = "127.0.0.1:4178";
const handoffPath = path.join(process.cwd(), "examples/handoff.json");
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
test("static handoff matches migration fixture without a listener", () => {
  const example = JSON.parse(fs.readFileSync(handoffPath, "utf8"));
  assert.deepEqual(example, migrationHandoff());
  assert.deepEqual(Object.keys(example), ["tasks"]);
  for (const task of example.tasks) {
    assert.deepEqual(Object.keys(task), ["id", "state", "reason", "next"]);
    const source = migrationTasks.find((t) => t.id === task.id);
    assert.equal(task.reason, source.milestone);
    assert.notEqual(task.reason, source.progressText);
    assert.equal(task.next, source.next);
  }
  const rows = migrationFixture();
  const expand = rows.find((r) => r.id === "expand");
  const backfill = rows.find((r) => r.id === "backfill");
  assert.equal(expand.state, "working");
  assert.equal(expand.needs_human, false);
  assert.equal(backfill.state, "blocked");
  assert.equal(backfill.needs_human, true);
  assert.equal(example.tasks[0].state, "working");
  assert.equal(example.tasks[1].state, "blocked");
  assert.equal(example.tasks[1].reason, "Stale checkpoint");
  const encoded = JSON.stringify(example);
  assert.equal(encoded.includes("http"), false);
  assert.equal(encoded.includes("4178"), false);
});
test("interrupted task evidence identifies repair target without claiming an empty inbox", (t) => {
  const { root, board, dir, update } = setup(t);
  board.spawn("receipt", "Review fictional receipt");
  const receiptDir = board.workspace("receipt");
  fs.writeFileSync(path.join(receiptDir, "STATUS.md"), encode(tasks[2]));
  update(pricing);
  const cli = new URL("../dist/cli.js", import.meta.url);
  const call = (action) => spawnSync(process.execPath, [fileURLToPath(cli), action], {
    cwd: root, encoding: "utf8",
  });
  const statusPath = path.join(dir, "STATUS.md");
  const answersPath = path.join(dir, "ANSWERS.md");
  const previousStatus = fs.readFileSync(statusPath);
  const previousAnswers = fs.readFileSync(answersPath);
  for (const [file, invalid, name, previous] of [
    [statusPath, "interrupted checkpoint\n", "STATUS.md", previousStatus],
    [statusPath, encode({ ...pricing, updated: new Date(Date.now() + 120000).toISOString() }), "STATUS.md", previousStatus],
    [answersPath, "interrupted answers\n", "ANSWERS.md", previousAnswers],
  ]) {
    fs.writeFileSync(file, invalid);
    for (const action of ["status", "inbox", "dashboard"]) {
      const failed = call(action);
      assert.equal(failed.status, 1);
      assert.equal(failed.stdout, "");
      assert.match(failed.stderr, /Task 'pricing'/);
      assert.ok(failed.stderr.includes(name));
      assert.ok(!failed.stderr.includes(invalid.trim()));
      assert.ok(!failed.stderr.includes(root));
    }
    fs.writeFileSync(file, previous);
    const recovered = call("inbox");
    assert.equal(recovered.status, 0, recovered.stderr);
    assert.match(recovered.stdout, /^pricing /m);
    assert.match(recovered.stdout, /^receipt /m);
  }
  const metadata = path.join(root, ".git", "worktrees", "pricing", "HEAD");
  const previousMetadata = fs.readFileSync(metadata);
  try {
    fs.writeFileSync(metadata, "ref: refs/heads/fictional-wrong\n");
    const failed = call("status");
    assert.equal(failed.status, 1);
    assert.equal(failed.stdout, "");
    assert.match(failed.stderr, /Task 'pricing': invalid or unreadable worktree linkage/);
    assert.ok(!failed.stderr.includes(root));
  } finally { fs.writeFileSync(metadata, previousMetadata); }
  assert.equal(call("status").status, 0);
});
test("answering a question never restarts a worker", (t) => {
  const { board, dir, update } = setup(t);
  update(pricing);
  const [q] = inbox(board.list());
  assert.equal(board.answer(q.id, q.key, "Stop"), "Answer recorded");
  const after = board.task("pricing");
  assert.equal(after.state, "blocked");
  assert.equal(after.needs_human, true);
  assert.equal(after.answer, "Stop");
  assert.equal(fs.existsSync(path.join(dir, "running.lock")), false);
});
test("loopback host and origin guards refuse in process", async (t) => {
  const { board, update } = setup(t);
  update(pricing);
  const app = localApp(board, new EventEmitter());
  const allowed = await app.request("http://" + host + "/", {
    headers: { host },
  });
  assert.equal(allowed.status, 200);
  const badHost = await app.request("http://" + host + "/", {
    headers: { host: "example.com" },
  });
  assert.equal(badHost.status, 403);
  const badOrigin = await app.request("http://" + host + "/", {
    headers: { host, origin: "http://evil.example" },
  });
  assert.equal(badOrigin.status, 403);
  const loopbackName = await app.request("http://" + host + "/", {
    headers: { host: "localhost:4178" },
  });
  assert.equal(loopbackName.status, 403);
});

test("valid pending question with an existing answer lock identifies recovery", (t) => {
  const { root, board, dir, update } = setup(t);
  update(pricing);
  const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
  const call = (...args) => spawnSync(process.execPath, [cli, ...args], {
    cwd: root, encoding: "utf8",
  });
  const [q] = inbox(board.list());
  const statusPath = path.join(dir, "STATUS.md");
  const answersPath = path.join(dir, "ANSWERS.md");
  const statusBefore = fs.readFileSync(statusPath);
  const answersBefore = fs.readFileSync(answersPath);
  const answerLock = path.join(dir, "answer.lock");
  fs.mkdirSync(answerLock);
  const failedAnswer = call("answer", q.id, q.key, "Stop");
  assert.equal(failedAnswer.status, 1);
  assert.equal(failedAnswer.stdout, "");
  assert.match(failedAnswer.stderr, /Task 'pricing': answer\.lock is already present/);
  assert.match(failedAnswer.stderr, /operation did not start/);
  assert.match(failedAnswer.stderr, /verify all related processes have stopped/i);
  assert.ok(!failedAnswer.stderr.includes(root));
  assert.deepEqual(fs.readFileSync(statusPath), statusBefore);
  assert.deepEqual(fs.readFileSync(answersPath), answersBefore);
  assert.ok(fs.statSync(answerLock).isDirectory());
  assert.equal(call("inbox").stdout.trim(), q.id + " " + q.key + " " + q.next);
  assert.equal(board.task(q.id).answer, undefined);
  // Only test-created synthetic lock is removed to reproduce manual recovery.
  fs.rmdirSync(answerLock);
  assert.equal(call("answer", q.id, q.key, "Stop").stdout.trim(), "Answer recorded");
  assert.equal(board.task(q.id).answer, "Stop");
});

test("valid answered checkpoint with an existing running lock identifies recovery", (t) => {
  const { root, board, dir, update } = setup(t);
  update(pricing);
  const [q] = inbox(board.list());
  board.answer(q.id, q.key, "Stop");
  const statusPath = path.join(dir, "STATUS.md");
  const answersPath = path.join(dir, "ANSWERS.md");
  const statusBefore = fs.readFileSync(statusPath);
  const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
  // Even if the lock check regresses, never launch a real model process.
  const bin = path.join(root, "fixture-bin");
  fs.mkdirSync(bin);
  const marker = path.join(path.dirname(dir), ".fictional-launch-marker");
  fs.writeFileSync(path.join(bin, "codex"), "#!/bin/sh\nprintf launched > .fictional-launch-marker\nexit 1\n", { mode: 0o700 });
  const call = (...args) => spawnSync(process.execPath, [cli, ...args], {
    cwd: root, encoding: "utf8",
    env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH },
  });
  const answered = board.task(q.id);
  const answeredBefore = fs.readFileSync(answersPath);
  const runningLock = path.join(dir, "running.lock");
  fs.mkdirSync(runningLock);
  const failedRun = call("run", q.id, "--codex");
  assert.equal(failedRun.status, 1);
  assert.equal(failedRun.stdout, "");
  assert.match(failedRun.stderr, /Task 'pricing': running\.lock is already present/);
  assert.match(failedRun.stderr, /operation did not start/);
  assert.match(failedRun.stderr, /verify all related processes have stopped/i);
  assert.ok(!failedRun.stderr.includes(root));
  assert.deepEqual(fs.readFileSync(statusPath), statusBefore);
  assert.deepEqual(fs.readFileSync(answersPath), answeredBefore);
  assert.ok(fs.statSync(runningLock).isDirectory());
  assert.equal(call("inbox").stdout.trim(), "Inbox empty");
  assert.match(call("status").stdout, /pricing · blocked · 45% · Missing prices · answered/);
  assert.deepEqual(board.task(q.id), answered);
  assert.equal(fs.existsSync(marker), false);
  assert.deepEqual(fs.readdirSync(board.dir).filter((entry) => entry.startsWith("slot-")), []);
  assert.match(snapshot(board.dashboard()), /Answer: Stop/);
});
