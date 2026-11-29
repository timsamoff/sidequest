// Sidequest's handle on the shared offWare email module. Change the wording in the offware repo's
// mail/offware-mail.js, never in offware-mail.js here (a pre-commit check blocks local edits).
import { offwareMail } from "./offware-mail.js";

export const mail = offwareMail("sidequest");
export { formatAmount, RESET_LINK_SECONDS } from "./offware-mail.js";
