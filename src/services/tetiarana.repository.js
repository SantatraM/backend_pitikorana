import {setReader} from './tetiaranaPrivacy.js';
import {getConfidentialitesByPersonnes,filterPersonneConfidentiel} from './confidentialitePersonne.service.js';
import {createSignedStorageUrls} from './storage.service.js';
import database from "../config/db.js";
import Personne from "../models/Personne.js";
import Element from "../models/Element.js";
import { createElement } from "./element.service.js";
import { createPersonne } from "./personne.service.js";
import { fault } from "./tetiarana.policy.js";

const elementSelect = `SELECT e.id, e.nom, e.rattachement_sup AS parent_id,
  t.code AS type, a.personne_id FROM element e JOIN type_element t ON t.id=e.id_type_element
  LEFT JOIN tetiarana_association a ON a.element_id=e.id`;
const edgeSelect = `SELECT DISTINCT
  CASE WHEN t.code='PARENT' THEN r.id_personne_cible ELSE r.id_personne_source END AS parent,
  CASE WHEN t.code='PARENT' THEN r.id_personne_source ELSE r.id_personne_cible END AS child
  FROM relation_personne r JOIN type_relation t ON t.id=r.id_type_relation
  WHERE t.code IN ('PARENT','ENFANT')`;

export function createTetiaranaRepository(db = database, creators = { createElement, createPersonne }) {
  const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
  const one = async (sql, params = []) => (await rows(sql, params))[0] ?? null;
  const repo = {
    reader: auth => setReader(auth,db),
    async nodeDetails(keys,auth){
      const found=await rows(`SELECT p.id,s.code AS sexe,ph.id AS photo_id,ph.chemin_photo FROM personne p LEFT JOIN sexe s ON s.id=p.id_sexe LEFT JOIN photos_personne ph ON ph.id_personne=p.id WHERE p.id=ANY($1::uuid[]) AND tetiarana_person_visible(p.id,true)`,[keys]);
      const rules=await getConfidentialitesByPersonnes(keys),safe=found.map(p=>filterPersonneConfidentiel({id:p.id,sexe:p.sexe,photo:p.photo_id?{id:p.photo_id,chemin_photo:p.chemin_photo}:null},rules[p.id],auth));
      const urls=await createSignedStorageUrls('photos_personne',safe.flatMap(p=>p.photo?[p.photo.chemin_photo]:[]));
      return safe.map(p=>({id:p.id,sexe:p.sexe??null,photo:p.photo&&urls.get(p.photo.chemin_photo)?{url_photo:urls.get(p.photo.chemin_photo)}:null}));
    },
    visible: async key => Boolean((await one('SELECT tetiarana_person_visible($1::uuid) AS visible',[key]))?.visible),
    relationsVisible: async key => Boolean((await one('SELECT tetiarana_person_visible($1::uuid,true) AS visible',[key]))?.visible),
    async connected(root,key){
      return Boolean(await one(`WITH RECURSIVE edges AS (
       SELECT r.id_personne_source AS source,r.id_personne_cible AS cible FROM relation_personne r JOIN type_relation t ON t.id=r.id_type_relation
       WHERE t.code IN ('PARENT','ENFANT','CONJOINT','FRATRIE') AND tetiarana_person_visible(r.id_personne_source,true) AND tetiarana_person_visible(r.id_personne_cible,true)
       UNION SELECT r.id_personne_cible,r.id_personne_source FROM relation_personne r JOIN type_relation t ON t.id=r.id_type_relation
       WHERE t.code IN ('PARENT','ENFANT','CONJOINT','FRATRIE') AND tetiarana_person_visible(r.id_personne_source,true) AND tetiarana_person_visible(r.id_personne_cible,true)
      ), reachable(id) AS (SELECT $1::uuid UNION SELECT e.cible FROM edges e JOIN reachable p ON p.id=e.source)
      SELECT 1 FROM reachable WHERE id=$2 LIMIT 1`,[root,key]));
    },
    async lateral(key,after,limit){
      const result=await rows(`WITH actual AS (${edgeSelect} AND tetiarana_person_visible(r.id_personne_source,true) AND tetiarana_person_visible(r.id_personne_cible,true)),
      siblings AS (SELECT DISTINCT b.child AS id,a.parent FROM actual a JOIN actual b ON b.parent=a.parent WHERE a.child=$1 AND b.child<>$1),
      lateral_nodes AS (SELECT id,'FRATRIE'::text AS type FROM siblings UNION SELECT CASE WHEN r.id_personne_source=$1 THEN r.id_personne_cible ELSE r.id_personne_source END,t.code FROM relation_personne r JOIN type_relation t ON t.id=r.id_type_relation WHERE t.code IN ('CONJOINT','FRATRIE') AND $1 IN (r.id_personne_source,r.id_personne_cible) AND tetiarana_person_visible(r.id_personne_source,true) AND tetiarana_person_visible(r.id_personne_cible,true)),
      page_ids AS (SELECT DISTINCT id FROM lateral_nodes WHERE id>$2::uuid ORDER BY id LIMIT $3)
      SELECT p.id,p.nom,p.prenom,l.type,s.parent AS parent_id,par.nom AS parent_nom,par.prenom AS parent_prenom,
      EXISTS(SELECT 1 FROM tetiarana_relation_generee g JOIN relation_personne gr ON gr.id IN(g.relation_parent_id,g.relation_enfant_id) WHERE g.parent_id=s.parent AND g.enfant_id=p.id AND gr.origine='AUTO') AS a_examiner,
      EXISTS(SELECT 1 FROM tetiarana_relation_generee g JOIN relation_personne gr ON gr.id IN(g.relation_parent_id,g.relation_enfant_id) WHERE g.parent_id=s.parent AND g.enfant_id IN(p.id,$1) AND gr.origine='AUTO') AS fratrie_a_examiner
      FROM page_ids v JOIN personne p ON p.id=v.id JOIN lateral_nodes l ON l.id=p.id LEFT JOIN siblings s ON s.id=p.id AND l.type='FRATRIE' LEFT JOIN personne par ON par.id=s.parent ORDER BY p.id,l.type,s.parent`,[key,after,limit+1]);
      const keys=[...new Set(result.map(p=>p.id))],kept=keys.slice(0,limit);return{rows:result.filter(p=>kept.includes(p.id)),next:keys.length>limit?kept.at(-1):null};
    },
    async lockCreation() {
      const lock = await one("SELECT pg_try_advisory_xact_lock(741035,1) AS locked");
      if (!lock?.locked) throw fault("EXECUTION_OCCUPEE", "Une opération familiale est en cours.");
      await db.query(`LOCK TABLE element, type_element, personne, type_relation,
        relation_personne, relation_personne_justification, tetiarana_association,
        tetiarana_operation, tetiarana_relation_generee, tetiarana_justification,
        tetiarana_historique IN SHARE ROW EXCLUSIVE MODE`);
    },
    async transaction(work, write = false, coordinated = false) {
      return db.transaction(async () => {
        if (!write && !coordinated) await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
        await db.query("SET LOCAL statement_timeout = '8s'");
        await db.query("SET LOCAL lock_timeout = '2s'");
        if (coordinated) {
          const lock = await one("SELECT pg_try_advisory_xact_lock(741035,1) AS locked");
          if (!lock?.locked) throw fault("EXECUTION_OCCUPEE", "Une transaction d’initialisation doit être réconciliée avant de continuer.");
        }
        if (write) {
          // Coordinate with legacy writers as well, not only with this module's own requests.
          await db.query(`LOCK TABLE element, type_element, personne, type_relation,
            relation_personne, relation_personne_justification, tetiarana_association,
            tetiarana_operation, tetiarana_relation_generee, tetiarana_justification,
            tetiarana_historique IN SHARE ROW EXCLUSIVE MODE`);
        }
        return work();
      });
    },
    operation: operationId => one("SELECT acteur_id, action, empreinte, resultat FROM tetiarana_operation WHERE id=$1", [operationId]),
    async assertNoInitializationIntent(operationId) {
      const table = await one("SELECT to_regclass('public.tetiarana_intention_initialisation') AS present");
      if (table?.present && await repo.initializationIntent(operationId)) throw fault("IDEMPOTENCE", "Identifiant réservé à une initialisation.");
    },
    initializationIntent: operationId => one("SELECT * FROM tetiarana_intention_initialisation WHERE operation_id=$1", [operationId]),
    pendingInitializationIntent: () => one("SELECT operation_id FROM tetiarana_intention_initialisation WHERE cloturee_at IS NULL AND etat<>'TERMINEE' LIMIT 1"),
    insertInitializationIntent: (operationId, actorId, hash, command) => one(`INSERT INTO tetiarana_intention_initialisation
      (operation_id,acteur_id,empreinte,empreinte_simulation,commande,etat,version_commande)
      VALUES($1,$2,$3,$4,$5::jsonb,'EN_ATTENTE',2) RETURNING *`, [operationId, actorId, hash, command.empreinte, JSON.stringify(command)]),
    async changeInitializationIntent(row, change) {
      const result = await one(`UPDATE tetiarana_intention_initialisation SET etat=$3,
        generation=generation+1,updated_at=clock_timestamp(),resultat_id=$4,
        code_echec=$5,cloturee_at=CASE WHEN $6 THEN clock_timestamp() ELSE cloturee_at END
        WHERE operation_id=$1 AND generation=$2 RETURNING *`,
      [row.operation_id,row.generation,change.etat,change.resultat_id ?? null,
        change.code_echec === undefined ? row.code_echec ?? null : change.code_echec,Boolean(change.cloturer)]);
      if (!result) throw fault("EXECUTION_CADUQUE", "Cette génération d’exécution n’est plus valide.");
      return result;
    },
    initializationOperations: (actorId, before, limit) => rows(`WITH records AS (
      SELECT i.operation_id,i.created_at,
        CASE WHEN o.id IS NOT NULL THEN 'TERMINEE' WHEN i.etat IN ('EN_COURS','TERMINEE') THEN 'NON_CONFIRME' ELSE i.etat END AS etat,
        i.cloturee_at IS NOT NULL AS cloturee,
        jsonb_build_object('absences_attestees',jsonb_array_length(i.commande->'absences_confirmees')) AS resume,
        jsonb_build_object('reconcilier',o.id IS NULL AND i.cloturee_at IS NULL,
          'reprendre',o.id IS NULL AND i.cloturee_at IS NULL AND i.code_echec IS DISTINCT FROM 'TETIARANA_SIMULATION_PERIMEE' AND i.etat IN ('EN_ATTENTE','INTERROMPUE','ECHOUEE'),
          'cloturer',o.id IS NULL AND i.cloturee_at IS NULL AND i.etat IN ('EN_ATTENTE','INTERROMPUE','ECHOUEE')) AS actions
      FROM tetiarana_intention_initialisation i LEFT JOIN tetiarana_operation o
        ON o.id=i.operation_id AND o.acteur_id=i.acteur_id AND o.action='INITIALISATION' AND o.empreinte=i.empreinte
      WHERE i.acteur_id=$1
      UNION ALL SELECT o.id,o.created_at,'TERMINEE',false,NULL::jsonb,
        '{"reconcilier":false,"reprendre":false,"cloturer":false}'::jsonb
      FROM tetiarana_operation o WHERE o.acteur_id=$1 AND o.action='INITIALISATION'
        AND NOT EXISTS(SELECT 1 FROM tetiarana_intention_initialisation i WHERE i.operation_id=o.id)
      ) SELECT operation_id,to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
        etat,cloturee,resume,actions FROM records
      WHERE (created_at,operation_id)<($2::timestamptz,$3::uuid)
      ORDER BY created_at DESC,operation_id DESC LIMIT $4`,
      [actorId, before?.date ?? 'infinity', before?.id ?? 'ffffffff-ffff-ffff-ffff-ffffffffffff', limit]),
    initializationOperation: (actorId, operationId) => one(`SELECT id AS operation_id, created_at, resultat
      FROM tetiarana_operation WHERE id=$1 AND acteur_id=$2 AND action='INITIALISATION'`, [operationId, actorId]),
    familyTypes: (_rootElement, people) => rows(`SELECT a.personne_id,e.id AS element_id,t.code AS type FROM tetiarana_association a JOIN element e ON e.id=a.element_id JOIN type_element t ON t.id=e.id_type_element WHERE a.personne_id=ANY($1::uuid[])`,[people]),
    finish: (operationId, actorId, action, hash, result) => db.query(`INSERT INTO tetiarana_operation
      (id,acteur_id,action,empreinte,resultat) VALUES($1,$2,$3,$4,$5::jsonb)`,
    [operationId, actorId, action, hash, JSON.stringify(result)]),
    async event(ctx, action, elementId, before, after) {
      await db.query(`INSERT INTO tetiarana_historique
        (operation_id,acteur_id,action,element_id,avant,apres,motif)
        VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)`,
      [ctx.operationId, ctx.actorId, action, elementId, JSON.stringify(before), JSON.stringify(after), ctx.reason]);
    },
    element: elementId => one(`${elementSelect} WHERE e.id=$1`, [elementId]),
    person: personId => one("SELECT id, nom, prenom, id_element FROM personne WHERE id=$1", [personId]),
    associatedPerson: personId => one("SELECT element_id FROM tetiarana_association WHERE personne_id=$1", [personId]),
    children: elementId => rows(`${elementSelect} WHERE e.rattachement_sup=$1 ORDER BY e.id`, [elementId]),
    async edges() {
      const result = await rows(`${edgeSelect} ORDER BY parent, child LIMIT 20001`);
      if (result.length > 20000) throw fault("VOLUME", "Volume relationnel dépassant le lot de gestion sécurisé.");
      return result;
    },
    async snapshot() {
      const elements = await rows(`${elementSelect} WHERE t.code IN ('RAZAMBE','TARANAKA','SAMPANA') ORDER BY e.id LIMIT 1001`);
      if (elements.length > 1000) throw fault("VOLUME", "Initialisation limitée à 1 000 éléments ; découpage supplémentaire requis.");
      const candidates = await rows(`SELECT e.id AS element_id,p.id,p.nom,p.prenom
        FROM personne p JOIN element e ON
        lower(btrim(p.nom))=lower(btrim(e.nom))
        OR lower(btrim(concat_ws(' ',p.nom,p.prenom)))=lower(btrim(e.nom))
        OR lower(btrim(concat_ws(' ',p.prenom,p.nom)))=lower(btrim(e.nom))
        OR lower(btrim(p.nom_usage))=lower(btrim(e.nom))
        WHERE e.id=ANY($1::uuid[]) ORDER BY e.id,p.id LIMIT 5001`, [elements.map(e => e.id)]);
      if (candidates.length > 5000) throw fault("VOLUME", "Trop de correspondances possibles.");
      const pairs = await rows(`SELECT r.id,r.id_personne_source AS source,r.id_personne_cible AS cible,
          t.code,r.origine FROM relation_personne r JOIN type_relation t ON t.id=r.id_type_relation
          WHERE r.id_personne_source = ANY($1::uuid[]) OR r.id_personne_cible = ANY($1::uuid[])
          ORDER BY r.id LIMIT 20001`, [elements.map(e => e.personne_id).filter(Boolean)]);
      if (pairs.length > 20000) throw fault("VOLUME", "Trop de relations à vérifier dans ce lot.");
      return { elements, candidates, edges: await repo.edges(), pairs,
        supports: await rows("SELECT element_enfant_id,element_parent_id,parent_id,enfant_id FROM tetiarana_justification ORDER BY element_enfant_id") };
    },
    async newElement(input) {
      const type = await one("SELECT id FROM type_element WHERE code=$1", [input.type]);
      if (!type) throw fault("SCHEMA", "Type familial manquant.", 503);
      const element = await creators.createElement(new Element({ id_type_element: type.id,
        nom: input.nom, rattachement_sup: input.parent_id ?? null }), { inTransaction: true });
      return element.id;
    },
    async newPerson(input, elementId, ctx) {
      const person = await creators.createPersonne(new Personne({ nom: input.nom,
        prenom: input.prenom ?? null, id_element: elementId }), "fr", ctx.actorId, ctx.auth);
      return person.id;
    },
    associate: (elementId, personId, origin, ctx) => db.query(`INSERT INTO tetiarana_association
      (element_id,personne_id,origine,operation_id) VALUES($1,$2,$3,$4)`, [elementId, personId, origin, ctx.operationId]),
    unassociate: elementId => db.query("DELETE FROM tetiarana_association WHERE element_id=$1", [elementId]),
    async ensureFiliation() { throw fault('CLASSIFICATION','Le classement familial ne crée aucune filiation.'); },
    async detach() { throw fault('HISTORIQUE','Les anciennes relations nécessitent un examen généalogique explicite.'); },
    history: (elementId, after, limit) => rows(`SELECT h.id::text, h.operation_id,h.acteur_id,h.action,h.element_id,
      h.avant,h.apres,h.motif,h.created_at,
      CASE WHEN actor.id IS NULL THEN NULL ELSE jsonb_build_object('nom',actor.nom,'prenom',actor.prenom) END AS acteur,
      CASE WHEN oldp.id IS NULL THEN NULL ELSE jsonb_build_object('nom',oldp.nom,'prenom',oldp.prenom) END AS ancienne_personne,
      CASE WHEN newp.id IS NULL THEN NULL ELSE jsonb_build_object('nom',newp.nom,'prenom',newp.prenom) END AS nouvelle_personne,
      'ACTUELLE' AS identites_reference
      FROM tetiarana_historique h LEFT JOIN compte_membre cm ON cm.id=h.acteur_id
      LEFT JOIN personne actor ON actor.id=cm.id_personne
      LEFT JOIN personne oldp ON oldp.id::text=h.avant->>'personne_id'
      LEFT JOIN personne newp ON newp.id::text=h.apres->>'personne_id'
      WHERE h.element_id=$1 AND h.id < $2::bigint ORDER BY h.id DESC LIMIT $3`, [elementId, after, limit]),
    async list(search, page, limit) {
      const where = "WHERE t.code='RAZAMBE' AND (a.personne_id IS NULL OR tetiarana_person_visible(a.personne_id)) AND ($1='' OR e.nom ILIKE $1 ESCAPE '\\' OR p.nom ILIKE $1 ESCAPE '\\' OR p.prenom ILIKE $1 ESCAPE '\\')";
      const pattern = search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : "";
      const from = `FROM element e JOIN type_element t ON t.id=e.id_type_element
        LEFT JOIN tetiarana_association a ON a.element_id=e.id LEFT JOIN personne p ON p.id=a.personne_id`;
      const total = await one(`SELECT count(*)::integer AS total ${from} ${where}`, [pattern]);
      const items = await rows(`SELECT e.id,e.nom AS libelle,a.personne_id,p.nom,p.prenom ${from} ${where}
        ORDER BY e.nom,e.id LIMIT $2 OFFSET $3`, [pattern, limit, (page - 1) * limit]);
      return { total: total.total, items: items.map(r => ({ element_id: r.id,
        etat: r.personne_id ? "ASSOCIE" : "SANS_ASSOCIATION", libelle: r.libelle,
        racine: r.personne_id ? { id: r.personne_id, nom: r.nom, prenom: r.prenom } : null })) };
    },
    async frontier(rootId, parentId, after, limit, mode='DESCENDANTS') {
      const protectedEdges=`${edgeSelect} AND tetiarana_person_visible(r.id_personne_source,true) AND tetiarana_person_visible(r.id_personne_cible,true)`;
      const traversal=mode==='ASCENDANTS'?`SELECT child AS parent,parent AS child FROM (${protectedEdges}) real_edges`:protectedEdges;
      const reachable = await one(`WITH RECURSIVE edges AS (${traversal}), parcours(id) AS (
        SELECT $1::uuid UNION SELECT e.child FROM edges e JOIN parcours p ON p.id=e.parent
      ) SELECT 1 FROM parcours WHERE id=$2 LIMIT 1`, [rootId, parentId]);
      if (!reachable) throw fault("FRONTIERE", "Cette personne n’appartient pas aux relations consultables depuis cette racine.", 404);
      const children = await rows(`WITH edges AS (${traversal}) SELECT p.id,p.nom,p.prenom,EXISTS(SELECT 1 FROM tetiarana_relation_generee g JOIN relation_personne gr ON gr.id IN (g.relation_parent_id,g.relation_enfant_id) WHERE ${mode==='ASCENDANTS'?'g.parent_id=p.id AND g.enfant_id=$1':'g.parent_id=$1 AND g.enfant_id=p.id'} AND gr.origine='AUTO') AS a_examiner
        FROM personne p JOIN edges e ON e.child=p.id WHERE e.parent=$1 AND p.id>$2::uuid
        ORDER BY p.id LIMIT $3`, [parentId, after, limit + 1]);
      const visible = children.slice(0, limit);
      const persons = [parentId, ...visible.map(p => p.id)];
      const spouses = await rows(`WITH couples AS (
        SELECT r.id_personne_source AS source,r.id_personne_cible AS cible FROM relation_personne r
        JOIN type_relation t ON t.id=r.id_type_relation AND t.code='CONJOINT'
        UNION SELECT r.id_personne_cible,r.id_personne_source FROM relation_personne r
        JOIN type_relation t ON t.id=r.id_type_relation AND t.code='CONJOINT'
      ) SELECT c.source,p.id,p.nom,p.prenom FROM couples c JOIN personne p ON p.id=c.cible
        WHERE c.source=ANY($1::uuid[]) AND tetiarana_person_visible(c.source,true) AND tetiarana_person_visible(p.id,true) ORDER BY source,p.id LIMIT 201`, [persons]);
      if (spouses.length > 200) throw fault("VOLUME", "Trop de liens conjugaux dans cette frontière ; examen requis.");
      const expandable = await rows(`WITH edges AS (${traversal}) SELECT DISTINCT parent FROM edges WHERE parent=ANY($1::uuid[])`, [visible.map(p => p.id)]);
      return { children: visible, spouses, expandable: expandable.map(e => e.parent),
        next: children.length > limit ? visible.at(-1).id : null };
    },
  };
  return repo;
}
