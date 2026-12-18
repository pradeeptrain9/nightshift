/**
 * The night-shift crew: two Omega agents with distinct roles that hand work to each other
 * through the crash-safe queue.
 *
 *   Scout  — surveys SonarQube issues + coverage, decides what is safe to touch overnight,
 *            and seeds the queue. (Reads Sonar, acts on it.)
 *   Fixer  — takes one task, hands the fix to Tirion, then RE-READS the SonarQube quality
 *            gate and only reports pass when the gate is actually green.
 *
 * Decisions that are hard to undo (git commit / rollback) are made deterministically by the
 * supervisor from the real gate result, never from model prose — the LLM narrates, the engine
 * decides, and we fail closed. The agents run keyless (scripted model) when no NIGHTSHIFT_MODEL
 * is set, exactly like Omega's own examples, so the whole shift is reproducible with no keys.
 */
import { runAgent } from "@future-agi/omega-core";
import { scriptedModel } from "@future-agi/omega-core/testing";
import { fetchSonarIssues, checkGate, runTirion } from "./tools.mjs";

const LIVE_MODEL = process.env.NIGHTSHIFT_MODEL; // e.g. "anthropic:claude-sonnet-4-6"

/** Pull the result of one tool call out of a finished run (ground truth from the tool, not prose). */
function toolResult(run, name) {
  const hit = (run.toolResults ?? []).find((t) => t.name === name && t.ok);
  return hit ? hit.content : null;
}

// ---- Scout -----------------------------------------------------------------

export async function runScout(queue, { limit = 25 } = {}) {
  const instructions =
    "You are the Scout on a night-shift dev crew. Call fetch_sonar_issues to survey the project's open " +
    "SonarQube issues. Then, in two sentences, report how many are safe to auto-fix overnight and what you " +
    "are leaving for a human. Never recommend touching security or blocker/critical issues unattended.";

  let providers, model;
  if (LIVE_MODEL) {
    model = LIVE_MODEL;
  } else {
    const p = scriptedModel({
      id: "scout-scripted",
      turns: [
        { content: "", toolCalls: [{ id: "s1", name: "fetch_sonar_issues", arguments: { limit } }] },
        () => ({ content: "Surveyed the backlog. Seeding the safe code-smell fixes and leaving vulnerabilities, blockers and critical issues for a human." }),
      ],
    });
    providers = [p];
    model = p.id;
  }

  const run = await runAgent(
    { name: "Scout", instructions, model, tools: [fetchSonarIssues] },
    "Survey the project's SonarQube backlog and propose a safe overnight fix queue.",
    providers ? { providers } : undefined,
  );

  const survey = toolResult(run, "fetch_sonar_issues") ?? { issues: [], count: 0, mock: true };
  const safe = survey.issues.filter((i) => i.safe);
  const tasks = safe.map((i) => ({
    id: `fix-${i.key}`,
    kind: "sonar-fix",
    title: i.message,
    issue: i,
  }));
  const seeded = queue.seed(tasks);
  return { mock: survey.mock, note: run.content, surveyed: survey.count, safe: safe.length, seeded };
}

// ---- Fixer -----------------------------------------------------------------

/**
 * Drive one task. `branch` is the fix branch the supervisor already created; the Fixer passes it
 * to check_gate so the gate is read for the work it just did. Returns the real gate verdict.
 */
export async function runFixer(task, { repo, branch }) {
  const issue = task.issue;
  const instruction =
    `Fix this SonarQube ${issue.type} (rule ${issue.rule}) in ${issue.file}` +
    (issue.line ? ` around line ${issue.line}` : "") + `: ${issue.message}. ` +
    "Make the smallest change that resolves it. Do not change behaviour or public APIs.";

  const fixerInstructions =
    "You are the Fixer on a night-shift dev crew. For the one issue you are given: (1) call run_tirion to " +
    "hand the fix to Tirion, then (2) call check_gate for the fix branch to confirm SonarQube's quality gate. " +
    "Report in one sentence whether the gate passed. Never claim success without checking the gate.";

  let providers, model;
  if (LIVE_MODEL) {
    model = LIVE_MODEL;
  } else {
    const p = scriptedModel({
      id: "fixer-scripted",
      turns: [
        { content: "", toolCalls: [{ id: "t1", name: "run_tirion", arguments: { repo, instruction, timeoutMs: 600000 } }] },
        { content: "", toolCalls: [{ id: "t2", name: "check_gate", arguments: { branch } }] },
        () => ({ content: "Handed the fix to Tirion and re-read the SonarQube quality gate." }),
      ],
    });
    providers = [p];
    model = p.id;
  }

  const run = await runAgent(
    { name: "Fixer", instructions: fixerInstructions, model, tools: [runTirion, checkGate] },
    `Fix: ${instruction}\nFix branch: ${branch}\nRepo: ${repo}`,
    providers ? { providers } : undefined,
  );

  const tirion = toolResult(run, "run_tirion") ?? { applied: false };
  const gate = toolResult(run, "check_gate") ?? { passed: false, status: "NONE" };
  return { passed: gate.passed === true, tirion, gate, note: run.content };
}
