# Daybreak

Daybreak — an overnight maintenance crew for Flakebook

Daybreak is an independent hackathon project, not affiliated with any other product of the same name.

## Flakebook

Flakebook summarizes test histories and compares changes between them, without runtime dependencies. A test with fewer than three runs is `insufficient-data`; otherwise mixed outcomes are `flaky`, all passes are `stable-pass`, and all failures are `stable-fail`. Reports include run totals, failure rates, and status flips in timestamp order (ties keep input order; missing timestamps come last).

Comparisons list added and removed test IDs separately. For IDs in both histories, `newFlaky` means becoming flaky, `recovered` means becoming stable-pass from flaky or stable-fail, `regressed` means going from stable-pass to stable-fail, and `stillFailing` means remaining stable-fail.

## NDJSON input

Write one JSON object per line:

```json
{"testId":"auth.login","suite":"auth","status":"pass","durationMs":42,"timestamp":"2026-02-01T02:00:00Z","runId":"night-01"}
```

`testId` must be a nonblank string and `status` must be `pass` or `fail`. Supply `suite` and `runId` as strings, `durationMs` as a nonnegative number, and `timestamp` as an ISO timestamp with seconds and an explicit time zone. Missing or unusable metadata becomes `null`. Blank lines are ignored; malformed JSON, invalid records, and identical normalized records are skipped and counted separately. An empty file is valid.

## CLI

```sh
node bin/flakebook.js report fixtures/sample-history.ndjson
node bin/flakebook.js report fixtures/sample-history.ndjson --format markdown
node bin/flakebook.js compare fixtures/baseline-history.ndjson fixtures/sample-history.ndjson
```

Both commands accept `--format json|markdown`; the default is JSON. Exit code `0` means the report was produced, even if some lines were skipped. Exit code `2` means an input or usage error, such as a missing file; the error is printed to stderr.

## How the crew works

An Omega workflow runs Scout to triage SonarQube Cloud issues and Steward to review the proposed fix. Both use Tirion CLI ask mode; all code changes are delegated to the Tirion CLI in build mode. The Diff Guardrail rejects out-of-policy changes, including modifications or deletions of existing tests and gate-weakening directives. The crew runs `npm test` before opening a PR. A merge requires Steward approval, a complete review diff, and a passing SonarQube quality gate on the exact PR head SHA. Gate conditions are never weakened to get a merge.

The Omega checkpoint persists workflow progress, and a SQLite effects ledger records external actions. Uncertain effects are quarantined and never replayed automatically. Shifts run without human input and do not wait for interactive approvals.

## Run a cycle or a shift

Use Node.js 24 (minimum 22.18.0) and install dependencies with `npm ci`. Crew cycles require Tirion at `~/.local/bin/tirion` and SonarQube Cloud access. Live mode also needs a clean checkout apart from untracked `runs/`, an `origin` with `main`, and authenticated GitHub access with permission to manage and merge PRs. Dry-run cycles still query Sonar and run Scout and Steward but do not apply fixes.

```sh
node crew/run-shift.mjs --mode dry-run --once --shift-id trial
node crew/run-shift.mjs --mode live --once --shift-id one-cycle
node crew/supervise.mjs --shift-id overnight --duration-min 375 --patrol-min 15 \
  --max-fix-jobs 8 --max-tirion-launches 32 --cycle-mode live --phase1-min 240 --phase2-min 90
```

The supervisor takes an exclusive per-shift lock and resumes the same shift ID without extending its deadline. It runs bounded maintenance cycles in Phase 1, local verification batches in Phase 2 (or earlier when there is nothing to fix), and a main-gate snapshot and Morning Report in Phase 3 before idling. It refreshes the report at the deadline. Live-cycle cleanup may discard tracked edits outside `runs/` and fast-forward `main`; use a dedicated checkout. The supervisor charges two Tirion launches per cycle and one extra when its summary records a branch effect. This is budget accounting, not an independent count of CLI processes.

```sh
node crew/verify-batch.mjs --seed 1001 --batch 1 --out runs/local/verify/batch-1
node crew/morning-report.mjs --shift-id overnight
```

Verification runs the real Flakebook CLI locally on seeded synthetic histories. The Morning Report reads saved evidence and queries Sonar on `main` without calling an LLM. Both the supervisor and Morning Report accept `--repo-dir <path>` (the current directory by default).

## Evidence under `runs/`

- `<shift-id>/supervisor-state.json`: shift window, phase, cycle and batch outcomes, launch accounting, idle periods, and report status.
- `<shift-id>/supervisor-timeline.md`, `supervisor-events.jsonl`, and `heartbeat.jsonl`: human-readable and structured activity and liveness records.
- `<shift-id>/cycles/c<n>.log`: combined child stdout and stderr. Each cycle also writes its Omega checkpoint, SQLite ledger, events, and timeline under `runs/<shift-id>-c<n>/`.
- `<shift-id>/verify/batch-<n>/`: baseline and current NDJSON histories and `result.json`.
- `<shift-id>/morning-report.md` and `summary.json`: shift evidence and current main issues and quality gate. Missing evidence is reported as unknown.

## Tech and tests

Node.js ESM, `node:test`, Omega 1.9.0, Tirion, and SonarQube Cloud. Run `npm test`.

- Cookbook reference: Omega Cookbook 39 (crash-safe checkpoint / resume) informed the checkpoint saver and resume design in `crew/workflow.mjs`.
- Cookbook reference: Omega Cookbook 41 (nightly scheduled runs) informed the patrol / phase / deadline design in `crew/supervise.mjs`.
- Cookbook reference: Omega Cookbook 52 (coding agent as a worker) informed delegating every code change to the Tirion CLI worker in `crew/mechanic.mjs`.
- Tool disclosure (orchestration side): Muse (Muse) was used to orchestrate the build — preparing briefs, coordinating, collecting evidence, and verifying results; all repository code changes themselves were made by Tirion or by the crew, through PRs gated by SonarQube.

License: MIT (see [LICENSE](LICENSE)).
