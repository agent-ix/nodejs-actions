import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

function jobsOf(file) {
  const workflow = readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), "utf8");
  return Object.fromEntries(
    workflow
      .slice(workflow.indexOf("\njobs:\n") + 7)
      .split(/^(?=  [a-z][a-z-]*:$)/m)
      .filter((text) => /^  [a-z-]+:$/m.test(text))
      .map((text) => [/^  ([a-z-]+):$/m.exec(text)[1], text]),
  );
}

for (const file of ["release-npm-module.yml", "release.yml", "release-monorepo.yml"]) {
  test(`${file}: the internal job cannot reach public npm`, () => {
    const job = jobsOf(file)["publish-internal"];
    assert.match(job, /^    if: inputs\.registry == 'internal'$/m);
    const permissions = /^    permissions:\n((?:      .*\n)+)/m.exec(job)[1];
    assert.match(permissions, /^      contents: read\b[^\n]*\n$/);
    assert.match(job, /uses: agent-ix\/nodejs-actions\/internal-npm\/publish@main/);
    assert.doesNotMatch(job, /npm publish|NPM_TOKEN|NPM_REGISTRY_TOKEN|registry\.npmjs\.org/);
  });

  test(`${file}: the public job never runs for an internal release or sees the Google key`, () => {
    const job = jobsOf(file).publish;
    assert.match(job, /^    if: inputs\.registry (== 'npmjs'|!= 'internal')$/m);
    assert.doesNotMatch(job, /GCP_KEY/);
  });

  test(`${file}: an unknown choice fails before anything is published`, () => {
    const jobs = jobsOf(file);
    const checking = Object.keys(jobs).find((name) => /registry must be internal or npmjs/.test(jobs[name]));
    for (const name of ["publish-internal", "publish"]) {
      assert.match(jobs[name], new RegExp(`^    needs: (\\[.*)?\\b${checking}\\b`, "m"));
    }
  });
}

test("public npm is never the default", () => {
  const text = (file) => readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), "utf8");
  assert.match(text("release-npm-module.yml"), /^      registry:\n(?:        .*\n)*?        default: internal$/m);
  for (const file of ["release.yml", "release-monorepo.yml"]) {
    const script = /name: Check the registry choice\n[\s\S]*?run: \|\n((?:          .*\n)+)/.exec(text(file))[1];
    const check = (REGISTRY, NPM_REGISTRY, INTERNAL_REGISTRY = "https://us-west1-npm.pkg.dev/example/packages/") =>
      spawnSync("bash", ["-c", script], { env: { ...process.env, REGISTRY, NPM_REGISTRY, INTERNAL_REGISTRY, DRY_RUN: "false" } }).status;
    assert.equal(check("internal", "https://registry.npmjs.org", ""), 1);
    assert.equal(check("", "https://registry.npmjs.org/"), 1);
    assert.equal(check("", "https://npm.pkg.github.com"), 0);
    assert.equal(check("npmjs", "https://registry.npmjs.org"), 0);
    assert.equal(check("internal", "https://registry.npmjs.org"), 0);
    assert.equal(check("public", "https://registry.npmjs.org"), 1);
  }
});

const workflows = ["release-npm-module.yml", "release.yml", "release-monorepo.yml"];

test("the internal registry and scope are the caller's settings, with no value built in", () => {
  for (const file of workflows) {
    const text = readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(text, /npm\.pkg\.dev/);
    assert.match(text, /registry: \$\{\{ inputs\.internal_registry_url \|\| vars\.INTERNAL_NPM_REGISTRY \}\}/);
    assert.match(text, /scope: \$\{\{ inputs\.internal_scope \|\| vars\.INTERNAL_NPM_SCOPE \}\}/);
  }
});

test("a package whose publishConfig names another registry can't go to public npm", () => {
  for (const file of workflows) {
    const job = jobsOf(file).publish;
    const script = /name: Refuse a package[^\n]*\n[\s\S]*?run: \|\n((?:          .*\n)+)/.exec(job)[1];
    assert.ok(job.indexOf("Refuse a package") < job.indexOf("setup-node"));
    const refuse = (publishConfig) => {
      const cwd = mkdtempSync(join(tmpdir(), "guard-"));
      writeFileSync(join(cwd, "package.json"), JSON.stringify({ name: "@example/a", publishConfig }));
      return spawnSync("bash", ["-c", script], { cwd }).status;
    };
    assert.equal(refuse({ registry: "https://us-west1-npm.pkg.dev/example/packages/" }), 1);
    assert.equal(refuse({ registry: "https://registry.npmjs.org/", access: "public" }), 0);
    assert.equal(refuse(undefined), 0);
  }
});
