#!/usr/bin/env node
import { Board } from "./store.js";
import { inbox, line } from "./protocol.js";
import { fixture, migrationFixture } from "./fixture.js";
import { run } from "./run.js";
import { serveBoard } from "./server.js";
async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === "fixture" && !args.length) {
    for (const r of fixture()) console.log(line(r));
    return;
  }
  if (cmd === "fixture" && args.length === 1 && args[0] === "migration") {
    for (const r of migrationFixture()) console.log(line(r));
    return;
  }
  if (cmd === "init" && !args.length) {
    new Board(process.cwd(), true).dashboard();
    console.log("Initialized .baton");
    return;
  }
  if (!cmd || cmd === "--help") {
    console.log(
      'baton init | spawn ID "Goal" | status | dashboard | inbox | answer ID KEY "Decision" | serve | run ID --codex | fixture',
    );
    return;
  }
  const b = new Board(process.cwd());
  if (cmd === "spawn" && args.length === 2) {
    console.log(line(b.spawn(args[0], args[1])));
    return;
  }
  if (cmd === "run" && args.length === 2 && args[1] === "--codex") {
    console.log(line(await run(b, args[0])));
    return;
  }
  if (cmd === "answer" && args.length === 3) {
    console.log(b.answer(args[0], args[1], args[2]));
    return;
  }
  if (args.length) throw Error("Invalid arguments");
  if (cmd === "serve") {
    serveBoard(b);
    return;
  }
  if (cmd === "inbox") {
    const pending = inbox(b.list());
    for (const r of pending) console.log(r.id, r.key, r.next);
    if (!pending.length) console.log("Inbox empty");
    return;
  }
  if (cmd === "dashboard" || cmd === "status") {
    for (const r of cmd === "dashboard" ? b.dashboard() : b.list())
      console.log(line(r));
    return;
  }
  throw Error("Unknown command");
}
main().catch((e) => {
  console.error(
    e instanceof Error && e.name === "Error" && !("code" in e)
      ? e.message
      : "Invalid input or workspace. Check the repository root, file types and checkpoint format.",
  );
  process.exitCode = 1;
});
