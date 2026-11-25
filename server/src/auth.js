import { betterAuth } from "better-auth";
import { admin, username } from "better-auth/plugins";
import { ensurePersonalGuild } from "./guilds.js";
import { claimPurchases } from "./payments.js";

// PBKDF2 through Web Crypto, as in Ryewired: Better Auth's default scrypt costs too much CPU for the
// Workers Free plan. Web Crypto caps PBKDF2 at 100,000 iterations.
const ITERATIONS = 100000;
const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex) => new Uint8Array(hex.match(/../g).map((h) => parseInt(h, 16)));

async function derive(password, salt) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, key, 256);
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return toHex(salt) + ":" + toHex(await derive(password, salt));
}

export async function verifyPassword({ hash, password }) {
  const [saltHex, keyHex] = String(hash).split(":");
  if (!saltHex || !keyHex) return false;
  const got = new Uint8Array(await derive(password, fromHex(saltHex)));
  const want = fromHex(keyHex);
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i];
  return diff === 0;
}

// Built per request because the bindings and secrets arrive with the request's env. Sign-in is a
// username or email with a password; emails are never confirmed (Tim, 2026-11-25).
export function createAuth(env) {
  return betterAuth({
    database: env.DB,
    baseURL: env.BASE_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [env.BASE_URL],
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"] } },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 60,
      customRules: {
        "/sign-in/username": { window: 300, max: 5 },
        "/sign-in/email": { window: 300, max: 5 },
        "/sign-up/email": { window: 3600, max: 5 },
        "/request-password-reset": { window: 300, max: 3 }
      }
    },
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
      minPasswordLength: 10,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 3600,
      password: { hash: hashPassword, verify: verifyPassword },
      sendResetPassword: async ({ user, token }) => {
        await sendEmail(env, user.email, "Reset your Sidequest password", resetMail(env.BASE_URL + "/reset.html?token=" + token));
      }
    },
    user: { changeEmail: { enabled: true, updateEmailWithoutVerification: true } },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            await ensurePersonalGuild(env.DB, user, Date.now());
            await claimPurchases(env.DB, user, Date.now());
          }
        }
      }
    },
    plugins: [
      admin({ defaultRole: "user" }),
      username({ minUsernameLength: 3, maxUsernameLength: 32 })
    ]
  });
}

// Each email has a plain-text part; link-only emails landed in Gmail spam during testing.
function mail(lines, url, label) {
  const text = lines.join("\n\n") + "\n\n" + url + "\n\nIf you didn’t ask for this, you can ignore this email.\n\nSidequest, from offWare";
  const html = lines.map((l) => "<p>" + l + "</p>").join("")
    + '<p><a href="' + url + '">' + label + "</a></p>"
    + "<p>If you didn’t ask for this, you can ignore this email.</p><p>Sidequest, from offWare</p>";
  return { text, html };
}

function resetMail(url) {
  return mail(["Someone asked to reset the password for your Sidequest account.", "The link works once and expires in one hour."], url, "Choose a new password");
}

async function sendEmail(env, to, subject, body) {
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": env.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { name: "Sidequest", email: env.EMAIL_FROM },
      replyTo: env.EMAIL_REPLY_TO ? { email: env.EMAIL_REPLY_TO } : undefined,
      to: [{ email: to }],
      subject: subject,
      htmlContent: body.html,
      textContent: body.text
    })
  });
  if (!res.ok) throw new Error("Brevo send failed: " + res.status + " " + (await res.text()));
}
