import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";

import { publish, releaseManifest } from "../publish/publish.mjs";

const REGISTRY = "https://us-west1-npm.pkg.dev/example/packages/";

function checkout(manifests) {
  const root = mkdtempSync(join(tmpdir(), "internal-publish-"));
  for (const [path, manifest] of Object.entries(manifests)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), JSON.stringify(manifest));
  }
  return root;
}

function registry({ published = [], broken = false, vanishes = false } = {}) {
  const live = new Set(published);
  const calls = [];
  const tarballs = new Map();
  const npm = (args, { cwd }) => {
    calls.push({ args, dir: basename(cwd) });
    if (args[0] === "run") return { status: 0 };
    if (args[0] === "pack") {
      const { name, version } = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
      const file = join(args[1].slice("--pack-destination=".length), "package.tgz");
      writeFileSync(file, "");
      tarballs.set(file, `${name}@${version}`);
      return { status: 0 };
    }
    if (args[0] === "view") {
      if (broken) return { status: 1, stdout: "", stderr: "npm error code E503" };
      return live.has(args[1])
        ? { status: 0, stdout: `${args[1].split("@").at(-1)}\n`, stderr: "" }
        : { status: 1, stdout: "", stderr: "npm error code E404" };
    }
    if (!args.includes("--dry-run") && !vanishes) live.add(tarballs.get(args[1]));
    return { status: 0 };
  };
  return { npm, calls, live, publishes: () => calls.filter(({ args }) => args[0] === "publish") };
}

const run = (root, fake, options = {}) =>
  publish({
    root,
    layout: "package",
    version: "1.2.3",
    registry: REGISTRY,
    dryRun: false,
    npm: fake.npm,
    signIn: async (scope) => fake.calls.push({ args: ["sign-in", scope] }),
    log: () => {},
    wait: async () => {},
    ...options,
  });

const LIBRARY = {
  name: "@agent-ix/a",
  version: "0.0.1",
  publishConfig: { registry: "https://registry.npmjs.org/", access: "public" },
};

test("publishes one package to the internal registry only", async () => {
  const root = checkout({ "package.json": LIBRARY });
  const fake = registry();
  await run(root, fake);
  assert.deepEqual([...fake.live], ["@agent-ix/a@1.2.3"]);
  for (const { args } of fake.calls.filter(({ args }) => ["view", "publish"].includes(args[0]))) {
    assert.ok(args.includes(`--registry=${REGISTRY}`));
    assert.ok(args.includes(`--@agent-ix:registry=${REGISTRY}`));
  }
  assert.equal(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).publishConfig, undefined);
});

test("a package's own scripts run before the sign-in and never see the internal registry", async () => {
  const fake = registry();
  await run(checkout({ "package.json": LIBRARY }), fake);
  assert.deepEqual(fake.calls.map(({ args }) => args[0]), ["run", "pack", "sign-in", "view", "publish", "view"]);
  assert.ok(fake.calls.slice(0, 2).every(({ args }) => !args.join(" ").includes(REGISTRY)));
  assert.ok(fake.publishes()[0].args.includes("--ignore-scripts"));
});

test("a dry run publishes nothing", async () => {
  const fake = registry();
  await run(checkout({ "package.json": LIBRARY }), fake, { dryRun: true });
  assert.equal(fake.live.size, 0);
  assert.ok(fake.publishes().every(({ args }) => args.includes("--dry-run")));
});

test("a version that is already there fails instead of moving to another number", async () => {
  const fake = registry({ published: ["@agent-ix/a@1.2.3"] });
  await assert.rejects(run(checkout({ "package.json": LIBRARY }), fake), /already on the internal npm/);
  assert.equal(fake.publishes().length, 0);
});

test("a registry error is not taken for a missing version", async () => {
  const fake = registry({ broken: true });
  await assert.rejects(run(checkout({ "package.json": LIBRARY }), fake), /Could not ask/);
  assert.equal(fake.publishes().length, 0);
});

test("a publish that can't be read back fails", async () => {
  await assert.rejects(run(checkout({ "package.json": LIBRARY }), registry({ vanishes: true })), /can't be read back/);
});

test("a prerelease doesn't become latest", async () => {
  const fake = registry();
  await run(checkout({ "package.json": LIBRARY }), fake, { version: "1.2.3-rc.1" });
  assert.ok(fake.publishes()[0].args.join(" ").includes("--tag next"));
});

test("a monorepo publishes each package that isn't private, and finishes a half-done release", async () => {
  const root = checkout({
    "package.json": { name: "root", private: true },
    "packages/a/package.json": { name: "@agent-ix/a", version: "0.0.1" },
    "packages/b/package.json": { name: "@agent-ix/b", version: "0.0.1", dependencies: { "@agent-ix/a": "workspace:^" } },
    "packages/c/package.json": { name: "@agent-ix/c", private: true },
    "apps/d/package.json": { name: "@agent-ix/d", version: "0.0.1" },
  });
  const fake = registry({ published: ["@agent-ix/a@1.2.3"] });
  await run(root, fake, { layout: "monorepo" });
  assert.deepEqual(fake.publishes().map(({ dir }) => dir), ["b", "d"]);
  assert.equal(JSON.parse(readFileSync(join(root, "packages/b/package.json"), "utf8")).dependencies["@agent-ix/a"], "^1.2.3");
});

test("a private package, an empty monorepo and a bad version are refused", async () => {
  await assert.rejects(run(checkout({ "package.json": { ...LIBRARY, private: true } }), registry()), /marked private/);
  await assert.rejects(run(checkout({ "package.json": LIBRARY }), registry(), { layout: "monorepo" }), /No package/);
  await assert.rejects(run(checkout({ "package.json": LIBRARY }), registry(), { version: "main" }), /X\.Y\.Z/);
});

test("workspace ranges become plain ones", () => {
  const { dependencies } = releaseManifest(
    { dependencies: { a: "workspace:*", b: "workspace:^", c: "workspace:~", d: "workspace:1.0.0", e: "^2.0.0" } },
    "3.1.0",
  );
  assert.deepEqual(dependencies, { a: "3.1.0", b: "^3.1.0", c: "~3.1.0", d: "1.0.0", e: "^2.0.0" });
});

test("a tarball that is already built ships as it is, at its own version only", async () => {
  const root = checkout({ "package/package.json": { ...LIBRARY, version: "1.2.3" } });
  assert.equal(spawnSync("tar", ["-czf", "ready.tgz", "package"], { cwd: root }).status, 0);
  const fake = registry();
  await run(root, fake, { tarball: "ready.tgz", dryRun: true });
  assert.deepEqual(fake.calls.map(({ args }) => args[0]), ["sign-in", "view", "publish"]);
  assert.equal(fake.publishes()[0].args[1], join(root, "ready.tgz"));
  await assert.rejects(run(root, fake, { tarball: "ready.tgz", version: "1.2.4" }), /holds version 1\.2\.3/);
  await assert.rejects(run(root, fake, { tarball: "missing.tgz" }), /readable npm package/);
});

test("an internal scope renames the package on the way out and nothing else", async () => {
  const root = checkout({ "package.json": LIBRARY });
  const fake = registry();
  await run(root, fake, { scope: "@example-internal" });
  assert.deepEqual([...fake.live], ["@example-internal/a@1.2.3"]);
  assert.deepEqual(fake.calls.find(({ args }) => args[0] === "sign-in").args, ["sign-in", "@example-internal"]);
  assert.ok(fake.publishes()[0].args.includes(`--@example-internal:registry=${REGISTRY}`));
  await assert.rejects(run(checkout({ "package.json": LIBRARY }), registry(), { scope: "example" }), /look like @name/);
});

test("with an internal scope, workspace packages point at each other's internal names", () => {
  const { name, dependencies } = releaseManifest(
    { name: "@agent-ix/b", dependencies: { "@agent-ix/a": "workspace:^", "@agent-ix/public": "^2.0.0" } },
    "3.1.0",
    "@example-internal",
  );
  assert.equal(name, "@example-internal/b");
  assert.deepEqual(dependencies, { "@agent-ix/a": "npm:@example-internal/a@^3.1.0", "@agent-ix/public": "^2.0.0" });
});

test("a ready tarball keeps every file when only its scope changes", async () => {
  const root = checkout({ "package/package.json": { ...LIBRARY, version: "1.2.3" }, "package/data.json": { a: 1 } });
  assert.equal(spawnSync("tar", ["-czf", "ready.tgz", "package"], { cwd: root }).status, 0);
  const packed = [];
  const fake = registry();
  const npm = (args, options) => {
    if (args[0] === "pack") {
      assert.ok(args.includes("--ignore-scripts"));
      packed.push(JSON.parse(readFileSync(join(options.cwd, "package.json"), "utf8")), JSON.parse(readFileSync(join(options.cwd, "data.json"), "utf8")));
    }
    return fake.npm(args, options);
  };
  await run(root, { ...fake, npm }, { tarball: "ready.tgz", scope: "@example-internal" });
  assert.deepEqual(packed, [{ ...LIBRARY, version: "1.2.3", name: "@example-internal/a" }, { a: 1 }]);
  assert.deepEqual([...fake.live], ["@example-internal/a@1.2.3"]);
});

test("a package with no scope of its own needs one", async () => {
  await assert.rejects(run(checkout({ "package.json": { ...LIBRARY, name: "a" } }), registry()), /has no scope/);
});
