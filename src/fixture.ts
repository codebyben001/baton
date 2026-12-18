import { type Task, row, encode, parse } from "./protocol.js";
const updated = "2026-01-05T10:00:00Z";
export const tasks: Task[] = [
  {
    id: "cart",
    state: "working",
    progress: 60,
    milestone: "Receipt layout",
    updated,
    eta: "2026-01-05T10:25:00Z",
    needs_human: false,
    goal: "Show an itemized receipt on a narrow screen.",
    decision: "Wrap long item names.",
    rejected: "Truncate names and hide product variants.",
    progressText: "A long name wraps without pushing the price off screen.",
    next: "Check the layout with a larger text size.",
  },
  {
    id: "pricing",
    state: "blocked",
    progress: 45,
    milestone: "Missing prices",
    updated,
    needs_human: true,
    goal: "Prevent accidental free orders.",
    decision: "Keep missing prices distinct from an explicit zero.",
    rejected: "Default every missing price to zero.",
    progressText:
      "A missing amount currently becomes zero. A free item also has a zero price.",
    next: "Should checkout stop when a price is missing?",
  },
  {
    id: "receipt",
    state: "review",
    progress: 100,
    milestone: "Tax label",
    updated,
    needs_human: true,
    goal: "Match the tax label on the receipt and checkout.",
    decision: "Use “Tax” in both views.",
    rejected: "Keep “Fee” on the receipt.",
    progressText: "The sample receipt says “Tax”. The checkout copy matches.",
    next: "Is the new receipt wording ready for handoff?",
  },
];
export const fixture = () =>
  tasks.map((t) => row(parse(encode(t), t.id), Date.parse(updated)));
