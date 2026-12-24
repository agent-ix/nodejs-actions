---
id: FR-002
title: "Library CI records the evidence of its test run"
type: FR
relationships:
  - target: "ix://agent-ix/ix-trace-ts/FR-004"
    type: "implements"
    cardinality: "1:1"
---

# FR-002: Library CI records the evidence of its test run

## Description

When a caller of `build-test.yml` sets `evidence_suite`, the `test` job SHALL run
`quoin evidence record --suite <evidence_suite> --tool "<runner> <version>"
--adapter junit --results <evidence_results>` after `make test`, whether the tests
passed or failed, using the `evidence-record` action. The action SHALL upload
`spec/evidence/` as a build artifact. Without `evidence_suite` the job records
nothing.

When a caller of `release.yml` sets `install_npm_registry`, the jobs SHALL install
dependencies from that registry without a token, and SHALL publish to
`npm_registry`.

## Acceptance Criteria

| ID          | Criteria                                                                                                                                | Verification |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| FR-002-AC-1 | The record step's commands, run in a generated TypeScript library after its tests, record the run and bind the criteria its tests name. | Demonstration |
| FR-002-AC-2 | After a failed test the run is still recorded and the job ends as failed.                                                               | Inspection   |
| FR-002-AC-3 | With `install_npm_registry` set, install jobs send no token to it and the publish step uses `npm_registry`.                             | Inspection   |
| FR-002-AC-4 | When the record step runs and fails, the action still uploads `spec/evidence/`; when the record step is skipped, it uploads nothing.    | Inspection   |

## Dependencies

- **Upstream**: [ix-trace-ts FR-004](ix://agent-ix/ix-trace-ts/FR-004), [Quoin FR-120](ix://agent-ix/quoin/FR-120).
