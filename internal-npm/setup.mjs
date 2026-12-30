// Signs npm in to one Artifact Registry npm repository.
//
// The service account key never leaves this process: it signs one request for an
// access token that lasts at most an hour, and only that token is written, to the
// user's ~/.npmrc and never into the checkout. The token is registered as a mask
// before anything else can print it. The key is not base64-encoded anywhere,
// because GitHub masks a secret only in the exact form it was stored in.

import { createSign } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://artifactregistry.googleapis.com/v1";
const TOKEN_SCOPE = "https://www.googleapis.com/auth/cloud-platform";
const PERMISSION = {
  read: "artifactregistry.repositories.downloadArtifacts",
  publish: "artifactregistry.repositories.uploadArtifacts",
};

export function parseRegistry(raw) {
  if (!raw) {
    throw new Error(
      "No internal npm registry is set. Set the Actions variable INTERNAL_NPM_REGISTRY to your own registry's address, or pass internal_registry_url.",
    );
  }
  const match = /^https:\/\/([a-z0-9-]+)-npm\.pkg\.dev\/([a-z0-9-]+)\/([a-z0-9-]+)\/?$/.exec(raw ?? "");
  if (!match) {
    throw new Error(
      "registry must be https://<location>-npm.pkg.dev/<project>/<repository>/ (an Artifact Registry npm repository)",
    );
  }
  const [, location, project, repository] = match;
  return {
    url: `https://${location}-npm.pkg.dev/${project}/${repository}/`,
    resource: `projects/${project}/locations/${location}/repositories/${repository}`,
  };
}

export function parseKey(raw) {
  if (!raw?.trim()) throw new Error("gcp-key is empty. Pass the service account key secret.");
  let key;
  try {
    key = JSON.parse(raw);
  } catch {
    // The parser's own message quotes the text it failed on, so it is not shown.
    throw new Error("gcp-key is not JSON. Pass the service account key itself, not an encoded copy.");
  }
  if (!key?.client_email || !key?.private_key) {
    throw new Error("gcp-key is not a service account key.");
  }
  return key;
}

export function signedAssertion(key, now) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iss: key.client_email,
    scope: TOKEN_SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  })}`;
  let signature;
  try {
    signature = createSign("RSA-SHA256").update(body).sign(key.private_key, "base64url");
  } catch {
    throw new Error("gcp-key holds a private key that cannot sign.");
  }
  return `${body}.${signature}`;
}

export async function accessToken(key, fetchImpl, now) {
  const response = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: signedAssertion(key, now),
    }),
  });
  const reply = await response.json().catch(() => ({}));
  if (!response.ok || !reply.access_token) {
    throw new Error(
      `Google refused the service account key (HTTP ${response.status}${reply.error ? `, ${reply.error}` : ""}).`,
    );
  }
  return reply.access_token;
}

export async function checkAccess(registry, mode, token, fetchImpl) {
  const permission = PERMISSION[mode];
  const response = await fetchImpl(`${API}/${registry.resource}:testIamPermissions`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ permissions: [permission] }),
  });
  if (response.status === 404) throw new Error(`${registry.resource} does not exist.`);
  if (!response.ok) {
    throw new Error(`Could not check access to ${registry.resource} (HTTP ${response.status}).`);
  }
  const reply = await response.json().catch(() => ({}));
  if (!reply.permissions?.includes(permission)) {
    throw new Error(`The service account key lacks ${permission} on ${registry.resource}, or it does not exist.`);
  }
}

export function npmrc(existing, scope, registryUrl, token) {
  const host = registryUrl.slice("https:".length);
  const ours = [`${scope}:registry=`, `${host}:_authToken=`];
  const kept = existing
    .split("\n")
    .filter((line) => line.trim() !== "" && !ours.some((prefix) => line.startsWith(prefix)));
  return [...kept, `${ours[0]}${registryUrl}`, `${ours[1]}${token}`, ""].join("\n");
}

export async function setup({ env, home, fetchImpl = fetch, log = console.log, now = Math.floor(Date.now() / 1000) }) {
  const mode = env.MODE;
  if (!Object.hasOwn(PERMISSION, mode)) throw new Error("mode must be read or publish.");
  if (!/^@[a-z0-9][a-z0-9._-]*$/.test(env.SCOPE ?? "")) throw new Error("scope must look like @name.");
  const registry = parseRegistry(env.REGISTRY);
  const token = await accessToken(parseKey(env.GCP_KEY), fetchImpl, now);
  log(`::add-mask::${token}`);
  await checkAccess(registry, mode, token, fetchImpl);

  const file = join(home, ".npmrc");
  const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
  writeFileSync(file, npmrc(existing, env.SCOPE, registry.url, token), { mode: 0o600 });
  chmodSync(file, 0o600);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `registry=${registry.url}\n`);
  log(`${env.SCOPE} now uses ${registry.url} (${mode})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await setup({ env: process.env, home: homedir() });
  } catch (error) {
    console.log(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
