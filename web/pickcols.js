// SEARCH BOX COLUMNS (owner: "a one time setting, Developer settings: search box - Column1, Col2, Col3; it should show all the
// available possibilities"; chose "owner, all workspaces"): every column each search / pick pop-up CAN show, the standard
// choice, and the owner's choice (platform_settings.ui_layout.pick, saved by owner_set_ui_layout, migration 105).
// A list gives each picker item a `row` with the field names below (missing = empty cell); picker.js draws the chosen columns.
import { nfLoan, nfAcc, dcWords } from "./display.js";
import { loanChips } from "./loancounts.js";   // Live / NPA / Total chips

const fD = s => { if (!s) return ""; const [y, m, d] = String(s).slice(0, 10).split("-"); return d + "/" + m + "/" + y; };
const day = s => s ? new Date(String(s).slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }) : "";
const M = n => (n == null || n === "" ? "" : nfLoan(Number(n)));
const C = n => (n == null || n === "" ? "" : String(n));
const typeOf = r => !r.frequency ? "" : r.frequency === "MONTHLY" ? "Monthly" : (d => d === 7 ? "Weekly" : d === 14 ? "Every 2 weeks" : d === 1 ? "Daily" : "Every " + d + " days")(Number(r.every_days) || (r.frequency === "WEEKLY" ? 7 : 1));

// id, heading, figure column (n), the cell, and where the figure is known (shown on the Developer settings screen)
const CUST = [
  { id: "name", t: "Customer", v: r => r.name || "" },
  { id: "name_ta", t: "Tamil name", v: r => r.name_ta || "" },
  { id: "line", t: "Line", v: r => r.line || "" },
  { id: "area", t: "Area", v: r => r.area || "" },
  { id: "phone", t: "Phone", v: r => r.phone || "" },
  { id: "address", t: "Address", v: r => r.address || "" },
  { id: "chips", t: "Loans", v: r => loanChips(r.counts) },   // Live / NPA / Total / closed (loancounts.js)
  { id: "loans", t: "Loans (number)", n: true, v: r => C(r.loans), only: "✎ Edit a loan, Loan detail" },
  { id: "running", t: "Running", n: true, v: r => r.loans == null ? "" : r.running ? String(r.running) : "–", only: "✎ Edit a loan, Loan detail" },
  { id: "balance", t: "Balance", n: true, v: r => M(r.balance), only: "Loan detail" },
];
const LOAN = [
  { id: "date", t: "Loan date", v: r => fD(r.loan_date) },
  { id: "day", t: "Day", v: r => day(r.loan_date) },
  { id: "customer", t: "Customer", v: r => r.customer || "", only: "Collections (Loan box without a customer)" },
  { id: "type", t: "Type", v: typeOf },
  { id: "amount", t: "Loan amount", n: true, v: r => M(r.loan_amount) },
  { id: "interest", t: "Interest", n: true, v: r => M(r.interest) },
  { id: "documents", t: "Documents", n: true, v: r => M(r.documents) },
  { id: "intdoc", t: "Interest + docs", n: true, v: r => r.interest == null ? "" : M(Number(r.interest) + Number(r.documents || 0)) },
  { id: "dues", t: "Dues", n: true, v: r => C(r.n_dues) },
  { id: "collected", t: "Collected", n: true, v: r => r.collected == null ? "" : Number(r.collected) ? M(r.collected) : "–" },
  { id: "balance", t: "Balance", n: true, v: r => r.balance == null ? "" : r.running === false ? "–" : M(r.balance) },
  { id: "last", t: "Last receipt", v: r => r.last === undefined ? "" : r.last ? fD(r.last) : "–" },
  { id: "status", t: "Status", v: r => r.running == null ? "" : r.running ? "Running" : "Closed" },
  { id: "narration", t: "Narration", v: r => r.narration || "" },
];
const ACCT = [
  { id: "name", t: "A/C head", v: r => r.name || "" },
  { id: "group", t: "Group", v: r => (r.account_groups && r.account_groups.name) || "" },
  { id: "nature", t: "Nature", v: r => r.nature || "" },
  { id: "book", t: "Book", v: r => r.kind === "Bank" ? "Bank book" : "" },
  // as on the list's date (Cash / Bank book: its day; Reports Ledger: the To date; else today), migration 108
  { id: "entries", t: "Entries", n: true, v: r => r.figs === undefined ? "" : r.figs === null ? "…" : r.figs.entries ? String(r.figs.entries) : "–" },
  { id: "closing", t: "Closing balance", n: true, v: r => { const f = r.figs; if (f === undefined) return ""; if (f === null) return "…";
    const c = Math.round(f.closing * 100) / 100; return !c ? "–" : nfAcc(Math.abs(c)) + " " + (c > 0 ? dcWords().dr : dcWords().cr); } },
];
const COLL = [
  { id: "name", t: "Customer", v: r => r.name || "" },
  { id: "name_ta", t: "Tamil name", v: r => r.name_ta || "" },
  { id: "line", t: "Line", v: r => r.line || "" },
  { id: "area", t: "Area", v: r => r.area || "" },
  { id: "phone", t: "Phone", v: r => r.phone || "" },
  { id: "address", t: "Address", v: r => r.address || "" },
  { id: "chips", t: "Loans", v: r => loanChips(r.counts) },
  { id: "open", t: "Open loans", n: true, v: r => r.open ? String(r.open) : "–" },
  { id: "loanamt", t: "Loan amount", n: true, v: r => M(r.loan_amount) },
  { id: "balance", t: "Balance", n: true, v: r => M(r.balance) },
];

export const PICK_KINDS = {
  cust: { label: "Customer pick", where: "Loans: the form's Customer and ✎ Edit a loan · Loan reports: Loan detail Customer · other customer boxes", cols: CUST, std: ["name", "line", "area", "phone", "chips"], added: ["chips"], what: ["customer", "customers"] },
  loan: { label: "Loan pick", where: "Loans of a customer: ✎ Edit a loan, Loan detail, the Collections Loan box", cols: LOAN, std: ["date", "type", "amount", "intdoc", "dues", "collected", "balance", "last", "status", "narration"], what: ["loan", "loans"] },
  acct: { label: "Account pick", where: "Every A/C head box: Cash / Bank book, Journals, Reports, Reconciliation, forms", cols: ACCT, std: ["name", "group", "entries", "closing"], added: ["entries", "closing"], what: ["account", "accounts"] },
  coll: { label: "Collections customer", where: "Collections entry: the Customer box (customers with an open loan)", cols: COLL, std: ["name", "line", "area", "chips", "balance"], added: ["chips"], what: ["customer", "customers"] },
};

// the columns of a kind as the owner chose them (layout = state.layout), else the standard
export function pickColIds(kind, layout) {
  const K = PICK_KINDS[kind], ids = layout && layout.pick && layout.pick[kind];
  const ok = Array.isArray(ids) ? ids.filter(id => K.cols.some(c => c.id === id)) : [];
  // columns that came later (K.added: the customers' Loans chips, the A/C heads' Entries / Closing balance): a choice saved
  // before them gets them at the end; a choice saved without them on purpose holds the marker "nonew" (Developer settings save)
  if (ok.length && K.added && !ids.includes("nonew")) for (const id of K.added) if (!ok.includes(id)) ok.push(id);
  return ok.length ? ok : K.std;
}
// pickPop columns for a list of rows (get(row) = the normalized row; default: the row itself)
export function pickCols(kind, layout, get) {
  const K = PICK_KINDS[kind], g = get || (r => r);
  return pickColIds(kind, layout).map(id => K.cols.find(c => c.id === id)).map(c => ({ t: c.t, n: !!c.n, v: r => c.v(g(r) || {}) }));
}

// ---------- Developer settings (owner only): choose and order each search box's columns ----------
import { LOAN_ICONS, loanBtnLook } from "./loanpop.js";
export function makeDevSettings({ h, sb, state, render, toast, niceError }) {
  const L = () => state.layout || {};
  function page() {
    const ui = (state.ui.devset ||= { draft: null, saving: false });
    const now = () => { const k = loanBtnLook(L()); return Object.assign(Object.fromEntries(Object.keys(PICK_KINDS).map(k => [k, pickColIds(k, L())])), { licon: k.id, lword: k.word ? "y" : "n" }); };
    const d = ui.draft || (ui.draft = now());
    const dirty = JSON.stringify(d) !== JSON.stringify(now());
    const card = k => {
      const K = PICK_KINDS[k], on = d[k], off = K.cols.filter(c => !on.includes(c.id));
      const mv = (i, s) => { const a = on.slice(), j = i + s; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; d[k] = a; render(); };
      const row = (c, i, shown) => h("div", { class: "dv-row" + (shown ? " on" : "") },
        h("label", { class: "dv-tick" }, h("input", { type: "checkbox", checked: shown, disabled: shown && on.length === 1,
          onchange: () => { d[k] = shown ? on.filter(x => x !== c.id) : on.concat(c.id); render(); } }), h("span", {}, c.t)),
        c.only ? h("span", { class: "s dv-only", title: "This figure is known only in: " + c.only }, "only " + c.only) : h("span", { class: "grow" }),
        shown ? h("span", { class: "dv-mv" }, h("button", { class: "mini", disabled: i === 0, title: "Move left", onclick: () => mv(i, -1) }, "▲"),
          h("button", { class: "mini", disabled: i === on.length - 1, title: "Move right", onclick: () => mv(i, 1) }, "▼")) : null);
      const sample = h("table", { class: "cp-t mp-t dv-eg" }, h("thead", {}, h("tr", {}, on.map(id => { const c = K.cols.find(x => x.id === id); return h("th", { class: c.n ? "n" : null }, c.t); }))));
      return h("div", { class: "card dv-card" },
        h("div", { class: "dv-h" }, h("b", {}, K.label), h("span", { class: "grow" }),
          h("button", { class: "mini", disabled: JSON.stringify(on) === JSON.stringify(K.std), onclick: () => { d[k] = K.std.slice(); render(); } }, "Standard")),
        h("div", { class: "s dv-where" }, K.where),
        h("div", { class: "dv-egw" }, sample),
        h("div", { class: "dv-list" }, on.map((id, i) => row(K.cols.find(c => c.id === id), i, true)), off.map(c => row(c, -1, false))));
    };
    // 📄 LOAN BUTTON (owner: "give me choices of this icon in settings (developer settings)"): which icon, with or without
    // the word "Loan"; every loan report / list / pop-up uses it (loanpop.js loanBtn)
    const iconCard = () => h("div", { class: "card dv-card" },
      h("div", { class: "dv-h" }, h("b", {}, "Loan detail button"), h("span", { class: "grow" }),
        h("button", { class: "mini", disabled: d.licon === "doc" && d.lword === "y", onclick: () => { d.licon = "doc"; d.lword = "y"; render(); } }, "Standard")),
      h("div", { class: "s dv-where" }, "Next to the customer's name in every loan report, the Dues list, NPA & Write-off, This week and the pop-ups: opens the Loan detail"),
      h("div", { class: "dv-ico" }, LOAN_ICONS.map(([id, ic, nm]) => h("button", { class: "dv-icb" + (d.licon === id ? " on" : ""), title: nm, "aria-pressed": d.licon === id ? "true" : "false",
        onclick: () => { d.licon = id; render(); } }, h("span", { class: "dv-ici" }, ic), h("small", {}, nm)))),
      h("div", { class: "dv-seg" }, [["y", "Icon and the word Loan"], ["n", "Icon only"]].map(([v, t]) =>
        h("button", { class: "seg" + (d.lword === v ? " on" : ""), onclick: () => { d.lword = v; render(); } }, t))),
      h("div", { class: "dv-egw s" }, "Looks like: ", h("span", {}, "Gopal Raj "), h("span", { class: "dl-ld" + (d.lword === "n" ? " dl-ico" : "") },
        h("span", { "aria-hidden": "true" }, (LOAN_ICONS.find(x => x[0] === d.licon) || LOAN_ICONS[0])[1]), d.lword === "n" ? null : " Loan")));
    const save = async () => {
      if (ui.saving) return; ui.saving = true; render();
      const lay = { ...L() }; delete lay.saved_at;
      lay.licon = d.licon; lay.lword = d.lword;
      lay.pick = Object.fromEntries(Object.entries(d).filter(([k]) => PICK_KINDS[k]).map(([k, a]) => [k, (PICK_KINDS[k].added || []).some(id => !a.includes(id)) ? a.concat("nonew") : a]));
      const { data, error } = await sb.rpc("owner_set_ui_layout", { p_layout: lay });
      ui.saving = false;
      if (error) { toast(niceError(error)); render(); return; }
      state.layout = data || {}; ui.draft = null; toast("Saved for every workspace"); render();
    };
    return h("div", { class: "dv" },
      h("div", { class: "lay-top" }, h("h2", {}, "Developer settings"), h("span", { class: "lay-only" }, "only you · applies to all workspaces"),
        h("span", { class: "grow" + (dirty ? " lay-dirty" : "") }, dirty ? "Changes not saved yet." : "Search box columns"),
        h("button", { class: "btn sec", disabled: !dirty, onclick: () => { ui.draft = null; render(); } }, "Undo changes"),
        h("button", { class: "btn", disabled: !dirty || ui.saving, onclick: save }, ui.saving ? "Saving…" : "Save")),
      h("div", { class: "dv-grid" }, Object.keys(PICK_KINDS).map(card), iconCard()),
      h("div", { class: "pg-desc" }, "Tick the columns each search box shows and set their order (▲ ▼; the first is the leftmost). Laptop and tablet only: the phone keeps its short list. Typing in a search box finds text in every column shown, and also the hidden codes / old numbers."));
  }
  return { page, refresh: () => { if (state.ui.devset) state.ui.devset.draft = null; } };
}
