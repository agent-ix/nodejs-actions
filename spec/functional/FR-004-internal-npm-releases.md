---
id: FR-004
title: "Release modules to the internal npm"
type: FR
relationships: []
---

# FR-004: Release modules to the internal npm

## Description

The composite action `internal-npm` SHALL exchange a Google Cloud service
account key for an access token and point one npm scope at one Artifact Registry
npm repository.

The action SHALL register the token as a log mask before it writes the token.

The action SHALL write the token only to the runner user's `~/.npmrc`, readable
by that user alone.

The action SHALL NOT print, encode or write the service account key.

If the key lacks the permission that `mode` needs, then the action SHALL fail
before it writes `~/.npmrc`.

The reusable workflow `release-npm-module.yml` SHALL publish to the registry
that its `registry` input names, `internal` or `npmjs`.

If `registry` has any other value, then the workflow SHALL fail.

The job that publishes to the internal npm SHALL have no `id-token` permission
and no access to the `NPM_TOKEN` secret.

The job that publishes to the internal npm SHALL name the internal registry on
the npm command line and remove `publishConfig` from the packed manifest.

After an internal release, the workflow SHALL read the version back from the
registry and fail when it is missing.

While `dry_run` is set, the workflow SHALL sign in, check access and pack, and
SHALL NOT publish.

`registry` defaults to `npmjs` until every caller passes it, and to `internal`
after that.

## Acceptance Criteria

| ID          | Criteria                                                                                                     | Verification |
| ----------- | ------------------------------------------------------------------------------------------------------------ | ------------ |
| FR-004-AC-1 | The first line the action prints is the mask, and no later line holds the token.                             | Test         |
| FR-004-AC-2 | An unusable key is refused without quoting any part of it, and no request is sent.                           | Test         |
| FR-004-AC-3 | A missing repository or permission fails the action and leaves no `~/.npmrc`.                                | Test         |
| FR-004-AC-4 | Any registry other than an Artifact Registry npm repository is refused.                                      | Test         |
| FR-004-AC-5 | The internal job has only `contents: read`, and its text names neither `NPM_TOKEN` nor `registry.npmjs.org`. | Test         |
| FR-004-AC-6 | A dry run from a module repository packs its payload, and the registry still lists no such version.          | Demonstration |

## Dependencies

- **Upstream**: none.
