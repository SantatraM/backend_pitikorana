import "dotenv/config";
import { createApp } from "./app.js";
import { processImageWithSharp } from "./runtime/node/imageProcessor.node.js";
import { createPhotoUploadMiddleware } from "./runtime/node/photoUpload.middleware.js";
import { createVaovaoUploadMiddleware } from "./runtime/node/vaovaoUpload.middleware.js";
import { startVaovaoArchiveScheduler, stopVaovaoArchiveScheduler } from "./runtime/node/vaovaoArchive.scheduler.js";

const app = createApp({
  photoUploadMiddleware: createPhotoUploadMiddleware(),
  vaovaoUploadMiddleware: createVaovaoUploadMiddleware(),
  requestContext: { imageProcessor: processImageWithSharp },
});

const PORT = process.env.PORT || 3000;

let stopping = false;
const server = app.listen(PORT, (error) => {
  if (error) {
    console.error(JSON.stringify({ event: "http_start_error" }));
    process.exitCode = 1;
    return;
  }
  console.log(`Serveur lancé sur http://localhost:${PORT}`);
  if (!stopping) startVaovaoArchiveScheduler();
});

function shutdown() {
  if (stopping) return;
  stopping = true;
  void stopVaovaoArchiveScheduler();
  server.close();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
function cleanupScheduler() {
  void stopVaovaoArchiveScheduler();
  process.removeListener("SIGINT", shutdown);
  process.removeListener("SIGTERM", shutdown);
}
server.once("close", cleanupScheduler);
server.once("error", cleanupScheduler);
