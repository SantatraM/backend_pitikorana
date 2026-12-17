import { verifyPersonalPin } from "./securityPin.service.js";
import { vaovaoError } from "./vaovaoValidation.js";

const failures = {
  SEC_PIN_INVALID: ["VAOVAO_PIN_FORMAT_INVALID", "Le PIN doit comporter six chiffres."],
  SEC_PIN_DENIED: ["VAOVAO_PIN_INVALID", "Vérification du PIN refusée."],
  SEC_PIN_LOCKED: ["VAOVAO_PIN_RATE_LIMITED", "Trop de tentatives de PIN."],
};

export async function verifyVaovaoDecisionPin({ actor, pin, ...context }) {
  try {
    if (await verifyPersonalPin({ actor, pin, context }) === true) return true;
  } catch (error) {
    if (Object.hasOwn(failures, error?.code)) throw vaovaoError(...failures[error.code]);
    throw vaovaoError("VAOVAO_PIN_UNAVAILABLE", "Le service PIN transversal est indisponible.");
  }
  throw vaovaoError("VAOVAO_PIN_INVALID", "Vérification du PIN refusée.");
}
