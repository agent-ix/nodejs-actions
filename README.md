# Node.js Actions

[![Discord](https://img.shields.io/badge/Discord-Join%20us-5865F2?logo=discord&logoColor=white)](https://discord.gg/k8DVhuYBR2)

Reusable GitHub workflows and composite actions for Node.js / TypeScript
repos in the agent-ix ecosystem.

Two entry-point workflows, picked by repo type:

| Workflow | Use for | Docker? |
|---|---|---|
| `build-test.yml` | Libraries (npm-only publish) | No — bare pnpm |
| `build-test-app.yml` | Apps (runtime image + Helm chart) | Yes |

Libs are the common case. Apps are only the handful that ship a k8s
deployment.

---

## `build-test.yml` — library CI (non-docker)

Parallel `test` and `lint` status checks plus `publish`. Each job runs
`make install` then `make test`/`make lint`/`make build`+publish against a
shared pnpm store cache. No Docker image is built.

**Jobs:**
1. `test` — `make install && make test`
2. `lint` — `make install && make lint`
3. `publish` — `make install && make build`, then npm publish with
   PR dist-tag (`pr-N`) on PRs or `latest` on tags. Auto-bumps patch
   if the resolved version is already published, idempotent on races.

**Inputs:**

| Name | Required | Default |
|---|---|---|
| `node_version` | No | `20` |
| `npm_registry` | No | `https://npm.pkg.github.com` |
| `evidence_suite` | No | `""` (nothing recorded) |
| `evidence_results` | No | `junit.xml` |

With `evidence_suite` set, the `test` job runs the `evidence-record` action after
`make test`, also when tests failed.

`release.yml` and `release-monorepo.yml` take `registry`. `internal` publishes to
the internal npm with the `GCP_KEY` secret, in a job that can't reach public npm;
`npmjs` publishes to public npm; empty publishes to `npm_registry`, and fails when
that is public npm. With `internal`, `dry_run` signs in, checks access and packs
but publishes nothing. A version that is already on the internal npm fails; it is
never bumped. Where internal releases go is set as described in
[Internal npm settings](#internal-npm-settings). A caller whose package is on public npm offers the choice, and a tag push goes internal:

```yaml
    with:
      registry: ${{ inputs.registry || 'internal' }}
      npm_registry: https://registry.npmjs.org # where dependencies install from
      trusted_publish: true
    secrets:
      GCP_KEY: ${{ inputs.registry != 'npmjs' && secrets.GCP_PYPI_KEY || '' }}
```

`release.yml` takes `install_npm_registry`, a registry to install from without a
token when the `@agent-ix` dependencies are not on the publish registry.

**Secrets:**

| Name | Required |
|---|---|
| `NPM_REGISTRY_TOKEN` | Yes |

**Example:**

```yaml
name: CI
on:
  push:
    tags: ['*.*.*']
  workflow_dispatch:

jobs:
  ci:
    uses: agent-ix/nodejs-actions/.github/workflows/build-test.yml@main
    secrets:
      NPM_REGISTRY_TOKEN: ${{ secrets.REGISTRY_TOKEN }}
```

Version resolution uses the git tag when checked out on one (clean tree);
otherwise falls back to `make version`.

---

## `build-test-app.yml` — app CI (docker + Helm)

Builds a Docker runtime image, optionally packages and pushes an OCI Helm
chart, runs `test`/`eslint`/`prettier` inside the image, then publishes
npm + image. Used by apps whose deploy artifact is a container image.

**Inputs:**

| Name | Required | Default |
|---|---|---|
| `docker_repository` | Yes | — |
| `docker_registry` | No | `ghcr.io` |
| `npm_registry` | No | `https://npm.pkg.github.com` |
| `helm_chart_path` | No | `""` (no chart published) |
| `helm_chart_registry` | No | `ghcr.io` |
| `helm_chart_repository` | No | `""` |

**Secrets:** `DOCKER_REGISTRY_USER`, `DOCKER_REGISTRY_PASSWORD`,
`NPM_REGISTRY_TOKEN`.

**Example:**

```yaml
jobs:
  ci:
    uses: agent-ix/nodejs-actions/.github/workflows/build-test-app.yml@main
    with:
      docker_repository: ${{ github.repository }}
      helm_chart_path: helm
      helm_chart_repository: agent-ix/my-app
    secrets:
      DOCKER_REGISTRY_USER: ${{ github.actor }}
      DOCKER_REGISTRY_PASSWORD: ${{ secrets.REGISTRY_TOKEN }}
      NPM_REGISTRY_TOKEN: ${{ secrets.REGISTRY_TOKEN }}
```

---

## `release-npm-module.yml` — Filament module releases

Publishes a data-only Filament module, to the registry the caller chooses.

**Inputs**:

| Name | Default | Value |
|---|---|---|
| `version` | the `vX.Y.Z` tag | Version to publish |
| `registry` | `internal` | `internal` or `npmjs` |
| `internal_registry_url` | the variable `INTERNAL_NPM_REGISTRY` | Where internal releases go |
| `internal_scope` | the variable `INTERNAL_NPM_SCOPE` | Scope that internal releases are published under |
| `dry_run` | `false` | With `internal`: sign in, check access and pack, but publish nothing |

**Secrets**: `GCP_KEY` for `internal`; `NPM_TOKEN` for a package's first `npmjs`
release only.

```yaml
name: Release npm

on:
  workflow_dispatch:
    inputs:
      version:
        description: "Version to publish; defaults to the vX.Y.Z tag it runs from"
        required: false
      registry:
        description: "npmjs is public and can't be undone"
        type: choice
        options: [internal, npmjs]
        default: internal
      dry_run:
        type: boolean
        default: false

permissions:
  contents: read
  id-token: write # used by the npmjs job only

jobs:
  publish:
    uses: agent-ix/nodejs-actions/.github/workflows/release-npm-module.yml@main
    with:
      version: ${{ inputs.version }}
      registry: ${{ inputs.registry }}
      dry_run: ${{ inputs.dry_run }}
    secrets:
      GCP_KEY: ${{ secrets.GCP_PYPI_KEY }}
```

---

## Internal npm settings

The three release workflows read two GitHub Actions variables. Set them once for
your organization, and **change both values to your own**:

```bash
gh variable set INTERNAL_NPM_REGISTRY --org YOUR-ORG --visibility all \
  --body "https://LOCATION-npm.pkg.dev/YOUR-PROJECT/YOUR-REPOSITORY/"
gh variable set INTERNAL_NPM_SCOPE --org YOUR-ORG --visibility all \
  --body "@YOUR-ORG-internal"
```

| Setting | Variable | Input that overrides it | When it isn't set |
|---|---|---|---|
| Registry | `INTERNAL_NPM_REGISTRY` | `internal_registry_url` | An internal release fails before it builds. It never falls back to public npm |
| Scope | `INTERNAL_NPM_SCOPE` | `internal_scope` | The package keeps the scope in its `package.json` |

npm resolves a scope from one registry, so packages that share a scope can't come
from both the internal npm and public npm in one install. With an internal scope
they don't share one. The package keeps its public name in its repository, and an
internal release publishes it as `@YOUR-ORG-internal/<name>`. Register that scope
as an organization on npmjs.com too, so that nobody else can publish under it.

**To install an internal release**, map the scope once in `~/.npmrc`, or in CI with
[`internal-npm`](#internal-npm) in `read` mode, and depend on it through an alias:

```ini
@YOUR-ORG-internal:registry=https://LOCATION-npm.pkg.dev/YOUR-PROJECT/YOUR-REPOSITORY/
```

```json
"@your-org/thing": "npm:@YOUR-ORG-internal/thing@1.2.0"
```

The alias installs to `node_modules/@your-org/thing`, so imports and paths stay as
they are.

**To keep a package off public npm**, set `publishConfig.registry` in its
`package.json` to your internal registry. A release to `npmjs` then fails. **To make
it public**, remove that line, release it with `npmjs`, and turn each alias back into
a plain version.

---

## `release-native-declarations.yml` — module native packages

Builds and checks the Rust, TypeScript and Python declaration packages of one
Filament module release and uploads `dist/native/` as a workflow artifact. It
publishes nothing and takes no secrets.

The caller's Makefile provides two targets:

| Target | Variable | Does |
|---|---|---|
| `native-setup` | `FCD_REV` | Installs the compiler from `filament-core-data` at that commit |
| `native-check` | `RELEASE_VERSION` | Fetches the published npm archive, builds `dist/native/` and verifies it |

The call must run on the commit that release was published from.

**Inputs** (all required):

| Name | Value |
|---|---|
| `version` | Module release version, `X.Y.Z` |
| `fcd_revision` | Full `filament-core-data` commit SHA |
| `node_version` | Node version that revision requires |
| `pnpm_version` | pnpm version that revision requires |
| `poetry_version` | Poetry version for the compiler's Python environment |

---

## Composite actions

### `evidence-record`
Installs `quoin`, runs `quoin evidence record --adapter junit` on a traced JUnit
file and uploads `spec/evidence/` as an artifact.

Inputs: `suite` (required), `results` (default `junit.xml`), `runner` (default
`vitest`), `quoin_version`.

### `setup-npmrc`
Writes a CI `.npmrc` scoping `@agent-ix` at the configured registry with
an auth token. Used by `build-test.yml` jobs before `make install`.

Inputs: `npm_registry` (default `https://npm.pkg.github.com`),
`npm_registry_token` (required).

### `internal-npm`
Signs npm in to an Artifact Registry npm repository and points a scope at it, in
the runner user's `~/.npmrc`. It makes an hour-long token from the service
account key; the key itself is never encoded, printed or written to disk. Run it
after `npm ci`, unless the install itself needs the internal npm.

Inputs: `gcp-key` (required, the secret itself), `registry` (required),
`mode` (`read` or `publish`, default `read`), `scope` (required, your own).
Output: `registry`, the checked URL.

### `internal-npm/publish`
Packs the package in the checkout, or with `layout: monorepo` every non-private
`packages/*` and `apps/*`, then signs in the same way, publishes the packed
files and reads each version back. The packages' own scripts run before the
sign-in. Inputs: `gcp-key`, `registry` and `version` (required), `layout`
(default `package`), `directory` (default the checkout root), `dry-run` (default
`false`), `scope` (default empty: packages keep their own), and `tarball`, a file
that is already built and ships as it is, apart from its name when `scope` is set.

### `image-metadata`, `test`, `eslint`, `prettier`, `publish`
Used internally by `build-test-app.yml`. Pull a dev Docker image and run
the named command inside it, plus image-metadata for version resolution
and publish for npm release. Not intended for direct use by repos; call
`build-test-app.yml` instead.

### `publish-native-npm`
Publishes a prebuilt native (Rust) CLI to public npmjs as a launcher package
plus one per-platform binary package per built target. This is the org's
shared, generic replacement for `agent-ix/quire-cli`'s repo-local
`tools/quire-dist` and `npm/quire-cli/bin/quire.js` — every project-specific
detail (package name, binary name, repository, license, description) comes
from inputs.

The caller is responsible for building the native binaries first (one Rust
target triple per subdirectory of `artifacts-dir`) and for providing a
`LICENSE` file at the repository root.

**Inputs:**

| Name | Required | Default | Description |
|---|---|---|---|
| `package` | Yes | — | Launcher package name, e.g. `@agent-ix/quoin`. Platform packages are named `<package>-<os>-<cpu>`. |
| `binary` | Yes | — | Binary name, e.g. `quoin`. On win32 the file is `<binary>.exe`. |
| `version` | Yes | — | Release version, `X.Y.Z` with no leading `v`. |
| `artifacts-dir` | No | `artifacts` | Directory containing only subdirectories named by Rust target triple, each holding exactly one file, `<binary>` or `<binary>.exe`. |
| `repository` | Yes | — | GitHub `owner/repo`, e.g. `agent-ix/quoin`. Used for `homepage` and `repository.url`. |
| `license` | No | `AGPL-3.0-or-later` | SPDX identifier written into every generated `package.json`. A `LICENSE` file is also required at `$GITHUB_WORKSPACE/LICENSE` and is copied into every package. |
| `description` | Yes | — | Description written into the launcher `package.json`. |
| `self-update-command` | No | `""` | When set, the launcher intercepts this subcommand and prints an "update with npm" hint instead of spawning the binary. |
| `static-musl` | No | `"false"` | When `"true"`, musl targets are published without a `libc` field, for fully static musl binaries that also run on glibc Linux (npm would otherwise skip a `libc: ["musl"]` package on glibc). Package names are unchanged (`<package>-linux-x64` / `-linux-arm64`). gnu targets are unaffected; the default keeps `libc: ["musl"]`. |
| `publish` | No | `"false"` | When `"false"`, generate packages and print manifests + `npm pack --dry-run` listings, then stop. Set `"true"` to actually publish. |
| `npm-token` | No | `""` | npm auth token, available to every publish in the run. npm prefers the OIDC exchange when the calling job has `permissions: id-token: write`, so trusted-publisher packages publish tokenlessly regardless of this input; it only matters for a package without a trusted publisher yet, e.g. its first publish. When empty, the calling job must grant `permissions: id-token: write` or the publish step fails early. |
| `out-dir` | No | `npm-dist` | Directory to write the generated packages into. Refused if it resolves to the workspace root, `/`, `$HOME`, an ancestor of the workspace, or a path equal to or containing `artifacts-dir`. |

Supported Rust targets: `x86_64-unknown-linux-gnu`, `aarch64-unknown-linux-gnu`,
`x86_64-unknown-linux-musl`, `aarch64-unknown-linux-musl`,
`aarch64-apple-darwin`, `x86_64-apple-darwin`, `x86_64-pc-windows-msvc`.

`artifacts-dir` must contain only subdirectories named by Rust target triple,
each holding exactly one file, `<binary>` or `<binary>.exe`, so an artifact
download step that lands files elsewhere (e.g. one subdirectory per uploaded
artifact name) must be normalized into that shape first.

**Example** (`workflow_dispatch` on a release tag, downloading the built
binaries from the matching GitHub Release):

```yaml
name: Publish native npm package

on:
  workflow_dispatch:
    inputs:
      tag:
        description: "Release tag to publish, e.g. v1.2.3"
        required: true

permissions:
  contents: read
  id-token: write

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Resolve version from tag
        id: version
        env:
          TAG: ${{ inputs.tag }}
        run: echo "version=${TAG#v}" >> "$GITHUB_OUTPUT"

      - name: Download release assets
        env:
          GH_TOKEN: ${{ github.token }}
          TAG: ${{ inputs.tag }}
        run: gh release download "$TAG" --repo agent-ix/quoin --pattern 'quoin-*.tar.gz' --dir release-assets

      - name: Normalize into artifacts/<rust-target>/<binary>
        run: |
          set -euo pipefail
          for asset in release-assets/quoin-*.tar.gz; do
            target=$(basename "$asset" .tar.gz)
            target=${target#quoin-}
            mkdir -p "artifacts/$target"
            tar -xzf "$asset" -C "artifacts/$target"
          done

      - uses: agent-ix/nodejs-actions/publish-native-npm@main
        with:
          package: "@agent-ix/quoin"
          binary: quoin
          version: ${{ steps.version.outputs.version }}
          repository: agent-ix/quoin
          description: "The quoin CLI"
          self-update-command: update
          publish: "true"
          npm-token: ${{ secrets.NPM_TOKEN }}
```

Each release asset here is assumed to be named `quoin-<rust-target>.tar.gz`
and to extract to a single `quoin`/`quoin.exe` file — adjust the download and
normalize steps to match how your own release workflow names and shapes its
assets. `permissions: id-token: write` is required on the calling job:
without it, and without `npm-token`, the action fails fast rather than
attempting a publish that can never authenticate.

---

## Versioning

The repo is tagged with floating major tags (e.g. `v2`). `@main` tracks
latest; pin to `@v2` if you need to insulate against future breaking
changes.

Consumer-side version is computed by the `publish` job:
- On an exact git tag with a clean tree → that tag
- Otherwise → `make version` from the consumer repo (semver with
  commit metadata, e.g. `0.2.7-20260419.163812-abc123.xyz`)
