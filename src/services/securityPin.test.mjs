import assert from "node:assert/strict";
import test from "node:test";
import { createSecurityPinService } from "./securityPin.service.js";

const admin = { id: "account-admin", statut: "ACTIF", role: "ADMIN" };
const pastor = { id: "account-pastor", statut: "ACTIF", role: "PASTEUR" };

function setup() {
  const records = new Map();
  const events = [];
  const accounts = new Map([admin, pastor].map(actor =>
    [actor.id, { ...actor, id_auth_user: `auth-${actor.id}` }]));
  const key = Buffer.alloc(32, 7);
  const state = { now: 0, configuration: true, database: true };
  let pending = Promise.resolve();
  const repository = {
    withAccount(id, callback) {
      const result = pending.then(() => {
        if (!state.database) throw new Error("internal database details");
        return callback({
          account: accounts.get(id),
          pin: records.get(id),
          async create(record) {
            records.set(id, { empreinte: record.hash, sel: record.salt, version_cle: record.version, essais: 0 });
          },
          async attempts(count, until) {
            Object.assign(records.get(id), { essais: count, verrouille_jusqua: until });
          },
          async event(type) { events.push({ id, type }); },
        });
      });
      pending = result.catch(() => {});
      return result;
    },
  };
  const service = createSecurityPinService({
    repository, now: () => state.now,
    readConfiguration: () => ({ version: "v1", keys: new Map(state.configuration ? [["v1", key]] : []) }),
  });
  return {
    state, records, events, accounts, service,
    enroll: (actor = admin, extra = {}) => service.enroll({
      actor, authUserId: `auth-${actor.id}`, pin: "012345",
      password: "sensitive-password", confirmPassword: async () => true, ...extra,
    }),
    verify: (pin = "012345", actor = admin) => service.verifyPersonalPin({ actor, pin, context: { action: "PUBLICATION" } }),
  };
}

test("enrôlement personnel, confirmation et stockage distinct par compte", async () => {
  const { enroll, records, events, verify } = setup();
  await assert.rejects(enroll(admin, { confirmPassword: async () => false }), { code: "SEC_PIN_DENIED" });
  await assert.rejects(enroll(admin, { authUserId: "auth-account-pastor" }), { code: "SEC_PIN_DENIED" });
  await assert.rejects(enroll(admin, { pin: 123456 }), { code: "SEC_PIN_INVALID" });
  assert.equal(records.size, 0);
  await enroll();
  await enroll(pastor, { pin: "012346" });
  await assert.rejects(enroll(), { code: "SEC_PIN_CONFLICT" });
  assert.equal(await verify(), true);
  await assert.rejects(verify("012345", pastor), { code: "SEC_PIN_DENIED" });
  assert.notDeepEqual(records.get(admin.id).sel, records.get(pastor.id).sel);
  assert.doesNotMatch(JSON.stringify(events), /012345|012346|sensitive-password|empreinte/);
});

test("cinq échecs concurrents, verrouillage de quinze minutes et remise à zéro", async () => {
  const { enroll, verify, records, state, events } = setup();
  await enroll();
  const results = await Promise.allSettled(Array.from({ length: 7 }, () => verify("654321")));
  assert.deepEqual(results.map(result => result.reason.code), [
    ...Array(4).fill("SEC_PIN_DENIED"), ...Array(3).fill("SEC_PIN_LOCKED"),
  ]);
  assert.equal(events.filter(event => event.type === "VERROUILLAGE").length, 1);
  assert.equal(records.get(admin.id).essais, 5);
  state.now = 899_999;
  await assert.rejects(verify(), { code: "SEC_PIN_LOCKED" });
  state.now++;
  assert.equal(await verify(), true);
  assert.equal(records.get(admin.id).essais, 0);
});

test("rôle et statut contrôlés dans la session et à la lecture du compte", async () => {
  const { accounts, enroll, verify } = setup();
  await assert.rejects(enroll({ ...admin, role: "MEMBRE" }), { code: "SEC_PIN_DENIED" });
  await assert.rejects(enroll({ ...admin, statut: "INACTIF" }), { code: "SEC_PIN_DENIED" });
  await enroll();
  accounts.get(admin.id).role = "MEMBRE";
  await assert.rejects(verify(), { code: "SEC_PIN_DENIED" });
});

test("réinitialisation désactivée et pannes sans fuite de détails", async () => {
  const { enroll, verify, service, state, events } = setup();
  await assert.rejects(service.reset({ actor: admin }), { code: "SEC_PIN_UNAVAILABLE" });
  state.configuration = false;
  await assert.rejects(enroll(), { code: "SEC_PIN_UNAVAILABLE" });
  state.configuration = true;
  await enroll();
  state.configuration = false;
  await assert.rejects(verify(), { code: "SEC_PIN_UNAVAILABLE" });
  state.configuration = true;
  state.database = false;
  await assert.rejects(verify(), { code: "SEC_PIN_UNAVAILABLE", message: "Opération PIN impossible." });
  assert.equal(events.length, 1);
});
