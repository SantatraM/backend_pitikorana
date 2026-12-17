import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import pg from "pg";
import database from "../../config/db.js";
import { archiveClientConfig, runArchiveCli, ARCHIVE_LOCK, EXIT } from "./vaovaoArchive.job.js";

const url = "postgresql://synthetic:sentinel-password@aws-0-example.pooler.supabase.com:5432/postgres";
const env = { DATABASE_URL: url };
const result = { archived: 2, batch_limit_reached: false };

function harness(options = {}) {
  const calls = [];
  const logs = [];
  let instance;
  class Client extends EventEmitter {
    constructor(config) { super(); this.config = config; instance = this; calls.push("new"); }
    async connect() {
      calls.push("connect");
      if (options.connectError) throw new Error("sentinel-password");
    }
    async query(sql, params) {
      calls.push(sql);
      if (sql.includes("pg_try_advisory_lock")) {
        assert.deepEqual(params, ARCHIVE_LOCK);
        if (options.lockError) throw Object.assign(new Error("sentinel-password"), { code: "57014" });
        return { rows: [{ acquired: !options.busy }] };
      }
      if (sql.includes("pg_advisory_unlock")) {
        assert.deepEqual(params, ARCHIVE_LOCK);
        if (options.unlockError) throw new Error("sentinel-password");
        return { rows: [{ released: !options.unlockMissing }] };
      }
      return { rows: [] };
    }
    async end() { calls.push("end"); if (options.endError) throw new Error("sentinel-password"); }
  }
  const run = (job = async () => { calls.push("job"); return result; }) => runArchiveCli({
    env, Client, job, log: (entry) => logs.push(entry),
  });
  return { run, calls, logs, instance: () => instance };
}

test("session and direct endpoints accepted; strict TLS and all timeouts survive pg parsing", () => {
  for (const target of [url, url.replace("aws-0-example.pooler.supabase.com", "db.synthetic.supabase.co")]) {
    const config = archiveClientConfig({ DATABASE_URL: `${target}?sslmode=require` });
    const actual = new pg.Client(config).connectionParameters; // No connection.
    assert.equal(actual.ssl.rejectUnauthorized, true);
    assert.equal(config.connectionTimeoutMillis, 10_000);
    assert.equal(config.statement_timeout, 30_000);
    assert.equal(config.query_timeout, 35_000);
    assert.equal(config.lock_timeout, 5_000);
    assert.equal(config.idle_in_transaction_session_timeout, 15_000);
    assert.equal(actual.statement_timeout, 30_000);
    assert.equal(config.connectionString, undefined);
  }
});

for (const [name, target] of [
  ["transaction pooler", url.replace(":5432", ":6543")],
  ["unknown host", url.replace("aws-0-example.pooler.supabase.com", "localhost")],
  ["missing URL", undefined], ["malformed URL", "not-a-url"],
  ["TLS disabled", `${url}?sslmode=disable`],
  ["SSL URL certificate override", `${url}?sslrootcert=/tmp/unknown`],
  ["timeout override", `${url}?statement_timeout=0`],
  ["server options override", `${url}?options=-c%20statement_timeout=0`],
]) {
  test(`configuration refused before client creation: ${name}`, async () => {
    let created = false;
    const code = await runArchiveCli({
      env: { DATABASE_URL: target }, Client: class { constructor() { created = true; } },
      log() {}, job() { assert.fail("job must not run"); },
    });
    assert.equal(code, EXIT.CONFIG);
    assert.equal(created, false);
  });
}

test("global insecure TLS setting refused; optional trusted CA loaded without logging paths", () => {
  assert.throws(() => archiveClientConfig({ ...env, NODE_TLS_REJECT_UNAUTHORIZED: "0" }));
  const config = archiveClientConfig({ ...env, VAOVAO_ARCHIVE_CA_FILE: "private-ca" }, (path) => {
    assert.equal(path, "private-ca"); return "synthetic CA";
  });
  assert.equal(config.ssl.ca, "synthetic CA");
  assert.equal(config.ssl.rejectUnauthorized, true);
  assert.throws(() => archiveClientConfig({ ...env, VAOVAO_ARCHIVE_CA_FILE: "private-ca" }, () => {
    throw new Error("sentinel-password");
  }), (error) => !error.message.includes("sentinel-password"));
});

test("success: bound dedicated client, lock before job, unlock and close before final success", async () => {
  const h = harness();
  assert.equal(await h.run(async () => {
    h.calls.push("job");
    await database.query("SELECT synthetic");
    return result;
  }), EXIT.OK);
  assert.deepEqual(h.calls.map((v) => v.includes("pg_try") ? "lock" : v.includes("pg_advisory_unlock") ? "unlock" : v),
    ["new", "connect", "lock", "job", "SELECT synthetic", "unlock", "end"]);
  assert.equal(h.logs.at(-1).archived, 2);
  assert.equal(h.logs.at(-1).exit_code, 0);
});

test("occupied lock: skip job, no unlock of somebody else's lock, close and code 75", async () => {
  const h = harness({ busy: true });
  assert.equal(await h.run(), EXIT.BUSY);
  assert.equal(h.calls.includes("job"), false);
  assert.equal(h.calls.some((v) => v.includes("pg_advisory_unlock")), false);
  assert.equal(h.calls.at(-1), "end");
});

for (const failure of ["connectError", "lockError", "unlockError", "unlockMissing", "endError"]) {
  test(`failure ${failure}: code 1, explicit close, no retry, sanitized logs`, async () => {
    const h = harness({ [failure]: true });
    assert.equal(await h.run(), EXIT.ERROR);
    assert.equal(h.calls.filter((v) => v === "connect").length, 1);
    assert.equal(h.calls.filter((v) => v === "end").length, 1);
    assert.equal(JSON.stringify(h.logs).includes("sentinel-password"), false);
    assert.equal(JSON.stringify(h.logs).includes(url), false);
  });
}

test("job failure after partial work: no retry, unlock/close; never report false zero archived", async () => {
  const h = harness();
  let jobs = 0;
  assert.equal(await h.run(async () => { jobs++; throw new Error("sentinel-password"); }), 1);
  assert.equal(jobs, 1);
  assert.equal(h.calls.at(-1), "end");
  assert.equal(h.logs.at(-1).archived, undefined);
  assert.equal(JSON.stringify(h.logs).includes("sentinel-password"), false);
});

test("asynchronous connection error is handled and prevents success", async () => {
  const h = harness();
  assert.equal(await h.run(async () => {
    h.instance().emit("error", new Error("sentinel-password")); return result;
  }), 1);
  assert.equal(h.calls.at(-1), "end");
});

test("batch ceiling is observable without changing business result or retrying", async () => {
  const h = harness();
  assert.equal(await h.run(async () => ({ archived: 1000, batch_limit_reached: true })), 0);
  assert.equal(h.logs.at(-1).batch_limit_reached, true);
});

test("two overlapping invocations: only one enters the job until it releases the session lock", async () => {
  let held = false;
  let finish;
  let entered;
  const ready = new Promise((resolve) => { entered = resolve; });
  const wait = new Promise((resolve) => { finish = resolve; });
  class SharedLockClient extends EventEmitter {
    async connect() {}
    async end() {}
    async query(sql) {
      if (sql.includes("pg_try")) {
        const acquired = !held;
        if (acquired) held = true;
        return { rows: [{ acquired }] };
      }
      held = false;
      return { rows: [{ released: true }] };
    }
  }
  const args = { env, Client: SharedLockClient, log() {} };
  const first = runArchiveCli({ ...args, job: async () => { entered(); await wait; return result; } });
  await ready;
  assert.equal(await runArchiveCli({ ...args, job: () => assert.fail("concurrent job") }), EXIT.BUSY);
  assert.equal(held, true);
  finish();
  assert.equal(await first, EXIT.OK);
  assert.equal(held, false);
});

test("import is inert and real CLI missing configuration exits 78 without network access", () => {
  const cleanEnv = { ...process.env };
  delete cleanEnv.DATABASE_URL;
  const inert = spawnSync(process.execPath, ["--input-type=module", "-e",
    `await import(${JSON.stringify(new URL("./vaovaoArchive.job.js", import.meta.url).href)})`],
    { env: cleanEnv, encoding: "utf8" });
  assert.equal(inert.status, 0);
  assert.equal(inert.stdout, "");
  const cli = spawnSync(process.execPath, [fileURLToPath(new URL("./vaovaoArchive.job.js", import.meta.url))],
    { env: cleanEnv, encoding: "utf8" });
  assert.equal(cli.status, 78);
  assert.equal(cli.stderr, "");
});

for (const failJournal of [false, true]) {
  test(`unchanged real service uses only the dedicated mock connection: ${failJournal ? "journal timeout/rollback" : "commit"}`, async () => {
    const calls = [];
    class BusinessClient extends EventEmitter {
      async connect() {}
      async end() { calls.push("close"); }
      async query(sql) {
        calls.push(sql);
        if (sql.includes("pg_try")) return { rows: [{ acquired: true }] };
        if (sql.includes("pg_advisory_unlock")) return { rows: [{ released: true }] };
        if (sql.includes("SELECT id FROM public.vaovao_article")) return { rows: [{ id: "synthetic" }] };
        if (sql.includes("UPDATE public.vaovao_article")) return { rows: [{ id: "synthetic" }] };
        if (sql.includes("INSERT INTO public.vaovao_historique") && failJournal) {
          throw Object.assign(new Error("query timeout sentinel-password"), { code: "57014" });
        }
        return { rows: [] };
      }
    }
    assert.equal(await runArchiveCli({ env, Client: BusinessClient, log() {} }), failJournal ? 1 : 0);
    assert.equal(calls.includes("BEGIN"), true);
    assert.equal(calls.includes(failJournal ? "ROLLBACK" : "COMMIT"), true);
    assert.equal(calls.includes(failJournal ? "COMMIT" : "ROLLBACK"), false);
    assert.equal(calls.filter((sql) => sql.includes("INSERT INTO public.vaovao_historique")).length, 1);
    assert.equal(calls.at(-1), "close");
  });
}
