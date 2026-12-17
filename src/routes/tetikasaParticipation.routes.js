import {receiptPdfHandler} from '../services/tetikasaReceiptPdf.js';
import {Router,raw} from 'express';
import {requireAuth} from '../middlewares/auth.middleware.js';
import {confirmPassword} from './securityPin.routes.js';
import {financePinService} from '../services/tetikasaFinancePin.service.js';
import * as service from '../services/tetikasaParticipation.service.js';
import * as receptionConfiguration from '../services/tetikasaReceptionConfiguration.service.js';
const router=Router();
router.use(requireAuth,(_req,res,next)=>{res.set('Cache-Control','no-store');next()});
const action=(work,status=200)=>async(req,res)=>{
 try{const data=await work(req);return res.status(status).json({success:true,data})}
 catch(e){const known=/^(FIN_|PART_|SEC_PIN_|TETIKASA_PARTICIPATION_CLOSED)/.test(e.code??'');const code=known?e.code:e.code==='23505'?'PART_UNIQUE_CONFLICT':e.code==='23514'||e.code==='P0001'?'PART_INTEGRITY':'PART_UNAVAILABLE';return res.status(known?(e.status??400):e.code==='23505'?409:code==='PART_INTEGRITY'?400:503).json({success:false,code,message:code})}
};
const key=r=>r.get('Idempotency-Key');
router.get('/contexte',action(r=>service.financeContext(r.auth)));
router.get('/moyens',action(r=>receptionConfiguration.receptionMeans(r.auth,r.query.perimetre)));
router.get('/destinations',action(r=>receptionConfiguration.receptionDestinations(r.auth,{perimetre:r.query.perimetre,gestion:r.query.gestion==='1'})));
router.get('/configuration/propositions',action(r=>receptionConfiguration.configurationProposals(r.auth,Number(r.query.page??1))));
router.get('/configuration/historique',action(r=>receptionConfiguration.configurationHistory(r.auth,Number(r.query.page??1))));
router.post('/configuration/propositions',action(r=>receptionConfiguration.proposeReceptionConfiguration(r.auth,key(r),r.body),201));
router.post('/configuration/propositions/:id/decision',action(r=>receptionConfiguration.decideReceptionConfiguration(r.auth,key(r),r.params.id,r.body)));
router.get('/tahirim/contributeurs',action(r=>service.searchTrustContributors(r.auth,r.query.perimetre,r.query.q)));
router.get('/comptes',action(r=>service.searchFinanceAccounts(r.auth,r.query.q)));
router.get('/projets/:id/contributeurs',action(r=>service.searchContributors(r.auth,r.params.id,r.query.q,r.query.nature)));
router.post('/habilitations',action(r=>service.manageHabilitation(r.auth,key(r),r.body),201));
router.post('/habilitations/:id/revoquer',action(r=>service.manageHabilitation(r.auth,key(r),r.body,r.params.id)));
router.put('/projets/:id/perimetre',action(r=>service.setProjectScope(r.auth,key(r),r.params.id,r.body)));
router.get('/projets/:id/totaux',action(r=>service.participationTotals(r.auth,r.params.id)));
router.get('/pin',action(r=>financePinService.getStatus({actor:r.auth.compte,authUserId:r.auth.authUserId})));
router.post('/pin',action(async r=>{
 if(!r.body||Object.keys(r.body).some(k=>!['pin','mot_de_passe'].includes(k)))throw Object.assign(Error(),{code:'SEC_PIN_INVALID',status:400});
 await financePinService.enroll({actor:r.auth.compte,authUserId:r.auth.authUserId,pin:r.body.pin,password:r.body.mot_de_passe,confirmPassword:p=>confirmPassword(r,p)});return{configured:true};
},201));
router.get('/notifications',action(r=>service.notifications(r.auth)));
router.post('/tonona/:id/completion',action(r=>service.completeUnquantifiedTonona(r.auth,key(r),r.params.id,r.body)));
router.post('/notifications/:id/lire',action(r=>service.readNotification(r.auth,r.params.id)));
router.get('/personnel',action(r=>service.personalReceipts(r.auth,Number(r.query.page??1))));
router.get('/pieces/:id',async(req,res)=>{
 try{const p=await service.readPiece(req.auth,req.params.id);res.set({'Content-Type':p.mime,'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(p.nom),'X-Content-Type-Options':'nosniff'}).send(Buffer.from(p.bytes))}
 catch(e){return res.status(e.status??503).json({success:false,code:e.code?.startsWith('PART_')?e.code:'PART_UNAVAILABLE'})}
});
router.get('/receptions/:id/recu.pdf',receiptPdfHandler({getReceipt:service.getReceipt}));
router.get('/receptions/:id/recu',action(r=>service.getReceipt(r.auth,r.params.id)));
router.get('/receptions/:id/recu.html',async(req,res)=>{
 try{const receipt=await service.getReceipt(req.auth,req.params.id);res.set({'Content-Type':'text/html; charset=utf-8','Content-Disposition':'attachment; filename="'+receipt.reference+'.html"','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'",'X-Content-Type-Options':'nosniff'}).send(service.receiptHtml(receipt))}
 catch(e){res.status(e.status??503).json({success:false,code:e.code?.startsWith('PART_')?e.code:'PART_UNAVAILABLE'})}
});
router.post('/receptions/:id/decision',action(r=>service.decideReception(r.auth,key(r),r.params.id,r.body)));
router.post('/receptions/:id/regulariser',action(r=>service.receptionCommand(r.auth,key(r),r.params.id,r.body,false)));
router.post('/receptions/:id/corriger',action(r=>service.receptionCommand(r.auth,key(r),r.params.id,r.body,true),201));
router.get('/',action(r=>service.listParticipations(r.auth,{gestion:r.query.gestion==='1',projectId:r.query.projet??null,page:Number(r.query.page??1),category:r.query.categorie,q:r.query.q,contributor:r.query.contributeur,reference:r.query.reference,projectText:r.query.projet_texte,nature:r.query.nature,mode:r.query.mode,status:r.query.statut,from:r.query.du,to:r.query.au})));
router.post('/',action(r=>service.declareParticipation(r.auth,key(r),r.body),201));
router.get('/:id',action(r=>service.getParticipation(r.auth,r.params.id)));
router.post('/:id/receptions',action(r=>service.confirmReception(r.auth,key(r),r.params.id,r.body),201));
router.post('/:id/pieces',raw({type:()=>true,limit:'10mb'}),action(r=>service.preparePiece(r.auth,key(r),r.params.id,r.body,r.get('Content-Type')?.split(';')[0],decodeURIComponent(r.get('X-Nom-Fichier')??'')),201));
export default router;
