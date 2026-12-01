// Guild tags and the open guild: which quests and tasks each view shows, per-guild values, history kept for
// every guild, normalize() keeping tags, and signed-out use staying exactly as before.
const { JSDOM } = require("jsdom");
const fs = require("fs");
const path = require("path");
const { register } = require("module");
const { pathToFileURL } = require("url");
const html = fs.readFileSync(path.join(__dirname, "..", "app", "index.html"), "utf8");

register(pathToFileURL(path.join(__dirname, "isolate-loader.mjs")));

let counter = 0;
async function mk() {
  const dom = new JSDOM(html, { url: "https://example.test/", pretendToBeVisual: true });
  dom.window.scrollTo = () => {};
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, "localStorage", { value: dom.window.localStorage, configurable: true, writable: true });
  global.FileReader = dom.window.FileReader;
  await import("../app/app.js?run=" + (++counter));
  await Promise.resolve();
  await Promise.resolve();
  const tag = "?run=" + counter;
  return {
    dom: dom,
    St: await import("../app/state.js" + tag),
    M: await import("../app/model.js" + tag),
    G: await import("../app/guild-view.js" + tag),
    L: await import("../app/lifecycle.js" + tag),
    A: await import("../app/app.js" + tag),
    D: await import("../app/dialogs.js" + tag)
  };
}

let fails = 0;
const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };

async function main() {
  const { dom, St, M, G, L, A, D } = await mk();
  const today = St.state.start;
  // Two personal quests and two in a shared guild "work", each with one scheduled task.
  const mkq = (id, name, guild, extra) => St.quest(id, name, "active", Object.assign({ guild: guild, start: today }, extra));
  const s = St.state;
  s.quests = [mkq("p1", "Paint the shed", ""), mkq("p2", "Plant bulbs", ""), mkq("w1", "Ship the report", "work"), mkq("w2", "Hire an editor", "work")];
  s.tasks = ["p1", "p2", "w1", "w2"].map((q, i) => St.task("t" + i, 1, q, "Task for " + q, "Done"));
  s.decisions = []; s.bin = []; s.pins = [];
  s.guildMeta = St.cleanGuildMeta({ work: { days: 14, blockWord: "Week", wipLimit: 2, binDays: 7 } });
  const names = (list) => list.map((p) => p.name).sort().join(",");

  ok(M.liveQuests().length === 4 && M.ordered().length === 4, "signed out, every quest and task shows");

  G.setGuildView("work");
  ok(names(M.liveQuests()) === "Hire an editor,Ship the report", "the work guild shows only its quests");
  ok(M.ordered().every((t) => t.questId.charAt(0) === "w") && M.ordered().length === 2, "and only its tasks");
  ok(M.burnTasks().length === 2 && M.burnTasks("").length === 2 && M.totalUnits("work") === 2, "burndown counts follow the guild asked for");
  ok(M.wd() === "Week" && M.wd("") === "Sprint", "the block word is the guild's");
  ok(M.pset("w1").start === today && M.guildKeys().sort().join(",") === ",work", "guild keys list the personal guild and work");
  ok(M.findQuest("p1") !== null && M.questTasks("p1").length === 1, "lookups by id still reach other guilds");

  G.setGuildView("");
  ok(names(M.liveQuests()) === "Paint the shed,Plant bulbs", "the personal guild shows only untagged quests");
  G.setGuildView(G.ALL_GUILDS);
  ok(M.liveQuests().length === 4 && M.wd() === "Sprint", "All guilds shows everything and uses the personal guild's values");

  // Names are unique within a guild only.
  G.setGuildView("work");
  ok(M.questNameTaken("paint the shed") === null && M.questNameTaken("ship the report") !== null, "a name taken in another guild is free here");
  ok(M.questNameTaken("Ship the report", null, "") === null && M.questNameTaken("Ship the report", "w2") !== null, "a rename checks its own guild");
  ok(M.uniqueQuestName("Ship the report") === "Ship the report (2)" && M.uniqueQuestName("Paint the shed") === "Paint the shed", "imports number duplicates within the guild");
  const made = St.makeQuest("n1", "New one", "candidate");
  ok(made.guild === "work", "a new quest goes to the open guild");
  G.setGuildView(G.ALL_GUILDS);
  ok(St.makeQuest("n2", "x", "candidate").guild === "", "from All guilds it goes to the personal guild");

  // WIP limit is per guild: work allows 2 and has 2 in progress; the personal guild has no limit.
  ok(L.overWip("work") === true && L.overWip("") === false, "the WIP limit counts one guild at a time");

  // History is recorded for every guild whatever the view.
  G.setGuildView("");
  s.hist = {}; s.guildMeta.work.hist = {};
  L.recordHistory();
  const wk = Object.values(s.guildMeta.work.hist)[0], me = Object.values(s.hist)[0];
  ok(wk && wk[0] === 2 && me && me[0] === 2, "history is kept for each guild, not just the open one");
  G.setGuildView(G.ALL_GUILDS);
  const all = Object.values(M.viewHist())[0];
  ok(all && all[0] === 4, "All guilds adds the guilds' histories together");

  // The Vault and the Bin show the open guild's entries; ideas are personal.
  s.quests.find((p) => p.id === "w2").vault = { at: today, why: "removed" };
  s.workshop = [{ id: "i1", text: "Idea", note: "", created: today, pin: null, vault: { at: today, why: "removed" } }];
  s.bin = [{ id: "b1", at: today, kind: "quest", title: "Old work", data: { quests: [mkq("w9", "Old work", "work")] }, guild: "work" }];
  G.setAccount({ guilds: [{ id: "me1", name: "My guild", role: "guildmaster", personal: true }, { id: "work", name: "Work", role: "guildmaster", personal: false }] });
  G.setGuildView("work");
  ok(L.vaultEntries().map((e) => e.item.id).join(",") === "w2" && L.binEntries().length === 1, "the work guild's Vault and Bin show only work entries");
  G.setGuildView("");
  ok(L.vaultEntries().map((e) => e.item.id).join(",") === "i1" && L.binEntries().length === 0, "the personal guild's Vault holds the ideas");

  // normalize() keeps tags, drops links across guilds, and cleans guild values.
  s.quests.find((p) => p.id === "p1").linkedQuestIds = ["p2", "w1"];
  const n = St.normalize(JSON.parse(JSON.stringify(s)));
  ok(n.quests.find((p) => p.id === "w1").guild === "work" && n.quests.find((p) => p.id === "p1").guild === "", "normalize keeps guild tags");
  ok(n.quests.find((p) => p.id === "p1").linkedQuestIds.join(",") === "p2", "a link to another guild's quest is dropped");
  ok(n.bin[0].guild === "work" && n.guildMeta.work.days === 14 && n.guildMeta.work.blockWord === "Week", "Bin entries and guild values survive");
  ok(St.cleanGuildMeta({ "bad key!": { days: 3 }, ok: { days: 99, blockWord: "Nope" } }).ok.days === 7 && !St.cleanGuildMeta({ "bad key!": {} })["bad key!"], "bad guild values fall back to defaults");

  // The pages render only the open guild's quests.
  s.quests.find((p) => p.id === "w2").vault = null;
  G.setGuildView("work");
  A.go("projects");
  const text = dom.window.document.getElementById("main") ? dom.window.document.getElementById("main").textContent : dom.window.document.body.textContent;
  ok(text.indexOf("Ship the report") >= 0 && text.indexOf("Paint the shed") < 0, "the Quests page shows only the work guild");
  A.go("schedule");
  const t2 = dom.window.document.body.textContent;
  ok(t2.indexOf("Task for w1") >= 0 && t2.indexOf("Task for p1") < 0, "the Tasks page shows only the work guild's tasks");

  // A restored backup or fresh start, signed in, replaces only the personal guild.
  G.setGuildView("");
  const restored = St.normalize({ quests: [St.quest("r1", "From backup", "active"), St.quest("w1", "Stale work copy", "active", { guild: "work" })], tasks: [St.task("rt", 1, "r1", "Backup task", "")] });
  const kept = St.withSharedGuilds(restored);
  ok(kept.quests.map((p) => p.id).sort().join(",") === "r1,w1,w2" && kept.quests.find((p) => p.id === "w1").name === "Ship the report", "shared guilds carry over a restore untouched");
  ok(kept.tasks.some((t) => t.questId === "w1") && kept.tasks.some((t) => t.id === "rt") && kept.guildMeta.work.days === 14, "with their tasks and values");
  ok(St.isSampleOrBlank(St.defaults()) && St.isSampleOrBlank({ quests: [], tasks: [] }) && !St.isSampleOrBlank(kept), "sample or blank data is told apart from real data");

  // The switcher draws from the account: the name under the wordmark, the strap with two or more guilds, the list.
  const doc = dom.window.document, switched = [];
  G.setAccount({ status: "synced", plan: "free", guilds: [{ id: "me1", name: "My guild", role: "guildmaster", personal: true }, { id: "work", name: "Work", role: "member", personal: false, color: "blue", guildmaster: "Ann", unseen: true }], switchGuild: (t) => switched.push(t) });
  G.setGuildView("work");
  A.renderChrome();
  const vg = doc.getElementById("viewGuild");
  ok(!vg.hidden && vg.textContent === "Work" && vg.parentNode.id === "titleRow", "a guild page's title shows the open guild beside it");
  A.go("settings");
  ok(doc.getElementById("viewGuild").hidden, "personal pages such as Options show no guild");
  A.go("schedule");
  ok(!doc.getElementById("guildStrap").hidden && !doc.querySelector("#guildStrap .gdot").hidden, "two guilds show the strap, with a dot for unseen changes");
  doc.getElementById("guildStrap").click();
  const items = Array.from(doc.querySelectorAll("#guildList button")).map((b) => b.textContent);
  ok(items.length === 3 && /All guilds/.test(items[0]) && /Guildmaster: Ann/.test(items[2]), "the list has All guilds, own guilds, and joined guilds with their Guildmaster, and no Add guild");
  doc.querySelectorAll("#guildList button")[1].click();
  ok(switched[0] === "", "picking a guild switches to it");
  (await import("../app/guilds-ui.js?run=" + counter)).newGuildDialog();
  ok(/paid plan/.test(doc.getElementById("modalBody").textContent), "Add guild on a free plan points to the paid plan");
  D.closeModal();
  // Without Personal Sidequest sync, the sidebar line follows the open guild.
  const line = (open, extra) => { G.setAccount(extra || {}); G.setGuildView(open); A.renderChrome(); return (doc.querySelector("#navBottom .syncline") || {}).textContent; };
  ok(line("", { status: "synced", personalSync: false, guildStatus: { work: "synced" } }) === "On this device", "a free Personal Sidequest says it stays on this device");
  ok(line("work") === "Synced" && line(G.ALL_GUILDS) === "Guilds synced", "a shared guild and All guilds say what is syncing");
  const down = { status: "offline", guildStatus: { work: "synced", club: "offline" } };
  ok(line("work", down) === "Synced" && /^Offline/.test(line("club")) && /^Offline/.test(line(G.ALL_GUILDS)), "each guild shows its connection, and All guilds the worst one");
  ok(/^Signed out/.test(line("", { status: "signedout" })), "an ended sign-in says so in every view");
  ok(line("", { status: "synced", personalSync: true }) === "Synced", "a syncing Personal Sidequest keeps the one status");
  G.setAccount({ status: "", personalSync: false, guildStatus: {} });
  // Protections against the wrong guild, Copy, Move, and opening a quest from another guild.
  const Dg = await import("../app/dialogs.js?run=" + counter), Lf = L;
  G.setAccount({ user: { id: "u1" }, switchGuild: (t) => { switched.push(t); G.setGuildView(t); } });
  G.setGuildView(G.ALL_GUILDS);
  Dg.questDialog();
  const sel = doc.getElementById("f-guild");
  ok(sel && sel.value === "" && sel.options.length === 3, "from All guilds, New quest has a Guild line with no default");
  doc.getElementById("f-name").value = "Brand new";
  doc.querySelector("#modalBody .actions button.primary").click();
  ok(/Choose the guild/.test(doc.getElementById("modalBody").textContent) && !s.quests.some((q) => q.name === "Brand new"), "it won't add a quest until a guild is picked");
  sel.value = "work";
  doc.querySelector("#modalBody .actions button.primary").click();
  const made2 = s.quests.find((q) => q.name === "Brand new");
  ok(made2 && made2.guild === "work" && made2.by === "u1", "the quest goes to the picked guild and records its maker");
  G.setGuildView("");
  Dg.questDialog();
  ok(doc.getElementById("f-guild").value === "personal", "in a guild, New quest defaults to that guild");
  D.closeModal();

  const before = s.tasks.length;
  s.tasks.push(St.task("ct1", 1, "p1", "Copy me", "", [St.st("cs1", "Step", false)]));
  s.decisions.push({ id: "cd1", step: "cs1", q: "Which?", a: "" });
  Lf.copyQuestTo(s.quests.find((q) => q.id === "p1"), "work");
  const copy = s.quests.find((q) => q.guild === "work" && q.name === "Paint the shed");
  const ctask = copy && s.tasks.find((t) => t.questId === copy.id && t.what === "Copy me");
  ok(copy && copy.id !== "p1" && ctask && ctask.id !== "ct1", "Copy to guild makes a new quest with new task ids in the target guild");
  ok(ctask && s.decisions.some((d) => d.step === ctask.steps[0].id && d.id !== "cd1") && s.quests.find((q) => q.id === "p1").guild === "", "decisions follow the copy, and the original stays put");

  const cand = St.makeQuest("mv1", "Wrong place", "candidate", { guild: "" });
  s.quests.push(cand);
  ok(Lf.canMoveQuest(cand) && !Lf.canMoveQuest(St.quest("mv2", "Theirs", "candidate", { by: "someone" })) && !Lf.canMoveQuest(s.quests.find((q) => q.id === "w1")), "only the maker of a Candidate may move it");
  Lf.moveQuestTo(cand, "work");
  ok(cand.guild === "work", "Move to guild retags the Candidate");

  G.setGuildView("");
  A.go("quest:w1");
  ok(G.openGuild() === "work" && /Now in Work/.test(doc.body.textContent), "opening a quest from another guild switches to it with a toast");
  // Options lists the guilds with their actions; Delete names the other members it affects.
  const GU = await import("../app/guilds-ui.js?run=" + counter);
  G.setAccount({ guilds: [{ id: "me1", name: "My guild", role: "guildmaster", personal: true }, { id: "work", name: "Work", role: "guildmaster", personal: false, color: "blue" }, { id: "club", name: "Club", role: "member", personal: false, guildmaster: "Bo" }],
    guildMembers: () => Promise.resolve([{ userId: "u1", role: "guildmaster", displayName: "Me" }, { userId: "u2", role: "member", displayName: "Ann" }, { userId: "u3", role: "member", displayName: "Cy" }]) });
  const box = doc.createElement("div");
  GU.guildManager(box);
  const rows = Array.from(box.querySelectorAll(".guildrows li")).map((li) => li.textContent);
  ok(rows.length === 3 && /Personal Sidequest/.test(rows[0]) && /EditTransferDelete/.test(rows[1]) && /Guildmaster: Bo.*Leave/.test(rows[2]), "Options lists each guild with the actions its role allows");
  ok(/Add guild/.test(box.textContent), "and offers Add guild");
  Array.from(box.querySelectorAll("button")).find((b) => b.textContent === "Delete").click();
  await new Promise((r) => setTimeout(r, 0));
  ok(/Work has 2 other members\. Work and all its quests will be deleted permanently for everyone/.test(doc.getElementById("modalBody").textContent) && /can.t be undone/.test(doc.getElementById("modalBody").textContent), "deleting warns how many other members lose the guild");
  D.closeModal();
  // The Calling card: one per person, but in a shared guild Organization starts as the guild's name.
  G.setAccount({ guilds: [{ id: "me1", name: "My guild", role: "guildmaster", personal: true }, { id: "work", name: "Work", role: "guildmaster", personal: false }] });
  s.settings.contact = { name: "Tim", company: "Offware", phone: "", email: "", address: "", website: "" }; s.settings.guildOrgs = {};
  ok(St.callingCard("").company === "Offware" && St.callingCard("work").company === "Work" && St.callingCard("work").name === "Tim", "a guild's Calling card starts with the guild's name as its Organization");
  G.setGuildView("work"); A.go("settings");
  const orgIn = doc.getElementById("set-contact-company");
  ok(orgIn.value === "Work" && /For Work only/.test(orgIn.parentNode.textContent) && /Calling card/.test(doc.body.textContent), "Options shows the open guild's Organization under Calling card");
  orgIn.value = "Work Co"; orgIn.dispatchEvent(new dom.window.Event("input"));
  ok(s.settings.guildOrgs.work === "Work Co" && s.settings.contact.company === "Offware", "changing it there changes only that guild's Organization");
  const Ex = await import("../app/export.js?run=" + counter);
  const snap = Ex.buildExportSnapshot(s.quests.find((q) => q.id === "w1"));
  ok(JSON.stringify(snap).indexOf("Work Co") >= 0 && JSON.stringify(Ex.buildExportSnapshot(s.quests.find((q) => q.id === "p1"))).indexOf("Offware") >= 0, "an export uses the Organization of the quest's guild");
  ok(St.normalize(JSON.parse(JSON.stringify(s))).settings.guildOrgs.work === "Work Co", "the guild Organizations survive normalize");
  G.setAccount({ guilds: [{ id: "me1", name: "My guild", role: "guildmaster", personal: true }] });
  A.renderChrome();
  ok(doc.getElementById("guildStrap").hidden, "one guild hides the strap");
  G.setAccount({ guilds: null, status: "" });
  A.renderChrome();

  // A member of a shared guild: hides instead of deleting, no Bin, read-only guild settings.
  G.setAccount({ guilds: [{ id: "me1", name: "My guild", role: "guildmaster", personal: true }, { id: "work", name: "Work", role: "member", personal: false, guildmaster: "Ann" }] });
  G.setGuildView("work");
  const wq = s.quests.find((q) => q.id === "w2"); wq.vault = { at: today, why: "removed" }; s.settings.hiddenQuests = [];
  s.bin = [{ id: "bw", at: "2000-01-01", kind: "quest", title: "Old", data: { quests: [St.quest("w8", "Old", "active", { guild: "work" })] }, guild: "work" }];
  A.go("vault");
  const vtext = () => doc.getElementById("view").textContent;
  ok(/Hide/.test(vtext()) && !/Send to Bin/.test(vtext()) && L.binEntries().length === 0, "a member's Vault offers Hide, not Send to Bin, and shows no Bin");
  L.binVaultEntry({ kind: "quest", list: "quests", item: wq, title: wq.name });
  ok(s.quests.some((q) => q.id === "w2") && s.bin.length === 1, "a member can't send a guild's quest to the Bin");
  St.purgeBin();
  ok(s.bin.length === 1, "a member's device leaves the guild's Bin alone");
  L.hideEntry({ kind: "quest", item: wq, title: wq.name });
  A.go("vault");
  ok(/Hidden \(1\)/.test(vtext()) && !L.vaultEntries().filter((e) => !e.hidden).some((e) => e.item.id === "w2"), "hiding moves the quest under Hidden");
  L.unhideEntry({ kind: "quest", item: wq, title: wq.name });
  ok(s.settings.hiddenQuests.length === 0, "Unhide brings it back");
  A.go("settings");
  ok(doc.getElementById("set-word").disabled && /Set by Ann, the Guildmaster of Work/.test(vtext()), "guild settings are read-only for a member, naming the Guildmaster");
  wq.vault = null;

  G.clearGuildView();
  ok(St.withSharedGuilds(restored) === restored, "signed out, a restore replaces everything as before");
  ok(M.liveQuests().length === s.quests.filter((q) => !q.vault).length && M.liveQuests().length > 4, "signing out shows everything again");

  console.log(fails ? fails + " failed" : "all passed");
  process.exit(fails ? 1 : 0);
}

main().catch((e) => { console.log("FAIL crashed: " + (e && e.stack || e)); process.exit(1); });
