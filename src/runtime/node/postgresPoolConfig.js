// No environment/file access at import time; only the local Node pool calls this.
import { readFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import { isIP } from "node:net";
import { checkServerIdentity } from "node:tls";

export function postgresPoolConfig(env = process.env, readCA = readFileSync) {
  try {
    if (env.NODE_TLS_REJECT_UNAUTHORIZED === "0") throw new Error();
    const url = new URL(env.DATABASE_URL);
    const port = Number(url.port || 5432);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname ||
        !url.username || !url.password || url.pathname.length < 2 || url.hash ||
        !Number.isInteger(port) || port < 1 || port > 65535) throw new Error();
    // Never pass connectionString to pg: its URL options can replace SSL.
    const modes = url.searchParams.getAll("sslmode");
    if (modes.length > 1) throw new Error();
    for (const [key, value] of url.searchParams) {
      if (key !== "sslmode" || !["require", "verify-ca", "verify-full"].includes(value)) throw new Error();
    }
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const ssl = {
      rejectUnauthorized: true,
      checkServerIdentity: (_name, cert) => checkServerIdentity(host, cert),
      ...(!isIP(host) && { servername: host }),
    };
    if (env.DATABASE_CA_FILE !== undefined) {
      if (typeof env.DATABASE_CA_FILE !== "string" || !env.DATABASE_CA_FILE.trim()) throw new Error();
      const pem = readCA(env.DATABASE_CA_FILE, "utf8");
      const certificates = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
      if (!certificates?.length || pem.replace(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g, "").trim()) throw new Error();
      for (const value of certificates) {
        const cert = new X509Certificate(value);
        if (!cert.ca || Date.parse(cert.validFrom) > Date.now() || Date.parse(cert.validTo) <= Date.now()) throw new Error();
      }
      ssl.ca = pem;
    }
    return { host, port, user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.slice(1)), ssl };
  } catch {
    // Configuration may contain secrets; never include the original cause.
    throw Object.assign(new Error("Configuration TLS PostgreSQL invalide"), { code: "DATABASE_TLS_CONFIG_INVALID" });
  }
}
