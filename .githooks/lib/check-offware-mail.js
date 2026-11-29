// Copied from offware/mail/ by offware's tools/mail-sync.js. Checks that this app's copy of the shared
// email module is unedited and current, and that nothing else here sends mail through Brevo.
"use strict";
const cp = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const HEADER = "// Copied from offware/mail/offware-mail.js by offware's tools/mail-sync.js. Do not edit it here.";
const hash = (s) => crypto.createHash("sha256").update(s.replace(/\r\n/g, "\n")).digest("hex");

function git(root, args) {
  try { return cp.execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); }
  catch (e) { return null; }
}

// Splits a copy into its recorded hash and the module text after the two header lines.
function parseCopy(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const m = lines[1] && lines[1].match(/^\/\/ sha256 ([0-9a-f]{64})$/);
  if (lines[0] !== HEADER || !m) return null;
  return { recorded: m[1], body: lines.slice(2).join("\n") };
}

// copy and scanDir are relative to the repo root. staged reads the index instead of the working tree.
function check({ root, copy, scanDir, staged }) {
  root = root || (git(process.cwd(), ["rev-parse", "--show-toplevel"]) || process.cwd()).trim();
  const out = [];
  const add = (file, message) => out.push({ rule: "offware-mail", file, line: 0, message });
  const rel = copy.replace(/\\/g, "/");
  const text = staged ? git(root, ["show", ":" + rel]) : (fs.existsSync(path.join(root, rel)) ? fs.readFileSync(path.join(root, rel), "utf8") : null);
  if (text === null) { add(rel, "The shared email module is missing. Run node tools/mail-sync.js in the offware repo."); return out; }
  const c = parseCopy(text);
  if (!c) add(rel, "The header is missing or changed. Run node tools/mail-sync.js in the offware repo.");
  else if (hash(c.body) !== c.recorded) add(rel, "This copy was edited here. Make the change in offware/mail/offware-mail.js and run node tools/mail-sync.js.");
  else {
    const src = path.resolve(root, "..", "offware", "mail", "offware-mail.js");
    if (fs.existsSync(src) && hash(fs.readFileSync(src, "utf8")) !== c.recorded) {
      add(rel, "This copy is older than offware/mail/offware-mail.js. Run node tools/mail-sync.js in the offware repo.");
    }
  }
  const grep = git(root, ["grep", "-l"].concat(staged ? ["--cached"] : []).concat(["api.brevo.com", "--", scanDir])) || "";
  grep.split("\n").filter(Boolean).filter((f) => f !== rel).forEach((f) => {
    add(f, "Sends mail through Brevo outside the shared module. Use offwareMail() from " + path.basename(rel) + ".");
  });
  return out;
}

module.exports = { check, parseCopy, hash, HEADER };

if (require.main === module) {
  const args = process.argv.slice(2);
  const staged = args.indexOf("--staged") >= 0;
  const [copy, scanDir] = args.filter((a) => a !== "--staged");
  if (!copy || !scanDir) { console.error("Usage: check-offware-mail.js <copy> <scanDir> [--staged]"); process.exit(2); }
  const found = check({ copy, scanDir, staged });
  found.forEach((v) => console.error("[offware-mail] " + v.file + ": " + v.message));
  process.exit(found.length ? 1 : 0);
}
