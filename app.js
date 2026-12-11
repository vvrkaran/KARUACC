import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const $app = document.getElementById("app");
const configured = !SUPABASE_URL.startsWith("PASTE") && !SUPABASE_ANON_KEY.startsWith("PASTE");
const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

// ---------- tiny helpers (text is always inserted as text, never as HTML) ----------
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "value") e.value = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
const state = { me: null, page: "parties", ui: {}, toast: null };
const pageSize = () => (window.innerWidth < 760 ? 8 : 10);
function niceError(e) {
  const m = (e && (e.message || e.error_description)) || String(e);
  if (/row-level security|permission denied/i.test(m)) return "You do not have permission to do this.";
  if (/duplicate key/i.test(m)) return "This already exists (the code or name must be unique).";
  return m;
}
function toast(text, undo) {
  state.toast = { text, undo };
  render();
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { state.toast = null; render(); }, 6000);
}

// ---------- screens definition (master data) ----------
const NATURES = ["Asset", "Liability", "Income", "Expense", "Capital"];
const MASTERS = {
  companies: {
    title: "Companies", table: "companies", order: "name", writeRoles: ["admin", "manager"],
    title1: r => r.name, sub1: r => r.code + (r.is_common ? " · Common company" : ""),
    tags: r => [],
    fields: [
      { k: "code", label: "Code", req: true },
      { k: "name", label: "Company name", req: true },
      { k: "is_common", label: "This is the common company (loans are shared from it)", type: "check" },
    ],
  },
  ledgers: {
    title: "Ledger accounts", table: "ledger_accounts", order: "name", writeRoles: ["admin", "manager"],
    select: "*, companies(name)",
    title1: r => r.name, sub1: r => (r.companies?.name || "") + " · " + r.nature + (r.code ? " · " + r.code : ""),
    tags: r => (r.kind === "Bank" ? [["Bank", "bank"]] : []),
    searchText: r => [r.name, r.code, r.companies?.name].join(" "),
    fields: [
      { k: "company_id", label: "Company", type: "ref", ref: "companies", req: true },
      { k: "name", label: "Account name", req: true },
      { k: "code", label: "Code (optional)" },
      { k: "nature", label: "Type", type: "select", options: NATURES, def: "Asset" },
      { k: "kind", label: "Voucher list", type: "select", options: [["Normal", "Normal"], ["Bank", "Bank (appears in the voucher Bank list)"]], def: "Normal" },
    ],
  },
  parties: {
    title: "Parties", table: "parties", order: "name", writeRoles: ["admin", "manager"],
    title1: r => r.name, sub1: r => [r.code, r.phone, r.area, r.line].filter(Boolean).join(" · "),
    tags: r => [],
    searchText: r => [r.name, r.code, r.phone, r.area, r.line].join(" "),
    fields: [
      { k: "name", label: "Party name", req: true },
      { k: "code", label: "Code (optional)" },
      { k: "phone", label: "Phone" },
      { k: "area", label: "Area" },
      { k: "line", label: "Line" },
      { k: "address", label: "Address", type: "area" },
      { k: "notes", label: "Notes", type: "area" },
    ],
  },
};

// ---------- data access ----------
const cache = {};
async function loadRows(key) {
  const m = MASTERS[key];
  const { data, error } = await sb.from(m.table).select(m.select || "*").order(m.order);
  if (error) throw error;
  cache[key] = data;
  return data;
}
async function refOptions(table) {
  const { data, error } = await sb.from(table).select("id,name").eq("active", true).order("name");
  if (error) throw error;
  return data.map(x => [x.id, x.name]);
}
const canWrite = m => state.me && m.writeRoles.includes(state.me.role);

// ---------- master list page ----------
function masterPage(key) {
  const m = MASTERS[key];
  const ui = (state.ui[key] ||= { q: "", pg: 0, showInactive: false, menu: null, loading: true, error: "" });
  if (ui.loading && !ui.started) {
    ui.started = true;
    loadRows(key).then(() => { ui.loading = false; render(); }).catch(e => { ui.loading = false; ui.error = niceError(e); render(); });
  }
  const rows = (cache[key] || []).filter(r => (ui.showInactive || r.active) &&
    (!ui.q || (m.searchText ? m.searchText(r) : m.title1(r)).toLowerCase().includes(ui.q.toLowerCase())));
  const ps = pageSize(), pages = Math.max(1, Math.ceil(rows.length / ps)), pg = Math.min(ui.pg, pages - 1);
  const view = rows.slice(pg * ps, pg * ps + ps);

  return h("div", {},
    h("h2", {}, m.title),
    h("div", { class: "card" },
      h("div", { class: "row" },
        h("div", { class: "grow" }, h("input", { placeholder: "Search", value: ui.q, oninput: e => { ui.q = e.target.value; ui.pg = 0; render(); } })),
        canWrite(m) && h("button", { class: "btn", onclick: () => openForm(key, null) }, "+ Add")),
      h("label", { style: "display:flex;gap:8px;align-items:center;margin:10px 0 0" },
        h("input", { type: "checkbox", style: "width:20px;height:20px", checked: ui.showInactive, onchange: e => { ui.showInactive = e.target.checked; ui.pg = 0; render(); } }),
        "Show inactive")),
    ui.error && h("div", { class: "err" }, ui.error),
    h("div", { class: "card" },
      ui.loading ? "Loading..." : (view.length === 0 ? h("div", { class: "s" }, "Nothing here yet.") :
        view.map(r => h("div", { class: "item" },
          h("div", { class: "grow" },
            h("div", { class: "t" }, m.title1(r)),
            h("div", { class: "s" }, m.sub1(r))),
          m.tags(r).map(([t, c]) => h("span", { class: "tag " + c }, t)),
          !r.active && h("span", { class: "tag off" }, "Inactive"),
          canWrite(m) && h("div", { class: "menuwrap" },
            h("button", { class: "dots", "aria-label": "Row actions", onclick: () => { ui.menu = r.id; render(); } }, "…"),
            ui.menu === r.id && [
              h("div", { class: "backdrop", onclick: () => { ui.menu = null; render(); } }),
              h("div", { class: "menu" },
                h("button", { onclick: () => { ui.menu = null; openForm(key, r); } }, "Edit"),
                h("button", { class: r.active ? "danger" : "", onclick: () => { ui.menu = null; setActive(key, r, !r.active); } }, r.active ? "Make inactive" : "Make active"))])))),
      rows.length > ps && h("div", { class: "pager" },
        h("button", { class: "btn sec", disabled: pg === 0, onclick: () => { ui.pg = pg - 1; render(); } }, "Previous"),
        h("span", {}, `${pg * ps + 1} to ${Math.min(rows.length, pg * ps + ps)} of ${rows.length}`),
        h("button", { class: "btn sec", disabled: pg >= pages - 1, onclick: () => { ui.pg = pg + 1; render(); } }, "Next"))));
}

async function setActive(key, r, active) {
  const m = MASTERS[key];
  const { error } = await sb.from(m.table).update({ active }).eq("id", r.id);
  if (error) return toast(niceError(error));
  await loadRows(key);
  toast(active ? "Made active" : "Made inactive", async () => { await sb.from(m.table).update({ active: !active }).eq("id", r.id); await loadRows(key); state.toast = null; render(); });
}

// ---------- add / edit form (popup) ----------
async function openForm(key, row) {
  const m = MASTERS[key];
  const vals = {};
  const opts = {};
  for (const f of m.fields) {
    vals[f.k] = row ? (row[f.k] ?? "") : (f.type === "check" ? false : f.def ?? "");
    if (f.type === "ref") opts[f.k] = await refOptions(f.ref).catch(() => []);
  }
  const box = h("div", { class: "modal" });
  const close = () => box.remove();
  const msg = h("div");
  const body = h("div", { class: "sheet" }, h("h2", {}, (row ? "Edit " : "Add ") + m.title.toLowerCase().replace(/s$/, "")));
  const inputs = {};
  for (const f of m.fields) {
    let inp;
    if (f.type === "check") {
      inp = h("input", { type: "checkbox", style: "width:20px;height:20px", checked: !!vals[f.k] });
      body.append(h("label", { style: "display:flex;gap:8px;align-items:center;color:#1B2430" }, inp, f.label));
    } else {
      if (f.type === "select" || f.type === "ref") {
        const list = f.type === "ref" ? opts[f.k] : f.options.map(o => (Array.isArray(o) ? o : [o, o]));
        inp = h("select", {}, f.type === "ref" && h("option", { value: "" }, "Select..."), list.map(([v, t]) => h("option", { value: v }, t)));
        inp.value = vals[f.k];
      } else if (f.type === "area") inp = h("textarea", {}, String(vals[f.k] ?? ""));
      else inp = h("input", { value: vals[f.k] });
      body.append(h("label", {}, f.label + (f.req ? " *" : "")), inp);
    }
    inputs[f.k] = inp;
  }
  const save = h("button", { class: "btn", onclick: async () => {
    const out = {};
    for (const f of m.fields) {
      const i = inputs[f.k];
      let v = f.type === "check" ? i.checked : i.value.trim();
      if (f.req && !v) { msg.replaceChildren(h("div", { class: "err" }, `${f.label.replace(/ \*$/, "")} is required.`)); return; }
      out[f.k] = f.type === "check" ? v : (v === "" ? null : v);
    }
    save.disabled = true;
    const q = row ? sb.from(m.table).update(out).eq("id", row.id) : sb.from(m.table).insert(out);
    const { error } = await q;
    if (error) { save.disabled = false; msg.replaceChildren(h("div", { class: "err" }, niceError(error))); return; }
    close(); await loadRows(key); render();
  } }, "Save");
  body.append(msg, h("div", { class: "row", style: "margin-top:16px;justify-content:flex-end" }, h("button", { class: "btn sec", onclick: close }, "Cancel"), save));
  box.append(body);
  box.addEventListener("click", e => { if (e.target === box) close(); });
  document.body.append(box);
}

// ---------- users page (admin) ----------
function usersPage() {
  const ui = (state.ui.users ||= { rows: null, error: "" });
  if (!ui.rows && !ui.started) {
    ui.started = true;
    sb.from("app_users").select("*").order("created_at").then(({ data, error }) => { if (error) ui.error = niceError(error); ui.rows = data || []; render(); });
  }
  const upd = async (r, patch) => {
    const { error } = await sb.from("app_users").update(patch).eq("user_id", r.user_id);
    if (error) return toast(niceError(error));
    Object.assign(r, patch); render();
  };
  return h("div", {}, h("h2", {}, "Users"),
    h("div", { class: "warn" }, "New people who sign up are inactive until you approve them here and give them a role."),
    ui.error && h("div", { class: "err" }, ui.error),
    h("div", { class: "card" }, !ui.rows ? "Loading..." : ui.rows.map(r => h("div", { class: "item" },
      h("div", { class: "grow" }, h("div", { class: "t" }, r.email), h("div", { class: "s" }, r.active ? "Active" : "Waiting for approval")),
      h("select", { style: "width:130px", onchange: e => upd(r, { role: e.target.value }), value: r.role },
        ["admin", "manager", "agent", "viewer"].map(x => h("option", { value: x, selected: x === r.role }, x)))
      , h("button", { class: r.active ? "btn sec" : "btn", style: "width:110px", disabled: r.user_id === state.me.user_id,
        onclick: () => upd(r, { active: !r.active }) }, r.active ? "Deactivate" : "Approve")))),
    h("div", { class: "s", style: "font-size:13px;color:#4A5566" }, "admin: everything · manager: masters and entries · agent: collections and entries · viewer: read only"));
}

// ---------- period lock page (admin) ----------
function lockPage() {
  const ui = (state.ui.lock ||= { rows: null, comps: null, error: "" });
  if (!ui.rows && !ui.started) {
    ui.started = true;
    Promise.all([sb.from("companies").select("id,name").order("name"), sb.from("period_locks").select("*")]).then(([c, l]) => {
      ui.comps = c.data || []; ui.rows = l.data || [];
      const er = c.error || l.error; ui.error = er ? niceError(er) : ""; render();
    });
  }
  const isAdmin = state.me.role === "admin";
  const setLock = async (cid, date) => {
    const { error } = date ? await sb.from("period_locks").upsert({ company_id: cid, locked_upto: date, updated_by: state.me.user_id, updated_at: new Date().toISOString() })
                           : await sb.from("period_locks").delete().eq("company_id", cid);
    if (error) return toast(niceError(error));
    ui.started = false; ui.rows = null; render(); toast(date ? "Period locked" : "Lock removed");
  };
  return h("div", {}, h("h2", {}, "Period lock"),
    h("div", { class: "warn" }, "Entries dated on or before the lock date cannot be added, changed or deleted by anyone."),
    ui.error && h("div", { class: "err" }, ui.error),
    h("div", { class: "card" }, !ui.rows ? "Loading..." : ui.comps.map(c => {
      const cur = (ui.rows.find(x => x.company_id === c.id) || {}).locked_upto || "";
      const inp = h("input", { type: "date", value: cur, disabled: !isAdmin, style: "width:170px" });
      return h("div", { class: "item" }, h("div", { class: "grow t" }, c.name), inp,
        isAdmin && h("button", { class: "btn", onclick: () => setLock(c.id, inp.value || null) }, inp.value ? "Set lock" : "Remove lock"));
    })));
}

// ---------- login ----------
function loginPage() {
  const msg = h("div");
  const email = h("input", { type: "email", autocomplete: "username", placeholder: "you@example.com" });
  const pass = h("input", { type: "password", autocomplete: "current-password", placeholder: "Password (6+ characters)" });
  const go = async mode => {
    msg.replaceChildren();
    if (!email.value || pass.value.length < 6) return msg.replaceChildren(h("div", { class: "err" }, "Enter your email and a password of at least 6 characters."));
    const fn = mode === "in" ? sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value })
                              : sb.auth.signUp({ email: email.value.trim(), password: pass.value });
    const { data, error } = await fn;
    if (error) return msg.replaceChildren(h("div", { class: "err" }, niceError(error)));
    if (mode === "up" && !data.session) return msg.replaceChildren(h("div", { class: "ok" }, "Account created. Check your email to confirm, then sign in."));
  };
  return h("div", { class: "login" },
    h("h2", {}, "Loan & Accounts"),
    h("div", { class: "card" },
      h("label", {}, "Email"), email, h("label", {}, "Password"), pass, msg,
      h("div", { class: "row", style: "margin-top:14px" },
        h("button", { class: "btn grow", onclick: () => go("in") }, "Sign in"),
        h("button", { class: "btn sec grow", onclick: () => go("up") }, "Create account"))),
    h("div", { class: "s", style: "font-size:13px;color:#4A5566" }, "The first account created becomes the administrator."));
}

// ---------- shell ----------
const PAGES = [
  ["parties", "Parties", () => masterPage("parties")],
  ["ledgers", "Ledger accounts", () => masterPage("ledgers")],
  ["companies", "Companies", () => masterPage("companies")],
  ["lock", "Period lock", lockPage, ["admin", "manager", "agent", "viewer"]],
  ["users", "Users", usersPage, ["admin"]],
];
function render() {
  const keep = document.activeElement && document.activeElement.placeholder === "Search" ? document.activeElement.selectionStart : null;
  $app.replaceChildren(...build());
  if (keep !== null) { const s = $app.querySelector('input[placeholder="Search"]'); if (s) { s.focus(); s.setSelectionRange(keep, keep); } }
}
function build() {
  if (!configured) return [h("div", { class: "login" }, h("h2", {}, "Almost there"), h("div", { class: "warn" }, "Open web/config.js and paste your Supabase project URL and anon key, then upload the file again."))];
  if (!state.session) return [loginPage()];
  if (!state.me) return [h("p", { style: "padding:24px" }, "Loading...")];
  if (!state.me.active) return [h("div", { class: "login" }, h("h2", {}, "Waiting for approval"),
    h("div", { class: "warn" }, "Your account is created but not active yet. Ask the administrator to approve you."),
    h("button", { class: "btn sec", onclick: () => sb.auth.signOut() }, "Sign out"))];
  const pages = PAGES.filter(p => !p[3] || p[3].includes(state.me.role));
  const cur = pages.find(p => p[0] === state.page) || pages[0];
  return [
    h("div", { class: "top" }, h("h1", {}, "Loan & Accounts"), h("span", { class: "who" }, state.me.email + " · " + state.me.role),
      h("button", { class: "btn sec", style: "height:36px", onclick: () => sb.auth.signOut() }, "Sign out")),
    h("div", { class: "shell" },
      h("div", { class: "nav" }, h("div", { class: "sub" }, "Masters"),
        pages.map(p => h("button", { class: p[0] === cur[0] ? "on" : "", onclick: () => { state.page = p[0]; render(); } }, p[1]))),
      h("div", { class: "main" }, cur[2]())),
    state.toast && h("div", { class: "toast" }, state.toast.text, state.toast.undo && h("button", { onclick: state.toast.undo }, "Undo")),
  ].filter(Boolean);
}

async function loadMe() {
  const { data, error } = await sb.from("app_users").select("*").eq("user_id", state.session.user.id).maybeSingle();
  state.me = data || { user_id: state.session.user.id, email: state.session.user.email, role: "viewer", active: false };
  if (error) console.error(error);
}
async function start() {
  if (configured) {
    const { data } = await sb.auth.getSession();
    state.session = data.session;
    if (state.session) await loadMe();
    sb.auth.onAuthStateChange(async (_e, session) => {
      state.session = session; state.me = null; state.ui = {}; Object.keys(cache).forEach(k => delete cache[k]);
      if (session) await loadMe();
      render();
    });
  }
  render();
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(() => {});
}
start();
