# Night Shift — submission video script

**Target length:** 2:45 (hard cap 3:00). **Upload:** YouTube, Public.
**Record at:** 1920×1080, terminal font ≥ 18pt, dark theme, cursor visible.

**The judges need to see 4 things, so hit each out loud:**
1. Built with **Tirion** + **Omega** + **SonarQube Cloud**.
2. Does a **boring dev chore** overnight.
3. Runs **unattended for ≥ 6 h**, keeps a **log**, emits a **morning report**.
4. **Survives a pull-the-plug** (SIGKILL) and resumes.

**One-line pitch (say it in the first 10 s):**
> "Night Shift is an AI crew that fixes your SonarQube tech-debt while you sleep — built with Tirion, Omega and SonarQube Cloud, and it survives a kill."

---

## Before you hit record — setup checklist

```bash
# 1. Tirion on Anthropic Sonnet (Build profile) — provider warning gone
tirion doctor

# 2. demo-target on the pre-fix branch so the smells are on camera
cd ~/Desktop/project/nightshift-demo-target && git checkout demo && git status

# 3. nightshift repo clean, no stale run logs you don't want on screen
cd ~/Desktop/project/nightshift && git status && ls runs/

# 4. Two terminal tabs ready:
#    TAB A = nightshift-demo-target   (Shot 1)
#    TAB B = nightshift               (Shots 2–4)
```

- Close Slack / mail / notifications. Full-screen the terminal.
- Have the SonarCloud issues page open in a browser tab, ready:
  `https://sonarcloud.io/project/issues?id=pradeeptrain9_nightshift-demo-target`
- **After filming Shot 1:** `git checkout main` in demo-target to restore the fixed state.

---

## Shot list (timecoded)

| # | Time | Scene | Beat |
|---|------|-------|------|
| 0 | 0:00–0:12 | Title / pitch | Hook + the 4 requirements named |
| 1 | 0:12–1:05 | Tirion fixes, Sonar confirms | "Built with Tirion + SonarQube" |
| 2 | 1:05–1:55 | The crew works unattended | Omega agents, 6 h log, morning report |
| 3 | 1:55–2:30 | Pull the plug | Crash-safety, resume |
| 4 | 2:30–2:45 | Close | Recap + links + tags |

---

### Shot 0 — Title & pitch (0:00–0:12)

**On screen:** title card — `NIGHT SHIFT` / "An AI crew that clears your tech-debt overnight." Small logos: Tirion · Omega · SonarQube Cloud.

**Voiceover:**
> "Every team has a backlog of boring code smells nobody wants to fix. Night Shift is an AI crew that clears them while you sleep — built with Tirion, Omega and SonarQube Cloud. It runs for hours unattended, writes an honest morning report, and survives having its plug pulled."

---

### Shot 1 — Tirion fixes, SonarQube confirms (0:12–1:05)

*Proves the "built with Tirion" + "SonarQube checks" requirement with a real fix.*

**1a. Before (0:12–0:25).** Browser: SonarCloud issues on `nightshift-demo-target`. Point at the seeded smells. Cut to TAB A, open the smelly source:
```bash
sed -n '1,25p' src/strings.mjs
```
**Voiceover:** "Here's a repo SonarQube flags for real code smells — unused variables, duplicated branches, dead commented-out code."

**1b. Tirion works (0:25–0:50).** Start Tirion, give it the task:
```bash
tirion
```
> Fix the SonarQube code smells in this repo. Smallest change each, no behaviour change. Keep npm test green.

Film Tirion reading the files and editing. **Voiceover:** "Tirion — Sonar's own coding agent, here on Claude Sonnet — reads the files and makes the smallest fix for each."

**1c. After (0:50–1:05).** Show the result:
```bash
git --no-pager diff --stat
npm test
```
**Voiceover:** "Five smells gone, minimal edits, tests still green. SonarQube Cloud's Automatic Analysis re-scans the push and the gate comes back clean — no Vortex, no CI scanner, just the API." *(Flash the clean SonarCloud gate.)*

> **Reset after this shot:** `git checkout main`

---

### Shot 2 — The crew works the night shift (1:05–1:55)

*Proves the Omega agent crew, the ≥6 h unattended run, the log.*

TAB B:
```bash
NIGHTSHIFT_MOCK=1 node src/shift.mjs --minutes 360 --rescan 15
```

**What to point at as the log fills:**
- `scout: seeded N safe task(s)` — the Scout agent read Sonar issues and queued only safe code-smells (never vulnerabilities/blockers).
- `fixer: leased <id>` → `tirion` → `check_gate` → `commit` / `rollback` — the Fixer works one task at a time, commits only when the gate passes.
- `heartbeat` lines — it's alive and idle-waiting, scheduled to run the full 6 hours.

**Voiceover:** "Two Omega agents run the shift. The Scout reads SonarQube and queues only the safe smells. The Fixer leases one task, calls Tirion, re-checks the gate, and commits only if it's green — otherwise it rolls back. It's scheduled for six hours, unattended, and everything lands in a timestamped log."

Then the morning report:
```bash
NIGHTSHIFT_MOCK=1 node src/report.mjs
cat runs/morning-report.md
```
**Voiceover:** "In the morning you get an honest handover — what it fixed, what it parked, and what still needs you."

---

### Shot 3 — Pull the plug (1:55–2:30)

*Proves crash-safety — the SIGKILL survival test.*

```bash
npm test
```
**Voiceover:** "The night shift has to survive a crash. This test starts the real supervisor, SIGKILLs it mid-fix — no cleanup, no warning — then restarts it."

Point at the output:
- the kill happening mid-task,
- on restart: `resume: reclaimed N in-flight task(s)`,
- assertions pass, and **a task already done is never redone.**

**Voiceover:** "On restart it reclaims the in-flight task from its durable queue, finishes the work, and never repeats what was already committed. Pull the plug — it just picks up where it left off."

*(Optional live version: `node src/shift.mjs --minutes 360`, Ctrl-C / kill the terminal mid-task, rerun, show the resume line.)*

---

### Shot 4 — Close (2:30–2:45)

**On screen:** end card with the repo + SonarCloud links.

**Voiceover:** "Night Shift — Tirion does the fixing, Omega runs the crew, SonarQube Cloud is the judge of done. It works the night shift so you don't have to."

**End card text:**
```
github.com/pradeeptrain9/nightshift
SonarCloud gate: green
Built with Tirion · Omega · SonarQube Cloud
#NightShift  @SonarSource  @FutureAGI_  @WeMakeDevs
```

---

## Full voiceover (read-through, ~140 words → ~2:40 at a calm pace)

> Every team has a backlog of boring code smells nobody wants to fix. Night Shift is an AI crew that clears them while you sleep — built with Tirion, Omega and SonarQube Cloud. It runs for hours unattended, writes an honest morning report, and survives having its plug pulled.
>
> Here's a repo SonarQube flags for real code smells. Tirion — on Claude Sonnet — reads the files and makes the smallest fix for each. Five smells gone, tests green, the gate comes back clean.
>
> Two Omega agents run the shift. The Scout queues only safe smells; the Fixer calls Tirion, re-checks the gate, and commits only if it's green. Six hours, unattended, all logged. In the morning you get an honest handover.
>
> And it has to survive a crash. We SIGKILL the supervisor mid-fix — on restart it reclaims the task, finishes it, and never redoes what's done.
>
> Night Shift. It works the night shift so you don't have to.

---

## Editing notes

- Cut dead air between commands — jump-cut to each command's output.
- Keep each on-screen command visible ≥ 1.5 s before its output scrolls.
- Lower-third labels for each shot: "1 · Tirion + SonarQube", "2 · The crew", "3 · Pull the plug".
- If over 3:00, trim Shot 1b (speed-ramp Tirion's thinking) and the `cat morning-report.md` tail first.
- Background music: low, no lyrics, duck under voiceover.

## Submission checklist (after upload)

- [ ] Video Public on YouTube, link in the project page
- [ ] `runs/run-*.log` with the 6 h proof committed to the repo
- [ ] SonarCloud link on the project page, gate green
- [ ] Feedback form on Tirion + Omega
- [ ] (bonus) X + LinkedIn posts tagging @SonarSource @FutureAGI_ @WeMakeDevs
- [ ] (bonus) star Omega on GitHub for the HomeView draw
