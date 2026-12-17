import {fail,decimal,scaled,unscaled,date,text} from './tetikasaFinance.policy.js';

export function progression(input){
 const etat=input.etat;
 if(!['NON_COMMENCE','EN_COURS','TERMINE'].includes(etat))throw fail('TET_D_INVALID');
 const avancement=decimal(input.avancement,5,2,true),value=scaled(avancement,2);
 if(value>10000n||etat==='NON_COMMENCE'&&value!==0n||etat==='TERMINE'&&value!==10000n||etat==='EN_COURS'&&value===10000n)throw fail('TET_D_PROGRESS_INVALID');
 const debut=input.date_debut?date(input.date_debut):null,fin=input.date_fin?date(input.date_fin):null;
 if(etat==='NON_COMMENCE'&&(debut||fin)||etat!=='NON_COMMENCE'&&!debut||etat==='EN_COURS'&&fin||etat==='TERMINE'&&(!fin||fin<debut))throw fail('TET_D_DATES_INVALID');
 return{etat,avancement,debut,fin,commentaire:text(input.commentaire),difficultes:text(input.difficultes)};
}
export function physicalProgress(actions){
 if(!actions.length)return null;
 // Exact rational retained; decimal display is informational, truncated at 2dp.
 const sum=actions.reduce((v,a)=>v+scaled(String(a.avancement),2),0n);
 return{numerateur:unscaled(sum,2),denominateur:String(actions.length),pourcentage:unscaled(sum/BigInt(actions.length),2)};
}
export function coverage(budget,money,other,complete=true){
 const b=scaled(budget,5),c=scaled(money,5)+scaled(other,5);
 return{budget,couvert:unscaled(c,5),besoin:unscaled(b>c?b-c:0n,5),excedent:unscaled(c>b?c-b:0n,5),
 pourcentage:complete&&b>0n?unscaled(c*10000n/b,2):null};
}
export function pagination(query={}){
 const page=Number(query.page??1);if(!Number.isSafeInteger(page)||page<1||page>100000)throw fail('TET_D_INVALID');
 const search=text(query.recherche,120)??'';
 const start=query.debut?date(query.debut):null,end=query.fin?date(query.fin):null;
 if(start&&end&&start>end)throw fail('TET_D_DATES_INVALID');
 if(query.tri&&!['ASC','DESC'].includes(query.tri))throw fail('TET_D_INVALID');
 return{page,offset:(page-1)*20,search,start,end,sort:query.tri==='ASC'?'ASC':'DESC'};
}
