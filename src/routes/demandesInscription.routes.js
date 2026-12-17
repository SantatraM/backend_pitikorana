import {privateGenealogyResponse} from '../services/tetiaranaPrivacy.js';
import {publicFamilyReferences,registrationCandidates} from '../services/registrationPrivacy.service.js';
import database from '../config/db.js';
import {UUID} from '../services/tetiarana.policy.js';
import { inscriptionTrackingLimit } from "../middlewares/inscriptionTracking.middleware.js";
import express from "express";
import {
  addDemandeInscription,
  creerCompteMembre,
  getDemandeInscription,
  getDemandesInscription,
  recherchePersonneInscription,
  refuserDemandeInscriptionController,
  suiviDemandeInscription,
  uploadPhotoTemporaireDemande,
  validerDemandeInscriptionController,
} from "../controllers/demandeInscription.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireBusinessAdmin } from "../middlewares/role.middleware.js";

const passthrough = (_req, _res, next) => next();

export function createDemandesInscriptionRouter({
  photoUploadMiddleware = passthrough,
} = {}) {
  const router = express.Router();
  router.get('/referentiels-familiaux',async(_req,res)=>{res.set('Cache-Control','no-store');try{res.json({success:true,data:await publicFamilyReferences()})}catch{res.status(503).json({success:false,code:'REGISTRATION_REFERENCES_UNAVAILABLE',message:'Référentiel indisponible.'})}});
  router.get('/:id/rapprochements',requireAuth,requireBusinessAdmin,async(req,res)=>{try{if(!UUID.test(req.params.id))return res.status(400).json({success:false});const {rows}=await database.query('SELECT donnees FROM demande_inscription WHERE id=$1',[req.params.id]);if(!rows[0])return res.status(404).json({success:false});res.set('Cache-Control','no-store').json({success:true,data:await registrationCandidates(req.auth,rows[0].donnees?.personne)})}catch{res.status(503).json({success:false,message:'Rapprochement indisponible.'})}});
  router.use('/recherche-personne',requireAuth,privateGenealogyResponse);

  router.post("/photo-temporaire", photoUploadMiddleware, uploadPhotoTemporaireDemande);
  router.post("/suivi", inscriptionTrackingLimit, suiviDemandeInscription);
  router.post("/creer-compte", inscriptionTrackingLimit, creerCompteMembre);
  router.get("/recherche-personne", recherchePersonneInscription);
  router.post("/:id/valider", requireAuth, requireBusinessAdmin, validerDemandeInscriptionController);
  router.post("/:id/refuser", requireAuth, requireBusinessAdmin, refuserDemandeInscriptionController);
  router.get("/:id", requireAuth, requireBusinessAdmin, getDemandeInscription);
  router.get("/", requireAuth, requireBusinessAdmin, getDemandesInscription);
  router.post("/", addDemandeInscription);

  return router;
}

export default createDemandesInscriptionRouter();
