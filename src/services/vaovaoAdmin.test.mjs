import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { once } from "node:events";
import { readFile } from "node:fs/promises";

const OWNER = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000002";
const ARTICLE = "20000000-0000-4000-8000-000000000001";
const MEDIA = "50000000-0000-4000-8000-000000000001";
const PIN = "012345";
const auth = (id, role) => ({ compte: { id, role, statut: "ACTIF" } });
const actors = { owner: auth(OWNER, "MEMBRE"), admin: auth(OTHER, "ADMIN"), pasteur: auth(OTHER, "PASTEUR"),
  bureau: auth(OTHER, "BUREAU_ZANAKA_AMPIELEZANA"), selfAdmin: auth(OWNER, "ADMIN"), selfPasteur: auth(OWNER, "PASTEUR") };
const waiting = { id: ARTICLE, id_compte_auteur: OWNER, statut: "EN_ATTENTE", revision: 2,
  numero_derniere_soumission: 1, date_suppression: null, titre: "Copie privée", contenu: { secret: "correction privée" } };
const published = { id: ARTICLE, statut: "PUBLIE", revision: 3, numero_derniere_soumission: 1,
  date_publication: "2026-08-31T07:00:00.000Z", date_modification: "2026-08-31T07:00:00.000Z",
  date_archivage_prevue: "2027-02-28T07:00:00.000Z" };
const body = (overrides = {}) => ({ revision: 2, pin: PIN, ...overrides });
const codeIs = (code) => (error) => error.code === code;

let steps = [];
let calls = [];
let preview;
let transactionTail = Promise.resolve();
const database = {
  async query(sql, params = []) {
    calls.push({ sql, params });
    if (sql === "SELECT * FROM public.vaovao_article WHERE id = $1") {
      preview = steps[0];
      assert.ok(preview);
      return { rows: preview.rows ?? [] };
    }
    const step = steps.shift();
    assert.ok(step, `Unexpected simulated query: ${sql}`);
    assert.match(sql, step.sql);
    step.check?.(params, sql);
    if (step.error) throw step.error;
    return { rows: step.rows ?? [] };
  },
  async transaction(work) {
    const previous = transactionTail;
    let release;
    transactionTail = new Promise((resolve) => { release = resolve; });
    await previous;
    calls.push({ sql: "BEGIN" });
    try {
      const result = await work();
      calls.push({ sql: "COMMIT" });
      return result;
    } catch (error) {
      calls.push({ sql: "ROLLBACK" });
      throw error;
    } finally { release(); }
  },
};
mock.module("../config/db.js", { defaultExport: database });
mock.module("../middlewares/auth.middleware.js", { namedExports: {
  requireAuth(req, res, next) {
    const actor = actors[req.headers["x-local-test-auth"]];
    if (!actor) return res.status(401).json({ success: false, message: "Authentification requise" });
    req.auth = actor;
    return next();
  },
} });
mock.module("./storage.service.js", { namedExports: {
  getStorageBucketInfo() { assert.fail("Unexpected storage access"); },
  uploadStorageObject() { assert.fail("Unexpected storage access"); },
  downloadStorageObject() { assert.fail("Unexpected storage access"); },
} });

// Capture the actual fail-closed implementation under a separate module URL.
// Only the canonical import used by the service is replaced inside this test.
const central = await import("./securityPin.service.js?unmocked");
let verifyCentral = central.verifyPersonalPin;
mock.module("./securityPin.service.js", { namedExports: {
  verifyPersonalPin(request) { return verifyCentral(request); },
} });
const unavailableAdapter = await import("./vaovaoPin.adapter.js?unmocked");
let pinCalls = [];
let verifyPin = unavailableAdapter.verifyVaovaoDecisionPin;
mock.module("./vaovaoPin.adapter.js", { namedExports: {
  async verifyVaovaoDecisionPin(request) {
    pinCalls.push(request);
    return verifyPin(request);
  },
} });
const adminService = await import("./vaovaoAdmin.service.js");
const articleService = await import("./vaovao.service.js");
const { downloadVaovaoMedia } = await import("./vaovaoMedia.service.js");

async function scripted(expected, work) {
  steps = [...expected];
  calls = [];
  preview = undefined;
  pinCalls = [];
  verifyPin = unavailableAdapter.verifyVaovaoDecisionPin;
  try { return await work(); }
  finally {
    if (steps.length === 1 && steps[0] === preview && !calls.some(call => call.sql === "BEGIN")) steps.shift();
    assert.equal(steps.length, 0, "Unconsumed simulated queries");
  }
}
const lock = (row = waiting) => ({ sql: /SELECT \* FROM public\.vaovao_article.*FOR UPDATE/s, rows: row ? [row] : [] });

function decisionSteps(action = "PUBLICATION", actor = actors.admin) {
  const targets = { PUBLICATION: "PUBLIE", REFUS: "REFUSE", CORRECTION: "A_CORRIGER" };
  return [lock(), { sql: /WITH horloge AS/, rows: [{ ...published, statut: targets[action] }], check: (params, sql) => {
    assert.deepEqual(params, [ARTICLE, targets[action], 2, 1]);
    assert.match(sql, /a.statut = 'EN_ATTENTE'/);
    assert.match(sql, /a.date_suppression IS NULL/);
    assert.match(sql, /a.numero_derniere_soumission = \$4/);
    assert.match(sql, /Indian\/Antananarivo/);
    assert.match(sql, /interval '6 months'/);
    assert.match(sql, /date_publication = CASE WHEN \$2::varchar\(20\) = 'PUBLIE' THEN h.instant ELSE NULL END/);
  } }, { sql: /INSERT INTO public\.vaovao_historique/, rows: [{ id: ARTICLE }], check: (params, sql) => {
    assert.deepEqual(params, [ARTICLE, actor.compte.id, action, action === "PUBLICATION" ? null : "Motif obligatoire"]);
    assert.match(sql, /'EN_ATTENTE', statut, \$4, date_modification/);
    assert.match(sql, /RETURNING id/);
  } }, { sql: /to_regclass/, rows: [{ available: true }] },
  { sql: /INSERT INTO public\.vaovao_notification/, check: (params) => assert.deepEqual(params, [ARTICLE]) }];
}

test("ordinary users and BUREAU cannot use any administrative service", async () => {
  for (const actor of [actors.owner, actors.bureau]) {
    await scripted([], async () => {
      await assert.rejects(adminService.getPendingVaovaoArticles({}, actor), codeIs("VAOVAO_FORBIDDEN"));
      await assert.rejects(adminService.getAdministrativeVaovaoSubmission(ARTICLE, "1", actor), codeIs("VAOVAO_FORBIDDEN"));
      await assert.rejects(adminService.decideVaovaoArticle(ARTICLE, "1", "PUBLICATION", body(), actor), codeIs("VAOVAO_FORBIDDEN"));
      await assert.rejects(adminService.getVaovaoAdministrativeHistory(ARTICLE, {}, actor), codeIs("VAOVAO_FORBIDDEN"));
      assert.equal(pinCalls.length, 0);
    });
  }
});

test("ADMIN and PASTEUR share the pending list, with snapshot-only search and current category labels", async () => {
  for (const actor of [actors.admin, actors.pasteur]) {
    await scripted([{ sql: /^SET TRANSACTION.*READ ONLY/ },
      { sql: /SELECT count/, rows: [{ total: 1 }], check: (params, sql) => {
        assert.deepEqual(params, ["programme"]);
        assert.match(sql, /a.statut = 'EN_ATTENTE' AND a.date_suppression IS NULL/);
        assert.match(sql, /lower\(s.titre \|\| ' ' \|\| s.resume\)/);
      } }, { sql: /SELECT pending\.\*/, rows: [{ id: ARTICLE, titre: "Version soumise" }], check: (params, sql) => {
        assert.deepEqual(params, ["programme", 20, 0, "mg"]);
        assert.match(sql, /coalesce\(t.libelle, c.code\) AS categorie_libelle/);
        assert.equal(sql.includes("a.contenu"), false);
        assert.equal(sql.includes("a.titre"), false);
      } }], async () => {
      const result = await adminService.getPendingVaovaoArticles({ q: "programme", lang: "mg" }, actor);
      assert.equal(result.articles[0].titre, "Version soumise");
      assert.equal(result.pagination.total, 1);
    });
  }
});

test("administrative preview returns the specified submitted version, never the correction copy", async () => {
  for (const actor of [actors.admin, actors.pasteur, actors.selfAdmin]) {
    await scripted([{ sql: /FOR SHARE/, rows: [{ ...waiting, statut: "A_CORRIGER" }] },
      { sql: /FROM public\.vaovao_soumission WHERE/, rows: [{ titre: "Version soumise", resume: "Résumé",
        contenu: { version: 1, blocs: [] }, id_langue: null, id_categorie: null }] },
      { sql: /FROM public\.vaovao_soumission_media sm/, rows: [] }], async () => {
      const result = await adminService.getAdministrativeVaovaoSubmission(ARTICLE, "1", actor);
      assert.equal(result.source, "SOUMISSION");
      assert.equal(result.titre, "Version soumise");
      assert.equal(JSON.stringify(result).includes("correction privée"), false);
      assert.equal(result.actions.modifier, false);
    });
  }
  await scripted([{ sql: /FOR SHARE/, rows: [{ ...waiting, statut: "BROUILLON", numero_derniere_soumission: null }] }], async () =>
    assert.rejects(adminService.getAdministrativeVaovaoSubmission(ARTICLE, "1", actors.admin), codeIs("VAOVAO_NOT_FOUND")));
});

test("PIN is mandatory and must be a six-digit string; passwords and client proof are rejected", async () => {
  for (const [input, code] of [[{ revision: 2 }, "VAOVAO_PIN_REQUIRED"], [body({ pin: "" }), "VAOVAO_PIN_REQUIRED"],
    [body({ pin: "12345" }), "VAOVAO_PIN_FORMAT_INVALID"], [body({ pin: 123456 }), "VAOVAO_PIN_FORMAT_INVALID"],
    [body({ mot_de_passe: "not a PIN" }), "VAOVAO_INVALID"], [body({ pin_verifie: true }), "VAOVAO_INVALID"]]) {
    await scripted([], async () => {
      await assert.rejects(adminService.decideVaovaoArticle(ARTICLE, "1", "PUBLICATION", input, actors.admin), codeIs(code));
      assert.equal(pinCalls.length, 0);
    });
  }
});

test("the actual adapter always fails closed without a transversal PIN service", async () => {
  await assert.rejects(unavailableAdapter.verifyVaovaoDecisionPin({ actor: actors.admin.compte, action: "PUBLICATION", pin: PIN }), codeIs("VAOVAO_PIN_UNAVAILABLE"));
  await scripted([lock()], async () => {
    await assert.rejects(adminService.decideVaovaoArticle(ARTICLE, "1", "PUBLICATION", body(), actors.admin), codeIs("VAOVAO_PIN_UNAVAILABLE"));
    assert.equal(calls.some(call => call.sql === "BEGIN"), false);
    assert.equal(calls.some((call) => call.sql.includes("UPDATE public.vaovao_article")), false);
  });
});

test("central PIN errors are mapped before any business transaction", async () => {
  for (const [providerCode, expected] of [
    ["SEC_PIN_DENIED", "VAOVAO_PIN_INVALID"],
    ["SEC_PIN_INVALID", "VAOVAO_PIN_FORMAT_INVALID"],
    ["SEC_PIN_LOCKED", "VAOVAO_PIN_RATE_LIMITED"],
    ["SEC_PIN_UNAVAILABLE", "VAOVAO_PIN_UNAVAILABLE"],
  ]) {
    await scripted([lock()], async () => {
      verifyCentral = async ({ actor, pin, context }) => {
        assert.deepEqual(actor, actors.pasteur.compte);
        assert.equal(pin, PIN);
        assert.deepEqual(context, { id_article: ARTICLE, numero_soumission: 1, revision: 2, action: "PUBLICATION" });
        assert.equal(calls.some(call => call.sql === "BEGIN"), false);
        throw Object.assign(new Error("provider detail " + PIN), { code: providerCode });
      };
      try {
        await assert.rejects(adminService.decideVaovaoArticle(ARTICLE, "1", "PUBLICATION", body(), actors.pasteur),
          error => error.code === expected && !error.message.includes(PIN));
        assert.equal(calls.some(call => call.sql === "BEGIN"), false);
      } finally { verifyCentral = central.verifyPersonalPin; }
    });
  }
});

test("verified PIN security event precedes an independently rolled back decision", async () => {
  const expected = decisionSteps().slice(0, 3);
  expected[2].error = new Error("journal unavailable");
  await scripted(expected, async () => {
    const securityEvents = [];
    verifyCentral = async () => {
      assert.equal(calls.some(call => call.sql === "BEGIN"), false);
      securityEvents.push("VERIFICATION_ACCEPTEE");
      return true;
    };
    try {
      await assert.rejects(adminService.decideVaovaoArticle(ARTICLE, "1", "PUBLICATION", body(), actors.admin), /journal unavailable/);
      assert.equal(calls.at(-1).sql, "ROLLBACK");
      assert.deepEqual(securityEvents, ["VERIFICATION_ACCEPTEE"]);
    } finally { verifyCentral = central.verifyPersonalPin; }
  });
});

test("false, undefined and truthy non-boolean PIN results never authorize a decision", async () => {
  for (const result of [false, undefined, "true", { verified: true }]) {
    await scripted([lock()], async () => {
      verifyPin = async () => result;
      await assert.rejects(adminService.decideVaovaoArticle(ARTICLE, "1", "PUBLICATION", body(), actors.admin), codeIs("VAOVAO_PIN_INVALID"));
      assert.equal(calls.some(call => call.sql === "BEGIN"), false);
    });
  }
});

test("approval verifies the PIN for the authenticated actor, action, article and submission", async () => {
  for (const actor of [actors.admin, actors.pasteur, actors.selfAdmin, actors.selfPasteur]) {
    await scripted(decisionSteps("PUBLICATION", actor), async () => {
      verifyPin = async () => true;
      const result = await adminService.decideVaovaoArticle(ARTICLE, "1", "PUBLICATION", body(), actor);
      assert.equal(result.statut, "PUBLIE");
      assert.equal(result.revision, 3);
      assert.deepEqual(pinCalls, [{ actor: actor.compte, id_article: ARTICLE,
        numero_soumission: 1, revision: 2, action: "PUBLICATION", pin: PIN }]);
      assert.equal(calls.at(-1).sql, "COMMIT");
      assert.equal(JSON.stringify(calls).includes(PIN), false);
      assert.equal(JSON.stringify(result).includes(PIN), false);
    });
  }
});

test("all editorial decisions bind one explicit varchar status in every SQL context", async () => {
  for (const action of ["PUBLICATION", "REFUS", "CORRECTION"]) {
    await scripted(decisionSteps(action), async () => {
      verifyPin = async () => true;
      await adminService.decideVaovaoArticle(ARTICLE, "1", action,
        body(action === "PUBLICATION" ? {} : { motif: "Motif obligatoire" }), actors.admin);
      const statement = calls.find(call => call.sql.startsWith("WITH horloge AS"));
      assert.equal([...statement.sql.matchAll(/\$2\b/g)].length, 3);
      assert.equal([...statement.sql.matchAll(/\$2::varchar\(20\)/g)].length, 3);
    });
  }
});

test("PostgreSQL plans the actual decision SQL for all three statuses without executing writes", {
  skip: process.env.VAOVAO_SQL_READONLY_TEST !== "1",
}, async () => {
  const { default: pg } = await import("pg");
  assert.ok(process.env.DATABASE_URL, "Explicit PostgreSQL test configuration required");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 20000, query_timeout: 20000 });
  try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    for (const action of ["PUBLICATION", "REFUS", "CORRECTION"]) {
      await scripted(decisionSteps(action), async () => {
        verifyPin = async () => true;
        await adminService.decideVaovaoArticle(ARTICLE, "1", action,
          body(action === "PUBLICATION" ? {} : { motif: "Motif obligatoire" }), actors.admin);
        const statement = calls.find(call => call.sql.startsWith("WITH horloge AS"));
        const planned = await client.query("EXPLAIN (FORMAT JSON) " + statement.sql, statement.params);
        assert.ok(planned.rows.length);
      });
    }
  } catch (error) {
    throw new Error(/^[A-Z0-9]{5}$/.test(error.code ?? "") ? "POSTGRES_" + error.code : "POSTGRES_READONLY_TEST_FAILED");
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end().catch(() => {});
  }
});

test("refusal and correction require a nonblank reason before PIN verification", async () => {
  for (const action of ["REFUS", "CORRECTION"]) {
    for (const motif of [undefined, "", "  ", "\n\t"]) {
      await scripted([], async () => {
        await assert.rejects(adminService.decideVaovaoArticle(ARTICLE, "1", action, body({ motif }), actors.admin), (error) =>
          error.code === "VAOVAO_INVALID" && error.fields.includes("motif"));
        assert.equal(pinCalls.length, 0);
      });
    }
    await scripted(decisionSteps(action), async () => {
      verifyPin = async () => true;
      const result = await adminService.decideVaovaoArticle(ARTICLE, "1", action,
        body({ motif: "  Motif obligatoire  " }), actors.admin);
      assert.equal(result.statut, action === "REFUS" ? "REFUSE" : "A_CORRIGER");
      assert.equal(pinCalls[0].action, action);
    });
  }
});

test("stale revisions and submission numbers are rejected before PIN verification", async () => {
  for (const [row, number, code] of [[{ ...waiting, revision: 3 }, "1", "VAOVAO_REVISION_CONFLICT"],
    [{ ...waiting, numero_derniere_soumission: 2 }, "1", "VAOVAO_SUBMISSION_CONFLICT"],
    [{ ...waiting, statut: "REFUSE" }, "1", "VAOVAO_STATE_INVALID"]]) {
    await scripted([lock(row)], async () => {
      verifyPin = async () => true;
      await assert.rejects(adminService.decideVaovaoArticle(ARTICLE, number, "PUBLICATION", body(), actors.admin), codeIs(code));
      assert.equal(pinCalls.length, 0);
    });
  }
});

test("concurrent verified decisions produce only one terminal result", async () => {
  await scripted([...decisionSteps(), lock({ ...waiting, ...published })], async () => {
    verifyPin = async () => true;
    const results = await Promise.allSettled([
      adminService.decideVaovaoArticle(ARTICLE, "1", "PUBLICATION", body(), actors.admin),
      adminService.decideVaovaoArticle(ARTICLE, "1", "REFUS", body({ motif: "Motif obligatoire" }), actors.pasteur),
    ]);
    assert.equal(results[0].status, "fulfilled");
    assert.equal(results[1].reason.code, "VAOVAO_REVISION_CONFLICT");
    assert.equal(pinCalls.length, 2);
    assert.equal(calls.filter((call) => call.sql.includes("INSERT INTO public.vaovao_historique")).length, 1);
  });
});

test("deleted articles cannot be decided or expose their content and media", async () => {
  const deleted = { ...waiting, date_suppression: "2026-11-07T10:00:00Z" };
  for (const actor of [actors.admin, actors.selfAdmin, actors.pasteur]) {
    await scripted([lock(deleted)], async () =>
      assert.rejects(adminService.decideVaovaoArticle(ARTICLE, "1", "PUBLICATION", body(), actor), codeIs("VAOVAO_NOT_FOUND")));
    await scripted([{ sql: /FOR SHARE/, rows: [deleted] }], async () =>
      assert.rejects(articleService.getVaovaoSubmission(ARTICLE, "1", actor), codeIs("VAOVAO_NOT_FOUND")));
    await scripted([{ sql: /FOR SHARE/, rows: [deleted] }], async () =>
      assert.rejects(downloadVaovaoMedia(ARTICLE, MEDIA, {}, actor), codeIs("VAOVAO_NOT_FOUND")));
  }
});

test("a history insertion failure rolls back publication", async () => {
  const expected = decisionSteps().slice(0, 3);
  expected[2].error = Object.assign(new Error("simulated history failure"), { code: "23505" });
  await scripted(expected, async () => {
    verifyPin = async () => true;
    await assert.rejects(adminService.decideVaovaoArticle(ARTICLE, "1", "PUBLICATION", body(), actors.admin), codeIs("23505"));
    assert.equal(calls.at(-1).sql, "ROLLBACK");
  });
});

test("notification persistence failure rolls back the editorial decision", async () => {
  const expected = decisionSteps();
  expected.at(-1).error = Object.assign(new Error("simulated notification failure"), { code: "23514" });
  await scripted(expected, async () => {
    verifyPin = async () => true;
    await assert.rejects(adminService.decideVaovaoArticle(ARTICLE, "1", "PUBLICATION", body(), actors.admin), codeIs("23514"));
    assert.equal(calls.at(-1).sql, "ROLLBACK");
  });
});

test("the editorial decision remains available before SQL 29 is installed", async () => {
  const expected = decisionSteps().slice(0, 4);
  expected[3].rows = [{ available: false }];
  await scripted(expected, async () => {
    verifyPin = async () => true;
    await adminService.decideVaovaoArticle(ARTICLE, "1", "PUBLICATION", body(), actors.admin);
    assert.equal(calls.at(-1).sql, "COMMIT");
  });
});

function historySteps() {
  return [{ sql: /^SET TRANSACTION/ }, { sql: /SELECT id, statut, date_suppression/, rows: [{ id: ARTICLE,
    statut: "REFUSE", date_suppression: "2026-11-07T10:00:00Z" }], check: (_params, sql) => {
    assert.match(sql, /date_suppression IS NOT NULL/);
    assert.equal(sql.includes("contenu"), false);
    assert.equal(sql.includes("titre"), false);
  } }, { sql: /SELECT count/, rows: [{ total: 1 }] }, { sql: /SELECT id, id_article/, rows: [{ id_article: ARTICLE,
    action: "SUPPRESSION", motif: null }], check: (_params, sql) => {
    assert.equal(sql.includes("vaovao_soumission"), false);
    assert.equal(sql.includes("vaovao_media"), false);
  } }];
}

test("ADMIN and PASTEUR can read the journal after deletion without any editorial joins", async () => {
  for (const actor of [actors.admin, actors.pasteur]) {
    await scripted(historySteps(), async () => {
      const result = await adminService.getVaovaoAdministrativeHistory(ARTICLE, {}, actor);
      assert.equal(result.evenements[0].action, "SUPPRESSION");
      assert.ok(result.date_suppression);
      for (const field of ["titre", "resume", "contenu", "medias", "cle_stockage"]) {
        assert.equal(Object.hasOwn(result, field), false);
      }
    });
  }
});

test("another author's never-submitted draft has no administrative journal access before deletion", async () => {
  await scripted([{ sql: /^SET TRANSACTION/ }, { sql: /SELECT id, statut, date_suppression/, rows: [] }], async () =>
    assert.rejects(adminService.getVaovaoAdministrativeHistory(ARTICLE, {}, actors.admin), codeIs("VAOVAO_NOT_FOUND")));
});

const { default: express } = await import("express");
const { createVaovaoRouter } = await import("../routes/vaovao.routes.js");
const app = express();
app.use("/api/vaovao", createVaovaoRouter());
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
const base = `http://127.0.0.1:${server.address().port}/api/vaovao/admin`;
async function request(path, actor = "admin", input) {
  return fetch(`${base}${path}`, { method: input === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "x-local-test-auth": actor },
    ...(input === undefined ? {} : { body: JSON.stringify(input) }) });
}

test("all administrative HTTP routes enforce authentication and the two exact roles", async () => {
  await scripted([], async () => {
    for (const actor of ["unknown", "owner", "bureau"]) {
      for (const [path, input] of [["/articles"], [`/articles/${ARTICLE}/soumissions/1`],
        [`/articles/${ARTICLE}/historique`], [`/articles/${ARTICLE}/soumissions/1/approbation`, body()],
        [`/articles/${ARTICLE}/soumissions/1/refus`, body({ motif: "Motif" })],
        [`/articles/${ARTICLE}/soumissions/1/correction`, body({ motif: "Motif" })]]) {
        const response = await request(path, actor, input);
        assert.equal(response.status, actor === "unknown" ? 401 : 403);
        assert.equal(response.headers.get("cache-control"), "no-store");
      }
    }
  });
});

test("live decision routes fail closed for missing, invalid or unavailable PIN", async () => {
  const path = `/articles/${ARTICLE}/soumissions/1/approbation`;
  await scripted([], async () => {
    const response = await request(path, "admin", { revision: 2 });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "VAOVAO_PIN_REQUIRED");
  });
  await scripted([], async () => {
    const response = await request(path, "admin", body({ pin: "12345" }));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "VAOVAO_PIN_FORMAT_INVALID");
  });
  await scripted([lock()], async () => {
    const response = await request(path, "pasteur", body());
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "VAOVAO_PIN_UNAVAILABLE");
  });
  for (const [code, status] of [["VAOVAO_PIN_INVALID", 403], ["VAOVAO_PIN_RATE_LIMITED", 429], ["VAOVAO_PIN_UNAVAILABLE", 503]]) {
    await scripted([lock()], async () => {
      verifyPin = async () => { throw Object.assign(new Error(`provider detail ${PIN}`), { code }); };
      const response = await request(path, "admin", body());
      assert.equal(response.status, status);
      assert.equal(JSON.stringify(await response.json()).includes(PIN), false);
    });
  }
});

test("the approval HTTP route works only with a simulated server PIN verification", async () => {
  await scripted(decisionSteps("PUBLICATION", actors.selfAdmin), async () => {
    verifyPin = async () => true;
    const response = await request(`/articles/${ARTICLE}/soumissions/1/approbation`, "selfAdmin", body());
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.statut, "PUBLIE");
  });
});

test("journal HTTP reads after deletion do not reactivate snapshot reads", async () => {
  await scripted(historySteps(), async () => {
    const response = await request(`/articles/${ARTICLE}/historique`, "pasteur");
    assert.equal(response.status, 200);
    const result = (await response.json()).data;
    assert.equal(result.evenements[0].action, "SUPPRESSION");
    assert.equal(Object.hasOwn(result, "contenu"), false);
  });
  await scripted([{ sql: /FOR SHARE/, rows: [{ ...waiting, date_suppression: "2026-11-07T10:00:00Z" }] }], async () => {
    const response = await request(`/articles/${ARTICLE}/soumissions/1`, "pasteur");
    assert.equal(response.status, 404);
  });
});

test("history exposes no mutation route and SQL keeps the terminal uniqueness and append-only guard", async () => {
  const sql = await readFile(new URL("../../database/28_vaovao_v1.sql", import.meta.url), "utf8");
  assert.match(sql, /where action in \('PUBLICATION', 'REFUS', 'CORRECTION'\)/);
  assert.match(sql, /before update or delete on public.vaovao_historique/);
  await scripted([], async () => {
    const response = await request(`/articles/${ARTICLE}/historique`, "admin", {});
    assert.equal(response.status, 404);
  });
});
