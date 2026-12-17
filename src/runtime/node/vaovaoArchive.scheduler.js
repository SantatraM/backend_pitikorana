// Node-only scheduler. Importing this module never starts a timer or a job.
import { runArchiveCli } from "./vaovaoArchive.job.js";

export const ARCHIVE_INTERVAL_MS = 60 * 60 * 1000;
let activeScheduler;

export function startVaovaoArchiveScheduler({
  env = process.env,
  run = runArchiveCli,
  clock = { setInterval, clearInterval, now: Date.now },
  log = (entry) => console.info(JSON.stringify(entry)),
} = {}) {
  if (activeScheduler) return activeScheduler;
  if (env.VAOVAO_ARCHIVE_SCHEDULER_ENABLED !== "true") return null;

  let timer;
  let inFlight;
  let stopped = false;
  let stopping;
  const emit = (event, fields = {}) => {
    // Neither configuration nor error objects may enter these logs.
    try { log({ event, time: new Date(clock.now()).toISOString(), ...fields }); }
    catch { /* A logging failure must not interrupt the HTTP server. */ }
  };
  const tick = (trigger) => {
    if (stopped) return;
    if (inFlight) {
      emit("archive_scheduler_skipped", { reason: "running", trigger });
      return;
    }
    emit("archive_scheduler_tick", { trigger });
    // Reserve the execution before invoking even a synchronously throwing job.
    inFlight = Promise.resolve().then(async () => {
      if (stopped) return;
      const code = await run({ env });
      emit("archive_scheduler_result", {
        trigger, exit_code: [0, 1, 75, 78].includes(code) ? code : 1,
      });
    }).catch(() => {
      emit("archive_scheduler_error", { trigger });
    }).finally(() => { inFlight = undefined; });
  };
  const controller = Object.freeze({
    stop() {
      if (stopping) return stopping;
      stopped = true;
      clock.clearInterval(timer);
      // Keep the singleton reserved until the running job has closed its client.
      stopping = Promise.resolve(inFlight).then(() => {
        if (activeScheduler === controller) activeScheduler = undefined;
        emit("archive_scheduler_stopped");
      });
      return stopping;
    },
  });

  activeScheduler = controller;
  try {
    timer = clock.setInterval(() => tick("interval"), ARCHIVE_INTERVAL_MS);
    timer.unref?.();
  } catch {
    activeScheduler = undefined;
    emit("archive_scheduler_error", { trigger: "initialization" });
    return null;
  }
  emit("archive_scheduler_started", { interval_ms: ARCHIVE_INTERVAL_MS });
  tick("startup");
  return controller;
}

export function stopVaovaoArchiveScheduler() {
  return activeScheduler?.stop() ?? Promise.resolve();
}
