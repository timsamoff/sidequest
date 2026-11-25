import { betterAuth } from "better-auth";
import { magicLink, admin } from "better-auth/plugins";
import { ensurePersonalGuild } from "./guilds.js";
import { claimPurchases } from "./payments.js";

// Built per request because the bindings and secrets arrive with the request's env.
export function createAuth(env) {
  return betterAuth({
    database: env.DB,
    baseURL: env.BASE_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [env.BASE_URL],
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
    socialProviders: {
      google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
    },
    plugins: [
      admin({ defaultRole: "user" }),
      magicLink({
        expiresIn: 600,
        sendMagicLink: async ({ email, url }) => {
          await sendEmail(env, email, "Your Sidequest sign-in link", signInHtml(url));
        }
      })
    ]
  });
}

function signInHtml(url) {
  return "<p>Use this link to sign in to Sidequest. It works once and expires in 10 minutes.</p>"
    + '<p><a href="' + url + '">Sign in to Sidequest</a></p>'
    + "<p>If you did not ask for this, you can ignore this email.</p>";
}

async function sendEmail(env, to, subject, html) {
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": env.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { name: "Sidequest", email: env.EMAIL_FROM },
      to: [{ email: to }],
      subject: subject,
      htmlContent: html
    })
  });
  if (!res.ok) throw new Error("Brevo send failed: " + res.status + " " + (await res.text()));
}
