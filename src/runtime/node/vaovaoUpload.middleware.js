import multer from "multer";
import { normalizeMemoryPhotoFile } from "../../services/photoUploadInput.service.js";
import { VAOVAO_MAX_FILE_SIZE } from "../../services/vaovaoFile.service.js";
import { vaovaoError } from "../../services/vaovaoValidation.js";

export function createVaovaoUploadMiddleware() {
  const upload = multer({ storage: multer.memoryStorage(),
    limits: { fileSize: VAOVAO_MAX_FILE_SIZE, files: 1, fields: 2, fieldSize: 1200, parts: 3 },
  }).single("fichier");
  return (req, res, next) => upload(req, res, (error) => {
    if (error) {
      const tooLarge = error.code === "LIMIT_FILE_SIZE";
      return next(vaovaoError(tooLarge ? "VAOVAO_MEDIA_SIZE" : "VAOVAO_INVALID",
        tooLarge ? "Le fichier ne doit pas dépasser 10 000 000 octets." : "Formulaire multipart invalide."));
    }
    req.vaovaoFile = normalizeMemoryPhotoFile(req.file);
    return next();
  });
}
