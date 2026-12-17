import passwordRecoveryRoutes from "./routes/passwordRecovery.routes.js";
import { isInformationRequest } from "./config/demandeInformationDatabase.js";
import demandesInformationRoutes from "./routes/demandesInformation.routes.js";
import express from "express";
import cors from "cors";

import paysRoutes from "./routes/pays.routes.js";
import languesRoutes from "./routes/langues.routes.js";
import regionRoutes from "./routes/region.routes.js";
import villeRoutes from "./routes/villes.routes.js";
import liensFalimanjakaRoutes from "./routes/liensFalimanjaka.routes.js";
import typesElementRoutes from "./routes/typesElement.routes.js";
import elementsRoutes from "./routes/elements.routes.js";
import tetiaranaRoutes, { isTetiaranaRequest } from "./routes/tetiarana.routes.js";
import sexesRoutes from "./routes/sexes.routes.js";
import statutsRoutes from "./routes/statuts.routes.js";
import personnesRoutes from "./routes/personnes.routes.js";
import contactsPersonneRoutes from "./routes/contactsPersonne.routes.js";
import typesRelationRoutes from "./routes/typesRelation.routes.js";
import relationsPersonneRoutes from "./routes/relationsPersonne.routes.js";
import photosPersonneRoutes, {
  createPhotosPersonneRouter,
} from "./routes/photosPersonne.routes.js";
import domainesActiviteRoutes from "./routes/domainesActivite.routes.js";
import activitesRoutes from "./routes/activites.routes.js";
import personnesActivitesRoutes from "./routes/personnesActivites.routes.js";
import competencesRoutes from "./routes/competences.routes.js";
import personnesCompetencesRoutes from "./routes/personnesCompetences.routes.js";
import centresInteretRoutes from "./routes/centresInteret.routes.js";
import personnesCentresInteretRoutes from "./routes/personnesCentresInteret.routes.js";
import rolesRoutes from "./routes/roles.routes.js";
import statutsDemandeInscriptionRoutes from "./routes/statutsDemandeInscription.routes.js";
import statutsCompteMembreRoutes from "./routes/statutsCompteMembre.routes.js";
import demandesInscriptionRoutes, {
  createDemandesInscriptionRouter,
} from "./routes/demandesInscription.routes.js";
import authRoutes from "./routes/auth.routes.js";
import securityPinRoutes from "./routes/securityPin.routes.js";
import initialisationRoutes from "./routes/initialisation.routes.js";
import utilisateursRoutes from "./routes/utilisateurs.routes.js";
import journeesAlahadinTaranakaRoutes from "./routes/journeesAlahadinTaranaka.routes.js";
import sosoKevitraRoutes, {
  createSosoKevitraRouter,
} from "./routes/sosoKevitra.routes.js";
import tetikasaRoutes from "./routes/tetikasa.routes.js";
import fandraisanAnjaraRoutes from "./routes/fandraisanAnjara.routes.js";
import foyersRoutes from "./routes/foyers.routes.js";
import vaovaoRoutes, { isVaovaoRequest, createVaovaoRouter } from "./routes/vaovao.routes.js";
import {
  getRequestContext,
  runWithRequestContext,
} from "./config/requestContext.js";

function getEnvironmentValue(name) {
  return getRequestContext()?.env?.[name] ?? process.env[name];
}

function normalizedOrigin(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function isDevelopmentEnvironment() {
  return getEnvironmentValue("NODE_ENV") !== "production";
}

function isAllowedFrontendOrigin(origin) {
  if (!origin) return true;

  const configuredOrigin = normalizedOrigin(getEnvironmentValue("FRONTEND_URL"));
  if (configuredOrigin && origin === configuredOrigin) return true;

  return (
    isDevelopmentEnvironment() &&
    /^http:\/\/(localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin)
  );
}

export function createApp({ photoUploadMiddleware, vaovaoUploadMiddleware, requestContext = null, recoveryRouter = passwordRecoveryRoutes } = {}) {
  const app = express();

  app.use((req, res, next) => {
    if (!isAllowedFrontendOrigin(req.get("Origin"))) {
      return res.status(403).json({
        success: false,
        message: "Origine non autorisée",
      });
    }
    return next();
  });
  app.use(
    cors({
      origin(origin, callback) {
        callback(null, isAllowedFrontendOrigin(origin));
      },
      credentials: true,
    }),
  );
  // The public information form has its own smaller parser, after its protections.
  const jsonParser = express.json();
  app.use((req, res, next) =>
    isInformationRequest(req.path) || isVaovaoRequest(req.path) || isTetiaranaRequest(req.path)
      ? next() : jsonParser(req, res, next));

  if (requestContext) {
    app.use((req, res, next) => runWithRequestContext(requestContext, next));
  }

  app.get("/", (req, res) => {
    res.json({
      success: true,
      message: "Backend Pitikorana opérationnel",
    });
  });

  app.use("/api/pays", paysRoutes);
  app.use("/api/langues", languesRoutes);
  app.use("/api/regions", regionRoutes);
  app.use("/api/villes", villeRoutes);
  app.use("/api/liens-falimanjaka", liensFalimanjakaRoutes);
  app.use("/api/types-element", typesElementRoutes);
  app.use("/api/elements", elementsRoutes);
  app.use("/api/tetiarana", tetiaranaRoutes);
  app.use("/api/sexes", sexesRoutes);
  app.use("/api/statuts", statutsRoutes);
  app.use("/api/personnes", personnesRoutes);
  app.use("/api/contacts-personne", contactsPersonneRoutes);
  app.use("/api/types-relation", typesRelationRoutes);
  app.use("/api/relations-personne", relationsPersonneRoutes);
  app.use(
    "/api/photos-personne",
    photoUploadMiddleware
      ? createPhotosPersonneRouter({ photoUploadMiddleware })
      : photosPersonneRoutes,
  );
  app.use("/api/domaines-activite", domainesActiviteRoutes);
  app.use("/api/activites", activitesRoutes);
  app.use("/api/personnes-activites", personnesActivitesRoutes);
  app.use("/api/competences", competencesRoutes);
  app.use("/api/personnes-competences", personnesCompetencesRoutes);
  app.use("/api/centres-interet", centresInteretRoutes);
  app.use("/api/personnes-centres-interet", personnesCentresInteretRoutes);
  app.use("/api/roles", rolesRoutes);
  app.use(
    "/api/statuts-demande-inscription",
    statutsDemandeInscriptionRoutes,
  );
  app.use("/api/statuts-compte-membre", statutsCompteMembreRoutes);
  app.use(
    "/api/demandes-inscription",
    photoUploadMiddleware
      ? createDemandesInscriptionRouter({ photoUploadMiddleware })
      : demandesInscriptionRoutes,
  );
  app.use("/api/auth", authRoutes);
  app.use("/api/securite", securityPinRoutes);
  app.use("/api/recuperation", recoveryRouter);
  app.use("/api/initialisation", initialisationRoutes);
  app.use("/api/utilisateurs", utilisateursRoutes);
  app.use("/api/journees-alahadin-taranaka", journeesAlahadinTaranakaRoutes);
  app.use(
    "/api/soso-kevitra",
    photoUploadMiddleware
      ? createSosoKevitraRouter({ photoUploadMiddleware })
      : sosoKevitraRoutes,
  );
  app.use("/api/tetikasa", tetikasaRoutes);
  app.use("/api/fandraisan-anjara", fandraisanAnjaraRoutes);
  app.use("/api/foyers", foyersRoutes);
  app.use("/api/demandes-information", demandesInformationRoutes);
  app.use("/api/vaovao", vaovaoUploadMiddleware
    ? createVaovaoRouter({ mediaUploadMiddleware: vaovaoUploadMiddleware }) : vaovaoRoutes);

  app.use((error, req, res, next) => {
    if (!/^\/api\/securite\/pin(?:\/|$)/i.test(req.path)) return next(error);
    const status = error.type === "entity.too.large" ? 413 : error.type === "entity.parse.failed" ? 400 : 503;
    return res.status(status).set("Cache-Control", "no-store")
      .json({ success: false, code: status === 503 ? "SEC_PIN_UNAVAILABLE" : "SEC_PIN_INVALID", message: "Opération PIN impossible." });
  });

  // Recovery-only parser/error responses must never echo submitted credentials.
  app.use((error, req, res, next) => {
    if (!/^\/api\/recuperation(?:\/|$)/i.test(req.path)) return next(error);
    const invalid = error.type === "entity.parse.failed" || error.type === "entity.too.large";
    return res.status(error.type === "entity.too.large" ? 413 : invalid ? 400 : 503)
      .set("Cache-Control", "no-store")
      .json({ success: false, code: invalid ? "RECOVERY_INVALID" : "RECOVERY_UNAVAILABLE", message: "Service de récupération indisponible." });
  });

  return app;
}

export default createApp();
