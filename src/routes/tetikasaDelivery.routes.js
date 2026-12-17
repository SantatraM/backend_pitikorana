import {Router,raw} from 'express';
import {requireAuth} from '../middlewares/auth.middleware.js';
import * as delivery from '../services/tetikasaDelivery.service.js';
const router=Router();
router.use(requireAuth,(_req,res,next)=>{res.set('Cache-Control','no-store');next()});
const call=(fn,status=200)=>async(req,res)=>{
 try{res.status(status).json({success:true,data:await fn(req)})}
 catch(e){const known=/^(TET_D_|PART_|FIN_|SEC_PIN_)/.test(e.code??'');const integrity=['23514','23505','P0001','40P01','40001'].includes(e.code);
  const code=known?e.code:integrity?'TET_D_INTEGRITY':'TET_D_UNAVAILABLE';
  res.status(known?(e.status??400):integrity?409:503).json({success:false,code,message:code,...(e.blocages?{blocages:e.blocages}:{})});}
};
const key=r=>r.get('Idempotency-Key');
const metadata=r=>{try{return JSON.parse(decodeURIComponent(r.get('X-Suivi-Meta')??'%7B%7D'))}catch{throw Object.assign(Error(),{code:'PART_INVALID',status:400})}};
router.get('/mangarahara/:kind',call(r=>delivery.transparency(r.auth,r.params.kind,r.query)));
router.get('/projets/:id',call(r=>delivery.overview(r.auth,r.params.id)));
router.get('/projets/:id/indicateurs',call(r=>delivery.indicators(r.auth,r.params.id)));
router.post('/projets/:id/realisation',call(r=>delivery.lifecycle(r.auth,key(r),r.params.id,r.body)));
router.put('/projets/:id/actions/:action',call(r=>delivery.updateAction(r.auth,key(r),r.params.id,r.params.action,r.body)));
router.post('/projets/:id/rapports',call(r=>delivery.report(r.auth,key(r),r.params.id,r.body),201));
router.post('/projets/:id/utilisations',call(r=>delivery.useMaterial(r.auth,key(r),r.params.id,r.body),201));
router.put('/projets/:id/utilisations/:usage',call(r=>delivery.useMaterial(r.auth,key(r),r.params.id,r.body,r.params.usage)));
router.post('/projets/:id/pieces',raw({type:()=>true,limit:'10mb'}),call(r=>delivery.uploadFollowup(r.auth,key(r),r.params.id,metadata(r),r.body,r.get('Content-Type')?.split(';')[0],decodeURIComponent(r.get('X-Nom-Fichier')??'')),201));
router.get('/pieces/:id',async(req,res)=>{try{const p=await delivery.readFollowup(req.auth,req.params.id);res.set({'Content-Type':p.mime,'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(p.nom)}`,'X-Content-Type-Options':'nosniff'}).send(p.bytes)}catch(e){res.status(e.status??404).json({success:false,code:e.code??'TET_D_NOT_FOUND'})}});
router.post('/projets/:id/clotures',call(r=>delivery.proposeClosure(r.auth,key(r),r.params.id,r.body),201));
router.put('/projets/:id/clotures/:closure',call(r=>delivery.refreshClosure(r.auth,key(r),r.params.id,r.params.closure,r.body)));
router.post('/projets/:id/clotures/:closure/decision',call(r=>delivery.decideClosure(r.auth,key(r),r.params.id,r.params.closure,r.body)));
router.post('/projets/:id/reaffectations',call(r=>delivery.proposeTransfer(r.auth,key(r),r.params.id,r.body),201));
router.post('/projets/:id/reaffectations/:transfer/decision',call(r=>delivery.decideTransfer(r.auth,key(r),r.params.id,r.params.transfer,r.body)));
export default router;
