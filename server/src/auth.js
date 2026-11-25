import { betterAuth } from "better-auth";
import { magicLink, admin, username } from "better-auth/plugins";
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

// Someone could sign up with another person's email and a password, then wait. When the real owner
// proves the email by link or Google, that unproven password is removed.
export async function dropPassword(db, userId) {
  await db.prepare("DELETE FROM \"account\" WHERE \"userId\" = ? AND \"providerId\" = 'credential'").bind(userId).run();
}

// Built per request because the bindings and secrets arrive with the request's env.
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
        "/sign-in/magic-link": { window: 300, max: 3 },
        "/request-password-reset": { window: 300, max: 3 }
      }
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 3600,
      password: { hash: hashPassword, verify: verifyPassword },
      sendResetPassword: async ({ user, token }) => {
        await sendEmail(env, user.email, "Reset your Sidequest password", resetMail(env.BASE_URL + "/reset.html?token=" + token));
      }
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: 3600,
      sendVerificationEmail: async ({ user, url }) => {
        await sendEmail(env, user.email, "Confirm your Sidequest email", verifyMail(url));
      }
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            await ensurePersonalGuild(env.DB, user, Date.now());
            await claimPurchases(env.DB, user, Date.now());
          }
        },
        // A link or Google sets emailVerified only on an unverified account, so this marks the first proof.
        update: {
          before: async (data, ctx) => { if (ctx && data.emailVerified === true) ctx.sqFirstProof = true; },
          after: async (user, ctx) => {
            if (ctx && ctx.sqFirstProof && ctx.path !== "/verify-email") await dropPassword(env.DB, user.id);
          }
        }
      }
    },
    socialProviders: {
      google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
    },
    plugins: [
      admin({ defaultRole: "user" }),
      username({ minUsernameLength: 3, maxUsernameLength: 32 }),
      magicLink({
        expiresIn: 600,
        sendMagicLink: async ({ email, url }) => {
          await sendEmail(env, email, "Your Sidequest sign-in link", signInMail(url));
        }
      })
    ]
  });
}

// Each email has a plain-text part; the first link-only sign-in emails landed in spam.
function mail(lines, url, label) {
  const text = lines.join("\n\n") + "\n\n" + url + "\n\nIf you didn’t ask for this, you can ignore this email.\n\nSidequest, from offWare";
  const html = lines.map((l) => "<p>" + l + "</p>").join("")
    + '<p><a href="' + url + '">' + label + "</a></p>"
    + "<p>If you didn’t ask for this, you can ignore this email.</p><p>Sidequest, from offWare</p>";
  return { text, html };
}

function signInMail(url) {
  return mail(["Here’s your link to sign in to Sidequest.", "It works once and expires in 10 minutes."], url, "Sign in to Sidequest");
}

function verifyMail(url) {
  return mail(["Thanks for creating a Sidequest account.", "Confirm your email address to finish. The link expires in one hour."], url, "Confirm my email");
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
      to: [{ email: to }],
      subject: subject,
      htmlContent: body.html,
      textContent: body.text
    })
  });
  if (!res.ok) throw new Error("Brevo send failed: " + res.status + " " + (await res.text()));
}
