// Publishes the package in the checkout, or a pnpm monorepo's packages, to the
// internal npm, or a tarball that is already built. Only the runner's copy of each package.json changes.

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { parseRegistry, setup } from "../setup.mjs";

const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

export function packageDirs(root, layout) {
  if (layout === "package") return [root];
  if (layout !== "monorepo") throw new Error("layout must be package or monorepo.");
  const dirs = ["packages", "apps"].flatMap((parent) =>
    existsSync(join(root, parent))
      ? readdirSync(join(root, parent)).sort().map((name) => join(root, parent, name))
      : [],
  );
  return dirs.filter(
    (dir) => existsSync(join(dir, "package.json")) && !JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).private,
  );
}

// The manifest as it ships: the release version, no `workspace:` ranges, which
// only pnpm understands, and no publishConfig, which may name public npm.
export function releaseManifest(manifest, version) {
  const { publishConfig: _, ...released } = { ...manifest, version };
  for (const field of DEPENDENCY_FIELDS) {
    if (!released[field]) continue;
    released[field] = Object.fromEntries(
      Object.entries(released[field]).map(([name, range]) => {
        if (typeof range !== "string" || !range.startsWith("workspace:")) return [name, range];
        const spec = range.slice("workspace:".length);
        if (spec === "" || spec === "*") return [name, version];
        return [name, spec === "^" || spec === "~" ? spec + version : spec];
      }),
    );
  }
  return released;
}

// On the command line, so that they outrank package.json and any .npmrc.
export function registryFlags(name, registry) {
  const scope = name.startsWith("@") ? [`--${name.split("/")[0]}:registry=${registry}`] : [];
  return [`--registry=${registry}`, ...scope, "--provenance=false"];
}

// npm publish runs prepublishOnly for a folder but not for a tarball.
function pack(npm, { dir, spec }) {
  const destination = mkdtempSync(join(tmpdir(), "internal-npm-"));
  for (const args of [
    ["run", "prepublishOnly", "--if-present"],
    ["pack", `--pack-destination=${destination}`],
  ]) {
    if (npm(args, { cwd: dir }).status !== 0) throw new Error(`npm ${args[0]} failed for ${spec}.`);
  }
  const [tarball] = readdirSync(destination);
  if (!tarball) throw new Error(`npm pack wrote nothing for ${spec}.`);
  return join(destination, tarball);
}

function isPublished(npm, spec, version, flags, cwd) {
  const result = npm(["view", spec, "version", ...flags], { cwd, capture: true });
  if (result.status === 0) return result.stdout.trim() === version;
  if (/\bE404\b/.test(`${result.stdout}${result.stderr}`)) return false;
  throw new Error(`Could not ask the registry about ${spec}.`);
}

function tarballManifest(file) {
  const result = spawnSync("tar", ["-xOzf", file, "package/package.json"], { encoding: "utf8" });
  if (result.status !== 0) throw new Error("tarball isn't a readable npm package.");
  return JSON.parse(result.stdout);
}

// Packs the checkout's packages at the release version.
function packCheckout({ root, layout, version, registry, npm }) {
  const dirs = packageDirs(root, layout);
  if (dirs.length === 0) throw new Error("No package to publish.");

  const packages = dirs.map((dir) => {
    const file = join(dir, "package.json");
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    if (manifest.private) throw new Error(`${manifest.name} is marked private.`);
    writeFileSync(file, `${JSON.stringify(releaseManifest(manifest, version), null, 2)}\n`);
    return { dir, spec: `${manifest.name}@${version}`, flags: registryFlags(manifest.name, registry) };
  });
  // The packages' own scripts run here, before the token exists, and without the
  // registry flags: npm passes those on to scripts, whose own installs would
  // then look for public packages on the internal npm.
  return packages.map((item) => ({ ...item, tarball: pack(npm, item) }));
}

// A file the caller already built and checked ships byte for byte.
function readyTarball({ root, tarball, version, registry }) {
  const file = resolve(root, tarball);
  const manifest = tarballManifest(file);
  if (manifest.version !== version) throw new Error(`The tarball holds version ${manifest.version}, not ${version}.`);
  const spec = `${manifest.name}@${version}`;
  return [{ dir: root, spec, flags: registryFlags(manifest.name, registry), tarball: file }];
}

export async function publish({ root, layout, tarball, version, registry, dryRun, npm, signIn, log, wait }) {
  if (!VERSION.test(version ?? "")) throw new Error("version must be X.Y.Z.");
  const packages = tarball
    ? readyTarball({ root, tarball, version, registry })
    : packCheckout({ root, layout, version, registry, npm });

  await signIn();

  const missing = packages.filter(({ dir, spec, flags }) => !isPublished(npm, spec, version, flags, dir));
  if (missing.length === 0) throw new Error(`Version ${version} is already on the internal npm.`);

  // A prerelease must not become what a plain install picks.
  const tag = version.includes("-") ? "next" : "latest";
  for (const { dir, spec, flags, tarball } of missing) {
    const args = ["publish", tarball, "--ignore-scripts", "--tag", tag, ...flags, ...(dryRun ? ["--dry-run"] : [])];
    if (npm(args, { cwd: dir }).status !== 0) throw new Error(`npm publish failed for ${spec}.`);
    if (dryRun) {
      log(`Dry run: \`${spec}\` was packed for the internal npm and not published.`);
      continue;
    }
    let found = false;
    for (let attempt = 0; attempt < 6 && !found; attempt += 1) {
      if (attempt > 0) await wait();
      found = isPublished(npm, spec, version, flags, dir);
    }
    if (!found) throw new Error(`npm publish succeeded, but ${spec} can't be read back.`);
    log(`Published \`${spec}\` to the internal npm.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { env } = process;
  try {
    // npm runs the package's own scripts, which have no use for the key.
    const { GCP_KEY: _, ...npmEnv } = env;
    await publish({
      root: resolve(env.DIRECTORY || "."),
      layout: env.LAYOUT,
      tarball: env.TARBALL,
      version: env.VERSION,
      registry: parseRegistry(env.REGISTRY).url,
      dryRun: env.DRY_RUN === "true",
      npm: (args, { cwd, capture }) =>
        spawnSync("npm", args, { cwd, env: npmEnv, encoding: "utf8", stdio: capture ? "pipe" : "inherit" }),
      signIn: () => setup({ env, home: homedir() }),
      log: (line) => {
        console.log(line);
        if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n\n`);
      },
      wait: () => new Promise((resolve) => setTimeout(resolve, 10_000)),
    });
  } catch (error) {
    console.log(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
