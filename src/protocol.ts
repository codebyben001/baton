import { z } from "zod";
import matter from "gray-matter";
import { load, JSON_SCHEMA } from "js-yaml";
import { createHash } from "node:crypto";

export const ID = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
export const text = z
  .string()
  .trim()
  .min(1)
  .max(400)
  .regex(/^[^\x00-\x1f\x7f]+$/);
const time = z.iso
  .datetime({ offset: true })
  .refine((t) => Number.isFinite(Date.parse(t)));
const fields = z
  .strictObject({
    id: ID,
    state: z.enum(["working", "blocked", "review", "done"]),
    milestone: text,
    progress: z.number().int().min(0).max(100),
    eta: time.optional(),
    updated: time,
    needs_human: z.boolean(),
  })
  .refine((v) => v.needs_human === ["blocked", "review"].includes(v.state));
export type Header = z.infer<typeof fields>;
export type Body = {
  goal: string;
  decision: string;
  rejected: string;
  progressText: string;
  next: string;
};
export type Task = Header & Body;
export function encode(t: Task) {
  const { goal, decision, rejected, progressText, next, ...meta } = t;
  return matter.stringify(
    [
      "## Goal",
      goal,
      "## Decisions",
      "Chosen: " + decision,
      "Rejected: " + rejected,
      "## Progress",
      progressText,
      "## Next step",
      next,
    ].join("\n"),
    fields.parse(meta),
  );
}
export function parse(raw: string, id: string): Task {
  if (Buffer.byteLength(raw) > 16384) throw Error("Oversized checkpoint");
  const parts = /^---\n([\s\S]+?)\n---\n([\s\S]+)$/.exec(
    raw.replaceAll("\r\n", "\n"),
  );
  if (!parts) throw Error("Missing YAML header");
  // Never dispatch an input-selected language to a gray-matter engine.
  const meta = fields.parse(load(parts[1], { schema: JSON_SCHEMA }));
  if (meta.id !== ID.parse(id)) throw Error("Mismatched task");
  const body =
    /^## Goal\n(.+)\n## Decisions\nChosen: (.+)\nRejected: (.+)\n## Progress\n(.+)\n## Next step\n(.+)$/.exec(
      parts[2].trim().replace(/\n\n+/g, "\n"),
    );
  if (!body) throw Error("Invalid checkpoint sections");
  const [goal, decision, rejected, progressText, next] = body
    .slice(1)
    .map((v) => text.parse(v));
  if (decision === rejected)
    throw Error("Name a distinct rejected alternative");
  return { ...meta, goal, decision, rejected, progressText, next };
}
export const decisionKey = (t: Task) =>
  createHash("sha256")
    .update(JSON.stringify([t.id, t.state, t.milestone, t.next]))
    .digest("hex")
    .slice(0, 16);
export type Row = Task & { stale: boolean; key: string; answer?: string };
export function row(t: Task, now: number, answer?: string): Row {
  const age = now - Date.parse(t.updated);
  if (age < -60000) throw Error("Checkpoint dated in the future");
  return {
    ...t,
    stale: t.state === "working" && age >= 30 * 60000,
    key: decisionKey(t),
    answer,
  };
}
export const inbox = (rows: Row[]) =>
  rows.filter((r) => r.needs_human && !r.answer);
export function line(r: Row) {
  return [
    r.id,
    r.state,
    r.progress + "%",
    r.milestone,
    r.stale ? "STALE" : "",
    r.answer ? "answered" : r.needs_human ? "needs human" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
export function snapshot(rows: Row[]) {
  return (
    "# Baton\n\n" +
    rows
      .map(
        (r) =>
          "- " +
          line(r) +
          "\n  - Updated " +
          r.updated +
          (r.eta ? " · ETA " + r.eta : "") +
          "\n  - " +
          r.next +
          (r.answer ? "\n  - Answer: " + r.answer : ""),
      )
      .join("\n") +
    "\n"
  );
}
