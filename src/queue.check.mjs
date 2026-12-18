/**
 * Assert-based self-check for the crash-safe queue. No test framework.
 * Run: node src/queue.check.mjs
 *
 * Simulates the pull-the-plug scenario at the queue level:
 *   seed -> lease -> (process dies without completing) -> reopen -> lease must re-hand
 *   the SAME task (not lost, not doubled); a completed task is never handed out again.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openQueue } from "./queue.mjs";

const dir = mkdtempSync(join(tmpdir(), "nightshift-queue-"));
let failures = 0;
function check(name, fn) {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (e) { failures++; console.log(` FAIL  ${name}\n       ${e.message}`); }
}

check("seed adds tasks once, dedupes on re-seed", () => {
  const q = openQueue(dir);
  assert.equal(q.seed([{ id: "a" }, { id: "b" }, { id: "c" }]), 3);
  assert.equal(q.seed([{ id: "a" }, { id: "d" }]), 1, "only the new id d is added");
  assert.deepEqual(q.stats(), { pending: 4, leased: 0, done: 0, failed: 0, total: 4 });
});

check("lease hands out tasks in order, done tasks never return", () => {
  const q = openQueue(dir);
  const first = q.lease("worker-1");
  assert.equal(first.id, "a");
  q.complete("a", { gate: "passed" });
  const next = q.lease("worker-1");
  assert.equal(next.id, "b", "a is done, so b is next — a is never handed out again");
});

check("CRASH: a leased task whose worker died is re-leased after reopen", () => {
  // worker-1 holds b with a short TTL, then the process 'dies' (we drop the handle).
  let q = openQueue(dir);
  // b is currently leased from the previous check. Give it an already-expired lease by
  // leasing fresh with ttl 0 is not how it works mid-life, so simulate time passing:
  const afterExpiry = Date.now() + 60 * 60_000; // one hour later
  // Reopen from disk, as a brand new process would:
  q = openQueue(dir);
  const reLeased = q.lease("worker-2", { now: afterExpiry });
  assert.equal(reLeased.id, "b", "b's lease expired, so it comes back to worker-2");
  assert.equal(reLeased.attempts, 2, "attempt count carried across the crash");
});

check("completed work survives a reopen (not repeated)", () => {
  const q = openQueue(dir);
  assert.ok(q.snapshot().find((t) => t.id === "a").status === "done");
});

check("fail retries then parks as failed after MAX_ATTEMPTS", () => {
  const q = openQueue(dir);
  // c: pending. Lease+fail it until it parks.
  let it = q.lease("w");             // attempt 1
  assert.equal(it.id, "c");
  q.fail("c", new Error("boom"));    // back to pending
  it = q.lease("w");                 // attempt 2
  q.fail("c", new Error("boom"));
  it = q.lease("w");                 // attempt 3 == MAX
  q.fail("c", new Error("boom"));    // now parked
  assert.equal(q.snapshot().find((t) => t.id === "c").status, "failed");
});

check("isDrained true only when nothing pending or live-leased", () => {
  const q = openQueue(dir);
  // Remaining: a done, c failed, b leased by worker-2 (live), d pending.
  assert.equal(q.isDrained(), false, "d is still pending");
  const d = q.lease("w");
  assert.equal(d.id, "d");
  q.complete("d");
  // b is still leased live by worker-2 from an hour-ahead clock; with now()=real it is expired-but-leased.
  // isDrained at that far-future time should be true (b expired -> but expired counts as workable!).
  // At real 'now', b's lease (expiresAt ~ now+1h+ttl) is live -> not drained.
  assert.equal(q.isDrained(), false, "b still held live");
});

rmSync(dir, { recursive: true, force: true });
console.log(failures === 0 ? "\nALL QUEUE CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
