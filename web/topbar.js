// THE TOP BAR, OPTION A (owner: "do deep analysis; check all the icons in the top bar; suggest how to design the top bar",
// then "Build Option A"; laptop / tablet, the phone keeps its own bar in app.js): 14 things of equal weight became 9:
// the logo = Home (Alt+H, Esc) · the company with its financial year and type under it (tap = change company) · the
// menus (words only) · "＋ New" (the Alt+N menu, the one coloured button) · Find (Ctrl+K: screens, reports and customers)
// · 🔔 collections waiting for approval (always in the same place for administrators / managers, a red number when some
// wait) · 🧮 calculator · "⟳ Update" ONLY when a new version is ready · the round NAME button = a small menu with the
// rarely used things: Aa (text size, colours), App settings, Full screen, Get the latest version, Sign out.
export function makeTopBar(env) {
  const { h, sb, state, render } = env;
  const TYPE = { COMMON: "Common", BRANCH: "Branch", INDIVIDUAL: "Own books" };
  const who = () => state.me.login_name || state.me.mobile || String(state.me.email || "").split("@")[0] || env.person(state.me);

  // the company and, under it, the financial year of today and the company type
  function companyBox() {
    const c = state.company;
    if (!c) return h("button", { class: "chip tb-co", onclick: env.changeCompany }, "Select company ▾");
    const y = env.years.currentYear(c.id);
    const sub = [y ? "FY " + y.label + (y.status && y.status !== "OPEN" ? " (" + String(env.years.STATUS[y.status] || y.status).toLowerCase() + ")" : "") : "No financial year", TYPE[c.company_type] || ""].filter(Boolean).join(" · ");
    return h("button", { class: "tb-co", title: c.name + " · " + sub + " · tap to change company", onclick: env.changeCompany },
      h("b", {}, h("span", { class: "tb-con" }, c.name), h("span", { class: "tb-car" }, "▾")), h("span", { class: "tb-cos" }, sub));
  }

  // 🔔: administrators / managers who may approve collections; the number of agents' collections waiting
  function bell() {
    const p = env.pending(); if (!p) return null;
    return h("button", { class: "disp-btn tb-ic tb-bell" + (p.n ? " on" : ""), title: p.n ? p.title : "No collections waiting for approval", "aria-label": p.n ? p.n + " to approve" : "Approvals", onclick: p.open },
      "\uD83D\uDD14", p.n ? h("i", { class: "tb-badge" }, String(p.n)) : null);
  }

  // the NAME menu (a small list under the round button; Esc / a click outside closes it)
  function userMenu(btn) {
    if (document.querySelector(".tb-um")) return;
    const r = btn.getBoundingClientRect(), z = window.appZoom || 1;
    const close = () => { box.remove(); document.removeEventListener("keydown", onKey, true); document.removeEventListener("mousedown", out, true); btn.focus(); };
    const go = f => () => { close(); f(); };
    const it = (icon, t, f, cls, k) => h("button", { class: "tb-umi" + (cls ? " " + cls : ""), role: "menuitem", onclick: go(f) }, h("i", {}, icon), h("span", {}, t), k ? h("kbd", {}, k) : null);
    const items = [
      it("Aa", "Text size and colours", () => { state.display = true; render(); }),
      it("\u2699", "App settings", () => { state.prevPage = state.page; state.page = "prefs"; render(); }),
      document.documentElement.requestFullscreen ? it(env.fsOn() ? "\u2750" : "\u26F6", env.fsOn() ? "Leave full screen" : "Full screen", env.fsToggle, "", "F11") : null,
      h("hr"),
      it("\u27F3", "Get the latest version", env.updateApp),
      it("\u238B", "Sign out", env.signOut, "bad")].filter(Boolean);
    const box = h("div", { class: "tb-um", role: "menu", style: "top:" + Math.round(r.bottom / z + 6) + "px;right:" + Math.max(8, Math.round((window.innerWidth - r.right) / z)) + "px" },
      h("div", { class: "tb-umh" }, h("b", {}, who()), h("span", {}, [state.ws && state.ws.acting ? "admin (setting up)" : roleName(state.me.role), state.ws && state.ws.name].filter(Boolean).join(" · "))),
      items);
    const btns = [...box.querySelectorAll("button")];
    const onKey = e => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); const k = btns.indexOf(document.activeElement); btns[(k + (e.key === "ArrowDown" ? 1 : btns.length - 1)) % btns.length].focus(); }
      else if (e.key === "Tab") close();
    };
    const out = e => { if (!box.contains(e.target) && !btn.contains(e.target)) close(); };
    document.body.append(box); document.addEventListener("keydown", onKey, true); document.addEventListener("mousedown", out, true);
    btns[0].focus();
  }
  const roleName = r => ({ admin: "Administrator", manager: "Manager", agent: "Agent", viewer: "Viewer" })[r] || r || "";

  // FIND (Ctrl+K): type a few letters; screens and reports of the menus the person may open, and the company's customers
  // (from the database, 8 at most; a customer opens Loan reports > Loan detail on that customer). ↑ ↓ Enter, Esc closes.
  let findOpen = false;
  function openFind() {
    if (findOpen || !state.company) return; findOpen = true;
    const screens = env.findItems();
    let q = "", hits = [], cust = [], sel = 0, seq = 0, timer = null;
    const canCust = env.custOk();
    const inp = h("input", { class: "tb-fq", placeholder: "Type a screen, report or customer…", autocomplete: "off", spellcheck: "false", "aria-label": "Find" });
    const list = h("div", { class: "tb-fl", role: "listbox" });
    const box = h("div", { class: "modal leave-modal tb-find-m" }), close = () => { findOpen = false; clearTimeout(timer); document.removeEventListener("keydown", onKey, true); box.remove(); };
    const norm = s => String(s || "").toLowerCase();
    const rows = () => [...hits.map(x => ({ k: "s", x })), ...cust.map(x => ({ k: "c", x }))];
    const pick = r => { close(); if (!r) return; if (r.k === "s") env.goItem(r.x); else env.openCustomer(r.x); };
    function paint() {
      const R = rows(); sel = Math.min(sel, Math.max(0, R.length - 1));
      const line = (r, i) => h("button", { class: "tb-fi" + (i === sel ? " hi" : ""), role: "option", onmousedown: e => { e.preventDefault(); pick(r); } },
        r.k === "s" ? [h("span", {}, r.x.label), r.x.grpT ? h("small", {}, r.x.grpT) : null]
          : [h("span", {}, r.x.name), h("small", {}, ["Customer", r.x.line, r.x.area].filter(Boolean).join(" · "))]);
      const out = [];
      if (hits.length) { out.push(h("div", { class: "tb-fh" }, "Screens and reports")); hits.forEach((x, i) => out.push(line({ k: "s", x }, i))); }
      if (cust.length) { out.push(h("div", { class: "tb-fh" }, "Customers · opens Loan detail")); cust.forEach((x, i) => out.push(line({ k: "c", x }, hits.length + i))); }
      if (!out.length) out.push(h("div", { class: "tb-fe" }, q ? (canCust && q.length >= 2 ? "Nothing found yet…" : "Nothing found") : "Screens, reports" + (canCust ? " and customers" : "") + ": type a few letters"));
      list.replaceChildren(...out);
      const hi = list.querySelector(".hi"); if (hi) hi.scrollIntoView({ block: "nearest" });
    }
    function find() {
      q = inp.value.trim(); const n = norm(q);
      hits = !n ? [] : screens.filter(x => norm(x.label).includes(n) || norm(x.grpT).includes(n))
        .sort((a, b) => (norm(b.label).startsWith(n) - norm(a.label).startsWith(n))          // starts with the letters first
          || (/^Common/.test(a.grpT || "") - /^Common/.test(b.grpT || ""))                 // the company's own screens before Common
          || a.label.length - b.label.length || a.label.localeCompare(b.label)).slice(0, 8);
      sel = 0; paint();
      clearTimeout(timer); cust = [];
      if (canCust && q.length >= 2) {
        const my = ++seq;
        timer = setTimeout(async () => {
          const { data } = await sb.from("parties").select("id,name,line,area").eq("company_id", env.custCompany()).eq("active", true)
            .ilike("name", "%" + q.replace(/[%_,()]/g, " ") + "%").order("name").order("id").limit(8);
          if (my !== seq || !findOpen) return;
          cust = data || []; paint();
        }, 200);
      }
    }
    const onKey = e => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
      const R = rows();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); if (R.length) { sel = (sel + (e.key === "ArrowDown" ? 1 : R.length - 1)) % R.length; paint(); } }
      else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); pick(R[sel]); }
    };
    inp.addEventListener("input", find);
    box.onclick = e => { if (e.target === box) close(); };
    box.append(h("div", { class: "sheet tb-find-s" }, h("div", { class: "tb-fbar" }, h("span", { class: "tb-fg" }, "\uD83D\uDD0D"), inp, h("kbd", {}, "Esc")), list,
      h("div", { class: "s tb-fhint" }, "↑ ↓ choose · Enter opens · Esc closes")));
    document.body.append(box); document.addEventListener("keydown", onKey, true); paint(); inp.focus();
  }
  document.addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "k" || e.key === "K") && state.me && state.company && window.innerWidth >= 761 && !document.querySelector(".modal")) {
      e.preventDefault(); openFind(); }
  });

  function bar() {
    return h("div", { class: "top tb-a" },
      h("button", { class: "tb-logo", title: "Home: close everything and open the Dashboard with fresh figures (Alt+H · Esc)", "aria-label": "Home", onclick: env.goHome },
        h("img", { src: "icon.svg", alt: "" })),
      companyBox(),
      state.company ? h("span", { class: "tb-sep" }) : null,
      state.company ? env.topMenus() : null,
      state.company ? h("button", { class: "btn tb-new", title: "New: loan, cash entry, bank entry, collection, customer (Alt+N)", onclick: env.newMenu }, "\uFF0B New") : null,
      h("span", { class: "tb-sp" }),
      state.company ? h("button", { class: "tb-find", title: "Find a screen, report or customer (Ctrl+K)", onclick: openFind },
        h("span", {}, "\uD83D\uDD0D"), h("span", { class: "tb-ft" }, "Find a customer or screen…"), h("kbd", {}, "Ctrl K")) : null,
      bell(),
      env.calcBtn("disp-btn tb-ic"),
      env.updateReady() ? h("button", { class: "btn tb-upd", title: "A new version is ready: tap to update (asks first if something is not saved)", onclick: env.updateApp }, "\u27F3 Update") : null,
      h("button", { class: "tb-av", title: who() + " · display, settings, sign out", "aria-label": "Menu of " + who(), "aria-haspopup": "menu", onclick: e => userMenu(e.currentTarget) },
        (who()[0] || "?").toUpperCase()));
  }
  return { bar, openFind };
}
