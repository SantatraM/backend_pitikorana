import assert from "node:assert/strict";
import { test, mock, after } from "node:test";
import { once } from "node:events";
import { readFile } from "node:fs/promises";

const ID = "20000000-0000-4000-8000-000000000001";
const OWNER = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000002";
const CATEGORY = "30000000-0000-4000-8000-000000000001";
const owner = { compte: { id: OWNER, role: "MEMBRE" } };
const other = { compte: { id: OTHER, role: "ADMIN" } };
const article = { id: ID, id_compte_auteur: OWNER, statut: "PUBLIE", revision: 3,
  numero_derniere_soumission: 1, date_suppression: null, titre: "PRIVATE WORKING COPY" };
let steps = [], calls = [], tail = Promise.resolve();
const database = {
  async query(sql, params = []) {
    calls.push({ sql, params });
    const step = steps.shift();
    assert.ok(step, `Unexpected query ${sql}`);
    assert.match(sql, step.sql);
    step.check?.(params, sql);
    if (step.error) throw step.error;
    return { rows: step.rows ?? [] };
  },
  async transaction(work) {
    const previous = tail;
    let release;
    tail = new Promise((resolve) => { release = resolve; });
    await previous;
    calls.push({ sql: "BEGIN" });
    try { const value = await work(); calls.push({ sql: "COMMIT" }); return value; }
    catch (error) { calls.push({ sql: "ROLLBACK" }); throw error; }
    finally { release(); }
  },
};
mock.module("../config/db.js", { defaultExport: database });
mock.module("../middlewares/auth.middleware.js", { namedExports: {
  requireAuth(req, res, next) {
    if (!req.headers["x-local-test-auth"]) return res.status(401).json({ success: false });
    req.auth = req.headers["x-local-test-auth"] === "owner" ? owner : other;
    next();
  },
} });
mock.module("./storage.service.js", { namedExports: {
  getStorageBucketInfo() { assert.fail("storage access"); },
  uploadStorageObject() { assert.fail("storage access"); },
  downloadStorageObject() { assert.fail("storage access"); },
} });
const service = await import("./vaovaoPublications.service.js");
const archive = await import("./vaovaoArchive.service.js");
const { normalizeVaovaoPublicationList } = await import("./vaovaoValidation.js");
const { getVaovaoCategories } = await import("./vaovao.service.js");
async function scripted(expected, work) {
  steps = [...expected]; calls = [];
  try { return await work(); } finally { assert.equal(steps.length, 0); }
}
const lock = (row = article) => ({ sql: /SELECT \* FROM public.vaovao_article.*FOR SHARE/s, rows: row ? [row] : [] });

test("historical filters can include inactive categories without changing editor defaults", async () => {
  await scripted([{ sql: /WHERE true ORDER BY c.ordre/, rows: [{ id: CATEGORY, libelle: "Ancienne catégorie" }] }], async () => {
    const result = await getVaovaoCategories(owner, "fr", "1");
    assert.equal(result[0].libelle, "Ancienne catégorie");
  });
  await scripted([], () => assert.rejects(getVaovaoCategories(owner, "fr", "yes"), { code: "VAOVAO_INVALID" }));
});

test("publication filters validate dates, language, IDs and pagination before database access", () => {
  const input = normalizeVaovaoPublicationList({ page: "2", limit: "5", langue: "mg", lang: "fr", du: "2024-02-29", au: "2024-03-01", categorie: CATEGORY });
  assert.equal(input.page, 2); assert.equal(input.language, "mg"); assert.equal(input.from, "2024-02-29");
  for (const query of [{ du: "2025-02-29" }, { au: "2026-13-01" }, { du: "2026-03-01", au: "2026-02-01" },
    { langue: "en" }, { categorie: "invalid" }, { page: "0" }, { limit: "51" }, { statut: "BROUILLON" }, { du: ["2026-01-01"] }]) {
    assert.throws(() => normalizeVaovaoPublicationList(query), { code: "VAOVAO_INVALID" });
  }
});

test("publications and archives require authentication", async () => {
  await scripted([], async () => {
    await assert.rejects(service.listVaovaoPublications({}, null), { code: "AUTH_REQUIRED" });
    await assert.rejects(service.getVaovaoPublication(ID, "fr", null), { code: "AUTH_REQUIRED" });
    await assert.rejects(service.getVaovaoAuthorReasons(ID, {}, null), { code: "AUTH_REQUIRED" });
  });
});

test("published/archived lists use only snapshots, exclude deleted articles and bind all filters", async () => {
  for (const archived of [false, true]) {
    await scripted([{ sql: /^SET TRANSACTION.*READ ONLY/ },
      { sql: /SELECT count/, rows: [{ total: 7 }], check: (params, sql) => {
        assert.deepEqual(params, [archived ? "ARCHIVE" : "PUBLIE", CATEGORY, "mg", "2026-01-01", "2026-02-28", "fête"]);
        assert.match(sql, /a.date_suppression IS NULL/); assert.match(sql, /s.id_categorie = \$2/);
        assert.match(sql, /lower\(l.code\) = \$3/);
        assert.match(sql, /\(\$5::date \+ 1\)::timestamp AT TIME ZONE 'Indian\/Antananarivo'/);
        assert.equal(/a\.(titre|resume|contenu|id_categorie|id_langue)/.test(sql), false);
      } }, { sql: /SELECT publication\.\*/, rows: [{ id: ID, titre: "Snapshot", categorie_libelle: "Libellé courant" }], check: (params, sql) => {
        assert.deepEqual(params.slice(6), [5, 5, "fr"]);
        assert.match(sql, /public.vaovao_categorie_traduction/); assert.match(sql, /ORDER BY publication.date_publication DESC, publication.id DESC/);
        assert.equal(sql.includes("c.actif"), false);
      } }], async () => {
      const result = await service.listVaovaoPublications({ page: "2", limit: "5", categorie: CATEGORY, langue: "mg", du: "2026-01-01", au: "2026-02-28", q: "fête", lang: "fr" }, owner, archived);
      assert.equal(result.pagination.total_pages, 2); assert.equal(result.articles[0].titre, "Snapshot");
      assert.equal(JSON.stringify(result).includes("PRIVATE"), false);
    });
  }
});

test("published detail excludes every private state even for the author and ADMIN", async () => {
  for (const actor of [owner, other]) for (const statut of ["BROUILLON", "EN_ATTENTE", "A_CORRIGER", "REFUSE"]) {
    await scripted([lock({ ...article, statut })], () => assert.rejects(service.getVaovaoPublication(ID, "fr", actor), { code: "VAOVAO_NOT_FOUND" }));
  }
  await scripted([lock({ ...article, date_suppression: "2026-11-01" })], () => assert.rejects(service.getVaovaoPublication(ID, "fr", owner), { code: "VAOVAO_NOT_FOUND" }));
});

test("published and archived details return the approved snapshot, protected references and current category", async () => {
  for (const statut of ["PUBLIE", "ARCHIVE"]) await scripted([lock({ ...article, statut }),
    { sql: /FROM public.vaovao_soumission WHERE/, rows: [{ titre: "Approved snapshot", id_categorie: CATEGORY }] },
    { sql: /FROM public.vaovao_soumission_media sm/, rows: [] },
    { sql: /FROM public.vaovao_categorie c/, rows: [{ code: "VIE", libelle: "Vie actuelle" }] }], async () => {
    const result = await service.getVaovaoPublication(ID, "fr", owner);
    assert.equal(result.titre, "Approved snapshot"); assert.equal(result.source, "SOUMISSION");
    assert.equal(result.actions.modifier, false); assert.equal(result.categorie_libelle, "Vie actuelle");
  });
});

test("only the author reads decision reasons, never deleted articles or the full administrative journal", async () => {
  for (const row of [null, { ...article, date_suppression: "2026-11-01" }, { ...article, id_compte_auteur: OTHER }]) {
    await scripted([{ sql: /^SET TRANSACTION/ }, lock(row)], () => assert.rejects(service.getVaovaoAuthorReasons(ID, {}, owner), { code: "VAOVAO_NOT_FOUND" }));
  }
  await scripted([{ sql: /^SET TRANSACTION/ }, lock()], () => assert.rejects(service.getVaovaoAuthorReasons(ID, {}, other), { code: "VAOVAO_NOT_FOUND" }));
  await scripted([{ sql: /^SET TRANSACTION/ }, lock(), { sql: /SELECT count/, rows: [{ total: 1 }] },
    { sql: /SELECT numero_soumission, action, motif, date_action/, rows: [{ numero_soumission: 1, action: "REFUS", motif: "Précisez les dates" }], check: (params, sql) => {
      assert.deepEqual(params, [ID, 20, 0]); assert.match(sql, /action IN \('CORRECTION', 'REFUS'\)/);
      assert.equal(/SELECT.*(id_compte_acteur|contenu|revision_article)/s.test(sql), false);
    } }], async () => {
    const result = await service.getVaovaoAuthorReasons(ID, {}, owner);
    assert.equal(result.decisions[0].motif, "Précisez les dates"); assert.equal(result.pagination.total, 1);
  });
});

function archiveSteps(error) {
  return [{ sql: /SELECT id.*FOR UPDATE SKIP LOCKED/s, rows: [{ id: ID }], check: (params, sql) => {
    assert.deepEqual(params, [100]); assert.match(sql, /statut = 'PUBLIE' AND date_suppression IS NULL/);
    assert.match(sql, /date_archivage_prevue <= statement_timestamp\(\)/);
  } }, { sql: /UPDATE public.vaovao_article/, rows: [{ id: ID }], check: (_, sql) => {
    assert.match(sql, /revision = revision \+ 1/); assert.match(sql, /statut = 'ARCHIVE'/);
    assert.match(sql, /date_modification \+ interval '1 microsecond'/);
  } }, { sql: /INSERT INTO public.vaovao_historique/, error, check: (_, sql) => {
    assert.match(sql, /SELECT id, NULL, numero_derniere_soumission, revision/);
    assert.match(sql, /'ARCHIVAGE', 'PUBLIE', 'ARCHIVE', date_modification/);
  } }];
}

test("archiving is atomic, concurrent requests serialize safely and later runs are idempotent", async () => {
  // The mock serializes transactions; PostgreSQL SKIP LOCKED itself requires a DB integration test.
  await scripted([...archiveSteps(), { sql: /SELECT id/, rows: [] }], async () => {
    const results = await Promise.all([archive.archiveDueVaovaoArticles(), archive.archiveDueVaovaoArticles()]);
    assert.deepEqual(results.map((result) => result.archived), [1, 0]);
    assert.equal(calls.filter(({ sql }) => sql.startsWith("INSERT INTO")).length, 1);
    assert.equal(calls.filter(({ sql }) => sql === "COMMIT").length, 2);
  });
  await scripted([{ sql: /SELECT id/, rows: [] }], async () => assert.equal((await archive.archiveDueVaovaoArticles()).archived, 0));
});

test("an audit insertion failure rolls back archiving and a later retry can succeed", async () => {
  await scripted(archiveSteps(new Error("simulated audit failure")), async () => {
    await assert.rejects(archive.archiveDueVaovaoArticles(), /audit failure/);
    assert.equal(calls.at(-1).sql, "ROLLBACK");
  });
  await scripted(archiveSteps(), async () => assert.equal((await archive.archiveDueVaovaoArticles()).archived, 1));
});

test("the reusable job stops after an incomplete batch without starting another transaction", async () => {
  await scripted(archiveSteps(), async () => {
    assert.deepEqual(await archive.runVaovaoArchiveJob(), { archived: 1, batch_limit_reached: false });
    assert.equal(calls.filter(({ sql }) => sql === "BEGIN").length, 1);
  });
  await assert.rejects(archive.archiveDueVaovaoArticles({ limit: 0 }), RangeError);
});

test("six calendar months keep the Malagasy local hour and clamp the day (SQL contract, no PostgreSQL execution)", async () => {
  const source = await readFile(new URL("./vaovaoAdmin.service.js", import.meta.url), "utf8");
  const schema = await readFile(new URL("../../database/28_vaovao_v1.sql", import.meta.url), "utf8");
  assert.match(source, /h.instant AT TIME ZONE 'Indian\/Antananarivo'\) \+ interval '6 months'/);
  assert.match(schema, /NEW.date_publication at time zone 'Indian\/Antananarivo'\) \+ interval '6 months'/);
  // Independent expected calendar cases document the required PostgreSQL result;
  // they do not claim to execute or verify PostgreSQL's interval implementation.
  const cases = [["2026-08-31T21:30:00Z", "2027-02-28T21:30:00.000Z"],
    ["2027-08-31T07:00:00Z", "2028-02-29T07:00:00.000Z"],
    ["2026-08-31T07:00:00Z", "2027-02-28T07:00:00.000Z"]];
  for (const [instant, expected] of cases) {
    const local = new Date(Date.parse(instant) + 3 * 3600000);
    const targetMonth = local.getUTCMonth() + 6;
    const last = new Date(Date.UTC(local.getUTCFullYear(), targetMonth + 1, 0)).getUTCDate();
    const result = new Date(Date.UTC(local.getUTCFullYear(), targetMonth, Math.min(local.getUTCDate(), last), local.getUTCHours() - 3, local.getUTCMinutes()));
    assert.equal(result.toISOString(), expected);
  }
});

const { default: express } = await import("express");
const { createVaovaoRouter } = await import("../routes/vaovao.routes.js");
const app = express(); app.use("/api/vaovao", createVaovaoRouter());
const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
after(() => new Promise((resolve) => server.close(resolve)));
const base = `http://127.0.0.1:${server.address().port}/api/vaovao`;
test("HTTP publication/archive/reasons routes are authenticated and errors remain module-scoped", async () => {
  for (const path of ["/publications", "/archives", `/publications/${ID}`, `/articles/${ID}/motifs`]) {
    const result = await fetch(base + path); assert.equal(result.status, 401);
    assert.equal(result.headers.get("cache-control"), "no-store");
  }
  const invalid = await fetch(base + "/publications?du=2026-02-31", { headers: { "x-local-test-auth": "owner" } });
  assert.equal(invalid.status, 400); assert.equal((await invalid.json()).code, "VAOVAO_INVALID");
});

test("HTTP lists dispatch the exact published/archive state and author-only reasons reject other managers", async () => {
  for (const [path, status] of [["/publications", "PUBLIE"], ["/archives", "ARCHIVE"]]) {
    await scripted([{ sql: /^SET TRANSACTION/ }, { sql: /SELECT count/, rows: [{ total: 1 }], check: (params) => assert.equal(params[0], status) },
      { sql: /SELECT publication/, rows: [{ id: ID, titre: "Public snapshot", statut: status }] }], async () => {
      const result = await fetch(base + path, { headers: { "x-local-test-auth": "owner" } });
      assert.equal(result.status, 200); assert.equal(result.headers.get("cache-control"), "no-store");
      assert.equal((await result.json()).data.articles[0].statut, status);
    });
  }
  await scripted([{ sql: /^SET TRANSACTION/ }, lock()], async () => {
    const result = await fetch(`${base}/articles/${ID}/motifs`, { headers: { "x-local-test-auth": "other" } });
    assert.equal(result.status, 404); assert.equal(JSON.stringify(await result.json()).includes("PRIVATE"), false);
  });
});

test("automatic execution adapters are present without configuring or claiming a live trigger", async () => {
  const worker = await readFile(new URL("../worker.js", import.meta.url), "utf8");
  const config = await readFile(new URL("../../wrangler.jsonc", import.meta.url), "utf8");
  assert.match(worker, /scheduled\(_event, env, context\)/);
  assert.match(worker, /context.waitUntil\(runScheduledVaovaoArchive\(env\)\)/);
  assert.equal(config.includes('"crons"'), false);
});
