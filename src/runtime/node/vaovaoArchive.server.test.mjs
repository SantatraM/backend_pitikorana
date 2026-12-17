// Real loopback HTTP lifecycle; application dependencies and archive job mocked.
import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";

const savedFlag = process.env.VAOVAO_ARCHIVE_SCHEDULER_ENABLED;
const savedPort = process.env.PORT;
const savedExitCode = process.exitCode;
let server;
let listenPort = 0;
let listeningOutcome;
let jobCalls = 0;
let bootNumber = 0;
const logs = [];
const originalConsoleError = console.error;
mock.method(console, "info", (entry) => logs.push(JSON.parse(entry)));
mock.method(console, "log", () => {});
mock.method(console, "error", (entry, ...args) => {
  if (typeof entry === "string" && entry.startsWith("{")) logs.push(JSON.parse(entry));
  else originalConsoleError(entry, ...args);
});
mock.module("dotenv/config", { namedExports: {} });
mock.module("./vaovaoArchive.job.js", { namedExports: {
  async runArchiveCli() { jobCalls++; throw new Error("private-sentinel"); },
} });
mock.module("./imageProcessor.node.js", { namedExports: { processImageWithSharp() {} } });
mock.module("./photoUpload.middleware.js", { namedExports: { createPhotoUploadMiddleware: () => "photo" } });
mock.module("./vaovaoUpload.middleware.js", { namedExports: { createVaovaoUploadMiddleware: () => "vaovao" } });
mock.module("../../app.js", { namedExports: {
  createApp(options) {
    assert.equal(options.photoUploadMiddleware, "photo");
    assert.equal(options.vaovaoUploadMiddleware, "vaovao");
    assert.equal(typeof options.requestContext.imageProcessor, "function");
    return { listen(port, ready) {
      assert.equal(port, "0");
      assert.equal(jobCalls, 0, "No job before the successful listening event");
      server = createServer((req, res) => {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ path: req.url, apiAvailable: true }));
      });
      listeningOutcome = new Promise((resolve) => {
        server.once("listening", () => resolve("listening"));
        server.once("error", () => resolve("error"));
      });
      // Express 5 passes startup errors to the listen callback as well.
      server.once("error", ready);
      server.listen(listenPort, "127.0.0.1", ready);
      return server;
    } };
  },
} });
const { stopVaovaoArchiveScheduler } = await import("./vaovaoArchive.scheduler.js");
const flush = () => new Promise(setImmediate);

async function boot(enabled) {
  jobCalls = 0;
  logs.length = 0;
  process.env.PORT = "0";
  if (enabled) process.env.VAOVAO_ARCHIVE_SCHEDULER_ENABLED = "true";
  else delete process.env.VAOVAO_ARCHIVE_SCHEDULER_ENABLED;
  await import(`../../server.js?local-test=${++bootNumber}`);
  const outcome = await listeningOutcome;
  await flush();
  return outcome;
}
async function api() {
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/sentinel`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { path: "/api/sentinel", apiAvailable: true });
}
afterEach(async () => {
  if (server?.listening) {
    const closed = once(server, "close");
    server.close();
    await closed;
  }
  await stopVaovaoArchiveScheduler();
  listenPort = 0;
  process.exitCode = savedExitCode;
  if (savedFlag === undefined) delete process.env.VAOVAO_ARCHIVE_SCHEDULER_ENABLED;
  else process.env.VAOVAO_ARCHIVE_SCHEDULER_ENABLED = savedFlag;
  if (savedPort === undefined) delete process.env.PORT;
  else process.env.PORT = savedPort;
});

test("server remains available with scheduler disabled by default", async () => {
  await boot(false);
  await api();
  assert.equal(jobCalls, 0);
  assert.equal(logs.length, 0);
});

test("successful HTTP startup precedes the automatic check; job failure leaves HTTP available", async () => {
  await boot(true);
  assert.equal(jobCalls, 1);
  assert.equal(logs.filter((e) => e.event === "archive_scheduler_error").length, 1);
  assert.ok(!JSON.stringify(logs).includes("private-sentinel"));
  await api();
  await api();
  assert.equal(jobCalls, 1);
});

test("occupied port: failed Express 5 startup must never initialize the scheduler", async () => {
  const occupied = createServer();
  occupied.listen(0, "127.0.0.1");
  await once(occupied, "listening");
  listenPort = occupied.address().port;
  const baseline = process.listenerCount("SIGTERM");
  try {
    assert.equal(await boot(true), "error");
    assert.equal(jobCalls, 0);
    assert.equal(process.exitCode, 1);
    assert.ok(!logs.some((e) => e.event === "archive_scheduler_started"));
    assert.equal(process.listenerCount("SIGTERM"), baseline);
  } finally {
    const closed = once(occupied, "close");
    occupied.close();
    await closed;
  }
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  test(`${signal} closes HTTP and stops the scheduler without another job`, async () => {
    const baseline = process.listenerCount(signal);
    await boot(true);
    const closed = once(server, "close");
    process.emit(signal);
    await closed;
    await flush();
    assert.equal(server.listening, false);
    assert.equal(jobCalls, 1);
    assert.equal(logs.at(-1).event, "archive_scheduler_stopped");
    assert.equal(process.listenerCount(signal), baseline);
  });
}
