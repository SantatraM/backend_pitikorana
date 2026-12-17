import { Router } from "express";
import { getRequestCookie } from "../config/authCookies.js";
import { createSupabaseAuthClient } from "../lib/supabaseAuth.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireRole } from "../middlewares/role.middleware.js";
import { securityPinService } from "../services/securityPin.service.js";

export async function confirmPassword(req, password) {
  const client = createSupabaseAuthClient();
  const token = getRequestCookie(req, "pitikorana_access_token");
  const { data: current, error: identityError } = await client.auth.getUser(token);
  if (identityError || current?.user?.id !== req.auth.authUserId) throw new Error("PIN_IDENTITY_UNAVAILABLE");
  const { email, phone } = current.user;
  if (!email && !phone) throw new Error("PIN_IDENTITY_UNAVAILABLE");
  const { data, error } = await client.auth.signInWithPassword(email ? { email, password } : { phone, password });
  if (error?.status === 429) return "LOCKED";
  if (error?.code === "invalid_credentials") return false;
  if (error || !data?.session) throw new Error("PIN_REAUTH_UNAVAILABLE");
  const { error: signOutError } = await client.auth.signOut({ scope: "local" });
  if (signOutError) throw new Error("PIN_REAUTH_UNAVAILABLE");
  return data.user?.id === req.auth.authUserId;
}

function respondError(res, error) {
  const known = {
    SEC_PIN_INVALID: 400, SEC_PIN_DENIED: 403, SEC_PIN_CONFLICT: 409,
    SEC_PIN_LOCKED: 429, SEC_PIN_UNAVAILABLE: 503,
  };
  const code = Object.hasOwn(known, error?.code) ? error.code : "SEC_PIN_UNAVAILABLE";
  return res.status(known[code]).json({ success: false, code, message: "Opération PIN impossible." });
}

const router = Router();
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.use(requireAuth, requireRole("ADMIN", "PASTEUR"));
router.get("/pin", async (req, res) => {
  try {
    const status = await securityPinService.getStatus({
      actor: req.auth.compte, authUserId: req.auth.authUserId,
    });
    return res.json(status);
  } catch (error) {
    return respondError(res, error);
  }
});
router.post("/pin", async (req, res) => {
  try {
    if (!req.body || Object.keys(req.body).some(key => !["pin", "mot_de_passe"].includes(key))) {
      return respondError(res, { code: "SEC_PIN_INVALID" });
    }
    await securityPinService.enroll({
      actor: req.auth.compte, authUserId: req.auth.authUserId,
      pin: req.body.pin, password: req.body.mot_de_passe,
      confirmPassword: password => confirmPassword(req, password),
    });
    return res.status(201).json({ success: true });
  } catch (error) {
    return respondError(res, error);
  }
});
router.post("/pin/reinitialisation", async (req, res) => {
  try {
    await securityPinService.reset({ actor: req.auth.compte });
    return res.sendStatus(204);
  } catch (error) {
    return respondError(res, error);
  }
});

export default router;
