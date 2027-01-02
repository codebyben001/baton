import { spawn } from "node:child_process";
import path from "node:path";
import { Board, lock, read, taskLock } from "./store.js";
export function invocation(workspace: string) {
  return {
    cwd: path.dirname(workspace),
    args: [
      "exec",
      "--ephemeral",
      "--ignore-user-config",
      "--sandbox",
      "workspace-write",
      "-C",
      path.dirname(workspace),
      "Read .baton/AGENTS.md and follow it. Read .baton/STATUS.md and .baton/ANSWERS.md. Do one bounded implementation step, then checkpoint and stop. No credentials, commits, pushes, deployments, external actions or other agents.",
    ],
  };
}
export async function run(
  board: Board,
  id: string,
  launch = spawn,
  deadline = 600000,
) {
  const workspace = board.workspace(id);
  const t = board.task(id);
  if (t.state === "done" || (t.needs_human && !t.answer))
    throw Error("Task is finished or awaiting a decision");
  read(path.join(workspace, "AGENTS.md"));
  const unlock = taskLock(workspace, id, "running.lock");
  let release: (() => void) | undefined;
  try {
    for (let i = 0; i < 4; i++) {
      try {
        release = lock(path.join(board.dir, "slot-" + i));
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
    }
    if (!release) throw Error("All four execution slots are occupied");
    const { cwd, args } = invocation(workspace);
    const { PATH, HOME, USER, LANG } = process.env;
    const child = launch("codex", args, {
      cwd,
      detached: true,
      shell: false,
      stdio: "ignore",
      env: { PATH, HOME, USER, LANG },
    });
    await new Promise<void>((resolve, reject) => {
      let kill: NodeJS.Timeout | undefined,
        stopping = false;
      const signal = (sig: NodeJS.Signals) => {
        if (child.pid)
          try {
            process.kill(-child.pid, sig);
          } catch {
            /* already stopped */
          }
      };
      const stop = () => {
        if (stopping) return;
        stopping = true;
        signal("SIGTERM");
        kill = setTimeout(() => signal("SIGKILL"), 3000);
      };
      const timer = setTimeout(stop, deadline);
      process.on("SIGINT", stop);
      process.on("SIGTERM", stop);
      function finish(ok: boolean) {
        clearTimeout(timer);
        if (kill) clearTimeout(kill);
        process.off("SIGINT", stop);
        process.off("SIGTERM", stop);
        if (stopping) signal("SIGKILL");
        if (ok && !stopping) resolve();
        else
          reject(
            Error(
              stopping
                ? "Interrupted or timed out. Inspect the checkpoint."
                : "Codex failed. Inspect the worktree.",
            ),
          );
      }
      child.once("error", () => finish(false));
      child.once("exit", (code) => finish(code === 0));
    });
    const after = board.task(id);
    if (Date.parse(after.updated) <= Date.parse(t.updated))
      throw Error("No newer checkpoint. Inspect the worktree.");
    return after;
  } finally {
    release?.();
    unlock();
  }
}
