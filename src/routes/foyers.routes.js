import express from "express";
import {privateGenealogyResponse} from '../services/tetiaranaPrivacy.js';
import { selection } from "../controllers/foyer.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";

const router = express.Router();
router.use(requireAuth,privateGenealogyResponse);

router.get("/selection", requireAuth, selection);

export default router;
