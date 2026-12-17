// Harnais autonome PREPARE uniquement. Aucune connexion avec --dry-run.
// Exécution future distinctement autorisée, avec trois NOUVEAUX comptes fictifs
// dédiés fournis par le responsable. Aucun ancien compte n'est réactivé.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const day='2026-12-10',future='2026-12-31',uuid=()=>randomUUID();
const atoms=value=>{const [w,f='']=String(value).split('.');assert(f.length<=2);return BigInt(w)*100n+BigInt(f.padEnd(2,'0'))};
const expect=(r,status=200)=>{assert(r.status===status||(status===201&&r.status===200&&r.data?.idempotent_replay===true),`${r.status} / ${r.code??''}, attendu ${status}`);return r.data};
const pdf=()=>{
 const stream='BT /F1 12 Tf 30 90 Td (FICTIF - RECETTE TEST - AUCUN ARGENT REEL) Tj ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 160] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'];
 let body='%PDF-1.4\n';const offsets=[];for(const [i,obj]of objects.entries()){offsets.push(Buffer.byteLength(body));body+=(i+1)+' 0 obj\n'+obj+'\nendobj\n'}
 const start=Buffer.byteLength(body);body+='xref\n0 6\n0000000000 65535 f \n'+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF';return Buffer.from(body);
};

export function harness(config,transport,save=async()=>{}){
 const state=config.checkpoints??{},evidence=config.evidence??{},keys=config.keys??{};
 const key=name=>keys[name]??(keys[name]=uuid());
 const persist=()=>save({run:config.run,state,evidence,keys});
 const once=async(name,work)=>{if(Object.hasOwn(state,name))return state[name];state[name]=await work();await persist();return state[name]};
 const call=async(who,path,method='GET',body,k,binary=false)=>{if(k)await persist();return transport(who,path,method,body,k,binary)};
 const write=(who,path,body,name,method='POST')=>once(name,async()=>expect(await call(who,path,method,body,key(name)),method==='POST'&&/\/(rapports|utilisations|clotures|reaffectations|affectations)$/.test(path)?201:200));
 const pin=(who,body)=>({...body,pin:config.actors[who].pin});
 const cash=(who,path,body,name)=>write(who,'/finances'+path,body,name);
 const current=id=>call('a','/'+id).then(r=>expect(r));
 const suivi=id=>call('a','/suivi/projets/'+id).then(r=>expect(r));
 const piece=(name,who,id,expense=false)=>once(name,async()=>expect(await call(who,(expense?'/finances/depenses/':'/participations/')+id+'/pieces','POST',pdf(),key(name),true),201));
 async function donate(name,project,amount,{material=false}={}){
  const b=material?{nature:'FITAOVANA_ZAVATRA',designation:'Fitaovana fictif',quantite_declaree:'10',unite:'piece'}:{nature:'LELA_VOLA',montant_declare:amount,mode:'ESPECES',reference_externe_declaree:config.run+name};
  const d=await once(name+'.declaration',()=>call('t','/participations','POST',{id_projet:project,perimetre_financier:'EGLISE',devise:'MGA',date_declaree:day,...b},key(name+'.declaration')).then(r=>expect(r,201)));
  const f=await piece(name+'.piece','a',d.id);
  const r=await once(name+'.reception',()=>call('a','/participations/'+d.id+'/receptions','POST',pin('a',{date_reception:day,id_piece:f.id,...(material?{quantite:'10',unite:'piece',source_valeur:'MARCHE',prix_unitaire:'15000',justification_valeur:'Prix fictif documente pour recette isolee',realisation_constatee:true}:{montant:amount,mode:'ESPECES',reference_externe:config.run+name,recu_signe_verifie:true})}),key(name+'.reception')).then(r=>expect(r,201)));
  return once(name+'.validation',()=>call('p','/participations/receptions/'+r.id+'/decision','POST',pin('p',{revision:r.revision,action:'VALIDER'}),key(name+'.validation')).then(r=>expect(r)));
 }
 async function createProject(name){
  const p=await once(name+'.creation',async()=>{
   const existing=expect(await call('a','')).filter(x=>x.titre===config.run+' '+name);assert(existing.length<=1,'Plusieurs fixtures de meme nom : arbitrage du harnais');
   if(existing.length)return existing[0];
   return expect(await call('a','','POST',{action:'BROUILLON',titre:config.run+' '+name},key(name+'.creation')),201).tetikasa;
  });
  await once(name+'.champs',async()=>{const old=await current(p.id);return expect(await call('a','/'+p.id,'PUT',{revision:old.revision,description:config.run,objectif:'Recette fictive bloc D',beneficiaires:'Donnees fictives uniquement',lieu_non_defini:true,date_debut_prevue:day,date_fin_prevue:future}))});
  await once(name+'.contenu',async()=>{const old=await current(p.id);return expect(await call('a','/'+p.id+'/contenu','PUT',{mode:'SYNCHRONISATION_UUID_V1',revision:old.revision,responsables:[{id_personne:config.actors.t.personne,type_responsabilite:'PRINCIPAL'}],actions:[1,2,3,4].map(i=>({titre:'Action fictive '+i,id_responsable:config.actors.t.personne,date_debut_prevue:day,date_fin_prevue:future})),ressources:[{type_ressource:'FITAOVANA_ZAVATRA',description:'Materiel fictif',quantite:'10',unite:'piece'}],budget:[{designation:'Budget de recette fictif',quantite:'100',prix_unitaire_estime:'10000'}]}))});
  await once(name+'.perimetre',async()=>{const old=await current(p.id);return expect(await call('a','/participations/projets/'+p.id+'/perimetre','PUT',{revision:old.revision,perimetre:'EGLISE'},key(name+'.perimetre')))});
  for(const transition of ['SOUMISSION_VALIDATION','VALIDATION','OUVRIR'])await once(name+'.'+transition,async()=>{const old=await current(p.id);const order=['DRAFITRA','EN_ATTENTE_VALIDATION','VALIDE','MISOKATRA'];const target={SOUMISSION_VALIDATION:'EN_ATTENTE_VALIDATION',VALIDATION:'VALIDE',OUVRIR:'MISOKATRA'}[transition];if(order.indexOf(old.statut.code)>=order.indexOf(target))return{tetikasa:old,reprise:true};return expect(await call('a','/'+p.id+'/transition','POST',{revision:old.revision,action:transition}))});
  return p;
 }
 async function scenario(name,work){
  if(evidence[name]?.statut==='CONFORME')return;
  try{evidence[name]={statut:'CONFORME',preuve:await work()}}catch(error){evidence[name]={statut:'A_EXAMINER',code:error.code??null,message:String(error.message).slice(0,240)}}
  await persist();console.log(JSON.stringify({scenario:name,statut:evidence[name].statut}));
  return evidence[name].statut==='CONFORME';
 }
 return{state,evidence,keys,key,call,write,pin,once,piece,current,suivi,donate,cash,createProject,scenario,
  async integrated(){
   const p=await createProject('A'),target=await createProject('B');
   await donate('direct',p.id,'400000');const trust=await donate('confiance',null,'200000');
   await cash('a','/affectations',pin('a',{id_reception:trust.id,revision:trust.revision,id_projet:p.id,montant:'200000',motif:config.run}),'affectation');
   await donate('materiel',p.id,null,{material:true});
   const promise=await once('tonona',async()=>{const r=expect(await call('t','/'+p.id+'/tonona','POST',{nature:'LELA_VOLA',montant:'100000',date_prevue:future},key('tonona')),201);assert(r.tonona?.id);return r.tonona});
   const view=expect(await call('t','/tonona/'+promise.id));assert.equal(view.id,promise.id);assert(Array.isArray(view.historique));
   let d=await suivi(p.id);assert.equal(atoms(d.finances.monnaie),60000000n);assert.equal(atoms(d.finances.valeur_non_monetaire),15000000n);assert.equal(d.finances.pourcentage,'75');assert.equal(atoms(d.finances.besoin),25000000n);
   await write('a','/suivi/projets/'+p.id+'/realisation',pin('a',{action:'COMMENCER',revision:d.projet.revision,date:day}),'commencement');
   for(const [i,action]of d.actions.entries()){
    const percent=[100,50,0,0][i];await write('t','/suivi/projets/'+p.id+'/actions/'+action.id,{revision:action.revision_realisation,etat:percent===100?'TERMINE':percent?'EN_COURS':'NON_COMMENCE',avancement:String(percent),date_debut:percent?day:null,date_fin:percent===100?day:null},'action.partielle.'+i,'PUT');
   }
   d=await suivi(p.id);assert.equal(d.avancement.pourcentage,'37.5');assert.equal(d.finances.pourcentage,'75');assert.equal((await current(p.id)).participations_ouvertes,true);
   const q=await once('demande',()=>call('t','/finances/depenses','POST',{id_projet:p.id,objet:'Achat fictif',motif:config.run,montant:'200000',beneficiaire:'Fournisseur fictif',type_depense:'DIRECTE',date_prevue:day,designation_achat:'Materiel fictif achete',quantite_achat:'20',unite_achat:'piece'},key('demande')).then(r=>expect(r,201)));
   const allowed=await cash('a','/depenses/'+q.id+'/decision',pin('a',{action:'AUTORISER',revision:q.revision}),'autorisation');
   const file=await piece('paiement.piece','p',q.id,true);
   const payment=await once('paiement',()=>call('p','/finances/depenses/'+q.id+'/paiements','POST',pin('p',{revision:allowed.revision,montant:'200000',date_paiement:day,beneficiaire:q.beneficiaire,mode:'ESPECES',reference_externe:config.run+'-PAY',id_piece:file.id,paiement_effectue:true,decharge_verifiee:true}),key('paiement')).then(r=>expect(r,201)));
   const jf=await piece('justification.piece','t',q.id,true);
   const justification=await once('justification',()=>call('t','/finances/paiements/'+payment.id+'/justifications','POST',{montant:'200000',id_piece:jf.id,description:config.run},key('justification')).then(r=>expect(r,201)));
   await cash('a','/justifications/'+justification.id+'/decision',pin('a',{action:'VALIDER',revision:justification.revision}),'justification.validation');
   d=await suivi(p.id);assert.equal(atoms(d.finances.soldes.solde),40000000n);assert.equal(d.materiel.filter(m=>m.origine==='ACHAT').length,1);
   const stock=d.materiel.find(m=>m.origine==='DON');
   await write('t','/suivi/projets/'+p.id+'/utilisations',{origine:stock.origine,id_origine:stock.id,quantite:'3',unite:stock.unite,date:day,commentaire:config.run},'utilisation');
   d=await suivi(p.id);assert.equal(String(d.materiel.find(m=>m.id===stock.id).restant).replace(/0+$/,'').replace(/[.]$/,''),'7');assert.equal(atoms(d.finances.soldes.solde),40000000n);
   for(const [i,action]of d.actions.entries())if(action.realisation_etat!=='TERMINE')await write('t','/suivi/projets/'+p.id+'/actions/'+action.id,{revision:action.revision_realisation,etat:'TERMINE',avancement:'100',date_debut:day,date_fin:day},'action.fin.'+i,'PUT');
   d=await suivi(p.id);await write('p','/suivi/projets/'+p.id+'/realisation',pin('p',{action:'TERMINER',revision:d.projet.revision,date:day,commentaire:'Resultats fictifs'}),'fin');
   await once('tonona.annulation',async()=>{const t=expect(await call('t','/tonona/'+promise.id));if(t.statut==='ANNULE'||t.reliquat_annule)return t;return expect(await call('t','/tonona/'+promise.id+'/annuler','POST',{revision:t.revision,motif_annulation:config.run}))});
   // A fictional TEST authorization document, never an invented authorization
   // for a pre-existing donor. All sources here were created by this harness.
   const proof=await once('autorisation.reliquat',async()=>expect(await call('a','/suivi/projets/'+p.id+'/pieces','POST',pdf(),key('autorisation.reliquat'),{meta:{categorie:'JUSTIFICATIF',date:day,legende:'AUTORISATION FICTIVE TEST UNIQUEMENT'}}),201));
   d=await suivi(p.id);let remainder=40000000n;
   for(const lot of d.lots){if(remainder===0n)break;const free=atoms(lot.libre),amount=free<remainder?free:remainder;if(amount<=0n)continue;
    const value=(amount/100n).toString()+'.'+(amount%100n).toString().padStart(2,'0');
    const m=await write('a','/suivi/projets/'+p.id+'/reaffectations',pin('a',{id_affectation:lot.id,id_destination:target.id,montant:value,motif:config.run,autorisation_destination:'Autorisation fictive explicite des seuls dons de recette',id_piece_autorisation:proof.id}),'reaffectation.'+lot.id);
    await write('p','/suivi/projets/'+p.id+'/reaffectations/'+m.id+'/decision',pin('p',{revision:m.revision,action:'VALIDER'}),'reaffectation.validation.'+lot.id);remainder-=amount;
   }
   assert.equal(remainder,0n);d=await suivi(p.id);
   const dossier=await write('a','/suivi/projets/'+p.id+'/clotures',{revision:d.projet.revision,motif:config.run,resultats:'Bilan fictif',traitement_materiel:d.materiel.filter(m=>m.restant==null||/[1-9]/.test(m.restant)).map(m=>({id:m.id,origine:m.origine,decision:'CONSERVATION_PROJET',motif:'Conservation fictive documentee'}))},'cloture');
   expect(await call('a','/suivi/projets/'+p.id+'/clotures/'+dossier.id+'/decision','POST',pin('a',{revision:dossier.revision,action:'VALIDER'}),key('autovalidation.refusee')),403);
   await write('p','/suivi/projets/'+p.id+'/clotures/'+dossier.id+'/decision',pin('p',{revision:dossier.revision,action:'VALIDER'}),'cloture.validation');
   const closed=await suivi(p.id);assert.equal(closed.projet.cloture_etat,'CLOTURE');assert.equal((await current(p.id)).participations_ouvertes,false);
   return{projets:[p.id,target.id],budget:'1000000',couverture:'75',avancement:'37.5',decaisse:'200000',soldeAvantReaffectation:'400000',cloture:dossier.id,fixturesConservees:'Operations et historiques immuables : ne pas forcer leur suppression. Suspendre les seuls comptes dedies a la recette, revoquer leurs habilitations.'};
  }};
}
export async function dryRun(){
 const calls=[],config={run:'TET-D-DRY',actors:{a:{pin:'111111'},p:{pin:'222222'},t:{pin:'333333',personne:uuid()}}};
 const h=harness(config,async(who,path,method,body,key,binary)=>{calls.push({who,path,method,body,key,binary});return{status:method==='POST'&&path.endsWith('/pieces')?201:200,data:{id:uuid()}}});
 await h.write('a','/suivi/projets/id/realisation',{action:'COMMENCER'},'commencer');await h.write('a','/suivi/projets/id/realisation',{action:'COMMENCER'},'commencer');assert.equal(calls.length,1);assert(calls[0].key);assert.equal(typeof h.cash,'function');assert.equal(atoms('1000000.01'),100000001n);assert.equal(pdf().subarray(0,5).toString(),'%PDF-');
 expect({status:200,data:{id:'tonona',historique:[]}});assert.equal(h.state.commencer.id.length,36);
 console.log('Harnais valide localement : helpers, imports, BigInt, checkpoints et cles. AUCUNE preuve financiere reelle.');
}
async function execute(){
 assert.equal(process.env.TET_D_RECETTE_AUTORISEE,'TEST_SQL41_APPLIQUEE','Autorisation future distincte requise');
 assert.equal(process.env.SUPABASE_TEST_PROJECT_REF,'tazdezetitujyhrawtgf');
 const config=JSON.parse(await readFile(process.env.TET_D_FIXTURES,'utf8'));assert(config.run?.startsWith('TET-D-REC-'));
 assert.equal(config.cibleBackendVerifiee,'tazdezetitujyhrawtgf');assert.equal(config.comptesFictifsNouveauxConfirmes,true);
 for(const who of ['a','p','t']){assert(config.actors[who].personne);assert(process.env['TET_D_TOKEN_'+who.toUpperCase()]);config.actors[who].pin=process.env['TET_D_PIN_'+who.toUpperCase()]}
 const base=new URL(process.env.TET_D_BASE_URL);assert(['localhost','127.0.0.1'].includes(base.hostname));assert.equal(base.pathname,'/api/tetikasa');
 const file=resolve(process.env.TET_D_CHECKPOINTS??'tetikasa-bloc-d-preuves.json');
 try{const saved=JSON.parse(await readFile(file,'utf8'));assert.equal(saved.run,config.run);config.checkpoints=saved.state;config.keys=saved.keys;config.evidence=saved.evidence}catch(error){if(error.code!=='ENOENT')throw error}
 const transport=async(who,path,method='GET',body,key,binary=false)=>{
  const headers={Authorization:'Bearer '+process.env['TET_D_TOKEN_'+who.toUpperCase()]};if(key)headers['Idempotency-Key']=key;
  if(binary){headers['Content-Type']='application/pdf';headers['X-Nom-Fichier']=encodeURIComponent('PREUVE-FICTIVE-TEST.pdf');if(binary.meta)headers['X-Suivi-Meta']=encodeURIComponent(JSON.stringify(binary.meta))}else if(body)headers['Content-Type']='application/json';
  const r=await fetch(base.href+path,{method,headers,body:body?(binary?body:JSON.stringify(body)):undefined});const response=await r.json();return{status:r.status,...response};
 };
 const h=harness(config,transport,v=>writeFile(file,JSON.stringify(v,null,2)));
 await h.scenario('INTEGRE_ABCD',h.integrated);
 // Genuine PostgreSQL race/rollback probes require the controlled, dedicated
 // transaction adapter described in tetikasa-bloc-d.md. Never fake their PID.
 console.log('Concurrence PostgreSQL, injection de panne et RLS : controles distincts encore a executer apres autorisation.');
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
 const mode=process.argv[2];(mode==='--dry-run'?dryRun():mode==='--execute'?execute():Promise.reject(Error('Utiliser --dry-run ou --execute apres autorisation distincte'))).catch(e=>{console.error(e.code??e.name,String(e.message));process.exitCode=1});
}
