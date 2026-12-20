# Baton

## In the release path

This tool has one job on the [release path](https://codebyben.dev/path): Show the task waiting on a person. The local dashboard has no authentication. Keep it on loopback. Baton is a triage check. Before it: runcard stops the stale checkpoint. After it: Foundry stops when review rejects required text. The samples are scripted. No live model was scored. The combined command is `node catalog/release-path.mjs` in the codebyben.dev repository.

Find the coding task waiting on a decision. Read the goal, the rejected alternative and the last observation before answering. Each task has a Git worktree and a small checkpoint that survives context resets.

## Try the checkout fixture

Use Node.js >=22.14, npm and Git on macOS or Linux. The checkout and migration fixtures passed on Node 22.24.0.

```sh
git clone https://github.com/codebyben001/baton.git
cd baton
npm ci
npm run build
npm run fixture
```

After the npm banner, expect these lines.

```text
cart · working · 60% · Receipt layout
pricing · blocked · 45% · Missing prices · needs human
receipt · review · 100% · Tax label · needs human
```

The fixture runs offline after installation. No model or GitHub credentials are needed. A missing amount and a free item both appear as zero. The pricing task asks whether checkout should stop. The receipt task asks for copy review. The cart task needs no answer.

## Try the migration fixture

```sh
npm run fixture:migration
```

Expect:

```text
expand · working · 70% · Dual-read window
backfill · blocked · 40% · Stale checkpoint · needs human
```

The backfill task asks whether release should wait until the checkpoint includes a late write. The expand task needs no answer.

## Local tasks

Start in the built Baton clone. Replace the cd argument with the main checkout of a trusted repository you own, with a commit on HEAD. Use a standard .git directory and reserve .baton for local state.

```sh
baton() { node "$BATON_CLI" "$@"; }
export BATON_CLI="$PWD/dist/cli.js"
cd /path/to/your/checkout
baton init
baton spawn pricing "Keep a missing price distinct from zero"
baton status
baton dashboard
baton serve
```

Open http://127.0.0.1:4178 in a local browser. Ctrl-C stops the server. Use the same shell for the commands below. The dashboard streams read-only snapshots and has no authentication. Other users on your machine may have loopback access. Keep it off shared hosts and never forward the port.

Spawn creates branch baton/pricing from HEAD under .baton/tasks/pricing. It starts no process. Give the worker that checkout and its .baton/AGENTS.md instructions. For a manual trial replace .baton/tasks/pricing/.baton/STATUS.md with the example below, using the current time for updated.

```markdown
---
id: pricing
state: blocked
milestone: Missing prices
progress: 45
updated: '2026-01-05T10:00:00Z'
needs_human: true
---
## Goal
Prevent accidental free orders.
## Decisions
Chosen: Keep missing prices distinct from an explicit zero.
Rejected: Default every missing price to zero.
## Progress
A missing amount currently becomes zero. A free item also has a zero price.
## Next step
Should checkout stop when a price is missing?
```

Run `baton inbox`. Copy the key from the pricing line into the command below.

```sh
baton answer pricing KEY "Stop checkout and flag the item."
baton inbox
baton dashboard
```

Expect “Answer recorded” and “Inbox empty”. Read .baton/DASHBOARD.md and the task’s .baton/ANSWERS.md. An answer leaves the task paused. Resume deliberately, reread both task files and checkpoint the outcome. Repeating the same answer is harmless. Conflicting answers fail. The key covers task ID, state, milestone and question. Change the milestone or question for a new decision, since identical questions reuse their answer.

### Checkpoint contract

- Lowercase IDs start with a letter and allow digits and hyphens, up to 40 characters. Use one line per field, at most 400 characters, and keep the checkpoint under 16 KiB. Use the exact headings above.
- Set needs_human for blocked and review only. Other states are working and done. Progress is an integer from 0 to 100. Use an ISO datetime with Z or an explicit offset for updated and optional eta. A working checkpoint becomes stale after 30 minutes. This measures checkpoint age, never process health.
- Update before long commands and after decisions. Only the coordinator writes answers. Keep secrets out of all fields and shell arguments. Files are local plaintext. Git info/exclude ignores /.baton/ in linked worktrees. Baton never commits run data. Inspect changes before any manual merge or cleanup.

### Optional Codex execution

Only after reviewing the checkout and approving model use, run `baton run pricing --codex`. This requires a compatible locally authenticated Codex CLI and can incur model charges. The fixed invocation uses exec, ephemeral mode, ignore-user-config and workspace-write in the selected checkout. It passes PATH, HOME, USER and LANG and discards child output. Review project configuration, installed tools and repository instructions first. Git worktrees separate edits but share history and permissions. They provide no security isolation. The sandbox is enforced by Codex. Project code, agents and local users must be trusted.

One invocation per task, up to four concurrent invocations per board. Ctrl-C or ten minutes triggers process-group termination with a three-second grace period. No automatic retries. A failed exit or missing newer valid checkpoint requires inspection. A worker can request a decision by checkpointing and exiting. No automatic resume, merge, publishing or deployment. After a crash verify all processes are stopped before manually removing abandoned running.lock, answer.lock or slot directories. Preserve checkpoints before removing worktrees.

## Verification and provenance

Run `npm test` after building. The synthetic checkout in src/fixture.ts is hand-authored and round-trips through the same YAML parser used by the CLI. The demo embeds it at build time. The local dashboard reads disk through Chokidar and Hono server-sent events. No telemetry or remote coordination service is required.

Release checks on macOS with Node 24 included real temporary Git worktrees, ignored run files, strict parsing, path and symlink rejection, snapshot stability, stale boundaries, answer conflicts, capacity and a timed-out stand-in child. Chrome exercised a real local checkpoint update and CLI answer, plus the synthetic demo in both device themes at narrow and desktop widths. The executor tests substitute a short-lived Node process. No live Codex run or model result is claimed.
