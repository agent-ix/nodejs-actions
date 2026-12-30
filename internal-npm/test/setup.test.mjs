import assert from "node:assert/strict";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { npmrc, parseRegistry, setup } from "../setup.mjs";

const REGISTRY = "https://us-west1-npm.pkg.dev/example/packages/";
const TOKEN = "ya29.test-token";
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const KEY = JSON.stringify({ client_email: "ci@example.iam.gserviceaccount.com", private_key: privateKey });

function google({ tokenStatus = 200, accessStatus = 200, granted = true } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    const reply = (status, body) => new Response(JSON.stringify(body), { status });
    if (String(url).includes("oauth2")) {
      return tokenStatus === 200
        ? reply(200, { access_token: TOKEN })
        : reply(tokenStatus, { error: "invalid_grant", error_description: "secret detail" });
    }
    const { permissions } = JSON.parse(options.body);
    return reply(accessStatus, granted ? { permissions } : {});
  };
  return { calls, fetchImpl };
}

async function run(overrides = {}, api = google()) {
  const home = mkdtempSync(join(tmpdir(), "internal-npm-"));
  const output = join(home, "output");
  const lines = [];
  const env = { GCP_KEY: KEY, MODE: "publish", REGISTRY, SCOPE: "@agent-ix", GITHUB_OUTPUT: output, ...overrides };
  let error;
  try {
    await setup({ env, home, fetchImpl: api.fetchImpl, log: (line) => lines.push(line), now: 1_800_000_000 });
  } catch (caught) {
    error = caught;
  }
  return { home, output, lines, error, calls: api.calls };
}

test("writes a private ~/.npmrc for the scope and the registry only", async () => {
  const { home, output, error } = await run();
  assert.equal(error, undefined);
  assert.equal(
    readFileSync(join(home, ".npmrc"), "utf8"),
    `@agent-ix:registry=${REGISTRY}\n//us-west1-npm.pkg.dev/example/packages/:_authToken=${TOKEN}\n`,
  );
  assert.equal(statSync(join(home, ".npmrc")).mode & 0o777, 0o600);
  assert.equal(readFileSync(output, "utf8"), `registry=${REGISTRY}\n`);
});

test("masks the token first and prints it nowhere else", async () => {
  const { lines } = await run();
  assert.equal(lines[0], `::add-mask::${TOKEN}`);
  assert.ok(lines.slice(1).every((line) => !line.includes(TOKEN)));
});

test("sends Google a signed request and never the key", async () => {
  const { calls } = await run();
  assert.equal(calls[0].url, "https://oauth2.googleapis.com/token");
  const assertion = new URLSearchParams(calls[0].options.body).get("assertion");
  const [header, claims, signature] = assertion.split(".");
  assert.ok(createVerify("RSA-SHA256").update(`${header}.${claims}`).verify(publicKey, signature, "base64url"));
  const sent = JSON.parse(Buffer.from(claims, "base64url"));
  assert.equal(sent.exp - sent.iat, 3600);
  assert.ok(!JSON.stringify(calls).includes("PRIVATE KEY"));
});

test("asks for the permission that the mode needs", async () => {
  for (const [mode, permission] of [
    ["read", "artifactregistry.repositories.downloadArtifacts"],
    ["publish", "artifactregistry.repositories.uploadArtifacts"],
  ]) {
    const { calls } = await run({ MODE: mode });
    assert.equal(
      calls[1].url,
      "https://artifactregistry.googleapis.com/v1/projects/example/locations/us-west1/repositories/packages:testIamPermissions",
    );
    assert.deepEqual(JSON.parse(calls[1].options.body).permissions, [permission]);
  }
});

test("stops before writing anything when access is missing", async () => {
  for (const [api, message] of [
    [google({ granted: false }), /lacks artifactregistry\.repositories\.uploadArtifacts/],
    [google({ accessStatus: 404 }), /does not exist/],
    [google({ accessStatus: 403 }), /HTTP 403/],
    [google({ tokenStatus: 400 }), /refused the service account key \(HTTP 400, invalid_grant\)/],
  ]) {
    const { home, error } = await run({}, api);
    assert.match(error.message, message);
    assert.throws(() => readFileSync(join(home, ".npmrc")));
  }
});

test("an unusable key is refused without quoting it", async () => {
  for (const key of ["", "  ", "c2VjcmV0LWtleQ==", '{"private_key":"secret-key"}', '{"client_email":"a","private_key":"secret-key"}']) {
    const { error, calls } = await run({ GCP_KEY: key });
    assert.ok(error);
    assert.doesNotMatch(error.message, /secret-key|c2Vj/);
    assert.equal(calls.length, 0);
  }
});

test("only an Artifact Registry npm address is accepted", async () => {
  for (const registry of [
    "https://registry.npmjs.org/",
    "https://npm.pkg.github.com/",
    "http://us-west1-npm.pkg.dev/example/packages/",
    "https://us-west1-python.pkg.dev/example/packages/",
    "https://us-west1-npm.pkg.dev/example/packages/extra/",
    "https://us-west1-npm.pkg.dev.example.org/example/packages/",
    "",
  ]) {
    assert.throws(() => parseRegistry(registry), /registry must be/);
  }
  assert.equal(parseRegistry(REGISTRY.slice(0, -1)).url, REGISTRY);
  assert.throws(() => parseRegistry(""), /INTERNAL_NPM_REGISTRY to your own/);
});

test("a bad mode or scope is refused", async () => {
  assert.match((await run({ MODE: "admin" })).error.message, /mode must be/);
  assert.match((await run({ SCOPE: "agent-ix\nregistry=x" })).error.message, /scope must/);
});

test("keeps other npmrc lines and replaces its own", () => {
  const before = `registry=https://registry.npmjs.org/\n@agent-ix:registry=https://registry.npmjs.org/\n`;
  const once = npmrc(before, "@agent-ix", REGISTRY, "one");
  const twice = npmrc(once, "@agent-ix", REGISTRY, "two");
  assert.equal(
    twice,
    `registry=https://registry.npmjs.org/\n@agent-ix:registry=${REGISTRY}\n//us-west1-npm.pkg.dev/example/packages/:_authToken=two\n`,
  );
});

test("the npmrc never lands in the checkout", async () => {
  const cwd = process.cwd();
  const work = mkdtempSync(join(tmpdir(), "internal-npm-work-"));
  writeFileSync(join(work, "package.json"), "{}");
  process.chdir(work);
  try {
    await run();
    assert.throws(() => readFileSync(join(work, ".npmrc")));
  } finally {
    process.chdir(cwd);
  }
});
