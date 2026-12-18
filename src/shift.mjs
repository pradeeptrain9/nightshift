/**
 * The night-shift supervisor. Runs unattended for a window (default 6h):
 *
 *   1. If the queue is empty, the Scout surveys SonarQube and seeds it.
 *   2. Lease one task at a time; the Fixer hands it to Tirion and re-reads the gate.
 *   3. Gate green  -> commit the fix branch, mark the task done.
 *      Gate red    -> roll the branch back, let the queue retry or park it.
 *   4. When the queue drains, heartbeat and re-scout every `rescanMs` until the window ends.
 *
 * All progress lives in .nightshift/ (atomic writes). Kill this process at any moment and start
 * it again: done tasks are never redone, the in-flight task is re-leased, and git's committed
 * fixes are the real done-marker. Logs stream to runs/run-<ISO>.log and to stdout.
 *
 * Usage:  node src/shift.mjs --repo <path> --minutes 360 [--rescan 15] [--once]
 *         NIGHTSHIFT_MOCK=1 node src/shift.mjs --minutes 360      (keyless, no git, no Tirion)
 */
import { mkdirSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { openQueue } from "./queue.mjs";
import { runScout, runFixer } from "./agents.mjs";
import { MOCK, gitTools } from "./tools.mjs";

const STATE_DIR = join(process.cwd(), ".nightshift");
const RUNS_DIR = join(process.cwd(), "runs");

function parseArgs(argv) {
  const a = { minutes: 360, rescan: 15, once: false, repo: process.env.NIGHTSHIFT_REPO ?? process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--repo") a.repo = argv[++i];
    else if (argv[i] === "--minutes") a.minutes = Number(argv[++i]);
    else if (argv[i] === "--rescan") a.rescan = Number(argv[++i]);
    else if (argv[i] === "--once") a.once = true;
  }
  return a;
}

function makeLogger() {
  mkdirSync(RUNS_DIR, { recursive: true });
  const file = join(RUNS_DIR, `run-${new Date().toISOString().replace(/[:.]/g, "-")}.log`);
  return (msg, extra) => {
    const line = `${new Date().toISOString()}  ${msg}${extra ? "  " + JSON.stringify(extra) : ""}`;
    appendFileSync(file, line + "\n");
    console.log(line);
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function workOneTask(queue, task, { repo, log }) {
  const git = MOCK ? null : gitTools(repo);
  const base = MOCK ? "main" : await git.currentBranch();
  const branch = MOCK ? `nightshift-fix/${task.id}` : await git.createFixBranch(task.id);
  log(`fixer: start ${task.id}`, { attempt: task.attempts, branch });

  let result;
  try {
    result = await runFixer(task, { repo, branch });
  } catch (e) {
    if (git) await git.rollback(base);
    queue.fail(task.id, e);
    log(`fixer: error ${task.id}`, { error: e.message });
    return;
  }

  if (result.passed) {
    let commit = null;
    if (git && (await git.hasChanges())) commit = await git.commit(`nightshift: fix ${task.title} [${task.id}]`);
    if (git) await git.rollback(base); // leave the fix on its branch, return to base for the next task
    queue.complete(task.id, { branch, commit, gate: "passed", tirion: result.tirion?.applied ?? false });
    log(`fixer: DONE ${task.id} gate=passed`, { branch, commit });
  } else {
    if (git) await git.rollback(base);
    queue.fail(task.id, result.note || "quality gate red");
    log(`fixer: gate RED ${task.id}, rolled back`, { status: result.gate?.status });
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const log = makeLogger();
  mkdirSync(STATE_DIR, { recursive: true });
  const queue = openQueue(STATE_DIR);

  // Resume half of the pull-the-plug test: a lease still held under our own id means the previous
  // supervisor died mid-fix. Reclaim it now so the interrupted task is picked up, not lost.
  const reclaimed = queue.reclaim("supervisor");
  if (reclaimed.length) log(`resume: reclaimed ${reclaimed.length} in-flight task(s) from a prior crash`, { reclaimed });

  const deadline = Date.now() + args.minutes * 60_000;
  let stopping = false;
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => { stopping = true; log(`signal ${sig}: stopping cleanly; state is on disk`); });
  }

  log(`night shift start`, { mock: MOCK, repo: args.repo, minutes: args.minutes, state: STATE_DIR });

  let active = true;
  while (active) {
    if (stopping || Date.now() >= deadline) { active = false; break; }
    if (queue.stats().total === 0 || queue.stats().pending + queue.stats().leased === 0) {
      // Nothing to do: (re)survey with the Scout.
      const scout = await runScout(queue);
      log(`scout: surveyed ${scout.surveyed}, safe ${scout.safe}, seeded ${scout.seeded}`, { note: scout.note });
    }

    const task = queue.lease("supervisor", { ttlMs: 20 * 60_000 });
    if (task) {
      await workOneTask(queue, task, { repo: args.repo, log });
      if (args.once) break;
      continue;
    }

    // Queue drained. One-shot mode is done; otherwise heartbeat and wait to re-scout.
    if (args.once) break;
    log(`idle: queue drained`, queue.stats());
    const wait = Math.min(args.rescan * 60_000, Math.max(0, deadline - Date.now()));
    for (let waited = 0; waited < wait; waited += 1_000) {
      if (stopping) break;                             // a signal stops us promptly
      await sleep(1_000);
      if (waited > 0 && waited % 60_000 === 0) log(`heartbeat`, queue.stats());
    }
  }

  log(`night shift end`, queue.stats());
}

main().catch((e) => { console.error(e); process.exit(1); });
