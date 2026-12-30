import { dcWords, nf, nfLoan, markEl, getDisplay, odW } from "./display.js";
import { dateBox, keysButton, weekDay, WEEK_DAYS } from "./datebox.js";
import { effPM, pmText } from "./rate.js";   // effective interest per month (IRR)
import { askLeave, footButtons, WORDS, nav as leaveNav, gate, blocked } from "./leave.js";
import { grid } from "./grid.js";   // the standard table (Edit: choose the customer, then the loan)
import { pickPop } from "./popup.js";
import { dueMarks } from "./loanpop.js";   // 182 the dues look of every loan pop-up
import { pickCols } from "./pickcols.js";
import { openChequeFill, fillDown, hintFor, descKeys, nextChq } from "./chqfill.js";   // cheque numbers into the dues' Desc (Fill cheques / Alt+Q, Ctrl+D)
import { custCounts, staleCustCounts } from "./loancounts.js";   // Live / NPA / Total chips in the customer pop-ups   // the search boxes' columns (owner's Developer settings)   // ✎ Edit: the customer, then the loan, in the pick pop-up
// the "⌨ Keys" lists ([keys, what]; a row with one item is a heading)
const LOAN_KEYS = [["Moving"], ["Enter", "Next field (Loan date → Loan type → Customer → Amount → Interest → Documents → Mediator → Number of dues → Narration → Split shares (Common company) → Payout (when the company chooses it) → Save)"], ["↑", "Back to the previous field (not in a date)"],
  ["Tab / Shift+Tab", "Next / previous field"],
  ["Dates"], ["5 · 5/11 · 05112026", "Type the date (dd/mm/yyyy); t = today"], ["↑ / ↓", "In a date: one day later / earlier"], ["PgUp / PgDn", "In a date: one month later / earlier"],
  ["Choosing"], ["A–Z", "On Customer: a letter opens the list with it; ↓ and Enter choose"], ["↓ or Alt+↓", "On Loan type: the next type / open the list"],
  ["Right side"], ["F2", "Change dues (dates, amounts, add / delete) · F2 again = back to the list"], ["Alt+Q", "Fill cheques: cheque numbers into the dues' Desc"], ["Ctrl+D", "In a Desc: the cheque numbers carry on into the empty Descs below"], ["Alt+1", "Dues"], ["Alt+2 …", "Payout (company: Choose each time) · Shares · Accounting · Status of a saved loan"],
  ["Split shares window"], ["Enter", "The box below; on the last row: OK"], ["Tab", "Loan → Interest → Docs → Mediator"], ["Space", "Tick / untick the branch"], ["Alt+Q", "Equal between the ticked branches"], ["Alt+P", "The split of the last loan"], ["Esc", "Cancel"],
  ["Other loans"], ["Alt+E", "Edit: choose the customer, then the loan"], ["Save"], ["Ctrl+S or F10", "Save and stay on the loan"], ["Shift+F10", "Save & close (back to the list)"], ["Esc", "Close a list / close the form (asks if not saved)"], ["Alt+N", "New…: loan, cash / bank entry, collection, customer"], ["Alt+H", "Home: close everything"], ["F9", "Calculator (from an amount: Enter twice puts the answer there)"]];
const LIST_KEYS = [["N", "New loan"], ["Alt+E", "Edit: customer, then the loan"], ["Alt+L", "Loans from any screen"], ["Enter", "On a loan: open it"]];
// Loans: the company's loan list, and the loan entry form laid out as in the owner's design
// (web: one dense page; tablet: two panes with tabs; phone: a step-by-step wizard).
// Interest and document charges are deducted at payout; the borrower repays the loan amount in dues.
// Dues repeat every N days (week = 7, 10, 15, any number) or every month; at most 100 dues.
// Branch shares: a Common company's loan is posted in full in the Common company AND in each branch by its %
// (typed on each loan, amounts in whole rupees), so the branches share the profit or loss.
// All checks are repeated in the database (save_loan); the screen only helps to fill the form.
export function makeLoansPage(env) {
  const { h, sb, state, render, toast, niceError, years } = env;

  // ---------- helpers ----------
  // the Pr.Names typed before in this workspace (migration 128 due_pr_names), read once when a dues list with the boxes is
  // first drawn (then every 10 minutes), plus those typed on this screen; offered by the Pr.Name box (a datalist)
  let prNames = null, prAt = 0, prBusy = false;
  const loadPrNames = () => { if (prBusy || (prNames && Date.now() - prAt < 600000)) return; prBusy = true;
    sb.rpc("due_pr_names").then(({ data, error }) => { prBusy = false; prAt = Date.now();
      prNames = error ? (prNames || []) : (data || []).map(x => typeof x === "string" ? x : x.due_pr_names).filter(Boolean); render(); }); };
  const prList = () => { const f = state.ui.loans && state.ui.loans.form, typed = f && f.rowsE ? f.rowsE.map(r => (r.pr || "").trim()).filter(Boolean) : [];
    return h("datalist", { id: "ln2-prnames" }, [...new Set((prNames || []).concat(typed))].map(n => h("option", { value: n }))); };
  const pad = n => String(n).padStart(2, "0");
  const iso = d => d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate());
  const parse = s => { const [y, m, d] = String(s).split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const todayISO = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  const addMonths = (s, n) => { const [y, m, d] = s.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1));
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); t.setUTCDate(Math.min(d, last)); return iso(t); };
  const fmtD = s => (s ? parse(s).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "");
  const dayName = s => parse(s).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
  const R = n => "₹" + nf(Math.round(Number(n) || 0));
  const num = v => Math.max(0, Number(String(v == null ? "" : v).replace(/[^0-9]/g, "")) || 0);
  const canPost = () => state.me && ["admin", "manager", "agent"].includes(state.me.role);
  const canDelete = () => state.me && ["admin", "manager"].includes(state.me.role);
  const branchesOf = co => state.companies.filter(c => c.parent_id === co.id && c.company_type === "BRANCH" && c.active)
    .sort((a, b) => (a.order_no - b.order_no) || a.name.localeCompare(b.name));
  const layout = () => { const w = window.innerWidth / (window.appZoom || 1); return w < 760 ? "phone" : w < 1100 ? "tablet" : "web"; };

  // the next due date: every N days, or the same day of the next month
  const stepDate = (first, k, f) => f.mode === "month" ? addMonths(first, k) : addDays(first, k * Math.max(1, f.every));
  // dues: equal amounts (rounded), the last one takes what is left
  function gen(f) {
    const n = Math.min(f.n, 200);
    if (!n || !f.amount || !f.first) return [];
    const due = Math.round(f.amount / n), out = [];
    for (let k = 0; k < n; k++) out.push({ date: stepDate(f.first, k, f), amt: k === n - 1 ? f.amount - due * (n - 1) : due });
    return out;
  }
  // whole rupees by percentage; rupees left over go to the largest fractions so the total is exact
  function split(total, pcts) {
    const sumP = pcts.reduce((s, p) => s + p, 0);
    if (!total || !sumP) return pcts.map(() => 0);
    const exact = pcts.map(p => total * p / sumP), out = exact.map(Math.floor);
    let left = total - out.reduce((s, x) => s + x, 0);
    exact.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0 && pcts[i] > 0) { out[i]++; left--; } });
    return out;
  }
  // A PART of the loan (interest, documents, mediator) between the branches (owner: "the user wants to change the Interest /
  // Document amount / Mediator splits (on any component)"): a typed figure stays as typed; what is left goes to the other
  // branches that have a loan, in proportion to their loan amounts (whole rupees)
  function partSplit(total, loans, typed) {
    const out = loans.map((a, i) => a > 0 && typed[i] != null ? typed[i] : 0);
    const free = loans.map((a, i) => a > 0 && typed[i] == null ? a : 0);
    const left = total - out.reduce((x, y) => x + y, 0);
    if (left >= 0 && free.some(x => x > 0)) split(left, free).forEach((v, i) => { if (free[i]) out[i] = v; });
    return out;
  }
  // a saved loan: the parts that are not what the loan amounts give (kept as typed); old loans without them follow the amounts
  function savedParts(l) {
    const loans = l.shares.map(x => Math.round(x.loan_amount)), out = {};
    [["i", "interest", l.interest], ["d", "documents", l.documents], ["m", "mediator", l.mediator_amount]].forEach(([k, n, tot]) => {
      const got = l.shares.map(x => x[n] == null ? null : Math.round(x[n]));
      if (got.some(v => v == null)) return;
      const auto = split(Math.round(tot || 0), loans);
      if (got.every((v, i) => v === auto[i])) return;
      l.shares.forEach((x, i) => { (out[x.company_id] = out[x.company_id] || {})[k] = got[i]; });
    });
    return out;
  }
  // ---------- loading ----------
  async function loadStatic(ui) {
    if (ui.staticStarted) return;
    ui.staticStarted = true;
    const co = state.company;
    const [p, l, hd, md] = await Promise.all([
      sb.from("parties").select("id,name,name_ta,code,phone,address,area,line,old_id,old_code").eq("company_id", co.id).eq("active", true).order("name").order("id"),
      sb.from("ledger_accounts").select("id,name,code,kind").eq("active", true).order("name"),
      sb.from("account_heads").select("head_key,ledger_id"),
      sb.rpc("mediator_names"),
    ]);
    const er = p.error || l.error || hd.error; if (er) ui.error = niceError(er);
    ui.parties = p.data || [];
    ui.ledgers = l.data || [];
    ui.heads = Object.fromEntries((hd.data || []).map(x => [x.head_key, x.ledger_id]));
    ui.mediators = md.error ? [] : (md.data || []).map(x => typeof x === "string" ? x : x.mediator_names).filter(Boolean);
    ui.staticDone = true;
    render();
  }
  // THE LIST LOADS ONLY WHAT IS ASKED FOR (owner: "loading all existing entries is not necessary; most of the time the user wants a
  // new entry"): the last RECENT loans, or the loans of a calendar day, or what the search finds in the database (customer name /
  // area, a loan number or old DOS number, an amount); never the whole list (1,500+ loans)
  const RECENT = 30;
  async function loadList(ui) {
    ui.listStarted = true;
    const seq = (ui.listSeq = (ui.listSeq || 0) + 1), q = (ui.q || "").trim();
    let rq = sb.from("loans").select("id,loan_no,loan_date,loan_amount,frequency,every_days,n_dues,status,old_no,imported,parties" + (q && !/^\d+$/.test(q) ? "!inner" : "") + "(name,code,area,old_id)")
      .eq("company_id", state.company.id).is("parent_id", null);
    if (ui.day) rq = rq.eq("loan_date", ui.day);
    if (q && /^\d+$/.test(q)) rq = rq.or("loan_no.eq." + q + ",old_no.eq." + q + ",loan_amount.eq." + q);
    else if (q) { const w = q.replace(/[%,()]/g, " ").trim(); rq = rq.or("name.ilike.%" + w + "%,area.ilike.%" + w + "%,code.ilike." + w + ",old_id.ilike." + w, { referencedTable: "parties" }); }
    rq = rq.order("loan_date", { ascending: false }).order("loan_no", { ascending: false });
    if (!ui.day) rq = rq.limit(q ? 200 : RECENT);
    const { data, error } = await rq;
    if (seq !== ui.listSeq) return;                // a newer search is on its way
    if (error) ui.error = niceError(error); else ui.error = "";
    ui.rows = data || []; ui.rowsQ = q;
    render();
  }
  let searchT = null;
  const searchSoon = ui => { clearTimeout(searchT); searchT = setTimeout(() => loadList(ui), 300); };
  const repeatText = f => f.mode === "month" ? "Every month" : f.every === 7 ? "Every week" : f.every === 14 ? "Every 2 weeks" : f.every === 1 ? "Every day" : "Every " + f.every + " days";

  // ---------- list ----------
  function listView(ui) {
    const co = state.company;
    if (!ui.listStarted) loadList(ui);
    const rows = ui.rows || [], qNow = (ui.q || "").trim();
    return h("div", { class: layout() === "phone" ? "" : "gd-page" },
      h("div", { class: "row vb-hdrow gd-slim" }, h("h2", {}, "Loans - " + co.code), editBtn(ui), h("span", { class: "grow" }), keysButton(h, ui, render, "Loans - keys", LIST_KEYS, false)),
      ui.error && h("div", { class: "err" }, ui.error),
      h("div", { class: "row", style: "margin-bottom:12px" },
        ui.day && h("button", { class: "mini ln-day", title: "Show all loans", onclick: () => { ui.day = null; render(); } }, "Loans on " + fmtD(ui.day) + " ✕"),   // opened from a calendar day
        h("div", { class: "grow", style: "min-width:200px" }, h("input", { placeholder: "Search all loans: customer, area, amount", value: ui.q || "", "aria-label": "Search loans", "data-k": "lnq",
          oninput: e => { ui.q = e.target.value; searchSoon(ui); } })),
        canPost() && h("button", { class: "btn ln-new", title: "New loan (N)", onclick: () => openForm(ui, null) }, "+ New loan"),
        ui.focusNew && ui.rows && (ui.focusNew = false, setTimeout(() => { const b = document.querySelector(".ln-new"); if (b) b.focus(); }, 0), null)),   // after a save: Enter (or N) starts the next loan
      ui.rows && !ui.day && h("div", { class: "s", style: "margin:-4px 0 8px" }, ui.rowsQ ? rows.length + (rows.length === 1 ? " loan found" : " loans found") + (rows.length >= 200 ? " (the first 200: type more to narrow)" : "")
        : "The last " + Math.min(rows.length, RECENT) + " loans. Type in the search box to find any older loan."),
      !ui.rows || !rows.length || layout() === "phone" ? null :   // laptop / tablet: the standard table (owner: "all selections ... grid")
        grid(h, (ui.lst ||= { c: 0 }), { key: "ln-list", title: "Loans", rows, rowKey: r => r.id, freeze: 1,
          cols: [{ t: "Customer", v: r => r.parties ? r.parties.name : "?" }, { t: "Loan date", v: r => fmtD(r.loan_date) },
            { t: "Type", v: r => repeatText({ mode: r.frequency === "MONTHLY" ? "month" : "days", every: r.every_days || 1 }) }, { t: "Dues", num: true, v: r => String(r.n_dues) },
            { t: "Loan amount", num: true, v: r => R(r.loan_amount), val: r => Number(r.loan_amount) }],
          onRow: r => openForm(ui, r.id), rowDt: "open the loan", help: "↑ ↓ choose · type to find in the column · Enter = open the loan" }),
      (!ui.rows || !rows.length || layout() === "phone") && h("div", { class: "card" },
        !ui.rows ? "Loading..." : rows.length === 0 ? h("div", { class: "s" }, qNow ? "No loan matches the search." : "No loans yet.") :
        rows.map(r => h("button", { class: "item ln-item", onclick: () => openForm(ui, r.id) },
          h("span", { class: "grow" }, h("span", { class: "t" }, r.parties ? r.parties.name : "?"),
            h("span", { class: "s", style: "display:block" }, fmtD(r.loan_date) + " · " + r.n_dues + " dues · " + repeatText({ mode: r.frequency === "MONTHLY" ? "month" : "days", every: r.every_days || 1 }).toLowerCase() + (r.parties && r.parties.area ? " · " + r.parties.area : ""))),
          h("b", { class: "am" }, R(r.loan_amount))))));
  }

  // ---------- form state ----------
  async function openForm(ui, id, info) {
    ui.error = "";
    if (!id) { ui.form = blankForm(); ui.mode = "form"; render(); return; }
    ui.mode = "form"; ui.form = null; render();
    const { data, error } = await sb.rpc("get_loan", { p_id: id });
    if (error) { ui.mode = "list"; ui.error = niceError(error); render(); return; }
    ui.form = fromSaved(data);
    const row = info || (ui.rows || []).find(r => r.id === id);    // imported from the old DOS program (migration 049): may be changed (migration 052)
    if (row && row.imported) Object.assign(ui.form, { imported: true, oldNo: row.old_no });
    render();
  }
  // ---------- EDIT: customer first, then the customer's loans, then the loan form (owner: "like Collection entry: first the
  // customer (with the number of loans), then all his loans with detailed columns to select, then the loan edit screen") ----------
  async function editFlow(ui) {
    if (ui.mode === "form" && ui.form && ui.form.dirty && !confirm("This loan has changes that are not saved. Leave them and open another loan?")) return;
    const { data, error } = await sb.from("loans").select("party_id,loan_no,old_no,status,parties(name,code,phone,area,line,old_id,old_code)")
      .eq("company_id", state.company.id).is("parent_id", null).order("party_id").order("loan_no");
    if (error) return toast(niceError(error));
    const by = new Map();
    for (const r of data || []) { if (!by.has(r.party_id)) by.set(r.party_id, []); by.get(r.party_id).push(r); }
    if (!by.size) return toast("No loans yet in this company");
    const items = [...by.entries()].map(([pid, rs]) => { const p = rs[0].parties || {}, run = rs.filter(x => x.status === "ACTIVE").length;
      return { id: pid, name: p.name || "?", code: "", find: [p.code, p.old_id, p.old_code, ...rs.map(x => x.loan_no), ...rs.map(x => x.old_no)].filter(Boolean).join(" "),
        sub: [rs.length + (rs.length === 1 ? " loan" : " loans") + (run ? " · " + run + " running" : " · all closed"), p.line, p.area].filter(Boolean).join(" · ") }; })
      .sort((a, b) => a.name.localeCompare(b.name));
    // TABLE SELECTION (owner: "all selections should follow the same table format, grid with the necessary columns; Edit
    // pressed should show the table selection screen"): laptop / tablet = the standard grid on the page; phone = the pick list
    if (layout() === "phone") return env.picker.openPicker({ title: "Change a loan: choose the customer", items, onPick: pid => { if (pid) customerLoans(ui, pid, (items.find(x => x.id === pid) || {}).name); } });
    // laptop / tablet: the PICK POP-UP (owner: "once Enter or a click, close the pop-up and load the details into the entry form; the same for all edits")
    const custRows = [...by.entries()].map(([pid, rs]) => { const p = rs[0].parties || {}, it = items.find(x => x.id === pid) || {};
      return { id: pid, name: p.name || "?", n: rs.length, run: rs.filter(x => x.status === "ACTIVE").length, line: p.line || "", area: p.area || "", phone: p.phone || "", find: it.find || "" }; })
      .sort((a, b) => a.name.localeCompare(b.name));
    let ePop = null; const ecm = () => custCounts(sb, state.company);
    custCounts(sb, state.company, () => ePop && ePop.redraw());   // told ONCE when the counts arrive (never per row)
    return ePop = pickPop(h, { title: "Edit a loan - " + state.company.code + ": choose the customer", what: ["customer", "customers"], rows: custRows,
      placeholder: "Search customers (a loan number too) · ↑ ↓ choose · Enter = the customer's loans",
      cols: pickCols("cust", state.layout, r => { const m = ecm(); return { ...r, loans: r.n, running: r.run, counts: m ? (m.get(r.id) || { total: 0, live: 0, npa: 0, closed: 0 }) : null }; }),
      find: r => [r.name, r.find, r.line, r.area, r.phone].join(" "), rowCls: r => (r.run ? "" : "done"),
      onPick: r => customerLoans(ui, r.id, r.name) });
    ui.pick = { cust: [...by.entries()].map(([pid, rs]) => { const p = rs[0].parties || {}, it = items.find(x => x.id === pid) || {};
      return { id: pid, name: p.name || "?", n: rs.length, run: rs.filter(x => x.status === "ACTIVE").length, line: p.line || "", area: p.area || "", phone: p.phone || "", find: it.find || "" }; })
      .sort((a, b) => a.name.localeCompare(b.name)), loans: null, st: { c: 0 } };
    ui.mode = "pick"; ui.form = null; render();
  }
  function pickView(ui) {
    const P = ui.pick, co = state.company;
    const head = (t, back) => h("div", { class: "row vb-hdrow gd-slim" }, h("h2", {}, t), back || null,
      canPost() && h("button", { class: "ln2-crumb", title: "A new loan (N)", onclick: () => openForm(ui, null) }, "+ New loan"), h("span", { class: "grow" }));
    if (!P.loans) return h("div", { class: "gd-page" }, head("Edit a loan - " + co.code + ": choose the customer"),
      grid(h, P.st, { key: "ln-pick", title: "Customers with loans", rows: P.cust, rowKey: r => r.id, freeze: 1,
        cols: [{ t: "Customer", v: r => r.name, txt: r => r.name + " " + r.find },
          { t: "Loans", num: true, v: r => String(r.n) }, { t: "Running", num: true, v: r => r.run ? String(r.run) : "–", val: r => r.run },
          { t: "Line", v: r => r.line }, { t: "Area", v: r => r.area }, { t: "Phone", v: r => r.phone }],
        onRow: r => customerLoans(ui, r.id, r.name), rowDt: "the customer's loans", rowCls: r => r.run ? "" : "off",
        help: "↑ ↓ choose · type to find in the column (a loan number in Customer too) · Enter = the customer's loans (one loan opens at once)" }));
    const L = P.loans, typeOf = l => l.frequency === "MONTHLY" ? "Monthly" : repeatText({ mode: "days", every: l.every_days || (l.frequency === "WEEKLY" ? 7 : 1) });
    return h("div", { class: "gd-page" }, head("Loans of " + L.name, h("button", { class: "back-btn", onclick: () => { P.loans = null; render(); } }, "‹ Another customer")),
      grid(h, L.st, { key: "ln-pickl", title: L.name + " · " + L.rows.length + " loans", rows: L.rows, rowKey: l => l.id, freeze: 1,
        cols: [{ t: "Loan date", v: l => dayName(l.loan_date) + ", " + fmtD(l.loan_date) }, { t: "Type", v: l => typeOf(l) },
          { t: "Loan amount", num: true, v: l => R(l.loan_amount), val: l => Number(l.loan_amount) },
          { t: "Interest + docs", num: true, v: l => R(Number(l.interest) + Number(l.documents)) }, { t: "Dues", num: true, v: l => String(l.n_dues) },
          { t: "Collected", num: true, v: l => L.got[l.id] ? R(L.got[l.id]) : "–", val: l => L.got[l.id] || 0 },
          { t: "Balance", num: true, v: l => l.status === "ACTIVE" ? R(Number(l.loan_amount) - (L.got[l.id] || 0)) : "–" },
          { t: "Last receipt", v: l => L.last[l.id] ? fmtD(L.last[l.id]) : "–" },
          { t: "Status", v: l => h("span", { class: "le-tag" + (l.status === "ACTIVE" ? " run" : "") }, l.status === "ACTIVE" ? "Running" : "Closed"), txt: l => l.status === "ACTIVE" ? "Running" : "Closed" },
          { t: "Narration", v: l => l.narration || "" }],
        onRow: l => openForm(ui, l.id, l), rowDt: "open the loan", rowCls: l => l.status === "ACTIVE" ? "" : "off",
        help: "↑ ↓ choose · Enter = open the loan · running loans first, then the newest" }));
  }
  async function customerLoans(ui, pid, name) {
    const { data, error } = await sb.from("loans").select("id,loan_no,loan_date,loan_amount,interest,documents,frequency,every_days,n_dues,status,imported,old_no,narration")
      .eq("company_id", state.company.id).eq("party_id", pid).is("parent_id", null).order("loan_date", { ascending: false });
    if (error) return toast(niceError(error));
    const loans = data || [];
    if (loans.length === 1) return openForm(ui, loans[0].id, loans[0]);
    const ids = loans.map(l => l.id), got = {}, last = {};
    if (ids.length) {
      const c = await sb.from("collections").select("loan_id,amount,coll_date").in("loan_id", ids);
      for (const x of c.data || []) { got[x.loan_id] = (got[x.loan_id] || 0) + Number(x.amount); if (!last[x.loan_id] || x.coll_date > last[x.loan_id]) last[x.loan_id] = x.coll_date; }
    }
    // running loans first, then the newest
    loans.sort((a, b) => (b.status === "ACTIVE") - (a.status === "ACTIVE") || String(b.loan_date).localeCompare(String(a.loan_date)));
    if (layout() !== "phone") {   // the loans of the customer in the same pick pop-up; a pick opens the loan in the form
      const typeOf = l => l.frequency === "MONTHLY" ? "Monthly" : repeatText({ mode: "days", every: l.every_days || (l.frequency === "WEEKLY" ? 7 : 1) });
      return pickPop(h, { title: "Loans of " + (name || "the customer") + " · " + loans.length, what: ["loan", "loans"], rows: loans,
        placeholder: "Search the loans · ↑ ↓ choose · Enter = open the loan", back: ["‹ Another customer", () => editFlow(ui)],
        cols: pickCols("loan", state.layout, l => ({ ...l, collected: got[l.id] || 0, balance: Number(l.loan_amount) - (got[l.id] || 0), last: last[l.id] || null, running: l.status === "ACTIVE" })),
        find: l => [fmtD(l.loan_date), l.loan_amount, l.loan_no, l.old_no, l.narration, l.status === "ACTIVE" ? "running" : "closed"].join(" "),
        rowCls: l => (l.status === "ACTIVE" ? "" : "done"), onPick: l => openForm(ui, l.id, l) });
    }
    if (ui.mode === "pick" && ui.pick) { ui.pick.loans = { name: name || "the customer", rows: loans, got, last, st: { c: 0 } }; render(); return; }   // the table on the page
    const typeOf = l => l.frequency === "MONTHLY" ? "Monthly" : repeatText({ mode: "days", every: l.every_days || (l.frequency === "WEEKLY" ? 7 : 1) });
    const box = h("div", { class: "modal" }), done = () => { document.removeEventListener("keydown", onKey, true); box.remove(); };
    const cell = (t, cls) => h("span", { class: cls || "" }, t);
    const rows = loans.map(l => { const col = got[l.id] || 0, bal = Number(l.loan_amount) - col, run = l.status === "ACTIVE";
      return h("button", { class: "le-row" + (run ? "" : " closed"), onclick: () => { done(); openForm(ui, l.id, l); } },
        cell(dayName(l.loan_date) + ", " + fmtD(l.loan_date), "l"), cell(R(l.loan_amount)), cell(R(Number(l.interest) + Number(l.documents)), "ph-x"),
        cell(l.n_dues + " · " + typeOf(l).toLowerCase(), "l ph-x"), cell(col ? R(col) : "–", "ph-x"), cell(run ? R(bal) : "–"),
        cell(last[l.id] ? fmtD(last[l.id]) : "–", "ph-x"), cell(h("span", { class: "le-tag" + (run ? " run" : "") }, run ? "Running" : "Closed"), "l"),
        cell(l.narration || "", "l ph-x")); });
    const onKey = e => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(); return; }
      const k = rows.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); rows[(k + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length].focus(); }
    };
    box.onclick = e => { if (e.target === box) done(); };
    box.append(h("div", { class: "sheet le-sheet" },
      h("div", { class: "row" }, h("h2", { class: "grow" }, "Loans of " + (name || "the customer") + " · " + loans.length),
        h("button", { class: "back-btn", onclick: () => { done(); editFlow(ui); } }, "‹ Another customer")),
      h("div", { class: "le-grid" },
        h("div", { class: "le-r le-h" }, ["Loan date", "Loan amount", "Interest + docs", "Dues", "Collected", "Balance", "Last receipt", "Status", "Narration"]
          .map((t, i) => h("span", { class: ([0, 3, 7, 8].includes(i) ? "l" : "") + ([2, 3, 4, 6, 8].includes(i) ? " ph-x" : "") }, t))),
        rows),
      h("div", { class: "s" }, "Tap a loan to open it · ↑ ↓ and Enter · Esc closes")));
    document.body.append(box); document.addEventListener("keydown", onKey, true);
    if (rows[0]) rows[0].focus();
  }
  // a small link where "‹ Loans" was (owner: "use Edit instead of Loans, small font is enough; remove the big Edit box")
  // NO EDIT LINK ON LAPTOP / TABLET (owner: "remove the Edit hyperlink, as we have the Entries > Edit menus ... lastly for
  // loans"): there the button is hidden and Entries > Edit (rail.js goMode) / Alt+E press it; the phone (no such menu) shows it
  const editBtn = ui => { const wide = layout() !== "phone";
    return h("button", { class: "ln2-crumb ln-edit" + (wide ? " btn sec mini" : ""), title: "Change a saved loan: choose the customer, then the loan (Alt+E)", onclick: () => editFlow(ui) }, "\u270E Edit"); };

  function blankForm() {
    const date = todayISO();
    return { id: null, version: 0, loanNo: null, party: "", date, eff: null, first: addDays(date, 7), firstTouched: false, mode: "days", every: 7,
      amount: 0, interest: 0, documents: 0, n: 0, edited: false, rowsE: [], payEdited: false, pays: [], pcts: {}, shMode: "amt", shAmts: {}, shParts: {}, narration: "", medName: "", medAmt: 0,
      step: 0, tab: "dues", pg: 0, menu: "", sched: false, saving: false, err: "", dirty: false };
  }
  const fromSaved = l => ({ ...blankForm(), id: l.id, version: l.version, loanNo: l.loan_no, party: l.party_id, date: l.loan_date, eff: l.eff_date && l.eff_date !== l.loan_date ? l.eff_date : null,
    // an imported loan may lack the first due / number of dues: take them from its dues, so Regenerate works
    first: l.first_due || (l.dues[0] && l.dues[0].due_date) || null, firstTouched: true, mode: l.frequency === "MONTHLY" ? "month" : "days", every: l.every_days || 7,
    amount: Math.round(l.loan_amount), interest: Math.round(l.interest), documents: Math.round(l.documents), n: l.n_dues || l.dues.length,
    edited: true, rowsE: l.dues.map(d => ({ date: d.due_date, amt: Math.round(d.amount), desc: d.descr || "", pr: d.pr_name || "" })),
    payEdited: l.payouts.length > 0, pays: l.payouts.map(p => ({ ledger: p.ledger_id, amt: Math.round(p.amount), ref: p.ref || "" })),
    pcts: Object.fromEntries(l.shares.map(s => [s.company_id, Number(s.pct)])), narration: l.narration || "",
    // the saved branch AMOUNTS are what counts (owner: old loans split by amount, e.g. 50,000 / 25,000 = 66.67% / 33.33% would
    // come back as 50,003 / 24,997 from the %): when the amounts are not what the % gives, the loan opens split by Amount
    shAmts: Object.fromEntries(l.shares.map(s => [s.company_id, Math.round(s.loan_amount)])),
    // SPLIT BY AMOUNT ONLY (owner: "no need % split, just the loan amount is enough"): every loan, old ones too, opens with
    // each branch's loan amount; the % is worked out from them for the database
    shMode: "amt", shParts: savedParts(l),
    medName: l.mediator_name || "", medAmt: Math.round(l.mediator_amount || 0) });

  // re-draw after a change; the field the user moved to keeps the focus
  const redraw = () => setTimeout(() => {
    const a = document.activeElement, k = a && a.dataset ? a.dataset.k || a.dataset.dk : null;
    render();
    if (k) { const e = document.querySelector('[data-k="' + k + '"], .dtb-in[data-dk="' + k + '"]'); if (e) e.focus(); }
  }, 0);

  // ---------- the form ----------
  function formView(ui) {
    const co = state.company, f = ui.form, post = canPost(), L = layout();   // imported loans can be changed too (migration 052)
    const set = patch => { Object.assign(f, patch, { dirty: true, err: "" }); redraw(); };
    const branches = branchesOf(co);
    const cashId = ui.heads.cash;
    const ledgerName = id => (ui.ledgers.find(l => l.id === id) || {}).name || "";
    const payItems = [cashId && { id: cashId, name: ledgerName(cashId) || "Cash", code: "", sub: "Cash" },
      ...env.picker.ledgerItems(ui.ledgers.filter(l => l.kind === "Bank")).map(b => ({ ...b, sub: "Bank" }))].filter(Boolean);
    payItems.add = { kind: "ledger", src: ui.ledgers, need: env.picker.bankNeed, toItem: l => ({ id: l.id, name: l.name, code: "", sub: l.kind === "Bank" ? "Bank" : (l.account_groups && l.account_groups.name) || "" }) };   // "+ Add new account" (a new bank: its group must be a Bank book group)

    // ----- derived numbers -----
    const net = f.amount - f.interest - f.documents;
    const rows0 = f.edited ? f.rowsE : gen(f);
    const cnt = rows0.length, total = rows0.reduce((a, r) => a + r.amt, 0), diff = f.amount - total;
    // CLOSING DATE (owner, 29/12/2026: "in the loan entry, wherever you find space, show the loan closing date") = the last due's date
    const closeD = rows0.reduce((m, r) => r.date && r.date > m ? r.date : m, "");
    const pays0 = f.payEdited ? f.pays : [{ ledger: cashId || "", amt: Math.max(0, net), ref: "" }];
    const payTotal = pays0.reduce((a, r) => a + r.amt, 0), payDiff = net - payTotal;
    // branch shares: by % (the amounts follow) or by AMOUNT (the % follows, 2 decimals, the last branch takes the rest so they total 100);
    // interest, documents, mediator and every due are split in proportion (by weight wts); collections follow the branch loan amounts
    const byAmt = f.shMode === "amt";
    const amtList = branches.map(b => Math.max(0, Math.round(Number(f.shAmts[b.id]) || 0))), sumA = amtList.reduce((a, b) => a + b, 0);
    const pctList = !byAmt ? branches.map(b => Number(f.pcts[b.id]) || 0) : (() => {
      const last = amtList.reduce((k, a, i) => a > 0 ? i : k, -1); let used = 0;
      return amtList.map((a, i) => { if (a <= 0 || !sumA) return 0; if (i === last) return Math.round((100 - used) * 100) / 100;
        const p = Math.max(0.01, Math.round(a / sumA * 10000) / 100); used += p; return p; }); })();
    const sumP = Math.round(pctList.reduce((a, b) => a + b, 0) * 100) / 100;
    const wts = byAmt ? amtList : pctList;
    const shP = f.shParts || {}, tOf = k => branches.map(b => shP[b.id] && shP[b.id][k] != null ? shP[b.id][k] : null);
    const shA = byAmt ? amtList : split(f.amount, pctList);
    const shI = partSplit(f.interest, shA, tOf("i")), shD = partSplit(f.documents, shA, tOf("d")), shM = partSplit(f.medAmt, shA, tOf("m"));
    const sumOf = xs => xs.reduce((a, b) => a + b, 0);
    // the parts must add up too, and each branch's interest + documents stay below its loan amount (as the database checks)
    const partBad = !branches.length || !(byAmt ? sumA === f.amount && sumA > 0 : sumP === 100) ? "" :
      sumOf(shI) !== f.interest ? "Interest split " + (sumOf(shI) < f.interest ? R(f.interest - sumOf(shI)) + " left" : R(sumOf(shI) - f.interest) + " too much") :
      sumOf(shD) !== f.documents ? "Documents split " + (sumOf(shD) < f.documents ? R(f.documents - sumOf(shD)) + " left" : R(sumOf(shD) - f.documents) + " too much") :
      sumOf(shM) !== f.medAmt ? "Mediator split " + (sumOf(shM) < f.medAmt ? R(f.medAmt - sumOf(shM)) + " left" : R(sumOf(shM) - f.medAmt) + " too much") :
      (k => k >= 0 ? branches[k].code + ": interest + documents must be below its loan" : "")(shA.findIndex((a, i) => a > 0 && a - shI[i] - shD[i] <= 0));
    const okShare = !branches.length || (byAmt ? sumA === f.amount && sumA > 0 : sumP === 100) && !partBad;
    // EFFECTIVE DATE (owner: "loans also have an effective date like Collections: the loan date is raised on Monday; the
    // same 6-day rule; dues generated from the effective date"; migration 135): the day the money was given, from the loan
    // date to Settings > Collections > Collected on days after it (never before); f.eff null = the loan date. The dues
    // start from it, the rate counts from it; the accounts post on the loan date.
    const effGap = Number(getDisplay().collgap) || 0, base = f.eff || f.date, showEff = effGap > 0 || !!f.eff;
    const effBad = !!f.eff && (f.eff < f.date || f.eff > addDays(f.date, effGap));
    const effText = pmText(effPM(net, base, rows0));
    const yc = years.check(co, f.date);
    // an EDIT dated before the current financial year is saved with no accounts posting (owner; save_loan_edit, migration 052)
    const curY = years.currentYear(co.id), oldYear = !!(f.id && curY && f.date < curY.start_date);
    const badDue = rows0.some((r, i) => !r.date || !r.amt || r.date < base || (i && r.date < rows0[i - 1].date));
    const badPay = pays0.some(p => !p.ledger || !p.amt);
    const problem = !f.party ? "Choose the customer" : !f.amount ? "Enter the loan amount" : net <= 0 ? "Interest + documents too high" :
      !cnt ? "Enter the number of dues" : cnt > 100 ? "Too many dues" : diff !== 0 ? "Dues do not match loan" : effBad ? (effGap ? "Effective date: " + fmtD(f.date) + " to " + fmtD(addDays(f.date, effGap)) : "Effective date must be the loan date") : badDue ? "Check the due dates" :
      !okShare ? "Shares not matching" : badPay ? "Choose the payout account" : payDiff !== 0 ? "Payout does not match net" : yc.msg && !oldYear ? "Date outside the year" : "";
    const bad = !!problem;
    // why Save cannot save (leave.js gate: Save stays active; pressed, it shows this and the cursor goes to the place)
    const whyGo = /customer/.test(problem) ? () => { const x = document.querySelector('.main [data-k="party"]'); if (x) x.focus(); } : null;
    const why = () => !post ? [] : bad ? [{ t: problem, go: whyGo }] : [];
    const dueHead = cnt + " dues · total " + R(total);
    // LOAN PAYOUT (owner; company setting `loan_payout`, migration 120): Full Cash = no Payout / Accounting step; a loan
    // already paid otherwise (a bank line) still shows them
    const fullCash = pays0.length === 1 && pays0[0].ledger === cashId;
    const payChoose = co.loan_payout === "choose" || (f.payEdited && !fullCash);
    const wideL = L !== "phone";
    const dmy = d => d ? d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(0, 4) : "";

    // ----- small builders -----
    const lbl = (text, input, cls) => h("label", { class: "ln2-lbl " + (cls || "") }, text, input);
    const numIn = (k, v, onv, attrs) => h("input", { "data-k": k, inputmode: "numeric", value: v ? String(v) : "", disabled: !post, onchange: e => onv(num(e.target.value)), ...(attrs || {}) });
    const status = (ok, text) => h("div", { class: "ln2-st " + (ok ? "ok" : "bad") }, text);
    const rowMenu = (key, onAdd, onDel) => h("span", { class: "menuwrap" },
      h("button", { class: "ln2-dots", "aria-label": "Row actions", disabled: !post, onclick: () => set({ menu: f.menu === key ? "" : key }) }, "…"),
      f.menu === key && [h("div", { class: "backdrop", onclick: () => set({ menu: "" }) }),
        h("div", { class: "menu" }, h("button", { style: "color:var(--accent);font-weight:600", onclick: onAdd }, "Add row below"),
          h("button", { class: "danger", style: "font-weight:600", onclick: onDel }, "Delete"))]);

    // party
    const party = ui.parties.find(p => p.id === f.party);
    const partyMeta = p => [p.line, p.area].filter(Boolean).join(" · ");
    // CUSTOMER POP-UP (owner: "Loans -> Customer selection -> search box -> make it the same as Edit (popup)"): laptop / tablet
    // = the pick pop-up of ✎ Edit (Customer / Line / Area / Phone, search, ↑ ↓ Enter; the value chosen now is marked; a
    // letter typed on the Customer box starts the search with it; "+ Add new customer" in its title line); phone = the list
    let pPop = null; const pcm = () => custCounts(sb, co);
    const openParty = query => layout() === "phone" ? openPartyList(query) : (custCounts(sb, co, () => pPop && pPop.redraw()), pPop = pickPop(h, { title: "Choose the customer - " + co.code, what: ["customer", "customers"],
      rows: ui.parties || [], query, start: r => r.id === f.party,
      placeholder: "Search customers (name, line, area, phone) · ↑ ↓ choose · Enter = take it",
      cols: pickCols("cust", state.layout, r => { const m = pcm(); return { ...r, counts: m ? (m.get(r.id) || { total: 0, live: 0, npa: 0, closed: 0 }) : null }; }),
      find: r => [r.name, r.name_ta, r.line, r.area, r.phone, r.code, r.old_id, r.old_code].filter(Boolean).join(" "),
      rowCls: r => (r.id === f.party ? "cur" : null),
      extra: close => { const a = env.picker.getAdder("party"); return a && h("button", { class: "btn pk-add", onclick: async () => {
        close(); const row = await a.add({});
        if (!row) { openParty(); return; }                             // cancelled: the pop-up again
        if (!ui.parties.some(p => p.id === row.id)) ui.parties.push(row);
        set({ party: row.id }); setTimeout(() => goNext("party"), 0); } }, "+ Add new " + a.label); },
      onClose: () => setTimeout(() => { const b = document.querySelector('[data-k="party"]'); if (b && (!document.activeElement || document.activeElement === document.body)) b.focus(); }, 0),
      onPick: r => { set({ party: r.id }); setTimeout(() => goNext("party"), 0); } }));   // chosen: on to the Loan amount
    const openPartyList = query => env.picker.openPicker({ title: "Select customer", items: env.picker.partyItems(ui.parties), value: f.party, query,
        onClose: () => setTimeout(() => { const b = document.querySelector('[data-k="party"]'); if (b && (!document.activeElement || document.activeElement === document.body)) b.focus(); }, 0),
        onPick: id => { set({ party: id }); setTimeout(() => goNext("party"), 0); } });   // chosen: on to the Loan amount
    const partyBtn = () => h("button", { class: "ln2-party", "data-k": "party", disabled: !post, onclick: () => openParty(),
        onkeydown: e => { if (e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); openParty(e.key); } } },
      h("span", { class: "grow" }, party ? [h("b", {}, party.name), partyMeta(party) ? h("span", { class: "s" }, " · " + partyMeta(party)) : null] : h("span", { class: "s" }, "Choose the customer")),
      h("span", { class: "ln2-link" }, party ? "Change" : "Search"));

    // RUNNING LOAN WARNING (owner: "a loan to the same party with a running loan again – no indicator"): once the customer is
    // chosen, their RUNNING loans (this loan left out) are read once per customer; an orange line under the Customer box
    // names them ("Running loan: 07 Dec 2026 · 15,00,000"). Only a warning: a second loan is allowed.
    const runNote = () => {
      if (!f.party) return null;
      const rk = f.party + "|" + (f.id || "");
      if (!ui.runL || ui.runL.k !== rk) {
        ui.runL = { k: rk, rows: null };
        sb.from("loans").select("id,loan_date,loan_amount").eq("company_id", co.id).eq("party_id", f.party).is("parent_id", null).eq("status", "ACTIVE")
          .order("loan_date", { ascending: false }).then(({ data }) => { if (ui.runL && ui.runL.k === rk) { ui.runL.rows = (data || []).filter(r => r.id !== f.id); if (ui.runL.rows.length) render(); } });
      }
      const L = ui.runL.rows || []; if (!L.length) return null;
      return h("div", { class: "ln2-run", role: "status", title: "This customer already has " + L.length + " running loan" + (L.length > 1 ? "s" : "") + ". A new loan is allowed: check it is not entered twice." },
        "⚠ Running loan" + (L.length > 1 ? "s (" + L.length + ")" : "") + ": " + L.slice(0, 2).map(r => fmtD(r.loan_date) + " · " + nfLoan(r.loan_amount)).join(", ") + (L.length > 2 ? " …" : ""));
    };

    const wkNote = () => { if (!f.date || f.id) return null;
      const d = WEEK_DAYS[new Date(f.date + "T00:00:00Z").getUTCDay()], w = weekDay();
      return d === w ? null : h("div", { class: "span2 ln2-run ln2-wk", role: "status", title: "Companies > Week start day is " + w + ". A loan on another day is allowed." },
        "\u26A0 " + d + " · the company week starts " + w); };
    // repeat
    const setRepeat = patch => { const g = { ...f, ...patch }; set({ ...patch, edited: false, first: f.firstTouched ? f.first : (g.mode === "month" ? addMonths(base, 1) : addDays(base, g.every)) }); };
    // Loan type: Weekly / 10 days / Every 2 weeks (owner, 28/12/2026: "add Every 2 weeks option for 14d loans") / 15 days / Monthly, or every N days (1-365)
    const typeVal = f.mode === "month" ? "month" : !f.otherDays && [7, 10, 14, 15].includes(f.every) ? "d" + f.every : "other";
    const typeSel = () => h("select", { "data-k": "type", disabled: !post, onchange: e => {
        const v = e.target.value;
        if (v === "month") setRepeat({ mode: "month", otherDays: false });
        else if (v === "other") setRepeat({ mode: "days", every: f.mode === "days" ? f.every : 30, otherDays: true });
        else setRepeat({ mode: "days", every: Number(v.slice(1)), otherDays: false });
      } },
      [["d7", "Weekly"], ["d10", "Every 10 days"], ["d14", "Every 2 weeks"], ["d15", "Every 15 days"], ["month", "Monthly"], ["other", "Custom"]]
        .map(([v, t]) => h("option", { value: v, selected: v === typeVal }, t)));
    const typeIn = () => h("div", { class: "row", style: "gap:6px;flex-wrap:nowrap;margin-top:4px" }, typeSel(),
      typeVal === "other" && everyIn(), typeVal === "other" && h("span", { class: "s" }, "days"));
    const everyIn = () => h("input", { "data-k": "every", class: "ln2-every", inputmode: "numeric", "aria-label": "Days between dues", disabled: !post,
      value: f.mode === "days" ? String(f.every) : "", onchange: e => setRepeat({ mode: "days", every: Math.min(365, Math.max(1, num(e.target.value))) }) });
    const dateIn = () => dateBox(h, { key: "date", value: f.date, disabled: !post, label: "Loan date", onEnter: () => goNext("date"), onChange: d =>
      { const e = f.eff && f.eff > d && f.eff <= addDays(d, effGap) ? f.eff : null, b = e || d;   // an effective date out of the new range goes back to the loan date
        set({ date: d, eff: e, first: f.firstTouched ? f.first : (f.mode === "month" ? addMonths(b, 1) : addDays(b, f.every)) }); } });
    // a changed EFFECTIVE DATE moves every due by the same number of days (a new loan: the first due follows it)
    const effIn = () => dateBox(h, { key: "eff", value: base, disabled: !post, label: "Effective date", onEnter: () => goNext("eff"), onChange: d => {
      // EFFECTIVE DATE RULE AT ONCE (owner: "Eff Date validation rule": 14/12 was taken for a loan of 27/12 and the dues
      // moved before the loan): a date before the loan date or more than the Collected-on days after it is refused here,
      // the box goes back to what it was and the message says the allowed dates (the database refuses it too)
      if (d < f.date || d > addDays(f.date, effGap)) {
        toast("Effective date " + fmtD(d) + " not allowed: " + (effGap ? "from " + fmtD(f.date) + " to " + fmtD(addDays(f.date, effGap)) + " (the loan date + " + effGap + " days)" : "it must be the loan date"));
        render(); return; }
      const dd = Math.round((Date.parse(d) - Date.parse(base)) / 864e5); if (!dd) return;
      const patch = { eff: d === f.date ? null : d };
      if (!f.firstTouched) patch.first = f.mode === "month" ? addMonths(d, 1) : addDays(d, f.every);
      else { patch.first = f.first ? addDays(f.first, dd) : f.first; if (f.edited) patch.rowsE = f.rowsE.map(x => ({ ...x, date: x.date ? addDays(x.date, dd) : x.date })); }
      set(patch); } });

    // amounts
    const amtIn = () => numIn("amount", f.amount, v => set({ amount: v }));
    const intIn = () => numIn("interest", f.interest, v => set({ interest: v }));
    const docIn = () => numIn("documents", f.documents, v => set({ documents: v }));
    const nIn = () => numIn("n", f.n, v => set({ n: v, edited: false }));

    // dues table
    const PS = L === "phone" ? 8 : 1000, pages = Math.max(1, Math.ceil(cnt / PS)), pg = Math.min(f.pg, pages - 1);
    const setRows = rows => set({ edited: true, rowsE: rows });
    const diffText = diff === 0 ? "Dues total " + R(total) + " · matches the loan" : diff > 0 ? R(diff) + " still to schedule" : R(-diff) + " over the loan amount";
    const dueNote = cnt > 100 ? "More than 100 dues is not allowed. Delete some dues." : cnt > 50 ? "More than 50 dues. Please check before saving." : "";
    const lastDate = cnt ? rows0[cnt - 1].date : f.first;
    const addRow = () => { setRows(rows0.concat([{ date: stepDate(lastDate, 1, f), amt: Math.max(0, diff) }])); f.pg = Math.floor(cnt / PS); };
    const duesTable = () => h("div", { class: "ln2-dues" },
      dueNote && h("div", { class: "ln2-note " + (cnt > 100 ? "bad" : "warn") }, dueNote),
      cnt === 0 && h("div", { class: "s", style: "padding:12px" }, "Enter the loan amount and the number of dues."),
      // laptop / tablet: short columns side by side (fitLoan sets f.dcols so the dues fit without scrolling); phone: one list
      (() => { const page = rows0.slice(pg * PS, pg * PS + PS), nc = L === "phone" ? 1 : Math.max(1, Math.min(f.dcols || 1, page.length || 1)), per = Math.ceil(page.length / nc) || 1;
        // DESC / PR.NAME (owner: "Dues - edits -> add 2 more columns Desc (normal), Pr.Name (load previous typed)"; migration 128):
        // two text boxes per due while the dues are being changed (✎ Change dues; the phone always); the locked list shows a
        // ✎ mark with the texts as its tip. SAME DATE (owner: "dues can be on the same dates (due no is unique) with some
        // indicator"): a due dated the same day as the one before is allowed and marked "=" (tip "Same date as due N").
        // ALWAYS SHOWN (owner: "show always Desc / Pr.Name for laptops / tabs while loading"): the locked list shows them as text
        const xtra = true;
        if (!wideL || f.duesEdit) loadPrNames();
        const head = () => h("div", { class: "ln2-dh" }, h("span", { class: "c-no" }, "No"), h("span", { class: "c-day" }, "Day"), h("span", { class: L === "phone" ? "grow" : "c-dt" }, "Due date"), h("span", { class: "c-amt" }, "Amount"),
          xtra && h("span", { class: "c-dx" }, "Desc"), xtra && h("span", { class: "c-dp" }, "Pr.Name"), h("span", { class: "c-act" }));
        // MARK COLUMN (owner: "in any grid give a column to show indicators; instead of = suggest some other way", chose a
        // coloured dot; the symbol is Settings > Marks on entry lines "mkdate"): a due sharing its date with another due gets
        // the mark at the row's left edge, the tip names the other dues
        const sameAs = i => rows0[i].date ? rows0.map((x, j) => j !== i && x.date === rows0[i].date ? j + 1 : 0).filter(Boolean) : [];
        const same = i => sameAs(i).length > 0;
        const noCell = i => h("span", { class: "c-no" + (same(i) ? " same" : "") }, same(i) && markEl(h, "mkdate", sameAs(i).length + 1, "Same date as due " + sameAs(i).join(", ")), String(i + 1));
        const badRow = (r, i) => !r.date || !r.amt || r.date < f.date || (i && r.date < rows0[i - 1].date);
        // CHEQUES (chqfill.js): an empty Desc shows the next cheque number after the one above in grey (Enter / Tab takes it);
        // Ctrl+D carries a Desc's number on into the empty Descs below
        const dxHint = i => !String(rows0[i].desc || "").trim() && hintFor(rows0, i);
        const txtIn = (i, r, key, cls, label, max) => h("input", { class: cls + " ln2-dx", "data-k": key + i, "aria-label": label + " " + (i + 1), maxlength: max, value: r[key === "dx" ? "desc" : "pr"] || "", disabled: !post,
          list: key === "dp" ? "ln2-prnames" : null, autocomplete: "off", placeholder: key === "dx" ? dxHint(i) || (L === "phone" ? "Desc" : null) : (L === "phone" ? "Pr.Name" : null),
          onkeydown: key !== "dx" ? null : e => { const t = descKeys(e, { hint: dxHint(i),
              take: v => setRows(rows0.map((x, k) => k === i ? { ...x, desc: v } : x)),
              down: v => chqDown(rows0.map((x, k) => k === i ? { ...x, desc: v } : x), i) });
            if (t === true && e.key === "Tab") { e.preventDefault(); const p = document.querySelector('.ln2 [data-k="dp' + i + '"]'); if (p) { p.focus(); p.select(); } } },
          onchange: e => setRows(rows0.map((x, k) => k === i ? { ...x, [key === "dx" ? "desc" : "pr"]: e.target.value } : x)) });
        const rowsOf = k => page.slice(k * per, k * per + per).map((r, j) => {
        const i = pg * PS + k * per + j;
        // DUES LOCKED (owner: "dues usually 90% the user won't edit, so those boxes need no focus"; chose "Dues locked view"):
        // laptop / tablet show the dues as plain text until "✎ Change dues" (F2)
        if (wideL && !f.duesEdit) return h("div", { class: "ln2-dr ro" + (badRow(r, i) ? " bad" : "") + (same(i) ? " same" : "") },
          noCell(i), h("span", { class: "c-day" }, r.date ? dayName(r.date) : ""),
          h("span", { class: "c-dt" }, dmy(r.date)), h("span", { class: "c-amt" }, nfLoan(r.amt)),
          h("span", { class: "c-dx", title: r.desc || null }, r.desc || ""), h("span", { class: "c-dp", title: r.pr || null }, r.pr || ""), h("span", { class: "c-act" }));
        return h("div", { class: "ln2-dr" + (badRow(r, i) ? " bad" : "") + (same(i) ? " same" : "") },
          noCell(i), h("span", { class: "c-day" }, r.date ? dayName(r.date) : ""),
          dateBox(h, { key: "dd" + i, cls: L === "phone" ? "grow" : "", value: r.date, disabled: !post, label: "Due date " + (i + 1), onEnter: () => goNext("dd" + i),
            // due 1 sets the first due date (there is no separate box, owner): every later due moves with it, same spacing;
            // any other due changes on its own (a holiday)
            onChange: d => i === 0 ? (f.edited ? set({ first: d, firstTouched: true, rowsE: rows0.map((x, k) => ({ ...x, date: stepDate(d, k, f) })) })
              : set({ first: d, firstTouched: true }))
              : setRows(rows0.map((x, k) => k === i ? { ...x, date: d } : x)) }),
          h("input", { class: "c-amt", "data-k": "da" + i, inputmode: "numeric", "aria-label": "Due amount", value: String(r.amt), disabled: !post,
            onchange: e => setRows(rows0.map((x, k) => k === i ? { ...x, amt: num(e.target.value) } : x)) }),
          xtra && txtIn(i, r, "dx", "c-dx", "Desc", 100), xtra && txtIn(i, r, "dp", "c-dp", "Pr.Name", 60),
          h("span", { class: "c-act" }, rowMenu("d" + i,
            () => { f.menu = ""; setRows(rows0.slice(0, i + 1).concat([{ date: stepDate(r.date, 1, f), amt: Math.max(0, diff) }], rows0.slice(i + 1))); },
            () => { const snap = { edited: f.edited, rowsE: f.rowsE }; f.menu = ""; setRows(rows0.filter((x, k) => k !== i));
              toast("Due " + (i + 1) + " deleted", () => { Object.assign(f, snap); state.toast = null; render(); }); })));
      });
        if (L === "phone") return [prList(), head(), rowsOf(0)];
        return h("div", { class: "ln2-dcols" + (f.dfit ? " d" + f.dfit : "") + (xtra ? " dx" : "") }, prList(), Array.from({ length: Math.ceil(page.length / per) || 1 }, (_, k) => h("div", { class: "ln2-dcol" }, head(), rowsOf(k)))); })(),
      pages > 1 && h("div", { class: "ln2-pager" },
        h("button", { class: "btn sec", disabled: pg === 0, onclick: () => set({ pg: pg - 1 }) }, "Prev"),
        h("span", { class: "s" }, (pg * PS + 1) + " to " + Math.min(cnt, pg * PS + PS) + " of " + cnt),
        h("button", { class: "btn sec", disabled: pg >= pages - 1, onclick: () => set({ pg: pg + 1 }) }, "Next")));
    // FILL CHEQUES (Alt+Q) / Ctrl+D (chqfill.js): nothing is saved until Save
    const chqMsg = (l, below) => "Filled " + l.length + (l.length === 1 ? " due" : " dues") + (below ? " below" : "") + ": " + l[0].desc + (l.length > 1 ? " – " + l[l.length - 1].desc : "") + " · not saved yet";
    const chqDown = (rows, i) => { const l = fillDown(rows, i);
      if (!l.length) { setRows(rows); toast(nextChq(rows[i].desc) ? "No empty Desc below to fill" : "Type a cheque number (with digits) first"); return; }
      const m = new Map(l.map(x => [x.i, x.desc])); setRows(rows.map((x, k) => m.has(k) ? { ...x, desc: m.get(k) } : x));
      setTimeout(() => { const x = document.querySelector('.ln2 [data-k="dx' + i + '"]'); if (x) x.focus(); }, 0); toast(chqMsg(l, true)); };
    const fillChq = () => { if (!post || !cnt || document.querySelector(".modal")) return;
      const a = document.activeElement; if (a && a.tagName === "INPUT" && a.closest(".ln2")) a.dispatchEvent(new Event("change", { bubbles: true }));
      const rs = (f.edited ? f.rowsE : rows0);
      openChequeFill(h, { dues: rs.map((r, i) => ({ no: i + 1, date: dmy(r.date), desc: String(r.desc || "").trim() })), prList: "ln2-prnames",
        onFill: l => { const m = new Map(l.map(x => [x.i, x]));
          set({ edited: true, rowsE: (f.edited ? f.rowsE : rs).map((x, k) => m.has(k) ? { ...x, desc: m.get(k).desc, ...(m.get(k).pr ? { pr: m.get(k).pr } : {}) } : x) });
          toast(chqMsg(l)); } }); };
    ui.fillChq = fillChq;
    const chqBtn = () => post && cnt > 0 && h("button", { class: "ln2-btn", tabIndex: -1, title: "Fill cheque numbers into the dues' Desc, one per due (Alt+Q)", onclick: fillChq }, "Fill cheques");
    const changeDues = on => { f.duesEdit = on; f.tab = "dues"; render();
      if (on) setTimeout(() => { const d = document.querySelector('.ln2 .ln2-body .dtb-in[data-dk="dd0"]'); if (d) { d.focus(); d.select && d.select(); } }, 0); };
    ui.changeDues = () => wideL && post && changeDues(!f.duesEdit);
    const closeEl = () => cnt > 0 && h("div", { class: "ln2-close" }, "Closing date ", h("b", {}, dmy(rows0[cnt - 1].date)));
    const duesTools = () => wideL && !f.duesEdit ? h("div", { class: "ln2-tools" }, closeEl(),
        chqBtn(), post && h("button", { class: "ln2-btn", tabIndex: -1, title: "Change the dues: dates, amounts, add / delete, regenerate (F2)", onclick: () => changeDues(true) }, "✎ Change dues"))
      : h("div", { class: "ln2-tools" }, wideL && closeEl(),
      post && h("button", { class: "ln2-btn blue", onclick: addRow }, "Add due"), chqBtn(),
      // REGENERATE (owner: "not working for an existing loan"): a figure typed just before the click is taken first
      // (mousedown: the box's change would redraw the screen and the click got lost); nothing to make = a message
      post && h("button", { class: "ln2-btn", title: "Make the dues again from the loan amount, number of dues, loan type and DUE 1's date",
        onmousedown: e => { e.preventDefault(); const a = document.activeElement; if (a && a.tagName === "INPUT") a.dispatchEvent(new Event("change", { bubbles: true })); regen(); },
        onclick: e => { if (e.detail === 0) regen(); } }, "Regenerate"),
      wideL && h("button", { class: "ln2-btn", title: "Show the dues as a list again (F2)", onclick: () => changeDues(false) }, "✓ Done"));
    function regen() {
      const g = gen({ ...f, edited: false });
      if (!g.length) { f.err = !f.amount ? "Type the loan amount first." : !f.n ? "Type the number of dues first." : "Type the date of DUE 1 first."; redraw(); return; }
      set({ edited: false, rowsE: [], pg: 0 }); }

    // shares
    const setPct = (id, v) => set({ pcts: { ...f.pcts, [id]: Math.max(0, Math.min(100, v)) } });
    const equal = () => { const n = branches.length, b = Math.floor(100 / n), extra = 100 - b * n;
      if (f.shMode === "amt") { const a = split(f.amount, branches.map(() => 1)); set({ shAmts: Object.fromEntries(branches.map((x, i) => [x.id, a[i]])) }); return; }
      set({ pcts: Object.fromEntries(branches.map((x, i) => [x.id, b + (i < extra ? 1 : 0)])) }); };
    const remText = okShare ? "Fully allocated" : partBad ? partBad : byAmt ? (sumA < f.amount ? R(f.amount - sumA) + " left to allocate" : R(sumA - f.amount) + " over-allocated")
      : sumP < 100 ? (100 - sumP) + "% left to allocate" : (sumP - 100) + "% over-allocated";
    const setAmt = (id, v) => set({ shAmts: { ...f.shAmts, [id]: Math.max(0, Math.round(v)) } });
    // each branch's part: loan, interest, documents, mediator (when shown), and what one due is for it
    const medShow = () => showMed && f.medAmt > 0;   // showMed is set further down: read it when drawing
    const sameDues = cnt > 0 && rows0.every(r => r.amt === rows0[0].amt);
    const shDue = cnt > 0 ? split(rows0[0].amt, wts) : pctList.map(() => 0);
    const dueCap = !cnt ? "Per due" : sameDues ? "Per due" : "First due";
    // data-l = the column name, shown above each figure on a phone (no header row there)
    const shCols = cells => { const l = ["Loan", "Interest", "Documents", "Mediator", dueCap];
      return [0, 1, 2, 3, 4].filter(j => j !== 3 || medShow()).map(j => h("span", { class: "c-am" + (j === 0 ? " c-ln" : ""), "data-l": l[j] }, cells[j])); };
    const sharesBody = () => h("div", {}, h("div", { class: "ln2-shwrap" }, h("div", { class: "ln2-shin" + (byAmt ? " amt" : "") },
      h("div", { class: "ln2-sh ln2-shh" }, h("span", { class: "grow" }, "Branch"),
        ...shCols(["Loan", "Interest", "Documents", "Mediator", dueCap])),
      branches.map((b, i) => h("div", { class: "ln2-sh" },
        h("span", { class: "grow", style: "font-weight:600", title: b.name }, wideL ? b.code : b.name),
        byAmt ? null : h("span", { class: "c-pct" },
          h("button", { class: "ln2-pm", "aria-label": "Decrease share", disabled: !post, onclick: () => setPct(b.id, pctList[i] - 5) }, "−"),
          h("input", { "data-k": "pct" + b.id, inputmode: "numeric", "aria-label": "Share % of " + b.name, value: String(pctList[i]), disabled: !post, onchange: e => setPct(b.id, num(e.target.value)) }),
          h("button", { class: "ln2-pm", "aria-label": "Increase share", disabled: !post, onclick: () => setPct(b.id, pctList[i] + 5) }, "+")),
        ...shCols([byAmt && !wideL ? h("input", { class: "ln2-shamt", "data-k": "sha" + b.id, inputmode: "numeric", "aria-label": "Loan amount of " + b.name, value: amtList[i] ? String(amtList[i]) : "", placeholder: "0", disabled: !post,
            onchange: e => setAmt(b.id, num(e.target.value)),
            onkeydown: e => { if (e.key !== "Enter") return; e.preventDefault(); e.target.dispatchEvent(new Event("change"));   // Enter: the next branch's amount
              setTimeout(() => { const n2 = branches[i + 1] && document.querySelector('[data-k="sha' + branches[i + 1].id + '"]'); if (n2) { n2.focus(); n2.select(); } }, 30); } })
          : h("b", {}, R(shA[i])), R(shI[i]), R(shD[i]), R(shM[i]), R(shDue[i])]))),
      h("div", { class: "ln2-sh ln2-sht" }, h("span", { class: "grow" }, "Total"), byAmt ? null : h("span", { class: "c-pct" }, sumP + "%"),
        ...shCols([R(f.amount), R(f.interest), R(f.documents), R(f.medAmt), cnt ? R(rows0[0].amt) : R(0)])))),
      h("div", { class: "s ln2-shnote", style: "padding:8px 12px;font-size:12px" }, (wideL ? "✎ Split shares changes each branch's loan, interest, documents and mediator (Enter on Narration opens it too). Every due and the collections follow the branch loan amounts."
          : byAmt ? "Type each branch's loan amount (Enter = the next branch; Equal shares it equally). Interest, documents, every due and the collections are split in the same proportion."
          : "Every due is split between the branches by these shares.") + " Amounts are whole rupees."
        + (cnt && !sameDues ? " The dues are not all equal: the column shows the first due." : "")
        + (medShow() && !(state.ws && state.ws.mediator_post) ? " Mediator: a note only, not posted." : "")));
    const sharesTools = () => post && h("div", { class: "ln2-tools" },
      h("button", { class: "ln2-btn blue", tabIndex: -1, title: "Change the split: loan, interest, documents, mediator per branch", onclick: () => openShares(() => {}) }, "✎ Split shares"),
      !wideL && h("button", { class: "ln2-btn", onclick: equal, title: "Share the loan amount equally between the branches" }, "Equal"));

    // payout
    const setPays = rows => set({ payEdited: true, pays: rows });
    const nextAcc = () => { const used = pays0.map(p => p.ledger), n = payItems.find(it => !used.includes(it.id)); return n ? n.id : ""; };
    const payDiffText = payDiff === 0 ? "Payout total " + R(payTotal) + " · matches net payout" : payDiff > 0 ? R(payDiff) + " still to pay out" : R(-payDiff) + " over the net payout";
    const payBody = () => h("div", {}, pays0.map((p, i) => h("div", { class: "ln2-pay" },
      h("div", { class: "ln2-acc" }, env.picker.pickerField({ items: payItems, value: p.ledger, placeholder: "Account", title: "Paid from: Cash or a Bank", disabled: !post,
        onPick: id => setPays(pays0.map((x, k) => k === i ? { ...x, ledger: id } : x)) })),
      h("input", { class: "ln2-pamt", "data-k": "pa" + i, inputmode: "numeric", "aria-label": "Amount", value: String(p.amt || ""), disabled: !post,
        onchange: e => setPays(pays0.map((x, k) => k === i ? { ...x, amt: num(e.target.value) } : x)) }),
      h("input", { class: "ln2-ref", "data-k": "pr" + i, placeholder: "Cheque / Ref no. / comments", "aria-label": "Description", value: p.ref, maxlength: 80, disabled: !post,
        onchange: e => setPays(pays0.map((x, k) => k === i ? { ...x, ref: e.target.value } : x)) }),
      rowMenu("p" + i,
        () => { f.menu = ""; setPays(pays0.slice(0, i + 1).concat([{ ledger: nextAcc(), amt: Math.max(0, payDiff), ref: "" }], pays0.slice(i + 1))); },
        () => { const snap = { payEdited: f.payEdited, pays: f.pays }; f.menu = ""; setPays(pays0.filter((x, k) => k !== i));
          toast("Payout line " + (i + 1) + " deleted", () => { Object.assign(f, snap); state.toast = null; render(); }); }))));
    const payTools = () => post && h("div", { class: "ln2-tools" },
      h("button", { class: "ln2-btn blue", onclick: () => setPays(pays0.concat([{ ledger: nextAcc(), amt: Math.max(0, payDiff), ref: "" }])) }, "Add line"),
      h("button", { class: "ln2-btn", onclick: () => set({ payEdited: false, pays: [] }) }, "Full cash"));
    const payHead = pays0.map(p => (ledgerName(p.ledger) || "?") + " " + R(p.amt)).join(" · ");

    const modalSheet = (title, sub, body, foot, onEsc) => {
      const prev = document.activeElement;
      const close = () => { el.remove(); setTimeout(() => { if (prev && prev.isConnected) prev.focus(); }, 0); };
      const el = h("div", { class: "modal ln2-modal", onclick: e => { if (e.target === e.currentTarget) { close(); onEsc && onEsc(); } } },
        h("div", { class: "sheet cpop ln2-msheet", role: "dialog", "aria-label": title,
          onkeydown: e => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); close(); onEsc && onEsc(); } } },
          h("div", { class: "cp-hd" }, h("b", {}, title), h("span", { class: "grow" }), h("button", { class: "mini", tabIndex: -1, title: "Close (Esc)", onclick: () => { close(); onEsc && onEsc(); } }, "✕")),
          sub && h("div", { class: "s cp-sub" }, sub), body, foot));
      document.body.append(el);
      return { el, close };
    };
    // SPLIT SHARES WINDOW, v2 (owner: "the user wants to change the Interest / Doc amount / Mediator splits (on any component);
    // % not required; use sleek company names or codes; Equal: out of 6 companies the user may select only 2"):
    // a TICK per branch (Space ticks / unticks the row; unticked = nothing for it), the branch CODE (full name as a tip),
    // Loan, Interest, Docs and Mediator (when shown) boxes; the LAST TICKED branch takes what is left of the loan until typed;
    // interest / docs / mediator follow the loan amounts (shown faded) until a figure is typed (an empty box = follow again);
    // Equal (Alt+Q) = the loan equally between the TICKED branches (none ticked = all); "Last time" (Alt+P) = the ticks and
    // split of this customer's previous loan (else the company's latest); Enter = the box below, on the last row OK;
    // OK only when every column adds up. Esc / Cancel = nothing changes.
    const openShares = then => {
      if (!branches.length || !post) { then && then(); return; }
      const amt = f.amount, n = branches.length, last = n - 1;
      const PK = [["i", "Interest", f.interest], ["d", "Docs", f.documents]].concat(medShow() ? [["m", "Mediator", f.medAmt]] : []);
      const vals = amtList.slice(), typed = amtList.map(a => a > 0);
      const tick = amtList.some(a => a > 0) ? amtList.map(a => a > 0) : branches.map(() => n <= 3);
      const pt = Object.fromEntries(PK.map(([k]) => [k, tOf(k).slice()]));
      const ins = { l: [] }, tots = { l: h("b", {}) }, cks = [], trs = [];
      PK.forEach(([k]) => { ins[k] = []; tots[k] = h("b", {}); });
      let parts = {};
      const leftEl = h("span", {}), okBtn = h("button", { class: "btn", onclick: () => ok() }, "OK");
      const eqBtn = h("button", { class: "btn sec", title: "The loan equally between the ticked branches (Alt+Q)", onclick: () => equalT() }, "Equal");
      const fill = () => {
        const lt = tick.reduce((k, t, i) => t ? i : k, -1);
        branches.forEach((b, i) => { if (!tick[i] || !typed[i] && i !== lt) vals[i] = 0; });
        if (lt >= 0 && !typed[lt]) vals[lt] = Math.max(0, amt - vals.reduce((a, v, i) => i === lt ? a : a + v, 0));
        PK.forEach(([k, , tot]) => { parts[k] = partSplit(tot, vals, pt[k].map((v, i) => tick[i] ? v : null)); });
        const act = document.activeElement;
        branches.forEach((b, i) => {
          trs[i].classList.toggle("off", !tick[i]); cks[i].checked = tick[i];
          const li = ins.l[i]; li.classList.toggle("auto", !typed[i] && vals[i] > 0);
          if (act !== li || !typed[i]) li.value = vals[i] ? String(vals[i]) : "";
          PK.forEach(([k]) => { const x = ins[k][i], own = tick[i] && pt[k][i] != null; x.classList.toggle("auto", !own);
            if (act !== x || !own) x.value = own ? String(pt[k][i]) : parts[k][i] ? String(parts[k][i]) : ""; });
        });
        const sum = xs => xs.reduce((a, b) => a + b, 0), t = sum(vals);
        tots.l.textContent = R(t); PK.forEach(([k]) => { tots[k].textContent = R(sum(parts[k])); });
        const gap = (name, got, want) => got === want ? "" : name + ": " + (got < want ? R(want - got) + " left to split" : R(got - want) + " too much");
        const tight = vals.findIndex((v, i) => v > 0 && v - (parts.i[i] || 0) - (parts.d[i] || 0) <= 0);
        const msg = !t ? "Tick the branches and type their loan amounts" : gap("Loan", t, amt)
          || PK.map(([k, nm, tot]) => gap(nm, sum(parts[k]), tot)).find(Boolean)
          || (tight >= 0 ? branches[tight].code + ": interest + docs must be below its loan" : "");
        leftEl.className = msg ? "neg" : "cp-ok"; leftEl.textContent = msg || "✓ Every column matches the loan";
        okBtn.disabled = !!msg;
        const nt = tick.filter(Boolean).length; eqBtn.textContent = "Equal" + (nt && nt < n ? " · " + nt + " ticked" : "");
      };
      const freshParts = () => PK.forEach(([k]) => pt[k].fill(null));
      const setAll = list => { list.forEach((v, i) => { vals[i] = v; typed[i] = v > 0; tick[i] = v > 0; }); freshParts(); fill(); };
      const equalT = () => { if (!tick.some(Boolean)) tick.fill(true); setAll(split(amt, tick.map(t => t ? 1 : 0))); };
      const setTick = (i, on) => { tick[i] = on; if (!on) { typed[i] = false; vals[i] = 0; PK.forEach(([k]) => { pt[k][i] = null; }); } fill(); };
      const fit = ws => { const sw = ws.reduce((a, b) => a + b, 0); if (!sw) return null; let used = 0;
        const lastW = ws.reduce((k, w, i) => w > 0 ? i : k, -1);
        return ws.map((w, i) => { if (!w) return 0; const v = i === lastW ? amt - used : Math.round(amt * w / sw); used += v; return Math.max(0, v); }); };
      const lastBtn = h("button", { class: "btn sec", disabled: true, title: "Loading the last split…" }, "↺ Last time");
      const cols = ["l"].concat(PK.map(x => x[0]));
      const keyOf = (c, i) => e => {
        const go = j => { if (j >= 0 && j < n) { ins[c][j].focus(); } };
        // a faded figure (follows the loan) is replaced by what is typed, wherever the cursor is in it
        if (/^[0-9]$/.test(e.key) && !e.altKey && !e.ctrlKey && e.target.classList.contains("auto")) { e.target.value = ""; e.target.classList.remove("auto"); }
        if (e.key === "Enter") { e.preventDefault(); if (i < last) go(i + 1); else ok(); }
        else if (e.key === "ArrowUp") { e.preventDefault(); go(i - 1); } else if (e.key === "ArrowDown") { e.preventDefault(); go(i + 1); }
        else if (e.key === " ") { e.preventDefault(); setTick(i, !tick[i]); }
        else if (e.altKey && (e.key === "q" || e.key === "Q")) { e.preventDefault(); equalT(); }
        else if (e.altKey && (e.key === "p" || e.key === "P") && !lastBtn.disabled) { e.preventDefault(); lastBtn.click(); }
      };
      const rows = branches.map((b, i) => {
        const ck = h("input", { type: "checkbox", tabIndex: -1, "aria-label": "Share in this loan: " + b.name, onchange: e => setTick(i, e.target.checked) });
        cks.push(ck);
        const li = h("input", { class: "ln2-shamt", inputmode: "numeric", "data-money": "1", "aria-label": "Loan amount of " + b.name, placeholder: "0",
          oninput: e => { vals[i] = Math.max(0, Math.round(num(e.target.value))); typed[i] = e.target.value.trim() !== ""; if (vals[i] > 0) tick[i] = true; fill(); },
          onfocus: e => e.target.select(), onkeydown: keyOf("l", i) });
        ins.l.push(li);
        const pcells = PK.map(([k, nm]) => { const x = h("input", { class: "ln2-shpart", inputmode: "numeric", "data-money": "1", "aria-label": nm + " of " + b.name, placeholder: "0",
          oninput: e => { const v = e.target.value.trim(); pt[k][i] = v === "" ? null : Math.max(0, Math.round(num(v))); if (pt[k][i] != null) tick[i] = true; fill(); },
          onfocus: e => e.target.select(), onkeydown: keyOf(k, i) }); ins[k].push(x); return h("td", { class: "n" }, x); });
        const tr = h("tr", {}, h("td", { class: "ck" }, ck), h("td", { class: "cd", title: b.name, onclick: () => setTick(i, !tick[i]) }, b.code), h("td", { class: "n" }, li), ...pcells);
        trs.push(tr); return tr;
      });
      const ok = () => { fill(); if (okBtn.disabled) { const k = vals.findIndex((v, i) => tick[i] && !v); (ins.l[k >= 0 ? k : 0]).focus(); return; }
        m.close();
        const keep = {}; branches.forEach((b, i) => { PK.forEach(([k]) => { if (tick[i] && vals[i] > 0 && pt[k][i] != null) (keep[b.id] = keep[b.id] || {})[k] = pt[k][i]; }); });
        set({ shMode: "amt", shAmts: Object.fromEntries(branches.map((b, i) => [b.id, vals[i]])), shParts: keep });
        setTimeout(() => then && then(), 40); };
      const sub = "Loan " + R(amt) + PK.map(([, nm, tot]) => " · " + nm + " " + R(tot)).join("") + ". Tick the branches (Space), type the loan; the last ticked takes the rest. Faded figures follow the loan: type to change.";
      const m = modalSheet("Split shares · " + (pName || "loan"), sub,
        h("table", { class: "cp-t ln2-mt ln2-msh" },
          h("thead", {}, h("tr", {}, h("th", { class: "ck" }, ""), h("th", {}, "Branch"), h("th", { class: "n" }, "Loan"), ...PK.map(([, nm]) => h("th", { class: "n" }, nm)))),
          h("tbody", {}, rows),
          h("tfoot", {}, h("tr", {}, h("td", {}), h("td", {}, "Total"), ...cols.map(c => h("td", { class: "n" }, tots[c]))))),
        h("div", { class: "ln2-mfoot" }, h("div", { class: "ln2-mleft" }, leftEl),
          h("div", { class: "row" }, eqBtn, lastBtn,
            h("span", { class: "grow" }), h("button", { class: "btn sec", onclick: () => m.close() }, "Cancel"), okBtn)));
      m.el.querySelector(".ln2-msheet").classList.add("ln2-mshw");
      fill(); setTimeout(() => { const k = Math.max(0, tick.indexOf(true)); ins.l[k].focus(); ins.l[k].select(); }, 0);
      // the last split: this customer's previous loan, else the company's latest loan (its branch share loans)
      (async () => {
        const base = () => sb.from("loans").select("id,loan_amount").eq("company_id", co.id).is("parent_id", null).order("loan_date", { ascending: false }).order("created_at", { ascending: false }).limit(2);
        let who = "this customer's last loan", { data } = f.party ? await base().eq("party_id", f.party) : { data: [] };
        data = (data || []).filter(r => r.id !== f.id);
        if (!data.length) { who = "the company's last loan"; data = ((await base()).data || []).filter(r => r.id !== f.id); }
        const hd = data[0]; if (!hd || !m.el.isConnected) { lastBtn.title = "No earlier loan to copy"; return; }
        const { data: ch } = await sb.from("loans").select("company_id,loan_amount").eq("parent_id", hd.id);
        const by = new Map((ch || []).map(c => [c.company_id, Number(c.loan_amount) || 0]));
        const ws = branches.map(b => by.get(b.id) || 0), got = fit(ws);
        if (!got) { lastBtn.title = "No earlier split to copy"; return; }
        const sw = ws.reduce((a, b) => a + b, 0), txt = branches.map((b, i) => ws[i] ? b.code + " " + Math.round(ws[i] / sw * 100) + "%" : "").filter(Boolean).join(" · ");
        lastBtn.disabled = false; lastBtn.title = "Use the split of " + who + ": " + txt + " (Alt+P)";
        lastBtn.textContent = "↺ Last time · " + branches.map((b, i) => ws[i] ? b.code : "").filter(Boolean).join(" / ");
        lastBtn.onclick = () => setAll(fit(ws));
      })().catch(() => {});
    };

    // ---- PAYOUT WINDOW (company setting "Choose each time"): Cash / bank lines with the cheque no.; Enter = next box,
    // the last box = OK (only when the lines add up to the net payout) ----
    const openPayout = then => {
      if (!post) { then && then(); return; }
      let rows = pays0.map(p => ({ ...p }));
      const body = h("div", {}), totEl = h("span", {}), okBtn = h("button", { class: "btn", onclick: () => ok() }, "OK");
      const accSel = (p, i) => h("select", { class: "ln2-macc", "aria-label": "Paid from", onchange: e => { rows[i].ledger = e.target.value; check(); } },
        h("option", { value: "", selected: !p.ledger }, "Choose…"), payItems.map(it => h("option", { value: it.id, selected: it.id === p.ledger }, it.name + (it.sub === "Bank" ? " (bank)" : ""))));
      const check = () => { const t = rows.reduce((a, r) => a + (r.amt || 0), 0), okk = t === net && rows.every(r => r.ledger && r.amt > 0);
        totEl.className = okk ? "cp-ok" : "neg";
        totEl.textContent = "Total " + R(t) + (t === net ? (okk ? " ✓ matches the net payout" : " · choose the account") : t < net ? " · " + R(net - t) + " still to pay" : " · " + R(t - net) + " too much");
        okBtn.disabled = !okk; };
      const draw = focusIdx => {
        body.replaceChildren(h("table", { class: "cp-t ln2-mt" }, h("thead", {}, h("tr", {}, h("th", {}, "Paid from"), h("th", { class: "n" }, "Amount"), h("th", {}, "Cheque / Ref no."), h("th", {}))),
          h("tbody", {}, rows.map((p, i) => h("tr", {}, h("td", {}, accSel(p, i)),
            h("td", { class: "n" }, h("input", { class: "ln2-pamt", inputmode: "numeric", "data-money": "1", value: p.amt ? String(p.amt) : "", oninput: e => { rows[i].amt = Math.max(0, Math.round(num(e.target.value))); check(); }, onfocus: e => e.target.select() })),
            h("td", {}, h("input", { class: "ln2-ref", maxlength: 80, value: p.ref || "", placeholder: "optional", oninput: e => { rows[i].ref = e.target.value; } })),
            h("td", {}, rows.length > 1 && h("button", { class: "mini", tabIndex: -1, title: "Remove this line", onclick: () => { rows.splice(i, 1); draw(); check(); } }, "✕")))))));
        if (focusIdx != null) setTimeout(() => { const x = body.querySelectorAll("tbody tr")[focusIdx]; const a = x && x.querySelector(".ln2-pamt"); if (a) a.focus(); }, 0);
      };
      const addLine = () => { const t = rows.reduce((a, r) => a + (r.amt || 0), 0), used = rows.map(r => r.ledger), nx = payItems.find(it => !used.includes(it.id));
        rows.push({ ledger: nx ? nx.id : "", amt: Math.max(0, net - t), ref: "" }); draw(rows.length - 1); check(); };
      const ok = () => { check(); if (okBtn.disabled) return; m.close();
        const cashOnly = rows.length === 1 && rows[0].ledger === cashId;
        set(cashOnly ? { payEdited: false, pays: [] } : { payEdited: true, pays: rows.map(r => ({ ledger: r.ledger, amt: r.amt, ref: r.ref || "" })) });
        setTimeout(() => then && then(), 40); };
      const m = modalSheet("Payout · " + (pName || "loan"), "Net paid to the customer " + R(net) + " · Cash, or split into bank lines",
        body, h("div", { class: "ln2-mfoot" }, h("div", { class: "ln2-mleft" }, totEl),
          h("div", { class: "row" }, h("button", { class: "btn sec", onclick: addLine }, "+ Add line"),
            h("button", { class: "btn sec", onclick: () => { rows = [{ ledger: cashId || "", amt: Math.max(0, net), ref: "" }]; draw(0); check(); } }, "Full cash"),
            h("span", { class: "grow" }), h("button", { class: "btn sec", onclick: () => m.close() }, "Cancel"), okBtn)));
      // Enter = the next box of the window; on the last one OK
      m.el.addEventListener("keydown", e => { if (e.key !== "Enter" || e.target.tagName === "BUTTON") return; e.preventDefault();
        const xs = [...m.el.querySelectorAll("tbody select, tbody input")], k = xs.indexOf(e.target);
        if (k >= 0 && k < xs.length - 1) xs[k + 1].focus(); else ok(); }, true);
      draw(0); check();
    };
    // after Narration (laptop / tablet): the shares, then the payout when the company chooses each time, then Save
    const toSaveBtn = () => { const s2 = document.querySelector(".ln2-save:not([disabled])"); if (s2) s2.focus(); };
    ui.payNext = () => payChoose && (!f.id || payDiff !== 0 || badPay) ? openPayout(toSaveBtn) : toSaveBtn();
    ui.afterNar = () => branches.length && post && (!f.id || !okShare) ? openShares(() => ui.payNext && ui.payNext()) : ui.payNext();

    // accounting
    const accBody = () => { const { dr: D, cr: C } = dcWords(); return h("div", { class: "ln2-acct" },
      h("div", {}, "Loan account " + D + " " + R(f.amount) + ", " + pays0.map(p => ledgerName(p.ledger) || "?").join(" / ") + " " + C),
      h("div", {}, "Cash " + D + " " + R(f.interest) + ", Interest " + C),
      h("div", {}, "Cash " + D + " " + R(f.documents) + ", Documents " + C),
      showMed && f.medAmt > 0 && (state.ws && state.ws.mediator_post
        ? h("div", {}, "Mediator commission " + D + " " + R(f.medAmt) + ", Cash " + C + " (paid to " + (f.medName.trim() || "the mediator") + ")")
        : h("div", { class: "s" }, "Mediator " + R(f.medAmt) + ": a note only, not posted")),
      branches.length > 0 && h("div", { class: "s", style: "margin-top:4px" }, "Posted in full in " + co.name + "'s books (the customer's loan), and in each branch's books by its loan amount (" +
        branches.map((b, i) => amtList[i] > 0 ? b.name + " " + R(amtList[i]) : "").filter(Boolean).join(", ") + "); interest, documents and the collections are split in the same proportion, so the profit or loss is shared the same way.")); };

    const panel = (title, st, tools, body) => h("div", { class: "card ln2-panel" },
      h("div", { class: "ln2-ph" }, h("div", { class: "ln2-pt" }, title), st, tools), body);

    // save / delete / cancel
    async function save(andClose) {
      if (f.saving || !post) return;
      if (bad) { blocked(document.querySelector(".main .ln2-save"), why); return; }   // Ctrl+S / F10 with something to fix: say why
      f.saving = true; f.err = ""; render();
      const body = { party_id: f.party, loan_date: f.date, eff_date: f.eff || f.date, frequency: f.mode === "month" ? "MONTHLY" : "DAYS", every_days: f.mode === "month" ? null : f.every,
        n_dues: cnt, first_due: rows0[0].date, loan_amount: f.amount, interest: f.interest, documents: f.documents, narration: f.narration,
        mediator_name: showMed ? f.medName.trim() : "", mediator_amount: showMed ? f.medAmt : 0,
        dues: rows0.map(r => ({ due_date: r.date, amount: r.amt, descr: (r.desc || "").trim() || null, pr_name: (r.pr || "").trim() || null })),
        payouts: pays0.map(p => ({ ledger_id: p.ledger, amount: p.amt, ref: p.ref })),
        shares: branches.map((b, i) => ({ company_id: b.id, pct: pctList[i], loan_amount: shA[i], interest: shI[i], documents: shD[i], mediator: showMed ? shM[i] : 0 })).filter(s => s.pct > 0) };
      const { data, error } = await sb.rpc(f.id ? "save_loan_edit" : "save_loan", { p_company: co.id, p_id: f.id, p_loan: body, p_version: f.version });
      f.saving = false;
      if (error) { f.err = niceError(error); render(); return; }
      toast(data && data.posted === false ? "Loan saved · no accounts posting (old financial year)" : data && data.old_lines_removed > 0 ? "Loan saved · " + data.old_lines_removed + " old book lines replaced" : "Loan saved"); ui.focusNew = true;
      const mn = body.mediator_name; if (mn && !(ui.mediators || []).includes(mn)) ui.mediators = (ui.mediators || []).concat(mn).sort();
      ui.listStarted = false; ui.rows = null;
      staleCustCounts(sb, state.company);   // the customer pop-ups' loan counts: read again in the background
      if (andClose === true) { done(); return; }
      // Save (owner: "ensure any save clears the form content / back to default"): a blank NEW loan follows, cursor in Loan date
      // (the saved loan is in the list, Recent entries and ✎ Edit)
      if (ui.form === f) { ui.form = blankForm(); ui.mode = "form"; ui.focusNew = false; }
      render();
    }
    // Delete (owner: "I deleted a loan with post dated collection details. It allowed without even any alert"): a loan with
    // collections (any date, post-dated too) is refused at once with what it has; otherwise the warning names the customer,
    // the amount and the dues still to come before anything is removed. The database refuses the same (delete_loan).
    async function del() {
      const { data: cs, error: ce } = await sb.from("collections").select("coll_date,amount").eq("loan_id", f.id);
      if (ce) { f.err = niceError(ce); render(); return; }
      const who = (ui.parties.find(p => p.id === f.party) || {}).name || "this customer";
      if (cs.length) {
        const last = cs.reduce((m, c) => c.coll_date > m ? c.coll_date : m, ""), tot = cs.reduce((t, c) => t + Number(c.amount), 0);
        const later = cs.filter(c => c.coll_date > todayISO()).length;
        alert("This loan cannot be deleted.\n\n" + who + " · loan date " + fmtD(f.date) + " has " + cs.length + " collection(s) of " + R(tot) + " in all, the last on " + fmtD(last)
          + (later ? " (" + later + " post-dated)" : "") + ".\n\nRemove them in Collections first."); return;
      }
      const ds = (f.rowsE || []).filter(d => d.date), ahead = ds.filter(d => d.date > todayISO());
      if (!confirm("DELETE THIS LOAN?\n\n" + who + " · loan date " + fmtD(f.date) + " · " + R(f.amount)
        + (ds.length ? "\n" + ds.length + " dues from " + fmtD(ds[0].date) + " to " + fmtD(ds[ds.length - 1].date) + (ahead.length ? " (" + ahead.length + " still to come)" : "") : "")
        + "\n\nThe loan, its dues and its accounts entries are removed. This cannot be undone.")) return;
      const { error } = await sb.rpc("delete_loan", { p_id: f.id, p_version: f.version });
      if (error) { f.err = niceError(error); render(); return; }
      toast("Loan deleted");
      ui.listStarted = false; ui.rows = null; done();
    }
    ui.save = save;
    // LEAVING A LOAN (owner: "New loan -> Edit -> load loan -> Close: this goes to the list; it should go back to the new loan
    // entry"): Close, Save & close and Delete of a SAVED loan (opened through ✎ Edit, the list, Recent entries ...) come back
    // to a blank NEW LOAN, cursor in Loan date; leaving a NEW loan goes Home to the Dashboard (owner), a viewer to the Loans list
    const done = () => {
      if (f.id && canPost()) { ui.mode = "form"; ui.form = blankForm(); ui.focusNew = false; }
      else if (!f.id && canPost() && leaveNav.home) { ui.mode = "list"; ui.form = null; leaveNav.home(); return; }   // owner: closing a NEW loan goes Home (the Dashboard), not to the list
      else { ui.mode = "list"; ui.form = null; }
      render();
    };
    // Close (web/leave.js): unsaved changes are asked about first
    ui.cancel = async () => {
      if (post && f.dirty) {
        const a = await askLeave({ text: (f.id ? "The loan dated " + fmtD(f.date) : "This new loan") + " has changes that are not saved.", canSave: !bad && !f.saving });
        if (a === "stay") return;
        if (a === "save") return save(true);
      }
      done();
    };

    // the loan details: always these fields, in this order (laptop / tablet: one block on top; phone: step 1)
    const details = () => h("div", { class: "card ln2-det" + (f.tight ? " t" + f.tight : "") },
      lbl("Loan date", dateIn()),
      // LOAN DATE AND EFFECTIVE DATE ON ONE LINE (owner); Loan type then has its own line (span2, the list half width) so no
      // later box fills the gap beside it: what is seen and the Enter order stay the same (date → eff → type → customer)
      showEff && h("div", { class: "ln2-lbl" + (effBad ? " ln2-bad" : ""), title: "The day the money was given: " + fmtD(f.date) + " to " + fmtD(addDays(f.date, effGap)) + ". The dues start from it; the accounts post on the loan date." }, "Effective date", effIn()),   // always half width beside Loan date (owner: with "every N days" it took the whole row and Loan amount jumped up beside the date)
      // WEEK START DAY (owner: "Loan date - Collection posting date (an alert line is enough)"): a loan dated on another day
      // than the company's Week start day (Companies) gets ONE warning line; it is still allowed
      wkNote(),
      h("div", { class: "ln2-lbl ln2-typec" + (showEff ? " span2 ln2-type1" : "") }, "Loan type", typeIn()),
      h("div", { class: "span2" }, h("div", { class: "ln2-cap" }, "Customer"), partyBtn(), runNote()),
      lbl("Loan amount", amtIn()), lbl("Interest", intIn()), lbl("Documents", docIn()),
      showMed && medIn(), showMed && medAmtIn(),
      // phone: the Number of dues is on the Dues step (owner, 30/12/2026: "I found it ODD on Loan Dues": the step said "Enter
      // the number of dues" with no box for it)
      wideL && lbl("Number of dues", nIn()),
      // NET PAID ACROSS THE BLOCK (owner: "make the net paid box fill the whole area with closing date / Eff. int., without
      // empty space"): one wide box: Net paid · Eff. interest · Closing date (the last due) · Paid from
      h("div", { class: "ln2-netbox sm span2 ln2-netwide" },
        h("div", { class: "ln2-nw" }, h("div", {}, "Net paid to the customer"), h("b", {}, R(net),
          payChoose && post && h("button", { class: "ln2-elink", tabIndex: -1, title: "Change the payout (Cash / bank lines)", onclick: () => openPayout() }, "✎"))),
        h("div", { class: "ln2-nw" }, h("div", {}, "Eff. interest"), h("b", { class: "sm" }, effText)),
        closeD && h("div", { class: "ln2-nw", title: "The last due's date" }, h("div", {}, "Closing date"), h("b", { class: "sm" }, fmtD(closeD)),
          h("div", { class: "s" }, wday(closeD).replace(", ", "") + " · due " + cnt + " of " + cnt)),
        // "Paid from Cash is not required" (owner): shown only for a bank payout or a payout that does not match
        wideL && (!fullCash || payDiff !== 0 || badPay) && h("div", { class: "ln2-nw s ln2-paidby" + (payDiff !== 0 || badPay ? " neg" : "") }, h("div", {}, "Paid from"),
          h("b", { class: "sm" }, fullCash ? "Cash" : pays0.map(p => ledgerName(p.ledger) || "?").join(" + ")))),
      h("div", { class: "span2" }, narIn()),
      // the branch shares in one line (the Split shares window opens from ✎; red while they do not match)
      wideL && branches.length > 0 && h("div", { class: "span2 ln2-shline" + (okShare ? "" : " bad") },
        h("span", { class: "ln2-cap" }, "Shares"),
        h("span", { class: "grow" }, okShare ? branches.map((b, i) => amtList[i] > 0 ? b.code + " " + nfLoan(amtList[i]) : "").filter(Boolean).join(" · ") : remText),
        post && h("button", { class: "ln2-elink", tabIndex: -1, title: "Split the loan between the branches", onclick: () => openShares() }, "✎ Split")));
    // STATUS OF A SAVED LOAN (owner: "for existing loans when I want to edit, I want to see collections / due status
    // somewhere; add a tab"): rpt_loan_detail as on today, in the standard pop-up look (chips, compact tables):
    // each due paid / late / to pay, and every collection with its Sl.No; the saved loan, not the changes being typed
    // LOAN LEDGER IN THE STATUS TAB (owner: "make it the same as Loan detail: Mode / Log etc"): the loan, then each receipt
    // (Sl.No, Mode and narration, Receipt, running Balance) and the Log (who entered it and when, "changed by X";
    // administrator / manager, from rpt_loan_history), like Loan reports > Loan detail
    const MODE_TXT = { CASH: "Col Ac", RTGS: "RTGS", CHEQUE: "Bank", GPAY: "GPay", RELOAN: "ReLoan" };
    const ledgerTable = (st, cs, coll) => {
      const F = n => nfLoan(Number(n) || 0), sd = x => String(x || "").slice(8, 10) + "/" + String(x || "").slice(5, 7) + "/" + String(x || "").slice(2, 4), z = n => String(n).padStart(2, "0");
      const at = (by, t) => { const d = t ? new Date(t) : null; return [by || "", d && !isNaN(d) ? z(d.getDate()) + "/" + z(d.getMonth() + 1) + "/" + String(d.getFullYear()).slice(2) + " " + z(d.getHours()) + ":" + z(d.getMinutes()) : ""].filter(Boolean).join(" · "); };
      const H = st.hist, L = st.data.loan || {};
      const day = new Map(); if (H) for (const r of H) { if (r.area !== "Collection lines" || !r.detail || !r.detail.date) continue;   // newest first
        const k = String(r.detail.date).slice(0, 10), e = day.get(k) || {}; if (r.kind === "add" || r.kind === "import") e.first = r.person; if (r.kind === "change" && !e.who) e.who = r.person; day.set(k, e); }
      const logC = c => { const b = day.get(String(c.posted_on || c.coll_date).slice(0, 10)), w = (c.by || c.at) ? at(c.by, c.at) : (b && b.first) || ""; return w + (b && b.who ? (w ? " · " : "") + "changed by " + b.who : ""); };
      const logL = () => { if (!H) return ""; const ls = H.filter(r => r.area === "Loans"), fi = ls.filter(r => r.kind === "add" || r.kind === "import").pop(), ch = ls.find(r => r.kind === "change");
        const w = fi ? at(fi.person, fi.at) + (fi.kind === "import" ? " · imported" : "") : ""; return w + (ch ? (w ? " · " : "") + "changed by " + ch.person : ""); };
      const amt = Number(L.loan_amount != null ? L.loan_amount : f.amount) || 0; let run = amt;
      const rows = cs.slice().sort((a, b) => a.coll_date < b.coll_date ? -1 : a.coll_date > b.coll_date ? 1 : (+a.line_no || 0) - (+b.line_no || 0));
      const showLog = !!H || cs.some(c => c.by || c.at);
      return h("div", { class: "ln2-ledw" }, h("table", { class: "cp-t ln2-led" },
        h("thead", {}, h("tr", {}, h("th", { title: "Collected on: the day the money came" }, "Collected Dt"), h("th", { title: "The Collections sheet's date: when it went into the accounts (migration 143)" }, "Posting Date"), h("th", {}, "Sl.No"), h("th", {}, "Particulars"), h("th", { class: "n" }, "Loan"), h("th", { class: "n" }, "Receipt"), h("th", { class: "n" }, "Balance"), showLog && h("th", {}, "Log"))),
        h("tbody", {},
          h("tr", {}, h("td", {}, sd(L.loan_date || f.date)), h("td", {}, ""), h("td", {}, ""), h("td", {}, "Loan" + (L.narration ? " · " + L.narration : "")), h("td", { class: "n" }, F(amt)), h("td", {}, ""), h("td", { class: "n" }, F(amt)), showLog && h("td", { class: "ln2-log" }, logL())),
          rows.map(c => { run -= Number(c.amount) || 0;
            return h("tr", {}, h("td", {}, sd(c.coll_date)), h("td", { class: c.posted_on && c.posted_on !== c.coll_date ? "" : "s" }, c.posted_on ? sd(c.posted_on) : ""), h("td", {}, c.line_no == null ? "" : String(c.line_no)),
              h("td", {}, [MODE_TXT[c.mode] || c.mode || c.book || "", c.narration || ""].filter(Boolean).join(" · ")),
              h("td", {}, ""), h("td", { class: "n" }, F(c.amount)), h("td", { class: "n" + (run < 0 ? " neg" : "") }, F(run)), showLog && h("td", { class: "ln2-log" }, logC(c))); })),
        h("tfoot", {}, h("tr", {}, h("td", {}, cs.length + (cs.length === 1 ? " receipt" : " receipts")), h("td", {}, ""), h("td", {}, ""), h("td", {}, ""), h("td", { class: "n" }, F(amt)), h("td", { class: "n" }, F(coll)),
          h("td", { class: "n" + (amt - coll < 0 ? " neg" : "") }, F(amt - coll)), showLog && h("td", {}, "")))));
    };
    const statusBody = () => {
      const st = f.stat;
      if (!st || st.id !== f.id || st.v !== f.version) {
        const me = f.stat = { id: f.id, v: f.version, data: null, err: "", hist: null };
        const canH = state.me && ["admin", "manager"].includes(state.me.role);   // the Log, as in Loan detail
        Promise.all([sb.rpc("rpt_loan_detail", { p_loan: f.id, p_ason: todayISO(), p_company: co.id }),
          canH ? sb.rpc("rpt_loan_history", { p_loan: f.id }) : Promise.resolve({ data: null })]).then(([{ data, error }, hh]) => {
          if (f.stat !== me) return; if (error) me.err = niceError(error); else { me.data = data || {}; me.hist = (hh && !hh.error && hh.data) || null; } redraw(); });
        return h("div", { class: "s", style: "padding:10px 12px" }, "Loading...");
      }
      if (st.err) return h("div", { class: "err" }, st.err);
      if (!st.data) return h("div", { class: "s", style: "padding:10px 12px" }, "Loading...");
      const F = n => nfLoan(Number(n) || 0), t = todayISO(), sd = x => String(x || "").slice(8, 10) + "/" + String(x || "").slice(5, 7) + "/" + String(x || "").slice(2, 4);
      const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
      const ds = st.data.dues || [], cs = st.data.collections || [];
      const ok = x => +x.paid + +(x.short || 0) >= +x.amount, paidN = ds.filter(ok).length, od = ds.filter(x => x.due_date <= t && !ok(x));   // small short counts as paid (migration 144)
      const odAmt = od.reduce((a, x) => a + (+x.amount - +x.paid), 0), tot = ds.reduce((a, x) => a + +x.amount, 0), coll = cs.reduce((a, x) => a + +x.amount, 0);
      const stTxt = x => {
        if (ok(x)) { const late = x.paid_on ? days(x.due_date, x.paid_on) : 0; return [h("span", { class: "cp-ok" }, "✓ " + sd(x.paid_on).slice(0, 5)), late > 0 ? h("span", { class: "s" }, " +" + late + "d") : null,
          +x.short > 0 ? h("span", { class: "s" }, " · short " + F(x.short)) : null]; }
        if (x.due_date <= t) return h("span", { class: "neg" }, (+x.paid ? "Part · " : "") + days(x.due_date, t) + "d late");
        return h("span", { class: "s" }, +x.paid ? "Part paid" : "–"); };
      return h("div", { class: "ln2-stat" },
        h("div", { class: "cp-chips" }, h("span", {}, "Paid ", h("b", {}, paidN + "/" + ds.length)),
          odAmt > 0 && h("span", { class: "neg" }, odW() + " ", h("b", {}, F(odAmt)), " (" + od.length + ")"),
          h("span", {}, "Collected ", h("b", {}, F(coll))), h("span", {}, "Balance ", h("b", { class: f.amount - coll < 0 ? "neg" : "" }, F(f.amount - coll)))),
        h("div", { class: "ln2-stat2" },
          h("div", {}, h("div", { class: "ln2-cap" }, "Dues as on " + sd(t)),
            h("table", { class: "cp-t" }, h("thead", {}, h("tr", {}, h("th", {}, "No"), h("th", {}, "Date"), h("th", { class: "n" }, "Due"), h("th", { class: "n" }, "Paid"), h("th", {}, ""))),
              h("tbody", {}, (DMk => ds.map(x => h("tr", { class: (ok(x) ? "done" : x.due_date <= t ? "late" : "") + " " + DMk.row(x) },
                h("td", {}, DMk.no(h, x)), h("td", {}, sd(x.due_date)), h("td", { class: "n" }, F(x.amount)), h("td", { class: "n" }, +x.paid ? F(x.paid) : ""), h("td", {}, stTxt(x)))))(dueMarks(ds, t))),   // 182 the as-on line / coloured numbers (loanpop.js)
              h("tfoot", {}, h("tr", {}, h("td", {}, ""), h("td", {}, "Total"), h("td", { class: "n" }, F(tot)), h("td", { class: "n" }, F(ds.reduce((a, x) => a + +x.paid, 0))), h("td", {}, ""))))),
          h("div", {}, h("div", { class: "ln2-cap" }, "Loan ledger · " + cs.length + (cs.length === 1 ? " receipt" : " receipts")),
            ledgerTable(st, cs, coll))),
        f.dirty && h("div", { class: "s cp-note" }, "Shows the loan as saved; the changes being typed are not included."));
    };
    // the tabs under it: Dues, Payout, Shares (Common company with branches), Accounting, Status (a saved loan)
    const tabsCard = () => {
      // laptop / tablet: Dues and Status; Payout / Accounting only when the company chooses the payout each time (the
      // shares are the Split shares window)
      // (owner: "keep the tabs - Accounting, Shares - so the user can go and check"; the Split shares window still opens after Narration)
      const tabs = [["dues", "Dues (" + cnt + ")"], payChoose && ["pay", "Payout"], branches.length > 0 && ["shares", "Shares"], ["acc", "Accounting"], f.id && ["stat", "Status"]].filter(Boolean);
      const tab = tabs.some(t => t[0] === f.tab) ? f.tab : "dues";
      ui.tabKeys = tabs.map(t => t[0]);   // Alt+1 .. Alt+4
      const mark = k => k === "dues" ? diff === 0 && cnt > 0 : k === "pay" ? payDiff === 0 && !badPay : k === "shares" ? okShare : true;
      return h("div", { class: "card ln2-rp" },
        h("div", { class: "ln2-tabs" }, tabs.map(([k, t]) => h("button", { class: "ln2-tab" + (tab === k ? " on" : ""), onclick: () => set({ tab: k }) },
          t, !mark(k) && h("span", { class: "ln2-dot", title: "Needs attention" })))),
        tab === "dues" && [h("div", { class: "ln2-ph" }, status(diff === 0 && cnt > 0, diffText), duesTools()), h("div", { class: "ln2-body" }, duesTable())],
        tab === "pay" && [h("div", { class: "ln2-ph" }, status(payDiff === 0, payDiffText), payTools()), h("div", { class: "ln2-body" }, payBody())],
        tab === "shares" && [h("div", { class: "ln2-ph" }, status(okShare, remText), sharesTools()), h("div", { class: "ln2-body" }, sharesBody())],
        tab === "acc" && h("div", { class: "ln2-body", style: "padding:10px 12px" }, accBody()),
        tab === "stat" && h("div", { class: "ln2-body", style: "padding:8px 12px" }, statusBody()));
    };

    // owner: "Loan of <date> - make it readable": the customer, then what the loan is
    const pName = (ui.parties.find(p => p.id === f.party) || {}).name || "";
    const wday = d => d ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(d + "T00:00:00Z").getUTCDay()] + ", " : "";
    const title = f.id ? (pName || "Loan") : "New loan";
    const subTitle = f.id ? "Loan " + R(f.amount) + " on " + wday(f.date) + fmtD(f.date) + " · " + cnt + (cnt === 1 ? " due " : " dues ") + repeatText(f).toLowerCase()
      : pName ? "For " + pName : "";
    const chipEl = () => h("div", { class: "ln2-st " + (bad ? "bad" : "ok") }, bad ? problem : "Ready to save");
    // Close · Save & close · Save (web/leave.js); Save keeps the loan open
    const saveBtn = () => post ? footButtons(h, { canSave: !bad, why, saving: f.saving, onSave: () => save(), onSaveClose: () => save(true), onClose: ui.cancel })
      .map(b => (b.textContent === WORDS.save || b.textContent === "Saving..." ? (b.classList.add("ln2-save"), b.dataset.k = "save") : 0, b)) : h("button", { class: "btn sec", onclick: ui.cancel }, WORDS.close);
    const delBtn = () => f.id && canDelete() && h("button", { class: "btn sec", style: "color:var(--bad)", onclick: del }, "Delete loan");
    const msgs = () => [f.err && h("div", { class: "err" }, f.err), yc.msg && !oldYear && h("div", { class: "err" }, yc.msg),
      post && oldYear && h("div", { class: "err" }, "No a/c posting - old financial year (before " + fmtD(curY.start_date) + "). Save changes the loan and its dues only; the accounts stay as they are."),
      !post && h("div", { class: "warn" }, "You can view loans but not change them (view-only access).")];
    // Mediator (company setting "Show Mediator on loans", migration 032): a note only, nothing is posted
    const showMed = !!co.show_mediator || !!f.medName || f.medAmt > 0;
    const medIn = () => {
      const listId = "ln2-medlist";
      return h("label", { class: "ln2-lbl" }, "Mediator",
        h("input", { "data-k": "med", list: listId, value: f.medName, maxlength: 80, placeholder: "Name (or choose)", disabled: !post, autocomplete: "off",
          onchange: e => set({ medName: e.target.value }) }),
        h("datalist", { id: listId }, (ui.mediators || []).map(n => h("option", { value: n }))));
    };
    const medAmtIn = () => lbl("Mediator amount", numIn("medamt", f.medAmt, v => set({ medAmt: v })));
    const narIn = () => lbl("Narration (optional)", h("input", { "data-k": "nar", value: f.narration, maxlength: 200, disabled: !post, onchange: e => set({ narration: e.target.value }) }));
    // laptop / tablet: the title and EVERY button in ONE top line (owner: "uniform like Collections: save / close buttons in the top area")
    const crumbs = h("div", { class: "ln2-head" },
      h("div", { class: "ln2-tt" }, h("div", { class: "ln2-title" }, editBtn(ui), " ", title),
        subTitle && h("div", { class: "s ln2-sub" }, subTitle)),
      h("div", { class: "row ln2-acts" }, chipEl(), keysButton(h, ui, render, "Loan - keys", LOAN_KEYS), delBtn(), saveBtn()));

    // ===== laptop and tablet: the details down the left, the tabs on the right; both fit the window (only the lists scroll) =====
    if (L === "web" || L === "tablet") {
      setTimeout(fitLoan, 0);
      if (!f.focused && post) { f.focused = true; setTimeout(() => { const d = document.querySelector('.ln2 .dtb-in[data-dk="date"]'); if (d) d.focus(); }, 0); }
      return h("div", { class: "ln2 " + L }, crumbs, msgs(), h("div", { class: "ln2-two" }, details(), tabsCard()));
    }

    // ===== phone: wizard =====
    const steps = [["party", "Loan details"], ["amounts", "Dues"], payChoose && ["pay", "Payout"], branches.length && ["shares", "Shares"], ["review", "Review and save"]].filter(Boolean);
    const si = Math.min(f.step, steps.length - 1), sk = steps[si][0];
    if (f.sched) {
      return h("div", { class: "ln2 phone" },
        h("div", { class: "ln2-ph" }, h("div", { class: "ln2-title grow" }, "Edit dues"), h("button", { class: "btn sec", onclick: () => set({ sched: false }) }, "Done")),
        status(diff === 0 && cnt > 0, diffText), h("div", { class: "s", style: "margin:4px 0 8px" }, "Eff. interest " + effText),
        h("div", { class: "card ln2-panel" }, duesTable()), duesTools());
    }
    const rowKV = (k, v) => h("div", { class: "ln2-kv" }, h("span", { class: "s" }, k), h("span", {}, v));
    return h("div", { class: "ln2 phone" },
      h("div", { class: "ln2-ph" }, editBtn(ui), h("span", { class: "s grow", style: "text-align:right" }, "Step " + (si + 1) + " of " + steps.length)),
      h("div", { class: "ln2-title" }, steps[si][1]),
      h("div", { class: "ln2-steps" }, steps.map((s, i) => h("span", { class: i <= si ? "on" : "" }))),
      msgs(),
      sk === "party" && details(),
      // DUES STEP (owner, 30/12/2026: "Review full Loan entry. I found it ODD on Loan Dues"): the Number of dues box on this
      // step, the summary, then the dues themselves (dates and amounts can be changed here: no separate Edit dues page)
      sk === "amounts" && [
        dueNote && h("div", { class: "ln2-note " + (cnt > 100 ? "bad" : "warn") }, dueNote),
        h("div", { class: "card ln2-dsum" },
          h("div", { class: "ln2-dn" }, lbl("Number of dues", nIn()), h("div", { class: "ln2-dr" }, h("div", { class: "s" }, "Repeat"), h("b", {}, repeatText(f)))),
          h("div", { class: "ln2-big" }, dueHead),
          cnt > 0 && h("div", { class: "s" }, "First due " + fmtD(rows0[0].date) + " · last due " + fmtD(rows0[cnt - 1].date) + " · Eff. interest " + effText),
          status(diff === 0 && cnt > 0, diffText),
          f.edited && h("div", { class: "ln2-note warn" }, "Schedule was edited by hand.")),
        // the dues, one short line each (No · Day · Date · Amount); Edit dues = the full editor (dates, amounts, Desc, Pr.Name, add / regenerate)
        cnt > 0 && h("div", { class: "card ln2-dlist" },
          rows0.map((r, i) => h("div", { class: "ln2-dl" }, h("span", { class: "s" }, String(i + 1)), h("span", { class: "s" }, wday(r.date).slice(0, 3)),
            h("span", { class: "grow" }, fmtD(r.date)), h("b", {}, R(r.amt)))),
          h("div", { class: "ln2-dl tot" }, h("span", {}), h("span", {}), h("span", { class: "grow" }, "Total · " + cnt + " dues"), h("b", {}, R(rows0.reduce((a, r) => a + (Number(r.amt) || 0), 0))))),
        h("button", { class: "ln2-btn blue wide", onclick: () => set({ sched: true }) }, cnt > 0 ? "\u270E Edit dues (dates, amounts, Desc, Pr.Name)" : "Edit dues")],
      sk === "shares" && [status(okShare, remText), sharesTools(), h("div", { class: "card ln2-panel" }, sharesBody())],
      sk === "pay" && [h("div", { class: "ln2-blue box" }, "Net payout ", h("b", {}, R(net)), ". Default is full cash. Split it across accounts if needed."),
        status(payDiff === 0, payDiffText), h("div", { class: "card ln2-panel" }, payBody()), payTools()],
      sk === "review" && [
        h("div", { class: "card" }, rowKV("Customer", party ? party.name : "-"), rowKV("Loan date", fmtD(f.date)), f.eff && rowKV("Effective date", fmtD(f.eff)), rowKV("Loan", R(f.amount)), rowKV("Repeat", repeatText(f)),
          rowKV("Dues", dueHead), rowKV("Net payout", R(net)), rowKV("Paid by", payHead), rowKV("Eff. interest", effText),
          branches.length > 0 && rowKV("Shared with", branches.filter((b, i) => pctList[i] > 0).length + " branches")),
        h("div", { class: "card" }, h("b", {}, "Accounting entries on save"), accBody()), delBtn()],
      h("div", { class: "ln2-pfoot" },
        h("div", { class: "row" }, h("div", { class: "grow" }, h("div", { class: "s" }, "Net payout"), h("b", { class: "ln2-net" }, R(net))), chipEl()),
        h("div", { class: "row", style: "margin-top:8px;flex-wrap:nowrap" },
          h("button", { class: "btn sec", style: "width:96px", disabled: si === 0, onclick: () => set({ step: si - 1 }) }, "Back"),
          sk === "review" ? (post ? [h("button", { class: "btn sec grow", disabled: !!f.saving, onclick: () => save(true) }, WORDS.saveClose), h("button", { class: "btn grow", disabled: !!f.saving, onclick: () => save() }, f.saving ? "Saving..." : WORDS.save)]
              .map(b => (gate(b, why, { busy: f.saving }), b)) : h("span", { class: "grow" }))
            : h("button", { class: "btn grow", onclick: () => set({ step: si + 1 }) }, "Next"))));
  }

  // Enter = the next field, in the form's order (Loan date, Loan type, Customer, amounts, Mediator,
  // Number of dues, Narration, then the DUES (owner: "Narration: Enter -> focus to Dues"), then Save); Up = the field before. `from` = a data-k / data-dk name or an element
  const FIELDS = ".ln2 .ln2-det .dtb-in:not([disabled]), .ln2 .ln2-det button.ln2-party:not([disabled]), .ln2 .ln2-det select:not([disabled]), "
    + ".ln2 .ln2-det input:not([type=date]):not(.dtb-in):not(.dtb-native):not([disabled]), .ln2 .ln2-body .dtb-in:not([disabled]), .ln2 .ln2-body input:not([type=date]):not(.dtb-in):not(.dtb-native):not(.ln2-dx):not([disabled])";
  function goNext(from) {
    const el = typeof from === "string" ? document.querySelector('.ln2 [data-k="' + from + '"], .ln2 .dtb-in[data-dk="' + from + '"]') : from;
    if (!el) return;
    // Desc -> Pr.Name -> the next due (as Enter on the amount)
    if (el.classList && el.classList.contains("ln2-dx")) { const k = el.dataset.k, i = k.slice(2);
      if (k.startsWith("dx")) { const p = document.querySelector('.ln2 [data-k="dp' + i + '"]'); if (p) { p.focus(); p.select(); return; } }
      goNext("da" + i); return; }
    const toSave = () => { const s = document.querySelector(".ln2-save:not([disabled])"); if (s) s.focus(); };   // the end: Save (Enter saves)
    if (el.dataset.k === "nar") {   // on to the first due (the Dues tab opens); no dues: Save
      const ui = state.ui.loans, f = ui && ui.form;
      // laptop / tablet (owner: "after Narration Enter → the Split shares window"): the shares window (Common), the payout
      // window (company "Choose each time"), then Save; the dues are a list (✎ Change dues / F2 to change them)
      if (layout() !== "phone" && ui && ui.afterNar && !(f && f.duesEdit)) { if (f && f.narration !== el.value) { f.narration = el.value; f.dirty = true; } ui.afterNar(); return; }
      const first = () => document.querySelector('.ln2 .ln2-body .dtb-in[data-dk="dd0"]:not([disabled])');
      if (f && f.tab && f.tab !== "dues") { if (f.narration !== el.value) f.narration = el.value; f.tab = "dues"; render(); }
      const d = first(); if (d) { d.focus(); d.select && d.select(); } else toSave();
      return;
    }
    const all = [...document.querySelectorAll(FIELDS)], i = all.indexOf(el), n = all[i + 1];
    if (i >= 0 && n && !(el.closest(".ln2-det") && !n.closest(".ln2-det"))) { n.focus(); if (n.select) n.select(); }
    else if (i >= 0 && !el.closest(".ln2-det") && el.closest('[class*="ln2-dcol"], .ln2-dr')) toSave();   // after the last due
  }
  // Up arrow = back to the previous stop (owner), in the details block and on a due amount (a date box keeps Up = a day later)
  function goPrev(el) {
    const all = [...document.querySelectorAll(FIELDS)], i = all.indexOf(el), p = all[i - 1];
    if (i > 0 && p && !!p.closest(".ln2-det") === !!el.closest(".ln2-det")) { p.focus(); if (p.select) p.select(); return true; }
    return false;
  }
  // keys on the loan form: Ctrl+S / F10 save, Esc goes back (not while a list or menu is open), Enter next field, Alt+1..4 the right-side tabs;
  // on the list: N = new loan
  document.addEventListener("keydown", e => {
    const ui = state.ui.loans;
    if (state.view !== "loans" || !ui || document.querySelector(".modal")) return;
    if (ui.mode === "list") {
      const t = e.target, typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT");
      if ((e.key === "n" || e.key === "N") && !typing && !e.ctrlKey && !e.altKey && !e.metaKey && canPost()) { e.preventDefault(); openForm(ui, null); }
      return;
    }
    if (ui.mode !== "form" || !ui.form) return;
    if (e.key === "F2" && !e.ctrlKey && !e.altKey && ui.changeDues) { e.preventDefault(); ui.changeDues(); }
    else if (e.altKey && (e.key === "q" || e.key === "Q") && ui.fillChq) { e.preventDefault(); ui.fillChq(); }
    else if (e.key === "F10" && e.shiftKey) { e.preventDefault(); ui.save && ui.save(true); }
    else if (e.key === "F10" || ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S"))) { e.preventDefault(); ui.save && ui.save(); }
    // ESC (owner: "Esc always cancels; in any edit or entry screen double Esc goes back to Home"): a menu / the keys list
    // first; then a loan being changed or typed is DROPPED without a question (a blank NEW loan; "Cleared · Undo" for a few
    // seconds brings it back); on a blank new loan Esc asks for a second Esc, which goes Home (app.js escTwice)
    else if (e.key === "Escape") { e.preventDefault(); if (ui.form.menu) { ui.form.menu = ""; render(); } else if (ui.keysOpen) { ui.keysOpen = false; render(); }
      else { const f = ui.form;
        if (f.saving) return;
        if (f.id || f.dirty) { ui.form = blankForm(); ui.mode = "form"; ui.focusNew = false; render();
          if (f.dirty) toast((f.id ? "Changes to the loan" : "The new loan") + " cleared, not saved", () => { ui.form = f; state.toast = null; render(); }); }
        else if (window.escTwice) window.escTwice(); else if (ui.cancel) ui.cancel(); } }
    else if (e.altKey && /^[1-5]$/.test(e.key) && ui.tabKeys) { const k = ui.tabKeys[Number(e.key) - 1];
      if (k) { e.preventDefault(); const a = document.activeElement, fk = a && a.dataset && (a.dataset.k || a.dataset.dk);
        ui.form.tab = k; render();      // the cursor stays where it was
        if (fk) { const n = document.querySelector('.ln2 [data-k="' + fk + '"], .ln2 .dtb-in[data-dk="' + fk + '"]'); if (n) n.focus(); } } }
    else if (e.key === "ArrowUp" && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      const t = e.target;
      if (!t || !t.closest || !t.closest(".ln2") || t.classList.contains("dtb-in") || t.tagName === "TEXTAREA") return;
      if (!(t.closest(".ln2-det") || t.classList.contains("c-amt"))) return;
      if (t.tagName === "INPUT" && t.list && t.value) return;   // the Mediator name box: Up walks its suggestions
      if (goPrev(t)) e.preventDefault();
    }
    else if (e.key === "Enter" && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      const t = e.target;
      if (!t || !t.closest || !t.closest(".ln2") || t.tagName === "BUTTON" || t.tagName === "TEXTAREA" || t.classList.contains("dtb-in")) return;
      e.preventDefault(); goNext(t);
    }
  });
  // laptop / tablet: the two panes take the height left between the title and the footer
  function fitLoan() {
    const two = document.querySelector(".ln2 .ln2-two"); if (!two) return;
    const z = window.appZoom || 1, foot = document.querySelector(".ln2 .ln2-foot");
    two.style.height = "auto";
    const top = two.getBoundingClientRect().top, fh = foot ? foot.getBoundingClientRect().height : 0;
    const left = window.innerHeight - top - fh - 34 * z;
    two.style.height = Math.max(left, 340 * z) / z + "px";
    // the details on the left NEVER scroll (owner): tighter steps (t1 smaller boxes and gaps, t2 smaller still) until they fit
    // t3 (owner: "we have bigger screen but still it is sloppy - no need for scroll bars", a large text size): Loan date,
    // Effective date and Loan type on one line, and the Net paid box on one line under the figures
    const det = two.querySelector(".ln2-det"), uiL = state.ui.loans, fL = uiL && uiL.form;
    if (det && fL) {
      if (fitLoan.reset) { fitLoan.reset = false; det.classList.remove("t1", "t2", "t3"); fL.tight = 0; }
      while (det.scrollHeight > det.clientHeight + 1 && (fL.tight || 0) < 3) { if (fL.tight) det.classList.remove("t" + fL.tight); fL.tight = (fL.tight || 0) + 1; det.classList.add("t" + fL.tight); }
    }
    // shares: one line per branch, smaller rows (s1, s2) until every branch fits without a scroll bar
    const shB = two.querySelector(".ln2-body:has(.ln2-shwrap)");
    if (shB) { shB.classList.remove("s1", "s2");
      for (const c of ["s1", "s2"]) { if (shB.scrollHeight <= shB.clientHeight + 1) break; shB.classList.remove("s1"); shB.classList.add(c); } }
    // dues: as many short columns as needed to show every due without scrolling (at most what fits across the pane)
    const ui = state.ui.loans, f = ui && ui.form, body = two.querySelector(".ln2-body"), col = two.querySelector(".ln2-dcol"), row = two.querySelector(".ln2-dcol .ln2-dr");
    if (!f || !body || !col || !row) return;
    const n = two.querySelectorAll(".ln2-dcol .ln2-dr").length, hd = col.querySelector(".ln2-dh");
    const note = body.querySelector(".ln2-note"), bh = body.getBoundingClientRect().height - (note ? note.getBoundingClientRect().height + 8 * z : 0) - (hd ? hd.getBoundingClientRect().height : 0) - 6 * z;
    // STRICTLY NO SCROLL BAR (owner): first as many columns as fit across; when they still do not fit, smaller rows (d1),
    // then narrower columns without the Day and the calendar button (d2), then the smallest (d3); only a very long list scrolls
    // the pane's size WITH its scroll bar (offsetWidth / offsetHeight): clientWidth changes when the scroll bar comes and goes,
    // which made "a new size" -> back to 1 column -> scroll bar -> 2 columns -> no scroll bar -> ... for ever (owner: "loan
    // entries near the dues are flickering continuously till we press Esc", a 20-due weekly loan)
    const sizeKey = n + ":" + Math.round(body.offsetWidth) + "x" + Math.round(body.offsetHeight) + (f.duesEdit ? ":e" : "");
    // and never more than 8 fitting redraws in a row (a safety stop: a layout that cannot settle stays as it is)
    const now = Date.now(); if (now - (fitLoan.t0 || 0) > 1500) { fitLoan.t0 = now; fitLoan.n = 0; }
    const again = () => { if (++fitLoan.n <= 8) render(); };
    if (fitLoan.reset || f.dfitKey !== sizeKey) { f.dfitKey = sizeKey; if (f.dfit) { f.dfit = 0; f.dcols = 1; again(); return; } }
    // getBoundingClientRect and clientWidth both in the page's own pixels (the Aa zoom is on body)
    const rw = x => x.getBoundingClientRect().width, cw = rw(body.closest(".ln2-body") || body);
    const fitRows = Math.max(1, Math.floor(bh / row.getBoundingClientRect().height));
    const maxC = Math.max(1, Math.floor((cw + 10 * z) / (rw(col) + 10 * z)));
    const need = Math.ceil(n / fitRows), want = Math.max(1, Math.min(maxC, need));
    if (want !== (f.dcols || 1)) { f.dcols = want; again(); return; }
    if (need > maxC && (f.dfit || 0) < 3) { f.dfit = (f.dfit || 0) + 1; f.dfitKey = sizeKey; again(); }
  }
  window.addEventListener("resize", () => { if (state.view === "loans") { fitLoan.reset = true; fitLoan(); } });
  let lastLayout = layout();
  window.addEventListener("resize", () => { const l = layout(); if (l !== lastLayout) { lastLayout = l; if (state.view === "loans") render(); } });

  // ---------- the page ----------
  return function loansPage() {
    // LOANS OPENS ON A NEW LOAN (owner agreed: "loan direct launch"): from the menu / Alt+L / Alt+N the screen starts with a blank
    // New loan form; "‹ Loans" shows the recent loans and the search. A calendar day still opens its list (openLoans sets mode list)
    const ui = (state.ui.loans ||= { mode: "list", rows: null, q: "", error: "", fresh: true });
    if (ui.coId !== state.company.id) Object.assign(ui, { coId: state.company.id, mode: "list", rows: null, listStarted: false, staticStarted: false, staticDone: false, form: null, q: "", fresh: !ui.day });
    if (ui.openId) { const id = ui.openId; ui.openId = null; ui.fresh = false; ui.mode = "form"; ui.form = null; setTimeout(() => openForm(ui, id), 0); }   // Recent entries: that loan
    if (ui.fresh) { ui.fresh = false; if (canPost()) { ui.mode = "form"; ui.form = blankForm(); } }
    loadStatic(ui);
    if (ui.mode === "form") {
      if (!ui.staticDone || !ui.form) return h("div", {}, h("h2", {}, "Loan"), h("div", { class: "card" }, ui.error ? h("div", { class: "err" }, ui.error) : "Loading..."));
      return formView(ui);
    }
    if (ui.mode === "pick" && ui.pick && layout() !== "phone") return pickView(ui);
    return listView(ui);
  };
}
