import "dotenv/config";
import { recoveryService } from "../src/services/passwordRecovery.service.js";
import { recoveryEnv } from "../src/services/passwordRecoveryProtection.js";
if(recoveryEnv("RECOVERY_EMAIL_ENABLED")!=="true")throw new Error("RECOVERY_EMAIL_NOT_CONFIGURED");
// Run manually only after migration/SMTP validation; never log addresses or tokens.
try{console.log(await recoveryService.processEmails(10));process.exitCode=0;}catch{console.error("RECOVERY_EMAIL_PROCESSING_FAILED");process.exitCode=1;}
