import { Buffer } from "node:buffer";
import { processImage } from "./imageProcessor.service.js";
import { vaovaoError } from "./vaovaoValidation.js";

export const VAOVAO_MAX_FILE_SIZE = 10000000;
export const VAOVAO_MAX_MULTIPART_SIZE = 10050000;

function invalidFile() {
  throw vaovaoError("VAOVAO_MEDIA_TYPE", "Fichier JPG, PNG, WebP ou PDF valide requis.");
}

async function bytesFor(file) {
  if (!file || !Number.isSafeInteger(file.size) || file.size < 1) invalidFile();
  if (file.size > VAOVAO_MAX_FILE_SIZE) throw vaovaoError("VAOVAO_MEDIA_SIZE", "Fichier trop volumineux.");
  if (file.bytes instanceof Uint8Array) {
    if (file.bytes.length !== file.size) invalidFile();
    return Buffer.from(file.bytes);
  }
  if (typeof file.stream !== "function") invalidFile();
  const reader = file.stream().getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > file.size || size > VAOVAO_MAX_FILE_SIZE) {
        await reader.cancel();
        throw vaovaoError("VAOVAO_MEDIA_SIZE", "Fichier trop volumineux.");
      }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  if (size !== file.size) invalidFile();
  return Buffer.concat(chunks, size);
}

function detectedType(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF"
      && bytes.toString("ascii", 8, 12) === "WEBP" && bytes.readUInt32LE(4) + 8 === bytes.length) return "image/webp";
  if (/^%PDF-(1\.[0-7]|2\.0)[\r\n]/.test(bytes.toString("latin1", 0, 12))) return "application/pdf";
  invalidFile();
}

function validatePdf(bytes) {
  // Bounded structural checks, without executing or rendering PDF content.
  // Covers classic xref tables and PDF 1.5+ cross-reference streams.
  const tail = bytes.toString("latin1", Math.max(0, bytes.length - 2048));
  const trailer = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail);
  if (!trailer) invalidFile();
  const offset = Number(trailer[1]);
  if (!Number.isSafeInteger(offset) || offset < 8 || offset >= bytes.length) invalidFile();
  const crossReference = bytes.toString("latin1", offset, Math.min(bytes.length, offset + 2048));
  if (!/^xref\s/.test(crossReference)
      && !/^\d+\s+\d+\s+obj\b[\s\S]*\/Type\s*\/XRef\b/.test(crossReference)) invalidFile();
}

export async function prepareVaovaoFile(file) {
  const input = await bytesFor(file);
  const mime = detectedType(input);
  if (file.type && file.type !== "application/octet-stream" && file.type !== mime) invalidFile();
  let bytes = input;
  let outputMime = mime;
  if (mime === "application/pdf") {
    validatePdf(input);
  } else {
    if (input.length > 5000000) throw vaovaoError("VAOVAO_MEDIA_SIZE", "Une image ne doit pas dépasser 5 000 000 octets.");
    try {
      bytes = Buffer.from(await processImage({ type: mime, size: input.length, bytes: input,
        stream: () => new Blob([input]).stream() }));
    } catch (error) {
      if (error.code === "IMAGE_PROCESSOR_UNAVAILABLE") throw error;
      invalidFile();
    }
    if (detectedType(bytes) !== "image/webp") invalidFile();
    if (bytes.length > 5000000) throw vaovaoError("VAOVAO_MEDIA_SIZE", "Image traitée trop volumineuse.");
    outputMime = "image/webp";
  }
  const extension = outputMime === "application/pdf" ? "pdf" : "webp";
  const original = typeof file.name === "string" ? file.name : "fichier";
  const basename = original.split(/[\\/]/).at(-1).replace(/[\u0000-\u001f\u007f]/g, "");
  const stem = basename.replace(/\.[^.]*$/, "").trim() || "fichier";
  const name = `${[...stem.toWellFormed()].slice(0, 240).join("")}.${extension}`;
  return { bytes, mime: outputMime, type: extension === "pdf" ? "PDF" : "IMAGE", extension, name };
}
