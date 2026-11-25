// Sign-in, account, and admin pages. Each page names itself in <body data-page>, and all three talk to
// the server API, so they only work where the Worker serves /api/ (staging until 1.5.0).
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
        if (!res.ok) { var err = new Error(data.message || data.error || "Request failed"); err.status = res.status; throw err; }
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

  // Sign in: an email link or Google. A signed-in visitor goes straight to the account page.
  function signinPage() {
    var form = document.getElementById("emailForm");
    var email = document.getElementById("email");
    var params = new URLSearchParams(window.location.search);
    if (params.get("error")) say("formMsg", "That sign-in link has expired or was already used. Send a new one.", true);

    api("/api/me").then(function (me) { if (me.user) window.location.replace("account.html"); }).catch(function () {});

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var addr = email.value.trim();
      if (!addr || !email.checkValidity()) { say("formMsg", "Enter a valid email address.", true); email.focus(); return; }
      var btn = form.querySelector("button[type=submit]");
      btn.disabled = true;
      say("formMsg", "Sending…");
      api("/api/auth/sign-in/magic-link", { email: addr, callbackURL: "/account.html", errorCallbackURL: "/signin.html" })
        .then(function () {
          document.getElementById("sentTo").textContent = addr;
          show("signinPanel", false);
          show("sentPanel", true);
          document.getElementById("sentHeading").focus();
        })
        .catch(function () { say("formMsg", "The link couldn’t be sent. Try again in a minute.", true); })
        .then(function () { btn.disabled = false; });
    });

    document.getElementById("againBtn").addEventListener("click", function () {
      show("sentPanel", false);
      show("signinPanel", true);
      say("formMsg", "");
      email.focus();
    });

    document.getElementById("googleBtn").addEventListener("click", function () {
      api("/api/auth/sign-in/social", { provider: "google", callbackURL: "/account.html", errorCallbackURL: "/signin.html" })
        .then(function (data) { if (data.url) window.location.href = data.url; })
        .catch(function () { say("formMsg", "Google sign-in isn’t available right now.", true); });
    });
  }

  // Account: profile, plan, guilds, and sign-out.
  function accountPage() {
    api("/api/account").then(function (data) {
      if (!data.user) { window.location.replace("signin.html"); return; }
      var u = data.user;
      document.getElementById("acctEmail").textContent = u.email;
      document.getElementById("name").value = u.name || "";
      document.getElementById("acctMethods").textContent = data.google ? "Email link or Google" : "Email link";
      document.getElementById("acctGuilds").textContent = data.guilds === 1 ? "1 guild" : data.guilds + " guilds";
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

    document.getElementById("nameForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var name = document.getElementById("name").value.trim();
      if (name.length > 60) { say("nameMsg", "Keep your name to 60 characters or fewer.", true); return; }
      say("nameMsg", "Saving…");
      api("/api/auth/update-user", { name: name })
        .then(function () { say("nameMsg", "Saved."); })
        .catch(function () { say("nameMsg", "Your name couldn’t be saved. Try again.", true); });
    });
    document.getElementById("signOutBtn").addEventListener("click", function () { signOut(false); });
    document.getElementById("signOutAllBtn").addEventListener("click", function () {
      if (window.confirm("Sign out on every device, including this one?")) signOut(true);
    });
  }

  // Admin: users and purchases. The server refuses every admin call from anyone who isn't an admin.
  function adminPage() {
    document.getElementById("signOutBtn").addEventListener("click", function () { signOut(false); });
    load();

    function load() {
      api("/api/me").then(function (me) {
        if (!me.user) { window.location.replace("signin.html"); return null; }
        return Promise.all([api("/api/admin/users"), api("/api/admin/purchases")]).then(function (r) {
          drawUsers(r[0].users);
          drawPurchases(r[1].purchases, r[0].users);
          show("adminLoading", false);
          show("adminBody", true);
        });
      }).catch(function (err) {
        say("adminLoadingMsg", err.status === 403 ? "This page is for admins." : "The admin data couldn’t be loaded. Reload the page to try again.", true);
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
        if (u.name) who.appendChild(el("span", { class: "sub" }, u.name));
        if (u.admin) who.appendChild(el("span", { class: "chip info" }, "Admin"));
        tr.appendChild(who);
        var plan = el("td");
        plan.appendChild(el("span", { class: "chip " + (u.plan === "paid" ? "active" : "done") }, u.plan === "paid" ? "Paid" : "Free"));
        tr.appendChild(plan);
        tr.appendChild(el("td", null, u.google ? "Email link, Google" : "Email link"));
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
  else if (page === "account") accountPage();
  else if (page === "admin") adminPage();
})();
