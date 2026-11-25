// Sign-in, sign-up, password, account, and admin pages. Each names itself in <body data-page>, and all
// of them call the server API, so they only work where the Worker serves /api/ (staging until 1.5.0).
(function () {
  "use strict";
  var page = document.body.getAttribute("data-page");
  var USERNAME_RE = /^[a-zA-Z0-9_.]{3,32}$/;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  function api(path, body) {
    var opts = { credentials: "same-origin", headers: {} };
    if (body !== undefined) {
      opts.method = "POST";
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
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
    });
  }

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

  function signOut() {
    return api("/api/auth/sign-out", {})
      .catch(function () { /* already signed out */ })
      .then(function () { window.location.href = "signin.html"; });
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
          say("formMsg", tooMany(err) || "That username or password isn’t right.", true);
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
          else say("formMsg", tooMany(err) || "The account couldn’t be created. Try again.", true);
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
        .catch(function (err) { if (err.status === 429) throw err; })
        .then(function () {
          document.getElementById("sentTo").textContent = addr;
          swap("forgotPanel", "sentPanel", "sentHeading");
        })
        .catch(function (err) { busy(form, false); say("formMsg", tooMany(err), true); });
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
      if (data.checkout) {
        var buy = document.getElementById("buyLink");
        buy.href = data.checkout + (data.checkout.indexOf("?") < 0 ? "?" : "&") + "customer_email=" + encodeURIComponent(u.email);
        buy.hidden = false;
      }
      var list = document.getElementById("purchaseList");
      list.textContent = "";
      data.purchases.forEach(function (p) {
        var line = day(p.created_at) + ", " + money(p.amount, p.currency) + (p.status === "refunded" ? ", refunded" : "");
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

    document.getElementById("signOutBtn").addEventListener("click", function () { signOut(); });
  }

  // Admin: accounts and purchases. The server refuses every admin call from anyone who isn't an admin.
  function adminPage() {
    var who = null;
    document.getElementById("signOutBtn").addEventListener("click", function () { signOut(); });
    document.getElementById("deniedSignOut").addEventListener("click", function () { signOut(); });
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

    function stat(list, label, value) {
      var item = el("div");
      item.appendChild(el("dt", null, label));
      item.appendChild(el("dd", null, value));
      list.appendChild(item);
    }

    function chip(kind, text) { return el("span", { class: "chip " + kind }, text); }

    function count(n, one, many) { return n === 1 ? "1 " + one : n + " " + many; }

    function drawUsers(users) {
      var grid = document.getElementById("userCards");
      grid.textContent = "";
      document.getElementById("userCount").textContent = count(users.length, "person", "people");
      users.forEach(function (u) {
        var label = u.username || u.email;
        var card = el("li", { class: "admincard" });
        var head = el("div", { class: "cardhead" });
        head.appendChild(el("h3", null, label));
        var extra = [u.username ? u.email : "", u.name].filter(Boolean).join(" · ");
        head.appendChild(el("p", { class: "sub" }, extra));
        card.appendChild(head);
        var chips = el("p", { class: "chips" });
        chips.appendChild(chip(u.plan === "paid" ? "active" : "done", u.plan === "paid" ? "Paid" : "Free"));
        if (u.admin) chips.appendChild(chip("info", "Admin"));
        card.appendChild(chips);
        var stats = el("dl", { class: "stats" });
        stat(stats, "Guilds", String(u.guilds));
        stat(stats, "Sessions", String(u.sessions));
        stat(stats, "Created", day(u.created));
        stat(stats, "Last sign-in", day(u.lastSignIn) || "Never");
        card.appendChild(stats);

        var acts = el("div", { class: "cardacts" });
        var paidBtn = el("button", { type: "button", class: "btn ghost small" }, u.plan === "paid" ? "Remove paid" : "Give paid");
        paidBtn.addEventListener("click", function () {
          var giving = u.plan !== "paid";
          if (!giving && !window.confirm("Remove the paid plan from " + label + "? This also cancels any purchase’s access.")) return;
          paidBtn.disabled = true;
          api("/api/admin/users/" + encodeURIComponent(u.id) + "/paid", { paid: giving })
            .then(load)
            .catch(function () { paidBtn.disabled = false; say("adminMsg", "The plan couldn’t be changed for " + label + ".", true); });
        });
        var outBtn = el("button", { type: "button", class: "btn ghost small", "aria-label": "Sign out " + label + " on every device" }, "Sign out");
        outBtn.disabled = u.sessions === 0;
        outBtn.addEventListener("click", function () {
          if (!window.confirm("Sign " + label + " out on every device?")) return;
          outBtn.disabled = true;
          api("/api/auth/admin/revoke-user-sessions", { userId: u.id })
            .then(load)
            .catch(function () { outBtn.disabled = false; say("adminMsg", label + " couldn’t be signed out.", true); });
        });
        acts.appendChild(paidBtn);
        acts.appendChild(outBtn);
        card.appendChild(acts);
        grid.appendChild(card);
      });
    }

    function drawPurchases(rows, users) {
      var byId = {};
      users.forEach(function (u) { byId[u.id] = u; });
      var grid = document.getElementById("purchaseCards");
      grid.textContent = "";
      document.getElementById("purchaseCount").textContent = rows.length ? count(rows.length, "purchase", "purchases") : "None yet";
      rows.forEach(function (p) {
        var owner = p.user_id && byId[p.user_id];
        var card = el("li", { class: "admincard" });
        var head = el("div", { class: "cardhead" });
        head.appendChild(el("h3", null, money(p.amount, p.currency)));
        head.appendChild(el("p", { class: "sub" }, day(p.created_at)));
        card.appendChild(head);
        var chips = el("p", { class: "chips" });
        chips.appendChild(chip(p.status === "paid" ? "active" : "pending", p.status === "paid" ? "Paid" : "Refunded"));
        if (!owner) chips.appendChild(chip("info", "Waiting for sign-up"));
        card.appendChild(chips);
        var stats = el("dl", { class: "stats one" });
        stat(stats, "Email", p.email || "");
        if (owner) stat(stats, "Account", owner.username || owner.email);
        card.appendChild(stats);
        grid.appendChild(card);
      });
    }
  }

  if (page === "signin") signinPage();
  else if (page === "join") joinPage();
  else if (page === "forgot") forgotPage();
  else if (page === "reset") resetPage();
  else if (page === "account") accountPage();
  else if (page === "admin") adminPage();
})();
