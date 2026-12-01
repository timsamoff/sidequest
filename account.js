// Sign-in, sign-up, password, account, and admin pages. Each names itself in <body data-page>, and all
// of them call the server API, so they only work where the Worker serves /api/ (staging until 1.5.0).
(function () {
  "use strict";
  var page = document.body.getAttribute("data-page");
  var USERNAME_RE = /^[a-zA-Z0-9_.]{3,32}$/;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var OFFLINE = "Sidequest couldn’t reach the server. Try again when you’re online.";
  var WAIT_MS = 15000;

  function api(path, body) {
    var opts = { credentials: "same-origin", headers: {} };
    if (body !== undefined) {
      opts.method = "POST";
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    // Offline fails at once, and a request with no answer is dropped, so a form never stays stuck.
    if (window.navigator.onLine === false) return Promise.reject(new Error("offline"));
    var stop = new window.AbortController(), timer = window.setTimeout(function () { stop.abort(); }, WAIT_MS);
    opts.signal = stop.signal;
    return window.fetch(path, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var err = new Error(data.message || data.error || "Request failed");
          err.status = res.status;
          err.code = data.code;
          throw err;
        }
        return data;
      });
    }).finally(function () { window.clearTimeout(timer); });
  }

  // No answer, or a server fault, says nothing about what was typed.
  function unreachable(err) { return !err.status || err.status >= 500; }

  function el(tag, attrs, text) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (text != null) node.textContent = text;
    return node;
  }

  function day(value) {
    if (value == null || value === "") return "";
    var d = new Date(typeof value === "number" ? value : String(value));
    if (isNaN(d)) return "";
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }

  function money(cents, currency) {
    if (cents == null) return "";
    return (cents / 100).toLocaleString("en-US", { style: "currency", currency: (currency || "usd").toUpperCase() });
  }

  // A paid purchase with some money returned; a full refund has its own status.
  function partlyRefunded(p) { return p.status === "paid" && p.refunded_amount > 0; }

  function refundedPart(p) { return partlyRefunded(p) ? money(p.refunded_amount, p.currency) + " refunded" : ""; }

  function say(id, text, bad) {
    var box = document.getElementById(id);
    if (!box) return;
    box.textContent = text || "";
    box.classList.toggle("bad", !!bad);
  }

  function show(id, on) { var n = document.getElementById(id); if (n) n.hidden = !on; }
  function val(id) { return document.getElementById(id).value.trim(); }

  function busy(form, on) {
    var btn = form.querySelector("button[type=submit]");
    if (btn) btn.disabled = on;
  }

  // Swaps a form panel for its result panel and moves focus to the new heading.
  function swap(hideId, showId, headingId) {
    show(hideId, false);
    show(showId, true);
    var h = headingId && document.getElementById(headingId);
    if (h) h.focus();
  }

  function passwordProblem(pw) {
    if (pw.length < 10) return "Passwords need at least 10 characters.";
    if (pw.length > 128) return "Passwords can have up to 128 characters.";
    return "";
  }

  function skipIfSignedIn() {
    api("/api/me").then(function (me) { if (me.user) window.location.replace("account.html"); }).catch(function () {});
  }

  function signOut(msgId) {
    return api("/api/auth/sign-out", {}).then(function () { window.location.href = "signin.html"; }, function (err) {
      say(msgId, tooMany(err) || "Sidequest couldn’t reach the server, so you’re still signed in. Try again when you’re online.", true);
    });
  }

  function tooMany(err) { return err.status === 429 ? "Too many tries. Wait a few minutes, then try again." : ""; }

  // Sign in with a username or email and a password.
  function signinPage() {
    skipIfSignedIn();
    var form = document.getElementById("pwForm");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var login = val("login"), pw = document.getElementById("password").value;
      if (!login || !pw) { say("formMsg", "Enter your username and password.", true); return; }
      var byEmail = login.indexOf("@") >= 0;
      busy(form, true);
      say("formMsg", "Signing in…");
      api(byEmail ? "/api/auth/sign-in/email" : "/api/auth/sign-in/username",
        byEmail ? { email: login, password: pw } : { username: login, password: pw })
        .then(function () { window.location.href = "account.html"; })
        .catch(function (err) {
          busy(form, false);
          say("formMsg", tooMany(err) || (unreachable(err) ? OFFLINE : "That username or password isn’t right."), true);
        });
    });
  }

  // Create an account, then go straight to the account page.
  function joinPage() {
    skipIfSignedIn();
    var form = document.getElementById("joinForm");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var name = val("username"), addr = val("email"), pw = document.getElementById("password").value;
      if (!USERNAME_RE.test(name)) { say("formMsg", "Usernames are 3-32 letters, numbers, periods, or underscores.", true); return; }
      if (!EMAIL_RE.test(addr)) { say("formMsg", "Enter a valid email address.", true); return; }
      var problem = passwordProblem(pw);
      if (problem) { say("formMsg", problem, true); return; }
      busy(form, true);
      say("formMsg", "Creating your account…");
      api("/api/auth/sign-up/email", { email: addr, password: pw, name: "", username: name })
        .then(function () { window.location.href = "account.html"; })
        .catch(function (err) {
          busy(form, false);
          if (err.code === "USERNAME_IS_ALREADY_TAKEN") say("formMsg", "That username is taken. Try another.", true);
          else if (/EXISTS/.test(err.code || "")) say("formMsg", "An account already uses that email. Sign in, or reset your password.", true);
          else say("formMsg", tooMany(err) || (unreachable(err) ? OFFLINE : "The account couldn’t be created. Try again."), true);
        });
    });
  }

  // Forgot password: always gives the same answer, so the page can't reveal which emails have accounts.
  function forgotPage() {
    var form = document.getElementById("forgotForm");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var addr = val("email");
      if (!EMAIL_RE.test(addr)) { say("formMsg", "Enter a valid email address.", true); return; }
      busy(form, true);
      api("/api/auth/request-password-reset", { email: addr, redirectTo: "/reset.html" })
        .catch(function (err) { if (err.status === 429 || !err.status) throw err; })
        .then(function () {
          document.getElementById("sentTo").textContent = addr;
          swap("forgotPanel", "sentPanel", "sentHeading");
        })
        .catch(function (err) { busy(form, false); say("formMsg", tooMany(err) || OFFLINE, true); });
    });
  }

  // Reset password: the token comes from the emailed link.
  function resetPage() {
    var token = new URLSearchParams(window.location.search).get("token");
    if (!token) { swap("resetPanel", "badPanel", "badHeading"); return; }
    var form = document.getElementById("resetForm");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var pw = document.getElementById("password").value;
      var problem = passwordProblem(pw);
      if (problem) { say("formMsg", problem, true); return; }
      busy(form, true);
      api("/api/auth/reset-password", { newPassword: pw, token: token })
        .then(function () { swap("resetPanel", "donePanel", "doneHeading"); })
        .catch(function (err) {
          busy(form, false);
          if (/TOKEN/.test(err.code || "")) swap("resetPanel", "badPanel", "badHeading");
          else say("formMsg", "The password couldn’t be saved. Try again.", true);
        });
    });
  }

  // Account: one profile form, a password form, the plan, and sign-out.
  function accountPage() {
    var saved = { username: "", name: "", email: "" };
    api("/api/account").then(function (data) {
      if (!data.user) { window.location.replace("signin.html"); return; }
      var u = data.user;
      saved = { username: u.username || "", name: u.name || "", email: u.email };
      document.getElementById("username").value = saved.username;
      document.getElementById("name").value = saved.name;
      document.getElementById("name").placeholder = saved.username;
      document.getElementById("email").value = saved.email;
      show("adminLink", u.admin);

      var chip = document.getElementById("planChip");
      chip.textContent = data.plan === "paid" ? "Paid" : "Free";
      chip.className = "chip " + (data.plan === "paid" ? "active" : "done");
      show("planFree", data.plan !== "paid");
      show("planPaid", data.plan === "paid");
      if (data.checkout && data.plan !== "paid") {
        var buy = document.getElementById("buyLink");
        buy.href = data.checkout + (data.checkout.indexOf("?") < 0 ? "?" : "&") + "customer_email=" + encodeURIComponent(u.email);
        buy.hidden = false;
      }
      var list = document.getElementById("purchaseList");
      list.textContent = "";
      data.purchases.forEach(function (p) {
        var line = [day(p.created_at), money(p.amount, p.currency), p.status === "refunded" ? "refunded" : refundedPart(p)].filter(Boolean).join(", ");
        list.appendChild(el("li", null, line));
      });
      show("purchaseBlock", data.purchases.length > 0);
      show("acctLoading", false);
      show("acctBody", true);
    }).catch(function () { say("acctLoadingMsg", "Your account couldn’t be loaded. Reload the page to try again.", true); });

    // Saves only what changed: the username and display name together, then the email if it differs.
    var profile = document.getElementById("profileForm");
    profile.addEventListener("submit", function (e) {
      e.preventDefault();
      var next = { username: val("username"), name: val("name"), email: val("email") };
      if (!USERNAME_RE.test(next.username)) { say("profileMsg", "Usernames are 3-32 letters, numbers, periods, or underscores.", true); return; }
      if (next.name.length > 60) { say("profileMsg", "Keep your display name to 60 characters or fewer.", true); return; }
      if (!EMAIL_RE.test(next.email)) { say("profileMsg", "Enter a valid email address.", true); return; }
      var steps = Promise.resolve();
      if (next.username !== saved.username || next.name !== saved.name) {
        var change = { name: next.name };
        if (next.username !== saved.username) { change.username = next.username; change.displayUsername = next.username; }
        steps = steps.then(function () { return api("/api/auth/update-user", change); });
      }
      if (next.email.toLowerCase() !== saved.email.toLowerCase()) {
        steps = steps.then(function () { return api("/api/auth/change-email", { newEmail: next.email }); });
      }
      busy(profile, true);
      say("profileMsg", "Saving…");
      steps.then(function () {
        saved = next;
        document.getElementById("name").placeholder = next.username;
        say("profileMsg", "Saved.");
      }).catch(function (err) {
        if (err.code === "USERNAME_IS_ALREADY_TAKEN") say("profileMsg", "That username is taken. Try another.", true);
        else if (/EXISTS/.test(err.code || "")) say("profileMsg", "Another account already uses that email.", true);
        else say("profileMsg", "Your changes couldn’t be saved. Try again.", true);
      }).then(function () { busy(profile, false); });
    });

    var pwForm = document.getElementById("pwForm");
    pwForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var cur = document.getElementById("currentPassword").value, pw = document.getElementById("newPassword").value;
      if (!cur) { say("pwMsg", "Enter your current password.", true); return; }
      var problem = passwordProblem(pw);
      if (problem) { say("pwMsg", problem, true); return; }
      busy(pwForm, true);
      say("pwMsg", "Saving…");
      api("/api/auth/change-password", { currentPassword: cur, newPassword: pw, revokeOtherSessions: true })
        .then(function () { pwForm.reset(); say("pwMsg", "Password changed. Your other devices were signed out."); })
        .catch(function (err) {
          say("pwMsg", err.code === "INVALID_PASSWORD" ? "Your current password isn’t right." : "The password couldn’t be changed. Try again.", true);
        })
        .then(function () { busy(pwForm, false); });
    });

    document.getElementById("signOutBtn").addEventListener("click", function () { signOut("signOutMsg"); });
  }

  // Admin: accounts and purchases. The server refuses every admin call from anyone who isn't an admin.
  function adminPage() {
    var who = null;
    document.getElementById("signOutBtn").addEventListener("click", function () { signOut("signOutMsg"); });
    document.getElementById("deniedSignOut").addEventListener("click", function () { signOut("deniedMsg"); });
    var inviteForm = document.getElementById("inviteForm");
    inviteForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var addr = document.getElementById("inviteEmail").value.trim();
      if (!addr) { say("inviteMsg", "Enter an email address.", true); return; }
      busy(inviteForm, true);
      api("/api/admin/invite", { email: addr })
        .then(function (r) { inviteForm.reset(); say("inviteMsg", "An invite is on its way to " + r.email + "."); })
        .catch(function (err) { say("inviteMsg", err.status === 400 ? err.message : "The invite couldn’t be sent.", true); })
        .then(function () { busy(inviteForm, false); });
    });
    load();

    function load() {
      api("/api/me").then(function (me) {
        if (!me.user) { window.location.replace("signin.html"); return null; }
        who = me.user.username || me.user.email;
        return Promise.all([api("/api/admin/users"), api("/api/admin/purchases")]).then(function (r) {
          drawUsers(r[0].users);
          drawPurchases(r[1].purchases, r[0].users);
          show("adminLoading", false);
          show("adminBody", true);
        });
      }).catch(function (err) {
        if (err.status === 403) {
          document.getElementById("deniedEmail").textContent = who;
          swap("adminLoading", "adminDenied");
          return;
        }
        say("adminLoadingMsg", "The admin data couldn’t be loaded. Reload the page to try again.", true);
      });
    }

    // One shared confirmation dialog. Cancel, Esc, or a click outside it does nothing.
    var confirmBox = document.getElementById("confirmDialog"), confirmed = null;
    function ask(title, text, action, then) {
      document.getElementById("confirmTitle").textContent = title;
      document.getElementById("confirmText").textContent = text;
      document.getElementById("confirmYes").textContent = action;
      confirmBox.returnValue = "";
      confirmed = then;
      confirmBox.showModal();
    }
    confirmBox.addEventListener("click", function (e) { if (e.target === confirmBox) confirmBox.close(""); });
    confirmBox.addEventListener("close", function () {
      var then = confirmed;
      confirmed = null;
      if (then && confirmBox.returnValue === "yes") then();
    });

    // After a change reloads the list, the edited row opens again with its result message.
    var reopen = null;
    function again(id, msg) { return function () { reopen = { id: id, msg: msg }; return load(); }; }

    function count(n, one, many) { return n === 1 ? "1 " + one : n + " " + many; }

    function chip(kind, text) { return el("span", { class: "chip " + kind }, text); }

    function inputField(id, label, type, value, attrs) {
      var wrap = el("div", { class: "field" });
      wrap.appendChild(el("label", { for: id }, label));
      var input = el("input", Object.assign({ type: type, id: id, autocomplete: "off", spellcheck: "false" }, attrs || {}));
      input.value = value || "";
      wrap.appendChild(input);
      return wrap;
    }

    // The shared guilds an account leads, each with a way to hand it to one of its members.
    function ledList(u, label, users) {
      var box = el("div", { class: "ledguilds" });
      box.appendChild(el("h3", null, "Guilds they lead"));
      u.led.forEach(function (g) {
        var members = users.filter(function (m) { return g.members.indexOf(m.id) >= 0; });
        if (!members.length) { box.appendChild(el("p", { class: "sub" }, g.name + " has no other members.")); return; }
        var id = "g-" + g.id;
        var field = el("div", { class: "field" });
        field.appendChild(el("label", { for: id }, "New Guildmaster for " + g.name));
        var pick = el("select", { id: id });
        pick.appendChild(el("option", { value: "" }, "Choose a member"));
        members.forEach(function (m) {
          var who = m.username ? m.username + " (" + m.email + ")" : m.email;
          pick.appendChild(el("option", { value: m.id }, who + (m.plan === "paid" ? "" : ", free")));
        });
        field.appendChild(pick);
        field.appendChild(el("p", { class: "formmsg", id: id + "-msg", role: "status", "aria-live": "polite" }));
        box.appendChild(field);
        var acts = el("div", { class: "rowacts" });
        var go = el("button", { type: "button", class: "btn ghost small", "aria-label": "Transfer " + g.name }, "Transfer");
        acts.appendChild(go);
        box.appendChild(acts);
        pick.addEventListener("change", function () { say(id + "-msg", ""); });
        go.addEventListener("click", function () {
          var next = members.filter(function (m) { return m.id === pick.value; })[0];
          if (!next) { say(id + "-msg", "Choose a member.", true); return; }
          var name = next.username || next.email;
          var text = name + " becomes the Guildmaster of " + g.name + ", and " + label + " stays on as a member. Both get an email.";
          if (next.plan !== "paid") text += " " + name + " is on the free plan, so new invites stay closed until they pay or you give them paid.";
          ask("Transfer " + g.name + "?", text, "Transfer", function () {
            go.disabled = true;
            api("/api/admin/users/" + encodeURIComponent(u.id) + "/transfer", { guildId: g.id, userId: next.id })
              .then(function (r) {
                var done = name + " is now the Guildmaster of " + g.name + ".";
                var failed = r.failed.length ? " The email to " + r.failed.join(" and ") + " couldn’t be sent." : " Both were emailed.";
                return again(u.id, done + failed)();
              })
              .catch(function (err) {
                go.disabled = false;
                say(id + "-msg", err.message && err.message !== "Request failed" ? err.message : "The guild couldn’t be transferred.", true);
              });
          });
        });
      });
      return box;
    }

    // One row per account. Manage opens a panel to edit the account and act on it.
    function drawUsers(users) {
      var list = document.getElementById("userRows");
      list.textContent = "";
      document.getElementById("userCount").textContent = count(users.length, "person", "people");
      users.forEach(function (u) {
        var label = u.username || u.email;
        var row = el("li", { class: "userrow", "data-find": [u.username, u.email, u.name].join(" ").toLowerCase() });
        var main = el("div", { class: "rowmain" });
        var info = el("div", { class: "rowinfo" });
        var line = el("p", { class: "rowname" });
        line.appendChild(el("strong", null, label));
        line.appendChild(chip(u.plan === "paid" ? "active" : "done", u.plan === "paid" ? "Paid" : "Free"));
        if (u.admin) line.appendChild(chip("info", "Admin"));
        info.appendChild(line);
        var extra = [u.username ? u.email : "", u.name].filter(Boolean).join(" · ");
        if (extra) info.appendChild(el("p", { class: "sub" }, extra));
        var before = [u.previousUsername ? "username " + u.previousUsername : "", u.previousName ? "display name " + u.previousName : ""].filter(Boolean);
        if (before.length) info.appendChild(el("p", { class: "rowmeta" }, "Previously: " + before.join(", ")));
        info.appendChild(el("p", { class: "rowmeta" }, [count(u.guilds, "guild", "guilds"), count(u.sessions, "session", "sessions"),
          "Joined " + day(u.created), "Last sign-in " + (day(u.lastSignIn) || "never")].join(" · ")));
        main.appendChild(info);
        var panelId = "panel-" + u.id;
        var manage = el("button", { type: "button", class: "btn ghost small", "aria-expanded": "false", "aria-controls": panelId }, "Manage");
        main.appendChild(manage);
        row.appendChild(main);

        var panel = el("div", { class: "rowpanel", id: panelId });
        panel.hidden = true;
        var form = el("form", { novalidate: "" });
        var fields = el("div", { class: "fieldrow" });
        fields.appendChild(inputField("u-" + u.id, "Username", "text", u.username, { maxlength: "32" }));
        fields.appendChild(inputField("n-" + u.id, "Display name", "text", u.name, { maxlength: "60" }));
        fields.appendChild(inputField("e-" + u.id, "Email", "email", u.email));
        form.appendChild(fields);
        var check = el("label", { class: "check" });
        var adminBox = el("input", { type: "checkbox", id: "a-" + u.id });
        adminBox.checked = u.admin;
        check.appendChild(adminBox);
        check.appendChild(document.createTextNode(" Admin"));
        form.appendChild(check);
        var acts = el("div", { class: "rowacts" });
        var save = el("button", { type: "submit", class: "btn door small" }, "Save changes");
        var reset = el("button", { type: "button", class: "btn ghost small" }, "Send password reset");
        var remind = el("button", { type: "button", class: "btn ghost small" }, "Send reminder");
        var paid = el("button", { type: "button", class: "btn ghost small" }, u.plan === "paid" ? "Remove paid" : "Give paid");
        var out = el("button", { type: "button", class: "btn ghost small" }, "Sign out");
        out.disabled = u.sessions === 0;
        [save, reset, remind, paid, out].forEach(function (b) { acts.appendChild(b); });
        form.appendChild(acts);
        var msgId = "m-" + u.id;
        form.appendChild(el("p", { class: "formmsg", id: msgId, role: "status", "aria-live": "polite" }));
        panel.appendChild(form);
        if (u.led.length) panel.appendChild(ledList(u, label, users));
        row.appendChild(panel);
        list.appendChild(row);

        if (reopen && reopen.id === u.id) {
          panel.hidden = false;
          manage.setAttribute("aria-expanded", "true");
          manage.textContent = "Close";
          say(msgId, reopen.msg);
        }
        manage.addEventListener("click", function () {
          var open = panel.hidden;
          panel.hidden = !open;
          manage.setAttribute("aria-expanded", String(open));
          manage.textContent = open ? "Close" : "Manage";
        });
        form.addEventListener("submit", function (e) {
          e.preventDefault();
          save.disabled = true;
          say(msgId, "Saving…");
          api("/api/admin/users/" + encodeURIComponent(u.id), {
            username: form.querySelector("#u-" + CSS.escape(u.id)).value,
            name: form.querySelector("#n-" + CSS.escape(u.id)).value,
            email: form.querySelector("#e-" + CSS.escape(u.id)).value,
            admin: adminBox.checked
          }).then(again(u.id, "Saved.")).catch(function (err) {
            save.disabled = false;
            say(msgId, err.message && err.message !== "Request failed" ? err.message : "The changes couldn’t be saved.", true);
          });
        });
        reset.addEventListener("click", function () {
          reset.disabled = true;
          api("/api/admin/users/" + encodeURIComponent(u.id) + "/reset", {})
            .then(function (r) { say(msgId, "A password reset link is on its way to " + r.email + "."); })
            .catch(function () { say(msgId, "The reset email couldn’t be sent.", true); })
            .then(function () { reset.disabled = false; });
        });
        remind.addEventListener("click", function () {
          remind.disabled = true;
          api("/api/admin/users/" + encodeURIComponent(u.id) + "/reminder", {})
            .then(function (r) { say(msgId, "A reminder is on its way to " + r.email + "."); })
            .catch(function () { say(msgId, "The reminder couldn’t be sent.", true); })
            .then(function () { remind.disabled = false; });
        });
        function setPlan(giving) {
          paid.disabled = true;
          api("/api/admin/users/" + encodeURIComponent(u.id) + "/paid", { paid: giving })
            .then(again(u.id, giving ? "Paid plan given." : "Paid plan removed."))
            .catch(function () { paid.disabled = false; say(msgId, "The plan couldn’t be changed.", true); });
        }
        paid.addEventListener("click", function () {
          if (u.plan !== "paid") { setPlan(true); return; }
          ask("Remove the paid plan?", label + " goes back to the free plan. Their Personal Sidequest stops syncing, and the purchase no longer grants access to paid features.",
            "Remove paid", function () { setPlan(false); });
        });
        out.addEventListener("click", function () {
          ask("Sign out everywhere?", label + " will be signed out on every device.", "Sign out", function () {
            out.disabled = true;
            api("/api/auth/admin/revoke-user-sessions", { userId: u.id })
              .then(again(u.id, label + " was signed out everywhere."))
              .catch(function () { out.disabled = false; say(msgId, label + " couldn’t be signed out.", true); });
          });
        });
      });
      reopen = null;
      filter();
    }

    function filter() {
      var q = document.getElementById("findUser").value.trim().toLowerCase();
      var shown = 0;
      document.querySelectorAll("#userRows .userrow").forEach(function (row) {
        var hit = !q || row.getAttribute("data-find").indexOf(q) >= 0;
        row.hidden = !hit;
        if (hit) shown++;
      });
      show("noMatch", shown === 0 && q !== "");
    }
    document.getElementById("findUser").addEventListener("input", filter);

    // One row per purchase, named for its account, or for the buyer's email until someone signs up.
    function drawPurchases(rows, users) {
      var byId = {};
      users.forEach(function (u) { byId[u.id] = u; });
      var list = document.getElementById("purchaseRows");
      list.textContent = "";
      list.hidden = rows.length === 0;
      document.getElementById("purchaseCount").textContent = rows.length ? count(rows.length, "purchase", "purchases") : "No purchases yet";
      rows.forEach(function (p) {
        var owner = p.user_id && byId[p.user_id];
        var label = (owner && owner.username) || p.email || "No email";
        var row = el("li", { class: "userrow" });
        var main = el("div", { class: "rowmain" });
        var info = el("div", { class: "rowinfo" });
        var line = el("p", { class: "rowname" });
        line.appendChild(el("strong", null, label));
        line.appendChild(chip(p.status === "paid" ? "active" : "pending", p.status === "paid" ? "Paid" : "Refunded"));
        if (partlyRefunded(p)) line.appendChild(chip("pending", "Partly refunded"));
        if (!owner) line.appendChild(chip("info", "Waiting for sign-up"));
        info.appendChild(line);
        if (p.email && p.email !== label) info.appendChild(el("p", { class: "sub" }, p.email));
        info.appendChild(el("p", { class: "rowmeta" }, [money(p.amount, p.currency), refundedPart(p), day(p.created_at)].filter(Boolean).join(" · ")));
        main.appendChild(info);
        row.appendChild(main);
        list.appendChild(row);
      });
    }

    // Accounts and Purchases are tabs; the arrow keys move between them.
    var tabs = Array.prototype.slice.call(document.querySelectorAll("[role=tab]"));
    function pickTab(tab) {
      tabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute("aria-selected", String(on));
        t.tabIndex = on ? 0 : -1;
        show(t.getAttribute("aria-controls"), on);
      });
    }
    tabs.forEach(function (tab, i) {
      tab.addEventListener("click", function () { pickTab(tab); });
      tab.addEventListener("keydown", function (e) {
        var step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        var next = tabs[(i + step + tabs.length) % tabs.length];
        pickTab(next);
        next.focus();
      });
    });
  }

  if (page === "signin") signinPage();
  else if (page === "join") joinPage();
  else if (page === "forgot") forgotPage();
  else if (page === "reset") resetPage();
  else if (page === "account") accountPage();
  else if (page === "admin") adminPage();
})();
