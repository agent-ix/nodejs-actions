import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const workflow = readFileSync(new URL("../../.github/workflows/release-npm-module.yml", import.meta.url), "utf8");
const jobs = Object.fromEntries(
  workflow
    .slice(workflow.indexOf("\njobs:\n") + 7)
    .split(/^(?=  [a-z][a-z-]*:$)/m)
    .map((text) => [/^  ([a-z-]+):$/m.exec(text)?.[1], text]),
);

test("the internal job cannot reach public npm", () => {
  const job = jobs["publish-internal"];
  assert.match(job, /^    if: inputs\.registry == 'internal'$/m);
  const permissions = /^    permissions:\n((?:      .*\n)+)/m.exec(job)[1];
  assert.match(permissions, /^      contents: read\b[^\n]*\n$/);
  assert.doesNotMatch(job, /NPM_TOKEN|registry\.npmjs\.org/);
  assert.match(job, /"--registry=\$REGISTRY"/);
  assert.match(job, /npm pkg delete publishConfig/);
});

test("public npm needs the npmjs choice and never sees the Google key", () => {
  const job = jobs.publish;
  assert.match(job, /^    if: inputs\.registry == 'npmjs'$/m);
  assert.doesNotMatch(job, /GCP_KEY/);
});

test("both jobs wait for the choice to be checked", () => {
  assert.deepEqual(Object.keys(jobs).filter((name) => name !== "undefined"), ["choice", "publish-internal", "publish"]);
  for (const name of ["publish-internal", "publish"]) assert.match(jobs[name], /^    needs: choice$/m);
});
