import { getVaovaoFeatured, getVaovaoFeature, changeVaovaoFeature,
  getVaovaoNotifications, markVaovaoNotificationRead } from "../services/vaovaoEngagement.service.js";

export async function featured(req, res) { return res.json({ success: true, data: await getVaovaoFeatured(req.query, req.auth) }); }
export async function featureDetail(req, res) { return res.json({ success: true, data: await getVaovaoFeature(req.params.id, req.auth) }); }
export async function scheduleFeature(req, res) { return res.json({ success: true, data: await changeVaovaoFeature(req.params.id, req.body, req.auth) }); }
export async function stopFeature(req, res) { return res.json({ success: true, data: await changeVaovaoFeature(req.params.id, req.body, req.auth, true) }); }
export async function notifications(req, res) { return res.json({ success: true, data: await getVaovaoNotifications(req.query, req.auth) }); }
export async function readNotification(req, res) { return res.json({ success: true, data: await markVaovaoNotificationRead(req.params.id, req.body, req.auth) }); }
