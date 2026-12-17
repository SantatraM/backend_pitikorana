export const natures = ['LELA_VOLA','FITAOVANA_ZAVATRA','ASA_FAHAIZA_MANAO','FITATERANA','HAFA'];
export const fail = (code, status=400) => Object.assign(new Error(code), {code,status});
export const manager = a => ['ADMIN','PASTEUR'].includes(a?.role);
export function actor(auth) {
 if (!auth?.personne?.id || !auth?.compte?.id || auth.compte.statut!=='ACTIF') throw fail('PART_FORBIDDEN',403);
 return {...auth.compte,personne:auth.personne.id};
}
export function id(v) { if(typeof v!=='string'||!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(v))throw fail('PART_INVALID');return v.toLowerCase(); }
export function text(v,max=10000,required=false) {if(v==null||v===''){if(required)throw fail('PART_INVALID');return null}if(typeof v!=='string'||v.trim().length>max||required&&!v.trim())throw fail('PART_INVALID');return v.trim()||null;}
export function date(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||v.startsWith('0000')||!Number.isFinite(Date.parse(v+'T00:00:00Z'))||new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)throw fail('PART_INVALID');return v;}
export function decimal(v,p=18,s=2,zero=false){
 if(typeof v!=='string'||!/^\d+(\.\d+)?$/.test(v.trim()))throw fail('PART_INVALID');
 const[w,f='']=v.trim().split('.'),whole=w.replace(/^0+/,'')||'0';if(whole.length>p-s||f.length>s||!zero&&!/[1-9]/.test(whole+f))throw fail('PART_INVALID');const end=f.replace(/0+$/,'');return whole+(end?'.'+end:'');
}
export function scaled(v,s){const[w,f='']=String(v).split('.');if(f.length>s)throw fail('PART_INVALID');return BigInt(w)*10n**BigInt(s)+BigInt(f.padEnd(s,'0')||'0');}
export function unscaled(v,s){const sign=v<0n?'-':'';const a=(v<0n?-v:v).toString().padStart(s+1,'0');const f=s?a.slice(-s).replace(/0+$/,''):'';return sign+(s?a.slice(0,-s):a)+(f?'.'+f:'');}
export function product(q,p){return unscaled(scaled(q,3)*scaled(p,2),5);}
export function revision(row,v){if(!Number.isSafeInteger(v)||row.revision!==v)throw fail('PART_REVISION_CONFLICT',409);}
export function independent(a,person){if(a.personne===person)throw fail('PART_SELF_VALIDATION',403);}
export function fields(body,allowed){if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!allowed.includes(k)))throw fail('PART_INVALID');}
export function realization(t,m,q,any,complete=false){
 const monetary=t.nature==='LELA_VOLA',done=scaled(monetary?m:q,monetary?2:3),target=monetary?t.montant:t.quantite;
 const status=any?(target!=null?(done>=scaled(target,monetary?2:3)?'REALISE':'PARTIELLEMENT_REALISE'):complete?'REALISE':'PARTIELLEMENT_REALISE'):(t.statut==='ANNULE'||t.reliquat_annule?'ANNULE':'EN_ATTENTE');
 const remainder=target==null?null:unscaled((scaled(target,monetary?2:3)>done?scaled(target,monetary?2:3)-done:0n),monetary?2:3);
 return {statut:status,reliquat:remainder};
}
