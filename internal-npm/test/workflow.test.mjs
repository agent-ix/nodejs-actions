import assert from "node:assert/strict";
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
    assert.doesNotMatch(job, /NPM_TOKEN|NPM_REGISTRY_TOKEN|registry\.npmjs\.org/);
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

test("the module workflow names the internal registry on the command line", () => {
  const job = jobsOf("release-npm-module.yml")["publish-internal"];
  assert.match(job, /"--registry=\$REGISTRY"/);
  assert.match(job, /npm pkg delete publishConfig/);
});
