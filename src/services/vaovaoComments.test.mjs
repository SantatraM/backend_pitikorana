import assert from "node:assert/strict";
import { test, mock, after } from "node:test";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import * as policy from "./vaovaoComments.policy.js";

const ID = "20000000-0000-4000-8000-000000000001";
const COMMENT = "60000000-0000-4000-8000-000000000001";
const OWNER = "10000000-0000-4000-8000-000000000001";
const KEY = "70000000-0000-4000-8000-000000000001";
const article = { id: ID, statut: "PUBLIE", date_suppression: null };
const input = { contenu: " Merci pour ces nouvelles ! ", cle_requete: KEY };
const actor = (role) => ({ id: OWNER, manager: ["ADMIN", "PASTEUR"].includes(role) });
const auth = (role) => ({ compte: { id: OWNER, role } });
const comment = { id: COMMENT, id_article: ID, id_compte_auteur: OWNER,
  contenu: "Commentaire visible immédiatement", etat: "A_MODERER", revision: 1,
  date_publication: "2026-11-07T08:00:00Z", cle_requete: KEY, motif_interne: "secret" };

let row = article, calls = [], steps = [];
const database = {
  async query(sql, params) {
    calls.push(sql);
    if (sql.startsWith("SET TRANSACTION")) return { rows: [] };
    if (!sql.startsWith("SELECT * FROM public.vaovao_article")) {
      const step = steps.shift();
      if (!step) throw Object.assign(new Error("missing SQL 29"), { code: "42P01" });
      assert.match(sql, step.sql);
      step.check?.(params, sql);
      if (step.error) throw step.error;
      return { rows: step.rows ?? [] };
    }
    assert.deepEqual(params, [ID]);
    return { rows: row ? [row] : [] };
  },
  async transaction(work) {
    calls.push("BEGIN");
    try { const result = await work(); calls.push("COMMIT"); return result; }
    catch (error) { calls.push("ROLLBACK"); throw error; }
  },
};
mock.module("../config/db.js", { defaultExport: database });
mock.module("../middlewares/auth.middleware.js", { namedExports: {
  requireAuth(req, res, next) {
    const role = req.headers["x-local-test-role"];
    if (!role) return res.status(401).json({ success: false });
    req.auth = auth(role); next();
  },
} });
mock.module("./storage.service.js", { namedExports: {
  getStorageBucketInfo() { assert.fail("storage access"); },
  uploadStorageObject() { assert.fail("storage access"); },
  downloadStorageObject() { assert.fail("storage access"); },
} });
const service = await import("./vaovaoComments.service.js");

test("comment text is normalized, bounded by Unicode code points, and only plain text is accepted", () => {
  assert.equal(policy.normalizeVaovaoComment(input).contenu, "Merci pour ces nouvelles !");
  assert.equal(policy.normalizeVaovaoComment({ ...input, contenu: " A\r\nB\rC " }).contenu, "A\nB\nC");
  assert.equal([...policy.normalizeVaovaoComment({ ...input, contenu: "😀".repeat(2000) }).contenu].length, 2000);
  for (const body of [{ ...input, contenu: " " }, { ...input, contenu: "a".repeat(2001) },
    { ...input, contenu: "\0danger" }, { ...input, contenu: "\u0001danger" }, { ...input, contenu: "\ud800" },
    { ...input, contenu: { html: "x" } }, { ...input, id_compte_auteur: OWNER }, { contenu: "Sans clé" }]) {
    assert.throws(() => policy.normalizeVaovaoComment(body), { code: "VAOVAO_INVALID" });
  }
});

test("pure publication contract is immediately visible pending later moderation (no persistence)", () => {
  const initial = policy.initialVaovaoComment(policy.normalizeVaovaoComment(input));
  assert.equal(initial.etat, "A_MODERER"); assert.equal(initial.revision, 1);
  const visible = policy.visibleVaovaoComment({ ...comment, ...initial }, actor("MEMBRE"));
  assert.equal(visible.contenu, "Merci pour ces nouvelles !");
  assert.equal(visible.actions.masquer, false); assert.equal(visible.actions.valider, false);
  assert.equal(Object.hasOwn(visible, "cle_requete"), false);
  assert.equal(Object.hasOwn(visible, "id_compte_auteur"), false);
  assert.equal(Object.hasOwn(visible, "motif_interne"), false);
});

test("ADMIN/PASTEUR share confirmation and logical masking, including their own comments", () => {
  for (const role of ["ADMIN", "PASTEUR"]) {
    const reviewed = policy.moderatedVaovaoComment(article, comment, { action: "VALIDER", revision: 1 }, actor(role));
    assert.equal(reviewed.etat, "VALIDE"); assert.equal(reviewed.revision, 2);
    const hidden = policy.moderatedVaovaoComment(article, reviewed, { action: "MASQUER", revision: 2 }, actor(role));
    assert.equal(hidden.etat, "MASQUE"); assert.equal(hidden.contenu, comment.contenu);
    assert.equal(comment.etat, "A_MODERER", "input must not mutate");
    assert.equal(policy.visibleVaovaoComment(hidden, actor(role)).contenu, comment.contenu);
    assert.equal(policy.visibleVaovaoComment(hidden, actor("MEMBRE")), null);
    assert.equal(policy.visibleVaovaoComment(hidden, actor("BUREAU_ZANAKA_AMPIELEZANA")), null);
  }
});

test("ordinary users cannot moderate even with a valid comment and revision", () => {
  for (const role of ["MEMBRE", "BUREAU_ZANAKA_AMPIELEZANA"]) {
    assert.throws(() => policy.moderatedVaovaoComment(article, comment, { action: "MASQUER", revision: 1 }, actor(role)), { code: "VAOVAO_FORBIDDEN" });
  }
});

test("private, deleted and foreign article comments are denied; archive remains read-only for new posts", () => {
  for (const statut of ["BROUILLON", "EN_ATTENTE", "A_CORRIGER", "REFUSE"]) {
    assert.throws(() => policy.assertVaovaoCommentsArticle({ ...article, statut }), { code: "VAOVAO_NOT_FOUND" });
  }
  assert.throws(() => policy.assertVaovaoCommentsArticle({ ...article, date_suppression: "2026-11-07" }), { code: "VAOVAO_NOT_FOUND" });
  assert.throws(() => policy.moderatedVaovaoComment(article, { ...comment, id_article: KEY }, { action: "MASQUER", revision: 1 }, actor("ADMIN")), { code: "VAOVAO_NOT_FOUND" });
  const archived = { ...article, statut: "ARCHIVE" };
  policy.assertVaovaoCommentsArticle(archived);
  assert.throws(() => policy.assertVaovaoCommentsArticle(archived, { write: true }), { code: "VAOVAO_COMMENTS_CLOSED" });
  assert.equal(policy.moderatedVaovaoComment(archived, comment, { action: "MASQUER", revision: 1 }, actor("ADMIN")).etat, "MASQUE");
});

test("pure revision/transition checks reject stale concurrent moderation and any restoration", () => {
  const updated = policy.moderatedVaovaoComment(article, comment, { action: "VALIDER", revision: 1 }, actor("ADMIN"));
  assert.throws(() => policy.moderatedVaovaoComment(article, updated, { action: "MASQUER", revision: 1 }, actor("PASTEUR")), { code: "VAOVAO_COMMENT_REVISION_CONFLICT" });
  assert.throws(() => policy.moderatedVaovaoComment(article, { ...comment, etat: "MASQUE" }, { action: "VALIDER", revision: 1 }, actor("ADMIN")), { code: "VAOVAO_STATE_INVALID" });
  assert.throws(() => policy.moderatedVaovaoComment(article, { ...comment, etat: "INCONNU" }, { action: "MASQUER", revision: 1 }, actor("ADMIN")), { code: "VAOVAO_STATE_INVALID" });
  assert.throws(() => policy.normalizeVaovaoCommentModeration({ action: "RESTAURER", revision: 1 }), { code: "VAOVAO_INVALID" });
});

test("pagination and moderation filters are bounded; readers cannot request hidden states", () => {
  assert.deepEqual(policy.normalizeVaovaoCommentsQuery({ page: "2", limit: "5" }), { page: 2, limit: 5, etat: null });
  assert.equal(policy.normalizeVaovaoCommentsQuery({ etat: "MASQUE" }, true).etat, "MASQUE");
  for (const query of [{ etat: "MASQUE" }, { page: "0" }, { limit: "51" }, { limit: ["10"] }]) {
    assert.throws(() => policy.normalizeVaovaoCommentsQuery(query), { code: "VAOVAO_INVALID" });
  }
  assert.throws(() => policy.normalizeVaovaoCommentsQuery({ etat: "unknown" }, true), { code: "VAOVAO_INVALID" });
});

test("services require authentication and exact manager roles before database access", async () => {
  calls = [];
  await assert.rejects(service.listVaovaoComments(ID, {}, null), { code: "AUTH_REQUIRED" });
  await assert.rejects(service.createVaovaoComment(ID, input, null), { code: "AUTH_REQUIRED" });
  for (const role of ["MEMBRE", "BUREAU_ZANAKA_AMPIELEZANA"]) {
    await assert.rejects(service.listVaovaoComments(ID, {}, auth(role), true), { code: "VAOVAO_FORBIDDEN" });
    await assert.rejects(service.moderateVaovaoComment(ID, COMMENT, { action: "MASQUER", revision: 1 }, auth(role)), { code: "VAOVAO_FORBIDDEN" });
  }
  assert.deepEqual(calls, []);
});

test("missing comment tables produce 503 and roll back without committing", async () => {
  row = article;
  for (const work of [() => service.listVaovaoComments(ID, {}, auth("MEMBRE")),
    () => service.createVaovaoComment(ID, input, auth("MEMBRE")),
    () => service.listVaovaoComments(ID, {}, auth("ADMIN"), true),
    () => service.moderateVaovaoComment(ID, COMMENT, { action: "MASQUER", revision: 1 }, auth("PASTEUR"))]) {
    calls = [];
    await assert.rejects(work(), { code: "VAOVAO_COMMENTS_UNAVAILABLE" });
    assert.equal(calls[0], "BEGIN"); assert.equal(calls.at(-1), "ROLLBACK");
    assert.equal(calls.includes("COMMIT"), false);
  }
});

test("schema absence never bypasses article confidentiality or archive write protection", async () => {
  for (const value of [null, { ...article, statut: "BROUILLON" }, { ...article, date_suppression: "2026-11-07" }]) {
    row = value;
    await assert.rejects(service.listVaovaoComments(ID, {}, auth("ADMIN")), { code: "VAOVAO_NOT_FOUND" });
    await assert.rejects(service.createVaovaoComment(ID, input, auth("MEMBRE")), { code: "VAOVAO_NOT_FOUND" });
  }
  row = { ...article, statut: "ARCHIVE" };
  await assert.rejects(service.createVaovaoComment(ID, input, auth("MEMBRE")), { code: "VAOVAO_COMMENTS_CLOSED" });
  await assert.rejects(service.listVaovaoComments(ID, {}, auth("MEMBRE")), { code: "VAOVAO_COMMENTS_UNAVAILABLE" });
  row = article;
});

const { default: express } = await import("express");
const { createVaovaoRouter } = await import("../routes/vaovao.routes.js");
const app = express(); app.use("/api/vaovao", createVaovaoRouter());
const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
after(() => new Promise((resolve) => server.close(resolve)));
const base = `http://127.0.0.1:${server.address().port}/api/vaovao`;
const routes = [[`/articles/${ID}/commentaires`, "GET"], [`/articles/${ID}/commentaires`, "POST", input],
  [`/admin/articles/${ID}/commentaires`, "GET"], [`/admin/articles/${ID}/commentaires/${COMMENT}`, "PATCH", { action: "MASQUER", revision: 1 }]];
async function request(route, role) {
  const [path, method, body] = route;
  return fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(role ? { "x-local-test-role": role } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
test("HTTP routes are authenticated, restricted and return honest 503 without leaking content", async () => {
  row = article;
  for (const route of routes) assert.equal((await request(route)).status, 401);
  for (const role of ["MEMBRE", "BUREAU_ZANAKA_AMPIELEZANA"]) for (const route of routes.slice(2)) assert.equal((await request(route, role)).status, 403);
  for (const role of ["ADMIN", "PASTEUR"]) for (const route of routes) {
    const response = await request(route, role);
    assert.equal(response.status, 503); assert.equal(response.headers.get("cache-control"), "no-store");
    const data = await response.json(); assert.equal(data.code, "VAOVAO_COMMENTS_UNAVAILABLE");
    assert.equal(Object.hasOwn(data, "data"), false); assert.equal(JSON.stringify(data).includes(input.contenu), false);
  }
});
test("HTTP validation, archives and deleted articles return 400/409/404, not success", async () => {
  row = article;
  const invalid = await request([`/articles/${ID}/commentaires`, "POST", { ...input, contenu: " " }], "MEMBRE");
  assert.equal(invalid.status, 400); assert.deepEqual((await invalid.json()).fields, ["contenu"]);
  row = { ...article, statut: "ARCHIVE" };
  assert.equal((await request(routes[1], "MEMBRE")).status, 409);
  row = { ...article, date_suppression: "2026-11-07" };
  assert.equal((await request(routes[0], "MEMBRE")).status, 404);
  row = article;
});
test("comment tables belong to SQL 29", async () => {
  const sql = await readFile(new URL("../../database/28_vaovao_v1.sql", import.meta.url), "utf8");
  assert.equal((sql.match(/create table public\./g) || []).length, 7);
  assert.equal(/create table.*commentaire/i.test(sql), false);
  const complement = await readFile(new URL("../../database/29_vaovao_complements_v1.sql", import.meta.url), "utf8");
  assert.match(complement, /create table public.vaovao_commentaire \(/);
});

test("comment creation journals once and a retry returns the same comment", async () => {
  row = article;
  const created = { ...comment, contenu: input.contenu.trim() };
  steps = [
    { sql: /INSERT INTO public\.vaovao_commentaire /, rows: [created], check: (params, sql) => {
      assert.deepEqual(params, [ID, OWNER, KEY, created.contenu]);
      assert.match(sql, /ON CONFLICT .* DO NOTHING/);
    } },
    { sql: /INSERT INTO public\.vaovao_commentaire_historique/, check: (params, sql) => {
      assert.deepEqual(params, [COMMENT, OWNER, "PUBLICATION", null, null]);
      assert.match(sql, /date_modification/);
    } },
    { sql: /INSERT INTO public\.vaovao_commentaire / },
    { sql: /SELECT .* FROM public\.vaovao_commentaire/s, rows: [created] },
    { sql: /INSERT INTO public\.vaovao_commentaire / },
    { sql: /SELECT .* FROM public\.vaovao_commentaire/s, rows: [created] },
  ];
  const first = await service.createVaovaoComment(ID, input, auth("MEMBRE"));
  assert.equal(first.etat, "A_MODERER");
  assert.deepEqual(await service.createVaovaoComment(ID, input, auth("MEMBRE")), first);
  await assert.rejects(service.createVaovaoComment(ID, { ...input, contenu: "Autre texte" }, auth("MEMBRE")), { code: "VAOVAO_COMMENT_KEY_CONFLICT" });
  assert.equal(steps.length, 0);
});

test("moderation checks revision under lock, journals the transition and rolls back on SQL failure", async () => {
  row = article;
  const body = { action: "MASQUER", revision: 1, motif: "Motif" };
  const lock = { sql: /SELECT .*FOR UPDATE/s, rows: [comment] };
  const update = { sql: /UPDATE public.vaovao_commentaire/, rows: [{ ...comment, revision: 2, etat: "MASQUE" }] };
  const journal = { sql: /INSERT INTO public.vaovao_commentaire_historique/, check: (params) =>
    assert.deepEqual(params, [COMMENT, OWNER, "MASQUAGE", "A_MODERER", "Motif"]) };
  const failure = Object.assign(new Error("constraint"), { code: "23514" });
  steps = [lock, update, journal, lock, lock, update, { ...journal, error: failure }];
  assert.equal((await service.moderateVaovaoComment(ID, COMMENT, body, auth("PASTEUR"))).etat, "MASQUE");
  await assert.rejects(service.moderateVaovaoComment(ID, COMMENT, { ...body, revision: 2 }, auth("ADMIN")), { code: "VAOVAO_COMMENT_REVISION_CONFLICT" });
  await assert.rejects(service.moderateVaovaoComment(ID, COMMENT, body, auth("ADMIN")), failure);
  assert.equal(calls.at(-1), "ROLLBACK");
  assert.equal(steps.length, 0);
});

test("archive lists only visible comments and disallows moderation", async () => {
  row = { ...article, statut: "ARCHIVE" };
  steps = [{ sql: /SELECT count/, rows: [{ total: 1 }], check: (params, sql) => {
    assert.deepEqual(params, [ID, false, null]);
    assert.match(sql, /etat IN \('A_MODERER', 'VALIDE'\)/);
  } }, { sql: /ORDER BY date_publication, id LIMIT/, rows: [comment] }];
  const result = await service.listVaovaoComments(ID, {}, auth("ADMIN"));
  assert.equal(result.pagination.total, 1);
  assert.equal(result.commentaires[0].actions.masquer, false);
  await assert.rejects(service.moderateVaovaoComment(ID, COMMENT, { action: "MASQUER", revision: 1 }, auth("ADMIN")), { code: "VAOVAO_COMMENTS_CLOSED" });
  assert.equal(steps.length, 0);
  row = article;
});
