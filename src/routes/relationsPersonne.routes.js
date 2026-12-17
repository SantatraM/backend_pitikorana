import {privateGenealogyResponse} from '../services/tetiaranaPrivacy.js';
import express from "express";
import {
  addRelationPersonne,
  editRelationPersonne,
  getRelationPersonne,
  getRelationsPersonne,
  getRelationsPersonneByPersonne,
  removeRelationPersonne,
} from "../controllers/relationPersonne.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";

const router = express.Router();
router.use(requireAuth,privateGenealogyResponse);
const privateGenealogy = (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); };

router.get("/personne/:id_personne", requireAuth, privateGenealogy, getRelationsPersonneByPersonne);
router.get("/:id", requireAuth, privateGenealogy, getRelationPersonne);
router.get("/", requireAuth, privateGenealogy, getRelationsPersonne);
router.post("/", requireAuth, addRelationPersonne);
router.put("/:id", requireAuth, editRelationPersonne);
router.delete("/:id", requireAuth, removeRelationPersonne);

export default router;
