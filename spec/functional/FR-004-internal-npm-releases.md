---
id: FR-004
title: "Release packages to the internal npm"
type: FR
relationships: []
---

# FR-004: Release packages to the internal npm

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

The reusable workflows `release-npm-module.yml`, `release.yml` and
`release-monorepo.yml` SHALL publish to the registry that their `registry` input
names, `internal` or `npmjs`.

If `registry` has any other value, then the workflow SHALL fail.

While `registry` is empty, `release.yml` and `release-monorepo.yml` SHALL publish
to the registry that `npm_registry` names, and SHALL fail when that is public npm.

The job that publishes to the internal npm SHALL have no `id-token` permission
and no access to an npm token.

The job that publishes to the internal npm SHALL name the internal registry on
the npm command line and remove `publishConfig` from the packed manifest.

The composite action `internal-npm/publish` SHALL run the package's own scripts
and pack it before it signs in, without naming the internal registry to them,
and SHALL publish the packed file with scripts turned off.

Where `tarball` is given, the composite action `internal-npm/publish` SHALL
publish that file unchanged, and SHALL fail when its version isn't `version`.

The internal registry and the internal scope SHALL come from the caller's
`internal_registry_url` and `internal_scope`, or else from the Actions variables
`INTERNAL_NPM_REGISTRY` and `INTERNAL_NPM_SCOPE`. The workflows SHALL hold no
registry address or scope of any organization as a default.

If no internal registry is set, then an internal release SHALL fail before it
builds, with a message that names the setting.

Where an internal scope is set, an internal release SHALL publish each package
under that scope, and SHALL turn a `workspace:` range into an alias of the
internal name. Where none is set, the package SHALL keep its own scope.

If `publishConfig.registry` of a package names a registry other than public npm,
then a release to `npmjs` SHALL fail.

After an internal release, the workflow SHALL read the version back from the
registry and fail when it is missing.

While `dry_run` is set, the workflow SHALL sign in, check access and pack, and
SHALL NOT publish.

If the version is already on the internal npm, then the workflow SHALL fail and
SHALL NOT choose another version.

The composite action `internal-npm/publish` SHALL publish a prerelease under the
`next` tag.

`registry` in `release-npm-module.yml` SHALL default to `internal`.

## Acceptance Criteria

| ID          | Criteria                                                                                                     | Verification |
| ----------- | ------------------------------------------------------------------------------------------------------------ | ------------ |
| FR-004-AC-1 | The first line the action prints is the mask, and no later line holds the token.                             | Test         |
| FR-004-AC-2 | An unusable key is refused without quoting any part of it, and no request is sent.                           | Test         |
| FR-004-AC-3 | A missing repository or permission fails the action and leaves no `~/.npmrc`.                                | Test         |
| FR-004-AC-4 | Any registry other than an Artifact Registry npm repository is refused.                                      | Test         |
| FR-004-AC-5 | Each internal job has only `contents: read`, and its text names neither an npm token nor `registry.npmjs.org`. | Test         |
| FR-004-AC-6 | A dry run from a module repository packs its payload, and the registry still lists no such version.          | Demonstration |
| FR-004-AC-7 | A version already on the internal npm is refused, and a registry error isn't read as a missing version.    | Test         |
| FR-004-AC-8 | A package's scripts run before the sign-in and never receive the internal registry.                        | Test         |
| FR-004-AC-9 | No release workflow publishes to public npm unless `registry` is `npmjs`.                                  | Test         |
| FR-004-AC-10 | With an internal scope, the published name and sign-in use it, and a ready tarball keeps every other file. | Test        |
| FR-004-AC-11 | With no internal registry set, an internal release is refused and names the setting.                      | Test         |
| FR-004-AC-12 | A package whose `publishConfig` names another registry is refused for `npmjs`.                             | Test         |

## Dependencies

- **Upstream**: none.
