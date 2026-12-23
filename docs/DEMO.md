# Demo & submission runbook

Submission closes **Wed 23 Dec, 11:59 PM IST**. This is the fast path.

Repo: https://github.com/pradeeptrain9/nightshift
SonarCloud: https://sonarcloud.io/summary/new_code?id=pradeeptrain9_nightshift (gate **green**)

---

## 0. Prereqs (once)

```bash
tirion auth login --setup      # provider anthropic, model claude-sonnet (Build profile)
```
SonarQube checking comes from SonarCloud **Automatic Analysis** (on for both projects) plus the crew's own `check_gate` API call — no Vortex. Vortex is plan-gated and off for org `pradeeptrain9`; nothing in the demo needs it.

Check: `tirion doctor` should show the provider warning gone.

---

## The 3-minute video — three shots

### Shot 1 — Tirion fixes, SonarQube confirms (the "built with Tirion" requirement)
Use the `nightshift-demo-target` repo — it holds real SonarQube code smells on purpose.
- **Before:** SonarCloud issues page on `nightshift-demo-target` showing the seeded smells (unused vars, identical branches, commented-out code, double semicolon).
- Start Tirion in that repo and give it the real task:
  ```bash
  cd ../nightshift-demo-target
  tirion
  ```
  > Fix the SonarQube code smells in this repo. Smallest change each, no behaviour change. Keep npm test green.
- Film Tirion reading the files, editing, running `npm test` → green.
- **After:** `git diff` (5 smells gone, minimal edits) and the SonarCloud gate on `nightshift-demo-target` back to clean.

This is Tirion (Claude Sonnet) doing the work and SonarQube Cloud checking it, on camera.

### Shot 2 — the crew works the night shift (unattended, with a log)
```bash
NIGHTSHIFT_MOCK=1 node src/shift.mjs --minutes 360 --rescan 15
```
Show `runs/run-<ISO>.log` filling: Scout seeds safe tasks, Fixer clears them gate-green, then heartbeats. Leave it running for the 6-hour log the hackathon asks for. (Keyless/mock so it's reproducible; swap to real in §Win below.)

### Shot 3 — pull the plug
Either the automated proof:
```bash
npm test     # SIGKILLs the live supervisor mid-fix, proves resume
```
…or do it live on camera: start the shift, `Ctrl-C` / kill the terminal mid-task, start it again:
```bash
node src/shift.mjs --minutes 360
```
Point out the log line `resume: reclaimed N in-flight task(s)` and that done tasks are not redone.

### Morning report (the bonus)
```bash
NIGHTSHIFT_MOCK=1 node src/report.mjs
```
Honest handover: fixed / parked / crashed-and-resumed / needs-you.

---

## Win tier — the crew drives REAL Tirion

For "best use of both tools": let the Fixer call real Tirion against a repo that has real SonarQube issues.
```bash
export NIGHTSHIFT_REPO=/path/to/target-repo
export NIGHTSHIFT_MODEL=anthropic:claude-sonnet-4-6
export ANTHROPIC_API_KEY=...
export SONAR_TOKEN=...            # SonarCloud token
export SONAR_PROJECT_KEY=...      # the TARGET repo's Sonar project
export TIRION_ACCESS=...          # access level that edits without prompting (see `tirion --help`)
node src/shift.mjs --repo "$NIGHTSHIFT_REPO" --minutes 360
```
Fixer → real `tirion --prompt` → re-reads the gate → commits only when green. That run log is both the 6-hour proof and the real tool-cooperation story.

---

## Submit (WeMakeDevs project page)

- [x] Public GitHub repo — https://github.com/pradeeptrain9/nightshift
- [x] SonarQube project link, gate green on main
- [ ] 6-hour run log (from Shot 2 or the Win run) — commit `runs/run-*.log`
- [ ] Demo video ≤ 3 min (the three shots above)
- [ ] Feedback form on Tirion + Omega
- [ ] (bonus) X + LinkedIn posts tagging @SonarSource @FutureAGI_ @WeMakeDevs
- [ ] (bonus) star Omega on GitHub for the HomeView draw
