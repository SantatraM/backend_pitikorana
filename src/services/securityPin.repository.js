import database from "../config/db.js";

export const securityPinRepository = {
  async getConfigured(id, authUserId) {
    const { rows: [account] } = await database.query(
      `SELECT EXISTS (
         SELECT 1 FROM public.securite_pin_compte pin WHERE pin.id_compte = c.id
       ) AS configured
       FROM public.compte_membre c
       JOIN public.role r ON r.id = c.id_role
       JOIN public.statut_compte_membre s ON s.id = c.id_statut_compte
       WHERE c.id = $1 AND c.id_auth_user = $2
         AND r.code IN ('ADMIN', 'PASTEUR') AND s.code = 'ACTIF'`,
      [id, authUserId],
    );
    return account?.configured ?? null;
  },

  withAccount(id, callback) {
    return database.transaction(async () => {
      const { rows: [account] } = await database.query(
        `SELECT c.id_auth_user, r.code AS role, s.code AS statut
         FROM public.compte_membre c
         JOIN public.role r ON r.id = c.id_role
         JOIN public.statut_compte_membre s ON s.id = c.id_statut_compte
         WHERE c.id = $1 FOR UPDATE OF c`, [id],
      );
      if (!account) return callback(null);
      const { rows: [pin] } = await database.query(
        `SELECT empreinte, sel, version_cle, essais, verrouille_jusqua
         FROM public.securite_pin_compte WHERE id_compte = $1`, [id],
      );
      return callback({
        account,
        pin,
        async create(record) {
          await database.query(
            `INSERT INTO public.securite_pin_compte
             (id_compte, empreinte, sel, version_cle, essais, verrouille_jusqua)
             VALUES ($1, $2, $3, $4, 0, NULL)`, [id, record.hash, record.salt, record.version],
          );
        },
        async attempts(count, until) {
          await database.query(
            `UPDATE public.securite_pin_compte SET essais = $2, verrouille_jusqua = $3
             WHERE id_compte = $1`, [id, count, until],
          );
        },
        async event(type) {
          await database.query(
            "INSERT INTO public.securite_pin_evenement (id_compte, type_evenement) VALUES ($1, $2)",
            [id, type],
          );
        },
      });
    });
  },
};
