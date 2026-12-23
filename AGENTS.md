# Task discipline

For a new question about what is waiting on a person, use Resume from the CodeByBen skill on https://codebyben.dev/plugin. New installs use CodeByBen 2.0.0. Start a fresh session and check that one CodeByBen skill is enabled. If you see an older copy, save your edits before disabling it. The skill never starts this repository, uploads work here or requires this checkout. `examples/handoff.json` is Resume input, not a saved result.

In a Baton worktree used for existing integrations, read .baton/AGENTS.md, STATUS.md and ANSWERS.md in the task’s .baton directory when starting and after compaction. Checkpoint before long commands and before stopping. Keep a distinct rejected alternative, observed progress and one next action. Pause for a person when ownership or requirements are unclear.

Never commit run data. Do not start a live agent for testing. Run npm run build, npm test and npm run fixture. Keep the public demo synthetic and independent of the local event stream. For deliberate legacy operation keep the dashboard on 127.0.0.1.
