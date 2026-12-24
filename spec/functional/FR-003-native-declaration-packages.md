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
another workflow calls it.

The workflow SHALL require the module release version (`version`), the
`filament-core-data` revision (`fcd_revision`) and the Node, pnpm and Poetry
versions as inputs.

The workflow SHALL refuse a `version` that is not `X.Y.Z`.

The workflow SHALL refuse an `fcd_revision` that is not a full commit SHA.

The workflow SHALL run `make native-setup FCD_REV=<fcd_revision>` and then
`make native-check RELEASE_VERSION=<version>` in the caller's checkout.

The workflow SHALL upload `dist/native/` as a workflow artifact.

If the bundle is missing, then the workflow SHALL fail the job.

The workflow SHALL NOT publish a package or write to a registry.

The workflow SHALL ask for read access only and declare no secrets.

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
