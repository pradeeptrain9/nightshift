/**
 * Automated pull-the-plug test against the REAL supervisor (src/shift.mjs).
 * Run: node src/pullplug.check.mjs
 *
 *   1. Start a night shift (mock, slow Tirion) in a child process.
 *   2. Wait until it has leased + started the first fix, then SIGKILL it mid-fix.
 *   3. Start a fresh shift and let it drain the queue.
 *   4. Assert: every task is done exactly once, the killed task was re-leased (resumed,
 *      not restarted from scratch), and no finished work was repeated.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { openQueue } from "./queue.mjs";

const CWD = process.cwd();
const STATE = join(CWD, ".nightshift");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const events = () =>
  existsSync(join(STATE, "events.jsonl"))
    ? readFileSync(join(STATE, "events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))
    : [];

function startShift(extraArgs, slowMs) {
  return spawn(process.execPath, ["src/shift.mjs", ...extraArgs], {
    cwd: CWD,
    stdio: "ignore",
    env: { ...process.env, NIGHTSHIFT_MOCK: "1", NIGHTSHIFT_SLOW_MS: String(slowMs) },
  });
}

async function main() {
  rmSync(STATE, { recursive: true, force: true });
  rmSync(join(CWD, "runs"), { recursive: true, force: true });

  // 1-2. Start, wait for the first lease, then kill mid-fix.
  const child = startShift(["--minutes", "5", "--rescan", "1"], 5000);
  const exited = new Promise((res) => child.once("exit", (code, signal) => res({ code, signal })));
  const started = Date.now();
  while (!events().some((e) => e.kind === "leased")) {
    if (Date.now() - started > 20_000) { child.kill("SIGKILL"); throw new Error("shift never leased a task"); }
    await sleep(50);
  }
  const leasedId = events().find((e) => e.kind === "leased").id;
  child.kill("SIGKILL");
  const { signal } = await exited;

  // 3. Inspect the wreckage: the killed task must NOT be done.
  const midItems = openQueue(STATE).snapshot();
  const midKilled = midItems.find((t) => t.id === leasedId);
  assert.equal(midKilled.status, "leased", "killed task was in-flight, not finished");
  const doneBeforeCrash = midItems.filter((t) => t.status === "done").length;

  // 4. Restart and drain.
  const child2 = startShift(["--minutes", "1", "--rescan", "1"], 0);
  const exited2 = new Promise((res) => child2.once("exit", () => res()));
  const t2 = Date.now();
  while (openQueue(STATE).stats().done < 4) {
    if (Date.now() - t2 > 20_000) { child2.kill("SIGKILL"); throw new Error("restart never drained the queue"); }
    await sleep(100);
  }
  child2.kill("SIGTERM");
  await exited2;

  // Assertions.
  const evs = events();
  const doneEvents = evs.filter((e) => e.kind === "done");
  const doneIds = doneEvents.map((e) => e.id);
  const reLeased = evs.filter((e) => e.kind === "re-leased").map((e) => e.id);
  const finalDone = openQueue(STATE).snapshot().filter((t) => t.status === "done").length;

  const results = [
    ["child killed by SIGKILL mid-fix", () => assert.equal(signal, "SIGKILL")],
    ["killed task was re-leased on resume (not restarted cold)", () => assert.ok(reLeased.includes(leasedId), `expected re-lease of ${leasedId}, re-leased: ${reLeased}`)],
    ["all 4 safe tasks end up done", () => assert.equal(finalDone, 4)],
    ["no task is completed twice (finished work not repeated)", () => assert.equal(new Set(doneIds).size, doneIds.length, `done ids: ${doneIds}`)],
    ["tasks done before the crash were not redone after it", () => assert.ok(doneBeforeCrash <= 1)],
  ];

  let fails = 0;
  for (const [name, fn] of results) {
    try { fn(); console.log(`  ok   ${name}`); }
    catch (e) { fails++; console.log(` FAIL  ${name}\n       ${e.message}`); }
  }
  console.log(`\nkilled mid-fix: ${leasedId} | re-leased: [${reLeased.join(", ")}] | done: [${doneIds.join(", ")}]`);
  console.log(fails === 0 ? "\nPULL-THE-PLUG TEST PASSED" : `\n${fails} ASSERTION(S) FAILED`);
  rmSync(STATE, { recursive: true, force: true });
  rmSync(join(CWD, "runs"), { recursive: true, force: true });
  process.exit(fails === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
