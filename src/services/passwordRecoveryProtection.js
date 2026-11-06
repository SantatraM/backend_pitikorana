import { createHmac, randomBytes, timingSafeEqual, createCipheriv, createDecipheriv } from "node:crypto";
import database from "../config/db.js";
import { getRequestContext } from "../config/requestContext.js";
import { getRequestCookie } from "../config/authCookies.js";
export const recoveryEnv = key => getRequestContext()?.env?.[key] ?? process.env[key];
export const recoveryError = (code, status=400, retryAfter) => Object.assign(new Error(code), {code,status,retryAfter});
export function digest(value) {
 const key=recoveryEnv("RECOVERY_SECRET");
 if(typeof key!=="string" || key.length<32) throw recoveryError("RECOVERY_UNAVAILABLE",503);
 return createHmac("sha256",key).update(`recovery:v1:${value}`).digest("hex");
}
export function equalHash(a,b){return typeof a==="string" && typeof b==="string" && /^[a-f0-9]{64}$/.test(a) && /^[a-f0-9]{64}$/.test(b) && timingSafeEqual(Buffer.from(a),Buffer.from(b));}
export const opaque = () => randomBytes(32).toString("base64url");
export function code(){const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";return [...randomBytes(20)].map(n=>alphabet[n%32]).join("").match(/.{4}/g).join("-");}
export function normalizeCode(value){if(typeof value!=="string")return null;const s=value.trim().toUpperCase();return /^(?:[A-HJ-NP-Z2-9]{20}|[A-HJ-NP-Z2-9]{4}(?:-[A-HJ-NP-Z2-9]{4}){4})$/.test(s)?s.replaceAll("-",""):null;}
function encryptionKey(){const key=recoveryEnv("RECOVERY_ENCRYPTION_KEY");if(!/^[a-f0-9]{64}$/i.test(key??""))throw recoveryError("RECOVERY_UNAVAILABLE",503);return Buffer.from(key,"hex");}
export function seal(value,aad){const iv=randomBytes(12);const cipher=createCipheriv("aes-256-gcm",encryptionKey(),iv);cipher.setAAD(Buffer.from(aad));const body=Buffer.concat([cipher.update(JSON.stringify(value),"utf8"),cipher.final()]);return [iv,cipher.getAuthTag(),body].map(b=>b.toString("base64url")).join(".");}
export function unseal(value,aad){try{const [iv,tag,body]=value.split(".").map(v=>Buffer.from(v,"base64url"));const cipher=createDecipheriv("aes-256-gcm",encryptionKey(),iv);cipher.setAAD(Buffer.from(aad));cipher.setAuthTag(tag);return JSON.parse(Buffer.concat([cipher.update(body),cipher.final()]).toString("utf8"));}catch{throw recoveryError("RECOVERY_UNAVAILABLE",503);}}
export function assertOrigin(req){let expected;try{expected=new URL(recoveryEnv("FRONTEND_URL")).origin;}catch{throw recoveryError("RECOVERY_UNAVAILABLE",503);}const origin=req.get("Origin");const local=["development","test"].includes(recoveryEnv("NODE_ENV"))&&/^http:\/\/(localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin??"");if(!origin || (origin!==expected&&!local))throw recoveryError("RECOVERY_FORBIDDEN",403);}
export function csrf(req){const payload=`${Date.now()}.${opaque()}`;return `${payload}.${digest(`csrf:${req.auth.compte.id}:${getRequestCookie(req,"pitikorana_access_token")}:${payload}`)}`;}
export function assertCsrf(req){const token=req.get("X-Recovery-CSRF")??"";const [time,nonce,signature,extra]=token.split(".");const elapsed=Date.now()-Number(time);if(extra||!nonce||!Number.isFinite(elapsed)||elapsed<0||elapsed>900000||!equalHash(signature,digest(`csrf:${req.auth.compte.id}:${getRequestCookie(req,"pitikorana_access_token")}:${time}.${nonce}`)))throw recoveryError("RECOVERY_FORBIDDEN",403);}
export async function quota(subject,limit,seconds=900){const start=Math.floor(Date.now()/(seconds*1000))*seconds*1000;const rows=await database.query(`INSERT INTO public.recuperation_quota(cle,fenetre,nombre,expiration) VALUES($1,$2,1,$3)
 ON CONFLICT(cle,fenetre) DO UPDATE SET nombre=recuperation_quota.nombre+1 WHERE recuperation_quota.nombre<$4 RETURNING nombre`,[digest(`quota:${subject}`),new Date(start),new Date(start+seconds*1000),limit]);if(!rows.rows.length)throw recoveryError("RECOVERY_RATE_LIMIT",429,Math.max(1,Math.ceil((start+seconds*1000-Date.now())/1000)));await database.query(`DELETE FROM public.recuperation_quota WHERE (cle,fenetre) IN (SELECT cle,fenetre FROM public.recuperation_quota WHERE expiration<now() ORDER BY expiration LIMIT 100)`);}
export function cookieOptions(){return {httpOnly:true,secure:recoveryEnv("NODE_ENV")==="production",sameSite:"strict",path:"/api/recuperation",maxAge:600000};}
export function sendRecoveryError(res,error){const known=/^RECOVERY_[A-Z_]+$/.test(error.code??"");const status=known?error.status:503;res.set("Cache-Control","no-store");if(error.retryAfter)res.set("Retry-After",String(error.retryAfter));return res.status(status??503).json({success:false,code:known?error.code:"RECOVERY_UNAVAILABLE",message:"La récupération ne peut pas être effectuée pour le moment."});}
