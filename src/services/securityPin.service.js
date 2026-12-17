import { createHmac, pbkdf2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { getRequestContext } from "../config/requestContext.js";
import { securityPinRepository } from "./securityPin.repository.js";

const derive = promisify(pbkdf2);
const roles = new Set(["ADMIN", "PASTEUR"]);
const statuses = Object.freeze({ INVALID: 400, DENIED: 403, CONFLICT: 409, LOCKED: 429, UNAVAILABLE: 503 });
const lockDuration = 15 * 60 * 1000;

function failure(result) {
  return Object.assign(new Error("Opération PIN impossible."), { code: `SEC_PIN_${result}`, status: statuses[result] });
}

function assertActor(actor) {
  if (!actor?.id || actor.statut !== "ACTIF" || !roles.has(actor.role)) throw failure("DENIED");
}

function canUse(account) {
  return account?.statut === "ACTIF" && roles.has(account.role);
}

function validPin(pin) {
  return typeof pin === "string" && /^[0-9]{6}$/.test(pin);
}

function configuration() {
  const read = name => getRequestContext()?.env?.[name] ?? process.env[name];
  const version = read("SEC_PIN_KEY_VERSION");
  const entries = JSON.parse(read("SEC_PIN_KEYS") ?? "{}");
  const keys = new Map(Object.entries(entries).filter(([name, key]) =>
    /^[A-Za-z0-9_-]{1,32}$/.test(name) && typeof key === "string" && /^[a-f0-9]{64}$/i.test(key)
  ).map(([name, key]) => [name, Buffer.from(key, "hex")]));
  if (!keys.has(version)) throw failure("UNAVAILABLE");
  return { version, keys };
}

async function fingerprint(id, pin, salt, key) {
  const input = createHmac("sha256", key).update(`SEC-PIN-001\0${id}\0${pin}`).digest();
  return derive(input, salt, 600_000, 32, "sha256");
}

async function perform(operation) {
  let result;
  try {
    result = await operation();
  } catch {
    throw failure("UNAVAILABLE");
  }
  if (result !== true) throw failure(result);
  return true;
}

export function createSecurityPinService({
  repository = securityPinRepository, readConfiguration = configuration, now = Date.now,
  eligible = canUse,
} = {}) {
  const authorize = async actor => {
    if (!actor?.id || actor.statut !== 'ACTIF' || !await eligible(actor)) throw failure('DENIED');
  };
  return {
    async getStatus({ actor, authUserId }) {
      await authorize(actor);
      if (!authUserId) throw failure("DENIED");
      let configured;
      try {
        configured = await repository.getConfigured(actor.id, authUserId);
      } catch {
        throw failure("UNAVAILABLE");
      }
      if (configured === null) throw failure("DENIED");
      return { configured };
    },

    async enroll({ actor, authUserId, pin, password, confirmPassword }) {
      await authorize(actor);
      if (!validPin(pin) || typeof password !== "string" || !password || password.length > 128) {
        throw failure("INVALID");
      }
      if (!authUserId) throw failure("DENIED");
      return perform(async () => {
        const { version, keys } = readConfiguration();
        const key = keys.get(version);
        if (!key) return "UNAVAILABLE";
        const confirmation = await confirmPassword(password);
        if (confirmation === "LOCKED") return "LOCKED";
        if (confirmation !== true) return "DENIED";
        const salt = randomBytes(16);
        const hash = await fingerprint(actor.id, pin, salt, key);
        return repository.withAccount(actor.id, async tx => {
          if (!tx?.account || !await eligible({ ...tx.account, id: actor.id }) || tx.account.id_auth_user !== authUserId) return "DENIED";
          if (tx.pin) return "CONFLICT";
          await tx.create({ hash, salt, version });
          await tx.event("CREATION");
          return true;
        });
      });
    },

    async reset({ actor }) {
      await authorize(actor);
      throw failure("UNAVAILABLE");
    },

    // Call outside the module transaction so a failed decision cannot roll back attempts.
    async verifyPersonalPin({ actor, pin, context }) {
      await authorize(actor);
      if (!validPin(pin) || typeof context?.action !== "string" || !context.action.trim()) {
        throw failure("INVALID");
      }
      return perform(async () => {
        const { keys } = readConfiguration();
        return repository.withAccount(actor.id, async tx => {
          if (!tx?.account || !await eligible({ ...tx.account, id: actor.id }) || !tx.pin) return "DENIED";
          const record = tx.pin;
          const instant = now();
          const previousLock = record.verrouille_jusqua;
          if (previousLock && new Date(previousLock).getTime() > instant) return "LOCKED";
          const key = keys.get(record.version_cle);
          if (!key || record.empreinte.length !== 32 || record.sel.length !== 16) return "UNAVAILABLE";
          const hash = await fingerprint(actor.id, pin, record.sel, key);
          if (timingSafeEqual(hash, record.empreinte)) {
            if (record.essais || previousLock) await tx.attempts(0, null);
            await tx.event("VERIFICATION_ACCEPTEE");
            return true;
          }
          const count = (previousLock ? 0 : record.essais) + 1;
          const locked = count >= 5;
          await tx.attempts(count, locked ? new Date(now() + lockDuration) : null);
          await tx.event(locked ? "VERROUILLAGE" : "VERIFICATION_REFUSEE");
          return locked ? "LOCKED" : "DENIED";
        });
      });
    },
  };
}

export const securityPinService = createSecurityPinService();
export const { verifyPersonalPin } = securityPinService;
