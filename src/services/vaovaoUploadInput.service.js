import { getRequestContext } from "../config/requestContext.js";
import { normalizeWebPhotoFile } from "./photoUploadInput.service.js";
import { vaovaoError } from "./vaovaoValidation.js";

export function parseVaovaoWorkerUpload(req, _res, next) {
  try {
    const upload = getRequestContext()?.vaovaoUpload;
    if (!upload) throw vaovaoError("VAOVAO_UNAVAILABLE", "Adaptateur multipart VAOVAO indisponible.");
    if (upload.error) throw upload.error;
    const form = upload.form;
    const allowed = new Set(["fichier", "revision", "texte_alternatif"]);
    for (const key of form.keys()) {
      if (!allowed.has(key) || form.getAll(key).length !== 1) {
        throw vaovaoError("VAOVAO_INVALID", "Formulaire multipart invalide.");
      }
    }
    const file = normalizeWebPhotoFile(form.get("fichier"));
    if (!file) throw vaovaoError("VAOVAO_INVALID", "Un fichier est obligatoire.");
    req.body = { revision: form.get("revision") };
    if (form.has("texte_alternatif")) req.body.texte_alternatif = form.get("texte_alternatif");
    req.vaovaoFile = file;
    next();
  } catch (error) { next(error); }
}
