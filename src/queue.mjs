/**
 * Crash-safe work queue. The heart of the pull-the-plug test.
 *
 * State lives in one JSON file written atomically (temp file + rename), so a kill
 * mid-write leaves the previous good state intact. Every mutation also appends a
 * line to events.jsonl for a human-readable audit trail.
 *
 * Guarantees:
 *  - A task marked `done` is NEVER handed out again, so finished work is not repeated
 *    after a restart.
 *  - A task `leased` by a worker that died (its lease expired) becomes available again,
 *    so interrupted work is picked up, not lost.
 *
 * This file is deliberately framework-free: it is the durable substrate the Omega
 * agents run on top of. See src/agents.mjs for the Scout/Fixer agents.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";

const MAX_ATTEMPTS = 3;

const statePath = (dir) => join(dir, "queue.json");
const eventsPath = (dir) => join(dir, "events.jsonl");

function loadState(dir) {
  const p = statePath(dir);
  if (!existsSync(p)) return { items: {}, order: [] };
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    // A torn write is impossible with temp+rename, but a totally empty/corrupt file
    // (e.g. disk full on first ever write) should fail closed, not silently reset work.
    throw new Error(`queue state at ${p} is unreadable; refusing to start and lose tasks`);
  }
}

function persist(dir, state) {
  const tmp = `${statePath(dir)}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, statePath(dir)); // atomic on POSIX
}

function logEvent(dir, event) {
  appendFileSync(eventsPath(dir), JSON.stringify({ at: new Date().toISOString(), ...event }) + "\n");
}

export function openQueue(dir) {
  mkdirSync(dir, { recursive: true });
  let state = loadState(dir);

  const save = (event) => {
    persist(dir, state);
    if (event) logEvent(dir, event);
  };

  return {
    /** Add pending tasks. Deduped by id, so re-seeding after a crash never doubles work. */
    seed(tasks) {
      let added = 0;
      for (const t of tasks) {
        if (!t.id) throw new Error("every task needs a stable id");
        if (state.items[t.id]) continue; // already known
        state.items[t.id] = { ...t, status: "pending", attempts: 0, lease: null };
        state.order.push(t.id);
        added++;
      }
      save({ kind: "seeded", added, total: state.order.length });
      return added;
    },

    /**
     * Hand out the next workable task: the first pending one, or one whose lease has
     * expired (its worker died). Returns null when nothing is workable right now.
     */
    lease(owner, { ttlMs = 15 * 60_000, now = Date.now() } = {}) {
      for (const id of state.order) {
        const it = state.items[id];
        const expired = it.status === "leased" && it.lease && it.lease.expiresAt <= now;
        if (it.status === "pending" || expired) {
          it.status = "leased";
          it.attempts += 1;
          it.lease = { owner, leasedAt: now, expiresAt: now + ttlMs };
          save({ kind: expired ? "re-leased" : "leased", id, owner, attempt: it.attempts });
          return it;
        }
      }
      return null;
    },

    /**
     * Reclaim any task still leased by `owner` and return it to pending. A supervisor calls this
     * at boot: if a lease under its own id survives, the previous supervisor died mid-fix, so the
     * work must be picked up now rather than waiting for the lease TTL to expire. This is the
     * restart half of the pull-the-plug test. Safe only for a single supervisor per state dir.
     */
    reclaim(owner, now = Date.now()) {
      const reclaimed = [];
      for (const id of state.order) {
        const it = state.items[id];
        if (it.status === "leased" && it.lease && it.lease.owner === owner) {
          it.status = "pending";
          const heldSince = it.lease.leasedAt;
          it.lease = null;
          logEvent(dir, { kind: "re-leased", id, owner, reason: "owner-restart", heldSinceMs: now - heldSince });
          reclaimed.push(id);
        }
      }
      if (reclaimed.length) persist(dir, state);
      return reclaimed;
    },

    /** Mark a task finished. It will never be handed out again. */
    complete(id, result) {
      const it = state.items[id];
      if (!it) throw new Error(`unknown task ${id}`);
      it.status = "done";
      it.lease = null;
      it.result = result ?? null;
      save({ kind: "done", id, result: result ?? null });
    },

    /** A task failed this attempt: retry until MAX_ATTEMPTS, then park as failed. */
    fail(id, error) {
      const it = state.items[id];
      if (!it) throw new Error(`unknown task ${id}`);
      const msg = error instanceof Error ? error.message : String(error);
      if (it.attempts >= MAX_ATTEMPTS) {
        it.status = "failed";
        it.lease = null;
        it.lastError = msg;
        save({ kind: "failed", id, attempts: it.attempts, error: msg });
      } else {
        it.status = "pending";
        it.lease = null;
        it.lastError = msg;
        save({ kind: "retry", id, attempts: it.attempts, error: msg });
      }
    },

    snapshot() {
      return state.order.map((id) => ({ ...state.items[id] }));
    },

    stats() {
      const s = { pending: 0, leased: 0, done: 0, failed: 0, total: state.order.length };
      for (const id of state.order) s[state.items[id].status]++;
      return s;
    },

    /** True when no task is pending or in-flight — the shift's work is drained. */
    isDrained(now = Date.now()) {
      return !state.order.some((id) => {
        const it = state.items[id];
        if (it.status === "pending") return true;
        if (it.status === "leased" && it.lease && it.lease.expiresAt > now) return true;
        return false;
      });
    },
  };
}

export { MAX_ATTEMPTS };
