import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tls from "node:tls";
import { once } from "node:events";
import pg from "pg";
import { postgresPoolConfig } from "./postgresPoolConfig.js";
const path = name => fileURLToPath(new URL(`fixtures/postgres-tls/${name}`, import.meta.url));
const env = { DATABASE_URL: "postgresql://synthetic:sentinel-password@localhost:5432/synthetic", DATABASE_CA_FILE: path("ca.crt") };
test("pg resolves strict CA, server identity and decoded credentials without URL overrides", () => {
  for (const mode of ["", "?sslmode=require", "?sslmode=verify-ca", "?sslmode=verify-full"]) {
    const config = postgresPoolConfig({ ...env, DATABASE_URL: env.DATABASE_URL + mode });
    const resolved = new pg.Client(config).connectionParameters;
    assert.equal(resolved.ssl.rejectUnauthorized, true);assert.equal(resolved.ssl.servername, "localhost");
    assert.equal(resolved.ssl.ca, readFileSync(path("ca.crt"), "utf8"));assert.equal(config.connectionString, undefined);
    assert.deepEqual(Object.keys(config).sort(), ["host", "port", "user", "password", "database", "ssl"].sort());
  }
});
for (const query of ["?sslmode=disable", "?sslmode=no-verify", "?sslmode=prefer", "?sslrootcert=unknown", "?sslcert=unknown", "?sslkey=unknown", "?options=unsafe", "?sslmode=require&sslmode=verify-full"]) {
  test(`unsafe or ambiguous URL rejected: ${query}`, () => assert.throws(() => postgresPoolConfig({ ...env, DATABASE_URL: env.DATABASE_URL + query }), { code: "DATABASE_TLS_CONFIG_INVALID" }));
}
test("global insecure TLS rejected and errors expunged", () => {
  assert.throws(() => postgresPoolConfig({ ...env, NODE_TLS_REJECT_UNAUTHORIZED: "0" }), e => e.code === "DATABASE_TLS_CONFIG_INVALID" && !JSON.stringify(e).includes("sentinel-password") && !e.cause);
});
for (const file of ["", "missing-synthetic.crt"]) test(`explicit missing CA rejected: ${file}`, () => assert.throws(() => postgresPoolConfig({ ...env, DATABASE_CA_FILE: file }), { code: "DATABASE_TLS_CONFIG_INVALID" }));
test("invalid CA and non-CA certificates rejected, no fallback", () => {
  for (const pem of ["invalid", readFileSync(path("server.crt"), "utf8"), readFileSync(path("ca.crt"), "utf8") + "garbage"]) assert.throws(() => postgresPoolConfig(env, () => pem), { code: "DATABASE_TLS_CONFIG_INVALID" });
});
test("absent CA keeps strict system trust; no CLI host/port or timeout policy imported", () => {
  const config = postgresPoolConfig({ DATABASE_URL: "postgres://synthetic:pass@example.invalid:6543/test" });
  assert.equal(config.ssl.ca, undefined);assert.equal(config.ssl.rejectUnauthorized, true);assert.equal(config.port, 6543);
  assert.equal(config.query_timeout, undefined);assert.equal(config.max, undefined);
});
test("encoded credentials remain fields, never parsed again as a connection URL", () => {
  const c=postgresPoolConfig({DATABASE_URL:'postgres://synthetic%40user:pass%23word@localhost/db%20name'});
  assert.equal(c.user,'synthetic@user');assert.equal(c.password,'pass#word');assert.equal(c.database,'db name');
});
test("expired or not-yet-valid CA rejected without changing the system clock", () => {
  const original=Date.now;
  try {for(const now of [0,Date.UTC(2100,0,1)]){Date.now=()=>now;assert.throws(()=>postgresPoolConfig(env),{code:'DATABASE_TLS_CONFIG_INVALID'});}}
  finally {Date.now=original;}
});
for (const [name, overrides, expected] of [
  ["trusted certificate and correct name accepted", {}, null],
  ["unknown CA refused", { DATABASE_CA_FILE: undefined }, "UNABLE_TO_VERIFY_LEAF_SIGNATURE"],
  ["wrong DNS name refused", { DATABASE_URL: env.DATABASE_URL.replace("localhost", "wrong.example.invalid") }, "ERR_TLS_CERT_ALTNAME_INVALID"],
]) test(`real local TLS handshake: ${name}`, async () => {
  const server = tls.createServer({ key: readFileSync(path("server.key")), cert: readFileSync(path("server.crt")) }, socket => socket.end());
  server.on("tlsClientError", () => {});
  server.listen(0, "127.0.0.1");await once(server, "listening");
  let client;
  try {
    const config = postgresPoolConfig({ ...env, ...overrides });
    client = tls.connect({ ...config.ssl, host: "127.0.0.1", port: server.address().port });
    if (expected) await assert.rejects(once(client, "secureConnect"), e => expected === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" ? [expected, "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "SELF_SIGNED_CERT_IN_CHAIN"].includes(e.code) : e.code === expected);
    else { await once(client, "secureConnect");assert.equal(client.authorized, true); }
  } finally { client?.destroy();await new Promise(resolve => server.close(resolve)); }
});
