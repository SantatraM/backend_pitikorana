import { createTonona, getTonona, listMyTonona, updateTonona } from '../services/tonona.service.js';

function handler(work,status=200) {
  return async(req,res)=>{
    try { const data=await work(req); return res.status(data?.idempotent_replay?200:status).json({success:true,data}); }
    catch(error) {
      const known=error.code?.startsWith('TONONA_')||error.code==='AUTH_REQUIRED'||error.code==='TETIKASA_PARTICIPATION_CLOSED';
      return res.status(known?(error.status??400):503).json({success:false,code:known?error.code:'TONONA_UNAVAILABLE',message:known?error.code:'TONONA_UNAVAILABLE'});
    }
  };
}
export const create=handler(req=>createTonona(req.params.id,req.body,req.get('Idempotency-Key'),req.auth),201);
export const listMine=handler(req=>listMyTonona(req.query,req.auth));
export const detail=handler(req=>getTonona(req.params.tononaId,req.auth));
export const edit=handler(req=>updateTonona(req.params.tononaId,req.body,req.auth));
export const cancel=handler(req=>updateTonona(req.params.tononaId,req.body,req.auth,{cancel:true}));
