// Copied from offware/mail/offware-mail.js by offware's tools/mail-sync.js. Do not edit it here.
// sha256 639ff4638193191dd37ed02744c4987943f49c8cb6ca718179d89ffed99cc360
// Shared email copy and sending for Sidequest and RYEWIRED. Edit it only here, then copy it into
// both apps with node tools/mail-sync.js. The copy rules are in CLAUDE.md under "Email".

export const RESET_LINK_SECONDS = 3600;

const PRODUCTS = {
  sidequest: {
    name: "Sidequest",
    sender: "Sidequest Support",
    description: "a lightweight project planner for juggling several projects",
    inviteExtra: "Bring your ideas, gather your quests, and see where they take you. Ready to join the adventure?",
    thanks: "Thank you for buying Sidequest… Welcome, adventurer!",
    purchase: "signup",
    purchaseSubject: "Your Sidequest purchase",
    refundExtra: "Your quests are untouched. Your Personal Sidequest no longer syncs, and inviting other adventurers into guilds requires a paid plan.",
    refundNoAccount: "Creating an account with this email address won’t add the paid plan."
  },
  ryewired: {
    name: "RYEWIRED",
    sender: "RYEWIRED Support",
    description: "a virtual breadboard for guitar pedal circuits",
    inviteExtra: "",
    thanks: "Thanks for buying RYEWIRED.",
    purchase: "setup",
    purchaseSubject: "Your RYEWIRED license",
    refundExtra: "",
    refundNoAccount: "The link to set up your account no longer works."
  }
};

const FOOTER_TEXT = "--\noffWare\nDifferent thinking. Useful things.\nhttps://offware.io";
const QUESTIONS = "Have questions? Reply to this email.";
const FORGOT = "“Forgot your password?” page";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const days = (n) => (n === 1 ? "1 day" : n + " days");

// A paragraph is a string or a list of parts: strings, { link, label }, and { strong }.
// In the text part, a paragraph with links ends in a colon and lists each URL on its own line.
function render(p) {
  const parts = Array.isArray(p) ? p : [p];
  let text = "", html = "";
  const urls = [];
  parts.forEach((part) => {
    if (typeof part === "string") { text += part; html += esc(part); }
    else if (part.link) {
      text += part.label; urls.push(part.link);
      html += '<a href="' + esc(part.link) + '" style="color:#1a1a1a;font-weight:bold">' + esc(part.label) + "</a>";
    } else if (part.strong != null) { text += part.strong; html += "<strong>" + esc(part.strong) + "</strong>"; }
  });
  if (urls.length) text = text.replace(/[.:]?$/, ":") + "\n" + urls.join("\n");
  return { text, html: '<p style="margin:0 0 14px">' + html + "</p>" };
}

function build(subject, paragraphs) {
  const r = paragraphs.map(render);
  const html = '<div style="font:15px/1.5 Arial,Helvetica,sans-serif;color:#1a1a1a">'
    + r.map((x) => x.html).join("")
    + '<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:28px;border-top:1px solid #cccccc"><tr>'
    + '<td style="padding:14px 12px 0 0"><a href="https://offware.io/" style="text-decoration:none">'
    + '<img src="https://offware.io/assets/art/icon-192.png" width="40" height="40" alt="offWare" style="display:block;border:0"></a></td>'
    + '<td style="padding-top:14px;font:13px/1.4 Arial,Helvetica,sans-serif;color:#555555">'
    + '<strong style="color:#1a1a1a">offWare</strong><br>Different thinking. Useful things.</td>'
    + "</tr></table></div>";
  return { subject, text: r.map((x) => x.text).join("\n\n") + "\n\n" + FOOTER_TEXT, html };
}

export function formatAmount(cents, currency) {
  if (cents == null) return "";
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: (currency || "usd").toUpperCase() });
}

export function offwareMail(key) {
  const p = PRODUCTS[key];
  if (!p) throw new Error("Unknown product for email: " + key);
  const n = p.name;
  return {
    reset: ({ link }) => build("Reset your " + n + " password", [
      "Someone asked to reset the password for your " + n + " account.",
      [{ link, label: "Choose a new password" }],
      "The link works once and expires in an hour. If you didn’t ask for this, you can ignore this email, and your password won’t change."
    ]),

    upgrade: ({ username, link }) => build("Your " + n + " upgrade", [
      p.thanks,
      ["Your account, ", { strong: username }, ", is now on the paid plan."],
      [{ link, label: "Sign in to " + n }, "."],
      QUESTIONS
    ]),

    // Sidequest buyers sign up with the purchase email; RYEWIRED buyers get a setup link that expires.
    purchase: ({ link, days: life, forgotLink }) => build(p.purchaseSubject, p.purchase === "signup" ? [
      p.thanks,
      [{ link, label: "Create your account" }, " with this email address, and the paid plan will be applied automatically."],
      QUESTIONS
    ] : [
      p.thanks,
      [{ link, label: "Set up your account" }, " by choosing a username and password."],
      ["The link works once and expires in " + days(life) + ". If it expires, enter this email address on the ",
        { link: forgotLink, label: FORGOT }, " to get a new one."],
      QUESTIONS
    ]),

    refund: ({ amount, hadAccount }) => build("Your " + n + " refund", [
      "Your " + n + " purchase" + (amount ? " of " + amount : "") + " has been refunded in full.",
      hadAccount ? "Your account is back on the free plan." + (p.refundExtra ? " " + p.refundExtra : "") : p.refundNoAccount,
      QUESTIONS
    ]),

    // Pass days only when the invite link expires.
    invite: ({ link, days: life }) => build("You’re invited to " + n, [
      "You’ve been invited to try " + n + ", " + p.description + "." + (p.inviteExtra ? " " + p.inviteExtra : ""),
      [{ link, label: "Create your account" }],
      (life ? "The link works once and expires in " + days(life) + ". " : "") + "If you weren’t expecting this, you can ignore this email."
    ]),

    reminder: ({ username, link, forgotLink }) => build("Your " + n + " account is waiting for you", [
      ["Your " + n + " account is waiting for you. Your username is ", { strong: username }, "."],
      [{ link, label: "Sign in to " + n }],
      ["If you’ve forgotten your password, enter this email address on the ", { link: forgotLink, label: FORGOT }, "."]
    ]),

    // Sidequest only: an admin handed a guild to another member. These go to the old and new Guildmaster.
    transferFrom: ({ guild, to }) => build("Your " + n + " guild has a new Guildmaster", [
      [n + " Support made ", { strong: to }, " the Guildmaster of ", { strong: guild }, "."],
      "You’re still a member of the guild, and its quests haven’t changed.",
      QUESTIONS
    ]),

    transferTo: ({ guild, free, link }) => build("You’re now a Guildmaster in " + n, [
      [n + " Support made you the Guildmaster of ", { strong: guild }, ". You can manage it from Options."],
      ...(free ? ["Inviting new adventurers requires a paid plan."] : []),
      [{ link, label: "Sign in to " + n }, "."],
      QUESTIONS
    ]),

    // EMAIL_DRY_RUN=1 skips the send, for local testing only.
    async send(env, to, mail) {
      if (env.EMAIL_DRY_RUN === "1") return { dryRun: true };
      if (!env.BREVO_API_KEY || !env.EMAIL_FROM) throw new Error("Email isn’t configured.");
      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": String(env.BREVO_API_KEY).trim(), "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          sender: { name: p.sender, email: env.EMAIL_FROM },
          to: [{ email: to }],
          subject: mail.subject,
          textContent: mail.text,
          htmlContent: mail.html
        })
      });
      if (!res.ok) throw new Error("The email couldn’t be sent (Brevo " + res.status + ").");
      return { dryRun: false };
    }
  };
}
