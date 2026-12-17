import assert from "node:assert/strict";
import { mock, test } from "node:test";

const ARTICLE = "20000000-0000-4000-8000-000000000001";
const AUTHOR = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000002";
const CATEGORY = "30000000-0000-4000-8000-000000000001";
const auth = (id = AUTHOR) => ({ compte: { id, role: "MEMBRE" } });
let query;
mock.module("../config/db.js", { defaultExport: {
  query: (...args) => query(...args),
  transaction: (work) => work(),
} });
const { recordVaovaoConsultation, getVaovaoStatistics } = await import("./vaovaoStatistics.service.js");

test("consultation inserts a database-local day and conflict-safe key, including the author", async () => {
  let instant = "2026-11-11T20:59:59.999Z";
  const keys = new Set();
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Indian/Antananarivo", year: "numeric", month: "2-digit", day: "2-digit",
  });
  query = async (sql, params) => {
    if (sql.startsWith("SELECT * FROM public.vaovao_article")) {
      assert.match(sql, /FOR SHARE/);
      return { rows: [{ statut: "PUBLIE", id_compte_auteur: AUTHOR }] };
    }
    assert.match(sql, /statement_timestamp\(\) AS instant/);
    assert.match(sql, /AT TIME ZONE 'Indian\/Antananarivo'\)::date/);
    assert.match(sql, /ON CONFLICT \(id_article, id_compte, jour_local\) DO NOTHING/);
    keys.add([...params, formatter.format(new Date(instant))].join("/"));
    return { rows: [] };
  };
  await Promise.all(Array.from({ length: 8 }, () => recordVaovaoConsultation(ARTICLE, auth())));
  assert.deepEqual([...keys], [ARTICLE + "/" + AUTHOR + "/2026-11-11"]);
  await recordVaovaoConsultation(ARTICLE, auth(OTHER));
  instant = "2026-11-11T21:00:00.000Z";
  await recordVaovaoConsultation(ARTICLE, auth());
  assert.equal(keys.size, 3);
  assert.ok(keys.has(ARTICLE + "/" + AUTHOR + "/2026-11-12"));
});

test("private and deleted articles are denied before insertion; archived public reads are eligible", async () => {
  for (const row of [null, { statut: "BROUILLON" }, { statut: "EN_ATTENTE" },
    { statut: "A_CORRIGER" }, { statut: "REFUSE" }, { statut: "PUBLIE", date_suppression: "2026-11-11" }]) {
    query = async (sql) => {
      assert.match(sql, /^SELECT \*/);
      return { rows: row ? [row] : [] };
    };
    await assert.rejects(recordVaovaoConsultation(ARTICLE, auth()), { code: "VAOVAO_NOT_FOUND" });
  }
  let inserted = false;
  query = async (sql) => {
    if (sql.startsWith("SELECT")) return { rows: [{ statut: "ARCHIVE" }] };
    assert.match(sql, /^INSERT INTO public.vaovao_consultation/);
    inserted = true;
    return { rows: [] };
  };
  await recordVaovaoConsultation(ARTICLE, auth());
  assert.equal(inserted, true);
});

test("missing consultation storage returns the explicit unavailable code", async () => {
  query = async (sql) => {
    if (sql.startsWith("SELECT")) return { rows: [{ statut: "PUBLIE" }] };
    throw Object.assign(new Error("absent"), { code: "42P01" });
  };
  await assert.rejects(recordVaovaoConsultation(ARTICLE, auth()), { code: "VAOVAO_CONSULTATIONS_UNAVAILABLE" });
});

test("statistics filter the public cohort and aggregate visible counts across categories and months", async () => {
  query = async (sql, params) => {
    if (sql.startsWith("SET TRANSACTION")) {
      assert.match(sql, /REPEATABLE READ READ ONLY/);
      return { rows: [] };
    }
    if (sql.includes("to_regclass")) return { rows: [{ consultations: true, commentaires: true }] };
    assert.deepEqual(params, [CATEGORY, "2026-10-01", "2026-11-30", "mg"]);
    assert.match(sql, /a.statut IN \('PUBLIE', 'ARCHIVE'\) AND a.date_suppression IS NULL/);
    assert.match(sql, /s.numero_soumission = a.numero_derniere_soumission/);
    assert.match(sql, /m.etat IN \('A_MODERER', 'VALIDE'\)/);
    assert.match(sql, /\$3::date \+ 1/);
    assert.doesNotMatch(sql, /s.contenu|a.id_compte_auteur|m.contenu|v.id_compte/);
    return { rows: [
      { id: ARTICLE, id_categorie: CATEGORY, categorie_libelle: "Fiombonana", date_publication: "2026-11-11", consultations: 3, commentaires: 2 },
      { id: OTHER, id_categorie: CATEGORY, categorie_libelle: "Fiombonana", date_publication: "2026-10-29", consultations: 5, commentaires: 1 },
    ] };
  };
  const result = await getVaovaoStatistics({ categorie: CATEGORY, du: "2026-10-01", au: "2026-11-30", lang: "mg" }, auth());
  assert.deepEqual(result.totaux, { articles: 2, consultations: 8, commentaires: 3 });
  assert.equal(result.categories[0].consultations, 8);
  assert.deepEqual(result.periodes.map((row) => [row.mois, row.articles]), [["2026-11", 1], ["2026-10", 1]]);
});

test("unavailable metrics remain null even with zero articles and missing tables are never queried", async () => {
  query = async (sql) => {
    if (sql.startsWith("SET TRANSACTION")) return { rows: [] };
    if (sql.includes("to_regclass")) return { rows: [{ consultations: false, commentaires: false }] };
    assert.doesNotMatch(sql, /FROM public.vaovao_(consultation|commentaire)/);
    assert.match(sql, /NULL::integer AS consultations, NULL::integer AS commentaires/);
    return { rows: [] };
  };
  const result = await getVaovaoStatistics({}, auth());
  assert.deepEqual(result.totaux, { articles: 0, consultations: null, commentaires: null });
  assert.deepEqual(result.disponibilite, { consultations: false, commentaires: false });
});

test("statistics and tracking require authentication and reject invalid or caller-supplied scope", async () => {
  query = async () => assert.fail("unexpected query");
  await assert.rejects(getVaovaoStatistics({}, null), { code: "AUTH_REQUIRED" });
  await assert.rejects(recordVaovaoConsultation(ARTICLE, null), { code: "AUTH_REQUIRED" });
  for (const filters of [{ statut: "BROUILLON" }, { id_compte: OTHER }, { du: "2026-02-30" }, { du: "2026-11-12", au: "2026-11-11" }]) {
    await assert.rejects(getVaovaoStatistics(filters, auth()), { code: "VAOVAO_INVALID" });
  }
});
