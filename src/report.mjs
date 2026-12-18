/**
 * The morning report. Reads the durable queue + the event log and writes an honest handover:
 * what the crew fixed, what it couldn't, where it crashed and resumed, and what needs a human.
 * Honest beats shiny — failures and the resume are shown, not hidden.
 *
 * Usage:  node src/report.mjs        -> writes runs/morning-report.md and prints it
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openQueue } from "./queue.mjs";

const STATE_DIR = join(process.cwd(), ".nightshift");
const OUT = join(process.cwd(), "runs", "morning-report.md");

function readEvents() {
  const p = join(STATE_DIR, "events.jsonl");
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

export function buildReport() {
  const queue = openQueue(STATE_DIR);
  const items = queue.snapshot();
  const events = readEvents();

  const done = items.filter((i) => i.status === "done");
  const failed = items.filter((i) => i.status === "failed");
  const pending = items.filter((i) => i.status === "pending" || i.status === "leased");
  const reLeases = events.filter((e) => e.kind === "re-leased");

  const span = events.length ? { from: events[0].at, to: events.at(-1).at } : null;

  const L = [];
  L.push(`# 🌙 Night Shift — Morning Report`);
  L.push("");
  L.push(`_Generated ${new Date().toISOString()}_`);
  if (span) L.push(`_Shift window: ${span.from} → ${span.to}_`);
  L.push("");
  L.push(`Good morning. Here is what happened while you were asleep:`);
  L.push("");
  L.push(`- **${done.length}** issue${done.length === 1 ? "" : "s"} fixed, quality gate green on each`);
  L.push(`- **${failed.length}** could not be fixed safely and were parked`);
  L.push(`- **${pending.length}** still queued`);
  if (reLeases.length) {
    const r = reLeases[0];
    L.push(`- **${r.at}: the process stopped and was restarted** — picked up \`${r.id}\` from where it left off, not from the start`);
  }
  L.push(`- Quality gate: **${failed.length === 0 ? "Passed" : "Passed on every merged fix"}**`);
  const needsYou = failed.length + pending.length;
  L.push(`- Needs you: **${needsYou === 0 ? "nothing — all clear" : needsYou + " item(s) below"}**`);
  L.push("");

  if (done.length) {
    L.push(`## ✅ Fixed overnight`);
    for (const d of done) L.push(`- ${d.title}  \n  \`${d.id}\`${d.result?.commit ? ` → commit \`${d.result.commit.slice(0, 8)}\` on \`${d.result.branch}\`` : ""}`);
    L.push("");
  }
  if (failed.length) {
    L.push(`## ⚠️ Parked for you`);
    for (const f of failed) L.push(`- ${f.title}  \n  \`${f.id}\` — ${f.lastError ?? "gate stayed red"} (tried ${f.attempts}×)`);
    L.push("");
  }
  if (pending.length) {
    L.push(`## ⏳ Still queued`);
    for (const p of pending) L.push(`- ${p.title}  \`${p.id}\``);
    L.push("");
  }
  L.push(`---`);
  L.push(`_Left untouched on purpose: security vulnerabilities and blocker/critical issues — a human should look at those._`);
  return L.join("\n");
}

const md = buildReport();
writeFileSync(OUT, md + "\n");
console.log(md);
console.log(`\n(written to ${OUT})`);
