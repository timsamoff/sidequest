/* the Field guide */
import { go } from "./app.js";
import { closeAllModals, openModalOver } from "./dialogs.js";
import { el, isHosted, on, setHelpOpener } from "./dom.js";
import { highlight } from "./search.js";
import { ui } from "./state.js";
import { startTutorial } from "./tutorial.js";

/* help */
export function helpMarkup(text) {
  var frag = document.createDocumentFragment();
  text.replace(/^\{#[a-z-]+\}/, "").split(/(\*\*[^*]+\*\*|\[\[[^\]]+\]\])/).forEach(function (part) {
    if (!part) return;
    if (part.indexOf("**") === 0) frag.appendChild(el("b", null, part.slice(2, -2)));
    else if (part.indexOf("[[") === 0) frag.appendChild(el("kbd", null, part.slice(2, -2)));
    else frag.appendChild(document.createTextNode(part));
  });
  return frag;
}

// A Terms line is "{#id}**Name:** Definition. See “Topic”." The id is what a "?" button points at.
export function helpTerm(id) {
  var lines = helpTopics().filter(function (t) { return t[0] === "Terms"; })[0][1], found = null;
  lines.forEach(function (l) {
    var m = l.match(/^\{#([a-z-]+)\}\*\*([^*]+(?:\*\* and \*\*[^*]+)?):\*\* (.+?) See “([^”]+)”\.$/);
    if (m && m[1] === id) found = { id: m[1], name: m[2].replace(/\*\*/g, ""), text: m[3], topic: m[4] };
  });
  return found;
}

// The "?" modal: the definition, plus a button that opens the Field guide at the topic that explains more.
export function openTermHelp(id) {
  var t = helpTerm(id); if (!t) return;
  openModalOver(t.name, function (body) {
    var tp = el("p", { "class": "first" }); tp.appendChild(helpMarkup(t.text)); body.appendChild(tp);
    var acts = el("div", { "class": "actions" });
    acts.appendChild(on(el("button", { type: "button", "class": "small primary", id: "termMore", title: "Open “" + t.topic + "” in the Field guide" }, "Read more in the Field guide"), "click", function () { closeAllModals(); ui.helpTopic = t.topic; go("help"); }));
    body.appendChild(acts);
  });
}

setHelpOpener(openTermHelp);

export function helpTopics() {
  return [
    ["How Sidequest works", [
      "**Web and installed version:** Your quest data is stored in the browser and on the device you’re using. This means your data is available on that device, whether you’re online or offline. Installing Sidequest does not create a separate set of quests from the browser version.",
      ">**Backups:** If your browser’s local storage is cleared, you will lose all of your quest data, so back up your quests periodically.",
      "**Artifact version:** The Artifact version works as a Claude artifact or a Muse space. When you use Sidequest this way, your quest data is stored with your account. You can access your quests from the web, the app, or a mobile device where you’re signed in. You need an internet connection.",
      "**Artifact updates:** The Artifact version tells you when an update is available and how to install it without losing any data."
    ]],
    ["Terms", [
      "{#actual}**Actual:** The burndown line showing the tasks you have left. See “Timeline page”.",
      "{#badge-added}**Added badge:** Marks a task added after the quest started. See “Inside a quest”.",
      "{#backlog}**Backlog:** Open tasks without a due date. See “Tasks page”.",
      "{#before-you-launch}**Before you launch:** The section that lists a quest’s **Launch critical** tasks. These tasks must be completed before launch. See “Inside a quest”.",
      "{#bin}**Bin:** Holds quests and ideas deleted from the **Vault** for a set number of days before they’re deleted for good. See “Vault page”.",
      "{#bounty}**Bounty:** The amount a quest pays. This does not appear on exports. See “Quest giver and Quest links”.",
      "{#calling-card}**Calling card:** Your contact information and brandmark, used on exports. In a guild, the Organization starts as the guild’s name. See “Options page”.",
      "{#candidate-quest}**Candidate quest:** A quest you’re considering but haven’t started. See “Quests page”.",
      "{#complete}**Complete:** A quest you’ve finished. See “The quest lifecycle”.",
      "{#copy-ai-prompt}**Copy AI prompt:** Copies a prompt to paste into any AI chat. Describe your job, answer its questions, and the AI will generate a quest in JSON format. Results may vary depending on the AI tool you use. See “Quests page”.",
      "{#decision}**Decision:** A question attached to a step. Answering it completes the step. See “Inside a quest”.",
      "{#errand}**Errand:** One item on the **Errands** page. See “Errands page”.",
      "{#errands-deck}**Errands deck:** Incomplete errands you can add to your hand to give them higher priority. See “Errands page”.",
      "{#forecast}**Forecast:** The dotted burndown line estimating when you’ll finish. See “Timeline page”.",
      "{#gathering-dust}**Gathering dust:** A badge for a quest in progress that nobody has changed for a while. See “Options page”.",
      "{#hand}**Your hand:** Choose up to three errands to keep in your hand. See “Errands page”.",
      "{#idea}**Idea:** A note in the **Workshop** that hasn’t become a quest. See “Workshop page”.",
      "{#ideal}**Ideal:** The burndown line showing your planned pace. See “Timeline page”.",
      "{#import-quest}**Import quest:** Imports a quest from an AI-generated JSON file or pasted text. Sidequest checks the quest, identifies problems by task, and adds it to Candidate quests once you confirm the import. See “Quests page”.",
      "{#in-progress}**In progress:** A quest you’re currently working on. See “Quests page”.",
      "{#issue}**Issue:** A problem associated with a quest, such as a bug. An issue doesn’t need a due date. See “Inside a quest”.",
      "{#launch-critical}**Launch critical:** A task that must be completed before launch. These tasks are grouped in the **Before you launch** section. See “Inside a quest”.",
      "{#make-candidate}**Make quest:** Turns an idea into a candidate quest. See “The quest lifecycle”.",
      "{#milestone}**Milestone:** A task with a date that appears on the **Timeline**. See “Inside a quest”.",
      "{#next-up}**Next up:** The earliest-starting incomplete task across all open quests. See “Today page”.",
      "{#pin}**Pin:** Adds a shortcut to a quest in the sidebar. See “Quests page”.",
      "{#prepared}**Prepared by** and **Prepared for:** The export’s letterhead, showing your information first and the Quest giver’s second. See “Quest giver and Quest links”.",
      "{#quest}**Quest:** A project, from the initial idea through completion. See “The quest lifecycle”.",
      "{#quest-giver}**Quest giver:** The client or contact for this quest. See “Quest giver and Quest links”.",
      "{#quest-giver-export}**Quest giver export:** Creates a read-only, interactive web page you can share with your client. It includes everything entered in this quest except the **Bounty**. Choose which additional items to include in the export. See “Quest giver and Quest links”.",
      "{#quest-links}**Quest links:** Connections between quests that belong to the same job. See “Quest giver and Quest links”.",
      "{#reroll}**Roll** and **Reroll:** Roll deals a first hand when your hand is empty. Reroll replaces your hand of errands with a new one. Overdue errands are prioritized, and you can undo either. See “Errands page”.",
      "{#scope}**Scope:** The total amount of work in a quest. The orange line shows when that amount changes. See “Timeline page”.",
      "{#slip-schedule}**Slip schedule:** Moves a quest’s incomplete tasks to later dates. You can undo this change. See “A quest’s Schedule and Timeline”.",
      "{#step}**Step:** A smaller action that makes up a task. See “Inside a quest”.",
      "{#stretch-of-work}**Stretch of work:** A period in a quest’s schedule, labeled Block, Sprint, Iteration, Phase, or Week. See “Options page”.",
      "{#task}**Task:** A piece of work within a quest. See “Inside a quest”.",
      "{#task-counts}**Task counts:** A weekly table of tasks in scope, how many remain against the plan, and tasks added or removed. See “Timeline page”.",
      "{#vault}**Vault:** Where you keep ideas and quests you’re no longer working on. See “Vault page”.",
      "{#workshop}**Workshop:** Where you keep and develop ideas before turning them into quests. See “Workshop page”."
    ]],
    ["Finding your way around", [
      "**Search:** Press [[/]] to search on a computer, or tap the magnifier on a phone. [[Enter]] opens the first result, [[Esc]] clears it. On a phone, tap the **x** where the magnifier was to cancel.",
      "**New (+) button:** Use the **+** button to add a candidate quest, task, step, decision, issue, idea, or errand.",
      "**Main menu:** The **Main menu** (hamburger menu) lists every page in the app.",
      "**Tab bar (mobile):** On a mobile device, the tab bar holds the main pages. Find the other pages in the **Main menu**.",
      "**Undo:** Removing an item or sending it to the **Vault** shows an **Undo** button for a few seconds."
    ]],
    ["The quest lifecycle", [
      "Ideas stay in the **Workshop** until you’re ready to consider pursuing them. Making an idea a candidate quest moves it to the **Candidate quests** section on the **Quests** page.",
      "When you’re ready to work on a candidate quest, choose **In progress** in its status dropdown. You can change a quest’s status in the dropdown beside its name, on its page or in its row on the **Quests** page. From the same dropdown, you can complete a quest in progress, change it back to a candidate, or vault any quest.",
      "If you already know what you want to pursue, you can create a candidate quest directly with the **+** button.",
      "Finishing the last step of a task completes the task, and completing the last task of a quest (including its backlog tasks) completes the quest. You can also mark a task or quest complete manually. To complete a quest, choose **Complete** in its status dropdown. To reopen it, choose **In progress**.",
      ">An open issue doesn’t prevent a quest from being completed unless it’s launch critical or has a due date.",
      "The **Vault** stores old ideas and quests until you restore or delete them."
    ]],
    ["Today page", [
      "The **Today** page shows your most pressing task, and any overdue tasks. The **Burndown** chart shows how many tasks remain in all open quests (see the **Timeline** page for more). The **Stats** section displays all remaining and backlogged tasks."
    ]],
    ["Quests page", [
      "**In progress:** This section lists the quests you’re working on. Each quest appears as a row with its name, its next scheduled task and that task’s start date, and the number of incomplete scheduled tasks it has left. If the quest has open issues, the row shows their count. A quest with no scheduled tasks says so.",
      ">Rows are ordered by the start date of each quest’s next task, from earliest to latest. Quests with no scheduled tasks come last.",
      "**Completed:** This section lists completed quests.",
      "**Candidate quests:** These are quests you’re considering but aren’t working on. Their tasks stay on the quest’s page and are left out of **Today**, **Tasks**, **Timeline**, and the burndown. A candidate quest can’t be pinned. Before you start one, you can add tasks, steps, and decisions to it. Choose **In progress** in its status dropdown to move it there, or choose **Candidate** in the dropdown of a quest in progress to move it back.",
      ">A candidate quest keeps the links it had when it was moved back to **Candidate**.",
      "**New quest**, **Copy AI prompt**, and **Import quest:** These buttons appear to the right of the **Candidate quests** heading. **New quest** opens the same dialog as the **+** button. **Copy AI prompt** copies a prompt to use in any AI chat. Results may vary depending on the AI tool you use. **Import quest** loads the JSON file the AI generates and adds the quest to **Candidate quests** for review.",
      "**Pinned quests:** Only quests in progress can be pinned. Pinning places a shortcut to the quest in the sidebar (or the **Main menu** on mobile). Changing a quest’s status to **Candidate** or **Complete** removes its pin. Reopening a completed quest that was previously pinned restores the pin."
    ]],
    ["Inside a quest", [
      "**Quest details:** Tapping a quest title on the **Quests** page opens the quest details for editing.",
      "**Tasks:** You can add tasks with the **+** button or from inside a quest. Tasks can have start and due dates and a time estimate. You can also describe how you’ll know a task is complete.",
      ">Tasks without due dates show a **Backlog** badge. Tasks added after a quest’s start date show an **Added** badge with the date. Even with open steps and decisions, you can close a task.",
      ">Select **Make milestone** to turn a task with a due date into a milestone. A milestone moved to the **Backlog** is no longer a milestone.",
      ">Each task goes into its quest’s **stretch of work**. A stretch of work is a period that divides a quest’s schedule. Stretches of work appear on the **Timeline** as gray bands. Tasks appear within each stretch of work and their color shows status: gray-blue for not started, gold for in progress, and green for completed.",
      "**Steps:** You can add steps with the **+** button or from inside a task. Steps break a task into smaller actions. Completing all of a task’s steps completes the task.",
      "**Decisions:** Every step within a task can require a decision. Answering an open decision closes the step.",
      "**Before you launch:** Tasks that must be done before a quest can launch go in this section. Selecting **Launch critical** adds a task to this section. This is only an organizational feature and does not otherwise change the task.",
      "**Issues:** Use the **+** button to log a problem on a quest, such as a bug. Issues appear in the **Issues** section of the quest’s details. Like tasks, they have steps, notes, and a status, but don’t require a due date or display a **Backlog** badge.",
      ">Issues without due dates stay in the quest’s details and don’t appear on the **Tasks** page, the **Timeline**, or the **Burndown**. Add a due date to schedule an issue like any other task. Scheduled issues display an **Issue** badge.",
      ">Select **Launch critical** to move an issue to the **Before you launch** section.",
      ">Select **Make task** to turn an issue into a task, or **Make issue** to turn a task into an issue. An issue can’t be a milestone, so a task that becomes an issue stops being one.",
      ">Set an issue’s status to **Unpursued** when you decide not to fix it. An unpursued issue counts as resolved, so it doesn’t keep a quest open. A scheduled one leaves the **Burndown** as a scope change.",
      "**Hide completed:** Hides completed items from the list. The count shows how many items are completed. Your preference is saved for each quest. **Show completed** restores them.",
      "**Notes:** Use **Notes** for any additional information about the quest. An idea’s note carries over when the idea becomes a candidate quest."
    ]],
    ["Quest giver and Quest links", [
      "**Quest giver:** The Quest giver is the client for a quest. You can also enter a **Bounty** (a monetary value), either as an hourly rate or a fixed payment for the quest.",
      "**Quest giver export:** Includes everything entered in the quest except the **Bounty** and creates a read-only, interactive web page you can share with the client. Before exporting, you can choose whether to include **Prepared by** (your contact information and brandmark), quest issues, or both. Included issues appear in their own **Issues** section, with their statuses and notes, rather than in the task list. The export button appears at the bottom of the details for quests in progress, completed, or vaulted, but not on candidate quests.",
      "**Quest links:** When a job requires more than one quest, link them. Use **Link quest** to link a quest to any quest that is in progress or completed.",
      ">A candidate quest can add links the same way, but other quests can’t link to a candidate quest. Links to a candidate or vaulted quest show as plain text, and you can follow links to other quests.",
      ">Vaulting a quest or moving it back to **Candidate** keeps its links. Moving it to **In progress** or restoring it makes them work again."
    ]],
    ["A quest’s Schedule and Timeline", [
      "**Schedule:** Quests can have start and due dates, and stretch of work durations (see the **Options** section for more). A quest’s start and due dates divide its total time into stretches of work.",
      ">A quest’s start date can’t fall after any of its tasks’ start or due dates. Its due date can’t fall before its own start date or any task’s due date. If dates conflict, the conflicting date is identified.",
      "**Timeline:** The **Timeline** for a quest shows that quest’s schedule as a simple Gantt chart, along with its burndown chart.",
      ">Use the **Slip schedule** button to move incomplete tasks to a later date. Slips can be undone. If a slip would push tasks past the quest’s due date, Sidequest warns you first. Select the button again to proceed.",
      ">The Gantt chart displays milestones and all open tasks. A red line shows today’s date when it falls within the displayed schedule.",
      ">The **Burndown** works the same way as on the **Timeline** page, but counts only this quest’s tasks."
    ]],
    ["Tasks page", [
      "**Tasks:** This section shows tasks from all open quests, excluding candidate quests. They are listed by start date, earliest first. Tasks with the same start date are ordered by due date, then by the order they were created. You can edit tasks here without returning to the **Quests** page.",
      ">Issues with due dates appear here with an **Issue** badge. Issues without due dates remain in their quest’s details.",
      "**Backlog:** This section shows all open tasks without due dates. **Hide backlog** hides the list, and **Show backlog** restores it.",
      "**Completed:** This section lists completed tasks and issues, with the most recently completed first. Completed tasks remain in place until you leave the page. **Hide completed** hides the list, and your preference is saved. **Show completed** restores it."
    ]],
    ["Timeline page", [
      "The **Timeline** page shows the schedules of all open quests. It includes a Gantt chart of open quests and milestones, plus the overall burndown and task counts. A red line shows today’s date when it falls within the displayed schedules.",
      ">The **Burndown** chart shows how many tasks remain in all open quests. The straight **Ideal** line shows the planned rate of progress, and the **Actual** line shows your progress. Adding or removing work changes the amount remaining.",
      ">The dotted **Forecast** line shows the projected trajectory for completing the remaining work. Hovering over the dot at the end shows the projected completion date. The orange **Scope** line shows changes in scope. You can tap or drag across the burndown to see dates and remaining tasks.",
      "The **Stats** section displays all remaining and backlogged tasks. The **Task counts** table shows how many tasks remain and tracks changes in scope. Adding a scheduled task raises the scope and deleting one lowers it. Each change shows in the **Scope change** column."
    ]],
    ["Errands page", [
      "**Errands:** List for small errands that aren’t quite a quest. Errands don’t appear on the **Timeline**, the **Burndown**, or the **Tasks** page, and they don’t change any counts.",
      "**Add errand:** Type an errand and select **Add errand** or press [[Enter]]. You can also give errands a due date. Select the pencil to rename an errand.",
      "**Errands deck:** Contains open errands that aren’t in your hand. Errands with due dates appear first, earliest due date first. The rest follow with the newest first, and a restored errand goes back to the top of them. Overdue errands display an **Overdue** badge.",
      "**Your hand:** Up to three errands displayed at the top of the page. Overdue errands get priority, followed by other open errands not currently in your hand. This helps you work through overdue errands before seeing them again.",
      "**Manage errands:** Choose errands for your hand, arrange their order, or discard them. **Empty hand** clears your hand, with the option to undo. You can also move errands without due dates up or down in the deck.",
      "**Choose** and **Discard:** **Choose** adds an errand to your hand and **Discard** returns it to the deck. **Discard** never deletes an errand. Your hand holds three errands, so **Choose** turns off when it’s full.",
      "**Roll** and **Reroll:** With an empty hand, the button reads **Roll** and deals your first hand. Once you have a hand, it reads **Reroll** and replaces your entire hand, including any errands you chose yourself. Select **Undo** right away to restore your previous hand. **Roll** requires at least one open errand, while **Reroll** requires at least two. With **Sound effects** on, rolling plays a sound. Turn off **Animated reroll** in **Options** to disable the animation.",
      "**Complete errand:** Check the box next to an errand to mark it complete. It moves below the open errands in the deck.",
      "**Hide completed:** Hides completed errands from the deck. The count shows how many errands are completed. Your preference is saved. **Show completed** restores them.",
      "**Restore errand:** Uncheck a completed errand to move it back to the **Errands deck**.",
      "**Delete forever:** Permanently deletes an errand. Select **Undo** right away to restore it."
    ]],
    ["Workshop page", [
      "All ideas are stored here. Use them to think through new quests or prospects. You can either select **Make quest** to turn an idea into a candidate quest or **Vault** it."
    ]],
    ["Vault page", [
      "The **Vault** is a place to store ideas and quests you’re no longer actively working with but may want to keep. Use **Restore** to bring an item back, or **Send to Bin** to move it to the **Bin**.",
      "**Bin:** Select **Bin** beside the filters in the **Vault** to see quests and ideas you’ve sent there. **Send to Vault** returns an item to the **Vault**. **Delete forever** removes one item right away, and **Empty the Bin** removes everything in it. Items are permanently deleted after the duration set in **Options**."
    ]],
    ["Options page", [
      "**Calling card:** This is where you can add your contact information and brandmark or logo. You can choose whether or not to include it when creating a **Quest giver export**. In a guild, the Organization starts as the guild’s name, and you can change it for that guild.",
      "**Schedule defaults:** Set the default length of a **stretch of work**. You can adjust the stretch duration for individual quests.",
      ">You can also choose what to call a stretch of work: Block, Sprint, Iteration, Phase, or Week.",
      ">**Warn when quests in progress exceed:** Set the maximum number of quests you want to have in progress at a time. If you try to move another quest to **In progress** beyond that number, Sidequest warns you. You can still proceed.",
      ">**Quests begin gathering dust after:** Set how long a quest in progress can go without progress before it displays a **Gathering dust** badge.",
      "**Appearance and formats:** These settings include **Date format**, **Coin format** (1,234.56 or 1.234,56), **Splash screen on open** (on/off), **Theme** (light and dark mode), **Animated burndown** (on/off), **Animated reroll** (on/off), **Quest completion effects** (on/off), and **Sound effects** (on/off).",
      "**Bin:** Set how long the **Bin** keeps quests and ideas before it permanently deletes them: 7, 30, 60, or 90 days.",
      "**Install Sidequest:** If you’re using Sidequest on the web, you can install it to your device. iPhones and iPads don’t show this button: in Safari, Chrome, or Firefox, tap **Share**, then **Add to Home Screen**. The installed version works offline and displays a **Refresh** button in the top bar.",
      ">On an iPhone or iPad, the installed app and browser store data separately and don’t sync. Choose one and stick with it. To switch between them, save a backup in one and restore it in the other.",
      ">iOS can clear a website’s saved data after a long time without a visit. Save a backup now and then.",
      "**Import:** Bring tasks from another application into Sidequest. Sidequest can import Trello JSON or Todoist CSV as a new quest.",
      "**Backup and restore:** Download a backup of your Sidequest data as a JSON file. Because the web and installed versions store your data on your device, make occasional backups. **Restore backup** loads a backup file and replaces everything in Sidequest with it. You’ll see a warning first, and an **Undo** button afterward.",
      ">If a change can’t be saved, a warning appears. Save a backup to avoid losing the latest changes.",
      "**Start fresh:** Erase all Sidequest data and start again (your options are retained). You can begin with an empty Sidequest or with the sample quests. You’ll get a warning and a chance to save a backup first. This cannot be undone."
    ]],
  ];
}

export function renderHelp(root) {
  // A filter box: typing narrows the sections to those that contain the text, and opens them.
  var filterWrap = el("div", { "class": "field", style: "margin-top:0" });
  var filt = el("input", { type: "search", id: "helpFilter", placeholder: "Filter the Field guide", "aria-label": "Filter the Field guide", autocomplete: "off" });
  filterWrap.appendChild(filt); root.appendChild(filterWrap);
  var acts = el("div", { "class": "actions", style: "margin-top:10px" }), items = [];
  var openAll = el("button", { type: "button", "class": "small", id: "helpOpen" }, "Open all"), closeAll = el("button", { type: "button", "class": "small", id: "helpClose" }, "Close all");
  on(openAll, "click", function () { items.forEach(function (d) { d.open = true; }); });
  on(closeAll, "click", function () { items.forEach(function (d) { d.open = false; }); });
  var replay = el("button", { type: "button", "class": "small tutorialbtn", id: "helpReplay", style: "margin-left:auto", title: "Play the first-run walkthrough" }, "Play tutorial");
  on(replay, "click", function () { go("today"); startTutorial(); });
  acts.appendChild(openAll); acts.appendChild(closeAll); acts.appendChild(replay); root.appendChild(acts);
  // A line that starts with ">" is nested one level under the line above it (">>" is two levels).
  // The install line is about the web app, so a hosted version (Claude, or any host that sets the flag) skips it.
  helpTopics().forEach(function (t, i) {
    var d = el("details", { "class": "helpitem" }); if (i === 0) d.open = true;
    d.appendChild(el("summary", null, t[0]));
    var body = el("div", { "class": "hbody" }), ul = el("ul"), stack = [ul];
    t[1].forEach(function (line) {
      var depth = 0; while (line.charAt(depth) === ">") depth++;
      var text = line.slice(depth);
      if (isHosted() && text.indexOf("**Install Sidequest:**") === 0) return;
      while (stack.length > depth + 1) stack.pop();
      while (stack.length < depth + 1) {
        var parent = stack[stack.length - 1].lastChild, nested = el("ul");
        if (!parent) { parent = el("li"); stack[stack.length - 1].appendChild(parent); }
        parent.appendChild(nested); stack.push(nested);
      }
      var li = el("li"), tm = text.match(/^\{#([a-z-]+)\}/); if (tm) li.setAttribute("data-term", tm[1]);
      li.appendChild(helpMarkup(text)); stack[stack.length - 1].appendChild(li);
    });
    body.appendChild(ul); d.appendChild(body); root.appendChild(d); items.push(d);
  });
  var noMatch = el("p", { "class": "hint", role: "status", "aria-live": "polite" }); noMatch.hidden = true; root.appendChild(noMatch);
  // Arriving from a "?" button: open that one topic and bring it into view.
  if (ui.helpTopic) {
    var target = ui.helpTopic; ui.helpTopic = null;
    items.forEach(function (d) {
      var hit = d.querySelector("summary").textContent === target;
      d.open = hit;
      if (hit) { var sm = d.querySelector("summary"); sm.setAttribute("tabindex", "-1"); window.setTimeout(function () { try { d.scrollIntoView(); sm.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }, 50); }
    });
  }
  // Curly and straight quotes count as the same, so typing an apostrophe always matches.
  function norm(s) { return s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"'); }
  var texts = items.map(function (d) { return norm(d.textContent); });
  var titles = items.map(function (d) { return norm(d.querySelector("summary").textContent); });
  var labels = items.map(function (d) { return [].map.call(d.querySelectorAll(".hbody b"), function (b) { return norm(b.textContent); }); });
  var sums = items.map(function (d) { return d.querySelector("summary"); }), sumOriginals = sums.map(function (x) { return x.textContent; });
  var bodies = items.map(function (d) { return d.querySelector(".hbody"); }), originals = bodies.map(function (b) { return b.innerHTML; });
  function esc(w) { return w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
  // Wraps each matching word in a <mark>; a phrase split across bold text still opens the section but is not marked.
  function highlight(body, words) {
    var re = new RegExp(words.slice().sort(function (x, y) { return y.length - x.length; }).map(esc).join("|"), "g");
    var walker = document.createTreeWalker(body, 4), nodes = [], n;
    while ((n = walker.nextNode())) nodes.push(n);
    nodes.forEach(function (node) {
      var low = norm(node.data), m, pos = 0, frag = document.createDocumentFragment(), found = false;
      re.lastIndex = 0;
      while ((m = re.exec(low))) {
        if (!m[0]) { re.lastIndex++; continue; }
        found = true;
        if (m.index > pos) frag.appendChild(document.createTextNode(node.data.slice(pos, m.index)));
        frag.appendChild(el("mark", null, node.data.slice(m.index, m.index + m[0].length)));
        pos = m.index + m[0].length;
      }
      if (!found) return;
      if (pos < node.data.length) frag.appendChild(document.createTextNode(node.data.slice(pos)));
      node.parentNode.replaceChild(frag, node);
    });
  }
  function place(order) { order.forEach(function (i) { root.insertBefore(items[i], noMatch); }); }
  // Every word must appear in a topic. A Terms entry that starts with the whole query ranks first, then a title hit,
  // then a bold label hit, then the body; only topics with one of the first three open on their own.
  function score(i, q, words) {
    var all = words.every(function (w) { return texts[i].indexOf(w) >= 0; });
    if (!all) return null;
    var sc = 0, strong = false;
    if (titles[i] === "terms" && labels[i].some(function (l) { return l === q || l.indexOf(q) === 0; })) { sc += 1000; strong = true; }
    if (words.every(function (w) { return titles[i].indexOf(w) >= 0; })) { sc += 100; strong = true; }
    var lab = labels[i].filter(function (l) { return words.every(function (w) { return l.indexOf(w) >= 0; }); }).length;
    if (lab) { sc += 50 * Math.min(lab, 3); strong = true; }
    var count = 0, at = texts[i].indexOf(words[0]);
    while (at >= 0) { count++; at = texts[i].indexOf(words[0], at + words[0].length); }
    sc += Math.min(count, 20);
    return { score: sc, strong: strong, count: count };
  }
  on(filt, "input", function () {
    var q = norm(filt.value.trim()), words = q ? q.split(/\s+/) : [], any = false, ranked = [];
    items.forEach(function (d, i) {
      bodies[i].innerHTML = originals[i]; sums[i].textContent = sumOriginals[i];
      var r = q ? score(i, q, words) : null;
      d.hidden = !!q && !r;
      if (q && r) ranked.push({ i: i, r: r });
    });
    if (!q) { place(items.map(function (d, i) { return i; })); items.forEach(function (d, i) { d.open = i === 0; }); }
    else {
      ranked.sort(function (x, y) { return y.r.score - x.r.score || x.i - y.i; });
      any = ranked.length > 0;
      var anyStrong = ranked.some(function (x) { return x.r.strong; });
      place(ranked.map(function (x) { return x.i; }).concat(items.map(function (d, i) { return i; }).filter(function (i) { return items[i].hidden; })));
      ranked.forEach(function (x, k) {
        items[x.i].open = x.r.strong || (!anyStrong && k === 0);
        highlight(bodies[x.i], words);
        // The Terms list is long, so only its matching entries stay while searching.
        if (titles[x.i] === "terms") [].forEach.call(bodies[x.i].querySelectorAll("li"), function (li) { var t = norm(li.textContent); li.hidden = !words.every(function (w) { return t.indexOf(w) >= 0; }); });
        sums[x.i].appendChild(el("span", { "class": "helpcount" }, " (" + x.r.count + (x.r.count === 1 ? " match)" : " matches)")));
      });
    }
    noMatch.hidden = !q || any;
    noMatch.textContent = q && !any ? "No sections match “" + filt.value.trim() + "”." : "";
  });
  on(filt, "keydown", function (e) { if (e.key === "Escape" && filt.value) { e.preventDefault(); filt.value = ""; filt.dispatchEvent(new Event("input")); } });
}
