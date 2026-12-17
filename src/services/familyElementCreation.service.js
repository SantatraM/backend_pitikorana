import { createTetiaranaRepository } from './tetiarana.repository.js';
import { FAMILY_TYPES, id, text, digest, fault } from './tetiarana.policy.js';
import { verifyPersonalPin } from './securityPin.service.js';
import { assertCanManagePersonne } from './personneAuthorization.service.js';

export function familyElementInput(input) {
  if (!input || Object.keys(input).some(k => !['type','nom','parent_id'].includes(k))) throw fault('INVALID','Élément invalide.',400);
  if (!FAMILY_TYPES.includes(input.type)) throw fault('INVALID','Type familial invalide.',400);
  return { type: input.type, nom: text(input.nom,100,true), parent_id: input.parent_id ? id(input.parent_id) : null };
}

// Caller owns the transaction and authorization. Never opens or commits a transaction here.
export async function createFamilyInTransaction(r, input, ctx, { personId = null, personData = null, personIsNew = false } = {}) {
  const element = familyElementInput(input);
  const parent = element.parent_id ? await r.element(element.parent_id) : null;
  if (element.type === 'RAZAMBE' ? element.parent_id : !parent || parent.type !== (element.type === 'TARANAKA' ? 'RAZAMBE' : 'TARANAKA')) {
    throw fault('HIERARCHIE','Parent familial invalide.',400);
  }
  if (personId) {
    if (!await r.person(personId)) throw fault('NOT_FOUND','Personne introuvable.',404);
    if (await r.associatedPerson(personId)) throw fault('ASSOCIATION','Cette personne représente déjà un élément familial.');
  }
  const elementId = await r.newElement(element);
  const representative = personId ?? await r.newPerson(personData ?? { nom: element.nom, prenom: null }, elementId, ctx);
  await r.associate(elementId, representative, personId && !personIsNew ? 'SELECTION' : 'CREATION', ctx);
  const deferred = false; // GEN-DEC-026: classification never establishes parenthood.
  await r.event(ctx,'ELEMENT_CREE',elementId,null,{ personne_id: representative, type: element.type, personne_creee: !personId || personIsNew,
    contexte: ctx.scope ?? 'TETIARANA', demande_id: ctx.requestId ?? null, filiation_differee: deferred });
  return { element_id: elementId, personne_id: representative, filiation_differee: deferred };
}

export function createIntegratedFamilyService({ repository = createTetiaranaRepository(), verifyPin = verifyPersonalPin,
  assertManage = assertCanManagePersonne } = {}) {
  return async (auth,input) => {
    if (!auth?.compte?.id) throw fault('AUTH','Authentification requise.',401);
    if (!['MEMBRE','ADMIN','PASTEUR'].includes(auth.compte.role)) throw fault('FORBIDDEN','Accès interdit.',403);
    if (!input || Object.keys(input).some(k=>!['operation_id','element','representant','pin'].includes(k))) throw fault('INVALID','Commande invalide.',400);
    const actorId=id(auth.compte.id),operationId=id(input.operation_id),element=familyElementInput(input.element);
    const choice=input.representant ?? { mode:'NOUVELLE' };
    if (!choice || Object.keys(choice).some(k=>!['mode','id','identite_confirmee'].includes(k)) || !['NOUVELLE','EXISTANTE'].includes(choice.mode)) throw fault('INVALID','Représentant invalide.',400);
    const personId=choice.mode==='EXISTANTE'?id(choice.id):null;
    if (!personId && (choice.id !== undefined || choice.identite_confirmee !== undefined)) throw fault('INVALID','Identité incompatible.',400);
    if (personId) {
      if (!['ADMIN','PASTEUR'].includes(auth.compte.role)) throw fault('FORBIDDEN','Une fiche existante exige le parcours administratif protégé.',403);
      if (choice.identite_confirmee !== true) throw fault('IDENTITE','Identité à confirmer explicitement.',400);
      await assertManage(personId,auth);
      if (await verifyPin({actor:auth.compte,pin:input.pin,context:{action:'TETIARANA_CREATION',operationId}})!==true) throw fault('PIN','Vérification du PIN refusée.',403);
    }
    const payload={element,personne_id:personId},hash=digest(payload),r=repository;
    return r.transaction(async()=>{
      await r.assertNoInitializationIntent?.(operationId);
      const previous=await r.operation(operationId);
      if(previous){if(previous.acteur_id!==actorId||previous.action!=='CREATION_FAMILIALE_PERSONNES'||previous.empreinte!==hash)throw fault('IDEMPOTENCE','Identifiant déjà utilisé.');return previous.resultat;}
      const result={operation_id:operationId,...await createFamilyInTransaction(r,element,{actorId,operationId,auth,scope:'PERSONNES'}, {personId})};
      await r.finish(operationId,actorId,'CREATION_FAMILIALE_PERSONNES',hash,result);
      return result;
    },true,true);
  };
}

const integrated=createIntegratedFamilyService();
export async function createPersonRepresentative(auth, command, payload, work) {
  if (!auth?.compte?.id || !['MEMBRE','ADMIN','PASTEUR'].includes(auth.compte.role)) throw fault('FORBIDDEN','Accès interdit.',403);
  if (!command || Object.keys(command).some(k=>!['operation_id','element'].includes(k))) throw fault('INVALID','Proposition invalide.',400);
  const operationId=id(command.operation_id),actorId=id(auth.compte.id),element=familyElementInput(command.element);
  const hash=digest(payload),r=createTetiaranaRepository();
  return r.transaction(async()=>{
    await r.assertNoInitializationIntent(operationId);
    const old=await r.operation(operationId);
    if(old){if(old.acteur_id!==actorId||old.action!=='CREATION_FICHE_REPRESENTANTE'||old.empreinte!==hash)throw fault('IDEMPOTENCE','Commande déjà utilisée.');return old.resultat;}
    const result=await work(r,{actorId,operationId,auth,scope:'PERSONNES'},element);
    const response={...result,personne:{id:result.personne.id,nom:result.personne.nom,prenom:result.personne.prenom}};
    await r.finish(operationId,actorId,'CREATION_FICHE_REPRESENTANTE',hash,response);
    return response;
  },true,true);
}
export async function createIntegratedFamily(req,res){
  try{return res.status(201).json({success:true,data:await integrated(req.auth,req.body)});}
  catch(e){return familyCreationError(e,res);}
}
export function familyCreationError(e,res) {
  const known=/^TETIARANA_|^SEC_PIN_|^PERSONNE_/.test(e.code??'') || e.code==='ELEMENT_DUPLICATE' || e.code==='FK';
  return res.status(known ? (e.status??(e.code==='ELEMENT_DUPLICATE'?409:400)) : 503).json({success:false,code:known?e.code:'TETIARANA_UNAVAILABLE',message:known?e.message:'Création indisponible. Aucune création partielle ne doit être présumée réussie.'});
}
