/** @jsx h */
import { h, render } from "preact";
import { useState, useEffect } from "preact/hooks";
import "./style.css";
const demo = import.meta.env.MODE === "demo";
const repo = "https://github.com/codebyben001/baton";
const quick =
  "git clone " +
  repo +
  ".git\ncd baton\nnpm ci\nnpm run build\nnpm run fixture";
const pending = (r) => r.needs_human && !r.answer;
function App() {
  const [rows, setRows] = useState(__SAMPLE__),
    [selected, select] = useState("pricing"),
    [filter, setFilter] = useState(false),
    [copied, copy] = useState("Copy commands"),
    [notice, setNotice] = useState("");
  useEffect(() => {
    if (demo) return;
    const stream = new EventSource("/events");
    stream.onmessage = (e) => {
      setRows(JSON.parse(e.data));
      setNotice("");
    };
    stream.onerror = () => {
      setNotice("Disconnected. Reconnecting…");
      setRows(null);
    };
    return () => stream.close();
  }, []);
  const queue = (rows || []).filter(pending);
  const visible = filter ? queue : rows || [];
  const current = visible.find((r) => r.id === selected) || visible[0];
  function decide(answer) {
    setRows(rows.map((r) => (r.id === current.id ? { ...r, answer } : r)));
    setFilter(false);
    select(current.id);
    setNotice(
      "Simulated answer saved for " +
        current.id +
        ". The task stays paused until its next checkpoint.",
    );
  }
  return (
    <div>
      <nav>
        {demo ? <a href="/">← CodeByBen</a> : <strong>Local dashboard</strong>}
        <a href={repo}>GitHub ↗</a>
      </nav>
      <header>
        <div class="scope">
          {demo
            ? "Synthetic demo · Browser only"
            : "Read only · Local checkpoints"}
        </div>
        <h1>Baton</h1>
        <p>
          {demo
            ? "Checkout is blocked. Inspect the pricing decision and try an answer."
            : "Inspect parallel tasks and answer open questions from the terminal."}
        </p>
      </header>
      <section class="toolbar">
        <button aria-pressed={!filter} onClick={() => setFilter(false)}>
          All tasks
        </button>
        <button aria-pressed={filter} onClick={() => setFilter(true)}>
          {rows ? `Inbox (${queue.length})` : "Inbox"}
        </button>
        {demo && (
          <button
            class="reset"
            onClick={() => {
              setRows(__SAMPLE__);
              select("pricing");
              setFilter(false);
              setNotice("Demo reset.");
            }}
          >
            Reset
          </button>
        )}
      </section>
      <div role="status">
        {notice || (!rows
          ? "Waiting for valid checkpoints… If this persists, run baton status in the terminal."
          : "")}
      </div>
      <div class="grid">
        <section aria-label="Task list">
          {!visible.length && rows && (
            <p>
              {filter
                ? "Inbox empty."
                : "No tasks yet. Spawn a task in the terminal."}
            </p>
          )}
          {visible.map((r) => (
            <button
              key={r.id}
              class="task"
              aria-pressed={r.id === current.id}
              onClick={() => select(r.id)}
            >
              <span class="line">
                <strong>{r.id}</strong>
                <span class={r.state}>
                  {r.stale ? "stale · " : ""}
                  {r.state}
                </span>
              </span>
              <span class="line">
                {r.milestone} <small>{r.progress}%</small>
              </span>
              <progress
                value={r.progress}
                max="100"
                aria-label={r.id + " progress"}
              />
              {r.needs_human && (
                <small>
                  {r.answer ? "Answered · awaiting resume" : "Needs a decision"}
                </small>
              )}
            </button>
          ))}
        </section>
        {current && (
          <article aria-live="polite">
            <div class="scope">
              {current.id} /{" "}
              {current.answer
                ? "Answered"
                : pending(current)
                  ? "Decision needed"
                  : "Next step"}
            </div>
            <h2>{current.next}</h2>
            <p>{current.progressText}</p>
            <dl>
              {[
                ["Goal", current.goal],
                ["Chosen", current.decision],
                ["Rejected", current.rejected],
                ["Updated", current.updated],
                ["ETA", current.eta],
              ].map(
                ([k, v]) =>
                  v && (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ),
              )}
            </dl>
            {current.answer ? (
              <p>
                <b>{demo ? "Simulated answer" : "Answer"}</b>
                <br />
                {current.answer}
              </p>
            ) : (
              pending(current) &&
              (demo ? (
                <div class="choices">
                  <span class="scope">Simulate an answer</span>
                  {(current.id === "pricing"
                    ? [
                        "Stop checkout and flag the item.",
                        "Ask the shopper to remove the item.",
                      ]
                    : ["Accept the wording.", "Request a revised label."]
                  ).map((s) => (
                    <button key={s} onClick={() => decide(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              ) : (
                <pre>
                  baton answer {current.id} {current.key} "Your decision"
                </pre>
              ))
            )}
          </article>
        )}
      </div>
      {demo && (
        <footer>
          <h2>Try it locally</h2>
          <p>
            Use Node.js 24 and Git on macOS or Linux. Run the synthetic fixture
            without starting an agent. The demo resets on reload.
          </p>
          <pre>{quick}</pre>
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(quick);
                copy("Copied");
              } catch {
                copy("Select the commands above");
              }
            }}
          >
            {copied}
          </button>{" "}
          <a href={repo + "#local-tasks"}>Worktree setup ↗</a>
        </footer>
      )}
    </div>
  );
}
render(<App />, document.getElementById("app"));
