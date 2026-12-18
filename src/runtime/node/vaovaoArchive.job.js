// Importing this module never connects or starts the job.
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Client as PostgreSqlClient } from "pg";
import { runWithDatabaseClient } from "../../config/db.js";
import { runVaovaoArchiveJob } from "../../services/vaovaoArchive.service.js";

export { runVaovaoArchiveJob };

// Reserved for the Node VAOVAO archive CLI; identical on every launcher/host.
export const ARCHIVE_LOCK = Object.freeze([1447112527, 1]);
export const EXIT = Object.freeze({ OK: 0, ERROR: 1, BUSY: 75, CONFIG: 78 });

function invalidConfig() {
  return Object.assign(new Error("Invalid archive configuration"), { archiveConfig: true });
}

export function archiveClientConfig(env, readCA = readFileSync) {
  try {
    const url = new URL(env.DATABASE_URL);
    const port = Number(url.port || 5432);
    const host = url.hostname;
    const direct = /^db\.[a-z0-9]+\.supabase\.co$/.test(host);
    const session = /^[a-z0-9.-]+\.pooler\.supabase\.com$/.test(host);
    // Fail closed for transaction pooling and unknown/custom endpoints.
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || port !== 5432 ||
        (!direct && !session) || !url.username || !url.password ||
        url.pathname.length < 2 || url.hash || env.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
      throw invalidConfig();
    }
    for (const [key, value] of url.searchParams) {
      if (key !== "sslmode" || !["require", "verify-ca", "verify-full"].includes(value)) {
        throw invalidConfig();
      }
    }
    // Explicit fields prevent URL SSL/options parameters overriding strict TLS
    // or the timeout settings in node-postgres. Never log this object.
    const ssl = { rejectUnauthorized: true };
    if (env.VAOVAO_ARCHIVE_CA_FILE) ssl.ca = readCA(env.VAOVAO_ARCHIVE_CA_FILE, "utf8");
    return {
      host, port, user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password), database: decodeURIComponent(url.pathname.slice(1)),
      ssl, application_name: "vaovao-archive-cli", keepAlive: true,
      connectionTimeoutMillis: 10_000, statement_timeout: 30_000,
      query_timeout: 35_000, lock_timeout: 5_000,
      idle_in_transaction_session_timeout: 15_000,
    };
  } catch {
    throw invalidConfig();
  }
}

export async function runArchiveCli({
  env = process.env, Client = PostgreSqlClient, job = runVaovaoArchiveJob,
  log = (entry) => console.info(JSON.stringify(entry)), readCA = readFileSync,
} = {}) {
  const runId = randomUUID();
  const started = Date.now();
  const emit = (event, fields = {}) => log({
    event, run_id: runId, time: new Date().toISOString(), ...fields,
  });
  let client;
  let locked = false;
  let connectionFailed = false;
  let exitCode = EXIT.ERROR;
  let result;
  let phase = "configuration";
  emit("archive_start");
  try {
    client = new Client(archiveClientConfig(env, readCA));
    // Do not expose pg error messages, details, connection strings or stacks.
    client.on("error", () => { connectionFailed = true; });
    phase = "connection";
    await client.connect();
    phase = "lock";
    const lock = await client.query(
      "SELECT pg_try_advisory_lock($1::integer, $2::integer) AS acquired", ARCHIVE_LOCK,
    );
    if (lock.rows[0]?.acquired === false) {
      exitCode = EXIT.BUSY;
    } else {
      if (lock.rows[0]?.acquired !== true) throw new Error("Invalid lock response");
      locked = true;
      phase = "job";
      result = await runWithDatabaseClient(client, job);
      if (connectionFailed) throw new Error("Connection failed");
      exitCode = EXIT.OK;
    }
  } catch (error) {
    exitCode = error?.archiveConfig ? EXIT.CONFIG : EXIT.ERROR;
    emit("archive_error", { phase });
  } finally {
    if (locked) {
      try {
        const unlock = await client.query(
          "SELECT pg_advisory_unlock($1::integer, $2::integer) AS released", ARCHIVE_LOCK,
        );
        if (unlock.rows[0]?.released !== true) throw new Error("Lock not released");
      } catch {
        exitCode = EXIT.ERROR;
        emit("archive_error", { phase: "unlock" });
      }
    }
    if (client) {
      try {
        await client.end();
      } catch {
        exitCode = EXIT.ERROR;
        emit("archive_error", { phase: "close" });
      }
    }
  }
  if (connectionFailed) exitCode = EXIT.ERROR;
  emit("archive_end", {
    exit_code: exitCode, duration_ms: Date.now() - started,
    ...(result && { archived: result.archived, batch_limit_reached: result.batch_limit_reached }),
  });
  return exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runArchiveCli()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch(() => {
      console.error(JSON.stringify({
        event: "vaovao_archive_cli_unhandled_error"
      }));
      process.exitCode = 1;
    });
}
