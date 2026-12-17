import express from "express";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireRole } from "../middlewares/role.middleware.js";
import {
  listCategories, createDraft, updateDraft, articleDetail, myArticles,
  deleteArticle, handleVaovaoError,
  submitArticle, submissionDetail, uploadMedia, retireMedia, updateMedia, downloadMedia,
  pendingArticles, administrativeSubmission, approveSubmission,
  refuseSubmission, requestCorrection, administrativeHistory,
  publications, archives, publicationDetail, authorReasons,
} from "../controllers/vaovao.controller.js";
import { parseVaovaoWorkerUpload } from "../services/vaovaoUploadInput.service.js";
import { comments, moderationComments, addComment, moderateComment } from "../controllers/vaovaoComments.controller.js";
import { statistics, consultation } from "../controllers/vaovaoStatistics.controller.js";
import { featured, featureDetail, scheduleFeature, stopFeature, notifications, readNotification } from "../controllers/vaovaoEngagement.controller.js";

export function isVaovaoRequest(pathname) {
  let path = pathname;
  try { path = decodeURIComponent(pathname); } catch { /* Use the original path. */ }
  return /^\/api\/vaovao(?:\/|$)/i.test(path);
}

export function createVaovaoRouter({ mediaUploadMiddleware = parseVaovaoWorkerUpload } = {}) {
  const router = express.Router();
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.use(requireAuth);
  // The global default parser is 100 KiB. VAOVAO accepts up to 256 KiB of
  // structured content plus the article envelope, after authentication.
  router.use(express.json({ limit: "320kb" }));
  router.get("/categories", listCategories);
  router.get("/mes-articles", myArticles);
  router.get("/mise-en-avant", featured);
  router.get("/notifications", notifications);
  router.patch("/notifications/:id/lecture", readNotification);
  router.get("/publications", publications);
  router.get("/archives", archives);
  router.get("/statistiques", statistics);
  router.post("/publications/:id/consultations", consultation);
  router.get("/publications/:id", publicationDetail);
  router.post("/articles", createDraft);
  router.get("/articles/:id", articleDetail);
  router.get("/articles/:id/motifs", authorReasons);
  router.get("/articles/:id/commentaires", comments);
  router.post("/articles/:id/commentaires", addComment);
  router.patch("/articles/:id", updateDraft);
  router.delete("/articles/:id", deleteArticle);
  router.post("/articles/:id/soumissions", submitArticle);
  router.get("/articles/:id/soumissions/:numero", submissionDetail);
  router.post("/articles/:id/medias", mediaUploadMiddleware, uploadMedia);
  router.put("/articles/:id/medias/:mediaId", mediaUploadMiddleware, uploadMedia);
  router.patch("/articles/:id/medias/:mediaId", updateMedia);
  router.delete("/articles/:id/medias/:mediaId", retireMedia);
  router.get("/articles/:id/medias/:mediaId", downloadMedia);
  const administration = express.Router();
  administration.use(requireRole("ADMIN", "PASTEUR"));
  administration.get("/articles", pendingArticles);
  administration.get("/articles/:id/mise-en-avant", featureDetail);
  administration.put("/articles/:id/mise-en-avant", scheduleFeature);
  administration.post("/articles/:id/mise-en-avant/arret", stopFeature);
  administration.get("/articles/:id/commentaires", moderationComments);
  administration.patch("/articles/:id/commentaires/:commentId", moderateComment);
  administration.get("/articles/:id/soumissions/:numero", administrativeSubmission);
  administration.post("/articles/:id/soumissions/:numero/approbation", approveSubmission);
  administration.post("/articles/:id/soumissions/:numero/refus", refuseSubmission);
  administration.post("/articles/:id/soumissions/:numero/correction", requestCorrection);
  administration.get("/articles/:id/historique", administrativeHistory);
  router.use("/admin", administration);
  router.use(handleVaovaoError);
  return router;
}

export default createVaovaoRouter();
