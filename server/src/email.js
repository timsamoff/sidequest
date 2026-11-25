// Account and purchase emails, sent through Brevo from EMAIL_FROM as "Sidequest Support". Each has a
// plain-text part, since link-only emails landed in Gmail spam during testing.

function compose(lines, link, ignoreNote) {
  const sign = "Sidequest Support, from offWare";
  const textParts = lines.slice();
  if (link) textParts.push(link.url);
  if (ignoreNote) textParts.push("If you didn’t ask for this, you can ignore this email.");
  textParts.push(sign);
  let html = lines.map((l) => "<p>" + l + "</p>").join("");
  if (link) html += '<p><a href="' + link.url + '">' + link.label + "</a></p>";
  if (ignoreNote) html += "<p>If you didn’t ask for this, you can ignore this email.</p>";
  html += "<p>" + sign + "</p>";
  return { text: textParts.join("\n\n"), html };
}

export function resetMail(url) {
  return compose(["Someone asked to reset the password for your Sidequest account.", "The link works once and expires in one hour."],
    { url, label: "Choose a new password" }, true);
}

export function refundMail(amount) {
  return compose(["Your Sidequest purchase" + (amount ? " of " + amount : "") + " has been refunded in full.",
    "Your account is back on the free plan, with every feature. Your quests are untouched.",
    "Questions? Reply to this email."], null, false);
}

export function formatAmount(cents, currency) {
  if (cents == null) return "";
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: (currency || "usd").toUpperCase() });
}

export async function sendEmail(env, to, subject, body) {
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": env.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { name: "Sidequest Support", email: env.EMAIL_FROM },
      to: [{ email: to }],
      subject: subject,
      htmlContent: body.html,
      textContent: body.text
    })
  });
  if (!res.ok) throw new Error("Brevo send failed: " + res.status + " " + (await res.text()));
}
