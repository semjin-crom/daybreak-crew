# daybreak-crew
Daybreak - an overnight maintenance crew for the Flakebook CLI.

## Flakebook

Flakebook summarizes test histories and compares changes between them, without runtime dependencies. A test with fewer than three runs is `insufficient-data`; otherwise mixed outcomes are `flaky`, all passes are `stable-pass`, and all failures are `stable-fail`. Reports include run totals, failure rates, and status flips in timestamp order (ties keep input order; missing timestamps come last).

Comparisons list added and removed test IDs separately. For IDs in both histories, `newFlaky` means becoming flaky, `recovered` means becoming stable-pass from flaky or stable-fail, `regressed` means going from stable-pass to stable-fail, and `stillFailing` means remaining stable-fail.

## NDJSON input

Write one JSON object per line:

```json
{"testId":"auth.login","suite":"auth","status":"pass","durationMs":42,"timestamp":"2026-02-01T02:00:00Z","runId":"night-01"}
```

`testId` must be a nonblank string and `status` must be `pass` or `fail`. Supply `suite` and `runId` as strings, `durationMs` as a nonnegative number, and `timestamp` as an ISO timestamp with seconds and an explicit time zone. Missing or unusable metadata becomes `null`. Blank lines are ignored; malformed JSON, invalid records, and identical normalized records are skipped and counted separately. An empty file is valid.

Flakebook groups and displays tests as `suite::testId` when `suite` is non-null, and as plain `testId` otherwise.

## CLI

```sh
node bin/flakebook.js report fixtures/sample-history.ndjson
node bin/flakebook.js report fixtures/sample-history.ndjson --format markdown
node bin/flakebook.js compare fixtures/baseline-history.ndjson fixtures/sample-history.ndjson
```

Both commands accept `--format json|markdown`; the default is JSON. Exit code `0` means the report was produced, even if some lines were skipped. Exit code `2` means an input or usage error, such as a missing file; the error is printed to stderr.

## Tests

Use Node.js 24 (minimum supported version: 22.18.0) and run `npm test`.
