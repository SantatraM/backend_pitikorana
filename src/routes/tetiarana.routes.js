import {genealogyCatalogue,searchGenealogyTree} from '../services/tetiaranaBrowse.service.js';
import {createCompleteGenealogy} from '../services/tetiaranaCompleteTree.service.js';
import {privateGenealogyResponse} from '../services/tetiaranaPrivacy.js';
import {createCommonGenealogy,searchGenealogyPerson,searchGenealogyPeople} from '../services/tetiaranaCommonTree.service.js';
import { Router, json, raw } from "express";
import {readGenealogyPrivacy,writeGenealogyPrivacy} from '../services/tetiaranaPrivacy.js';
import {createGenealogyCorrections} from '../services/tetiaranaCorrections.service.js';
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireRole } from "../middlewares/role.middleware.js";
import { getRequestContext } from "../config/requestContext.js";
import { createTetiaranaService } from "../services/tetiarana.service.js";
import { TREE_ROLES } from "../services/tetiarana.policy.js";

export function isTetiaranaRequest(path) {
  try { path = decodeURIComponent(path); } catch { /* Keep original path. */ }
  return /^\/api\/tetiarana(?:\/|$)/i.test(path);
}

export function createTetiaranaRouter({ service = createTetiaranaService(), authenticate = requireAuth } = {}) {
  const router = Router();
  router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  router.use(authenticate, requireRole(...TREE_ROLES));
  router.use(json({ limit: "24kb" }));
  const call = fn => async (req, res, next) => {
    try { res.json({ success: true, data: await fn(req) }); } catch (error) { next(error); }
  };
  const corrections=createGenealogyCorrections();
  const safeWrite=(req,res,next)=>{if(['GET','HEAD'].includes(req.method))return next();let allowed=false;try{const u=new URL(req.get('Origin'));const env=getRequestContext()?.env??process.env;allowed=u.origin===(env.FRONTEND_URL?new URL(env.FRONTEND_URL).origin:null)||env.NODE_ENV!=='production'&&u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)}catch{}if(!allowed||req.get('Sec-Fetch-Site')==='cross-site')return res.status(403).json({success:false,code:'TETIARANA_ORIGIN'});next()};
  router.use(['/corrections','/confidentialite'],safeWrite);
  router.get('/confidentialite/:id',call(q=>readGenealogyPrivacy(q.auth,q.params.id)));
  router.put('/confidentialite/:id',call(q=>writeGenealogyPrivacy(q.auth,q.params.id,q.body)));
  router.get('/corrections/notifications',call(q=>corrections.notifications(q.auth)));
  router.get('/corrections/pieces/:id',async(q,res,next)=>{try{const p=await corrections.piece(q.auth,q.params.id);res.set({'Content-Type':p.mime,'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(p.nom),'X-Content-Type-Options':'nosniff'}).send(Buffer.from(p.contenu))}catch(e){next(e)}});
  router.get('/corrections',call(q=>corrections.list(q.auth,q.query)));
  router.post('/corrections',call(q=>corrections.propose(q.auth,q.body)));
  router.get('/corrections/:id',call(q=>corrections.get(q.auth,q.params.id)));
  router.post('/corrections/:id/decision',call(q=>corrections.decide(q.auth,q.params.id,q.body)));
  router.post('/corrections/:id/complement',call(q=>corrections.complement(q.auth,q.params.id,q.body)));
  router.post('/corrections/:id/pieces',raw({type:['application/pdf','image/jpeg','image/png'],limit:'10mb'}),call(q=>corrections.upload(q.auth,q.params.id,{id:q.get('Idempotency-Key'),nom:decodeURIComponent(q.get('X-Nom-Fichier')??''),mime:q.get('Content-Type'),bytes:q.body})));
  router.get('/catalogue',call(q=>genealogyCatalogue(q.auth,q.query)));
  const commonTree=createCommonGenealogy();
  const completeTree=createCompleteGenealogy();
  router.get('/personnes/:id/complet',privateGenealogyResponse,call(q=>completeTree.tree(q.auth,q.params.id,q.query)));
  router.get('/personnes/recherche',call(q=>searchGenealogyPeople(q.auth,q.query)));
  router.get('/personnes/:id/arbre',privateGenealogyResponse,call(q=>commonTree.tree(q.auth,q.params.id,q.query)));
  router.get('/personnes/:id/recherche',call(q=>searchGenealogyPerson(q.auth,q.params.id,q.query)));
  router.get('/razambe/:id/recherche',call(q=>searchGenealogyTree(q.auth,q.params.id,q.query)));
  router.get("/razambe", call(q => service.list(q.auth, q.query)));
  router.get("/razambe/:id/arbre", call(q => service.tree(q.auth, q.params.id, q.query)));
  const admin = Router();
  admin.use(requireRole("ADMIN", "PASTEUR"));
  admin.use((req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    const origin = req.get("Origin"), site = req.get("Sec-Fetch-Site");
    const env = getRequestContext()?.env ?? process.env;
    let allowed = null;
    try { allowed = new URL(env.FRONTEND_URL).origin; } catch { /* Fail closed outside local development. */ }
    let local = false;
    try { const u = new URL(origin); local = env.NODE_ENV !== "production" && u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname); } catch { /* Missing origin is refused. */ }
    if (!origin || site === "cross-site" || (origin !== allowed && !local) || !req.is("application/json")) {
      return res.status(403).json({ success: false, code: "TETIARANA_ORIGIN", message: "Origine ou format non autorisé." });
    }
    next();
  });
  admin.post("/elements", call(q => service.create(q.auth, q.body)));
  admin.put("/elements/:id/association", call(q => service.associate(q.auth, q.params.id, q.body)));
  admin.post("/elements/:id/personne", call(q => service.createAndAssociate(q.auth, q.params.id, q.body)));
  admin.post("/elements/:id/retrait", call(q => service.remove(q.auth, q.params.id, q.body)));
  admin.post("/initialisation/simulation", call(q => service.simulate(q.auth, q.body)));
  admin.post("/initialisation/confirmation", call(q => service.initialize(q.auth, q.body)));
  admin.get("/initialisation/operations", call(q => service.initializationOperations(q.auth, q.query)));
  admin.get("/initialisation/operations/:id", call(q => service.initializationOperation(q.auth, q.params.id)));
  admin.post("/initialisation/operations/:id/reconciliation", call(q => service.reconcileInitialization(q.auth, q.params.id)));
  admin.post("/initialisation/operations/:id/reprise", call(q => service.resumeInitialization(q.auth, q.params.id, q.body)));
  admin.post("/initialisation/operations/:id/cloture", call(q => service.closeInitialization(q.auth, q.params.id, q.body)));
  admin.get("/elements/:id/historique", call(q => service.history(q.auth, q.params.id, q.query)));
  router.use("/admin", admin);
  router.use((error, _req, res, _next) => {
    if (error?.code === "ELEMENT_DUPLICATE") return res.status(409).json({ success: false, code: "TETIARANA_ELEMENT_DUPLICATE", message: "Un élément familial de ce nom existe déjà." });
    const pinStatus = { SEC_PIN_INVALID: 400, SEC_PIN_DENIED: 403, SEC_PIN_LOCKED: 429, SEC_PIN_UNAVAILABLE: 503 };
    const known = /^TETIARANA_/.test(error?.code ?? "") && Number.isInteger(error.status);
    const status = known ? error.status : pinStatus[error?.code] ?? (error?.code === "23505" ? 409
      : error?.type === "entity.too.large" ? 413 : error?.type === "entity.parse.failed" ? 400 : 503);
    return res.status(status).json({ success: false, code: known ? error.code : Object.hasOwn(pinStatus, error?.code ?? "") ? error.code : "TETIARANA_UNAVAILABLE",
      message: known ? error.message : "Opération indisponible ou en conflit. Aucune donnée sensible n’est retournée." });
  });
  return router;
}
export default createTetiaranaRouter();
