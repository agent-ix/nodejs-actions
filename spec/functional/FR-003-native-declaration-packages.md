---
id: FR-003
title: "Build and check a module's native declaration packages"
type: FR
relationships:
  - target: "ix://agent-ix/filament-core-data/FR-191"
    type: "implements"
    cardinality: "1:1"
---

# FR-003: Build and check a module's native declaration packages

## Description

The reusable workflow `release-native-declarations.yml` SHALL run only when
another workflow calls it. It SHALL take the module release version
(`version`), the `filament-core-data` revision (`fcd_revision`) and the Node,
pnpm and Poetry versions as required inputs.

The workflow SHALL refuse a `version` that is not `X.Y.Z` and an `fcd_revision`
that is not a full commit SHA. In the caller's checkout it SHALL run
`make native-setup FCD_REV=<fcd_revision>` and then
`make native-check RELEASE_VERSION=<version>`, and SHALL upload `dist/native/`
as a workflow artifact. A missing bundle SHALL fail the job.

The workflow SHALL NOT publish a package or write to a registry, SHALL take no
secrets, and SHALL ask for read access only.

The calling module owns the two make targets: `native-setup` installs the
compiler at `FCD_REV`, and `native-check` fetches the published npm archive of
`RELEASE_VERSION`, builds the bundle in `dist/native/` and verifies it.

## Acceptance Criteria

| ID          | Criteria                                                                                                                      | Verification |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------ |
| FR-003-AC-1 | The workflow's only trigger is `workflow_call`, it declares no secrets, its permissions are `contents: read`, and no step publishes. | Inspection   |
| FR-003-AC-2 | A `version` other than `X.Y.Z`, or an `fcd_revision` other than 40 hexadecimal digits, fails the job before any make target.   | Inspection   |
| FR-003-AC-3 | A call runs `native-setup` with `FCD_REV`, then `native-check` with `RELEASE_VERSION`, and uploads `dist/native/`.             | Demonstration |
| FR-003-AC-4 | A call that leaves no bundle in `dist/native/` fails.                                                                         | Inspection   |

## Dependencies

- **Upstream**: [filament-core-data FR-191](ix://agent-ix/filament-core-data/FR-191).
