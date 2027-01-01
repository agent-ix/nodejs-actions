import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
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
    const check = (REGISTRY, NPM_REGISTRY) =>
      spawnSync("bash", ["-c", script], { env: { ...process.env, REGISTRY, NPM_REGISTRY, DRY_RUN: "false" } }).status;
    assert.equal(check("", "https://registry.npmjs.org/"), 1);
    assert.equal(check("", "https://npm.pkg.github.com"), 0);
    assert.equal(check("npmjs", "https://registry.npmjs.org"), 0);
    assert.equal(check("internal", "https://registry.npmjs.org"), 0);
    assert.equal(check("public", "https://registry.npmjs.org"), 1);
  }
});

// FR-004-AC-10
test("a public module release is staged, never published directly", () => {
  const job = jobsOf("release-npm-module.yml").publish;
  const commands = job.split("\n").filter((line) => !line.trim().startsWith("#"));
  assert.ok(commands.some((line) => /^\s*npm stage publish --access public /.test(line)));
  assert.ok(!commands.some((line) => /\bnpm publish\b/.test(line)));
});
