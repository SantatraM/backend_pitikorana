import database from '../config/db.js';
import { createHash } from 'node:crypto';
import { assertTetikasaOpenToParticipation } from './tetikasaParticipation.policy.js';
import { realization } from './tetikasaFinance.policy.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NATURES = ['LELA_VOLA', 'FITAOVANA_ZAVATRA', 'ASA_FAHAIZA_MANAO', 'FITATERANA', 'HAFA'];
const fields = ['nature','montant','designation','quantite','unite','description','date_prevue','id_ressource','id_ligne_budget'];
const fail = (code, status = 400) => Object.assign(new Error(code), { code, status });
function actor(auth) {
  if (!auth?.compte?.id || !auth?.personne?.id) throw fail('AUTH_REQUIRED',401);
  if (auth.compte.statut !== 'ACTIF') throw fail('TONONA_FORBIDDEN',403);
  return { compte: auth.compte.id, personne: auth.personne.id };
}
export function tononaId(value) { if (!UUID.test(value ?? '')) throw fail('TONONA_INVALID'); return value.toLowerCase(); }
function object(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k=>!allowed.includes(k))) throw fail('TONONA_INVALID');
}
function text(value, max) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > max) throw fail('TONONA_INVALID');
  return value.trim() || null;
}
function decimal(value, precision, scale) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value.trim())) throw fail('TONONA_INVALID');
  const [whole, fraction=''] = value.trim().split('.'); const integer=whole.replace(/^0+/,'')||'0';
  if (integer.length>precision-scale || fraction.length>scale || !/[1-9]/.test(integer+fraction)) throw fail('TONONA_INVALID');
  const trimmed=fraction.replace(/0+$/,''); return integer+(trimmed?'.'+trimmed:'');
}
export function normalizeTonona(body) {
  object(body, fields);
  if (!NATURES.includes(body.nature)) throw fail('TONONA_INVALID');
  const monetary=body.nature==='LELA_VOLA';
  if (monetary && [body.designation,body.quantite,body.unite].some(v=>v!=null&&v!=='')) throw fail('TONONA_INVALID');
  if (!monetary && body.montant!=null && body.montant!=='') throw fail('TONONA_INVALID');
  const quantite=body.quantite==null||body.quantite===''?null:decimal(body.quantite,12,3);
  const unite=text(body.unite,100);
  if (!!quantite!==!!unite) throw fail('TONONA_INVALID');
  const date=text(body.date_prevue,10);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000') || Number.isNaN(Date.parse(date+'T00:00:00Z')) || new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date) throw fail('TONONA_INVALID');
  const result={nature:body.nature,montant:monetary?decimal(body.montant,18,2):null,designation:text(body.designation,300),quantite,unite,
    description:text(body.description,10000),date_prevue:date,id_ressource:body.id_ressource?tononaId(body.id_ressource):null,id_ligne_budget:body.id_ligne_budget?tononaId(body.id_ligne_budget):null};
  if (result.id_ressource && result.id_ligne_budget) throw fail('TONONA_INVALID');
  return result;
}
function snapshot(row) {
  return Object.fromEntries(['id','reference','id_tetikasa',...fields,'devise','statut','revision','motif_annulation','realise_montant','realise_quantite','reliquat_annule','completion_explicitement_confirmee'].map(k=>[k,row[k]??null]));
}
function dto(row) {
  const reliquat=row.realise_montant!==undefined?realization(row,String(row.realise_montant??'0'),String(row.realise_quantite??'0'),row.statut!=='EN_ATTENTE',row.completion_explicitement_confirmee).reliquat:null;
  return {...snapshot(row),date_creation:row.date_creation,date_modification:row.date_modification,
    peut_modifier:row.statut==='EN_ATTENTE'&&!row.reliquat_annule&&!row.engagement_verrouille,
    peut_annuler:['EN_ATTENTE','PARTIELLEMENT_REALISE'].includes(row.statut)&&!row.reliquat_annule,
    reliquat,
    projet:{id:row.id_tetikasa,titre:row.projet_titre??null,statut:row.projet_statut??null}};
}
async function project(id) {
  const {rows}=await database.query(`SELECT t.id,t.titre,t.devise,to_jsonb(t)->>'cloture_etat' AS cloture_etat,s.code AS statut_code FROM tetikasa t JOIN statut_tetikasa s ON s.id=t.id_statut_tetikasa WHERE t.id=$1 FOR SHARE OF t`,[id]);
  if (!rows[0]) throw fail('TONONA_NOT_FOUND',404);
  assertTetikasaOpenToParticipation(rows[0].statut_code,rows[0].cloture_etat); return rows[0];
}
async function needs(input,id) {
  for (const [field,table] of [['id_ressource','tetikasa_ressource'],['id_ligne_budget','tetikasa_ligne_budget']]) if (input[field]) {
    const {rows}=await database.query(`SELECT id FROM ${table} WHERE id=$1 AND id_tetikasa=$2 FOR KEY SHARE`,[input[field],id]);
    if (!rows[0]) throw fail('TONONA_NEED_INVALID');
  }
}
async function history(row,action,before,compte) {
  await database.query(`INSERT INTO tonona_historique(id_tonona,action,donnees_avant,donnees_apres,id_compte_acteur,revision) VALUES($1,$2,$3::jsonb,$4::jsonb,$5,$6)`,[row.id,action,before?JSON.stringify(snapshot(before)):null,JSON.stringify(snapshot(row)),compte,row.revision]);
}
function fingerprint(id,input) { return createHash('sha256').update(JSON.stringify({id_tetikasa:id,...input})).digest('hex'); }
function replay(row,hash) { if (row.empreinte_contenu!==hash) throw fail('TONONA_IDEMPOTENCY_CONFLICT',409); return {tonona:dto(row),idempotent_replay:true}; }
export async function createTonona(idInput,body,keyInput,auth) {
  const owner=actor(auth),id=tononaId(idInput),key=tononaId(keyInput),input=normalizeTonona(body),hash=fingerprint(id,input);
  return database.transaction(async()=>{
    const existing=await database.query(`SELECT *,to_char(date_prevue,'YYYY-MM-DD') AS date_prevue FROM tonona WHERE id_compte=$1 AND cle_idempotence=$2`,[owner.compte,key]);
    if (existing.rows[0]) return replay(existing.rows[0],hash);
    const current=await project(id); await needs(input,id);
    const {rows}=await database.query(`INSERT INTO tonona(id_tetikasa,id_compte,id_personne,nature,montant,devise,designation,quantite,unite,description,date_prevue,id_ressource,id_ligne_budget,cle_idempotence,empreinte_contenu)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
      ON CONFLICT(id_compte,cle_idempotence) DO NOTHING RETURNING *,to_char(date_prevue,'YYYY-MM-DD') AS date_prevue`,[id,owner.compte,owner.personne,input.nature,input.montant,input.nature==='LELA_VOLA'?current.devise:null,input.designation,input.quantite,input.unite,input.description,input.date_prevue,input.id_ressource,input.id_ligne_budget,key,hash]);
    if (!rows[0]) {
      const duplicate=await database.query(`SELECT *,to_char(date_prevue,'YYYY-MM-DD') AS date_prevue FROM tonona WHERE id_compte=$1 AND cle_idempotence=$2`,[owner.compte,key]);
      if (!duplicate.rows[0]) throw fail('TONONA_UNAVAILABLE',503);
      return replay(duplicate.rows[0],hash);
    }
    await history(rows[0],'CREATION',null,owner.compte);
    return {tonona:dto({...rows[0],projet_titre:current.titre,projet_statut:current.statut_code}),idempotent_replay:false};
  });
}
async function owned(id,compte,lock=false) {
  const {rows}=await database.query(`SELECT n.*,to_char(n.date_prevue,'YYYY-MM-DD') AS date_prevue,t.titre AS projet_titre,s.code AS projet_statut FROM tonona n JOIN tetikasa t ON t.id=n.id_tetikasa JOIN statut_tetikasa s ON s.id=t.id_statut_tetikasa WHERE n.id=$1 AND n.id_compte=$2${lock?' FOR UPDATE OF n':''}`,[id,compte]);
  if (!rows[0]) throw fail('TONONA_NOT_FOUND',404); return rows[0];
}
export async function getTonona(idInput,auth) {
  const owner=actor(auth),id=tononaId(idInput);
  return database.transaction(async()=>{
    await database.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const row=await owned(id,owner.compte);
    const events=await database.query(`SELECT h.action,h.donnees_avant,h.donnees_apres,h.id_compte_acteur,h.date_action,h.revision FROM tonona_historique h JOIN tonona n ON n.id=h.id_tonona WHERE n.id=$1 AND n.id_compte=$2 ORDER BY h.revision`,[id,owner.compte]);
    return {...dto(row),historique:events.rows};
  });
}
export async function listMyTonona(query,auth) {
  const owner=actor(auth); object(query??{},['id_tetikasa','page']);
  const projectId=query?.id_tetikasa?tononaId(query.id_tetikasa):null;
  if(query?.page!==undefined&&(typeof query.page!=='string'||!/^\d+$/.test(query.page))) throw fail('TONONA_INVALID');
  const page=query?.page===undefined?1:Number(query.page);
  if (!Number.isSafeInteger(page)||page<1||page>100000) throw fail('TONONA_INVALID');
  const count=await database.query(`SELECT count(*)::integer AS total FROM tonona WHERE id_compte=$1 AND ($2::uuid IS NULL OR id_tetikasa=$2)`,[owner.compte,projectId]);
  const {rows}=await database.query(`SELECT n.*,to_char(n.date_prevue,'YYYY-MM-DD') AS date_prevue,t.titre AS projet_titre,s.code AS projet_statut FROM tonona n JOIN tetikasa t ON t.id=n.id_tetikasa JOIN statut_tetikasa s ON s.id=t.id_statut_tetikasa WHERE n.id_compte=$1 AND ($2::uuid IS NULL OR n.id_tetikasa=$2) ORDER BY n.date_creation DESC,n.id DESC LIMIT 20 OFFSET $3`,[owner.compte,projectId,(page-1)*20]);
  return {items:rows.map(dto),pagination:{page,total:count.rows[0].total,limit:20}};
}
function revision(body) {
  if (!Number.isSafeInteger(body.revision)||body.revision<1) throw fail('TONONA_REVISION_CONFLICT',409);
  return body.revision;
}
export async function updateTonona(idInput,body,auth,{cancel=false}={}) {
  const owner=actor(auth),id=tononaId(idInput); object(body,cancel?['revision','motif_annulation']:[...fields,'revision']);
  const expected=revision(body); const {revision:_,...data}=body;
  const input=cancel?null:normalizeTonona(data),reason=cancel?text(body.motif_annulation,10000):null;
  if (cancel&&!reason) throw fail('TONONA_REASON_REQUIRED');
  return database.transaction(async()=>{
    const current=await owned(id,owner.compte,true);
    if (current.revision!==expected) throw fail('TONONA_REVISION_CONFLICT',409);
    if (current.statut!=='EN_ATTENTE'&&!(cancel&&current.statut==='PARTIELLEMENT_REALISE'&&!current.reliquat_annule)) throw fail('TONONA_STATE_INVALID',409);
    if (current.reliquat_annule) throw fail('TONONA_STATE_INVALID',409);
    if (!cancel&&current.engagement_verrouille) throw fail('TONONA_STATE_INVALID',409);
    let updated;
    if (cancel) {
      updated=await database.query(current.statut==='PARTIELLEMENT_REALISE'
        ? `UPDATE tonona SET reliquat_annule=true,motif_annulation=$1,revision=revision+1,date_modification=GREATEST(clock_timestamp(),date_modification+interval '1 microsecond') WHERE id=$2 AND id_compte=$3 RETURNING *,to_char(date_prevue,'YYYY-MM-DD') AS date_prevue`
        : `UPDATE tonona SET statut='ANNULE',motif_annulation=$1,revision=revision+1,date_modification=GREATEST(clock_timestamp(),date_modification+interval '1 microsecond') WHERE id=$2 AND id_compte=$3 RETURNING *,to_char(date_prevue,'YYYY-MM-DD') AS date_prevue`,[reason,id,owner.compte]);
    } else {
      const p=await project(current.id_tetikasa); await needs(input,current.id_tetikasa);
      updated=await database.query(`UPDATE tonona SET nature=$1,montant=$2,devise=$3,designation=$4,quantite=$5,unite=$6,description=$7,date_prevue=$8,id_ressource=$9,id_ligne_budget=$10,revision=revision+1,date_modification=GREATEST(clock_timestamp(),date_modification+interval '1 microsecond') WHERE id=$11 AND id_compte=$12 RETURNING *,to_char(date_prevue,'YYYY-MM-DD') AS date_prevue`,[input.nature,input.montant,input.nature==='LELA_VOLA'?p.devise:null,input.designation,input.quantite,input.unite,input.description,input.date_prevue,input.id_ressource,input.id_ligne_budget,id,owner.compte]);
    }
    await history(updated.rows[0],cancel?'ANNULATION':'MODIFICATION',current,owner.compte);
    return dto({...current,...updated.rows[0]});
  });
}
