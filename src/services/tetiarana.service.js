import { createFamilyInTransaction } from "./familyElementCreation.service.js";
import { createDurableInitialization } from "./tetiaranaInitialization.js";
import { verifyPersonalPin } from "./securityPin.service.js";
import { createTetiaranaRepository } from "./tetiarana.repository.js";
import { actor, digest, fault, FAMILY_TYPES, id, identity, initializationPlan, integer, text } from "./tetiarana.policy.js";

function only(value, keys) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(k => !keys.includes(k))) {
    throw fault("INVALID", "Champs de la requête invalides.", 400);
  }
  return value;
}
function personChoice(value) {
  only(value, ["mode", "id", "nom", "prenom", "identite_confirmee"]);
  if (value.mode === "CREER") {
    if (value.id || value.identite_confirmee !== undefined) throw fault("INVALID", "Choix de personne incompatible.", 400);
    return { mode: "CREER", nom: text(value.nom, 100, true), prenom: text(value.prenom, 100) };
  }
  if (value.mode !== "EXISTANTE" || value.identite_confirmee !== true || value.nom !== undefined || value.prenom !== undefined) {
    throw fault("IDENTITE", "Sélection et confirmation explicites de l’identité requises.", 400);
  }
  return { mode: "EXISTANTE", id: id(value.id), identite_confirmee: true };
}

export function createTetiaranaService({ repository = createTetiaranaRepository(), verifyPin = verifyPersonalPin, now = Date.now } = {}) {
  const r = repository;
  async function write(auth, action, input, payload, pinRequired, work) {
    const actorId = actor(auth, true), operationId = id(input.operation_id);
    if (pinRequired) {
      // Independent SEC-PIN transaction: refusals/attempt counters survive business rollback.
      const valid = await verifyPin({ actor: auth.compte, pin: input.pin,
        context: { action: `TETIARANA_${action}`, operationId } });
      if (valid !== true) throw fault("PIN", "Vérification du PIN refusée.", 403);
    }
    const hash = digest({ action, payload });
    return r.transaction(async () => {
      if (r.assertNoInitializationIntent) await r.assertNoInitializationIntent(operationId);
      const old = await r.operation(operationId);
      if (old) {
        if (old.acteur_id !== actorId || old.action !== action || old.empreinte !== hash) {
          throw fault("IDEMPOTENCE", "Identifiant d’opération déjà utilisé pour une autre demande.");
        }
        return old.resultat;
      }
      const ctx = { actorId, operationId, reason: payload.motif ?? null, auth };
      const result = { operation_id: operationId, ...await work(ctx) };
      await r.finish(operationId, actorId, action, hash, result);
      return result;
    }, true, true);
  }
  async function familyElement(elementId) {
    const e = await r.element(elementId);
    if (!e || !FAMILY_TYPES.includes(e.type)) throw fault("NOT_FOUND", "Élément familial introuvable.", 404);
    return e;
  }
  async function selectedPerson(choice, elementId, ctx) {
    if (choice.mode === "CREER") return r.newPerson(choice, elementId, ctx);
    const p = await r.person(choice.id);
    if (!p) throw fault("NOT_FOUND", "Personne sélectionnée introuvable.", 404);
    const used = await r.associatedPerson(choice.id);
    if (used && used.element_id !== elementId) throw fault("ASSOCIATION", "Cette personne représente déjà un autre élément familial.");
    // An existing person's id_element is deliberately left unchanged.
    return p.id;
  }
  async function connect(element, ctx) {
    // GEN-DEC-026: validate the community hierarchy only; never generate genealogy.
    if (element.type === 'RAZAMBE') {
      if (element.parent_id) throw fault('HIERARCHIE','Un RAZAMBE ne peut pas avoir de parent familial.');
    } else {
      const parent = element.parent_id ? await familyElement(element.parent_id) : null;
      if (!parent || parent.type !== (element.type === 'TARANAKA' ? 'RAZAMBE' : 'TARANAKA')) throw fault('PARENT','Parent familial incompatible.');
    }
  }
  async function replace(element, personId, ctx, origin) {
    if (element.personne_id === personId) {
      await r.event(ctx, "ASSOCIATION_INCHANGEE", element.id, { personne_id: personId }, { personne_id: personId });
      return;
    }
    // Historical relationships and their evidence are retained for separate review.
    await r.unassociate(element.id);
    if (personId) {
      await r.associate(element.id, personId, origin, ctx);
      await connect({ ...element, personne_id: personId }, ctx);
      // Descendants directly attached to this element must agree with its new identity.
      const children = await r.children(element.id);
      for (const child of children.filter(c => c.personne_id)) await connect(child, ctx);
    }
    await r.event(ctx, personId ? element.personne_id ? "ASSOCIATION_MODIFIEE" : "ASSOCIATION_CREEE" : "ASSOCIATION_RETIREE",
      element.id, { personne_id: element.personne_id }, { personne_id: personId });
  }
  async function preview(confirmed) {
    const snapshot = await r.snapshot();
    const plan = initializationPlan(snapshot, confirmed);
    return { empreinte: digest({ snapshot, confirmed }), plan };
  }
  function confirmations(input) {
    if (!Array.isArray(input) || input.length > 50) throw fault("INVALID", "Au maximum 50 absences de personne peuvent être confirmées par lot.", 400);
    return input.map(id).sort();
  }
  function validateInitializationCommand(command, version) {
    if (version !== 2) throw fault("INVALID", "Version de commande non prise en charge.", 400);
    only(command, ["empreinte", "absences_confirmees", "sauvegarde_reference"]);
    if (typeof command.empreinte !== "string" || !/^[a-f0-9]{64}$/.test(command.empreinte)) throw fault("INVALID", "Empreinte invalide.", 400);
    return { empreinte: command.empreinte, absences_confirmees: confirmations(command.absences_confirmees), sauvegarde_reference: text(command.sauvegarde_reference, 255, true) };
  }
  async function applyInitialization(ctx, payload) {
        const simulation = await preview(payload.absences_confirmees);
        if (simulation.empreinte !== payload.empreinte) throw fault("SIMULATION_PERIMEE", "Les données ont changé. Relancez la simulation.");
        const filiations = new Map();
        const compteurs = { elements_traites: 0, personnes_creees: 0, associations_creees: 0, filiations_creees: 0, filiations_reutilisees: 0, elements_exclus: 0, echecs: 0 };
        const operations = [], excluded = simulation.plan.filter(e => e.action === "EXCLURE");
        const started = now();
        for (const entry of simulation.plan.filter(e => e.action !== "EXCLURE")) {
          if (now() - started > 20000) throw fault("DUREE", "Lot trop long : annulation complète, réduisez le lot.");
          const e = await familyElement(entry.element_id);
          if (entry.action === "CREER") {
            const personId = await r.newPerson({ nom: e.nom, prenom: null }, e.id, ctx);
            await r.associate(e.id, personId, "INITIALISATION", ctx);
            e.personne_id = personId;
            compteurs.personnes_creees++; compteurs.associations_creees++;
            await r.event(ctx, "PERSONNE_HISTORIQUE_CREEE", e.id, null, { personne_id: personId });
          }
          const pair = await connect(e, ctx);
          if (pair) {
            const key = `${pair.parent_id}:${pair.enfant_id}`;
            filiations.set(key, (filiations.get(key) ?? false) || pair.created);
          }
          compteurs.elements_traites++;
          operations.push({ element_id: e.id, personne_id: e.personne_id, action: entry.action });
        }
        compteurs.elements_exclus = excluded.length;
        compteurs.filiations_creees = [...filiations.values()].filter(Boolean).length;
        compteurs.filiations_reutilisees = filiations.size - compteurs.filiations_creees;
        await r.event(ctx, "INITIALISATION", null, null, { sauvegarde_reference: payload.sauvegarde_reference, operations, exclus: excluded.map(e => ({ element_id: e.element_id, raison: e.raison })) });
        return { compteurs, operations, exclus: excluded.map(e => ({ element_id: e.element_id, raison: e.raison })) };
  }
  const durable = createDurableInitialization({ repository: r, verifyPin, work: applyInitialization, validateCommand: validateInitializationCommand });
  return {
    async create(auth, input) {
      actor(auth, true);
      only(input, ["operation_id", "pin", "element", "personne"]);
      only(input.element, ["type", "nom", "parent_id"]);
      const element = { type: input.element.type, nom: text(input.element.nom, 100, true),
        parent_id: input.element.parent_id ? id(input.element.parent_id) : null };
      if (!FAMILY_TYPES.includes(element.type)) throw fault("INVALID", "Type familial invalide.", 400);
      const choice = personChoice(input.personne);
      return write(auth, "CREATION", input, { element, personne: choice }, choice.mode === "EXISTANTE", async ctx => {
        if (choice.mode === "EXISTANTE") await selectedPerson(choice, "", ctx);
        return createFamilyInTransaction(r, element, ctx, choice.mode === "CREER" ? { personData: choice } : { personId: choice.id });
      });
    },
    async associate(auth, elementId, input) {
      actor(auth, true); elementId = id(elementId);
      only(input, ["operation_id", "pin", "personne_id", "identite_confirmee", "motif"]);
      const personId = id(input.personne_id);
      if (input.identite_confirmee !== true) throw fault("IDENTITE", "Identité à confirmer explicitement.", 400);
      const reason = input.motif == null ? null : text(input.motif, 1000, true);
      return write(auth, "ASSOCIATION", input, { element_id: elementId, personne_id: personId, motif: reason }, true, async ctx => {
        const e = await familyElement(elementId);
        if (e.personne_id && e.personne_id !== personId && !reason) throw fault("MOTIF", "Un motif est obligatoire pour modifier une association.", 400);
        await selectedPerson({ mode: "EXISTANTE", id: personId }, elementId, ctx);
        await replace(e, personId, ctx, "SELECTION");
        return { element_id: elementId, personne_id: personId };
      });
    },
    async createAndAssociate(auth, elementId, input) {
      actor(auth, true); elementId = id(elementId);
      only(input, ["operation_id", "pin", "personne", "personne_attendue_id", "identite_confirmee", "motif"]);
      only(input.personne, ["nom", "prenom"]);
      const choice = personChoice({ ...input.personne, mode: "CREER" });
      if (input.identite_confirmee !== true) throw fault("IDENTITE", "Identité à confirmer explicitement.", 400);
      if (input.personne_attendue_id === undefined) throw fault("INVALID", "Association attendue requise.", 400);
      const expected = input.personne_attendue_id === null ? null : id(input.personne_attendue_id);
      const reason = input.motif == null ? null : text(input.motif, 1000, true);
      return write(auth, "CREATION_ASSOCIATION", input, { element_id: elementId, personne: choice,
        personne_attendue_id: expected, motif: reason }, true, async ctx => {
        const e = await familyElement(elementId);
        if ((e.personne_id ?? null) !== expected) throw fault("ASSOCIATION_MODIFIEE", "L’association a changé. Actualisez avant de continuer.");
        if (e.personne_id && !reason) throw fault("MOTIF", "Un motif est obligatoire pour modifier une association.", 400);
        const personId = await selectedPerson(choice, elementId, ctx);
        await replace(e, personId, ctx, "CREATION");
        await r.event(ctx, "PERSONNE_CREEE_ASSOCIEE", elementId, null, { personne_id: personId });
        return { element_id: elementId, personne_id: personId, personne: { id: personId, nom: choice.nom, prenom: choice.prenom } };
      });
    },
    async remove(auth, elementId, input) {
      actor(auth, true); elementId = id(elementId);
      only(input, ["operation_id", "pin", "motif"]);
      const reason = text(input.motif, 1000, true);
      return write(auth, "RETRAIT", input, { element_id: elementId, motif: reason }, true, async ctx => {
        await replace(await familyElement(elementId), null, ctx, "SELECTION");
        return { element_id: elementId, personne_id: null };
      });
    },
    async simulate(auth, input) {
      actor(auth, true);
      only(input, ["absences_confirmees"]);
      const confirmed = confirmations(input.absences_confirmees ?? []);
      return r.transaction(() => preview(confirmed));
    },
    async initialize(auth, input) {
      actor(auth, true);
      only(input, ["operation_id", "pin", "confirmation", "sauvegarde_reference", "sauvegarde_verifiee", "empreinte", "absences_confirmees"]);
      if (input.confirmation !== "INITIALISER_TETIARANA") throw fault("CONFIRMATION", "Confirmation explicite requise.", 400);
      const backup = text(input.sauvegarde_reference, 255, true);
      if (input.sauvegarde_verifiee !== true) throw fault("SAUVEGARDE", "Attestation explicite d’une sauvegarde vérifiée requise.", 400);
      if (typeof input.empreinte !== "string" || !/^[a-f0-9]{64}$/.test(input.empreinte)) throw fault("INVALID", "Empreinte de simulation invalide.", 400);
      const confirmed = confirmations(input.absences_confirmees ?? []);
      return durable.start(auth, input, { empreinte: input.empreinte, absences_confirmees: confirmed,
        sauvegarde_reference: backup });
    },
    async list(auth, query = {}) {
      actor(auth);
      const page = integer(query.page, 1, 100000), limit = integer(query.limit, 20, 50);
      const search = query.q === undefined || query.q === "" ? "" : text(query.q, 100, true);
      return r.transaction(async () => { await r.reader?.(auth); return { ...await r.list(search, page, limit), page, limit }; });
    },
    async tree(auth, elementId, query = {}) {
      actor(auth); elementId = id(elementId);
      const limit = integer(query.limit, 20, 50);
      const after = query.apres ? id(query.apres) : "00000000-0000-0000-0000-000000000000";
      return r.transaction(async () => {
        await r.reader?.(auth);
        const e = await familyElement(elementId);
        if (!e.personne_id) return { element_id: e.id, etat: "SANS_ASSOCIATION", racine: null, personnes: [], liens: [], developpables: [], continuation: null };
        const root = await r.person(e.personne_id);
        if (r.visible && !await r.visible(root.id)) throw fault('NOT_FOUND','Racine indisponible.',404);
        const parentId = query.parent_id ? id(query.parent_id) : root.id;
        const data = await r.frontier(root.id, parentId, after, limit);
        const parent = parentId === root.id ? root : await r.person(parentId);
        if (!parent) throw fault("NOT_FOUND", "Personne introuvable.", 404);
        const people = new Map([[root.id, identity(root)], [parent.id, identity(parent)], ...data.children.map(p => [p.id, identity(p)]), ...data.spouses.map(p => [p.id, identity(p)])]);
        const types = await r.familyTypes(e.id, [...people.keys()]);
        const confirmedType = personId => {
          if(personId===root.id)return e.type;
          const matches = types.filter(t => t.personne_id === personId);
          return matches.length === 1 ? matches[0].type : null;
        };
        for (const [key, person] of people) people.set(key, { ...person, type_familial: confirmedType(key) });
        const links = data.children.map(p => ({ source: parentId, cible: p.id, type: "ENFANT", ...(p.a_examiner?{a_examiner:true}:{}) }));
        for (const p of data.spouses) links.push({ source: p.source, cible: p.id, type: "CONJOINT" });
        return { element_id: e.id, etat: "ASSOCIE", racine: people.get(root.id), personnes: [...people.values()], liens: links,
          developpables: data.expandable, continuation: data.next ? { parent_id: parentId, apres: data.next } : null };
      });
    },
    async initializationOperations(auth, query = {}) {
      const actorId = actor(auth, true);
      let before = null;
      if (query.avant_date || query.avant_id) {
        if (typeof query.avant_date !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3,6}Z$/.test(query.avant_date) || !Number.isFinite(Date.parse(query.avant_date))) throw fault("INVALID", "Curseur invalide.", 400);
        before = { date: query.avant_date, id: id(query.avant_id) };
      }
      const limit = integer(query.limit, 20, 50);
      return r.transaction(async () => await r.initializationOperations(actorId, before, limit));
    },
    initializationOperation: (auth, operationId) => durable.get(auth, operationId),
    reconcileInitialization: (auth, operationId) => durable.reconcile(auth, operationId),
    resumeInitialization(auth, operationId, input) {
      only(input, ["pin", "confirmation", "sauvegarde_verifiee"]);
      return durable.resume(auth, operationId, input);
    },
    closeInitialization(auth, operationId, input) {
      only(input, ["pin", "confirmation", "abandon_confirme"]);
      return durable.close(auth, operationId, input);
    },
    async history(auth, elementId, query = {}) {
      actor(auth, true); elementId = id(elementId);
      const after = query.avant ?? "9223372036854775807";
      if (typeof after !== "string" || !/^[1-9][0-9]{0,18}$/.test(after) || BigInt(after) > 9223372036854775807n) throw fault("INVALID", "Curseur invalide.", 400);
      return r.transaction(() => r.history(elementId, after, integer(query.limit, 20, 50)));
    },
  };
}
