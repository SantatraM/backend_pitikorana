import { getRequestContext } from "../config/requestContext.js";
import { getStorageBucketInfo, uploadStorageObject, downloadStorageObject } from "./storage.service.js";
import { vaovaoError } from "./vaovaoValidation.js";

async function requirePrivateBucket(bucket) {
  if (typeof bucket !== "string" || !/^[a-zA-Z0-9_-]+$/.test(bucket)) {
    throw vaovaoError("VAOVAO_UNAVAILABLE", "Le bucket privé VAOVAO doit être configuré.");
  }
  const info = await getStorageBucketInfo(bucket);
  if (info.id !== bucket || info.public !== false) {
    throw vaovaoError("VAOVAO_UNAVAILABLE", "Le stockage VAOVAO doit être privé.");
  }
  return bucket;
}

export async function getVaovaoUploadBucket() {
  const env = getRequestContext()?.env;
  return requirePrivateBucket(env?.VAOVAO_STORAGE_BUCKET ?? process.env.VAOVAO_STORAGE_BUCKET);
}

export async function storeVaovaoFile(bucket, path, bytes, mime) {
  await uploadStorageObject(bucket, path, bytes, mime);
  // Include the bucket in the internal locator so changing upload configuration
  // never redirects old media to a different bucket. This is never returned.
  return `${bucket}/${path}`;
}

export async function readVaovaoFile(locator, articleId) {
  const separator = locator.indexOf("/");
  const bucket = locator.slice(0, separator);
  const path = locator.slice(separator + 1);
  if (separator < 1 || !path.startsWith(`vaovao/${articleId}/`)
      || !/^vaovao\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(webp|pdf)$/.test(path)) {
    throw vaovaoError("VAOVAO_UNAVAILABLE", "Référence de stockage invalide.");
  }
  await requirePrivateBucket(bucket);
  return downloadStorageObject(bucket, path);
}
