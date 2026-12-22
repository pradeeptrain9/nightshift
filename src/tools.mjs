/**
 * The outside world, as Omega tools. The Scout and Fixer agents can only touch the
 * world through these, so the runtime checks every call before it runs.
 *
 * Everything degrades to a keyless MOCK when creds are missing or NIGHTSHIFT_MOCK=1,
 * mirroring Omega's own keyless examples: judges can run the whole night shift with no
 * SonarQube token and no Tirion install, and still see the pull-the-plug test.
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { tool } from "@future-agi/omega-core";

const run = promisify(execFile);

const SONAR_HOST = process.env.SONAR_HOST ?? "https://sonarcloud.io";
const SONAR_TOKEN = process.env.SONAR_TOKEN;
const SONAR_PROJECT = process.env.SONAR_PROJECT_KEY;
export const MOCK = process.env.NIGHTSHIFT_MOCK === "1" || !SONAR_TOKEN || !SONAR_PROJECT;

const fixtures = (name) => {
  const p = join(process.cwd(), "fixtures", name);
  if (!existsSync(p)) throw new Error(`mock mode needs fixtures/${name} (none found at ${p})`);
  return JSON.parse(readFileSync(p, "utf8"));
};

async function sonarGet(path, params) {
  const url = new URL(`${SONAR_HOST}/api/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  // SonarCloud user tokens authenticate as basic-auth username with an empty password.
  const auth = "Basic " + Buffer.from(`${SONAR_TOKEN}:`).toString("base64");
  const res = await fetch(url, { headers: { Authorization: auth } });
  if (!res.ok) throw new Error(`SonarQube ${path} -> ${res.status} ${res.statusText}`);
  return res.json();
}

/** Issues the quality gate cares about, with a conservative safe/unsafe tag for the Scout. */
export const fetchSonarIssues = tool({
  name: "fetch_sonar_issues",
  description: "List open SonarQube issues (bugs, code smells, vulnerabilities) for the project, newest first, with a safe-to-auto-fix hint.",
  inputSchema: { limit: "number" },
  execute: async ({ limit = 25 }) => {
    const data = MOCK
      ? fixtures("sonar-issues.json")
      : await sonarGet("issues/search", { componentKeys: SONAR_PROJECT, resolved: "false", ps: String(Math.min(limit, 100)), s: "CREATION_DATE", asc: "false" });
    const issues = (data.issues ?? []).slice(0, limit).map((i) => ({
      key: i.key,
      rule: i.rule,
      type: i.type,                 // BUG | CODE_SMELL | VULNERABILITY
      severity: i.severity,
      message: i.message,
      file: i.component?.split(":").pop() ?? i.component,
      line: i.line ?? null,
      effort: i.effort ?? null,
      safe: isSafe(i),              // our conservative auto-fix gate
    }));
    return { mock: MOCK, count: issues.length, issues };
  },
});

/** Only the dull, low-blast-radius stuff is auto-fixable overnight. Everything else -> human. */
function isSafe(issue) {
  const safeTypes = new Set(["CODE_SMELL"]);
  const unsafeRules = /sql|security|auth|crypto|injection|xss|csrf|deserial|path-traversal/i;
  if (issue.type === "VULNERABILITY") return false;        // never touch security unattended
  if (unsafeRules.test(issue.rule ?? "")) return false;
  if (["BLOCKER", "CRITICAL"].includes(issue.severity)) return false; // too risky while nobody watches
  return safeTypes.has(issue.type);
}

/** Current quality-gate verdict for the project (or a branch). This is the merge gate. */
export const checkGate = tool({
  name: "check_gate",
  description: "Read the SonarQube quality-gate status for the project on a branch. Returns passed=true only when the gate is green.",
  inputSchema: { branch: "string" },
  execute: async ({ branch }) => {
    const data = MOCK
      ? mockGate(branch)
      : await sonarGet("qualitygates/project_status", branch ? { projectKey: SONAR_PROJECT, branch } : { projectKey: SONAR_PROJECT });
    const status = data.projectStatus?.status ?? "NONE";
    const failed = (data.projectStatus?.conditions ?? []).filter((c) => c.status === "ERROR")
      .map((c) => ({ metric: c.metricKey, actual: c.actualValue, op: c.comparator, threshold: c.errorThreshold }));
    return { mock: MOCK, passed: status === "OK", status, failedConditions: failed };
  },
});

// In mock mode the gate is RED before any fix lands and GREEN once the branch name carries
// our fix marker, so the demo shows the gate flipping without a live SonarQube project.
function mockGate(branch) {
  const green = typeof branch === "string" && branch.includes("nightshift-fix");
  return { projectStatus: { status: green ? "OK" : "ERROR", conditions: green ? [] : [{ metricKey: "new_maintainability_rating", status: "ERROR", actualValue: "2", comparator: "GT", errorThreshold: "1" }] } };
}

/**
 * Hand a fix to Tirion. `tirion --prompt` runs the coding agent with no chat window, so an
 * Omega agent can call it like any other command (SonarQube checks the code it writes).
 * Mock mode skips Tirion and marks the branch so the mock gate turns green.
 */
export const runTirion = tool({
  name: "run_tirion",
  description: "Ask Tirion (the Sonar coding agent) to fix one SonarQube issue in the target repo. Returns what it changed.",
  inputSchema: { repo: "string", instruction: "string", timeoutMs: "number" },
  execute: async ({ repo, instruction, timeoutMs = 10 * 60_000 }) => {
    if (MOCK) {
      // Optional slow mock, so the pull-the-plug test can kill the process mid-fix.
      const slow = Number(process.env.NIGHTSHIFT_SLOW_MS ?? 0);
      if (slow > 0) await new Promise((r) => setTimeout(r, slow));
      return { mock: true, applied: true, note: "mock Tirion: pretended to apply the fix" };
    }
    // Headless Tirion: --prompt runs with no chat window, --format result-json prints one JSON
    // object (final_text, outcome, session_id, usage) last on stdout, --timeout lets it wrap up
    // before our hard kill. Set TIRION_ACCESS (e.g. an edit-without-asking level) for truly
    // unattended overnight runs so a permission prompt never stalls the shift.
    const timeoutSec = Math.max(30, Math.floor(timeoutMs / 1000) - 15);
    const args = ["--prompt", instruction, "--format", "result-json", "--timeout", String(timeoutSec)];
    if (process.env.TIRION_ACCESS) args.push("--access", process.env.TIRION_ACCESS);
    try {
      const { stdout } = await run("tirion", args, { cwd: repo, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 });
      let outcome = null, final = null;
      try { const o = JSON.parse(stdout.trim().split("\n").pop()); outcome = o.outcome; final = o.final_text; } catch { /* non-JSON output: keep raw */ }
      return { mock: false, applied: true, outcome, output: (final ?? stdout).slice(-4000) };
    } catch (e) {
      // Timeout or non-zero exit: report, let the Fixer roll back and the queue retry.
      return { mock: false, applied: false, error: e.message, output: (e.stdout ?? "").slice(-2000) };
    }
  },
});

/** Git effects the Fixer uses to commit a green fix or roll back a bad one. */
export function gitTools(repo) {
  const git = (args) => run("git", args, { cwd: repo, maxBuffer: 8 * 1024 * 1024 });
  return {
    async currentBranch() { return (await git(["rev-parse", "--abbrev-ref", "HEAD"])).stdout.trim(); },
    async createFixBranch(id) {
      const name = `nightshift-fix/${id}`;
      await git(["checkout", "-B", name]);
      return name;
    },
    async hasChanges() { return (await git(["status", "--porcelain"])).stdout.trim().length > 0; },
    async commit(message) {
      await git(["add", "-A"]);
      await git(["commit", "-m", message, "--no-verify"]);
      return (await git(["rev-parse", "HEAD"])).stdout.trim();
    },
    async rollback(baseBranch) {
      await git(["checkout", "--", "."]).catch(() => {});
      await git(["checkout", baseBranch]).catch(() => {});
    },
  };
}
