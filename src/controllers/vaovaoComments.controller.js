import { listVaovaoComments, createVaovaoComment, moderateVaovaoComment } from "../services/vaovaoComments.service.js";

export async function comments(req, res) {
  return res.json({ success: true, data: await listVaovaoComments(req.params.id, req.query, req.auth) });
}
export async function moderationComments(req, res) {
  return res.json({ success: true, data: await listVaovaoComments(req.params.id, req.query, req.auth, true) });
}
export async function addComment(req, res) {
  const data = await createVaovaoComment(req.params.id, req.body, req.auth);
  return res.status(201).json({ success: true, data });
}
export async function moderateComment(req, res) {
  return res.json({ success: true, data: await moderateVaovaoComment(req.params.id, req.params.commentId, req.body, req.auth) });
}
