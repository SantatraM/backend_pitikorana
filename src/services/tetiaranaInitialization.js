import { actor, digest, fault, id } from "./tetiarana.policy.js";

const resumable = new Set(["EN_ATTENTE", "INTERROMPUE", "ECHOUEE"]);
const same = (row, actorId, hash) => row.acteur_id === actorId && row.empreinte === hash;
const unknown = operationId => ({ operation_id: operationId, etat: "NON_CONFIRME", resultat: null, actions: { reconcilier: false, reprendre: false, cloturer: false } });

// No timers or JavaScript locks: every transition/execution is fenced by a PostgreSQL
// transaction-scoped global advisory lock, then a monotone generation checked in SQL.
export function createDurableInitialization({ repository: r, verifyPin, work, validateCommand }) {
  const coordinated = (fn, business = false) => r.transaction(fn, business, true);
  async function pin(auth, input, operationId) {
    if (await verifyPin({ actor: auth.compte, pin: input.pin, context: { action: "TETIARANA_INITIALISATION", operationId } }) !== true) throw fault("PIN", "Vérification du PIN refusée.", 403);
  }
  function resultMatches(result, intention) {
    if (result && (result.action !== "INITIALISATION" || !same(result, intention.acteur_id, intention.empreinte))) throw fault("IDEMPOTENCE", "Référence d’opération incompatible.");
  }
  function present(row, result = null) {
    if (!row) return null;
    const eligible = row.version_commande === 2 && !row.cloturee_at && resumable.has(row.etat);
    // EN_COURS is a durable reservation, NOT evidence that its executor is still alive.
    return { operation_id: row.operation_id, created_at: row.created_at, updated_at: row.updated_at,
      etat: result ? "TERMINEE" : ["EN_COURS", "TERMINEE"].includes(row.etat) ? "NON_CONFIRME" : row.etat,
      cloturee: Boolean(row.cloturee_at), code_echec: row.code_echec ?? null,
      resume: { absences_attestees: row.commande?.absences_confirmees?.length ?? 0 },
      resultat: result?.resultat ?? null,
      actions: { reconcilier: !result && !row.cloturee_at, reprendre: !result && eligible && row.code_echec !== "TETIARANA_SIMULATION_PERIMEE", cloturer: !result && !row.cloturee_at && resumable.has(row.etat) } };
  }
  async function owned(actorId, operationId) {
    const row = await r.initializationIntent(operationId);
    return row?.acteur_id === actorId ? row : null;
  }
  async function inspectLocked(actorId, operationId, failure = null, generation) {
    let row = await owned(actorId, operationId);
    if (!row) {
      const legacy = await r.initializationOperation(actorId, operationId);
      return legacy ? { ...legacy, etat: "TERMINEE", actions: { reconcilier: false, reprendre: false, cloturer: false } } : unknown(operationId);
    }
    const result = await r.operation(operationId);
    resultMatches(result, row);
    if (result) {
      if (row.etat !== "TERMINEE") row = await r.changeInitializationIntent(row, { etat: "TERMINEE", resultat_id: operationId, code_echec: null });
      return present(row, result);
    }
    if (row.etat === "TERMINEE") return unknown(operationId); // Integrity anomaly: never fabricate a result.
    if (!row.cloturee_at && row.etat === "EN_COURS" && (generation === undefined || generation === row.generation)) {
      // The global lock proves that no conforming business transaction can still commit.
      // Incrementing the generation also cancels any old executor delayed before BEGIN.
      const code = failure && /^TETIARANA_[A-Z_]+$/.test(failure.code ?? "") ? failure.code : failure ? "TETIARANA_TRANSACTION_ANNULEE" : "TETIARANA_EXECUTION_INTERROMPUE";
      row = await r.changeInitializationIntent(row, { etat: failure ? "ECHOUEE" : "INTERROMPUE", code_echec: code });
    }
    return present(row);
  }
  async function execute(auth, row) {
    const actorId = actor(auth, true), operationId = row.operation_id;
    // Separate committed claim. An interruption here leaves an identifiable reservation.
    const claimed = await coordinated(async () => {
      const current = await owned(actorId, operationId);
      if (!current || current.generation !== row.generation || current.cloturee_at || !resumable.has(current.etat)) throw fault("EXECUTION_OCCUPEE", "Réconciliez l’opération avant toute reprise.");
      return r.changeInitializationIntent(current, { etat: "EN_COURS", code_echec: null });
    });
    try {
      return await coordinated(async () => {
        const current = await owned(actorId, operationId);
        if (!current || current.generation !== claimed.generation || current.etat !== "EN_COURS" || current.cloturee_at) throw fault("EXECUTION_CADUQUE", "Cette réservation d’exécution n’est plus valide.");
        const existing = await r.operation(operationId);
        resultMatches(existing, current);
        if (existing) {
          await r.changeInitializationIntent(current, { etat: "TERMINEE", resultat_id: operationId });
          return existing.resultat;
        }
        const payload = validateCommand(current.commande, current.version_commande);
        if (digest({ action: "INITIALISATION", payload }) !== current.empreinte) throw fault("IDEMPOTENCE", "Commande persistée incompatible.");
        const result = { operation_id: operationId, ...await work({ actorId, operationId, reason: null, auth }, payload) };
        await r.finish(operationId, actorId, "INITIALISATION", current.empreinte, result);
        await r.changeInitializationIntent(current, { etat: "TERMINEE", resultat_id: operationId, code_echec: null });
        return result;
      }, true);
    } catch (error) {
      // COMMIT may have succeeded despite the lost response. Only a new locked
      // transaction may establish the outcome; timeouts alone prove nothing.
      try {
        const outcome = await coordinated(() => inspectLocked(actorId, operationId, error, claimed.generation));
        if (outcome.etat === "TERMINEE") return outcome.resultat;
        if (outcome.etat !== "ECHOUEE") throw fault("RESULTAT_NON_CONFIRME", "Résultat non confirmé. Réconciliez la même opération.", 503);
      } catch (verificationError) {
        if (verificationError.code === "TETIARANA_RESULTAT_NON_CONFIRME") throw verificationError;
        throw fault("RESULTAT_NON_CONFIRME", "Résultat non confirmé. Réconciliez la même opération.", 503);
      }
      throw error;
    }
  }
  return {
    async start(auth, input, command) {
      const actorId = actor(auth, true), operationId = id(input.operation_id);
      const payload = validateCommand(command, 2), hash = digest({ action: "INITIALISATION", payload });
      await pin(auth, input, operationId);
      const registration = await coordinated(async () => {
        const oldResult = await r.operation(operationId);
        if (oldResult) {
          if (oldResult.action !== "INITIALISATION" || !same(oldResult, actorId, hash)) throw fault("IDEMPOTENCE", "Identifiant déjà utilisé.");
          return { result: oldResult.resultat };
        }
        const old = await r.initializationIntent(operationId);
        if (old) {
          if (!same(old, actorId, hash)) throw fault("IDEMPOTENCE", "Identifiant déjà utilisé pour un autre contenu.");
          return { existing: true, row: old };
        }
        if (await r.pendingInitializationIntent()) throw fault("INITIALISATION_BLOQUEE", "Une intention non résolue bloque une nouvelle initialisation.");
        return { row: await r.insertInitializationIntent(operationId, actorId, hash, payload) };
      }).catch(error => {
        // This specific failure occurs before the registration callback: no intent
        // was written by this request. Do not trap the UI on an unregistered UUID.
        if (error.code === "TETIARANA_EXECUTION_OCCUPEE") throw fault("INITIALISATION_BLOQUEE", "Une transaction active empêche une nouvelle initialisation. Consultez vos intentions.");
        throw error;
      });
      if (registration.result) return registration.result;
      // A repeated initial POST never silently re-executes a persisted intention.
      if (registration.existing) throw fault("INTENTION_EXISTANTE", "Retrouvez puis reprenez explicitement cette intention.");
      return execute(auth, registration.row);
    },
    async get(auth, operationId) {
      const actorId = actor(auth, true); operationId = id(operationId);
      return r.transaction(async () => {
        const row = await owned(actorId, operationId);
        if (row) { const result = await r.operation(operationId); resultMatches(result, row); return present(row, result); }
        const old = await r.initializationOperation(actorId, operationId);
        return old ? { ...old, etat: "TERMINEE", actions: { reconcilier: false, reprendre: false, cloturer: false } } : unknown(operationId);
      });
    },
    async reconcile(auth, operationId) {
      const actorId = actor(auth, true); operationId = id(operationId);
      try { return await coordinated(() => inspectLocked(actorId, operationId)); }
      catch (error) {
        if (error.code !== "TETIARANA_EXECUTION_OCCUPEE") throw error;
        // Busy lock: a transaction may still commit. No state transition or mutation.
        const current = await this.get(auth, operationId);
        if (current.etat === "TERMINEE") return current;
        return { ...current, etat: "NON_CONFIRME", actions: { reconcilier: Boolean(current.actions.reconcilier), reprendre: false, cloturer: false } };
      }
    },
    async resume(auth, operationId, input) {
      const actorId = actor(auth, true); operationId = id(operationId);
      if (input.confirmation !== "REPRENDRE_TETIARANA" || input.sauvegarde_verifiee !== true) throw fault("CONFIRMATION", "Reprise et sauvegarde à confirmer.", 400);
      await pin(auth, input, operationId);
      const preparation = await coordinated(async () => {
        const row = await owned(actorId, operationId);
        if (!row) {
          const legacy = await r.initializationOperation(actorId, operationId);
          if (legacy) return { result: legacy.resultat };
          throw fault("NOT_FOUND", "Opération indisponible.", 404);
        }
        const result = await r.operation(operationId); resultMatches(result, row);
        if (result) return { result: result.resultat };
        if (row.version_commande!==2) throw fault("VERSION", "Ancienne commande : clôture explicite puis nouvelle simulation requises.");
        if (row.cloturee_at || row.code_echec === "TETIARANA_SIMULATION_PERIMEE" || !resumable.has(row.etat)) throw fault("EXECUTION_OCCUPEE", "Réconciliez l’opération avant toute reprise.");
        return { row };
      });
      return preparation.result ?? execute(auth, preparation.row);
    },
    async close(auth, operationId, input) {
      const actorId = actor(auth, true); operationId = id(operationId);
      if (input.confirmation !== "CLOTURER_TETIARANA" || input.abandon_confirme !== true) throw fault("CONFIRMATION", "Abandon à confirmer explicitement.", 400);
      await pin(auth, input, operationId);
      return coordinated(async () => {
        const row = await owned(actorId, operationId);
        if (!row) {
          const legacy = await r.initializationOperation(actorId, operationId);
          if (legacy) return { ...legacy, etat: "TERMINEE", actions: { reconcilier: false, reprendre: false, cloturer: false } };
          throw fault("NOT_FOUND", "Opération indisponible.", 404);
        }
        const result = await r.operation(operationId); resultMatches(result, row);
        if (result) return present(row, result);
        if (row.cloturee_at) return present(row);
        if (!resumable.has(row.etat)) throw fault("EXECUTION_OCCUPEE", "Réconciliez avant de clôturer.");
        return present(await r.changeInitializationIntent(row, { etat: row.etat, cloturer: true }));
      });
    },
  };
}
