import { createHash } from "node:crypto";

export const TREE_ROLES = ["MEMBRE", "BUREAU_ZANAKA_AMPIELEZANA", "ADMIN", "PASTEUR"];
export const FAMILY_TYPES = ["RAZAMBE", "TARANAKA", "SAMPANA"];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function fault(code, message, status = 409) {
  return Object.assign(new Error(message), { code: `TETIARANA_${code}`, status });
}
export function id(value) {
  if (typeof value !== "string" || !UUID.test(value)) throw fault("INVALID", "Identifiant invalide.", 400);
  return value.toLowerCase();
}
export function text(value, max, required = false) {
  if (value == null && !required) return null;
  if (!required && typeof value === "string" && !value.trim()) return null;
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw fault("INVALID", "Texte absent ou trop long.", 400);
  }
  return value.trim();
}
export function actor(auth, manage = false) {
  if (!auth?.compte?.id) throw fault("AUTH", "Authentification requise.", 401);
  if (!(manage ? ["ADMIN", "PASTEUR"] : TREE_ROLES).includes(auth.compte.role)) {
    throw fault("FORBIDDEN", "Accès interdit.", 403);
  }
  return id(auth.compte.id);
}
export function integer(value, fallback, max) {
  if (value === undefined) return fallback;
  if (!["string", "number"].includes(typeof value)) throw fault("INVALID", "Pagination invalide.", 400);
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > max) throw fault("INVALID", "Pagination invalide.", 400);
  return n;
}
export function digest(value) {
  const canonical = v => Array.isArray(v) ? v.map(canonical) : v && typeof v === "object"
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v;
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}
export function identity(row) {
  return { id: row.id, nom: row.nom, prenom: row.prenom ?? null };
}

// Edge orientation is always parent -> child; neither spouses nor siblings imply parenthood.
export function assertFiliation(edges, parent, child) {
  if (parent === child) throw fault("CYCLE", "Une personne ne peut pas être son propre ancêtre.");
  const parents = new Set(edges.filter(e => e.child === child).map(e => e.parent));
  if (!parents.has(parent) && parents.size >= 2) throw fault("PARENTS", "Deux parents sont déjà enregistrés.");
  const adjacency = new Map();
  for (const edge of edges) {
    if (!adjacency.has(edge.parent)) adjacency.set(edge.parent, new Set());
    adjacency.get(edge.parent).add(edge.child);
  }
  const todo = [child], seen = new Set();
  while (todo.length) {
    const current = todo.pop();
    if (current === parent) throw fault("CYCLE", "Cette filiation créerait un cycle.");
    if (seen.has(current)) continue;
    seen.add(current);
    todo.push(...(adjacency.get(current) ?? []));
  }
}

export function initializationPlan(snapshot, confirmedMissing = []) {
  const confirmed = new Set(confirmedMissing.map(id));
  if (confirmed.size !== confirmedMissing.length) throw fault("INVALID", "Confirmation dupliquée.", 400);
  const byId = new Map(snapshot.elements.map(e => [e.id, e]));
  for (const key of confirmed) if (!byId.has(key)) throw fault("INVALID", "Élément à confirmer introuvable.", 400);
  const names = new Map();
  const norm = s => s.trim().normalize("NFC").toLocaleLowerCase("fr");
  for (const e of snapshot.elements) names.set(norm(e.nom), (names.get(norm(e.nom)) ?? 0) + 1);
  const planned = new Map(), edges = [...snapshot.edges];
  const ordered = [...snapshot.elements].sort((a, b) => FAMILY_TYPES.indexOf(a.type) - FAMILY_TYPES.indexOf(b.type) || a.id.localeCompare(b.id));
  for (const e of ordered) {
    let issue = null;
    const expected = e.type === "TARANAKA" ? "RAZAMBE" : e.type === "SAMPANA" ? "TARANAKA" : null;
    const parent = byId.get(e.parent_id);
    if (typeof e.nom !== "string" || !e.nom.trim() || e.nom.trim().length > 100) issue = "NOM_MANQUANT";
    if (expected && (!parent || parent.type !== expected)) issue = "PARENT_NON_RESOLU";
    if (!expected && e.parent_id) issue = "HIERARCHIE_INCOHERENTE";
    const candidates = snapshot.candidates.filter(p => p.element_id === e.id || norm(p.nom) === norm(e.nom));
    if (!e.personne_id && !issue) {
      if (candidates.length || names.get(norm(e.nom)) > 1) issue = "IDENTITE_AMBIGUE_A_VERIFIER";
      else if (!confirmed.has(e.id)) issue = "ABSENCE_PERSONNE_A_CONFIRMER";
    }
    const person = e.personne_id ?? `nouvelle:${e.id}`;
    planned.set(e.id, { element_id: e.id, type: e.type, personne_id: e.personne_id ?? null,
      action: issue ? "EXCLURE" : e.personne_id ? "CONSERVER" : "CREER",
      filiation_confirmee: false,
      raison: issue, candidats: candidates.map(identity), person: issue ? null : person });
  }
  return [...planned.values()].map(({ person: _person, ...entry }) => entry);
}
