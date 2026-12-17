import assert from "node:assert/strict";
import { test, mock } from "node:test";
import net from "node:net";
import tls from "node:tls";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { createTetiaranaService } from "./tetiarana.service.js";
import { createTetiaranaRepository } from "./tetiarana.repository.js";
import { createTetiaranaRouter } from "../routes/tetiarana.routes.js";
import { assertFiliation, initializationPlan, digest, fault } from "./tetiarana.policy.js";
import { preserveTetiaranaSeeds } from "./tetiaranaFamilySeeds.js";
import { createIntegratedFamilyService, createFamilyInTransaction } from './familyElementCreation.service.js';
import database, { runWithDatabaseClient } from "../config/db.js";

// No dotenv, network, SQL executor or real SEC-PIN repository is used by this suite.
mock.method(net.Socket.prototype, "connect", () => { throw new Error("NETWORK_FORBIDDEN"); });
mock.method(tls, "connect", () => { throw new Error("NETWORK_FORBIDDEN"); });
mock.method(globalThis, "fetch", async () => { throw new Error("NETWORK_FORBIDDEN"); });
const uuid = n => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const admin = { compte: { id: uuid(1), role: "ADMIN" } };
const auth = role => ({ compte: { id: uuid(1), role } });
const choice = nom => ({ mode: "CREER", nom, prenom: null });
const createInput = (n, type = "RAZAMBE", parent = null) => ({ operation_id: uuid(n),
  element: { type, nom: `Famille ${n}`, parent_id: parent }, personne: choice(`Personne ${n}`) });

function memory() {
  let state = { elements: [], people: [], edges: [], operations: [], events: [], supports: [], intentions: [], serial: 100 };
  let tail = Promise.resolve(), pinCalls = 0;
  const repository = {
    async transaction(work) {
      const previous = tail;
      let release;
      tail = new Promise(resolve => { release = resolve; });
      await previous;
      const before = structuredClone(state);
      try { return await work(); } catch (e) { state = before; throw e; } finally { release(); }
    },
    initializationIntent: async operationId => structuredClone(state.intentions.find(i=>i.operation_id===operationId) ?? null),
    pendingInitializationIntent: async () => state.intentions.find(i=>!i.cloturee_at&&i.etat!=='TERMINEE'),
    insertInitializationIntent: async(operation_id,acteur_id,empreinte,commande)=>{const row={operation_id,acteur_id,empreinte,commande,version_commande:2,generation:0,etat:'EN_ATTENTE',created_at:'2026-11-30T08:00:00.000Z'};state.intentions.push(structuredClone(row));return row},
    changeInitializationIntent: async(row,change)=>{const current=state.intentions.find(i=>i.operation_id===row.operation_id);if(!current||current.generation!==row.generation)throw fault('EXECUTION_CADUQUE','Périmé');Object.assign(current,{etat:change.etat,code_echec:change.code_echec??null,resultat_id:change.resultat_id??null,generation:current.generation+1,...(change.cloturer?{cloturee_at:'2026-11-30T08:00:00.000Z'}:{})});return structuredClone(current)},
    operation: async id => state.operations.find(o => o.id === id),
    finish: async (id, acteur_id, action, empreinte, resultat) => state.operations.push({ id, acteur_id, action, empreinte, resultat }),
    event: async (ctx, action, element_id, avant, apres) => state.events.push({ operation_id: ctx.operationId, action, element_id, avant, apres, motif: ctx.reason }),
    element: async id => structuredClone(state.elements.find(e => e.id === id)),
    person: async id => state.people.find(p => p.id === id),
    associatedPerson: async personne_id => {
      const e = state.elements.find(e => e.personne_id === personne_id);
      return e ? { element_id: e.id } : null;
    },
    children: async id => state.elements.filter(e => e.parent_id === id),
    newElement: async e => { const id = uuid(++state.serial); state.elements.push({ ...e, id, personne_id: null }); return id; },
    newPerson: async (p, id_element) => { const id = uuid(++state.serial); state.people.push({ ...p, id, id_element }); return id; },
    associate: async (id, personId) => {
      if (state.elements.some(e => e.id !== id && e.personne_id === personId)) throw fault("ASSOCIATION", "Déjà associé.");
      state.elements.find(e => e.id === id).personne_id = personId;
    },
    unassociate: async id => { state.elements.find(e => e.id === id).personne_id = null; },
    detach: async id => {
      const pair = state.supports.filter(s => s.element === id || s.parentElement === id);
      state.supports = state.supports.filter(s => !pair.includes(s));
      for (const s of pair) state.edges = state.edges.filter(e => e.manual || e.parent !== s.parent || e.child !== s.child);
    },
    ensureFiliation: async (e, parent) => {
      assertFiliation(state.edges, parent.personne_id, e.personne_id);
      const created = !state.edges.some(x => x.parent === parent.personne_id && x.child === e.personne_id);
      if (created) {
        state.edges.push({ parent: parent.personne_id, child: e.personne_id });
      }
      state.supports.push({ element: e.id, parentElement: parent.id, parent: parent.personne_id, child: e.personne_id });
      return { created, parent_id: parent.personne_id, enfant_id: e.personne_id };
    },
    snapshot: async () => structuredClone({ elements: state.elements,
      candidates: state.people.map(p => ({ id: p.id, nom: p.nom, prenom: p.prenom })), edges: state.edges }),
    list: async () => ({ total: 0, items: [] }),
    frontier: async () => ({ children: [], spouses: [], expandable: [], next: null }),
    history: async () => state.events,
    familyTypes: async (root, ids) => state.elements.filter(e => ids.includes(e.personne_id) && (e.id === root || e.parent_id === root || state.elements.some(p => p.id === e.parent_id && p.parent_id === root))).map(e => ({personne_id:e.personne_id,type:e.type})),
    initializationOperations: async actorId => state.operations.filter(o => o.acteur_id===actorId && o.action==='INITIALISATION').map(o => ({operation_id:o.id,created_at:'2026-11-30T08:00:00.000Z'})),
    initializationOperation: async (actorId, id) => { const o=state.operations.find(o => o.id===id && o.acteur_id===actorId && o.action==='INITIALISATION'); return o ? {operation_id:o.id,resultat:o.resultat} : null; },
  };
  const service = createTetiaranaService({ repository, verifyPin: async ({ pin }) => {
    pinCalls++;
    if (pin !== "654321") throw Object.assign(new Error("Refus simulé"), { code: "SEC_PIN_DENIED" });
    return true;
  } });
  return { repository, service, get state() { return state; }, get pinCalls() { return pinCalls; } };
}

test("GEN-DEC-026 création des trois niveaux sans aucune filiation ni compte", async () => {
  const m = memory();
  const a = await m.service.create(admin, createInput(10));
  const b = await m.service.create(admin, createInput(11, "TARANAKA", a.element_id));
  const c = await m.service.create(admin, createInput(12, "SAMPANA", b.element_id));
  assert.deepEqual(m.state.edges, []);assert.equal(m.state.supports.length,0);assert(c.element_id);
  assert.equal(m.state.people.length, 3); assert.equal(m.pinCalls, 0);
  assert.equal(m.state.people[0].prenom, null);
});
test("GEN-DEC-026 parent non associé : association confirmée et seule classement indépendant", async () => {
  const m = memory(); m.state.elements.push({ id: uuid(20), type: "RAZAMBE", personne_id: null });
  const result=await m.service.create(admin, createInput(21, "TARANAKA", uuid(20)));
  assert.equal(result.filiation_differee,false);
  assert.equal(m.state.elements.length, 2); assert.equal(m.state.people.length, 1); assert.equal(m.state.operations.length, 1);
  assert.equal(m.state.elements[0].personne_id,null);assert.equal(m.state.edges.length,0);
});
test("réponse perdue : reprise identique et deux créations concurrentes ne créent qu’une personne", async () => {
  const m = memory(), input = createInput(22);
  const [a, b] = await Promise.all([m.service.create(admin, input), m.service.create(admin, input)]);
  assert.deepEqual(a, b); assert.equal(m.state.people.length, 1); assert.equal(m.state.operations.length, 1);
  assert.deepEqual(await m.service.create(admin, input), a);
  await assert.rejects(m.service.create(admin, { ...input, personne: choice("Autre identité") }), /déjà utilisé/);
});
test("personne existante sélectionnée : PIN obligatoire, id_element conservé", async () => {
  const m = memory(); m.state.people.push({ id: uuid(30), nom: "Existant", prenom: "Élie", id_element: uuid(99) });
  const input = { ...createInput(31), personne: { mode: "EXISTANTE", id: uuid(30), identite_confirmee: true } };
  await assert.rejects(m.service.create(admin, input), /Refus/);
  await assert.rejects(m.service.create(admin, { ...input, pin: "000000" }), /Refus/);
  await m.service.create(admin, { ...input, pin: "654321" });
  assert.equal(m.state.people.length, 1); assert.equal(m.state.people[0].id_element, uuid(99));
});
test("unicité d’association : pas de même personne pour deux éléments", async () => {
  const m = memory(); const a = await m.service.create(admin, createInput(32));
  await assert.rejects(m.service.create(admin, { ...createInput(33), pin: "654321", personne: { mode: "EXISTANTE", id: a.personne_id, identite_confirmee: true } }), /autre élément/);
  assert.equal(m.state.elements.length, 1);
});
test("cycle et troisième parent refusés, convergence de deux lignées acceptée", () => {
  const edges = [{ parent: "a", child: "c" }, { parent: "b", child: "c" }, { parent: "c", child: "d" }];
  assert.throws(() => assertFiliation(edges, "d", "a"), /cycle/);
  assert.throws(() => assertFiliation(edges, "x", "c"), /parents/);
  assert.doesNotThrow(() => assertFiliation(edges, "b", "c"));
});
test("ancienne filiation manuelle conservée au retrait, motif obligatoire, historique", async () => {
  const m = memory(); const a = await m.service.create(admin, createInput(40));
  const b = await m.service.create(admin, createInput(41, "TARANAKA", a.element_id));
  m.state.edges.push({parent:a.personne_id,child:b.personne_id,manual:true});
  await assert.rejects(m.service.remove(admin, b.element_id, { operation_id: uuid(42), pin: "654321" }), /Texte/);
  await m.service.remove(admin, b.element_id, { operation_id: uuid(43), pin: "654321", motif: "Association à revoir" });
  assert.equal(m.state.edges.length, 1); assert.equal(m.state.people.length, 2);
  assert.equal(m.state.events.at(-1).action, "ASSOCIATION_RETIREE");
});
test("modification d’association et rollback si filiation incompatible", async () => {
  const m = memory(); const a = await m.service.create(admin, createInput(50));
  const b = await m.service.create(admin, createInput(51, "TARANAKA", a.element_id));
  m.state.people.push({ id: uuid(52), nom: "Autre", prenom: null, id_element: null });
  const input = { operation_id: uuid(53), pin: "654321", personne_id: uuid(52), identite_confirmee: true };
  await assert.rejects(m.service.associate(admin, b.element_id, input), /motif/);
  await m.service.associate(admin, b.element_id, { ...input, motif: "Identité confirmée en personne" });
  assert.equal(m.state.edges.length,0);assert.equal(m.state.elements.find(e=>e.id===b.element_id).personne_id,uuid(52));
  const before = structuredClone(m.state);
  m.repository.event = async () => { throw fault("HISTORIQUE", "Conflit simulé"); };
  await assert.rejects(m.service.associate(admin, b.element_id, { ...input, operation_id: uuid(54), personne_id: b.personne_id, motif: "Correction" }), /Conflit/);
  assert.deepEqual(m.state, before);
});
test("simulation sans écriture, homonymie même exacte toujours exclue", async () => {
  const m = memory(); m.state.elements.push({ id: uuid(60), type: "RAZAMBE", nom: "Rabe", personne_id: null });
  m.state.people.push({ id: uuid(61), nom: "Rabe", prenom: null });
  const before = structuredClone(m.state);
  const result = await m.service.simulate(admin, { absences_confirmees: [uuid(60)] });
  assert.equal(result.plan[0].raison, "IDENTITE_AMBIGUE_A_VERIFIER"); assert.deepEqual(m.state, before);
});
test("noms composés/usage candidates associés à l’élément restent ambigus", () => {
  const s = { elements: [{ id: uuid(62), type: "RAZAMBE", nom: "Rabe Élie", personne_id: null }],
    candidates: [{ element_id: uuid(62), id: uuid(63), nom: "Rabe", prenom: "Élie" }], edges: [] };
  assert.equal(initializationPlan(s, [uuid(62)])[0].action, "EXCLURE");
});
test("identités historiques incomplètes : pas de prénom inventé et dépendances exclues", () => {
  const plan = initializationPlan({ elements: [{ id: uuid(64), type: "RAZAMBE", nom: " ", personne_id: null },
    { id: uuid(65), type: "TARANAKA", nom: "Enfant", parent_id: uuid(64), personne_id: null }], candidates: [], edges: [] });
  assert.equal(plan[0].raison, "NOM_MANQUANT"); assert.equal(plan[1].raison, "ABSENCE_PERSONNE_A_CONFIRMER");
});
test("initialisation : absences attestées, ordre des trois niveaux et reprise idempotente", async () => {
  const m = memory();
  m.state.elements.push({ id: uuid(70), type: "RAZAMBE", nom: "Ancêtre", personne_id: null },
    { id: uuid(71), type: "TARANAKA", nom: "Enfant", parent_id: uuid(70), personne_id: null },
    { id: uuid(72), type: "SAMPANA", nom: "Petit-enfant", parent_id: uuid(71), personne_id: null });
  const confirmed = [uuid(70), uuid(71), uuid(72)];
  const simulation = await m.service.simulate(admin, { absences_confirmees: confirmed });
  const input = { operation_id: uuid(73), pin: "654321", confirmation: "INITIALISER_TETIARANA",
    sauvegarde_reference: "copie-test-verifiee", sauvegarde_verifiee: true, empreinte: simulation.empreinte, absences_confirmees: confirmed };
  const attempts = await Promise.allSettled([m.service.initialize(admin, input), m.service.initialize(admin, input)]);
  const a = attempts.find(x=>x.status==='fulfilled').value, b = await m.service.initialize(admin, input);
  assert.deepEqual(a, b); assert.equal(m.state.people.length, 3); assert.equal(m.state.edges.length, 0);
  assert.equal(m.state.events.at(-1).action, "INITIALISATION");
});
test("simulation périmée ou sauvegarde non attestée : aucune écriture", async () => {
  const m = memory(); const simulation = await m.service.simulate(admin, {});
  const input = { operation_id: uuid(74), pin: "654321", confirmation: "INITIALISER_TETIARANA", empreinte: simulation.empreinte };
  await assert.rejects(m.service.initialize(admin, input), /Texte/);
  m.state.elements.push({ id: uuid(75), type: "RAZAMBE", nom: "Changement", personne_id: null });
  await assert.rejects(m.service.initialize(admin, { ...input, sauvegarde_reference: "test", sauvegarde_verifiee: true }), /données ont changé/);
  assert.equal(m.state.people.length, 0);
});
for (const role of ["MEMBRE", "BUREAU_ZANAKA_AMPIELEZANA", "ADMIN", "PASTEUR"]) {
  test(`consultation minimale autorisée : ${role}`, async () => {
    const m = memory(); await m.service.list(auth(role));
    m.state.elements.push({ id: uuid(80), type: "RAZAMBE", nom: "Vide", personne_id: null });
    const tree = await m.service.tree(auth(role), uuid(80));
    assert.equal(tree.etat, "SANS_ASSOCIATION"); assert.deepEqual(tree.personnes, []);
    if (!["ADMIN", "PASTEUR"].includes(role)) await assert.rejects(m.service.create(auth(role), createInput(81)), /interdit/);
  });
}
test("consultation anonyme et rôle inconnu refusés avant toute lecture", async () => {
  const m = memory(); await assert.rejects(m.service.list(null), /Authentification/);
  await assert.rejects(m.service.list(auth("VISITEUR")), /interdit/);
});
test("arbre : projection stricte, conjoints sans enfants implicites et continuations", async () => {
  const m = memory(); const a = await m.service.create(admin, createInput(82));
  m.repository.frontier = async () => ({ children: [{ id: uuid(83), nom: "Enfant", prenom: "Élie", photo: "SECRET", sexe: "SECRET" }],
    spouses: [{ source: a.personne_id, id: uuid(84), nom: "Conjoint", prenom: null, email: "SECRET" }], expandable: [uuid(83)], next: uuid(83) });
  const tree = await m.service.tree(auth("MEMBRE"), a.element_id);
  for (const p of tree.personnes) assert.deepEqual(Object.keys(p).sort(), ["id", "nom", "prenom", "type_familial"]);
  assert.equal(JSON.stringify(tree).includes("SECRET"), false);
  assert.deepEqual(tree.liens, [{ source: a.personne_id, cible: uuid(83), type: "ENFANT" }, { source: a.personne_id, cible: uuid(84), type: "CONJOINT" }]);
  assert.equal(tree.continuation.apres, uuid(83));
});

test("repository : transaction partagée, limites et verrouillage coordonné des anciens writers", async () => {
  const calls = [], db = { transaction: async work => work(), query: async (q, p) => { calls.push([q, p]); return { rows: [] }; } };
  const r = createTetiaranaRepository(db);
  await r.transaction(async () => {}, true);
  assert.ok(calls.some(([q]) => q.includes("LOCK TABLE element") && q.includes("relation_personne_justification")));
  calls.length = 0; await r.transaction(async () => {});
  assert.ok(calls[0][0].includes("READ ONLY"));
});
test("repository : génération AUTO par classement interdite avant toute requête", async () => {
  const calls = [], p = uuid(90), c = uuid(91);
  const db = { query: async (q, params) => {
    calls.push([q, params]);
    if (q.includes("SELECT id, code, id_inverse_defaut")) return { rows: [{ id: uuid(92), code: "PARENT", id_inverse_defaut: uuid(93) }, { id: uuid(93), code: "ENFANT", id_inverse_defaut: uuid(92) }] };
    if (q.includes("INSERT INTO relation_personne")) return { rows: [{ id: uuid(94), id_personne_source: c }, { id: uuid(95), id_personne_source: p }] };
    return { rows: [] };
  } };
  await assert.rejects(createTetiaranaRepository(db).ensureFiliation({ id: uuid(96), personne_id: c }, { id: uuid(97), personne_id: p }, { actorId: uuid(1), operationId: uuid(98) }),{code:"TETIARANA_CLASSIFICATION"});
  const inserts = calls.filter(([q]) => q.includes("INSERT INTO relation_personne"));
  assert.equal(inserts.length,0);assert.equal(calls.length,0);
  assert.equal(calls.some(([q]) => q.includes("tetiarana_justification")), false);
  assert.equal(calls.some(([q]) => q.includes("CONJOINT")), false);
});
test("repository : paire historique incomplète bloquée sans réparation silencieuse", async () => {
  const r = createTetiaranaRepository({ query: async q => ({ rows: q.includes("AS source") ? [{ source: uuid(91), code: "PARENT" }] : [] }) });
  await assert.rejects(r.ensureFiliation({ id: uuid(96), personne_id: uuid(91) }, { id: uuid(97), personne_id: uuid(90) }, {}), {code:"TETIARANA_CLASSIFICATION"});
});
test("raccordement central : avant migration inchangé ; preuve conservée sans propagation", async () => {
  let calls = 0;
  await preserveTetiaranaSeeds({ query: async () => { calls++; return { rows: [{ present: null }] }; } }, [], new Map(), [], {});
  assert.equal(calls, 1);
  const rows = [{ id_personne_source: "p", id_personne_cible: "c", code: "ENFANT", origine: "AUTO" }, { id_personne_source: "c", id_personne_cible: "p", code: "PARENT", origine: "AUTO" }];
  const expected = new Map();
  await preserveTetiaranaSeeds({ query: async q => ({ rows: q.includes("to_regclass") ? [{ present: "table" }] : [{ parent_id: "p", enfant_id: "c" }] }) }, ["p", "c"], expected, rows,
    { byCode: new Map([["PARENT", { id: "parent" }], ["ENFANT", { id: "enfant" }]]) });
  assert.equal(expected.size, 2); assert.deepEqual(expected.get("p:c").proofKeys, []);
});
test("raccordement central : suppression incompatible avec association active bloquée", async () => {
  await assert.rejects(preserveTetiaranaSeeds({ query: async q => ({ rows: q.includes("to_regclass") ? [{ present: "table" }] : [{ parent_id: "p", enfant_id: "c" }] }) }, ["p"], new Map(), [], {}), /dépend/);
});

async function request(role, method, path, headers = {}, service = {}) {
  const authenticate = (req, res, next) => {
    if (!role) return res.status(401).json({ success: false });
    req.auth = auth(role); next();
  };
  const router = createTetiaranaRouter({ authenticate, service });
  return new Promise((resolve, reject) => {
    const req = Readable.from([]);
    Object.assign(req, { method, url: path, originalUrl: path, headers,
      get: key => headers[key.toLowerCase()], is: () => headers["content-type"] === "application/json" });
    const res = { set() { return this; }, status(n) { this.statusCode = n; return this; }, json(body) { resolve({ status: this.statusCode ?? 200, body }); } };
    router.handle(req, res, error => error ? reject(error) : reject(new Error("No response")));
  });
}
test("routes : authentification et rôles appliqués avant les services", async () => {
  assert.equal((await request(null, "GET", "/razambe")).status, 401);
  assert.equal((await request("MEMBRE", "POST", "/admin/elements")).status, 403);
  assert.equal((await request("BUREAU_ZANAKA_AMPIELEZANA", "POST", "/admin/initialisation/confirmation")).status, 403);
  assert.equal((await request("MEMBRE", "GET", "/razambe", {}, { list: async () => [] })).status, 200);
});
test("routes : CSRF sans origine et requêtes intersites refusées ; origin explicite acceptée", async () => {
  const service = { create: async () => ({ ok: true }) };
  assert.equal((await request("ADMIN", "POST", "/admin/elements", {}, service)).status, 403);
  assert.equal((await request("ADMIN", "POST", "/admin/elements", { origin: "http://localhost:5173", "sec-fetch-site": "cross-site", "content-type": "application/json" }, service)).status, 403);
  assert.equal((await request("PASTEUR", "POST", "/admin/elements", { origin: "http://localhost:5173", "content-type": "application/json" }, service)).status, 200);
});
test("erreurs SQL/techniques : jamais de détails ni d’identités dans la réponse", async () => {
  const out = await request("MEMBRE", "GET", "/razambe", {}, { list: async () => { throw new Error("SECRET SQL password nom privé"); } });
  assert.equal(out.status, 503); assert.equal(JSON.stringify(out.body).includes("SECRET"), false);
});
test("migration : structure uniquement, tables privées, contraintes et aucune personne initialisée", async () => {
  const sql = await readFile(new URL("../../database/34_tetiarana_socle.sql", import.meta.url), "utf8");
  assert.match(sql, /personne_id uuid NOT NULL UNIQUE REFERENCES personne/);
  assert.match(sql, /DEFERRABLE INITIALLY DEFERRED/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL/);
  assert.doesNotMatch(sql, /INSERT\s+INTO\s+(personne|element|relation_personne)\b/i);
});
test("empreintes stables indépendantes de l’ordre des clés", () => {
  assert.equal(digest({ b: 1, a: 2 }), digest({ a: 2, b: 1 }));
});

test("infrastructure transactionnelle réelle avec client injecté : COMMIT/ROLLBACK sans PostgreSQL", async () => {
  const sql = [], client = { query: async q => { sql.push(q); return { rows: [] }; } };
  const repo = createTetiaranaRepository(database);
  await runWithDatabaseClient(client, () => repo.transaction(async () => 1, true));
  assert.equal(sql[0], "BEGIN"); assert.equal(sql.at(-1), "COMMIT");
  sql.length = 0;
  await assert.rejects(runWithDatabaseClient(client, () => repo.transaction(async () => { throw new Error("annulation"); }, true)), /annulation/);
  assert.equal(sql.at(-1), "ROLLBACK");
});
test("retrait repository : relation manuelle historique jamais supprimée", async () => {
  const calls = [];
  const r = createTetiaranaRepository({ query: async (q, p) => {
    calls.push([q, p]);
    if (q.startsWith("DELETE FROM tetiarana_justification")) return { rows: [{ parent_id: uuid(90), enfant_id: uuid(91) }] };
    return { rows: [] };
  } });
  await assert.rejects(r.detach(uuid(96), {}),{code:"TETIARANA_HISTORIQUE"});
  assert.equal(calls.some(([q]) => q.startsWith("DELETE FROM relation_personne")), false);
});
function detachRepository({ manual = false, justified = false, changed = false } = {}) {
  const calls = [], owned = { id: uuid(110), relation_parent_id: uuid(111), relation_enfant_id: uuid(112) };
  const query = async (q, p) => {
    calls.push([q, p]);
    if (q.startsWith("DELETE FROM tetiarana_justification")) return { rows: [{ parent_id: uuid(90), enfant_id: uuid(91) }] };
    if (q.startsWith("SELECT * FROM tetiarana_relation_generee")) return { rows: [owned] };
    if (q.includes("SELECT r.id,r.origine")) return { rows: [
      { id: uuid(111), id_personne_source: uuid(91), id_personne_cible: uuid(90), code: changed ? "CONJOINT" : "PARENT", origine: manual ? "MANUELLE" : "AUTO" },
      { id: uuid(112), id_personne_source: uuid(90), id_personne_cible: uuid(91), code: "ENFANT", origine: manual ? "MANUELLE" : "AUTO" }] };
    if (q.includes("FROM relation_personne_justification")) return { rows: justified ? [{ exists: true }] : [] };
    return { rows: [] };
  };
  return { repo: createTetiaranaRepository({ query }), calls };
}
test("retrait repository : aucune paire historique supprimée automatiquement", async () => {
  const { repo, calls } = detachRepository();
  await assert.rejects(repo.detach(uuid(96), { operationId: uuid(1), actorId: uuid(2), reason: "Correction" }),{code:"TETIARANA_HISTORIQUE"});
  const deleted = calls.filter(([q]) => q.startsWith("DELETE FROM relation_personne "));
  assert.equal(deleted.length,0);assert.equal(calls.length,0);
});
test("retrait repository : paire promue manuelle conservée", async () => {
  const { repo, calls } = detachRepository({ manual: true });
  await assert.rejects(repo.detach(uuid(96), { operationId: uuid(1), actorId: uuid(2) }),{code:"TETIARANA_HISTORIQUE"});
  assert.equal(calls.some(([q]) => q.startsWith("DELETE FROM relation_personne ")), false);
});
test("retrait repository : dépendance externe ou type modifié bloque sans suppression", async () => {
  for (const options of [{ justified: true }, { changed: true }]) {
    const { repo, calls } = detachRepository(options);
    await assert.rejects(repo.detach(uuid(96), {}), e => e.code === "TETIARANA_HISTORIQUE");
    assert.equal(calls.some(([q]) => q.startsWith("DELETE FROM relation_personne ")), false);
  }
});
test("frontière repository : requêtes groupées constantes pour cinquante enfants, conjoints isolés", async () => {
  const calls = [], children = Array.from({ length: 50 }, (_, n) => ({ id: uuid(200 + n), nom: "Descendant", prenom: null }));
  const repo = createTetiaranaRepository({ query: async (q, p) => {
    calls.push([q, p]);
    if (q.includes("WITH RECURSIVE")) return { rows: [{ allowed: true }] };
    if (q.includes("SELECT p.id,p.nom,p.prenom")) return { rows: children };
    if (q.includes("WITH couples")) return { rows: [{ source: uuid(200), id: uuid(300), nom: "Conjoint", prenom: null }] };
    return { rows: [] };
  } });
  const result = await repo.frontier(uuid(90), uuid(91), uuid(1), 50);
  assert.equal(calls.length, 4); assert.equal(result.children.length, 50); assert.equal(result.spouses.length, 1);
  assert.ok(calls[0][0].includes("UNION SELECT")); // UUID deduplication terminates cyclic graphs.
  assert.deepEqual(calls[2][1][0], [uuid(91), ...children.map(p => p.id)]);
});
test("frontière extérieure à la racine refusée sans récupérer de personnes", async () => {
  let queries = 0;
  const repo = createTetiaranaRepository({ query: async () => { queries++; return { rows: [] }; } });
  await assert.rejects(repo.frontier(uuid(90), uuid(91), uuid(1), 10), /n’appartient pas/);
  assert.equal(queries, 1);
});
test("plus de cinq générations : développement successif sans limite globale de profondeur", async () => {
  const m = memory(); const a = await m.service.create(admin, createInput(400));
  const chain = [a.personne_id, ...Array.from({ length: 12 }, (_, n) => uuid(500 + n))];
  for (let i = 1; i < chain.length; i++) m.state.people.push({ id: chain[i], nom: `Génération ${i}`, prenom: null });
  m.repository.frontier = async (_root, parent) => {
    const child = chain[chain.indexOf(parent) + 1];
    return { children: child ? [m.state.people.find(p => p.id === child)] : [], spouses: [], expandable: child ? [child] : [], next: null };
  };
  for (let i = 0; i < chain.length - 1; i++) {
    const result = await m.service.tree(auth("MEMBRE"), a.element_id, { parent_id: chain[i] });
    assert.deepEqual(result.liens[0], { source: chain[i], cible: chain[i + 1], type: "ENFANT" });
  }
});
test("simulation détecte les cycles entre associations déjà confirmées", () => {
  const s = { elements: [{ id: uuid(601), nom: "Racine", type: "RAZAMBE", personne_id: uuid(602) },
    { id: uuid(603), nom: "Enfant", type: "TARANAKA", parent_id: uuid(601), personne_id: uuid(604) }],
  candidates: [], edges: [{ parent: uuid(604), child: uuid(602) }] };
  assert.equal(initializationPlan(s)[1].raison,null);assert.throws(()=>assertFiliation(s.edges,uuid(602),uuid(604)),{code:"TETIARANA_CYCLE"});
});
test("PIN erroné : essai consommé hors transaction, aucune opération ni secret dans le journal", async () => {
  const m = memory(); m.state.elements.push({ id: uuid(700), type: "RAZAMBE", nom: "Ancêtre", personne_id: null });
  await assert.rejects(m.service.remove(admin, uuid(700), { operation_id: uuid(701), pin: "000000", motif: "Test" }), /Refus/);
  assert.equal(m.pinCalls, 1); assert.equal(m.state.events.length, 0); assert.equal(m.state.operations.length, 0);
});
test("initialisation sans absence attestée exclut au lieu de fabriquer une identité", async () => {
  const m = memory(); m.state.elements.push({ id: uuid(710), type: "RAZAMBE", nom: "Ancêtre", personne_id: null });
  const result = await m.service.simulate(admin, {});
  assert.equal(result.plan[0].raison, "ABSENCE_PERSONNE_A_CONFIRMER");
});
test("pagination et bornes invalides rejetées, sans lecture du repository", async () => {
  const m = memory();
  for (const q of [{ limit: "51" }, { page: "0" }, { q: "x".repeat(101) }, { page: ["1"] }]) {
    await assert.rejects(m.service.list(admin, q), e => e.status === 400);
  }
});
test("prénom absent ou vide accepté, sans valeur inventée", async () => {
  const m = memory(), input = createInput(720);
  input.personne.prenom = "";
  await m.service.create(admin, input);
  assert.equal(m.state.people[0].prenom, null);
});
test("attestation explicite de sauvegarde obligatoire avant initialisation", async () => {
  const m = memory(); const simulation = await m.service.simulate(admin, {});
  await assert.rejects(m.service.initialize(admin, { operation_id: uuid(730), pin: "654321",
    confirmation: "INITIALISER_TETIARANA", sauvegarde_reference: "référence seule insuffisante",
    empreinte: simulation.empreinte, sauvegarde_verifiee: false }), e => e.code === "TETIARANA_SAUVEGARDE");
  assert.equal(m.state.operations.length, 0);
});

// GEN-004A: all reads/writes below use fixtures and injected repositories only.
test("doublon ELEMENT_DUPLICATE : HTTP 409 et code stable sans message SQL", async () => {
  const out = await request("ADMIN", "POST", "/admin/elements", {origin:"http://localhost:5173", "content-type":"application/json"}, {create:async()=>{throw Object.assign(new Error("SECRET SQL"),{code:"ELEMENT_DUPLICATE"})}});
  assert.equal(out.status,409); assert.equal(out.body.code,"TETIARANA_ELEMENT_DUPLICATE"); assert.ok(!JSON.stringify(out).includes("SECRET"));
});
test("types familiaux du contexte : confirmé, absent et ambigu, sans déduction de profondeur", async () => {
  const m=memory(), root=await m.service.create(admin,createInput(300));
  m.repository.frontier=async()=>({children:[{id:uuid(301),nom:"Enfant"},{id:uuid(302),nom:"Autre"}],spouses:[],expandable:[],next:null});
  m.repository.familyTypes=async(element,ids)=>{assert.equal(element,root.element_id);assert.equal(ids.length,3);return [{personne_id:root.personne_id,type:"RAZAMBE"},{personne_id:uuid(301),type:"TARANAKA"},{personne_id:uuid(302),type:"TARANAKA"},{personne_id:uuid(302),type:"SAMPANA"}]};
  const result=await m.service.tree(auth("MEMBRE"),root.element_id);
  assert.equal(result.personnes[1].type_familial,"TARANAKA");assert.equal(result.personnes[2].type_familial,null);
  m.repository.familyTypes=async()=>[];
  assert.equal((await m.service.tree(auth("MEMBRE"),root.element_id)).personnes[1].type_familial,null);
});
test("types et historique : requêtes groupées sans coordonnées ni N+1, jointures gauches", async()=>{
  const calls=[];const r=createTetiaranaRepository({query:async(q,p)=>{calls.push([q,p]);return {rows:[]}}});
  await r.familyTypes(uuid(1),[uuid(2),uuid(3)]);assert.equal(calls.length,1);assert.doesNotMatch(calls[0][0],/rattachement_sup/);assert.deepEqual(calls[0][1],[[uuid(2),uuid(3)]]);assert.match(calls[0][0],/ANY/);
  calls.length=0;await r.history(uuid(1),'100',20);assert.equal(calls.length,1);assert.match(calls[0][0],/LEFT JOIN personne actor/);assert.match(calls[0][0],/'ACTUELLE'/);assert.doesNotMatch(calls[0][0],/email|telephone|adresse|photo/i);
});
function initRequest(sim,ids,op=400){return {operation_id:uuid(op),pin:"654321",confirmation:"INITIALISER_TETIARANA",sauvegarde_reference:"sauvegarde-fictive-verifiee",sauvegarde_verifiee:true,empreinte:sim.empreinte,absences_confirmees:ids}}
test("bilan exact : deux rangées réciproques = une filiation ; reprise même compteurs",async()=>{
 const m=memory();m.state.elements.push({id:uuid(401),nom:"Racine",type:"RAZAMBE",personne_id:null},{id:uuid(402),nom:"Enfant",type:"TARANAKA",parent_id:uuid(401),personne_id:null});
 const ids=[uuid(401),uuid(402)],sim=await m.service.simulate(admin,{absences_confirmees:ids});
 const input=initRequest(sim,ids);const attempts=await Promise.allSettled([m.service.initialize(admin,input),m.service.initialize(admin,input)]);const a=attempts.find(x=>x.status==='fulfilled').value,b=await m.service.initialize(admin,input);
 assert.deepEqual(a,b);assert.deepEqual(a.compteurs,{elements_traites:2,personnes_creees:2,associations_creees:2,filiations_creees:0,filiations_reutilisees:0,elements_exclus:0,echecs:0});
 const again=await m.service.simulate(admin,{});const c=await m.service.initialize(admin,initRequest(again,[],403));
 assert.equal(c.compteurs.filiations_creees,0);assert.equal(c.compteurs.filiations_reutilisees,0);assert.equal(c.compteurs.associations_creees,0);
});
test("rollback : aucune opération durable ni compteur réussi en cas de conflit tardif",async()=>{
 const m=memory();m.state.elements.push({id:uuid(410),nom:"Racine",type:"RAZAMBE",personne_id:null},{id:uuid(411),nom:"Enfant",type:"TARANAKA",parent_id:uuid(410),personne_id:null});
 const ids=[uuid(410),uuid(411)],sim=await m.service.simulate(admin,{absences_confirmees:ids});m.repository.event=async()=>{throw fault("HISTORIQUE","Conflit tardif")};
 await assert.rejects(m.service.initialize(admin,initRequest(sim,ids)),/Conflit/);assert.equal(m.state.people.length,0);assert.equal(m.state.operations.length,0);
 assert.equal((await m.service.initializationOperation(admin,uuid(400))).etat,"ECHOUEE");
});
test("récupération après reconnexion : seul l’acteur gestionnaire retrouve son résultat validé",async()=>{
 const m=memory(),sim=await m.service.simulate(admin,{}),input=initRequest(sim,[]);const expected=await m.service.initialize(admin,input);
 const reconnected=createTetiaranaService({repository:m.repository});assert.deepEqual((await reconnected.initializationOperation(admin,input.operation_id)).resultat,expected);
 assert.equal((await reconnected.initializationOperations(admin)).length,1);
 const other={compte:{id:uuid(499),role:"PASTEUR"}};assert.equal((await reconnected.initializationOperations(other)).length,0);assert.equal((await reconnected.initializationOperation(other,input.operation_id)).etat,"NON_CONFIRME");
 for(const role of ["MEMBRE","BUREAU_ZANAKA_AMPIELEZANA"]){await assert.rejects(m.service.initializationOperations(auth(role)),/interdit/);await assert.rejects(m.service.initializationOperation(auth(role),input.operation_id),/interdit/)}
});
test("opération absente : état non confirmé, jamais présentée comme échouée/interrompue ni relancée",async()=>{
 const m=memory();const result=await m.service.initializationOperation(admin,uuid(900));assert.deepEqual(result,{operation_id:uuid(900),etat:"NON_CONFIRME",resultat:null,actions:{reconcilier:false,reprendre:false,cloturer:false}});assert.equal(m.state.operations.length,0);
 assert.equal((await request("MEMBRE","GET","/admin/initialisation/operations")).status,403);
 assert.equal((await request(null,"GET","/admin/initialisation/operations")).status,401);
});
test("volumes : 1001 éléments, 5001 candidats, 20001 relations bloquent, aucune troncature",async()=>{
 for(const kind of ["elements","candidates","pairs","edges"]){
  const db={query:async q=>{let rows=[];
   if(q.includes("LIMIT 1001"))rows=kind==="elements"?Array.from({length:1001},()=>({id:uuid(1)})):[{id:uuid(1),personne_id:uuid(2)}];
   else if(q.includes("LIMIT 5001"))rows=kind==="candidates"?Array.from({length:5001},()=>({})):[];
   else if(q.includes("LIMIT 20001") && q.includes("AS source"))rows=kind==="pairs"?Array.from({length:20001},()=>({})):[];
   else if(q.includes("LIMIT 20001"))rows=kind==="edges"?Array.from({length:20001},()=>({})):[];
   return {rows};}};
  await assert.rejects(createTetiaranaRepository(db).snapshot(),e=>e.code==="TETIARANA_VOLUME",kind);
 }
 const m=memory();await assert.rejects(m.service.simulate(admin,{absences_confirmees:Array.from({length:51},(_,i)=>uuid(600+i))}),/50/);
});
test("anciennes routes : authentification réelle avant contrôleur, anonymes refusés hors réseau",async()=>{
 const {default:persons}=await import('../routes/personnes.routes.js');const {default:relations}=await import('../routes/relationsPersonne.routes.js');
 const {requireAuth}=await import('../middlewares/auth.middleware.js');
 for(const [router,paths] of [[persons,['/:id/profil','/:id/ascendants','/:id/descendants','/:id/fratrie','/:id/conjoints','/:id/famille','/:id/foyer']],[relations,['/','/:id','/personne/:id_personne']]]){
  for(const path of paths){const layer=router.stack.find(l=>l.route?.path===path&&l.route.methods.get);assert.equal(layer.route.stack[0].handle,requireAuth);
   let status,body;await layer.route.stack[0].handle({headers:{}},{status(n){status=n;return this},json(v){body=v}},()=>assert.fail('Anonyme passé'));assert.equal(status,401);assert.equal(body.success,false);
  }
 }
 // Non-genealogical public directory/identity routes retain the reader confidentiality contract.
 for(const path of ['/','/:id','/element/:id_element'])assert.notEqual(persons.stack.find(l=>l.route?.path===path&&l.route.methods.get).route.stack[0].handle,requireAuth);
});

test('protocole durable repository : verrou global avant verrous métier, génération contrôlée en SQL',async()=>{
 const calls=[];const db={transaction:async work=>work(),query:async(q,p)=>{calls.push(q);return {rows:q.includes('pg_try_advisory_xact_lock')?[{locked:true}]:q.startsWith('UPDATE tetiarana_intention')?[{operation_id:uuid(1),generation:2}]:[]}}};
 const r=createTetiaranaRepository(db);await r.transaction(async()=>{},true,true);
 assert.ok(calls.findIndex(q=>q.includes('pg_try_advisory_xact_lock'))<calls.findIndex(q=>q.includes('LOCK TABLE element')));
 assert.equal(calls.some(q=>q.includes('READ ONLY')),false);
 calls.length=0;await r.changeInitializationIntent({operation_id:uuid(1),generation:1},{etat:'EN_COURS'});assert.match(calls[0],/generation=\$2/);
});

// GEN-005F-01: isolated service tests; memory() serializes and restores snapshots on failure.
const attachInput = (n, extra = {}) => ({ operation_id: uuid(n), pin: '654321', personne: { nom: 'Nouvelle identité', prenom: 'Élie' }, identite_confirmee: true, personne_attendue_id: null, ...extra });
function unassociated(m, n = 800, type = 'RAZAMBE', parent = null) {
  m.state.elements.push({ id: uuid(n), type, nom: 'Élément existant', parent_id: parent, personne_id: null });
  return uuid(n);
}
test('GEN005F création et association : une personne, aucun nouvel élément, PIN unique et historique expurgé', async () => {
  const m = memory(), target = unassociated(m);
  const result = await m.service.createAndAssociate(admin, target, attachInput(801));
  assert.equal(m.state.elements.length, 1); assert.equal(m.state.people.length, 1); assert.equal(m.pinCalls, 1);
  assert.equal(m.state.elements[0].personne_id, result.personne_id);
  assert.deepEqual(result.personne, { id: result.personne_id, nom: 'Nouvelle identité', prenom: 'Élie' });
  assert.equal(m.state.events.at(-1).action, 'PERSONNE_CREEE_ASSOCIEE');
  assert.equal(m.state.operations[0].acteur_id, admin.compte.id);
  assert.equal(JSON.stringify(m.state).includes('654321'), false);
});
test('GEN005F les trois associations ne créent aucun lien généalogique', async () => {
  const m = memory(), root = unassociated(m);
  const r = await m.service.createAndAssociate(admin, root, attachInput(801));
  const child = unassociated(m, 802, 'TARANAKA', root);
  const c = await m.service.createAndAssociate(admin, child, attachInput(803));
  const grandchild = unassociated(m, 804, 'SAMPANA', child);
  const g = await m.service.createAndAssociate(admin, grandchild, attachInput(805));
  assert.equal(m.state.elements.length, 3);
  assert.deepEqual(m.state.edges,[]);assert(r.personne_id&&c.personne_id&&g.personne_id);
});
test('GEN005F homonymes conservés séparément, aucun rapprochement automatique', async () => {
  const m = memory(), target = unassociated(m);
  m.state.people.push({ id: uuid(799), nom: 'Nouvelle identité', prenom: 'Élie', id_element: null });
  const result = await m.service.createAndAssociate(admin, target, attachInput(801));
  assert.equal(m.state.people.length, 2); assert.notEqual(result.personne_id, uuid(799));
  assert.equal(m.state.people[0].id_element, null);
});
test('GEN005F échec de l’association ou de l’historique : rollback complet, aucune personne orpheline', async () => {
  for (const failAt of ['associate', 'event', 'finish']) {
    const m = memory(), target = unassociated(m), before = structuredClone(m.state);
    m.repository[failAt] = async () => { throw new Error('Simulated failure'); };
    await assert.rejects(m.service.createAndAssociate(admin, target, attachInput(801)), /Simulated failure/);
    assert.deepEqual(m.state, before);
  }
});
test('GEN-DEC-026 association administrative avec parent non associé : classement indépendant sans faux parent', async () => {
  const m = memory(), parent = unassociated(m), target = unassociated(m, 802, 'TARANAKA', parent);
  const child=await m.service.createAndAssociate(admin, target, attachInput(803));
  assert.equal(m.state.edges.length,0);assert.equal(m.state.elements.find(e=>e.id===parent).personne_id,null);
  const root=await m.service.createAndAssociate(admin,parent,attachInput(804));
  assert.deepEqual(m.state.edges,[]);assert(root.personne_id&&child.personne_id);
  await m.service.createAndAssociate(admin,parent,attachInput(804));
  assert.equal(m.state.edges.length,0);
});
test('GEN005F PIN absent/invalide et rôles interdits : aucune mutation', async () => {
  for (const pin of [undefined, '000000']) {
    const m = memory(), target = unassociated(m);
    await assert.rejects(m.service.createAndAssociate(admin, target, attachInput(801, { pin })));
    assert.equal(m.state.people.length, 0);
  }
  for (const who of [null, auth('MEMBRE'), auth('BUREAU_ZANAKA_AMPIELEZANA')]) {
    const m = memory(), target = unassociated(m);
    await assert.rejects(m.service.createAndAssociate(who, target, attachInput(801)), e => ['TETIARANA_AUTH','TETIARANA_FORBIDDEN'].includes(e.code));
    assert.equal(m.pinCalls, 0); assert.equal(m.state.people.length, 0);
  }
  const m = memory(), target = unassociated(m);
  await m.service.createAndAssociate(auth('PASTEUR'), target, attachInput(801));
  assert.equal(m.state.people.length, 1);
});
test('GEN005F identité confirmée, association attendue et données minimales exigées', async () => {
  for (const extra of [{ identite_confirmee: false }, { personne_attendue_id: undefined }, { personne: { nom: '' } }, { personne: { nom: 'Nom', email: 'interdit@example.invalid' } }]) {
    const m = memory(), target = unassociated(m);
    await assert.rejects(m.service.createAndAssociate(admin, target, attachInput(801, extra)));
    assert.equal(m.state.people.length, 0);
  }
});
test('GEN005F remplacement : motif obligatoire, état obsolète refusé avant création', async () => {
  const m = memory(), first = await m.service.create(admin, createInput(810));
  const before = structuredClone(m.state);
  await assert.rejects(m.service.createAndAssociate(admin, first.element_id, attachInput(811)), e => e.code === 'TETIARANA_ASSOCIATION_MODIFIEE');
  await assert.rejects(m.service.createAndAssociate(admin, first.element_id, attachInput(811, { personne_attendue_id: first.personne_id })), e => e.code === 'TETIARANA_MOTIF');
  assert.deepEqual(m.state, before);
  const result = await m.service.createAndAssociate(admin, first.element_id, attachInput(811, { personne_attendue_id: first.personne_id, motif: 'Identité vérifiée' }));
  assert.notEqual(result.personne_id, first.personne_id); assert.equal(m.state.people.length, 2);
  assert.ok(m.state.events.some(e => e.action === 'ASSOCIATION_MODIFIEE' && e.avant.personne_id === first.personne_id));
});
test('GEN005F soumissions répétées/concurrentes de même clé : résultat idempotent', async () => {
  const m = memory(), target = unassociated(m), input = attachInput(801);
  const results = await Promise.all([m.service.createAndAssociate(admin, target, input), m.service.createAndAssociate(admin, target, input)]);
  assert.deepEqual(results[0], results[1]); assert.equal(m.state.people.length, 1); assert.equal(m.state.operations.length, 1);
  await assert.rejects(m.service.createAndAssociate(admin, target, { ...input, personne: { nom: 'Autre' } }), e => e.code === 'TETIARANA_IDEMPOTENCE');
});
test('GEN005F deux clés concurrentes pour une association vide : la seconde devient obsolète', async () => {
  const m = memory(), target = unassociated(m);
  const results = await Promise.allSettled([m.service.createAndAssociate(admin, target, attachInput(801)), m.service.createAndAssociate(admin, target, attachInput(802))]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.code, 'TETIARANA_ASSOCIATION_MODIFIEE');
  assert.equal(m.state.people.length, 1); assert.equal(m.state.operations.length, 1);
});

test('03B PERSONNES : trois niveaux, rôles autorisés, identités minimales et aucune confirmation PIN fictive',async()=>{
 for(const role of ['MEMBRE','ADMIN','PASTEUR']){
  const m=memory();let pins=0;
  const create=createIntegratedFamilyService({repository:m.repository,verifyPin:async()=>{pins++;return true}});
  const root=await create(auth(role),{operation_id:uuid(901),element:{type:'RAZAMBE',nom:'Racine Élie',parent_id:null}});
  const child=await create(auth(role),{operation_id:uuid(902),element:{type:'TARANAKA',nom:'Enfant Élie',parent_id:root.element_id}});
  await create(auth(role),{operation_id:uuid(903),element:{type:'SAMPANA',nom:'Enfant Élie',parent_id:child.element_id}});
  assert.equal(m.state.elements.length,3);assert.equal(m.state.people.length,3);assert.equal(m.state.edges.length,0);assert.equal(pins,0);
  assert(m.state.people.every(p=>p.prenom===null));assert(m.state.elements.every(e=>e.personne_id));
  assert(m.state.events.filter(e=>e.action==='ELEMENT_CREE').every(e=>e.apres.contexte==='PERSONNES'));
 }
});
test('03B PERSONNES : refus anonyme/BUREAU, protections de la fiche existante et id_element conservé',async()=>{
 for(const role of [null,'BUREAU_ZANAKA_AMPIELEZANA']){
  const m=memory(), create=createIntegratedFamilyService({repository:m.repository});
  await assert.rejects(create(role?auth(role):null,{operation_id:uuid(901),element:{type:'RAZAMBE',nom:'X'}}));
  assert.equal(m.state.people.length,0);
 }
 const m=memory();m.state.people.push({id:uuid(950),nom:'Ma fiche',prenom:null,id_element:uuid(999)});
 let rights=0,pins=0;
 const create=createIntegratedFamilyService({repository:m.repository,verifyPin:async({pin})=>{pins++;return pin==='654321'},assertManage:async(person,who)=>{rights++;assert.equal(person,uuid(950));assert.equal(who.compte.role,'ADMIN')}});
 const input={operation_id:uuid(902),element:{type:'RAZAMBE',nom:'Moi'},representant:{mode:'EXISTANTE',id:uuid(950),identite_confirmee:true}};
 await assert.rejects(create(auth('MEMBRE'),input),{code:'TETIARANA_FORBIDDEN'});
 await assert.rejects(create(admin,{...input,representant:{...input.representant,identite_confirmee:false}}),{code:'TETIARANA_IDENTITE'});
 await assert.rejects(create(admin,input),{code:'TETIARANA_PIN'});
 const result=await create(admin,{...input,pin:'654321'});
 assert.equal(result.personne_id,uuid(950));assert.equal(m.state.people.length,1);assert.equal(m.state.people[0].id_element,uuid(999));assert.equal(rights,2);assert.equal(pins,2);
 assert(!JSON.stringify(m.state).includes('654321'));
});
test('03B PERSONNES : même commande concurrente et reprise identiques, contenu différent et doublon refusés',async()=>{
 const m=memory(),original=m.repository.newElement;
 m.repository.newElement=async e=>{if(m.state.elements.some(x=>x.type===e.type&&x.parent_id===e.parent_id&&x.nom.toLowerCase()===e.nom.toLowerCase()))throw Object.assign(new Error('Doublon'),{code:'ELEMENT_DUPLICATE'});return original(e)};
 const create=createIntegratedFamilyService({repository:m.repository});
 const input={operation_id:uuid(910),element:{type:'RAZAMBE',nom:'Même nom',parent_id:null}};
 const results=await Promise.all([create(auth('MEMBRE'),input),create(auth('MEMBRE'),input)]);
 assert.deepEqual(results[0],results[1]);assert.equal(m.state.people.length,1);
 await assert.rejects(create(auth('MEMBRE'),{...input,element:{...input.element,nom:'Autre'}}),{code:'TETIARANA_IDEMPOTENCE'});
 await assert.rejects(create(admin,{...input,operation_id:uuid(911)}),{code:'ELEMENT_DUPLICATE'});
 assert.equal(m.state.people.length,1);assert.equal(m.state.operations.length,1);
});
test('03B service commun : un seul UUID explicite, homonymie sans fusion, transaction exclusivement possédée par appelant',async()=>{
 const m=memory();m.state.people.push({id:uuid(960),nom:'Nom partagé',prenom:null,id_element:null});
 const ctx={actorId:uuid(1),operationId:uuid(912),auth:admin,scope:'INSCRIPTION',requestId:uuid(999)};
 m.repository.transaction=()=>assert.fail('aucune transaction imbriquée');
 const self=await createFamilyInTransaction(m.repository,{type:'RAZAMBE',nom:'Nom différent'},ctx,{personId:uuid(960),personIsNew:true});
 assert.equal(self.personne_id,uuid(960));assert.equal(m.state.people.length,1);
 await createFamilyInTransaction(m.repository,{type:'RAZAMBE',nom:'Nom partagé'},ctx);
 assert.equal(m.state.people.length,2);assert.notEqual(m.state.elements[0].personne_id,m.state.elements[1].personne_id);
 assert(m.state.events.every(e=>e.operation_id===ctx.operationId));
});
test('03B création intégrée : erreurs à chaque écriture annulent tout, hiérarchie invalide ne crée rien',async()=>{
 for(const failAt of ['newElement','newPerson','associate','event','finish']){
  const m=memory(),before=structuredClone(m.state);m.repository[failAt]=async()=>{throw Error('Injected failure')};
  const create=createIntegratedFamilyService({repository:m.repository});
  await assert.rejects(create(auth('MEMBRE'),{operation_id:uuid(920),element:{type:'RAZAMBE',nom:'Test'}}),/Injected failure/);
  assert.deepEqual(m.state,before);
 }
 const m=memory(),create=createIntegratedFamilyService({repository:m.repository});
 await assert.rejects(create(admin,{operation_id:uuid(921),element:{type:'SAMPANA',nom:'Test',parent_id:null}}),{code:'TETIARANA_HIERARCHIE'});
 assert.equal(m.state.people.length,0);
});
test('03B parent non associé : aucune régularisation historique et aucune filiation après association ultérieure',async()=>{
 const m=memory(),root=unassociated(m,970);
 const create=createIntegratedFamilyService({repository:m.repository});
 const child=await create(auth('MEMBRE'),{operation_id:uuid(922),element:{type:'TARANAKA',nom:'Enfant',parent_id:root}});
 assert.equal(child.filiation_differee,false);assert.equal(m.state.people.length,1);assert.equal(m.state.edges.length,0);
 const input=attachInput(923);
 const parent=await m.service.createAndAssociate(admin,root,input);
 assert.deepEqual(m.state.edges,[]);assert(parent.personne_id&&child.personne_id);
 await m.service.createAndAssociate(admin,root,input);assert.equal(m.state.edges.length,0);
});


test('GEN-DEC-026 arbre associé TARANAKA ou SAMPANA autorisé sans changer de génération',async()=>{const m=memory(),root=await m.service.create(admin,createInput(981)),child=await m.service.create(admin,createInput(982,'TARANAKA',root.element_id)),branch=await m.service.create(admin,createInput(983,'SAMPANA',child.element_id));for(const e of [child,branch]){const tree=await m.service.tree(auth('MEMBRE'),e.element_id);assert.equal(tree.racine.id,e.personne_id);assert.deepEqual(tree.liens,[])}assert.equal(m.state.edges.length,0)});
