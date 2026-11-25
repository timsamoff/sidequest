// Sign-in, sign-up, password, account, and admin pages. Each names itself in <body data-page>, and all
// of them call the server API, so they only work where the Worker serves /api/ (staging until 1.5.0).
(function () {
  "use strict";
  var page = document.body.getAttribute("data-page");

  function api(path, body) {
    var opts = { credentials: "same-origin", headers: {} };
    if (body !== undefined) {
      opts.method = "POST";
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    return window.fetch(path, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) { var err = new Error(data.message || data.error || "Request failed"); err.status = res.status; err.code = data.code; throw err; }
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

  function signOut(everywhere) {
    return api(everywhere ? "/api/auth/revoke-sessions" : "/api/auth/sign-out", {})
      .catch(function () { /* already signed out */ })
      .then(function () { window.location.href = "signin.html"; });
  }

  var USERNAME_RE = /^[a-zA-Z0-9_.]{3,32}$/;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  function val(id) { return document.getElementById(id).value.trim(); }

  // Sends a signed-in visitor on to the account page.
  function skipIfSignedIn() {
    api("/api/me").then(function (me) { if (me.user) window.location.replace("account.html"); }).catch(function () {});
  }

  // Swaps a form panel for its confirmation panel and moves focus to the new heading.
  function swap(hideId, showId, headingId) {
    show(hideId, false);
    show(showId, true);
    var h = document.getElementById(headingId);
    if (h) h.focus();
  }

  function busy(form, on) {
    var btn = form.querySelector("button[type=submit]");
    if (btn) btn.disabled = on;
  }

  // Checks a new password and its confirmation. Returns an error message, or "" when both are fine.
  function passwordProblem(pw, pw2) {
    if (pw.length < 10) return "Passwords need at least 10 characters.";
    if (pw.length > 128) return "Passwords can have up to 128 characters.";
    if (pw !== pw2) return "The two passwords don’t match.";
    return "";
  }

  // Sign in: username or email with a password, Google, or an emailed link.
  function signinPage() {
    var params = new URLSearchParams(window.location.search);
    if (params.get("error")) say("formMsg", "That link has expired or was already used. Sign in again.", true);
    skipIfSignedIn();

    var pwForm = document.getElementById("pwForm");
    pwForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var login = val("login"), pw = document.getElementById("password").value;
      if (!login || !pw) { say("formMsg", "Enter your username or email and your password.", true); return; }
      var byEmail = login.indexOf("@") >= 0;
      busy(pwForm, true);
      say("formMsg", "Signing in…");
      api(byEmail ? "/api/auth/sign-in/email" : "/api/auth/sign-in/username",
        byEmail ? { email: login, password: pw, callbackURL: "/account.html" } : { username: login, password: pw })
        .then(function () { window.location.href = "account.html"; })
        .catch(function (err) {
          busy(pwForm, false);
          if (err.code === "EMAIL_NOT_VERIFIED") say("formMsg", "Confirm your email first. A new confirmation link is on its way.", true);
          else if (err.status === 429) say("formMsg", "Too many tries. Wait a few minutes, then try again.", true);
          else say("formMsg", "That username or password isn’t right.", true);
        });
    });

    var toggle = document.getElementById("linkToggle");
    var emailForm = document.getElementById("emailForm");
    toggle.addEventListener("click", function () {
      var open = emailForm.hidden;
      emailForm.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      if (open) document.getElementById("email").focus();
    });
    emailForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var addr = val("email");
      if (!EMAIL_RE.test(addr)) { say("formMsg", "Enter a valid email address.", true); return; }
      busy(emailForm, true);
      say("formMsg", "Sending…");
      api("/api/auth/sign-in/magic-link", { email: addr, callbackURL: "/account.html", errorCallbackURL: "/signin.html" })
        .then(function () {
          document.getElementById("sentTo").textContent = addr;
          swap("signinPanel", "sentPanel", "sentHeading");
        })
        .catch(function (err) {
          say("formMsg", err.status === 429 ? "Too many links requested. Wait a few minutes." : "The link couldn’t be sent. Try again in a minute.", true);
        })
        .then(function () { busy(emailForm, false); });
    });
    document.getElementById("againBtn").addEventListener("click", function () {
      say("formMsg", "");
      swap("sentPanel", "signinPanel", "login");
    });

    document.getElementById("googleBtn").addEventListener("click", function () {
      api("/api/auth/sign-in/social", { provider: "google", callbackURL: "/account.html", errorCallbackURL: "/signin.html" })
        .then(function (data) { if (data.url) window.location.href = data.url; })
        .catch(function () { say("formMsg", "Google sign-in isn’t available right now.", true); });
    });
  }

  // Create an account: a username, email, and password, then a confirmation email.
  function joinPage() {
    skipIfSignedIn();
    var form = document.getElementById("joinForm");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var name = val("username"), addr = val("email");
      var pw = document.getElementById("password").value, pw2 = document.getElementById("password2").value;
      if (!USERNAME_RE.test(name)) { say("formMsg", "Usernames are 3-32 letters, numbers, periods, or underscores.", true); return; }
      if (!EMAIL_RE.test(addr)) { say("formMsg", "Enter a valid email address.", true); return; }
      var problem = passwordProblem(pw, pw2);
      if (problem) { say("formMsg", problem, true); return; }
      busy(form, true);
      say("formMsg", "Creating your account…");
      api("/api/auth/sign-up/email", { email: addr, password: pw, name: name, username: name, callbackURL: "/account.html" })
        .then(function () {
          document.getElementById("sentTo").textContent = addr;
          swap("joinPanel", "sentPanel", "sentHeading");
        })
        .catch(function (err) {
          busy(form, false);
          if (err.code === "USERNAME_IS_ALREADY_TAKEN") say("formMsg", "That username is taken. Try another.", true);
          else if (/EXISTS/.test(err.code || "")) say("formMsg", "An account already uses that email. Sign in, or reset your password.", true);
          else if (err.status === 429) say("formMsg", "Too many tries. Wait a while, then try again.", true);
          else say("formMsg", "The account couldn’t be created. Try again.", true);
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
        .catch(function () { busy(form, false); say("formMsg", "Too many requests. Wait a few minutes.", true); });
    });
  }

  // Reset password: the token comes from the emailed link.
  function resetPage() {
    var token = new URLSearchParams(window.location.search).get("token");
    if (!token) { swap("resetPanel", "badPanel", "badHeading"); return; }
    var form = document.getElementById("resetForm");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var pw = document.getElementById("password").value, pw2 = document.getElementById("password2").value;
      var problem = passwordProblem(pw, pw2);
      if (problem) { say("formMsg", problem, true); return; }
      busy(form, true);
      api("/api/auth/reset-password", { newPassword: pw, token: token })
        .then(function () { swap("resetPanel", "donePanel", "doneHeading"); })
        .catch(function (err) {
          busy(form, false);
          if (err.status === 400 && /TOKEN/.test(err.code || "")) swap("resetPanel", "badPanel", "badHeading");
          else say("formMsg", "The password couldn’t be saved. Try again.", true);
        });
    });
  }

  // Account: profile, sign-in methods and password, plan, and sign-out.
  function accountPage() {
    var hasPassword = false;
    api("/api/account").then(function (data) {
      if (!data.user) { window.location.replace("signin.html"); return; }
      var u = data.user;
      hasPassword = data.password;
      document.getElementById("acctEmail").textContent = u.email;
      document.getElementById("username").value = u.username || "";
      document.getElementById("name").value = u.name || "";
      var methods = [];
      if (data.password) methods.push("Password");
      methods.push("Email link");
      if (data.google) methods.push("Google");
      document.getElementById("acctMethods").textContent = methods.join(", ");
      document.getElementById("acctGuilds").textContent = data.guilds === 1 ? "1 guild" : data.guilds + " guilds";
      show("adminLink", u.admin);
      setPasswordMode();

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

    // An account with no password yet sets one without the current-password field.
    function setPasswordMode() {
      document.getElementById("pwHeading").textContent = hasPassword ? "Change password" : "Set a password";
      document.getElementById("pwSubmit").textContent = hasPassword ? "Change password" : "Set password";
      show("currentPasswordField", hasPassword);
    }

    document.getElementById("usernameForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var name = val("username");
      if (!USERNAME_RE.test(name)) { say("usernameMsg", "Usernames are 3-32 letters, numbers, periods, or underscores.", true); return; }
      say("usernameMsg", "Saving…");
      api("/api/auth/update-user", { username: name })
        .then(function () { say("usernameMsg", "Saved."); })
        .catch(function (err) {
          say("usernameMsg", err.code === "USERNAME_IS_ALREADY_TAKEN" ? "That username is taken. Try another." : "Your username couldn’t be saved. Try again.", true);
        });
    });
    document.getElementById("nameForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var name = val("name");
      if (name.length > 60) { say("nameMsg", "Keep your name to 60 characters or fewer.", true); return; }
      say("nameMsg", "Saving…");
      api("/api/auth/update-user", { name: name })
        .then(function () { say("nameMsg", "Saved."); })
        .catch(function () { say("nameMsg", "Your name couldn’t be saved. Try again.", true); });
    });
    document.getElementById("pwForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var form = e.target;
      var cur = document.getElementById("currentPassword").value;
      var pw = document.getElementById("newPassword").value, pw2 = document.getElementById("newPassword2").value;
      if (hasPassword && !cur) { say("pwMsg", "Enter your current password.", true); return; }
      var problem = passwordProblem(pw, pw2);
      if (problem) { say("pwMsg", problem, true); return; }
      busy(form, true);
      say("pwMsg", "Saving…");
      var call = hasPassword
        ? api("/api/auth/change-password", { currentPassword: cur, newPassword: pw, revokeOtherSessions: true })
        : api("/api/account/password", { newPassword: pw });
      call.then(function () {
        say("pwMsg", hasPassword ? "Password changed. Your other devices were signed out." : "Password set. You can now sign in with it.");
        form.reset();
        hasPassword = true;
        setPasswordMode();
      }).catch(function (err) {
        say("pwMsg", err.code === "INVALID_PASSWORD" ? "Your current password isn’t right." : "The password couldn’t be saved. Try again.", true);
      }).then(function () { busy(form, false); });
    });
    document.getElementById("signOutBtn").addEventListener("click", function () { signOut(false); });
    document.getElementById("signOutAllBtn").addEventListener("click", function () {
      if (window.confirm("Sign out on every device, including this one?")) signOut(true);
    });
  }

  // Admin: users and purchases. The server refuses every admin call from anyone who isn't an admin.
  function adminPage() {
    document.getElementById("signOutBtn").addEventListener("click", function () { signOut(false); });
    document.getElementById("deniedSignOut").addEventListener("click", function () { signOut(false); });
    var who = null;
    load();

    function load() {
      api("/api/me").then(function (me) {
        if (!me.user) { window.location.replace("signin.html"); return null; }
        who = me.user.email;
        return Promise.all([api("/api/admin/users"), api("/api/admin/purchases")]).then(function (r) {
          drawUsers(r[0].users);
          drawPurchases(r[1].purchases, r[0].users);
          show("adminLoading", false);
          show("adminBody", true);
        });
      }).catch(function (err) {
        if (err.status === 403) {
          document.getElementById("deniedEmail").textContent = who;
          show("adminLoading", false);
          show("adminDenied", true);
          return;
        }
        say("adminLoadingMsg", "The admin data couldn’t be loaded. Reload the page to try again.", true);
      });
    }

    function drawUsers(users) {
      var body = document.getElementById("userRows");
      body.textContent = "";
      document.getElementById("userCount").textContent = users.length === 1 ? "1 person" : users.length + " people";
      users.forEach(function (u) {
        var tr = el("tr");
        var who = el("td");
        who.appendChild(el("span", { class: "who" }, u.email));
        var extra = [u.username ? "@" + u.username : "", u.name && u.name !== u.username ? u.name : ""].filter(Boolean).join(", ");
        if (extra) who.appendChild(el("span", { class: "sub" }, extra));
        if (u.admin) who.appendChild(el("span", { class: "chip info" }, "Admin"));
        tr.appendChild(who);
        var plan = el("td");
        plan.appendChild(el("span", { class: "chip " + (u.plan === "paid" ? "active" : "done") }, u.plan === "paid" ? "Paid" : "Free"));
        tr.appendChild(plan);
        tr.appendChild(el("td", null, [u.password ? "Password" : "", "Email link", u.google ? "Google" : ""].filter(Boolean).join(", ")));
        tr.appendChild(el("td", { class: "num" }, String(u.guilds)));
        tr.appendChild(el("td", { class: "num" }, String(u.sessions)));
        tr.appendChild(el("td", null, day(u.created)));
        tr.appendChild(el("td", null, day(u.lastSignIn) || "Never"));
        var acts = el("td", { class: "acts" });
        var paidBtn = el("button", { type: "button", class: "btn ghost small" }, u.plan === "paid" ? "Remove paid" : "Give paid");
        paidBtn.addEventListener("click", function () {
          var giving = u.plan !== "paid";
          if (!giving && !window.confirm("Remove the paid plan from " + u.email + "? This also cancels any purchase’s access.")) return;
          paidBtn.disabled = true;
          api("/api/admin/users/" + encodeURIComponent(u.id) + "/paid", { paid: giving })
            .then(load)
            .catch(function () { paidBtn.disabled = false; say("adminMsg", "The plan couldn’t be changed for " + u.email + ".", true); });
        });
        var outBtn = el("button", { type: "button", class: "btn ghost small" }, "Sign out everywhere");
        outBtn.disabled = u.sessions === 0;
        outBtn.addEventListener("click", function () {
          if (!window.confirm("Sign " + u.email + " out on every device?")) return;
          outBtn.disabled = true;
          api("/api/auth/admin/revoke-user-sessions", { userId: u.id })
            .then(load)
            .catch(function () { outBtn.disabled = false; say("adminMsg", u.email + " couldn’t be signed out.", true); });
        });
        acts.appendChild(paidBtn);
        acts.appendChild(outBtn);
        tr.appendChild(acts);
        body.appendChild(tr);
      });
    }

    function drawPurchases(rows, users) {
      var byId = {};
      users.forEach(function (u) { byId[u.id] = u; });
      var body = document.getElementById("purchaseRows");
      body.textContent = "";
      show("noPurchases", rows.length === 0);
      rows.forEach(function (p) {
        var tr = el("tr");
        tr.appendChild(el("td", null, day(p.created_at)));
        tr.appendChild(el("td", null, p.email || ""));
        var st = el("td");
        st.appendChild(el("span", { class: "chip " + (p.status === "paid" ? "active" : "pending") }, p.status === "paid" ? "Paid" : "Refunded"));
        tr.appendChild(st);
        tr.appendChild(el("td", { class: "num" }, money(p.amount, p.currency)));
        var owner = p.user_id && byId[p.user_id];
        tr.appendChild(el("td", null, owner ? owner.email : "Waiting for sign-up"));
        body.appendChild(tr);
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
