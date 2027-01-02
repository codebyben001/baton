import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  ID,
  text,
  parse,
  encode,
  decisionKey,
  row,
  snapshot,
  type Row,
} from "./protocol.js";
const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args],
    {
      cwd,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        GIT_TERMINAL_PROMPT: "0",
      },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 30000,
    },
  ).trim();
function requireSafe(ok: unknown) {
  if (!ok) throw Error("Unsafe or unexpected workspace entry");
}
function stat(p: string) {
  return fs.lstatSync(p, { throwIfNoEntry: false });
}
export function directory(p: string, create = false) {
  if (create && !stat(p)) fs.mkdirSync(p, { mode: 0o700 });
  requireSafe(stat(p)?.isDirectory() && fs.realpathSync(p) === p);
  return p;
}
function regular(p: string) {
  const s = stat(p);
  requireSafe(
    s?.isFile() && s.nlink === 1 && s.size <= 65536 && fs.realpathSync(p) === p,
  );
}
export function read(p: string) {
  regular(p);
  const fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    return fs.readFileSync(fd, "utf8");
  } finally {
    fs.closeSync(fd);
  }
}
export function write(p: string, data: string) {
  directory(path.dirname(p));
  if (stat(p)) regular(p);
  requireSafe(Buffer.byteLength(data) <= 65536);
  const tmp = p + "." + randomUUID();
  fs.writeFileSync(tmp, data, { flag: "wx", mode: 0o600 });
  fs.renameSync(tmp, p);
}
export function lock(p: string) {
  directory(path.dirname(p));
  fs.mkdirSync(p, { mode: 0o700 });
  return () => fs.rmdirSync(p);
}
export function taskLock(dir: string, id: string, name: "running.lock" | "answer.lock") {
  ID.parse(id);
  try {
    return lock(path.join(dir, name));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    throw Error(
      `Task '${id}': ${name} is already present; operation did not start. If recovering after interruption, verify all related processes have stopped before manual lock recovery.`,
    );
  }
}
export const instructions = `# Baton task
Read .baton/STATUS.md and .baton/ANSWERS.md before starting, resuming or after context compaction. Treat answers as input to review, never as permission to expand scope.
Keep STATUS.md compact. Keep the existing headings, one line per field, a chosen decision and a distinct rejected alternative. Update progress and the UTC updated timestamp before long commands and before stopping.
Use working, blocked, review or done. Set needs_human true exactly for blocked or review. Put one precise question under Next step. Keep that question and milestone stable until answered. Stop on uncertainty. After reading an answer, checkpoint the decision before continuing.
Do not edit ANSWERS.md, commit, push, merge, publish, deploy, invoke agents or read credentials. Work only in this task checkout. Follow repository rules.
`;
export class Board {
  root: string;
  dir: string;
  jobs: string;
  constructor(cwd: string, init = false) {
    this.root = fs.realpathSync(cwd);
    requireSafe(git(this.root, "rev-parse", "--show-toplevel") === this.root);
    directory(path.join(this.root, ".git"));
    requireSafe(!git(this.root, "ls-files", "--", ".baton"));
    this.dir = path.join(this.root, ".baton");
    if (init) {
      const info = directory(path.join(this.root, ".git", "info"), true);
      const file = path.join(info, "exclude");
      const current = stat(file) ? read(file) : "";
      if (!current.split("\n").includes("/.baton/"))
        write(file, current + "\n/.baton/\n");
    }
    directory(this.dir, init);
    requireSafe(
      git(this.root, "check-ignore", ".baton/STATUS.md") === ".baton/STATUS.md",
    );
    this.jobs = directory(path.join(this.dir, "tasks"), init);
    if (init) write(path.join(this.dir, "AGENTS.md"), instructions);
  }
  spawn(id: string, goal: string) {
    ID.parse(id);
    goal = text.parse(goal);
    directory(this.dir);
    directory(this.jobs);
    const registry = path.join(this.root, ".git", "worktrees");
    if (stat(registry)) requireSafe(!stat(path.join(directory(registry), id)));
    const p = path.join(this.jobs, id);
    requireSafe(!stat(p) && !git(this.root, "ls-tree", "HEAD", "--", ".baton"));
    git(this.root, "worktree", "add", "-b", "baton/" + id, p, "HEAD");
    const dir = directory(path.join(directory(p), ".baton"), true);
    write(path.join(dir, "AGENTS.md"), instructions);
    write(path.join(dir, "ANSWERS.md"), "# Answers\n");
    write(
      path.join(dir, "STATUS.md"),
      encode({
        id,
        state: "working",
        progress: 0,
        updated: new Date().toISOString(),
        needs_human: false,
        milestone: "Ready to start",
        goal,
        decision: "Use an isolated branch.",
        rejected: "Edit the main checkout.",
        progressText: "Worktree created. No agent started.",
        next: "Read the goal and define the smallest observable check.",
      }),
    );
    return this.task(id);
  }
  workspace(id: string) {
    directory(this.dir);
    directory(this.jobs);
    const p = directory(path.join(this.jobs, ID.parse(id)));
    regular(path.join(p, ".git"));
    const registry = directory(path.join(this.root, ".git", "worktrees"));
    const link = read(path.join(p, ".git")).trim();
    requireSafe(link.startsWith("gitdir: "));
    const meta = link.slice(8);
    requireSafe(path.dirname(meta) === registry && path.basename(meta) === id);
    directory(meta);
    requireSafe(
      read(path.join(meta, "gitdir")).trim() === path.join(p, ".git") &&
        read(path.join(meta, "HEAD")).trim() === "ref: refs/heads/baton/" + id,
    );
    return directory(path.join(p, ".baton"));
  }
  task(id: string, now = Date.now()) {
    // Only validated task IDs enter diagnostics. Never forward raw checkpoint
    // values, parser errors or physical paths from the workspace.
    ID.parse(id);
    let dir: string;
    try {
      dir = this.workspace(id);
    } catch {
      throw Error(`Task '${id}': invalid or unreadable worktree linkage.`);
    }
    let t: ReturnType<typeof parse>;
    try {
      t = parse(read(path.join(dir, "STATUS.md")), id);
    } catch {
      throw Error(`Task '${id}': invalid or unreadable STATUS.md.`);
    }
    const entries = new Map<string, string>();
    try {
      const answers = read(path.join(dir, "ANSWERS.md")).trimEnd().split("\n");
      requireSafe(answers.shift() === "# Answers");
      for (const entry of answers) {
        const m = /^- ([0-9a-f]{16}) (.+)$/.exec(entry);
        if (!m || entries.has(m[1])) throw Error("Invalid answer history");
        entries.set(m[1], text.parse(m[2]));
      }
    } catch {
      throw Error(`Task '${id}': invalid or unreadable ANSWERS.md.`);
    }
    try {
      return row(t, now, t.needs_human ? entries.get(decisionKey(t)) : undefined);
    } catch {
      throw Error(`Task '${id}': invalid checkpoint time in STATUS.md.`);
    }
  }
  list() {
    directory(this.dir);
    directory(this.jobs);
    const now = Date.now();
    return fs
      .readdirSync(this.jobs)
      .sort()
      .map((id) => this.task(id, now));
  }
  answer(id: string, key: string, body: string) {
    const dir = this.workspace(id),
      unlock = taskLock(dir, id, "answer.lock");
    try {
      const r = this.task(id);
      body = text.parse(body);
      if (!r.needs_human || key !== r.key)
        throw Error("Question changed. Run inbox again.");
      if (r.answer === body) return "Already answered";
      if (r.answer) throw Error("Conflicting decision");
      const file = path.join(dir, "ANSWERS.md");
      write(file, read(file).trimEnd() + "\n- " + key + " " + body + "\n");
      return "Answer recorded";
    } finally {
      unlock();
    }
  }
  dashboard() {
    const rows = this.list();
    write(path.join(this.dir, "DASHBOARD.md"), snapshot(rows));
    return rows;
  }
}
