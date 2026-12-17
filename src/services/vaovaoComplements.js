import database from "../config/db.js";
import { vaovaoError } from "./vaovaoValidation.js";

export function pagination(page, limit, total) {
  return { page, limit, total, total_pages: Math.ceil(total / limit) };
}

export async function complementTransaction(feature, work) {
  try {
    return await database.transaction(work);
  } catch (error) {
    if (["42P01", "42703", "42501"].includes(error.code)) {
      throw vaovaoError(`VAOVAO_${feature}_UNAVAILABLE`, "Fonctionnalité VAOVAO indisponible.");
    }
    throw error;
  }
}
