import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  ARCHIVE_INTERVAL_MS, startVaovaoArchiveScheduler, stopVaovaoArchiveScheduler,
} from "./vaovaoArchive.scheduler.js";

const flush = () => new Promise(setImmediate);
const enabled = { VAOVAO_ARCHIVE_SCHEDULER_ENABLED: "true", PRIVATE: "sentinel-secret" };
afterEach(() => stopVaovaoArchiveScheduler());

function harness(run = async () => 0) {
  let now = 0;
  let nextId = 0;
  const timers = new Map(), logs = [], calls = [];
  const clock = {
    now: () => now,
    setInterval(callback, delay) {
      const id = ++nextId;
      timers.set(id, { callback, delay, next: now + delay });
      return id;
    },
    clearInterval(id) { timers.delete(id); },
  };
  const options = { env: enabled, clock, log: (e) => logs.push(e), run: async (args) => {
    calls.push({ at: now, env: args.env });
    return run(args);
  } };
  return {
    options, timers, logs, calls,
    start: () => startVaovaoArchiveScheduler(options),
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.values()].filter((t) => t.next <= end).sort((a, b) => a.next - b.next)[0];
        if (!due) break;
        now = due.next;
        due.next += due.delay;
        due.callback();
        await flush();
      }
      now = end;
      await flush();
    },
  };
}

for (const value of [undefined, "false", "TRUE", "1", "", true]) {
  test(`disabled unless explicitly true as a string: ${String(value)}`, async () => {
    const h = harness();
    assert.equal(startVaovaoArchiveScheduler({ ...h.options, env: { VAOVAO_ARCHIVE_SCHEDULER_ENABLED: value } }), null);
    await h.advance(2 * ARCHIVE_INTERVAL_MS);
    assert.equal(h.calls.length, 0);
    assert.equal(h.timers.size, 0);
  });
}

test("one immediate startup check and next check at exactly 60 minutes", async () => {
  const h = harness();
  h.start();
  await flush();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].env, enabled);
  await h.advance(ARCHIVE_INTERVAL_MS - 1);
  assert.equal(h.calls.length, 1);
  await h.advance(1);
  assert.deepEqual(h.calls.map((c) => c.at), [0, ARCHIVE_INTERVAL_MS]);
  assert.deepEqual(h.logs.filter((l) => l.event === "archive_scheduler_tick").map((l) => l.trigger), ["startup", "interval"]);
});

test("repeated initialization returns the same controller without another timer or job", async () => {
  const h = harness();
  const controller = h.start();
  assert.equal(h.start(), controller);
  assert.equal(startVaovaoArchiveScheduler({ env: {} }), controller);
  await flush();
  assert.equal(h.timers.size, 1);
  assert.equal(h.calls.length, 1);
});

test("busy ticks are skipped, not queued or executed concurrently", async () => {
  let release;
  let first = true;
  const h = harness(() => {
    if (first) { first = false; return new Promise((resolve) => { release = resolve; }); }
    return 0;
  });
  h.start();
  await flush();
  await h.advance(2 * ARCHIVE_INTERVAL_MS);
  assert.equal(h.calls.length, 1);
  assert.equal(h.logs.filter((e) => e.event === "archive_scheduler_skipped").length, 2);
  release(0);
  await flush();
  assert.equal(h.calls.length, 1);
  await h.advance(ARCHIVE_INTERVAL_MS);
  assert.equal(h.calls.length, 2);
});

for (const name of ["throw", "reject"]) {
  test(`${name} is sanitized and does not prevent the next hourly check`, async () => {
    let count = 0;
    const h = harness();
    h.options.run = () => {
      if (++count > 1) return 0;
      if (name === "throw") throw new Error("sentinel-secret");
      return Promise.reject(new Error("sentinel-secret"));
    };
    h.start();
    await flush();
    assert.equal(h.logs.filter((e) => e.event === "archive_scheduler_error").length, 1);
    assert.ok(!JSON.stringify(h.logs).includes("sentinel-secret"));
    await h.advance(ARCHIVE_INTERVAL_MS);
    assert.equal(count, 2);
    assert.equal(h.logs.at(-1).exit_code, 0);
  });
}

for (const code of [0, 1, 75, 78]) {
  test(`CLI return code ${code} is recorded without exiting the HTTP process`, async () => {
    const h = harness(async () => code);
    h.start();
    await flush();
    assert.equal(h.logs.at(-1).exit_code, code);
    assert.equal(h.timers.size, 1);
  });
}

test("stop clears the timer, is idempotent and prevents later checks", async () => {
  const h = harness();
  const controller = h.start();
  await flush();
  const stopped = controller.stop();
  assert.equal(controller.stop(), stopped);
  await stopped;
  await h.advance(3 * ARCHIVE_INTERVAL_MS);
  assert.equal(h.calls.length, 1);
  assert.equal(h.timers.size, 0);
  assert.equal(h.logs.at(-1).event, "archive_scheduler_stopped");
});

test("shutdown before the queued startup check prevents the job from starting", async () => {
  const h = harness();
  await h.start().stop();
  assert.equal(h.calls.length, 0);
  assert.equal(h.timers.size, 0);
});

test("stop waits for the running job and retains the singleton until cleanup", async () => {
  let release;
  const h = harness(() => new Promise((resolve) => { release = resolve; }));
  const controller = h.start();
  await flush();
  let finished = false;
  const stopping = controller.stop().then(() => { finished = true; });
  await flush();
  assert.equal(finished, false);
  assert.equal(h.start(), controller);
  assert.equal(h.timers.size, 0);
  release(0);
  await stopping;
  assert.equal(finished, true);
});

test("a new backend lifecycle performs a natural startup check again", async () => {
  const h = harness();
  const first = h.start();
  await flush();
  await first.stop();
  assert.notEqual(h.start(), first);
  await flush();
  assert.equal(h.calls.length, 2);
  assert.equal(h.timers.size, 1);
});

test("logging failure cannot stop the job or break scheduling", async () => {
  const h = harness();
  h.options.log = () => { throw new Error("sentinel-secret"); };
  h.start();
  await flush();
  await h.advance(ARCHIVE_INTERVAL_MS);
  assert.equal(h.calls.length, 2);
});

test("timer initialization failure is contained and can be initialized on a later lifecycle", async () => {
  const h = harness();
  assert.equal(startVaovaoArchiveScheduler({ ...h.options, clock: {
    ...h.options.clock, setInterval() { throw new Error("sentinel-secret"); },
  } }), null);
  await flush();
  assert.equal(h.calls.length, 0);
  assert.ok(!JSON.stringify(h.logs).includes("sentinel-secret"));
  assert.ok(h.start());
  await flush();
  assert.equal(h.calls.length, 1);
});
