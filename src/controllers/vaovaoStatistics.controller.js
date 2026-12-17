import { getVaovaoStatistics, recordVaovaoConsultation } from "../services/vaovaoStatistics.service.js";

export async function statistics(req, res) {
  return res.json({ success: true, data: await getVaovaoStatistics(req.query, req.auth) });
}

export async function consultation(req, res) {
  await recordVaovaoConsultation(req.params.id, req.auth);
  return res.status(204).end();
}
