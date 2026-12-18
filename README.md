# 🌙 Night Shift — a crash-safe SonarQube tech-debt crew

Two AI agents that take the night shift: they clear your SonarQube backlog while you sleep, and the
work still holds up in the morning. Built with **Tirion** (the fix-writer), run on **Omega**
(the agent runtime), gated by **SonarQube Cloud** (nothing is kept unless the quality gate is green).

[![Quality Gate](https://sonarcloud.io/api/project_badges/measure?project=pradeeptrain9_nightshift&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=pradeeptrain9_nightshift)

> Submission for the WeMakeDevs **Night Shift** hackathon.

---

## What the crew does

| Agent | Role | Hands off |
| --- | --- | --- |
| **Scout** | Surveys the project's open SonarQube issues, decides which are *safe* to touch unattended (dull code smells — never security, never blocker/critical), and seeds a durable work queue. | → the queue |
| **Fixer** | Leases one task, hands the fix to **Tirion** (`tirion --prompt`), then **re-reads the SonarQube quality gate** for the fix branch. | → commit if green |

The decision to keep a fix is made **deterministically from the real gate result**, not from anything
the model says — the LLM narrates, the engine decides, and it **fails closed**. The Scout reads
SonarQube and acts on it; the Fixer hands every change to Tirion and nothing is committed until
SonarQube passes it. That is the hackathon's **"Best"** tier of tool cooperation.

```
         ┌─────────┐   safe issues    ┌───────────────┐   one task     ┌──────────┐
 Sonar ─▶│  Scout  │ ───────────────▶ │ crash-safe    │ ─────────────▶ │  Fixer   │
 issues  └─────────┘                  │ work queue    │                └────┬─────┘
                                       │ (.nightshift) │                     │ tirion --prompt
                                       └───────────────┘                     ▼
                                              ▲                         ┌──────────┐
                                              │  commit if gate green   │  Tirion  │
                                              └─────────────────────────┤  + Sonar │
                                                                        └──────────┘
```

## Crash-safe by design (the pull-the-plug test)

All progress lives in `.nightshift/` and is written atomically (temp file + `rename`). A task is marked
`done` **only** after its fix branch commits with a green gate. Kill the process at any moment and start
it again:

- **done** tasks are never handed out again — finished work is not repeated;
- the **in-flight** task is reclaimed on the next boot (a surviving lease under our own id means the
  previous supervisor died) and picked up where it stopped.

This is proven automatically against the real supervisor:

```bash
npm test
```

```
  ok   child killed by SIGKILL mid-fix
  ok   killed task was re-leased on resume (not restarted cold)
  ok   all 4 safe tasks end up done
  ok   no task is completed twice (finished work not repeated)
  ok   tasks done before the crash were not redone after it
PULL-THE-PLUG TEST PASSED
```

## Quickstart (keyless — no API key, no SonarQube, no Tirion)

```bash
npm install
NIGHTSHIFT_MOCK=1 node src/shift.mjs --minutes 1 --rescan 1
NIGHTSHIFT_MOCK=1 node src/report.mjs
```

In mock mode a scripted model drives the agents, `fixtures/sonar-issues.json` stands in for the
SonarQube API, and the quality gate flips from red to green as fixes land — so the whole night shift,
including the crash/resume, is reproducible on any machine with nothing to configure.

See a sample handover at [`docs/sample-morning-report.md`](docs/sample-morning-report.md).

## Real mode

```bash
cp .env.example .env      # fill in the values below, then `source .env`
```

| Variable | What it enables |
| --- | --- |
| `SONAR_TOKEN`, `SONAR_PROJECT_KEY` | The crew reads your real SonarQube issues + quality gate. |
| `NIGHTSHIFT_MODEL` + vendor key | The Scout/Fixer run on a real model (`anthropic:…`, `openai:…`, `google:…`). |
| `NIGHTSHIFT_REPO` | The repo the Fixer works in, where `tirion --prompt` runs. |

```bash
node src/shift.mjs --repo /path/to/your/repo --minutes 360   # a full overnight shift
node src/report.mjs                                           # the morning handover
```

Connect the repo to SonarQube Cloud and Tirion to Vortex (`/config vortex`) so every change Tirion
writes is checked by SonarQube as you go — see the hackathon setup steps.

## The morning report

An honest handover: what was fixed, what was **parked** for a human, where it **crashed and resumed**,
and what **needs you**. Failures and the resume are shown, not hidden.

## How this maps to the Night Shift requirements

- **Built with Tirion** — the Fixer calls `tirion --prompt`; SonarQube (Vortex) checks what it writes. *(connect Tirion in your demo)*
- **Runs on Omega** — Scout and Fixer are Omega agents (`runAgent`, `@future-agi/omega-core`) with distinct roles that hand work to each other.
- **Agents read SonarQube and act on it** — Scout triages the issue list; Fixer obeys the quality gate.
- **Crash-safe** — atomic durable queue; `npm test` is the pull-the-plug proof.
- **6-hour unattended run** — `--minutes 360`; timestamped logs stream to `runs/run-<ISO>.log`.
- **SonarQube quality gate passes on main** — green via SonarCloud Automatic Analysis ([project](https://sonarcloud.io/summary/new_code?id=pradeeptrain9_nightshift)); CI runs the crash-safety tests on every push.

## Layout

```
src/queue.mjs           crash-safe durable work queue (atomic writes, leases, reclaim)
src/tools.mjs           Omega tools: fetch_sonar_issues, check_gate, run_tirion, git (real + keyless mock)
src/agents.mjs          Scout + Fixer Omega agents
src/shift.mjs           the supervisor: scout → lease-loop → commit/rollback, 6h window, logs
src/report.mjs          the morning handover
src/queue.check.mjs     queue self-check
src/pullplug.check.mjs  SIGKILL-the-real-supervisor resume proof
fixtures/               keyless mock data
```
