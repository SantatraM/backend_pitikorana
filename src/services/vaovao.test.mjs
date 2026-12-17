import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { once } from "node:events";
import { readFile } from "node:fs/promises";

const OWNER = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000002";
const ARTICLE = "20000000-0000-4000-8000-000000000001";
const CATEGORY = "30000000-0000-4000-8000-000000000001";
const LANGUAGE = "40000000-0000-4000-8000-000000000001";
const MEDIA = "50000000-0000-4000-8000-000000000001";
const owner = { compte: { id: OWNER, role: "MEMBRE" } };
const other = { compte: { id: OTHER, role: "MEMBRE" } };
const admin = { compte: { id: OTHER, role: "ADMIN" } };
const pasteur = { compte: { id: OTHER, role: "PASTEUR" } };
const bureau = { compte: { id: OTHER, role: "BUREAU_ZANAKA_AMPIELEZANA" } };
const emptyContent = { version: 1, blocs: [] };
const paragraph = (texte) => ({ version: 1, blocs: [{ type: "paragraphe", fragments: [{ texte }] }] });

function article(overrides = {}) {
  return {
    id: ARTICLE, id_compte_auteur: OWNER, titre: "Copie privée", resume: "Résumé privé",
    contenu: paragraph("Texte privé"), id_langue: LANGUAGE, id_categorie: CATEGORY,
    statut: "BROUILLON", revision: 1, numero_derniere_soumission: null,
    date_creation: "2026-11-07T08:00:00.000Z", date_modification: "2026-11-07T08:00:00.000Z",
    date_publication: null, date_archivage_prevue: null, date_archivage: null,
    date_suppression: null, id_compte_suppression: null, ...overrides,
  };
}

function snapshot() {
  return { titre: "Version soumise", resume: "Résumé soumis", contenu: paragraph("Texte soumis"),
    id_langue: LANGUAGE, id_categorie: CATEGORY, revision_article: 2,
    date_soumission: "2026-11-07T08:10:00.000Z" };
}

let pending = [];
let operations = [];
let transactionTail = Promise.resolve();
const fakeDatabase = {
  async query(sql, params = []) {
    operations.push(sql);
    const step = pending.shift();
    assert.ok(step, `Unexpected database access: ${sql}`);
    assert.match(sql, step.sql);
    step.check?.(params, sql);
    if (step.error) throw step.error;
    return { rows: step.rows ?? [] };
  },
  async transaction(work) {
    // Serialize simulated transactions to exercise stale requests after a lock
    // wait. This models the article lock, not PostgreSQL's implementation.
    const previous = transactionTail;
    let release;
    transactionTail = new Promise((resolve) => { release = resolve; });
    await previous;
    operations.push("BEGIN");
    try {
      const result = await work();
      operations.push("COMMIT");
      return result;
    } catch (error) {
      operations.push("ROLLBACK");
      throw error;
    } finally {
      release();
    }
  },
};
mock.module("../config/db.js", { defaultExport: fakeDatabase });
// Only the authenticated context is simulated. Requests lacking it are rejected
// before parsing or services, without invoking Supabase.
mock.module("../middlewares/auth.middleware.js", { namedExports: {
  requireAuth(req, res, next) {
    if (req.headers["x-local-test-auth"] !== "owner") {
      return res.status(401).json({ success: false, message: "Authentification requise" });
    }
    req.auth = owner;
    return next();
  },
} });

let storageCalls = [];
let bucketPublic = false;
let downloadedBytes = new Uint8Array();
mock.module("./storage.service.js", { namedExports: {
  async getStorageBucketInfo(bucket) { storageCalls.push(["bucket", bucket]); return { id: bucket, public: bucketPublic }; },
  async uploadStorageObject(bucket, path, bytes, mime) { storageCalls.push(["upload", bucket, path, bytes, mime]); },
  async downloadStorageObject(bucket, path) { storageCalls.push(["download", bucket, path]); return downloadedBytes; },
} });

const service = await import("./vaovao.service.js");
const validation = await import("./vaovaoValidation.js");
const mediaService = await import("./vaovaoMedia.service.js");
const fileService = await import("./vaovaoFile.service.js");
const { runWithRequestContext } = await import("../config/requestContext.js");
const { processImageWithSharp } = await import("../runtime/node/imageProcessor.node.js");
const { default: sharp } = await import("sharp");

async function scripted(steps, work) {
  pending = [...steps];
  operations = [];
  storageCalls = [];
  bucketPublic = false;
  try { return await work(); }
  finally { assert.equal(pending.length, 0, "Unconsumed simulated queries"); }
}
const locked = (row, lock = "UPDATE") => ({ sql: new RegExp(`SELECT \\* FROM public.vaovao_article${lock ? `[\\s\\S]*FOR ${lock}` : "[^]*WHERE id = \\$1$"}`),
  rows: row ? [row] : [], check: (params) => assert.deepEqual(params, [ARTICLE]) });
const activeMedia = { sql: /FROM public\.vaovao_media.*date_retrait IS NULL/s, rows: [] };
const errorCode = (code) => (error) => error.code === code;

test("all services require a connected account before database access", async () => {
  await scripted([], async () => {
    await assert.rejects(service.createVaovaoDraft({}, null), errorCode("AUTH_REQUIRED"));
    await assert.rejects(service.getVaovaoCategories(null), errorCode("AUTH_REQUIRED"));
    await assert.rejects(service.getVaovaoArticle(ARTICLE, null), errorCode("AUTH_REQUIRED"));
  });
});

test("categories use the requested language, French fallback and active filter", async () => {
  const categories = [{ id: CATEGORY, code: "VIE", libelle: "Fiainana", ordre: 1 }];
  await scripted([{ sql: /WHERE c\.actif/, rows: categories, check: (params, sql) => {
    assert.deepEqual(params, ["mg"]);
    assert.match(sql, /lower\(l.code\) IN \(\$1, 'fr'\)/);
  } }], async () => assert.deepEqual(await service.getVaovaoCategories(owner, "mg"), categories));
});

test("every authenticated role can create an incomplete draft with server-owned identity", async () => {
  for (const role of ["MEMBRE", "ADMIN", "PASTEUR", "BUREAU_ZANAKA_AMPIELEZANA"]) {
    const row = article({ titre: null, resume: null, contenu: null, id_langue: null, id_categorie: null });
    await scripted([{ sql: /INSERT INTO public\.vaovao_article/, rows: [row], check: (params) =>
      assert.deepEqual(params, [OWNER, null, null, null, null, null]) }, activeMedia], async () => {
      const result = await service.createVaovaoDraft({}, { compte: { id: OWNER, role } });
      assert.equal(result.statut, "BROUILLON");
      assert.equal(result.revision, 1);
      assert.equal(result.source, "COPIE_TRAVAIL");
      assert.equal(result.actions.modifier, true);
      assert.equal(operations.at(-1), "COMMIT");
    });
  }
});

test("protected fields, malformed identifiers and missing revisions are rejected", async () => {
  for (const body of [{ statut: "PUBLIE" }, { id_compte_auteur: OTHER }, { revision: 1 },
    { id_categorie: "bad" }, { titre: "x".repeat(201) }, { resume: "x\0y" }, null, []]) {
    await scripted([], async () => assert.rejects(service.createVaovaoDraft(body, owner), errorCode("VAOVAO_INVALID")));
  }
  await scripted([], async () => {
    await assert.rejects(service.updateVaovaoDraft(ARTICLE, { titre: "x" }, owner), errorCode("VAOVAO_INVALID"));
    await assert.rejects(service.updateVaovaoDraft(ARTICLE, { revision: "1", titre: "x" }, owner), errorCode("VAOVAO_INVALID"));
    await assert.rejects(service.getVaovaoArticle("bad", owner), errorCode("VAOVAO_INVALID"));
  });
});

test("progressive updates preserve missing fields and accept explicit null resets", async () => {
  for (const statut of ["BROUILLON", "A_CORRIGER", "REFUSE"]) {
    const row = article({ statut, numero_derniere_soumission: statut === "BROUILLON" ? null : 1 });
    await scripted([locked(row), { sql: /UPDATE public\.vaovao_article/, rows: [{ ...row, titre: "Nouveau", id_categorie: null, revision: 2 }],
      check: (params, sql) => {
        assert.equal(params[0], "Nouveau");
        assert.equal(params[1], row.resume);
        assert.deepEqual(JSON.parse(params[2]), row.contenu);
        assert.equal(params[4], null);
        assert.equal(params[6], 1);
        assert.match(sql, /revision = revision \+ 1/);
      } }, activeMedia], async () => {
      const result = await service.updateVaovaoDraft(ARTICLE, { revision: 1, titre: "Nouveau", id_categorie: null }, owner);
      assert.equal(result.revision, 2);
    });
  }
});

test("a stale save rolls back without writing", async () => {
  await scripted([locked(article({ revision: 2 }))], async () => {
    await assert.rejects(service.updateVaovaoDraft(ARTICLE, { revision: 1, titre: "Ancien" }, owner), errorCode("VAOVAO_REVISION_CONFLICT"));
    assert.equal(operations.at(-1), "ROLLBACK");
    assert.equal(operations.some((sql) => sql.startsWith("UPDATE")), false);
  });
});

test("pending, published and archived articles cannot be edited even by their author", async () => {
  for (const statut of ["EN_ATTENTE", "PUBLIE", "ARCHIVE"]) {
    await scripted([locked(article({ statut, numero_derniere_soumission: 1 }))], async () =>
      assert.rejects(service.updateVaovaoDraft(ARTICLE, { revision: 1, titre: "Modifié" }, owner), errorCode("VAOVAO_STATE_INVALID")));
  }
});

test("ADMIN and PASTEUR cannot read or edit another author's never-submitted draft", async () => {
  for (const actor of [admin, pasteur]) {
    await scripted([locked(article(), "SHARE")], async () =>
      assert.rejects(service.getVaovaoArticle(ARTICLE, actor), errorCode("VAOVAO_NOT_FOUND")));
    await scripted([locked(article())], async () =>
      assert.rejects(service.updateVaovaoDraft(ARTICLE, { revision: 1, titre: "Volé" }, actor), errorCode("VAOVAO_NOT_FOUND")));
  }
});

test("administrative detail exposes the snapshot, never private corrections or active media", async () => {
  for (const actor of [admin, pasteur]) {
    for (const statut of ["EN_ATTENTE", "A_CORRIGER", "REFUSE"]) {
      await scripted([locked(article({ statut, numero_derniere_soumission: 1 }), "SHARE"),
        { sql: /FROM public\.vaovao_soumission WHERE/, rows: [snapshot()] },
        { sql: /FROM public\.vaovao_soumission_media sm/, rows: [] }], async () => {
        const result = await service.getVaovaoArticle(ARTICLE, actor);
        assert.equal(result.titre, "Version soumise");
        assert.deepEqual(result.contenu, snapshot().contenu);
        assert.equal(result.source, "SOUMISSION");
        assert.equal(JSON.stringify(result).includes("privé"), false);
        assert.equal(result.actions.modifier, false);
      });
    }
  }
});

test("BUREAU and ordinary third parties have no administrative visibility", async () => {
  for (const actor of [bureau, other]) {
    await scripted([locked(article({ statut: "A_CORRIGER", numero_derniere_soumission: 1 }), "SHARE")], async () =>
      assert.rejects(service.getVaovaoArticle(ARTICLE, actor), errorCode("VAOVAO_NOT_FOUND")));
  }
});

test("published and archived detail always uses the approved version, including for its author", async () => {
  for (const actor of [owner, other]) {
    for (const statut of ["PUBLIE", "ARCHIVE"]) {
      await scripted([locked(article({ statut, numero_derniere_soumission: 1 }), "SHARE"),
        { sql: /FROM public\.vaovao_soumission WHERE/, rows: [snapshot()] },
        { sql: /FROM public\.vaovao_soumission_media sm/, rows: [{ id: MEDIA, type_media: "PDF" }] }], async () => {
        const result = await service.getVaovaoArticle(ARTICLE, actor);
        assert.equal(result.titre, "Version soumise");
        assert.equal(result.actions.modifier, false);
        assert.equal(JSON.stringify(result).includes("cle_stockage"), false);
      });
    }
  }
});

test("deleted articles expose neither text nor media to any role", async () => {
  for (const actor of [owner, other, admin, pasteur]) {
    await scripted([locked(article({ date_suppression: "2026-11-07T09:00:00Z" }), "SHARE")], async () =>
      assert.rejects(service.getVaovaoArticle(ARTICLE, actor), errorCode("VAOVAO_NOT_FOUND")));
  }
});

test("mine is scoped to the account, filtered, bounded and consistently paginated", async () => {
  await scripted([{ sql: /^SET TRANSACTION/ }, { sql: /SELECT count/, rows: [{ total: 61 }], check: (params, sql) => {
    assert.deepEqual(params, [OWNER, "REFUSE", "%_"]);
    assert.match(sql, /a.id_compte_auteur = \$1 AND a.date_suppression IS NULL/);
  } }, { sql: /LIMIT \$4 OFFSET \$5/, rows: [{ id: ARTICLE, statut: "REFUSE" }], check: (params) =>
    assert.deepEqual(params, [OWNER, "REFUSE", "%_", 20, 40]) }], async () => {
    const result = await service.getMyVaovaoArticles({ statut: "REFUSE", q: "%_", page: "3" }, owner);
    assert.deepEqual(result.pagination, { page: 3, limit: 20, total: 61, total_pages: 4 });
    assert.equal(result.articles[0].actions.modifier, true);
  });
  for (const query of [{ page: "0" }, { page: ["1"] }, { limit: "51" }, { statut: "OTHER" }, { id_compte_auteur: OTHER }]) {
    await scripted([], async () => assert.rejects(service.getMyVaovaoArticles(query, owner), errorCode("VAOVAO_INVALID")));
  }
});

test("logical deletion and its exact-timestamp event are in one transaction", async () => {
  for (const actor of [owner, admin, pasteur]) {
    const ownDraft = article({ id_compte_auteur: actor.compte.id });
    await scripted([locked(ownDraft, ""), locked(ownDraft), { sql: /UPDATE public\.vaovao_article/, rows: [{ id: ARTICLE }], check: (params, sql) => {
      assert.deepEqual(params, [ARTICLE, actor.compte.id, 1]);
      assert.equal((sql.match(/greatest\(statement_timestamp\(\)/g) ?? []).length, 2);
    } }, { sql: /INSERT INTO public\.vaovao_historique/, check: (params, sql) => {
      assert.deepEqual(params, [ARTICLE, actor.compte.id]);
      assert.match(sql, /'SUPPRESSION'/);
      assert.match(sql, /statut, statut, date_modification FROM public.vaovao_article/);
    } }], async () => {
      await service.deleteVaovaoArticle(ARTICLE, {}, actor);
      assert.equal(operations.at(-1), "COMMIT");
    });
  }
});

test("delete retries are idempotent; a provided stale revision conflicts", async () => {
  await scripted([locked(article({ date_suppression: "2026-11-07T09:00:00Z", revision: 2 }), "")], async () =>
    service.deleteVaovaoArticle(ARTICLE, { revision: 1 }, owner));
  await scripted([locked(article({ revision: 2 }), "")], async () =>
    assert.rejects(service.deleteVaovaoArticle(ARTICLE, { revision: 1 }, owner), errorCode("VAOVAO_REVISION_CONFLICT")));
  await scripted([locked(null, "")], async () => service.deleteVaovaoArticle(ARTICLE, {}, admin));
  for (const actor of [other, bureau]) {
    await scripted([locked(article(), "")], async () =>
      assert.rejects(service.deleteVaovaoArticle(ARTICLE, {}, actor), errorCode("VAOVAO_NOT_FOUND")));
  }
});

test("failure to write the deletion event aborts the transaction", async () => {
  const failure = Object.assign(new Error("simulated event rejection"), { code: "23514" });
  await scripted([locked(article(), ""), locked(article()), { sql: /UPDATE public\.vaovao_article/, rows: [{ id: ARTICLE }] },
    { sql: /INSERT INTO public\.vaovao_historique/, error: failure }], async () => {
    await assert.rejects(service.deleteVaovaoArticle(ARTICLE, {}, owner), (error) => error === failure);
    assert.equal(operations.at(-1), "ROLLBACK");
  });
});

test("invalid language/category and foreign or retired media cannot be saved", async () => {
  await scripted([{ sql: /FROM public\.langue/, rows: [] }], async () =>
    assert.rejects(service.createVaovaoDraft({ id_langue: LANGUAGE }, owner), errorCode("VAOVAO_INVALID")));
  await scripted([{ sql: /FROM public\.vaovao_categorie/, rows: [] }], async () =>
    assert.rejects(service.createVaovaoDraft({ id_categorie: CATEGORY }, owner), errorCode("VAOVAO_INVALID")));
  const content = { version: 1, blocs: [{ type: "image", idMedia: MEDIA }] };
  await scripted([locked(article()), { sql: /date_retrait IS NULL AND id = ANY/, rows: [] }], async () =>
    assert.rejects(service.updateVaovaoDraft(ARTICLE, { revision: 1, contenu: content }, owner), errorCode("VAOVAO_INVALID")));
});

test("JSON validation permits empty drafts and structured text, but no raw HTML or executable links", () => {
  assert.deepEqual(validation.validateVaovaoContent(emptyContent), []);
  validation.validateVaovaoContent(paragraph("<script>literal plain text</script>"));
  validation.validateVaovaoContent({ version: 1, blocs: [{ type: "liste", ordonnee: false,
    elements: [{ blocs: paragraph("Élément").blocs }] }] });
  for (const contenu of [{ version: 2, blocs: [] }, { version: 1, blocs: [{ type: "html", html: "<script>" }] },
    { version: 1, blocs: [{ type: "paragraphe", fragments: [{ texte: "x", lien: "javascript:alert(1)" }] }] },
    { version: 1, blocs: [{ type: "paragraphe", fragments: [{ texte: "x", marques: ["html"] }] }] },
    paragraph("x".repeat(262144)), { version: 1, blocs: Array(201).fill({ type: "citation", fragments: [] }) }]) {
    assert.throws(() => validation.validateVaovaoContent(contenu), errorCode("VAOVAO_INVALID"));
  }
});

// The route tests use Express and a loopback HTTP listener only. SQL and Auth
// remain mocked; these are not PostgreSQL or Supabase integration tests.
const { default: express } = await import("express");
const { createVaovaoRouter, isVaovaoRequest } = await import("../routes/vaovao.routes.js");
const { createVaovaoUploadMiddleware } = await import("../runtime/node/vaovaoUpload.middleware.js");
const routes = createVaovaoRouter({ mediaUploadMiddleware: createVaovaoUploadMiddleware() });
const app = express();
const mediaContext = { env: { VAOVAO_STORAGE_BUCKET: "configured-test-bucket" }, imageProcessor: processImageWithSharp };
app.use("/api/vaovao", (_req, _res, next) => runWithRequestContext(mediaContext, next), routes);
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
const base = `http://127.0.0.1:${server.address().port}/api/vaovao`;
async function request(path, options = {}) {
  const { unauthenticated, ...fetchOptions } = options;
  return fetch(`${base}${path}`, { ...fetchOptions,
    headers: { "Content-Type": "application/json", ...(unauthenticated ? {} : { "x-local-test-auth": "owner" }),
      ...fetchOptions.headers } });
}

test("all six routes authenticate before reading or parsing content", async () => {
  await scripted([], async () => {
    for (const [method, path] of [["GET", "/categories"], ["GET", "/mes-articles"], ["POST", "/articles"],
      ["GET", `/articles/${ARTICLE}`], ["PATCH", `/articles/${ARTICLE}`], ["DELETE", `/articles/${ARTICLE}`]]) {
      const response = await request(path, { method, unauthenticated: true,
        ...(method === "GET" ? {} : { body: "{malformed" }) });
      assert.equal(response.status, 401);
      assert.equal(response.headers.get("cache-control"), "no-store");
    }
  });
});

test("normal POST entry point accepts structured content above the global 100 KiB limit", async () => {
  const content = paragraph("x".repeat(140000));
  await scripted([{ sql: /INSERT INTO public\.vaovao_article/, rows: [article({ contenu: content })] }, activeMedia], async () => {
    const response = await request("/articles", { method: "POST", body: JSON.stringify({ contenu: content }) });
    assert.equal(response.status, 201);
    assert.deepEqual((await response.json()).data.contenu, content);
  });
});

test("malformed JSON and oversized requests have sanitized module errors", async () => {
  await scripted([], async () => {
    for (const [body, status] of [["{private_bad_json", 400], [JSON.stringify({ titre: "x".repeat(330000) }), 413]]) {
      const response = await request("/articles", { method: "POST", body });
      assert.equal(response.status, status);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(JSON.stringify(await response.json()).includes("private_bad_json"), false);
    }
  });
});

test("unsupported request character sets return 415 without database access", async () => {
  await scripted([], async () => {
    const response = await request("/articles", { method: "POST", body: "{}",
      headers: { "Content-Type": "application/json; charset=iso-8859-1" } });
    assert.equal(response.status, 415);
    assert.equal((await response.json()).code, "VAOVAO_INVALID");
  });
});

test("route revision conflicts and unavailable schema return explicit sanitized errors", async () => {
  await scripted([locked(article({ revision: 2 }))], async () => {
    const response = await request(`/articles/${ARTICLE}`, { method: "PATCH", body: JSON.stringify({ revision: 1, titre: "x" }) });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, "VAOVAO_REVISION_CONFLICT");
  });
  await scripted([{ sql: /FROM public\.vaovao_categorie/, error: Object.assign(new Error("sensitive SQL details"), { code: "42P01" }) }], async () => {
    const response = await request("/categories");
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.code, "VAOVAO_UNAVAILABLE");
    assert.equal(JSON.stringify(body).includes("sensitive"), false);
  });
});

test("normal DELETE entry point returns 204 and does not expose a removed resource", async () => {
  await scripted([locked(article(), ""), locked(article()), { sql: /UPDATE public\.vaovao_article/, rows: [{ id: ARTICLE }] },
    { sql: /INSERT INTO public\.vaovao_historique/ }], async () => {
    const response = await request(`/articles/${ARTICLE}`, { method: "DELETE", body: JSON.stringify({ revision: 1 }) });
    assert.equal(response.status, 204);
    assert.equal(await response.text(), "");
  });
});

test("app mounts VAOVAO and leaves its body parsing to the authenticated router", async () => {
  assert.equal(isVaovaoRequest("/API/VAOVAO/articles"), true);
  assert.equal(isVaovaoRequest("/api/vaovao-other"), false);
  const source = await readFile(new URL("../app.js", import.meta.url), "utf8");
  assert.match(source, /isInformationRequest\(req.path\) \|\| isVaovaoRequest\(req.path\)/);
  assert.match(source, /app.use\("\/api\/vaovao", vaovaoUploadMiddleware/);
});

function submissionSteps(row, count = 0) {
  const number = (row.numero_derniere_soumission ?? 0) + 1;
  const submitted = { ...row, statut: "EN_ATTENTE", revision: row.revision + 1, numero_derniere_soumission: number };
  return [locked(row), { sql: /FROM public\.langue/, rows: [{ id: LANGUAGE }] },
    { sql: /FROM public\.vaovao_categorie/, rows: [{ id: CATEGORY }] },
    { sql: /SELECT count\(\*\)/, rows: [{ total: count }] },
    { sql: /INSERT INTO public\.vaovao_soumission\s/, check: (params, sql) => {
      assert.deepEqual(params, [ARTICLE]);
      assert.match(sql, /revision \+ 1/);
      assert.match(sql, /greatest\(clock_timestamp/);
    } }, { sql: /INSERT INTO public\.vaovao_soumission_media/, check: (params, sql) => {
      assert.deepEqual(params, [ARTICLE, number]);
      assert.match(sql, /date_retrait IS NULL/);
    } }, { sql: /UPDATE public\.vaovao_article a/, rows: [submitted], check: (params, sql) => {
      assert.deepEqual(params, [ARTICLE, number, row.revision]);
      assert.match(sql, /date_modification = s.date_soumission/);
    } }, { sql: /INSERT INTO public\.vaovao_historique/, rows: [{ id: ARTICLE }], check: (params, sql) => {
      assert.deepEqual(params, [ARTICLE, OWNER, row.statut]);
      assert.match(sql, /'SOUMISSION'/);
      assert.match(sql, /date_modification FROM public.vaovao_article/);
      assert.match(sql, /RETURNING id/);
    } }, { sql: /to_regclass/, rows: [{ available: true }] },
    { sql: /INSERT INTO public\.vaovao_notification/, check: (params) => assert.deepEqual(params, [ARTICLE]) }, activeMedia];
}

test("valid submission freezes fields and all active media before advancing the pointer", async () => {
  const steps = submissionSteps(article(), 2);
  await scripted(steps, async () => {
    const result = await service.submitVaovaoArticle(ARTICLE, { revision: 1 }, owner);
    assert.equal(result.statut, "EN_ATTENTE");
    assert.equal(result.revision, 2);
    assert.equal(result.numero_derniere_soumission, 1);
    assert.equal(result.actions.modifier, false);
    assert.equal(operations.at(-1), "COMMIT");
  });
});

test("submission requires category, title, summary, structured content and language", async () => {
  for (const missing of ["titre", "resume", "contenu", "id_langue", "id_categorie"]) {
    await scripted([locked(article({ [missing]: null }))], async () => {
      await assert.rejects(service.submitVaovaoArticle(ARTICLE, { revision: 1 }, owner), (error) =>
        error.code === "VAOVAO_INCOMPLETE" && error.fields.includes(missing));
      assert.equal(operations.at(-1), "ROLLBACK");
    });
  }
  await scripted([locked(article({ contenu: paragraph("   ") }))], async () =>
    assert.rejects(service.submitVaovaoArticle(ARTICLE, { revision: 1 }, owner), errorCode("VAOVAO_INCOMPLETE")));
});

test("stale and concurrent submissions cannot create two snapshots", async () => {
  await scripted([locked(article({ revision: 2 }))], async () =>
    assert.rejects(service.submitVaovaoArticle(ARTICLE, { revision: 1 }, owner), errorCode("VAOVAO_REVISION_CONFLICT")));
  const pendingRow = article({ statut: "EN_ATTENTE", revision: 2, numero_derniere_soumission: 1 });
  await scripted([...submissionSteps(article()), locked(pendingRow)], async () => {
    const results = await Promise.allSettled([
      service.submitVaovaoArticle(ARTICLE, { revision: 1 }, owner),
      service.submitVaovaoArticle(ARTICLE, { revision: 1 }, owner),
    ]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(results.find((result) => result.status === "rejected").reason.code, "VAOVAO_STATE_INVALID");
    assert.equal(operations.filter((sql) => /INSERT INTO public\.vaovao_soumission\s/.test(sql)).length, 1);
  });
});

test("correction/refusal resubmits to the next immutable submission number", async () => {
  for (const statut of ["A_CORRIGER", "REFUSE"]) {
    const row = article({ statut, revision: 5, numero_derniere_soumission: 2 });
    await scripted(submissionSteps(row), async () => {
      const result = await service.submitVaovaoArticle(ARTICLE, { revision: 5 }, owner);
      assert.equal(result.numero_derniere_soumission, 3);
      assert.equal(result.revision, 6);
      assert.equal(operations.some((sql) => /UPDATE public\.vaovao_soumission\b/.test(sql)), false);
    });
  }
});

test("submission errors roll back snapshot, reference and history writes together", async () => {
  const steps = submissionSteps(article());
  steps[5].error = Object.assign(new Error("simulated reference failure"), { code: "23514" });
  await scripted(steps.slice(0, 6), async () => {
    await assert.rejects(service.submitVaovaoArticle(ARTICLE, { revision: 1 }, owner), errorCode("23514"));
    assert.equal(operations.at(-1), "ROLLBACK");
    assert.equal(operations.some((sql) => sql.startsWith("UPDATE")), false);
  });
});

test("deleted or non-owned articles cannot be submitted", async () => {
  await scripted([locked(article({ date_suppression: "2026-11-07T10:00:00Z" }))], async () =>
    assert.rejects(service.submitVaovaoArticle(ARTICLE, { revision: 1 }, owner), errorCode("VAOVAO_NOT_FOUND")));
  await scripted([locked(article())], async () =>
    assert.rejects(service.submitVaovaoArticle(ARTICLE, { revision: 1 }, admin), errorCode("VAOVAO_NOT_FOUND")));
});

test("inactive categories and foreign media block submission before snapshot insertion", async () => {
  await scripted([locked(article()), { sql: /FROM public\.langue/, rows: [{ id: LANGUAGE }] },
    { sql: /FROM public\.vaovao_categorie/, rows: [] }], async () =>
    assert.rejects(service.submitVaovaoArticle(ARTICLE, { revision: 1 }, owner), errorCode("VAOVAO_INVALID")));
  const content = { version: 1, blocs: [{ type: "image", idMedia: MEDIA }] };
  await scripted([locked(article({ contenu: content })), { sql: /FROM public\.langue/, rows: [{ id: LANGUAGE }] },
    { sql: /FROM public\.vaovao_categorie/, rows: [{ id: CATEGORY }] },
    { sql: /id_article = \$1.*date_retrait IS NULL.*ANY/s, rows: [] }], async () =>
    assert.rejects(service.submitVaovaoArticle(ARTICLE, { revision: 1 }, owner), errorCode("VAOVAO_INVALID")));
});

function pdfBytes() {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>"];
  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(body));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const start = Buffer.byteLength(body);
  body += "xref\n0 4\n0000000000 65535 f \n";
  body += offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  body += `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(body);
}
const pdf = pdfBytes();
const pdfFile = { name: "document.pdf", type: "application/pdf", size: pdf.length, bytes: pdf };
const mediaRows = [{ id: MEDIA, type_media: "PDF", ordre: 1, texte_alternatif: null }];
function mediaSelection(rows = []) {
  return { sql: /FROM public\.vaovao_media.*date_retrait IS NULL ORDER BY/s, rows };
}
function mediaInsert(check) {
  return { sql: /INSERT INTO public\.vaovao_media/, rows: [{ id: MEDIA, type_media: "PDF", ordre: 1 }], check };
}
const revisionAdvance = { sql: /UPDATE public\.vaovao_article SET contenu/, rows: [{ revision: 2 }] };
const inMediaContext = (work) => runWithRequestContext(mediaContext, work);

test("uploads reject more than ten active files before contacting storage", async () => {
  const full = Array.from({ length: 10 }, (_, index) => ({ id: `${index}`, ordre: index + 1 }));
  await scripted([locked(article()), mediaSelection(full)], async () => {
    await assert.rejects(inMediaContext(() => mediaService.uploadVaovaoMedia(ARTICLE, { revision: "1" }, pdfFile, owner)), errorCode("VAOVAO_MEDIA_LIMIT"));
    assert.equal(storageCalls.length, 0);
  });
  const steps = submissionSteps(article(), 11).slice(0, 4);
  await scripted(steps, async () =>
    assert.rejects(service.submitVaovaoArticle(ARTICLE, { revision: 1 }, owner), errorCode("VAOVAO_MEDIA_LIMIT")));
});

test("upload uses a unique private object and a free slot, returning no locator", async () => {
  await scripted([locked(article()), mediaSelection([{ id: "other", ordre: 2 }]), mediaInsert((params) => {
    assert.equal(params[1], ARTICLE);
    assert.equal(params[7], 1);
    assert.match(params[5], /^configured-test-bucket\/vaovao\//);
    assert.equal(params[4], pdf.length);
  }), revisionAdvance], async () => {
    const result = await inMediaContext(() => mediaService.uploadVaovaoMedia(ARTICLE, { revision: "1" }, pdfFile, owner));
    assert.equal(result.revision, 2);
    assert.equal(JSON.stringify(result).includes("configured-test-bucket"), false);
    assert.equal(storageCalls[0][0], "bucket");
    assert.equal(storageCalls[1][0], "upload");
  });
});

test("a public or unconfigured bucket prevents uploading", async () => {
  await scripted([locked(article()), mediaSelection()], async () => {
    bucketPublic = true;
    await assert.rejects(inMediaContext(() => mediaService.uploadVaovaoMedia(ARTICLE, { revision: "1" }, pdfFile, owner)), errorCode("VAOVAO_UNAVAILABLE"));
    assert.equal(storageCalls.some((call) => call[0] === "upload"), false);
  });
  await scripted([locked(article()), mediaSelection()], async () => {
    await assert.rejects(runWithRequestContext({ env: { VAOVAO_STORAGE_BUCKET: "" } }, () =>
      mediaService.uploadVaovaoMedia(ARTICLE, { revision: "1" }, pdfFile, owner)), errorCode("VAOVAO_UNAVAILABLE"));
  });
});

test("retirement keeps historic objects and updates only the working media row", async () => {
  await scripted([locked(article()), mediaSelection(mediaRows), { sql: /UPDATE public\.vaovao_media SET date_retrait/ }, revisionAdvance], async () => {
    const result = await mediaService.retireVaovaoMedia(ARTICLE, MEDIA, { revision: 1 }, owner);
    assert.equal(result.revision, 2);
    assert.equal(storageCalls.length, 0);
    assert.equal(operations.some((sql) => /DELETE FROM|UPDATE public\.vaovao_soumission/.test(sql)), false);
  });
});

test("a foreign media or still-embedded media cannot be retired", async () => {
  await scripted([locked(article()), mediaSelection()], async () =>
    assert.rejects(mediaService.retireVaovaoMedia(ARTICLE, MEDIA, { revision: 1 }, owner), errorCode("VAOVAO_NOT_FOUND")));
  await scripted([locked(article({ contenu: { version: 1, blocs: [{ type: "piece_jointe", idMedia: MEDIA }] } })), mediaSelection(mediaRows)], async () =>
    assert.rejects(mediaService.retireVaovaoMedia(ARTICLE, MEDIA, { revision: 1 }, owner), errorCode("VAOVAO_STATE_INVALID")));
});

test("replacement retires the old row and rewrites only the current JSON reference", async () => {
  const content = { version: 1, blocs: [{ type: "piece_jointe", idMedia: MEDIA }] };
  let newId;
  await scripted([locked(article({ contenu: content })), mediaSelection(mediaRows),
    { sql: /UPDATE public\.vaovao_media SET date_retrait/ }, mediaInsert((params) => {
      newId = params[0];
      assert.notEqual(newId, MEDIA);
      assert.equal(params[7], 1);
    }), { ...revisionAdvance, check: (params) => {
      assert.equal(JSON.parse(params[2]).blocs[0].idMedia, newId);
      assert.equal(content.blocs[0].idMedia, MEDIA);
    } }], async () => {
    await inMediaContext(() => mediaService.uploadVaovaoMedia(ARTICLE, { revision: "1" }, pdfFile, owner, MEDIA));
    assert.equal(operations.some((sql) => /UPDATE public\.vaovao_soumission/.test(sql)), false);
    assert.equal(storageCalls.filter((call) => call[0] === "upload").length, 1);
  });
});

test("post-upload SQL failure rolls back without deleting any potentially committed object", async () => {
  const log = mock.method(console, "error", () => {});
  try {
    await scripted([locked(article()), mediaSelection(),
      { ...mediaInsert(), error: Object.assign(new Error("simulated failure"), { code: "23514" }) }], async () => {
      await assert.rejects(inMediaContext(() => mediaService.uploadVaovaoMedia(ARTICLE, { revision: "1" }, pdfFile, owner)), errorCode("23514"));
      assert.equal(operations.at(-1), "ROLLBACK");
      assert.equal(storageCalls.filter((call) => call[0] === "upload").length, 1);
      assert.equal(log.mock.calls[0].arguments[0], "VAOVAO_UPLOAD_RECONCILIATION_REQUIRED");
    });
  } finally { log.mock.restore(); }
});

test("real image decoding and PDF structure checks reject spoofed files and exact limit overflows", async () => {
  const source = sharp({ create: { width: 2, height: 2, channels: 3, background: "#abcdef" } });
  for (const [format, mime] of [["png", "image/png"], ["jpeg", "image/jpeg"], ["webp", "image/webp"]]) {
    const bytes = await source.clone()[format]().toBuffer();
    const result = await inMediaContext(() => fileService.prepareVaovaoFile({ name: `image.${format}`, type: mime, size: bytes.length, bytes }));
    assert.equal(result.mime, "image/webp");
    assert.ok(result.bytes.length <= 5000000);
  }
  assert.equal((await fileService.prepareVaovaoFile(pdfFile)).mime, "application/pdf");
  for (const file of [
    { ...pdfFile, bytes: Buffer.from("not a pdf"), size: 9 },
    { ...pdfFile, bytes: Buffer.from("%PDF-1.7\nnot a document\n%%EOF"), size: 30 },
    { ...pdfFile, type: "image/png" },
  ]) await assert.rejects(fileService.prepareVaovaoFile(file), errorCode("VAOVAO_MEDIA_TYPE"));
  await assert.rejects(fileService.prepareVaovaoFile({ ...pdfFile, size: 10000001 }), errorCode("VAOVAO_MEDIA_SIZE"));
  const bigImage = Buffer.alloc(5000001);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bigImage);
  await assert.rejects(fileService.prepareVaovaoFile({ type: "image/png", size: bigImage.length, bytes: bigImage }), errorCode("VAOVAO_MEDIA_SIZE"));
  const truncated = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  await assert.rejects(inMediaContext(() => fileService.prepareVaovaoFile({ type: "image/png", size: truncated.length, bytes: truncated })), errorCode("VAOVAO_MEDIA_TYPE"));
});

const storedMedia = { id: MEDIA, cle_stockage: `configured-test-bucket/vaovao/${ARTICLE}/${MEDIA}.pdf`,
  nom_fichier: "document.pdf", type_mime: "application/pdf", taille_octets: String(pdf.length) };

test("download rejects non-owners, deleted articles and files belonging to another article before storage", async () => {
  for (const [row, actor] of [[article(), other], [article(), admin],
    [article({ date_suppression: "2026-11-07T10:00:00Z" }), owner]]) {
    await scripted([locked(row, "SHARE")], async () => {
      await assert.rejects(mediaService.downloadVaovaoMedia(ARTICLE, MEDIA, {}, actor), errorCode("VAOVAO_NOT_FOUND"));
      assert.equal(storageCalls.length, 0);
    });
  }
  await scripted([locked(article(), "SHARE"), { sql: /id_article = \$1 AND id = \$2/, rows: [] }], async () =>
    assert.rejects(mediaService.downloadVaovaoMedia(ARTICLE, MEDIA, {}, owner), errorCode("VAOVAO_NOT_FOUND")));
});

test("historical downloads use frozen membership even for a retired file, never the working copy", async () => {
  await scripted([locked(article({ statut: "A_CORRIGER", numero_derniere_soumission: 2 }), "SHARE"),
    { sql: /FROM public\.vaovao_soumission_media sm/, rows: [storedMedia], check: (params, sql) => {
      assert.deepEqual(params, [ARTICLE, MEDIA, 1]);
      assert.equal(sql.includes("date_retrait IS NULL"), false);
    } }], async () => {
    downloadedBytes = pdf;
    const result = await mediaService.downloadVaovaoMedia(ARTICLE, MEDIA, { numero_soumission: "1" }, admin);
    assert.deepEqual(result.bytes, pdf);
    assert.equal(Object.hasOwn(result, "cle_stockage"), false);
  });
  await scripted([locked(article({ statut: "PUBLIE", numero_derniere_soumission: 2 }), "SHARE")], async () =>
    assert.rejects(mediaService.downloadVaovaoMedia(ARTICLE, MEDIA, { numero_soumission: "1" }, other), errorCode("VAOVAO_NOT_FOUND")));
});

test("older textual snapshots are visible only to their author or authorized managers", async () => {
  for (const actor of [owner, admin, pasteur]) {
    await scripted([locked(article({ statut: "A_CORRIGER", numero_derniere_soumission: 2 }), "SHARE"),
      { sql: /FROM public\.vaovao_soumission WHERE/, rows: [snapshot()], check: (params) => assert.deepEqual(params, [ARTICLE, 1]) },
      { sql: /FROM public\.vaovao_soumission_media sm/, rows: [] }], async () => {
      const result = await service.getVaovaoSubmission(ARTICLE, "1", actor);
      assert.equal(result.numero_soumission, 1);
      assert.equal(result.titre, "Version soumise");
      assert.equal(result.actions.modifier, false);
    });
  }
  await scripted([locked(article({ statut: "PUBLIE", numero_derniere_soumission: 2 }), "SHARE")], async () =>
    assert.rejects(service.getVaovaoSubmission(ARTICLE, "1", other), errorCode("VAOVAO_NOT_FOUND")));
});

test("snapshot mutation has no API and the existing SQL immutability guards remain present", async () => {
  await scripted([], async () => {
    for (const method of ["PATCH", "PUT", "DELETE"]) {
      const response = await request(`/articles/${ARTICLE}/soumissions/1`, { method, body: JSON.stringify({ revision: 1, titre: "changed" }) });
      assert.equal(response.status, 404);
    }
    await assert.rejects(service.submitVaovaoArticle(ARTICLE, { revision: 1, numero_soumission: 1 }, owner), errorCode("VAOVAO_INVALID"));
  });
  const sql = await readFile(new URL("../../database/28_vaovao_v1.sql", import.meta.url), "utf8");
  assert.match(sql, /before update or delete on public.vaovao_soumission\s/);
  assert.match(sql, /before update or delete on public.vaovao_soumission_media/);
  assert.match(sql, /NEW.numero_soumission <> coalesce\(article.numero_derniere_soumission, 0\) \+ 1/);
});

test("multipart upload and attachment download work through authenticated Node routes", async () => {
  const form = new FormData();
  form.append("revision", "1");
  form.append("fichier", new Blob([pdf], { type: "application/pdf" }), "document.pdf");
  await scripted([locked(article()), mediaSelection(), mediaInsert(), revisionAdvance], async () => {
    const response = await fetch(`${base}/articles/${ARTICLE}/medias`, { method: "POST", headers: { "x-local-test-auth": "owner" }, body: form });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).data.revision, 2);
  });
  await scripted([locked(article(), "SHARE"), { sql: /SELECT id, cle_stockage/, rows: [storedMedia] }], async () => {
    downloadedBytes = pdf;
    const response = await request(`/articles/${ARTICLE}/medias/${MEDIA}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/pdf");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.match(response.headers.get("content-disposition"), /^attachment;/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), pdf);
  });
});

test("Worker multipart is bounded and uses the same normalized file contract", async () => {
  const { prepareVaovaoWorkerUpload, isVaovaoMediaUpload } = await import("../runtime/worker/vaovaoUpload.worker.js");
  const { parseVaovaoWorkerUpload } = await import("./vaovaoUploadInput.service.js");
  assert.equal(isVaovaoMediaUpload("POST", `/API/VAOVAO/articles/${ARTICLE}/medias/`), true);
  const form = new FormData();
  form.append("revision", "1");
  form.append("fichier", new Blob([pdf], { type: "application/pdf" }), "document.pdf");
  const upload = await prepareVaovaoWorkerUpload(new Request("https://local.invalid/upload", { method: "POST", body: form }));
  assert.equal(upload.error, undefined);
  const req = {};
  await runWithRequestContext({ vaovaoUpload: upload }, () => new Promise((resolve, reject) =>
    parseVaovaoWorkerUpload(req, {}, (error) => error ? reject(error) : resolve())));
  assert.equal(req.body.revision, "1");
  assert.equal((await fileService.prepareVaovaoFile(req.vaovaoFile)).mime, "application/pdf");
  const oversized = new Request("https://local.invalid/upload", { method: "POST", body: "x",
    headers: { "Content-Type": "multipart/form-data; boundary=test", "Content-Length": "10050001" } });
  assert.equal((await prepareVaovaoWorkerUpload(oversized)).error.code, "VAOVAO_MEDIA_SIZE");
});

test("VAOVAO tests live outside the root directory excluded by Git rules", async () => {
  const ignore = await readFile(new URL("../../.gitignore", import.meta.url), "utf8");
  assert.match(ignore, /^\/tests\/$/m);
  assert.match(new URL(import.meta.url).pathname, /\/src\/services\/vaovao.test.mjs$/);
});

test("media mutations reject stale revisions and a submission that won the simulated lock race", async () => {
  await scripted([locked(article({ revision: 2 }))], async () => {
    await assert.rejects(mediaService.uploadVaovaoMedia(ARTICLE, { revision: "1" }, pdfFile, owner), errorCode("VAOVAO_REVISION_CONFLICT"));
    assert.equal(storageCalls.length, 0);
  });
  const pendingRow = article({ statut: "EN_ATTENTE", revision: 2, numero_derniere_soumission: 1 });
  await scripted([...submissionSteps(article()), locked(pendingRow)], async () => {
    const results = await Promise.allSettled([
      service.submitVaovaoArticle(ARTICLE, { revision: 1 }, owner),
      inMediaContext(() => mediaService.uploadVaovaoMedia(ARTICLE, { revision: "1" }, pdfFile, owner)),
    ]);
    assert.equal(results[0].status, "fulfilled");
    assert.equal(results[1].reason.code, "VAOVAO_STATE_INVALID");
    assert.equal(storageCalls.length, 0);
  });
});

test("alternative text changes only the active media and advances the article revision", async () => {
  const image = { ...mediaRows[0], type_media: "IMAGE" };
  await scripted([locked(article()), mediaSelection([image]),
    { sql: /UPDATE public\.vaovao_media SET texte_alternatif/, rows: [{ ...image, texte_alternatif: "Salle" }],
      check: (params) => assert.deepEqual(params, [ARTICLE, MEDIA, "Salle"]) }, revisionAdvance], async () => {
    const result = await mediaService.updateVaovaoMedia(ARTICLE, MEDIA, { revision: 1, texte_alternatif: "Salle" }, owner);
    assert.equal(result.revision, 2);
    assert.equal(result.media.texte_alternatif, "Salle");
    assert.equal(storageCalls.length, 0);
  });
});

test("all new routes require authentication, including multipart and historical reads", async () => {
  await scripted([], async () => {
    for (const [method, path] of [["POST", `/articles/${ARTICLE}/soumissions`],
      ["GET", `/articles/${ARTICLE}/soumissions/1`], ["POST", `/articles/${ARTICLE}/medias`],
      ["PUT", `/articles/${ARTICLE}/medias/${MEDIA}`], ["PATCH", `/articles/${ARTICLE}/medias/${MEDIA}`],
      ["DELETE", `/articles/${ARTICLE}/medias/${MEDIA}`], ["GET", `/articles/${ARTICLE}/medias/${MEDIA}`]]) {
      const response = await request(path, { method, unauthenticated: true });
      assert.equal(response.status, 401);
      assert.equal(response.headers.get("cache-control"), "no-store");
    }
    assert.equal(storageCalls.length, 0);
  });
});

test("Worker limits unknown-length streams and rejects duplicate multipart fields", async () => {
  const { prepareVaovaoWorkerUpload } = await import("../runtime/worker/vaovaoUpload.worker.js");
  const { parseVaovaoWorkerUpload } = await import("./vaovaoUploadInput.service.js");
  let cancelled = false;
  let chunk = 0;
  const stream = new ReadableStream({ pull(controller) {
    controller.enqueue(new Uint8Array(chunk++ === 0 ? 10000000 : 50001));
  }, cancel() { cancelled = true; } });
  const result = await prepareVaovaoWorkerUpload(new Request("https://local.invalid/upload", {
    method: "POST", duplex: "half", body: stream,
    headers: { "Content-Type": "multipart/form-data; boundary=test" },
  }));
  assert.equal(result.error.code, "VAOVAO_MEDIA_SIZE");
  assert.equal(cancelled, true);
  const form = new FormData();
  form.append("revision", "1");
  form.append("revision", "2");
  form.append("fichier", new Blob([pdf], { type: "application/pdf" }), "document.pdf");
  await assert.rejects(runWithRequestContext({ vaovaoUpload: { form } }, () => new Promise((resolve, reject) =>
    parseVaovaoWorkerUpload({}, {}, (error) => error ? reject(error) : resolve()))), errorCode("VAOVAO_INVALID"));
});

test("a public bucket cannot serve an existing historic object", async () => {
  await scripted([locked(article(), "SHARE"), { sql: /SELECT id, cle_stockage/, rows: [storedMedia] }], async () => {
    bucketPublic = true;
    await assert.rejects(mediaService.downloadVaovaoMedia(ARTICLE, MEDIA, {}, owner), errorCode("VAOVAO_UNAVAILABLE"));
    assert.equal(storageCalls.some((call) => call[0] === "download"), false);
  });
});

test("POST submission reaches the normal router and incomplete requests expose field names only", async () => {
  await scripted(submissionSteps(article()), async () => {
    const response = await request(`/articles/${ARTICLE}/soumissions`, { method: "POST", body: JSON.stringify({ revision: 1 }) });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.statut, "EN_ATTENTE");
  });
  await scripted([locked(article({ id_categorie: null }))], async () => {
    const response = await request(`/articles/${ARTICLE}/soumissions`, { method: "POST", body: JSON.stringify({ revision: 1 }) });
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.code, "VAOVAO_INCOMPLETE");
    assert.deepEqual(body.fields, ["id_categorie"]);
    assert.equal(JSON.stringify(body).includes("Copie privée"), false);
  });
});
