import assert from "node:assert/strict";
import { test, mock, after } from "node:test";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import * as policy from "./vaovaoEngagement.policy.js";

const ID = "20000000-0000-4000-8000-000000000001", ACCOUNT = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000002", NOTIFICATION = "80000000-0000-4000-8000-000000000001";
const auth = (role = "MEMBRE", id = ACCOUNT) => ({ compte: { id, role, statut: "ACTIF" } });
const actor = (role = "MEMBRE", id = ACCOUNT) => ({ id, manager: ["ADMIN", "PASTEUR"].includes(role) });
const article = { id: ID, id_compte_auteur: ACCOUNT, statut: "PUBLIE", revision: 3,
  numero_derniere_soumission: 1, date_suppression: null };
const body = { revision: 3, revision_mise_en_avant: 0, pin: "012345", date_debut: "2090-01-01T08:00:00+03:00", date_fin: "2090-01-02T08:00:00+03:00" };
const stop = { revision: 3, revision_mise_en_avant: 2, pin: "012345" };
let row = article, calls = [], pinCalls = [], verify, steps = [];
const database = {
  async query(sql, parameters) {
    calls.push(sql);
    if (sql.startsWith("SET TRANSACTION")) return { rows: [] };
    if (!sql.startsWith("SELECT * FROM public.vaovao_article")) {
      const step = steps.shift();
      if (!step) throw Object.assign(new Error("missing SQL 29"), { code: "42P01" });
      assert.match(sql, step.sql);
      step.check?.(parameters, sql);
      if (step.error) throw step.error;
      return { rows: step.rows ?? [] };
    }
    assert.deepEqual(parameters, [ID]); return { rows: row ? [row] : [] };
  },
  async transaction(work) { calls.push("BEGIN"); try { const data = await work(); calls.push("COMMIT"); return data; } catch (error) { calls.push("ROLLBACK"); throw error; } },
};
mock.module("../config/db.js", { defaultExport: database });
const realPin = await import("./vaovaoPin.adapter.js?engagement-test-real");
verify = realPin.verifyVaovaoDecisionPin;
mock.module("./vaovaoPin.adapter.js", { namedExports: {
  async verifyVaovaoDecisionPin(request) { pinCalls.push(request); return verify(request); },
} });
mock.module("../middlewares/auth.middleware.js", { namedExports: {
  requireAuth(req, res, next) { const role = req.headers["x-test-role"]; if (!role) return res.status(401).json({ success: false }); req.auth = auth(role); next(); },
} });
mock.module("./storage.service.js", { namedExports: {
  getStorageBucketInfo() { assert.fail("storage"); }, uploadStorageObject() { assert.fail("storage"); }, downloadStorageObject() { assert.fail("storage"); },
} });
const service = await import("./vaovaoEngagement.service.js");
function reset() { row = article; calls = []; pinCalls = []; verify = realPin.verifyVaovaoDecisionPin; }

test("feature dates require valid calendar dates and an explicit offset, with ordered future ending", () => {
  assert.equal(policy.normalizeVaovaoFeatureDate("2028-02-29T10:30:00+03:00", "date_debut"), "2028-02-29T07:30:00.000Z");
  for (const date of ["2027-02-29T08:00:00Z", "2026-01-01T24:00:00Z", "2026-01-01T08:00", "2026-01-01", "2026-01-01T08:00:00+15:00", "2026-13-01T08:00:00Z"]) {
    assert.throws(() => policy.normalizeVaovaoFeatureDate(date, "date_debut"), { code: "VAOVAO_INVALID" });
  }
  const normalized = policy.normalizeVaovaoFeatureAction(body);
  policy.assertVaovaoFeaturePeriod(normalized, Date.parse("2089-01-01T00:00:00Z"));
  assert.throws(() => policy.assertVaovaoFeaturePeriod(normalized, Date.parse("2091-01-01T00:00:00Z")), { code: "VAOVAO_INVALID" });
  assert.throws(() => policy.normalizeVaovaoFeatureAction({ ...body, date_fin: body.date_debut }), { code: "VAOVAO_INVALID" });
});
test("active/programmed interval is start-inclusive/end-exclusive and stops on archive/deletion", () => {
  const period = { date_debut: "2090-01-01T05:00:00Z", date_fin: "2090-01-02T05:00:00Z", date_arret: null };
  assert.equal(policy.isVaovaoFeatured(article, period, Date.parse(period.date_debut) - 1), false);
  assert.equal(policy.isVaovaoFeatured(article, period, Date.parse(period.date_debut)), true);
  assert.equal(policy.isVaovaoFeatured(article, period, Date.parse(period.date_fin)), false);
  for (const state of ["BROUILLON", "EN_ATTENTE", "REFUSE", "A_CORRIGER", "ARCHIVE"]) {
    assert.equal(policy.isVaovaoFeatured({ ...article, statut: state }, period, Date.parse(period.date_debut)), false);
  }
  assert.equal(policy.isVaovaoFeatured({ ...article, date_suppression: period.date_debut }, period, Date.parse(period.date_debut)), false);
  assert.equal(policy.isVaovaoFeatured(article, { ...period, date_arret: period.date_debut }, Date.parse(period.date_debut)), false);
});
test("period revisions distinguish absent/current periods and reject concurrent stale changes", () => {
  policy.assertVaovaoFeatureRevision(null, 0); policy.assertVaovaoFeatureRevision({ revision: 2 }, 2);
  assert.throws(() => policy.assertVaovaoFeatureRevision({ revision: 2 }, 1), { code: "VAOVAO_FEATURE_CONFLICT" });
  assert.throws(() => policy.assertVaovaoFeatureRevision({ revision: 1 }, 0), { code: "VAOVAO_FEATURE_CONFLICT" });
});
test("feature management authenticates and accepts only ADMIN/PASTEUR", async () => {
  reset();
  await assert.rejects(service.getVaovaoFeatured({}, null), { code: "AUTH_REQUIRED" });
  await assert.rejects(service.changeVaovaoFeature(ID, body, null), { code: "AUTH_REQUIRED" });
  for (const role of ["MEMBRE", "BUREAU_ZANAKA_AMPIELEZANA"]) {
    await assert.rejects(service.getVaovaoFeature(ID, auth(role)), { code: "VAOVAO_FORBIDDEN" });
    await assert.rejects(service.changeVaovaoFeature(ID, body, auth(role)), { code: "VAOVAO_FORBIDDEN" });
  }
  assert.deepEqual(calls, []); assert.deepEqual(pinCalls, []);
});
test("private/deleted/archived articles and stale article revision are refused before PIN", async () => {
  reset();
  for (const state of ["BROUILLON", "EN_ATTENTE", "REFUSE", "A_CORRIGER", "ARCHIVE"]) {
    row = { ...article, statut: state };
    await assert.rejects(service.changeVaovaoFeature(ID, body, auth("ADMIN")), { code: "VAOVAO_NOT_FOUND" });
  }
  row = { ...article, date_suppression: "2090-01-01" };
  await assert.rejects(service.changeVaovaoFeature(ID, body, auth("ADMIN")), { code: "VAOVAO_NOT_FOUND" });
  row = { ...article, revision: 4 };
  await assert.rejects(service.changeVaovaoFeature(ID, body, auth("PASTEUR")), { code: "VAOVAO_REVISION_CONFLICT" });
  assert.deepEqual(pinCalls, []);
});
test("PIN is mandatory, six-digit and cannot be replaced by a password or client approval", async () => {
  reset();
  await assert.rejects(service.changeVaovaoFeature(ID, { ...body, pin: "" }, auth("ADMIN")), { code: "VAOVAO_PIN_REQUIRED" });
  await assert.rejects(service.changeVaovaoFeature(ID, { ...body, pin: "123" }, auth("ADMIN")), { code: "VAOVAO_PIN_FORMAT_INVALID" });
  await assert.rejects(service.changeVaovaoFeature(ID, { ...body, password: "ignored" }, auth("ADMIN")), { code: "VAOVAO_INVALID" });
  assert.deepEqual(calls, []);
});
test("real PIN adapter fails closed for scheduling and stopping, for ADMIN and PASTEUR", async () => {
  reset();
  for (const role of ["ADMIN", "PASTEUR"]) for (const stopping of [false, true]) {
    await assert.rejects(service.changeVaovaoFeature(ID, stopping ? stop : body, auth(role), stopping), { code: "VAOVAO_PIN_UNAVAILABLE" });
    assert.equal(calls.includes("BEGIN"), false);
  }
  assert.equal(pinCalls.length, 4);
  assert.equal(pinCalls[0].action, "MISE_EN_AVANT_PROGRAMMER");
  assert.equal(pinCalls[1].action, "MISE_EN_AVANT_ARRETER");
});
test("even a simulated valid PIN never fabricates feature persistence; target metadata binds dates and revisions", async () => {
  reset(); verify = async () => true;
  await assert.rejects(service.changeVaovaoFeature(ID, body, auth("ADMIN")), { code: "VAOVAO_FEATURE_UNAVAILABLE" });
  assert.equal(pinCalls[0].actor.id, ACCOUNT); assert.equal(pinCalls[0].id_article, ID);
  assert.equal(pinCalls[0].revision_mise_en_avant, 0); assert.equal(pinCalls[0].numero_soumission, 1);
  assert.equal(pinCalls[0].date_debut, "2090-01-01T05:00:00.000Z");
  assert.equal(calls.some((sql) => /^(INSERT|UPDATE|DELETE)/.test(sql)), false);
  verify = async () => "truthy";
  await assert.rejects(service.changeVaovaoFeature(ID, body, auth("ADMIN")), { code: "VAOVAO_PIN_INVALID" });
});
test("notification intents target managers for submission and only the author for decisions, without content", () => {
  for (const action of ["SOUMISSION", "PUBLICATION", "REFUS", "CORRECTION"]) {
    const intent = policy.vaovaoNotificationIntent({ action, id_article: ID, numero_soumission: 1, motif: "private" }, article);
    assert.deepEqual(intent.destinataires, action === "SOUMISSION" ? { roles: ["ADMIN", "PASTEUR"] } : { id_compte: ACCOUNT });
    assert.equal(JSON.stringify(intent).includes("private"), false);
    assert.equal(Object.hasOwn(intent, "contenu"), false);
  }
  assert.throws(() => policy.vaovaoNotificationIntent({ action: "SUPPRESSION", id_article: ID, numero_soumission: 1 }, article), { code: "VAOVAO_INVALID" });
});
const notification = { id: NOTIFICATION, id_article: ID, id_compte_destinataire: ACCOUNT, type: "REFUS", numero_soumission: 1,
  date_creation: "2090-01-01T08:00:00Z", date_lecture: null, revision: 1, contenu: "PRIVATE", motif: "PRIVATE", lien: "https://evil.invalid" };
test("notification visibility rechecks recipient, current manager role, author and deleted/private article", () => {
  const dto = policy.visibleVaovaoNotification(notification, article, actor());
  assert.ok(dto); assert.equal(JSON.stringify(dto).includes("PRIVATE"), false); assert.equal(Object.hasOwn(dto, "lien"), false);
  assert.equal(policy.visibleVaovaoNotification(notification, article, actor("ADMIN", OTHER)), null);
  assert.equal(policy.visibleVaovaoNotification(notification, { ...article, date_suppression: "2090-01-01" }, actor()), null);
  assert.equal(policy.visibleVaovaoNotification(notification, { ...article, statut: "BROUILLON" }, actor()), null);
  assert.equal(policy.visibleVaovaoNotification({ ...notification, numero_soumission: 2 }, article, actor()), null);
  assert.equal(policy.visibleVaovaoNotification({ ...notification, type: "SOUMISSION" }, article, actor("MEMBRE")), null);
  assert.ok(policy.visibleVaovaoNotification({ ...notification, type: "SOUMISSION" }, article, actor("PASTEUR")));
});
test("marking read is scoped, revision-checked and idempotent with current revision (pure contract)", () => {
  const read = policy.readVaovaoNotification(notification, article, actor(), 1, "2090-01-01T09:00:00Z");
  assert.equal(read.revision, 2); assert.equal(read.date_lecture, "2090-01-01T09:00:00Z");
  assert.equal(policy.readVaovaoNotification(read, article, actor(), 2, "2090-01-02T09:00:00Z").date_lecture, read.date_lecture);
  assert.throws(() => policy.readVaovaoNotification(read, article, actor(), 1, "2090-01-02"), { code: "VAOVAO_NOTIFICATION_CONFLICT" });
  assert.throws(() => policy.readVaovaoNotification(notification, article, actor("ADMIN", OTHER), 1, "2090-01-02"), { code: "VAOVAO_NOT_FOUND" });
});
test("notification pagination disallows caller-supplied recipients, and absent storage never returns a false empty list", async () => {
  assert.deepEqual(policy.normalizeVaovaoNotificationsQuery({ page: "2", limit: "5", non_lues: "1" }), { page: 2, limit: 5, unreadOnly: true });
  assert.throws(() => policy.normalizeVaovaoNotificationsQuery({ id_compte: OTHER }), { code: "VAOVAO_INVALID" });
  reset();
  await assert.rejects(service.getVaovaoNotifications({}, null), { code: "AUTH_REQUIRED" });
  await assert.rejects(service.getVaovaoNotifications({}, auth()), { code: "VAOVAO_NOTIFICATIONS_UNAVAILABLE" });
  await assert.rejects(service.markVaovaoNotificationRead(NOTIFICATION, { revision: 1 }, auth()), { code: "VAOVAO_NOTIFICATIONS_UNAVAILABLE" });
  await assert.rejects(service.getVaovaoFeatured({}, auth()), { code: "VAOVAO_FEATURE_UNAVAILABLE" });
  assert.equal(calls.filter((sql) => sql === "ROLLBACK").length, 3);
});

const { default: express } = await import("express");
const { createVaovaoRouter } = await import("../routes/vaovao.routes.js");
const app = express(); app.use("/api/vaovao", createVaovaoRouter());
const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
after(() => new Promise((resolve) => server.close(resolve)));
const base = `http://127.0.0.1:${server.address().port}/api/vaovao`;
const routes = [["/mise-en-avant", "GET"], ["/notifications", "GET"], [`/notifications/${NOTIFICATION}/lecture`, "PATCH", { revision: 1 }],
  [`/admin/articles/${ID}/mise-en-avant`, "GET"], [`/admin/articles/${ID}/mise-en-avant`, "PUT", body], [`/admin/articles/${ID}/mise-en-avant/arret`, "POST", stop]];
function request(route, role) {
  const [path, method, data] = route;
  return fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(role ? { "x-test-role": role } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
}
test("HTTP endpoints authenticate, restrict feature management and report storage unavailability honestly", async () => {
  reset();
  for (const route of routes) assert.equal((await request(route)).status, 401);
  for (const role of ["MEMBRE", "BUREAU_ZANAKA_AMPIELEZANA"]) for (const route of routes.slice(3)) assert.equal((await request(route, role)).status, 403);
  for (const route of routes.slice(0, 3)) { const result = await request(route, "MEMBRE"); assert.equal(result.status, 503); assert.equal(result.headers.get("cache-control"), "no-store"); assert.equal(Object.hasOwn(await result.json(), "data"), false); }
  const result = await request(routes[4], "PASTEUR"); assert.equal(result.status, 503); assert.equal((await result.json()).code, "VAOVAO_PIN_UNAVAILABLE");
});
test("PIN errors are sanitized and sensitive HTTP requests never echo secrets or provider details", async () => {
  reset();
  for (const [code, status] of [["VAOVAO_PIN_INVALID", 403], ["VAOVAO_PIN_RATE_LIMITED", 429], ["VAOVAO_PIN_UNAVAILABLE", 503]]) {
    verify = async () => { throw Object.assign(new Error("provider secret 012345"), { code }); };
    const result = await request(routes[4], "ADMIN"); assert.equal(result.status, status);
    assert.equal(JSON.stringify(await result.json()).includes("012345"), false);
  }
});
test("SQL 28 remains seven tables and there is no external notification channel", async () => {
  const sql = await readFile(new URL("../../database/28_vaovao_v1.sql", import.meta.url), "utf8");
  assert.equal((sql.match(/create table public\./g) || []).length, 7);
  const source = await readFile(new URL("./vaovaoEngagement.service.js", import.meta.url), "utf8");
  assert.equal(/sendMail|sendSms|smtp|twilio/i.test(source), false);
});

test("featured reads restrict the period and expose the approved snapshot", async () => {
  reset();
  const snapshot = { id: ID, titre: "Approved", statut: "PUBLIE", auteur: null };
  steps = [{ sql: /SELECT count/, rows: [{ total: 1 }], check: (_, sql) => {
    assert.match(sql, /a.statut = 'PUBLIE' AND a.date_suppression IS NULL AND p.date_arret IS NULL/);
    assert.match(sql, /p.date_debut <= transaction_timestamp\(\) AND transaction_timestamp\(\) < p.date_fin/);
  } }, { sql: /SELECT featured/, rows: [snapshot], check: (_, sql) => assert.match(sql, /s.titre, s.resume/) }];
  assert.deepEqual((await service.getVaovaoFeatured({}, auth())).articles, [snapshot]);
  assert.equal(steps.length, 0);
});

test("verified PIN allows programming, reprogramming and stopping with exact historical dates", async () => {
  reset(); verify = async () => true;
  const first = { revision: 1, date_debut: "2090-01-01T05:00:00.123456Z", date_fin: "2090-01-02T05:00:00.654321Z", date_arret: null };
  const second = { ...first, revision: 2 };
  const third = { ...second, revision: 3, date_arret: "2089-12-30T00:00:00.000001Z" };
  steps = [{ sql: /SELECT .*FOR UPDATE/s },
    { sql: /INSERT INTO public.vaovao_mise_en_avant AS p/, rows: [first] },
    { sql: /INSERT INTO public.vaovao_mise_en_avant_historique/, check: (params) => assert.deepEqual(params.slice(4), [null, null]) },
    { sql: /SELECT .*FOR UPDATE/s, rows: [first] },
    { sql: /INSERT INTO public.vaovao_mise_en_avant AS p/, rows: [second] },
    { sql: /INSERT INTO public.vaovao_mise_en_avant_historique/, check: (params) => assert.deepEqual(params.slice(4), [first.date_debut, first.date_fin]) },
    { sql: /SELECT .*FOR UPDATE/s, rows: [second] },
    { sql: /UPDATE public.vaovao_mise_en_avant/, rows: [third] },
    { sql: /INSERT INTO public.vaovao_mise_en_avant_historique/, check: (params) => assert.equal(params[2], "ARRET") },
    { sql: /SELECT .*FOR UPDATE/s, rows: [third] }];
  assert.equal((await service.changeVaovaoFeature(ID, body, auth("ADMIN"))).periode.revision, 1);
  assert.equal((await service.changeVaovaoFeature(ID, { ...body, revision_mise_en_avant: 1 }, auth("PASTEUR"))).periode.revision, 2);
  assert.equal((await service.changeVaovaoFeature(ID, stop, auth("ADMIN"), true)).periode.date_arret, third.date_arret);
  await assert.rejects(service.changeVaovaoFeature(ID, stop, auth("ADMIN"), true), { code: "VAOVAO_FEATURE_CONFLICT" });
  assert.equal(pinCalls.length, 4);
  assert.equal(steps.length, 0);
});

test("notification list filters current rights before counting, and marking read locks article then notification", async () => {
  reset();
  const { id_compte_destinataire, contenu, motif, lien, ...dto } = notification;
  steps = [
    { sql: /SELECT count/, rows: [{ total: 1 }], check: (params, sql) => {
      assert.deepEqual(params, [ACCOUNT, true]);
      assert.match(sql, /a.date_suppression IS NULL/);
      assert.match(sql, /r.code IN \('ADMIN', 'PASTEUR'\)/);
    } },
    { sql: /ORDER BY n.date_creation/, rows: [dto], check: (_, sql) => assert.doesNotMatch(sql, /h.motif|a.contenu/) },
    { sql: /SELECT a.id AS id_article/, rows: [{ id_article: ID }] },
    { sql: /FOR UPDATE OF n/, rows: [dto] },
    { sql: /UPDATE public.vaovao_notification/, rows: [{ revision: 2, date_lecture: "2090-01-01T09:00:00Z" }] },
    { sql: /SELECT a.id AS id_article/, rows: [] },
  ];
  assert.deepEqual((await service.getVaovaoNotifications({ non_lues: "1" }, auth())).notifications, [dto]);
  assert.equal((await service.markVaovaoNotificationRead(NOTIFICATION, { revision: 1 }, auth())).revision, 2);
  assert.ok(calls.findIndex((sql) => sql.includes("FOR SHARE")) < calls.findIndex((sql) => sql.includes("FOR UPDATE OF n")));
  await assert.rejects(service.markVaovaoNotificationRead(NOTIFICATION, { revision: 1 }, auth("MEMBRE", OTHER)), { code: "VAOVAO_NOT_FOUND" });
  assert.equal(steps.length, 0);
});
