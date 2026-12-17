import express from "express";
import {
  listTetikasa,
  createTetikasa,
  getTetikasa,
  updateTetikasa,
  updateTetikasaContent,
  transitionTetikasaController,
} from "../controllers/tetikasa.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireRole } from "../middlewares/role.middleware.js";
import * as tonona from "../controllers/tonona.controller.js";
import participationRoutes from './tetikasaParticipation.routes.js';
import cashRoutes from './tetikasaCash.routes.js';
import deliveryRoutes from './tetikasaDelivery.routes.js';

const router = express.Router();
router.use('/participations', participationRoutes);
router.use('/finances', cashRoutes);
router.use('/suivi', deliveryRoutes);

router.get("/tonona", requireAuth, tonona.listMine);
router.get("/tonona/:tononaId", requireAuth, tonona.detail);
router.put("/tonona/:tononaId", requireAuth, tonona.edit);
router.post("/tonona/:tononaId/annuler", requireAuth, tonona.cancel);
router.post("/:id/tonona", requireAuth, tonona.create);

router.get("/", requireAuth, listTetikasa);
router.post("/", requireAuth, requireRole("ADMIN", "PASTEUR", "BUREAU_ZANAKA_AMPIELEZANA"), createTetikasa);
router.get("/:id", requireAuth, getTetikasa);
router.put("/:id", requireAuth, requireRole("ADMIN", "PASTEUR", "BUREAU_ZANAKA_AMPIELEZANA"), updateTetikasa);
router.put("/:id/contenu", requireAuth, requireRole("ADMIN", "PASTEUR", "BUREAU_ZANAKA_AMPIELEZANA"), updateTetikasaContent);
router.post("/:id/transition", requireAuth, requireRole("ADMIN", "PASTEUR", "BUREAU_ZANAKA_AMPIELEZANA"), transitionTetikasaController);

export default router;
