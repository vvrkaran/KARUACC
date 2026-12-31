// Loan reports (Work > Loan reports; migration 048). Built from the old DOS reports (Loan Status, Loan Balance Only,
// Loan Dues Status, Collections report / summary, Weekly Due report, Closed Loans) plus new ones:
//   Loan status     every loan as on a date, under its Line: dues till then, paid, pending, balance (Full / Balance only)
//   Line balances   one line per Line (collection route): loans, given, collected, balance, overdue
//   Forecast        what is still to come in, week by week or month by month (first row: already overdue)
//   NPA             LIVE / NPA (migration 059): a running loan is NPA when its oldest unpaid due is more than N days late
//                   (App setting npa_days, one number per workspace) or marked by hand; the reports show Live loans and say what NPA left out; plus ageing
//   Loan detail     one loan: each due with paid / still to pay / paid on / days late, and its collections
//   Collections     the receipts of a period by date, line or customer, with Cash / bank totals
//   Closed loans    loans fully collected, when, and how early or late against the last due
// Dues are paid OLDEST FIRST from what was collected (as on the Collections screen). Read only, every role.
import { excelBtn } from "./excel.js";   // ⬇ Excel beside Print (Alt+X)
import { loanNote, noteText, amtShort } from "./loannote.js";
import { GROUPS, setGroups, groupChips, groupOk } from "./loangroups.js";   // 182 the loan groups A1 … C2: one place for every report   // the short loan note "10/08–25/01/27 · 2WK · 20L · 9(12) 1↓"
import { dateBox, periodQuick, weekStartOf, weekDayNames } from "./datebox.js";
import { pmText, paText, loanRates, stopPM, pmSigned } from "./rate.js";
import { nf, nfu, nfLoan, unitNote, getDisplay, setDisplay, paiseSwitch, paidInOk, odW } from "./display.js";   // figures: Settings > Figures
import { grid, filterBar, coCtx } from "./grid.js";     // the standard report grid (TBrowse) and filter bar
import { popup, textHas } from "./popup.js";
import { loanPop as loanPopUp, loanBtn, dueMarks } from "./loanpop.js";   // the dues / receipts pop-up of one loan              // the standard pop-up
import { printAsk } from "./print.js";
import { repSwitch } from "./repswitch.js";
import { FU, FU_GROUPS, FU_STATES, fuGroupOk, fuStateOk, fuLabel, fuText, fuCls } from "./followup.js";   // the follow-up analyser's words (migration 145)
// a collection's MODE (collections.pay_mode) in words; CHEQUE is called "Bank" (owner)
const MODE_TXT = { CASH: "Col Ac", RTGS: "RTGS", CHEQUE: "Bank", GPAY: "GPay", RELOAN: "ReLoan" };   // only Bank / Col Ac are used now (migration 131)
const modeName = m => MODE_TXT[m] || m || "";
// WHO ENTERED A COLLECTION (owner: "in each line of collection I need who entered it with user name / date time, small fonts"):
// rpt_loan_detail gives by (user name) and at (collections.created_at); shown small: "kumar · 23/12/26 10:15"
const byAt = c => { if (!c || (!c.by && !c.at)) return ""; const t = c.at ? new Date(c.at) : null, z = n => String(n).padStart(2, "0");
  return [c.by || "?", t && !isNaN(t) ? z(t.getDate()) + "/" + z(t.getMonth() + 1) + "/" + String(t.getFullYear()).slice(2) + " " + z(t.getHours()) + ":" + z(t.getMinutes()) : ""].filter(Boolean).join(" · "); };   // the report title = the switcher to every report          // Print: leave out private details (rates, activity)
export function makeLoanReportsPage(env) {
  const { h, sb, state, render, niceError, picker } = env;
  const TABS = [["status", "Loan status"], ["health", "Loan health"], ["follow", "Follow-up"], ["lines", "Line status"], ["forecast", "Forecast"], ["npl", "NPA"], ["wo", "Written off"], ["detail", "Loan detail"], ["ledger", "Loan ledger"], ["sum", "Loans & Collections"], ["coll", "Collections"], ["closed", "Closed loans"]];
  const pad = n => String(n).padStart(2, "0");
  const isoOf = d => d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate());
  const P = s => { const [y, m, d] = String(s).split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const todayISO = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  const addDays = (s, n) => { const d = P(s); d.setUTCDate(d.getUTCDate() + n); return isoOf(d); };
  const addMonths = (s, n) => { const d = P(s); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); return isoOf(d); };
  const days = (a, b) => Math.round((P(b) - P(a)) / 86400000);       // b - a
  const fD = s => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "");
  const fDs = s => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(2, 4) : "");
  const fDm = s => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) : "");
  // a loan as on the Collections entry screen: the loan date as 6 digits and its repeat (160226 14D, 050126 MLY)
  const loanD = r => (r.loan_date ? r.loan_date.slice(8, 10) + r.loan_date.slice(5, 7) + r.loan_date.slice(2, 4) : "") +
    (!r.frequency ? "" : r.frequency === "MONTHLY" ? " MLY" : " " + (d => d === 14 ? "2WK" : d + "D")(r.every_days || 1));
  const mon = s => P(s).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
  const dm = s => P(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const N = v => Number(v) || 0;
  // U: a summary tab (Loan status, Line balances, Forecast, NPL): figures follow Settings > Figures > Show in
  // (lakhs etc.); Loan detail, Collections, Closed loans and the collection list stay in rupees
  let U = false;
  const M = n => (U ? nfu(N(n)) : nf(Math.round(N(n))));   // whole rupees (loans and collections are whole rupees)
  const Mz = n => (Math.round(N(n)) ? M(n) : "");
  const num2 = r => (r == null ? "n/a" : (r * 100).toFixed(2));
  const pct2 = r => (r == null ? "" : (r * 100).toFixed(2) + "%");   // a rate per month, the column title says which
  const pct = (a, b) => (N(b) ? Math.round(N(a) * 1000 / N(b)) / 10 + "%" : "");
  const phone = () => window.innerWidth / (window.appZoom || 1) < 761;
  const typeOf = r => r.frequency === "MONTHLY" ? "Monthly" : ({ 1: "Daily", 7: "Weekly", 14: "Every 2 weeks", 15: "15 days", 10: "10 days" }[r.every_days] || "Every " + r.every_days + " days");
  const cust = r => r.customer;   // no customer code on screen (owner); typing it in a search still finds the customer
  // 📄 LOAN IN EVERY LOAN REPORT (owner, 28/12/2026: "in all Loan reports and pop-ups add this icon and give a link to the loan
  // details"): the customer cell of a loan row = the name and the small 📄 Loan button (the Loan detail pop-up as on the
  // report's as-on / To date); total and heading rows, and rows without a loan, keep the plain name
  // AS ON FROM THE REPORT (owner: "Loan details as on should be taken from the source report"): the report's As on date; the
  // From - To tabs (Collections, Loans & Collections) their To date
  const srcAsOn = () => { const u = state.ui.loanrep || {}; return (u.tab === "coll" || u.tab === "sum") && u.cto ? (u.cfrom && u.cto < u.cfrom ? u.cfrom : u.cto) : u.ason || todayISO(); };
  const custL = r => r && r.loan_id && !r._k && !r._tot && state.company
    ? h("span", {}, h("span", { class: "lr-cn", title: r.customer }, r.customer), loanBtn(h, () => { const u = state.ui.loanrep || {}; loanPopUp(env, "detail", r, srcAsOn(), state.company.id); }, r.customer), custBtn(r))
    : cust(r);
  // 👤 THE CUSTOMER (owner, 31/12/2026: "from Loan Status -> give link to open customers -> change customer details / line /
  // phone no"): beside the 📄 Loan button, for who may edit customers; opens the Customers form; after a save the report
  // reads again
  const custBtn = r => r.party_id && env.editCustomer && env.canEditCustomer && env.canEditCustomer()
    ? h("button", { class: "dl-ld dl-ico lr-cust noprint", type: "button", title: "Edit the customer " + (r.customer || "") + " (name, phone, line, area, address)", "aria-label": "Edit the customer",
        onclick: e => { e.stopPropagation(); e.preventDefault(); env.editCustomer(r.party_id, () => { const u = state.ui.loanrep; if (u) u.data = {}; render(); }); } }, h("span", { "aria-hidden": "true" }, "👤"))
    : null;
  const NOLINE = "(no line)";
  // NO LOAN NUMBERS on screen (owner: the old DOS program never showed one); a loan is its customer + loan date. A search still finds the number.
  const lineOf = r => r.line_name || NOLINE;
  // LIVE / NPA (migration 059): np = rpt_loan_npa rows by loan (NPA loans and loans marked by hand)
  let NP = new Map(), LR = null;
  // WRITTEN-OFF LOANS (migration 153; owner: "a mechanism to do write-off but rarely we should be able to collect"): the
  // register rows by loan (write-off date / amount / recovered / claim); such loans leave Loan status, Line balances,
  // Forecast and the NPA list (a strip says how many), Loan detail shows the write-off and its Undo
  let WO = new Map();
  const isNpa = r => !!(NP.get(r.loan_id) || {}).npa;
  // 181 THREE STATES (owner: "adapt this categorization in all reports"; Old arrears dropped): Live / Arrears / NPA by the
  // CLOSING DATE (last due) on the as-on date: ARREARS = closing date passed, not yet NPA (CL = closing date by loan from
  // rpt_loan_status, ASON = the report's as-on date)
  let CL = new Map(), ASON = "";
  const closingOf = r => r.last_due || CL.get(r.loan_id || r.id) || null;
  const isArr = r => !isNpa(r) && (r.balance == null || N(r.balance) > 0) && !!closingOf(r) && closingOf(r) < (ASON || todayISO());
  const lvOf = r => isNpa(r) ? "npa" : isArr(r) ? "arr" : "live";
  // 182 THE GROUP BUTTONS (loangroups.js; owner: "sub buttons - use same like Loan Health ... in all applicable loan
  // reports"): each report keeps its own choice (Loan status / Forecast start at All, Follow-up at A. Live, NPA at C)
  let HGM = new Map();
  const HG_DEF = { status: { s: "all", sub: "" }, follow: { s: "A", sub: "" }, forecast: { s: "all", sub: "" }, npl: { s: "C", sub: "" } };
  const hgF = ui => (ui.hgf ||= {})[ui.tab] ||= Object.assign({}, HG_DEF[ui.tab] || { s: "all", sub: "" });
  const hgBar = (ui, ids, opts) => groupChips(h, hgF(ui), ids, HGM, f => { ui.hgf[ui.tab] = f; render(); }, opts);
  const capital = r => Math.max(0, N(r.loan_amount) - N(r.interest) - N(r.documents) - N(r.collected));   // paid out, not back yet = EFF. LOSS
  const paidOut = r => N(r.loan_amount) - N(r.interest) - N(r.documents);
  // the NPA assumption (owner: "I want to see this assumption somewhere in the report")
  const ASSUME = "Assumption for NPA loans: the balance will NOT be collected. Eff. loss = paid out (loan − interest − documents) − collected so far (0 when the money paid out has come back). ";
  const ASSUME_RATE = "Rate if no more = effective interest on the money paid out against only the collections received so far (below zero = a loss).";
  // STATUS MARKS (Settings > Loans > Status marks, migration 193): words (as before) / a dot with the meaning as its tip / off
  const markAs = el => { const m = getDisplay().lmark || "words"; if (!el || m === "words") return el; if (m === "off") return null;
    return h("span", { class: "lr-dot " + el.className.replace("lr-tag", "").trim(), title: el.title ? el.textContent + ": " + el.title : el.textContent, "aria-label": el.textContent }, "●"); };
  const npaTag = r => markAs(npaTag0(r));
  const npaTag0 = r => { const x = NP.get(r.loan_id);
    if (!x) return isArr(r) ? h("span", { class: "lr-tag old", title: "Arrears: closing date " + fDs(closingOf(r)) + " passed (NPA after " + effNpaD() + " days)" }, "Arrears") : null;
    return x.npa ? h("span", { class: "lr-tag npa", title: x.hand === "NPA" ? "Marked NPA by hand" : "Closing date (last due) passed more than " + x.npa_days + " days ago: NPA by itself" }, x.hand === "NPA" ? "NPA ✋" : "NPA")
      : isArr(r) ? h("span", { class: "lr-tag old", title: "Arrears: closing date " + fDs(closingOf(r)) + " passed (NPA after " + effNpaD() + " days)" }, "Arrears")
      : x.hand === "LIVE" ? h("span", { class: "lr-tag live", title: "Kept live by hand" }, "Live ✋") : null; };
  // a branch only reads its share; NPA marks are set in the Common company (migration 061)
  const canMark = () => state.me && ["admin", "manager"].includes(state.me.role) && state.company && state.company.company_type !== "BRANCH";

  // ---------- LOAN ACTIVITY (owner: "Activity log should show in Loan Details: who entered the loan / changed it further /
  // who entered, deleted or changed each collection"; migration 077 rpt_loan_history; administrator and manager, not in a branch) ----------
  const canHist = () => state.me && ["admin", "manager"].includes(state.me.role) && state.company && state.company.company_type !== "BRANCH";
  const whenT = t => { const d = new Date(t); return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear() + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()); };
  const HF = { loan_amount: "loan amount", n_dues: "dues", every_days: "every (days)", loan_date: "loan date", first_due: "first due", party_id: "customer",
    mediator_name: "mediator", mediator_amount: "mediator amount", share_pct: "share %" };
  const hv = (k, v) => v == null || v === "" ? "–" : typeof v === "object" ? JSON.stringify(v) : (k === "amount" || k === "collected" || /amount|interest|documents/.test(k)) && !isNaN(Number(v)) ? nf(Math.round(Number(v))) : /date|due$/.test(k) && /^\d{4}-\d\d-\d\d/.test(String(v)) ? fD(String(v)) : String(v);
  const hDetail = r => { const d = r.detail; if (!d || typeof d !== "object") return "";
    return Object.entries(d).filter(([k]) => k !== "date" && k !== "saved" && paidInOk(k)).map(([k, x]) => Array.isArray(x) ? (HF[k] || k.replace(/_/g, " ")) + ": " + hv(k, x[0]) + " → " + hv(k, x[1]) : (HF[k] || k.replace(/_/g, " ")) + " " + hv(k, x)).join(" · "); };
  const hWhat = r => { const coll = r.area === "Collection lines", day = coll && r.detail && r.detail.date ? " " + fD(String(r.detail.date)) : "";
    if (r.npa) return "NPA mark";
    const w = { add: coll ? "Collection entered" : "Loan entered", change: coll ? "Collection changed" : "Loan changed", delete: coll ? "Collection deleted" : "Loan deleted",
      import: coll ? "Collection imported" : "Loan and collections imported" }[r.kind] || r.kind;   // one line per imported loan (migration 096)
    return w + day; };
  // the latest person who entered / changed each collection day (Loan detail's Collections "By" column)
  // per collection day: who entered it (the oldest entered / imported row) and who changed it last (the newest change row)
  const byDay = rows => { const m = new Map();
    for (const r of rows) { if (r.area !== "Collection lines" || !r.detail || !r.detail.date) continue;   // rows come newest first
      const k = String(r.detail.date).slice(0, 10), e = m.get(k) || {};
      if (r.kind === "add" || r.kind === "import") e.first = r.person;
      if (r.kind === "change" && !e.who) { e.who = r.person; e.changed = true; }
      m.set(k, e); }
    return m; };
  // LOG of a collection line (owner: "in the Loan ledger add a column log"): who entered it and when, "changed by X" from the
  // loan's activity (that day's last change)
  // (the activity is kept by the POSTING date: posted_on, migration 143)
  const logOf = (c, BY) => { const pd = c.posted_on || c.coll_date, b = BY && pd ? BY.get(String(pd).slice(0, 10)) : null, w = byAt(c) || (b && b.first) || "";
    return w || (b && b.changed) ? h("span", { class: "lr-by" }, w + (b && b.changed ? (w ? " · " : "") + "changed by " + b.who : "")) : ""; };
  // the LOAN line's log (owner, Loan ledger: "log missing" on the loan line): who entered / imported the loan and when,
  // "changed by X" for the latest change (the loan's activity, newest first)
  const loanLog = rows => { if (!rows) return "";
    const L = rows.filter(r => r.area === "Loans"), first = L.filter(r => r.kind === "add" || r.kind === "import").pop(), ch = L.find(r => r.kind === "change");
    const w = first ? byAt({ by: first.person, at: first.at }) + (first.kind === "import" ? " · imported" : "") : "";
    return w || ch ? h("span", { class: "lr-by" }, w + (ch ? (w ? " · " : "") + "changed by " + ch.person : "")) : ""; };
  function historyCard(ui) {
    if (!canHist()) return null;
    const x = ui.data.lh; if (!x || x.loading) return h("div", { class: "card s sens" }, "Loading the activity...");
    const nh = ((ui.data.nh && ui.data.nh.rows) || []).map(g => ({ at: g.at, person: g.by || "?", npa: true, title: "", detail: null,
      txt: ({ NPA: "NPA", LIVE: "Live" }[g.old] || "Live") + " → " + ({ NPA: "NPA", LIVE: "Live" }[g.new] || "Live") + (g.note ? " · " + g.note : "") }));
    // ONE LINE PER NPA MARK (owner: "why 2 activity log?"): set_loan_npa also writes an Activity log row (Loan changed ·
    // npa / note); the NPA history line says the same, so that row is left out here (the Activity log screen keeps it)
    const npaOnly = r => r.area === "Loans" && r.detail && typeof r.detail === "object" && Object.keys(r.detail).length > 0 && Object.keys(r.detail).every(k => k === "npa" || k === "note");
    const rows = [...(x.rows || []).filter(r => !npaOnly(r)), ...nh].sort((a, b) => String(b.at).localeCompare(String(a.at)));
    const filt = ui.lhOnly || "all";
    const shown = rows.filter(r => filt === "all" || (filt === "coll" ? r.area === "Collection lines" : r.area !== "Collection lines"));
    const chip = (k, t) => h("button", { class: "seg" + (filt === k ? " on" : ""), onclick: () => { ui.lhOnly = k; render(); } }, t);
    return h("div", { class: "lr-hist sens" }, h("div", { class: "row", style: "align-items:center;gap:8px;flex-wrap:wrap" }, h("h3", { class: "lr-h3", style: "margin:0" }, "Activity on this loan"),
        chip("all", "All"), chip("loan", "Loan"), chip("coll", "Collections"), h("span", { class: "s" }, shown.length + (shown.length === 1 ? " entry" : " entries"))),
      shown.length ? table([{ t: "When", v: r => whenT(r.at) }, { t: "Who", v: r => r.person || "?" }, { t: "What", v: r => hWhat(r), cls: r => r.kind === "delete" ? "badr" : r.kind === "change" ? "warnr" : "" },
        { t: "Details", v: r => r.npa ? r.txt : hDetail(r) + (r.src === "record" && r.kind !== "import" ? (hDetail(r) ? " · " : "") + (r.area === "Loans" ? "(before the activity log)" : "(before the activity log: last saved)") : "") }], shown)
        : h("div", { class: "card s" }, "No activity recorded."));
  }

  // ---------- table ----------
  // cols: [{ t, v(row), num, ph: false = hidden on a phone, cls }]; rows: data rows (row._k: 'grp' heading / 'tot' total; row._go: tap)
  // ON LAPTOP / TABLET THE FIRST TABLE OF A REPORT IS THE STANDARD GRID (owner: "ensure all reports follow the table
  // structured report like Loan status"; web/grid.js): page() sets gridNext {key, title} before drawing the tab and the
  // first table() takes it (keys, find in a column, Ctrl+F column search, Enter / a second click = what a tap opened);
  // later tables of the same tab (NPA ageing, Loan detail) stay plain tables in the chosen table look
  let gridNext = null;
  function table(cols0, rows, foot, cls) {
    const g = gridNext; gridNext = null;
    if (g && !phone()) return tableGrid(g, cols0, rows, foot, cls);   // grid.js adds # and Line itself
    // SL.NO AND LINE (owner, 30/12/2026: "All the list add line in the last. Also check all the lists - add Slno"): the plain
    // tables too: "#" first (data rows numbered; not on the phone cards, not when the table has one), Line last on a
    // customer list whose rows carry it
    const slLike = c => /^(#|no\.?|sl\.?\s*no\.?)$/i.test(String(c.t || "").trim());
    const custL0 = cols0.some(c => c.cls === "nm"), lnOf = r => r._k ? "" : r.line_name || (typeof r.line === "string" ? r.line : "") || "";
    const addLn = custL0 && !cols0.some(c => /^line/i.test(String(c.t || ""))) && rows.some(r => !r._k && (r.line_name !== undefined || typeof r.line === "string"));
    const slN = new Map(); { let n = 0; for (const r of rows) if (!r._k) slN.set(r, ++n); }
    const cols = (!cols0.some(slLike) ? [{ t: "#", v: r => slN.has(r) ? String(slN.get(r)) : "", cls: "lr-sl" }] : []).concat(cols0, addLn ? [{ t: "Line", v: lnOf, cls: "lr-line" }] : []);
    if (phone() && rows.some(r => r.loan_id && !r._k)) return loanCards(g, cols, rows, foot, cls);
    const cs = cols.filter(c => c.ph !== false || !phone());
    const td = (c, r) => h("td", { class: (c.num ? "n " : "") + (c.sens ? "sens " : "") + (c.cls ? (typeof c.cls === "function" ? c.cls(r) || "" : c.cls) : "") }, c.v(r));
    const tr = r => r._k === "grp" ? h("tr", { class: "grp" }, h("td", { colspan: cs.length }, r.text))
      : h("tr", { class: (r._k || "") + (r._go ? " go" : "") + (r._cls ? " " + r._cls : ""), onclick: r._go || null, role: r._go ? "button" : null, tabindex: r._go ? "0" : null,
          onkeydown: r._go ? e => { if (e.key === "Enter") r._go(); } : null }, cs.map(c => td(c, r)));
    return h("div", { class: "lr-wrap " + (cls || "") }, h("table", { class: "lr-t" },
      h("thead", {}, h("tr", {}, cs.map(c => h("th", { class: (c.num ? "n" : "") + (c.th ? " " + c.th : "") + (c.sens ? " sens" : "") }, c.t)))),
      h("tbody", {}, rows.map(tr)),
      foot && foot.length ? h("tfoot", {}, foot.map(r => h("tr", { class: "tot" }, cs.map(c => td(c, r))))) : null));
  }
  // PHONE LOAN CARDS (owner, 29/12/2026: "The loan reports showing flat. It should be customized like cards to scroll. Make a
  // standard report wherever we want loans list (in all Loan reports). From there we can open Loan details"): on a phone EVERY
  // loan list of Loan reports (rows with a loan_id) is drawn as cards: the customer column as the title, the report's other
  // columns as label / value pairs (all of them, also the ones the phone table hid; empty ones left out), "Open ›" = what a
  // tap opened (the Loan detail); a group heading = a section title, the total row = a summary card. 40 cards at a time,
  // "Show more" adds 40 (a list of thousands stays quick).
  function loanCards(g, cols, rows, foot, cls) {
    const ui = state.ui.loanrep, key = (g && g.key) || ui.tab + ":" + cols.map(c => c.t).join("|");
    const shownN = (ui.cardN ||= {})[key] || 40;
    const nameC = cols.find(c => c.cls === "nm") || cols.find(c => /^Customer/.test(c.t)) || null;
    const isEmpty = v => v == null || v === "" || v === false || (Array.isArray(v) && v.every(isEmpty));
    const pairs = (r, skip) => cols.filter(c => c !== nameC && c.t !== "#" && c.cls !== "lr-write" && (!skip || !skip(c))).map(c => {
      const v = c.v(r); if (isEmpty(v)) return null;
      const k = typeof c.cls === "function" ? c.cls(r) || "" : c.cls || "";
      return h("div", { class: "lc-p" + (c.sens ? " sens" : "") + (c.num ? " n" : "") }, h("span", { class: "lc-k" }, c.t), h("span", { class: "lc-v " + k }, v));
    }).filter(Boolean);
    const out = []; let n = 0, cut = false;
    for (const r of rows) {
      if (r._k === "grp") { if (n < shownN) out.push(h("div", { class: "lc-grp" }, r.text)); continue; }
      if (r._k === "tot") { if (n < shownN) out.push(h("div", { class: "card lc-card lc-tot" }, h("div", { class: "lc-ps" }, pairs(r)))); continue; }
      if (n >= shownN) { cut = true; n++; continue; }
      n++;
      const name = nameC ? nameC.v(r) : r.customer;
      out.push(h("div", { class: "card lc-card" + (r._cls ? " " + r._cls : "") },
        h("div", { class: "lc-hd" }, h("div", { class: "lc-nm" }, name), r._go && h("button", { class: "lc-open", onclick: r._go, "aria-label": "Open the loan of " + (r.customer || "") }, "Open \u203A")),
        h("div", { class: "lc-ps" }, pairs(r))));
    }
    const left = n - shownN;
    return h("div", { class: "lc-list " + (cls || "") },
      h("div", { class: "s lc-cnt" }, (g && g.title ? g.title + " · " : "") + n + (n === 1 ? " loan" : " loans")),
      out,
      cut && h("button", { class: "btn sec lc-more", onclick: () => { ui.cardN[key] = shownN + 40; render(); } }, "Show " + Math.min(40, left) + " more · " + left + " left"),
      foot && foot.length ? foot.map(r => h("div", { class: "card lc-card lc-tot" }, h("div", { class: "lc-ttl" }, "Total"), h("div", { class: "lc-ps" }, pairs(r)))) : null);
  }
  const sum = (rows, k) => rows.reduce((a, r) => a + N(typeof k === "function" ? k(r) : r[k]), 0);
  // table() as a grid: the report's own headings / subtotals stay; with a column search only the found lines show and
  // the total row adds up THEM (each figure field of the total row summed over the found lines; its label says "n of N")
  function tableGrid(g, cols, rows, foot, cls) {
    const ui = state.ui.loanrep, st = (ui.gst ||= {})[g.key] ||= {};
    const data = rows.filter(r => r._k !== "grp" && r._k !== "tot");
    const layout = (d, filtered) => filtered ? d.map(r => ({ r }))
      : rows.map(r => r._k === "grp" ? { grp: true, text: r.text } : r._k === "tot" ? { tot: true, r } : { r });
    const total = (d, filtered) => { const f = foot && foot.length ? foot : null; if (!f || !filtered) return f;
      const t = Object.assign({}, f[0]); let lab = false;
      for (const k of Object.keys(t)) {
        if (typeof t[k] === "number") t[k] = d.some(r => r[k] != null) ? sum(d, k) : null;
        else if (!lab && typeof t[k] === "string" && /\d/.test(t[k])) { t[k] = d.length + " of " + data.length + " found"; lab = true; } }
      return t; };
    return grid(h, st, { key: "lr-" + g.key, ctx: g.ctx === false ? null : coCtx(state.company, ...(g.ctx || [])), cols: cols.map(c => Object.assign({}, c, { cls: c.cls })), rows: data, layout, total,
      rowKey: g.rowKey || (r => r.loan_id || r.k || r.line || r.p || null), onRow: r => r._go && r._go(), rowDt: g.dt || "details", rowCls: r => r._cls || null,
      freeze: g.freeze == null ? 1 : g.freeze, title: g.title, cap: g.cap, capFoot: g.capFoot, tcls: "lr-t", wcls: cls || "", natural: !!g.natural,
      help: "↑ ↓ ← → move · PgUp / PgDn · Ctrl+Home / Ctrl+End first / last line · type to find in the column (Enter = next) · Ctrl+F search under each heading · Enter or a second click = " + (g.dt || "open the line") });
  }

  // ---------- page ----------
  function page() {
    const co = state.company;
    const ui = (state.ui.loanrep ||= { tab: "status" });
    // another company: its figures and picked customer / loan go; the last used choices stay (owner: "report selections
    // default to the last used values"; app.js keptUi keeps them over a company change, Home and a reload)
    const KEEP = ["ason", "line", "cond", "condN", "fmt", "show", "fmon", "step", "lv", "sby", "cfrom", "cto", "cby", "cdt"];
    const kept = ui.coId !== co.id ? Object.fromEntries(KEEP.filter(k => ui[k] != null && ui[k] !== "").map(k => [k, ui[k]])) : null;
    if (ui.coId !== co.id) Object.assign(ui, { coId: co.id, ason: todayISO(), line: "", q: "", cond: "all", condN: "", fmt: "full", show: "run",
      fmon: 1, step: "week", open: new Set(), lv: "all", bucket: null, sby: "day", sumList: null,
      cfrom: todayISO().slice(0, 8) + "01", cto: todayISO(), cby: "date", cdt: "collected", loan: null, cust: null, back: null, key: "", data: {}, err: "", gst: {} });
    if (kept) Object.assign(ui, kept);
    if (ui.lv === "old") ui.lv = "arr";            // 181: Old arrears became Arrears (a choice kept from before)
    if (ui.fus === "OLD") ui.fus = "ARR";
    // FORECAST: THE NEXT 1 / 2 / 3 MONTHS (owner: "the report always load future 1 month only (options for 1, 2, 3 months)"):
    // up to the as-on date + that many months (default 1; less to read than the 3 months it used to load)
    if (![1, 2, 3].includes(ui.fmon)) ui.fmon = 1;
    ui.fto = addMonths(ui.ason || todayISO(), ui.fmon);
    // the top bar's Find (topbar.js) opens Loan detail on a customer: their loans (one loan opens at once, see below)
    if (ui.goCust) { Object.assign(ui, { tab: "detail", cust: ui.goCust, loan: null, back: null }); ui.goCust = null; ui.goOne = true; }
    const set = (k, v) => { ui[k] = v; render(); };
    const go = (tab, extra) => { ui.back = { tab: ui.tab, y: scroller().scrollTop, label: TABS.find(t => t[0] === ui.tab)[1] }; Object.assign(ui, extra || {}, { tab }); render(); scroller().scrollTop = 0; };
    const openLoan = id => go("detail", { loan: id });

    // what to fetch (each kind cached by its parameters)
    const need = [];
    const statusTabs = ["status", "lines", "npl", "closed", "detail", "ledger", "forecast"];
    if (statusTabs.includes(ui.tab)) need.push(["st", "rpt_loan_status", { p_company: co.id, p_ason: ui.ason }]);
    if (["status", "lines", "npl", "forecast", "detail", "ledger"].includes(ui.tab)) need.push(["np", "rpt_loan_npa", { p_company: co.id, p_ason: ui.ason }]);
    if (["status", "lines", "npl", "forecast", "detail", "ledger", "wo"].includes(ui.tab)) need.push(["wo", "rpt_writeoffs", { p_company: co.id, p_ason: ui.ason }]);
    // FOLLOW-UP (migration 145): every running loan's real follow-up status as on the date (one call)
    if (ui.tab === "follow") need.push(["fu", "rpt_followup", { p_company: co.id, p_ason: ui.ason }]);
    // LOAN HEALTH (migration 180): every running loan with its group A / B / C and sub-group (one call)
    // 182 also every report with the group buttons (Loan status, Follow-up, Forecast, NPA)
    if (["health", "status", "follow", "forecast", "npl", "lines"].includes(ui.tab)) need.push(["hl", "rpt_loan_health", { p_company: co.id, p_ason: ui.ason }]);
    // WEEK DUES (owner, 29/12/2026; migration 183): the dues of this / next week (the company's week around the as-on date)
    if (ui.tab === "health" || ui.tab === "lines") { const w0 = weekStartOf(ui.ason || todayISO()), w = wdWeek() === "next" ? addDays(w0, 7) : w0;
      if (ui.tab === "health") need.push(["wd", "rpt_week_dues", { p_company: co.id, p_from: w, p_to: addDays(w, 6) }]);
      // 187 the Collections table under the group table: the receipts of the last 4 weeks (to the As on week's end)
      need.push(["hc", "rpt_collections", { p_company: co.id, p_from: addDays(w0, -21), p_to: addDays(w0, 6), p_by: "collected" }]);
      // 188 EXPECTED (owner, 30/12/2026: "Add Expected or Expected dues so that we can compare"): the dues dated in those
      // 4 weeks (rpt_week_due_lines: loans not written off, not closed before the first week)
      // one call per week, so a loan closed (paid in full) before a week is not expected in it (owner, 30/12/2026: "Fix this")
      [0, 1, 2, 3].forEach(i => { const f = addDays(w0, -21 + 7 * i); need.push(["hx" + i, "rpt_week_due_lines", { p_company: co.id, p_from: f, p_to: addDays(f, 6) }]); }); }
    if (ui.tab === "coll") need.push(["np", "rpt_loan_npa", { p_company: co.id, p_ason: ui.cto < ui.cfrom ? ui.cfrom : ui.cto }]);
    if (ui.tab === "detail" && ui.loan) need.push(["nh", "loan_npa_history", { p_loan: ui.loan }]);
    // 182 one call: every loan of every week (or month) with expected / collected / balance / paid old dues
    if (ui.tab === "forecast") need.push(["fc", "rpt_forecast_weeks", { p_company: co.id, p_ason: ui.ason, p_to: ui.fto < ui.ason ? ui.ason : ui.fto, p_step: ui.step }]);
    // FORECAST PERIODS OPEN (owner: "make it open"): each open period loads its customers (one light call per period;
    // with 1 month about 5 weeks); Overdue now starts closed (it can be long), a tap opens / closes any period
    if (ui.tab === "forecast" && ui.fcList) { const [f, t] = fcRange(ui, ui.fcList.p); need.push(["fl", "rpt_loan_due_list", { p_company: co.id, p_ason: ui.ason, p_from: f, p_to: t }]); }
    if ((ui.tab === "detail" || ui.tab === "ledger") && ui.loan) need.push(["dt", "rpt_loan_detail", { p_loan: ui.loan, p_ason: ui.ason, p_company: co.id }]);
    if ((ui.tab === "detail" || ui.tab === "ledger") && ui.loan && canHist()) need.push(["lh", "rpt_loan_history", { p_loan: ui.loan }]);
    // Loan status (Full): each loan's dues and collections for the Rate given / Rate now columns (migration 055)
    if ((ui.tab === "status" && (ui.fmt === "full" || ui.cond === "low")) || ui.tab === "npl" || ui.tab === "closed") need.push(["rf", "rpt_loan_flows", { p_company: co.id, p_ason: ui.ason }]);
    // LAST RECEIPT (owner, 31/12/2026: "Add -> last receipt Amount (Date) column"; migration 192): Loan status, Full
    if (ui.tab === "status" && ui.fmt === "full") need.push(["lr", "rpt_loan_last_receipt", { p_company: co.id, p_ason: ui.ason }]);
    // LOANS & COLLECTIONS (owner): loans given = rpt_loan_status as on the To date (each loan, a branch its share) by loan date; collections = rpt_collections
    const sumLong = ui.tab === "sum" && days(ui.cfrom, ui.cto) > 400;
    if (ui.tab === "sum" && !sumLong) { const to = ui.cto < ui.cfrom ? ui.cfrom : ui.cto;
      need.push(["ss", "rpt_loan_status", { p_company: co.id, p_ason: to }], ["sc", "rpt_collections", { p_company: co.id, p_from: ui.cfrom, p_to: to }]); }
    // BY COLLECTED ON (DEFAULT, owner) or BY POSTING DATE (the Collections sheet, to tally with the Cash book); migration 133
    if (ui.tab === "coll") need.push(["cl", "rpt_collections", { p_company: co.id, p_from: ui.cfrom, p_to: ui.cto < ui.cfrom ? ui.cfrom : ui.cto, p_by: ui.cdt === "posted" ? "posted" : "collected" }]);
    let loading = false;
    for (const [k, fn, args] of need) {
      const key = fn + JSON.stringify(args), d = ui.data[k];
      if (d && d.key === key) { if (d.loading) loading = true; continue; }
      ui.data[k] = { key, loading: true }; loading = true; ui.err = "";
      sb.rpc(fn, args).then(({ data, error }) => { if (ui.data[k].key !== key) return; ui.data[k] = { key, rows: data, err: error ? niceError(error) : "" }; if (error && k !== "wd" && k !== "wdd" && k !== "hc" && k !== "lr" && !/^hx/.test(k)) ui.err = niceError(error);   // week dues: its own error, in its card
        if (state.view === "loanrep") render(); });
    }
    WO = new Map(((ui.data.wo && ui.data.wo.rows) || []).map(r => [r.loan_id, r]));
    // (a failed read, e.g. before migration 192 is live, leaves the column at "…"; the report itself still shows)
    LR = ui.data.lr && ui.data.lr.rows ? new Map(ui.data.lr.rows.map(r => [r.loan_id, r])) : null;
    const stAll = ui.data.st && ui.data.st.rows || [];
    const st = ["status", "lines", "npl", "forecast"].includes(ui.tab) ? stAll.filter(r => !WO.has(r.loan_id)) : stAll;
    NP = new Map(((ui.data.np && ui.data.np.rows) || []).map(r => [r.loan_id, r]));
    CL = new Map(stAll.map(r => [r.loan_id, r.last_due])); ASON = ui.ason || todayISO();
    if (ui.data.hl && ui.data.hl.rows) HGM = setGroups(co.id, ui.ason, ui.data.hl.rows);

    // controls
    const ctl = [], adv = [];   // adv: the "⋯ More" filters (laptop / tablet; the phone shows them all)
    const lab = (t, el) => h("div", { class: "lr-f" }, h("label", {}, t), el);
    const sel = (val, opts, on) => { const s = h("select", { onchange: e => on(e.target.value) }, opts.map(([v, t]) => h("option", { value: v }, t))); s.value = val; return s; };
    const lines = [...new Set(st.map(lineOf))].sort((a, b) => (a === NOLINE) - (b === NOLINE) || a.localeCompare(b));
    const lineSel = () => lab("Line", sel(ui.line, [["", "All lines"], ...lines.map(l => [l, l])], v => set("line", v)));
    if (ui.tab !== "coll" && ui.tab !== "sum") ctl.push(lab("As on", dateBox(h, { key: "lr-ason", value: ui.ason, onChange: v => set("ason", v) })));
    if (ui.tab === "status") {
      ctl.push(lineSel());      // 182 Show (Live / Arrears / NPA) became the group buttons under the bar
      // owner: "remove More and the other two (Loans, Condition), keep Format only, in the same line": running loans, no condition
      ui.show = "run"; ui.cond = "all";
      ctl.push(lab("Format", sel(ui.fmt, [["full", "Full"], ["bal", "Balance only"]], v => set("fmt", v))));
    }
    if (ui.tab === "forecast") ctl.push(lab("Next", h("span", { class: "seg-g" }, [1, 2, 3].map(n =>
        h("button", { class: "seg" + (ui.fmon === n ? " on" : ""), title: "Dues up to " + fD(addMonths(ui.ason, n)), onclick: () => set("fmon", n) }, n + (n === 1 ? " month" : " months"))))),
      lab("By", sel(ui.step, [["week", "Week"], ["month", "Month"]], v => set("step", v))), lineSel());
    if (ui.tab === "npl") ctl.push(lineSel(), npaDaysBox(ui));
    if (ui.tab === "coll") ctl.push(lab("From", dateBox(h, { key: "lr-cf", value: ui.cfrom, onChange: v => set("cfrom", v) })),
      lab("To", dateBox(h, { key: "lr-ct", value: ui.cto, onChange: v => set("cto", v) })),
      periodQuick(h, ui.cfrom, ui.cto, (f, t) => { ui.cfrom = f; set("cto", t); }),
      lab("Date", sel(ui.cdt || "collected", [["collected", "Collected on"], ["posted", "Posting date"]], v => set("cdt", v))),
      lab("Group by", sel(ui.cby, [["date", "Date"], ["line", "Line"], ["cust", "Customer"]], v => set("cby", v))), lineSel());
    if (ui.tab === "sum") ctl.push(lab("From", dateBox(h, { key: "lr-sf", value: ui.cfrom, onChange: v => { ui.sumList = null; set("cfrom", v); } })),
      lab("To", dateBox(h, { key: "lr-st", value: ui.cto, onChange: v => { ui.sumList = null; set("cto", v); } })),
      periodQuick(h, ui.cfrom, ui.cto, (f, t) => { ui.sumList = null; ui.cfrom = f; set("cto", t); }),
      lab("Totals by", sel(ui.sby, [["day", "Day"], ["week", "Week"], ["month", "Month"], ["cust", "Customer"]], v => { ui.sumList = null; set("sby", v); })), lineSel());
    if (ui.tab === "closed" || ui.tab === "wo" || ui.tab === "health") ctl.push(lineSel());
    if (ui.tab === "follow") {
      const fl = [...new Set(((ui.data.fu && ui.data.fu.rows) || []).map(lineOf))].sort((a, b) => (a === NOLINE) - (b === NOLINE) || a.localeCompare(b));
      ctl.push(lab("Line", sel(ui.line, [["", "All lines"], ...fl.map(l => [l, l])], v => set("line", v))),
        // 182 State / Status became the group buttons under the bar (loangroups.js, as Loan health)
        h("label", { class: "lr-f lr-chk", title: "Loans cleared from the list (a glitch); they come back by themselves when they get worse" },
          h("input", { type: "checkbox", checked: !!ui.fucl, onchange: e => set("fucl", e.target.checked) }), " Cleared only"));
    }
    if (ui.tab === "detail" || ui.tab === "ledger") {   // the Loan ledger chooses the same way
      // CUSTOMER FIRST, then the loan (owner): one loan is taken at once, several open the loan list
      const cur = ui.loan && st.find(r => r.loan_id === ui.loan);
      if (cur) ui.cust = cur.party_id;
      const byCust = new Map();
      for (const r of st) { if (!byCust.has(r.party_id)) byCust.set(r.party_id, []); byCust.get(r.party_id).push(r); }
      const custItems = [...byCust.values()].map(rs => { const r = rs[0], run = rs.filter(x => N(x.balance) > 0).length;
        return { id: r.party_id, name: r.customer, code: "", find: [r.party_code, ...rs.map(x => x.loan_no), ...rs.map(x => x.old_no)].filter(Boolean).join(" "),
          sub: [lineOf(r), rs.length + (rs.length === 1 ? " loan" : " loans") + (run !== rs.length ? " · " + run + " running" : "")].join(" · "),
          row: { name: r.customer, line: r.line_name || "", loans: rs.length, running: run, balance: rs.reduce((t, x) => t + N(x.balance), 0),
            // the Live / NPA / Total chips as on the report date (the same NPA rule as the report)
            counts: (() => { const np = rs.filter(x => N(x.balance) > 0 && isNpa(x)).length; return { total: rs.length, npa: np, live: run - np, closed: rs.length - run }; })() } }; })
        .sort((a, b) => a.name.localeCompare(b.name));
      custItems.kind = "cust";   // laptop / tablet: the pick pop-up table with the owner's columns
      const mine = (byCust.get(ui.cust) || []).slice().sort((a, b) => (N(b.balance) > 0) - (N(a.balance) > 0) || String(b.loan_date).localeCompare(String(a.loan_date)));
      if (ui.goOne && st.length) { ui.goOne = false; if (mine.length === 1) ui.loan = mine[0].loan_id; }   // from Find: one loan opens at once
      const loanItems = mine.map(r => ({ id: r.loan_id, name: "Loan Date: " + fD(r.loan_date), code: "", find: [r.loan_no, r.old_no].filter(Boolean).join(" "),
        sub: M(r.loan_amount) + (N(r.balance) > 0 ? " · balance " + M(r.balance) : " · closed") + " · " + typeOf(r),
        row: { ...r, last: r.last_coll || null, running: N(r.balance) > 0 } }));
      loanItems.keepOrder = true; loanItems.kind = "loan";   // running loans first, then the newest
      const pickCust = id => { ui.back = null; ui.cust = id || null; const ls = byCust.get(id) || [];
        ui.loan = ls.length === 1 ? ls[0].loan_id : null;
        // owner: "Customer -> Loan should pop up like Loan Edit": several loans open the loan pop-up at once on every screen
        ui.openLoanPick = ls.length > 1; render(); };
      const loanFld = picker.pickerField({ items: loanItems, value: ui.loan || "", placeholder: !ui.cust ? "Choose the customer first" : "Choose the loan...", title: "Loans of " + ((custItems.find(x => x.id === ui.cust) || {}).name || ""),
        disabled: !ui.cust || !loanItems.length, onPick: id => { ui.back = null; set("loan", id || null); } });
      if (ui.openLoanPick) { ui.openLoanPick = false; setTimeout(() => { if (loanFld.isConnected) loanFld.click(); }, 0); }
      ctl.push(h("div", { class: "lr-f grow", style: "min-width:200px" }, h("label", {}, "Customer"),
          picker.pickerField({ items: custItems, value: ui.cust || "", placeholder: st.length ? "Choose the customer..." : "Loading...", title: "Customer", disabled: !st.length, onPick: pickCust })),
        h("div", { class: "lr-f grow", style: "min-width:180px" }, h("label", {}, "Loan"), loanFld));
    }
    if (["status", "follow", "npl", "closed", "coll"].includes(ui.tab)) ctl.push(h("div", { class: "lr-f" }, h("label", {}, "Search"),
      h("input", { class: "lr-q", value: ui.q, placeholder: "Customer", "data-k": "lr-q", oninput: e => { ui.q = e.target.value; clearTimeout(ui.t); ui.t = setTimeout(render, 300); } })));

    const qOk = r => { const w = ui.q.trim().toLowerCase().split(/\s+/).filter(Boolean); if (!w.length) return true;
      return textHas(r.customer + " " + (r.party_code || "") + " " + r.loan_no + " " + (r.old_no || "") + " " + lineOf(r), w.join(" ")); };
    const lnOk = r => !ui.line || lineOf(r) === ui.line;

    let body;
    // the first table of this tab becomes the grid (not Loan detail: its tables are side by side; Loan status has its own)
    const tabName0 = TABS.find(t => t[0] === ui.tab)[1];
    const det = ui.tab === "detail" || ui.tab === "ledger", pickList = det && !ui.loan && ui.cust;
    const useGrid = !phone() && ui.tab !== "status" && (!det || pickList || (ui.tab === "ledger" && ui.loan));
    gridNext = useGrid ? { key: ui.tab + (ui.fcList ? "-list" : "") + (ui.sumList ? "-list" : "") + (pickList ? "-pick" : ""),
      title: (pickList ? "Loans of the customer" : tabName0) + (ui.line && !det ? " · " + ui.line : ""),
      rowKey: ui.tab === "forecast" && !ui.fcList ? (r => r._key) : null,
      dt: ui.tab === "lines" ? "Loan status of the line" : ui.tab === "forecast" && !ui.fcList ? "open / close the week, or the loan detail" : ui.tab === "sum" && !ui.sumList ? "the loans / collections" : "Loan detail" } : null;
    U = ["status", "lines", "npl"].includes(ui.tab) || (ui.tab === "forecast" && !ui.fcList);
    const wait = (k) => !ui.data[k] || ui.data[k].loading;
    if (ui.err) body = h("div", { class: "err" }, ui.err);
    // the NPA loans a Live report leaves out, in one line; a tap opens the NPA tab (owner: "without leaving uncertain old loans")
    const toNpa = () => go("npl", { bucket: null });
    const woStrip = () => { const w = [...WO.values()].filter(r => lnOk(r)); if (!w.length) return null;
      return h("button", { class: "lr-npastrip lr-wostrip noprint", onclick: () => go("wo") }, "Not shown: ", h("b", {}, w.length + (w.length === 1 ? " written-off loan" : " written-off loans")),
        " · claim " + M(sum(w, "claim")) + (sum(w, "recovered") ? " · recovered " + M(sum(w, "recovered")) : "") + " ›"); };
    // NO "Not shown: N NPA loans" LINE (owner, 31/12/2026: "Remove this red line. Not required user will select NPA if
    // needed"): the State buttons (C. NPA) show them
    const strip = rows => npaStrip(rows.filter(r => lnOk(r) && N(r.balance) > 0 && isNpa(r)), toNpa);
    if (ui.err) body = h("div", { class: "err" }, ui.err);
    else if (ui.tab === "status") body = wait("st") || wait("np") || wait("hl") ? loadingEl() : (() => {
      const base = st.filter(r => lnOk(r) && qOk(r) && N(r.balance) > 0), f = hgF(ui);
      return [hgBar(ui, base.map(r => r.loan_id)), woStrip(), statusView(ui, base.filter(r => groupOk(f, HGM, r.loan_id)), openLoan, ratesOf(ui))]; })();
    else if (ui.tab === "health") body = wait("hl") ? loadingEl() : healthView(ui, ((ui.data.hl && ui.data.hl.rows) || []).filter(r => lnOk(r) && qOk(r)), openLoan,
      ui.data.wd && ui.data.wd.rows ? ui.data.wd.rows.filter(r => lnOk(r) && qOk(r)) : ui.data.wd && ui.data.wd.err ? [] : null, ui.data.wd && ui.data.wd.err, ui.data.wdd,
      ui.data.hc && ui.data.hc.rows ? { rows: ui.data.hc.rows.filter(r => N(r.amount) !== 0 && lnOk(r) && qOk(r)) } : ui.data.hc && ui.data.hc.err ? { err: ui.data.hc.err } : null,
      (() => { const xs = [0, 1, 2, 3].map(i => ui.data["hx" + i]), er = xs.find(x => x && x.err);
        return er ? { err: er.err } : xs.every(x => x && x.rows) ? { rows: xs.flatMap(x => x.rows), flt: !!(ui.line || ui.q.trim()) } : null; })());
    else if (ui.tab === "follow") body = wait("fu") || wait("hl") ? loadingEl() : followView(ui, ((ui.data.fu && ui.data.fu.rows) || []).filter(r => lnOk(r) && qOk(r)).map(r => Object.assign({}, r, { ason: ui.ason })), openLoan, toNpa);
    else if (ui.tab === "lines") body = wait("st") || wait("np") || wait("hl") ? loadingEl() : [linesView(ui, st, (l, g, sub) => { (ui.hgf ||= {}).status = { s: g || "all", sub: sub || "" }; go("status", { line: l, show: "run", cond: "all", lv: "all" }); },
      ((ui.data.hl && ui.data.hl.rows) || []).filter(r => !WO.has(r.loan_id)),
      ui.data.hc && ui.data.hc.rows ? ui.data.hc.rows.filter(r => N(r.amount) !== 0) : ui.data.hc && ui.data.hc.err ? { err: ui.data.hc.err } : null,
      (() => { const xs = [0, 1, 2, 3].map(i => ui.data["hx" + i]), er = xs.find(x => x && x.err); return er ? { err: er.err } : xs.every(x => x && x.rows) ? xs.flatMap(x => x.rows) : null; })(), stAll)];
    else if (ui.tab === "forecast" && ui.fcList) body = wait("fl") || wait("st") || wait("np") ? loadingEl() : dueListView(ui, (ui.data.fl.rows || []).filter(r => lnOk(r) && (ui.fcList.line == null || lineOf(r) === ui.fcList.line)), openLoan,
      st.filter(r => N(r.balance) > 0 && isNpa(r) && lnOk(r) && (ui.fcList.line == null || lineOf(r) === ui.fcList.line)));
    else if (ui.tab === "forecast") body = wait("fc") || wait("st") || wait("np") || wait("hl") ? loadingEl() : (() => {
      const base = (ui.data.fc.rows || []).filter(r => lnOk(r) && qOk(r)), f = hgF(ui);
      // loans paid in full ahead (closed, so not in Loan health) are the "Z. Closed" group here
      for (const r of base) if (!HGM.has(r.loan_id) && N(r.balance) <= 0) HGM.set(r.loan_id, { grp: "Z", sub: "" });
      return [hgBar(ui, [...new Set(base.map(r => r.loan_id))], { states: ["A", "B"] }), forecastView(ui, base.filter(r => groupOk(f, HGM, r.loan_id)), openLoan, lnOk)]; })();
    else if (ui.tab === "npl") body = wait("st") || wait("np") || wait("hl") ? loadingEl() : (() => {
      const base = st.filter(r => lnOk(r) && qOk(r)), f = hgF(ui);
      return [woStrip(), hgBar(ui, base.filter(isNpa).map(r => r.loan_id), { states: ["C"] }), nplView(ui, f.sub ? base.filter(r => !isNpa(r) || groupOk(f, HGM, r.loan_id)) : base, openLoan, collsOf(ui))]; })();
    else if (ui.tab === "wo") body = wait("wo") ? loadingEl() : woView(ui, ((ui.data.wo && ui.data.wo.rows) || []).filter(r => lnOk(r) && qOk(r)), openLoan);
    else if (ui.tab === "ledger" && ui.loan) body = wait("dt") || wait("np") ? loadingEl() : ledgerView(ui, ui.data.dt.rows);
    else if (ui.tab === "ledger" && !ui.cust) body = h("div", { class: "card s" }, "Choose the customer, then the loan, to see its loan ledger: the loan and every receipt.");
    else if (det && !ui.loan && ui.cust) body = wait("st") ? loadingEl() : custLoansView(st.filter(r => r.party_id === ui.cust), id => { ui.back = null; set("loan", id); });
    else if (ui.tab === "detail") body = !ui.loan ? h("div", { class: "card s" }, "Choose the customer, then the loan, to see its dues, what was paid and when.") : wait("dt") || wait("np") ? loadingEl() : detailView(ui, ui.data.dt.rows);
    else if (ui.tab === "sum" && sumLong) body = h("div", { class: "err" }, "Choose at most about a year (From – To).");
    else if (ui.tab === "sum") body = wait("ss") || wait("sc") ? loadingEl() : sumView(ui, ((ui.data.ss.rows || []).filter(r => lnOk(r) && r.loan_date >= ui.cfrom && r.loan_date <= (ui.cto < ui.cfrom ? ui.cfrom : ui.cto))),
      (ui.data.sc.rows || []).filter(lnOk), openLoan);
    else if (ui.tab === "coll") body = wait("cl") || wait("np") ? loadingEl() : collView(ui, (ui.data.cl.rows || []).filter(r => lnOk(r) && qOk(r)), openLoan);
    else body = wait("st") ? loadingEl() : closedView(ui, st.filter(r => lnOk(r) && qOk(r)), openLoan, ratesOf(ui));

    const tabName = TABS.find(t => t[0] === ui.tab)[1];
    const listOf = ui.tab === "forecast" && ui.fcList ? " · Collection list " + fcLabel(ui, ui.fcList.p) + (ui.fcList.line != null ? " · " + ui.fcList.line : "") : "";
    const period = ui.tab === "coll" || ui.tab === "sum" ? fD(ui.cfrom) + (ui.cto !== ui.cfrom ? " to " + fD(ui.cto) : "") : ui.tab === "forecast" ? fD(ui.ason) + " to " + fD(ui.fto) : "as on " + fD(ui.ason);
    // SLIM ABOVE THE GRID (owner: "half the screen occupied with other information; make it sleek"): with the grid, the
    // title line, tabs and filters are not enlarged by the Aa text size and the filters are one low line; the report's
    // title goes into the grid's own bar (printed as before); the report itself keeps the Aa size
    // every tab on laptop / tablet (owner, Loan detail before a loan was chosen: "why not aligned, make it like other reports")
    const slim = !phone();
    gridNext = null;
    if (window.innerWidth >= 761) ctl.unshift(repSwitch(h, { label: tabName, code: co.code, cur: "l:" + ui.tab }));
    return h("div", { class: "lr" + (slim ? " gd-page" : "") },
      // NO TITLE LINE ON LAPTOP / TABLET: the report's name is the report switcher at the start of the filter line
      // (repswitch.js: every report under Accounts / Loans / Common); the phone keeps the title and the tabs
      window.innerWidth < 761 && h("div", { class: "row noprint rp-top" + (slim ? " gd-slim" : "") },
        h("h2", {}, "Loan reports - " + co.code),
        h("div", { class: "rp-tabs" }, TABS.map(([k, t]) => h("button", { class: "seg" + (ui.tab === k ? " on" : ""), onclick: () => { ui.back = null; ui.bucket = null; ui.fcList = null; ui.sumList = null; set("tab", k); } }, t)))),
      // FILTERS (owner: "normal ones on the main screen, some in an advanced '…'"; grid.js filterBar)
      adv.length && !phone() ? filterBar(h, { main: ctl, more: adv, open: !!ui.more, onToggle: () => set("more", !ui.more),
          moreSet: ui.tab === "status" ? (ui.show !== "run") + (ui.cond !== "all") + (ui.fmt !== "full") : 0,
          extra: h("span", { class: "rp-xtra" }, paiseSwitch(h, render, "loan"), excelBtn(h), h("button", { class: "mini rp-print", onclick: () => printAsk(h) }, "Print")) })
        : h("div", { class: "card noprint rp-ctl" + (slim ? " gd-fb" : "") }, h("div", { class: "row lr-ctl" }, ctl, adv, h("span", { class: "grow" }), paiseSwitch(h, render, "loan"), excelBtn(h), h("button", { class: "mini rp-print", onclick: () => printAsk(h) }, "Print"))),
      ui.back && h("button", { class: "mini noprint back-btn", onclick: () => { const b = ui.back; ui.back = null; ui.tab = b.tab; render(); scroller().scrollTop = b.y; } }, "‹ Back to " + ui.back.label),
      h("div", { class: "rep-title" + (slim ? " gd-ptitle" : "") }, h("b", {}, co.name), h("span", {}, (co.company_type === "BRANCH" ? "Branch share · " : "") + tabName + listOf + (ui.line && ui.tab !== "detail" ? " · " + ui.line : "") + " · " + period + (U && unitNote() ? " · " + unitNote() : ""))),
      body);
  }
  const loadingEl = () => h("div", { class: "card s" }, "Loading...");
  // one line: the NPA loans left out of a Live report (tap: the NPA tab)
  function npaStrip(rows, onTap) {
    if (!rows.length) return null;
    return h("button", { class: "lr-npastrip noprint", onclick: onTap },
      "Not shown: ", h("b", {}, rows.length + (rows.length === 1 ? " NPA loan" : " NPA loans")), " (closing date more than " + effNpa() + " days ago, or marked)", " · balance " + M(sum(rows, "balance")) +
      " · eff. loss " + M(sum(rows, capital)) + " ›");
  }
  // NPA after N days late: ONE number per WORKSPACE (= per client; App setting npa_days, default 90; owner: "NPA is a
  // workspace level setting"); the administrator changes it here (90 / 120 / 150 / 180 or Other) or on the Settings screen
  // (card Loans); everybody else reads it. The database's npa_days(company) uses it for every NPA figure.
  const effNpa = () => Number(getDisplay().npa_days) || 90;
  function effNpaD() { return Number(getDisplay().npa_days) || 90; }
  const NPA_CHIPS = [90, 120, 150, 180];
  function npaDaysBox(ui) {
    const eff = effNpa(), admin = state.me && state.me.role === "admin";
    const tip = "A running loan becomes NPA by itself when its closing date (last due) is more than this many days ago (migration 180); a loan can also be marked NPA by hand (NPA & Write-off). It also sets Old arrears. One number for the whole workspace" + (admin ? "." : ": set by your administrator.");
    if (!admin) return h("div", { class: "lr-f" }, h("label", { title: tip }, "NPA after closing date +"), h("span", { class: "lr-ro", title: tip }, eff + " days"));
    const save = async n => {
      if (n === eff) return;
      try { await setDisplay({ npa_days: String(n) }); } catch (e) { ui.err = niceError(e); render(); return; }
      ui.npaEdit = null; ui.data = {}; render();
    };
    const typed = () => { const n = Number(ui.npaEdit); if (!n) return; if (n > 3650) { window.alert("At most 3650 days"); return; } save(n); };
    const custom = !NPA_CHIPS.includes(eff);
    const inp = h("input", { class: "lr-n lr-npaother" + (custom ? " on" : ""), inputmode: "numeric", placeholder: "Other", "data-k": "lr-npad",
      value: ui.npaEdit != null ? ui.npaEdit : custom ? String(eff) : "", title: "Type any number of days, then Enter",
      oninput: e => { ui.npaEdit = e.target.value.replace(/[^0-9]/g, "").slice(0, 4); e.target.value = ui.npaEdit; },
      onkeydown: e => { if (e.key === "Enter") typed(); if (e.key === "Escape") { e.preventDefault(); ui.npaEdit = null; render(); } } });
    return h("div", { class: "lr-f lr-npaf" },
      h("label", { title: tip }, "NPA after closing date + (days) ", h("span", { class: "s" }, "· whole workspace")),
      h("div", { class: "row lr-npachoose" },
        h("div", { class: "seg-g", role: "radiogroup", "aria-label": "Flag NPA after" }, NPA_CHIPS.map(n =>
          h("button", { class: eff === n ? "on" : "", role: "radio", "aria-checked": eff === n ? "true" : "false", onclick: () => save(n) }, String(n)))),
        inp, ui.npaEdit != null && ui.npaEdit !== "" ? h("button", { class: "mini", onclick: typed }, "Use") : null));
  }
  const scroller = () => { const m = document.querySelector(".main"); return m && m.scrollHeight > m.clientHeight + 1 && getComputedStyle(m).overflowY !== "visible" ? m : document.scrollingElement; };
  const empty = t => h("div", { class: "card s" }, t);

  // Rate given / Rate now of every loan (rate.js loanRates, as on Loan detail), worked out once per fetch; null while loading
  function ratesOf(ui) {
    const f = ui.data.rf;
    if (!f || f.loading || !f.rows) return null;
    if (f.rates) return f.rates;
    const st = new Map((ui.data.st && ui.data.st.rows || []).map(r => [r.loan_id, r]));
    f.rates = new Map();
    for (const x of f.rows) { const L = st.get(x.loan_id); if (!L) continue;
      const net = N(L.loan_amount) - N(L.interest) - N(L.documents);
      f.rates.set(x.loan_id, loanRates(net, x.eff_date || L.loan_date, (x.dues || []).map(([d, a, p]) => ({ date: d, amt: N(a), left: N(a) - N(p) })),
        (x.colls || []).map(([d, a]) => ({ date: d, amt: N(a) })), ui.ason)); }
    return f.rates;
  }
  // each loan's collections up to the as-on date (rpt_loan_flows) as [{date, amt}]; null while loading
  function collsOf(ui) {
    const f = ui.data.rf;
    if (!f || f.loading || !f.rows) return null;
    return (f.colls ||= new Map(f.rows.map(x => [x.loan_id, (x.colls || []).map(([d, a]) => ({ date: d, amt: N(a) }))])));
  }
  // ---------- Loan status (DOS LOANS STATUS REPORT / Loan Balance Only) ----------
  function statusView(ui, all, openLoan, rates) {
    const rt = r => (r._k ? null : rates ? rates.get(r.loan_id) || {} : undefined);   // undefined = still loading
    const rtTip = (r, k) => { const x = rt(r); return x && x[k] != null ? paText(x[k]) : ""; };
    const n = N(ui.condN);
    const od = r => (r.oldest_unpaid ? days(r.oldest_unpaid, ui.ason) : 0);
    const over = r => (r.last_due && N(r.balance) > 0 ? Math.max(0, days(r.last_due, ui.ason)) : 0);
    // BALANCE ONLY (owner: "Last due: instead put Closing date; add overdue information"): Closing date = the last due
    // (the date the loan should close) or, once closed, the day it closed; Overdue = dues up to the date not yet paid,
    // with how late the oldest unpaid one is
    const closeOf = r => (N(r.balance) > 0 ? r.last_due : r.closed_on || r.last_due);
    const odCell = r => r._k ? Mz(r.pending) : N(r.pending) > 0 ? [M(r.pending), od(r) > 0 ? h("div", { class: "lr-sub" }, od(r) + "d late") : null] : "";
    const ok = r => (ui.show === "all" || N(r.balance) > 0) && (ui.cond === "all" || (!n && ui.cond !== "low") ||
      (ui.cond === "low" ? !!(rt(r) && rt(r).low) : ui.cond === "over" ? over(r) >= n : ui.cond === "dues" ? r.pending_dues >= n : ui.cond === "amt" ? N(r.pending) >= n : od(r) >= n));
    const rows = all.filter(ok);
    if (!rows.length) return empty("No loans to show.");
    const full = ui.fmt === "full";
    const cols = full ? [
      { t: "#", v: r => r._i, ph: false }, { t: "Customer", v: r => r._k ? custL(r) : [custL(r), npaTag(r)], cls: "nm" },
      { t: "Type", v: r => r._k ? "" : typeOf(r), ph: false }, { t: "Date", v: r => fDs(r.loan_date), ph: false }, { t: "Loan", num: true, v: r => M(r.loan_amount) },
      { t: "Due till now", num: true, v: r => r._k === "tot" ? Mz(r.to_pay) : r.dues_now ? r.dues_now + " · " + M(r.to_pay) : "", ph: false },
      { t: "Paid", num: true, v: r => r._k === "tot" ? Mz(r.collected) : N(r.collected) ? (r.paid_dues ? r.paid_dues + " · " : "") + M(r.collected) : "", ph: false },
      { t: "Pending", num: true, v: r => r._k === "tot" ? Mz(r.pending) : r.pending_dues ? r.pending_dues + " · " + M(r.pending) : "", cls: r => N(r.pending) > 0 ? "bad" : "" },
      { t: "Balance", num: true, v: r => Mz(r.balance) },
      { t: "Last due", v: r => r._k ? "" : [fDs(r.last_due), over(r) ? h("div", { class: "lr-sub" }, over(r) + "d over") : null], ph: false, cls: r => over(r) ? "bad" : "" },
      // effective interest % per month (owner): as agreed, and by the real collections (red when below the agreed rate)
      { t: "Rate %", sens: true, num: true, ph: false, v: r => { const x = rt(r); if (r._k) return ""; if (x === undefined) return "…";
          return h("span", { class: "lr-rate", title: "Rate given " + pct2(x.given) + " (" + rtTip(r, "given") + ") · rate " + (N(r.balance) > 0 ? "now " : "earned ") + pct2(x.now) + " (" + rtTip(r, "now") + ")" },
            num2(x.given), h("span", { class: "s" }, " → "), h("span", { class: x.low ? "bad" : "" }, num2(x.now))); } }]
      : [{ t: "#", v: r => r._i }, { t: "Customer", cls: "nm", v: r => r._k ? custL(r) : [custL(r), npaTag(r),
          // phone: no room for an Overdue column, so it is a red line under the name
          phone() && N(r.pending) > 0 ? h("div", { class: "lr-sub bad" }, odW() + " " + M(r.pending) + (od(r) > 0 ? " · " + od(r) + "d late" : "")) : null] },
        { t: "Date", v: r => fDs(r.loan_date) },
        { t: "Loan", num: true, v: r => M(r.loan_amount) },
        { t: "Balance", num: true, v: r => Mz(r.balance) },
        { t: odW(), num: true, v: r => odCell(r), cls: r => N(r.pending) > 0 ? "bad" : "", ph: false },
        { t: "Closing date", v: r => r._k ? "" : fDs(closeOf(r)), ph: false, cls: r => over(r) ? "bad" : "" }];
    const tot = (rs, label) => ({ _k: "tot", _i: "", customer: label, loan_no: "", loan_amount: sum(rs, "loan_amount"), to_pay: sum(rs, "to_pay"), collected: sum(rs, "collected"), pending: sum(rs, "pending"), balance: sum(rs, "balance") });
    const out = []; let i = 0;
    const nLines = new Set(rows.map(lineOf)).size;
    for (const l of [...new Set(rows.map(lineOf))]) {
      const rs = rows.filter(r => lineOf(r) === l);
      out.push({ _k: "grp", text: l + " · " + rs.length + (rs.length === 1 ? " loan" : " loans") });
      rs.forEach(r => out.push(Object.assign({}, r, { _i: ++i, _go: () => openLoan(r.loan_id) })));
      if (nLines > 1) out.push(Object.assign(tot(rs, "Line total"), { party_code: "" }));   // one line: the grand total says it
    }
    if (!phone()) return statusGrid(ui, rows, full, rt, rtTip, over, tot, openLoan, closeOf, odCell);
    const g = tot(rows, "Grand total · " + rows.length + " loans");
    return h("div", {}, table(cols, out, [g]), h("div", { class: "s lr-note noprint" }, "Dues are paid oldest first. Pending = dues up to the date not yet paid." + (full ? " Rate = effective interest: as given (by the agreed dues) → now (by the real collections; red when lower)." : "") + " Tap a loan for its dues."));
  }

  // LOAN STATUS IN THE STANDARD GRID (owner: "develop a report with this option for Loan status"; grid.js): the cursor
  // moves like the old TBrowse; Enter (or a second click) on a cell opens what that cell is about:
  //   #, Customer, Type, Date, Loan, Rate   -> the loan's Loan detail ("‹ Back to Loan status")
  //   Due till now, Pending, Last due       -> its DUES pop-up (paid / late / to pay)
  //   Paid, Balance                         -> its RECEIPTS pop-up (every collection with its Sl.No)
  // SHORT LOAN NOTE (owner: "short version of loan details, hovering shows full details, to avoid multiple long columns"):
  // one "Loan" column (loannote.js) instead of Type / Date / Loan / Last due; the total row keeps the loans total
  function noteCol(extra) {
    return { t: "Loan", v: r => r._k || !r.loan_id ? (r.loan_amount != null ? "Loans " + M(r.loan_amount) : "") : loanNote(h, r, extra && extra(r)), txt: r => r._k || !r.loan_id ? "" : noteText(r), cls: "lr-lnote" };
  }
  const overTag = over => r => { if (!over(r)) return null; const m = getDisplay().lmark || "words"; if (m === "off") return null;
    return m === "dot" ? h("span", { class: "ln-over ln-odot", title: over(r) + " days over the closing date" }, " ●") : h("span", { class: "ln-over" }, " · " + over(r) + "d over"); };
  function statusGrid(ui, rows, full, rt, rtTip, over, tot, openLoan, closeOf, odCell) {
    const st = (ui.gst ||= {}).status ||= {};
    if (st.fmt !== ui.fmt) { st.fmt = ui.fmt; st.flt = {}; st.c = null; }   // other columns: the column searches start again
    const det = r => r._k ? null : () => openLoan(r.loan_id);
    const dues = r => r._k ? null : () => loanPop(ui, "dues", r);
    const recs = r => r._k ? null : () => loanPop(ui, "recs", r);
    const D = { drill: det, dt: "Loan detail" }, DU = { drill: dues, dt: "Dues" }, RC = { drill: recs, dt: "Receipts" };
    const custTxt = r => [r.customer, r.party_code, r.loan_no, r.old_no, isNpa(r) ? "npa" : isArr(r) ? "arrears" : ""].filter(Boolean).join(" ");
    // NARROWER (owner, 31/12/2026: "Rethink to reduce the grid width"): the Arrears / NPA tag only under State All (a chosen
    // State already says it); the Line column is left to the grid (small, last)
    const sNow = ((ui.hgf || {}).status || {}).s || "all", tagOf = r => sNow === "all" ? npaTag(r) : null;
    const lrOf = r => LR && LR.get(r.loan_id);
    const cols = full ? [
      { t: "#", v: (r, n) => n, k: false, ...D },
      { t: "Customer", v: r => r._k ? r.customer : [custL(r), tagOf(r)], txt: custTxt, cls: "nm", ...D },
      { ...noteCol(overTag(over)), ...D },
      { t: "Due till now", num: true, v: r => r._k ? Mz(r.to_pay) : r.dues_now ? r.dues_now + " · " + M(r.to_pay) : "", val: r => N(r.to_pay), ...DU },
      { t: "Paid", num: true, v: r => r._k ? Mz(r.collected) : N(r.collected) ? (r.paid_dues ? r.paid_dues + " · " : "") + M(r.collected) : "", val: r => N(r.collected), ...RC },
      { t: "Pending", num: true, v: r => r._k ? Mz(r.pending) : r.pending_dues ? r.pending_dues + " · " + M(r.pending) : "", val: r => N(r.pending), cls: r => N(r.pending) > 0 ? "bad" : "", ...DU },
      { t: "Balance", num: true, v: r => Mz(r.balance), val: r => N(r.balance), ...RC },
      { t: "Last receipt", num: true, tip: "The amount received on the loan's last receipt day (date)", cls: "lr-lrec",
        v: r => { if (r._k) return ""; if (!LR) return "…"; const x = lrOf(r); return x ? h("span", {}, M(x.last_amount), h("span", { class: "s" }, " (" + fDs(x.last_date) + ")")) : "–"; },
        val: r => { const x = lrOf(r); return x ? N(x.last_amount) : 0; }, txt: r => { const x = lrOf(r); return x ? M(x.last_amount) + " " + fDs(x.last_date) : ""; }, ...RC },
      { t: "Rate %", sens: true, num: true, val: r => { const x = rt(r); return x && x.now != null ? x.now * 100 : 0; }, txt: r => { const x = rt(r); return x ? num2(x.given) + " " + num2(x.now) : ""; },
        v: r => { const x = rt(r); if (r._k) return ""; if (x === undefined) return "…";
          return h("span", { class: "lr-rate", title: "Rate given " + pct2(x.given) + " (" + rtTip(r, "given") + ") · rate " + (N(r.balance) > 0 ? "now " : "earned ") + pct2(x.now) + " (" + rtTip(r, "now") + ")" },
            num2(x.given), h("span", { class: "s" }, " → "), h("span", { class: x.low ? "bad" : "" }, num2(x.now))); }, ...D }]
      : [{ t: "#", v: (r, n) => n, k: false, ...D }, { t: "Customer", v: r => r._k ? r.customer : [custL(r), npaTag(r)], txt: custTxt, cls: "nm", ...D },
        { ...noteCol(overTag(over)), ...D },
        { t: "Balance", num: true, v: r => Mz(r.balance), val: r => N(r.balance), ...RC },
        { t: odW(), num: true, v: odCell, val: r => N(r.pending), cls: r => N(r.pending) > 0 ? "bad" : "", ...DU },];
    return h("div", {},
      // ONE WIDTH (owner, 31/12/2026: "make the grid size fixed (width) so that it wont shrink for each condition"):
      // the Loan status table always fills the page width, whatever filter / format / line is chosen
      grid(h, st, { key: "status", wcls: "lr-fixw", ctx: coCtx(state.company), cols, title: [h("b", {}, state.company.name), " · " + (state.company.company_type === "BRANCH" ? "Branch share · " : "") + "Loan status" + (ui.line ? " · " + ui.line : "") + " · as on " + fD(ui.ason) + (unitNote() ? " · " + unitNote() : "")], rows, tcls: "lr-t", freeze: 2, rowKey: r => r.loan_id, onRow: r => openLoan(r.loan_id), rowDt: "Loan detail",
        group: lineOf, groupText: (l, rs) => l + " · " + rs.length + (rs.length === 1 ? " loan" : " loans"),
        sub: rs => tot(rs, "Line total"),   // the grid leaves it out when only one line is shown
        total: rs => tot(rs, "Grand total · " + rs.length + (rs.length === 1 ? " loan" : " loans")), help: statusHelp(full) }),
      null);
  }
  const statusHelp = full => ("Keys: ↑ ↓ ← → move · PgUp / PgDn a page · Ctrl+Home / Ctrl+End first / last line · type (or use 🔍 Find) to go to a line by the cursor's column, Enter = the next one · Ctrl+F = a search box under each heading (keeps only the lines that match) · Enter (or click the marked cell again) opens: Customer / Loan = Loan detail, Due / Pending / Last due = Dues, Paid / Balance = Receipts. "
        + "Dues are paid oldest first. Pending = dues up to the date not yet paid." + (full ? " Rate = effective interest: as given → now (red when lower)." : ""));
  // THE DUES / RECEIPTS POP-UP of one loan: web/loanpop.js (shared with the Dues list), as on the report date
  const loanPop = (ui, kind, r) => loanPopUp(env, kind, r, ui.ason, state.company.id);

  // ---------- Line balances ----------
  // LINE STATUS AND COLLECTION PERFORMANCE TOGETHER (owner, 31/12/2026: "Completely review this report with Loan Health
  // (A, B, C, Receipts) and check how to incorporate here"; "Line Status / Line Collection Performance together"): one row
  // per Line: Running (loans · balance), A Live / B Arrears / C NPA (loans · balance, the groups of Loan health, so the three
  // add up to Running), Dues behind, then the collection performance of the period (This week / Last 4 weeks, Mon – Sun
  // to the As on week): Expected (the dues dated then), Collected (receipts by collected date; ReLoan left out, as Loan
  // health) and %; ReLoan only when there is some. Taps: the Line = its Loan status; a group = its Loan status with that
  // group; Expected / Collected = the loans in a pop-up. "Balances (old)" keeps the earlier table.
  function linesView(ui, st, openLine, hl, hc, hx, stAll) {
    if ((ui.lnView || "perf") === "old") return linesOld(ui, st, l => openLine(l));
    const per = ui.lnPer === "4w" ? "4w" : "wk", today = ui.ason || todayISO(), w0 = weekStartOf(today);
    const from = per === "4w" ? addDays(w0, -21) : w0, to = addDays(w0, 6);
    const byId = new Map((stAll || []).map(r => [r.loan_id, r])), hlId = new Map(hl.map(r => [r.loan_id, r]));
    const lineId = id => { const r = hlId.get(id) || byId.get(id); return r ? lineOf(r) : null; };
    const inP = d => d && d >= from && d <= to;
    const cs = Array.isArray(hc) ? hc.filter(c => inP(c.coll_date)) : [], xs = Array.isArray(hx) ? hx.filter(d => inP(d.due_date)) : [];
    const lnC = c => lineId(c.loan_id) || (c.line_name || NOLINE);
    const ls = [...new Set(hl.map(lineOf).concat(cs.map(lnC), xs.map(d => lineId(d.loan_id) || NOLINE)))].sort((a, b) => (a === NOLINE) - (b === NOLINE) || a.localeCompare(b));
    if (!ls.length) return empty("No running loans or collections on this date.");
    const mk = (L, all) => { const rs = all ? hl : hl.filter(r => lineOf(r) === L), g = k => rs.filter(r => r.grp === k);
      const c = all ? cs : cs.filter(x => lnC(x) === L), x = all ? xs : xs.filter(d => (lineId(d.loan_id) || NOLINE) === L);
      const real = c.filter(y => y.mode !== "RELOAN"), rl = c.filter(y => y.mode === "RELOAN");
      return { line: all ? "Total" : L, k: L, rs, A: g("A"), B: g("B"), C: g("C"), behind: rs.filter(r => N(r.pending_dues) > 0), pend: sum(rs, "pending"),
        exp: sum(x, "amount"), xRows: x, coll: sum(real, "amount"), cRows: real, rl: sum(rl, "amount"), rlRows: rl }; };
    const rows = ls.map(L => Object.assign(mk(L), { _go: () => openLine(L) })), T = mk(null, true);
    // SUB-GROUPS (owner, 31/12/2026: "Add sub-groups option"): A0 – A3, B1 – B2, C1 – C2 in place of A / B / C (ui.lnSub)
    const subOn = !!ui.lnSub, SUBS = HG(effNpa()).filter(g => g[0].length === 2), subOf = (r, k) => r.rs.filter(x => x.sub === k);
    const nb = (rs, bad) => rs.length ? h("span", { class: bad ? "bad" : "" }, h("b", {}, String(rs.length)), h("span", { class: "s" }, " · "), M(sum(rs, "balance"))) : "";
    const pc = r => r.exp ? h("span", { class: "hl-pct" + (r.coll >= r.exp ? " hl-ok" : "") }, Math.round(r.coll * 100 / r.exp) + "%") : "";
    const perTxt = fDs(from).slice(0, 5) + " – " + fDs(to);
    // a pop-up of the loans behind a figure: each loan once with its expected and collected in the period
    function popLoans(r, what) {
      const m = new Map(), put = (id, k, v) => { if (!m.has(id)) m.set(id, { id, exp: 0, coll: 0, n: 0, rl: 0 }); const o = m.get(id); o[k] += v; if (k === "coll") o.n++; };
      r.xRows.forEach(d => put(d.loan_id, "exp", N(d.amount)));
      r.cRows.forEach(c => put(c.loan_id, "coll", N(c.amount)));
      r.rlRows.forEach(c => put(c.loan_id, "rl", N(c.amount)));
      let list = [...m.values()].filter(o => what === "exp" ? o.exp : what === "rl" ? o.rl : o.coll);
      list.forEach(o => { o.r = hlId.get(o.id) || byId.get(o.id) || (r.cRows.concat(r.rlRows).find(c => c.loan_id === o.id)) || { loan_id: o.id, customer: "?" }; });
      list.sort((a, b) => (b[what] - a[what]));
      const T2 = k => list.reduce((a, o) => a + o[k], 0), grp = o => { const x = hlId.get(o.id); return x ? x.sub : "closed / other"; };
      const el = popup(h, { title: ({ exp: "Expected", coll: "Collected", rl: "ReLoan" })[what] + " · " + r.line + " · " + list.length + (list.length === 1 ? " loan" : " loans"), wide: true, cls: "tw-pop hl-pop", onClose: () => el.remove(),
        sub: (per === "4w" ? "Last 4 weeks " : "This week ") + perTxt + " · expected = dues dated then · collected = receipts by collected date",
        chips: [["Expected", M(T2("exp"))], ["Collected", M(T2("coll"))]].concat(T2("exp") ? [["Collected %", Math.round(T2("coll") * 100 / T2("exp")) + "%", T2("coll") < T2("exp") ? "neg" : null]] : []),
        cols: [{ t: "Loan" }, { t: "Loan info" }, { t: "Group" }, { t: "Expected", n: true }, { t: "Collected", n: true }],
        rows: list.slice(0, 500).map(o => ({ line: o.r.line_name || "", cells: [h("span", {}, o.r.customer, loanBtn(h, () => loanPopUp(env, "detail", o.r, today, state.company.id), o.r.customer)),
          o.r.loan_date ? loanNote(h, o.r) : "", grp(o), o.exp ? M(o.exp) : "", o.coll ? [h("b", {}, M(o.coll)), o.n > 1 ? h("span", { class: "s" }, " (" + o.n + ")") : null] : what === "rl" ? M(o.rl) + " ReLoan" : ""] })),
        empty: "No loans.", foot: list.length ? ["Total " + list.length, "", "", M(T2("exp")), M(T2("coll"))] : null,
        note: "Collected may pay older dues too (the books pay the oldest due first). ReLoan receipts are not counted as collected." });
      document.body.append(el);
    }
    const anyRl = T.rl > 0, wait2 = !Array.isArray(hc) || !Array.isArray(hx);
    const fig = (r, k, what) => wait2 ? "…" : r[k] ? M(r[k]) : "";
    const cols = [
      { t: "Line", v: r => r.line, cls: "nm", drill: r => r.k ? () => openLine(r.k) : null, dt: "Loan status of the line" },
      { t: "Running", v: r => nb(r.rs), num: true, txt: r => String(r.rs.length), val: r => sum(r.rs, "balance"), tip: "Running loans · balance (A + B + C)", drill: r => r.k ? () => openLine(r.k) : null, dt: "Loan status of the line" },
      ...(subOn ? SUBS.map(([k, lab, tip]) => ({ t: k, tip: lab + ": " + tip + " · loans, balance under", num: true, cls: "lh-" + k[0] + " lb-sc",
          v: r => { const x = subOf(r, k); return x.length ? [h("b", {}, String(x.length)), h("div", { class: "lb-sb" }, M(sum(x, "balance")))] : ""; },
          txt: r => String(subOf(r, k).length), val: r => sum(subOf(r, k), "balance"), drill: r => r.k && subOf(r, k).length ? () => openLine(r.k, k[0], k) : null, dt: "Loan status of the line, this sub-group" }))
      : [["A", "A · Live", "Closing date today or later"], ["B", "B · Arrears", "Closing date passed, not NPA yet"], ["C", "C · NPA", "Past the NPA days, or marked NPA"]].map(([g, t, tip]) =>
        ({ t, v: r => nb(r[g], g === "C"), num: true, cls: "lh-" + g, txt: r => String(r[g].length), val: r => sum(r[g], "balance"), tip: tip + " · loans · balance", drill: r => r.k && r[g].length ? () => openLine(r.k, g) : null, dt: "Loan status of the line, this group" }))),
      { t: "Dues behind", v: r => r.pend ? h("span", { class: "bad" }, h("b", {}, String(r.behind.length)), h("span", { class: "s" }, " · "), M(r.pend)) : "", num: true, val: r => r.pend, tip: "Loans with dues behind · amount behind" },
      { t: "Expected", v: r => fig(r, "exp"), num: true, val: r => r.exp, cls: "hl-exp", tip: "The dues dated in the period", drill: r => r.exp ? () => popLoans(r, "exp") : null, dt: "the loans expected" },
      { t: "Collected", v: r => wait2 ? "…" : r.coll ? h("b", {}, M(r.coll)) : "", num: true, val: r => r.coll, tip: "Receipts in the period by collected date (ReLoan left out)", drill: r => r.coll ? () => popLoans(r, "coll") : null, dt: "the loans that paid" },
      { t: "%", v: r => wait2 ? "" : pc(r), num: true, val: r => r.exp ? r.coll / r.exp : 0, tip: "Collected as % of Expected" }]
      .concat(anyRl ? [{ t: "ReLoan", v: r => r.rl ? M(r.rl) : "", num: true, val: r => r.rl, cls: "hl-rl", tip: "Re-loans taken without paying in full: not a real collection", drill: r => r.rl ? () => popLoans(r, "rl") : null, dt: "the ReLoan receipts" }] : []);
    const seg = (k, opts, cur, go) => h("div", { class: "seg-row lb-seg", role: "group" }, opts.map(([v, t]) => h("button", { class: "seg" + (cur === v ? " on" : ""), "aria-pressed": String(cur === v), onclick: () => go(v) }, t)));
    const bar = h("div", { class: "lb-bar noprint" },
      h("span", { class: "s" }, "Collection period "), seg("p", [["wk", "This week"], ["4w", "Last 4 weeks"]], per, v => { ui.lnPer = v; render(); }),
      h("span", { class: "s" }, " " + perTxt + "  "),
      h("label", { class: "lb-sub", title: "Show A0 – A3, B1 – B2, C1 – C2 in place of A / B / C" }, h("input", { type: "checkbox", checked: subOn, onchange: e => { ui.lnSub = e.target.checked; render(); } }), " Sub-groups"),
      seg("v", [["perf", "Status & collection"], ["old", "Balances (old)"]], "perf", v => { ui.lnView = v; render(); }),
      (hc && hc.err) || (hx && hx.err) ? h("span", { class: "err" }, " Collections could not be read: " + ((hc && hc.err) || hx.err)) : null);
    // PHONE: one card per Line (the table is too wide): Running, the three groups, dues behind, Expected / Collected / %
    if (phone()) { const pill = (g, t, r) => r[g].length ? h("button", { class: "lb-pill lh-" + g, onclick: e => { e.stopPropagation(); r.k && openLine(r.k, g); } }, t + " ", h("b", {}, String(r[g].length)), " · " + M(sum(r[g], "balance"))) : null;
      const cardOf = (r, tot) => h("div", { class: "card lc-card lb-card" + (tot ? " lc-tot" : ""), role: tot ? null : "button", onclick: tot ? null : () => openLine(r.k) },
        h("div", { class: "lc-hd" }, h("div", { class: "lc-nm" }, r.line), h("b", {}, r.rs.length + " · " + M(sum(r.rs, "balance")))),
        h("div", { class: "lb-pills" }, subOn ? SUBS.map(([k, lab]) => { const x = subOf(r, k); return x.length ? h("button", { class: "lb-pill lh-" + k[0], title: lab, onclick: e => { e.stopPropagation(); r.k && openLine(r.k, k[0], k); } }, k + " ", h("b", {}, String(x.length)), " · " + M(sum(x, "balance"))) : null; })
          : [pill("A", "A", r), pill("B", "B", r), pill("C", "C", r)], r.pend ? h("span", { class: "bad s" }, r.behind.length + " behind · " + M(r.pend)) : null),
        h("div", { class: "lb-perf" }, h("button", { class: "lb-pf", onclick: e => { e.stopPropagation(); r.exp && popLoans(r, "exp"); } }, h("small", {}, "Expected "), fig(r, "exp") || "0"),
          h("button", { class: "lb-pf", onclick: e => { e.stopPropagation(); r.coll && popLoans(r, "coll"); } }, h("small", {}, "Collected "), h("b", {}, fig(r, "coll") || "0")), pc(r),
          r.rl ? h("span", { class: "s" }, " ReLoan " + M(r.rl)) : null));
      return h("div", {}, bar, h("div", { class: "lc-list" }, rows.map(r => cardOf(r)), cardOf(T, true)),
        h("div", { class: "s lr-note noprint" }, "Running = A + B + C (Loan health groups). Tap a card for its loans, a group or Expected / Collected for the list.")); }
    return h("div", {}, bar, table(cols, rows, [T]),
      h("div", { class: "s lr-note noprint" }, "Running = A + B + C (the Loan health groups, written-off loans left out). Expected = the dues dated in the period; Collected = receipts by collected date (they may pay older dues). Tap a Line or a group for its loans, Expected / Collected for the list."));
  }
  function linesOld(ui, st, openLine) {
    const all = st.filter(r => N(r.balance) > 0), run = all.filter(r => !isNpa(r));
    if (!all.length) return empty("No running loans on this date.");
    const ls = [...new Set(all.map(lineOf))].sort((a, b) => (a === NOLINE) - (b === NOLINE) || a.localeCompare(b));
    const rows = ls.map(l => { const rs = run.filter(r => lineOf(r) === l), np = all.filter(r => lineOf(r) === l && isNpa(r));
      return { line: l, n: rs.length, amt: sum(rs, "loan_amount"), coll: sum(rs, "collected"), bal: sum(rs, "balance"), pend: sum(rs, "pending"), odn: rs.filter(r => N(r.pending) > 0).length,
        nn: np.length, nbal: sum(np, "balance"), _go: () => openLine(l) }; });
    const T = { line: "Total", n: sum(rows, "n"), amt: sum(rows, "amt"), coll: sum(rows, "coll"), bal: sum(rows, "bal"), pend: sum(rows, "pend"), odn: sum(rows, "odn"), nn: sum(rows, "nn"), nbal: sum(rows, "nbal") };
    const seg = h("div", { class: "lb-bar noprint" }, h("div", { class: "seg-row lb-seg", role: "group" }, [["perf", "Status & collection"], ["old", "Balances (old)"]].map(([v, t]) =>
      h("button", { class: "seg" + (v === "old" ? " on" : ""), onclick: () => { ui.lnView = v; render(); } }, t))));
    return h("div", {}, seg, table([
      { t: "Line", v: r => r.line, cls: "nm" }, { t: "Loans", num: true, v: r => r.n }, { t: "Given", num: true, v: r => M(r.amt) },
      { t: "Collected", num: true, v: r => M(r.coll) }, { t: "Balance", num: true, v: r => M(r.bal) },
      { t: odW(), num: true, v: r => Mz(r.pend), cls: r => r.pend > 0 ? "bad" : "" }, { t: "Loans " + odW(1), num: true, v: r => r.odn || "", ph: false },
      { t: "Collected %", num: true, v: r => pct(r.coll, r.amt), ph: false },
      { t: "NPA loans", num: true, v: r => r.nn || "", cls: "npa" }, { t: "NPA balance", num: true, v: r => Mz(r.nbal), cls: "npa" }], rows, [T]),
      h("div", { class: "s lr-note noprint" }, "Live running loans (balance left); NPA loans in the last two columns. Tap a line for its live loans."));
  }

  // ---------- Forecast (DOS Weekly Due report, by week or month) ----------
  // a forecast period: its label and the due dates it covers ("" = overdue now: every unpaid due up to the as-on date)
  const fcLabel = (ui, p) => !p ? odW() + " now (till " + fDs(ui.ason) + ")" : ui.step === "month" ? mon(p) : dm(p) + " – " + dm(addDays(p, 6)) + " " + addDays(p, 6).slice(0, 4);
  function fcRange(ui, p) {
    if (!p) return [null, ui.ason];
    const end = ui.step === "month" ? addDays(addMonths(p, 1), -1) : addDays(p, 6), to = ui.fto < ui.ason ? ui.ason : ui.fto, next = addDays(ui.ason, 1);
    return [p > next ? p : next, end < to ? end : to];
  }
  const dayName = d => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(d + "T00:00:00Z").getUTCDay()];
  // weeks (and months) start OPEN (owner: "show weeks heading - opened"); Pending starts closed (it can be long)
  const fcIsOpen = (ui, p) => (ui.fcShut ||= new Set()).has(p) ? false : (ui.fcOpenOd ||= new Set()).has(p) || !!p;
  const runsT = t => { const n = String(t || "").split(",").map(x => Number(x.trim())).filter(x => x > 0), out = [];
    for (let i = 0; i < n.length; i++) { let j = i; while (j + 1 < n.length && n[j + 1] === n[j] + 1) j++; out.push(j > i + 1 ? n[i] + "–" + n[j] : j === i + 1 ? n[i] + ", " + n[j] : String(n[i])); i = j; }
    return out.join(", "); };
  // 182 EXPECTED / COLLECTED / BALANCE (owner: "Forecast report should be expected / collected / balance like that. Better
  // show weeks heading - opened and use standard loan details with Due / Collected against this / Paid old dues"):
  // a heading per week (Pending first), its loans under it with the short loan note; Expected = the dues of the week,
  // Collected = what the receipts to the as-on date paid on THOSE dues, Balance = still unpaid on them, Paid old dues =
  // receipts in the as-on's own week that went to older dues; Running = the balances added up week by week
  function forecastView(ui, fc, openLoan, lnOk) {
    if (!fc.length) return empty("Nothing is due in this period.");
    const keys = [...new Set(fc.map(r => r.period || ""))];
    const list = p => () => { ui.fcList = { p, line: null, y: scroller().scrollTop }; render(); scroller().scrollTop = 0; };
    const wk = ui.step === "month" ? "Month" : "Week";
    let run = 0; const rows = [];
    for (const p of keys) {
      const rs = fc.filter(r => (r.period || "") === p), ex = sum(rs, "expected"), co = sum(rs, "collected"), bl = sum(rs, "bal"), op = sum(rs, "old_paid"); run += bl;
      const open = fcIsOpen(ui, p), nl = rs.filter(r => N(r.dues)).length;
      const toggle = () => { if (open) { ui.fcShut.add(p); ui.fcOpenOd.delete(p); } else { ui.fcShut.delete(p); ui.fcOpenOd.add(p); } render(); };
      const lbl = p ? wk + " · " + fcLabel(ui, p) : "Pending (dues before " + fDs(ui.step === "month" ? ui.ason.slice(0, 8) + "01" : keys.find(Boolean) || ui.ason) + ")";
      rows.push({ _key: "h" + p, p: h("span", {}, (open ? "▾ " : "▸ ") + lbl, h("small", { class: "fc-n" }, " · " + nl + (nl === 1 ? " loan" : " loans"))),
        ex, co, bl, op, run, _cls: "fc-h" + (p ? "" : " od"), _go: toggle });
      if (open) {
        rs.forEach(r => rows.push(Object.assign({}, r, { _key: p + ":" + r.loan_id, _cls: "fc-r",
          p: h("span", {}, "   ", cust(r), loanBtn(h, () => openLoan(r.loan_id), r.customer)), note: loanNote(h, r),
          due: N(r.dues) ? (p ? dayName(r.first_date) + " " + fDs(r.first_date) + " · " : "") + "No " + runsT(r.due_nos) : "",
          ex: N(r.expected), co: N(r.collected), bl: N(r.bal), op: N(r.old_paid), run: null, _go: () => openLoan(r.loan_id) })));
        rows.push({ _key: "l" + p, p: "   Collection list to print ›", ex: null, co: null, bl: null, op: null, run: null, _cls: "sub", _go: list(p) });
      }
    }
    const T = { p: "Total", ex: sum(fc, "expected"), co: sum(fc, "collected"), bl: sum(fc, "bal"), op: sum(fc, "old_paid"), run: null };
    const zz = v => v == null ? "" : N(v) ? M(v) : "–";
    return h("div", {}, table([
      { t: wk + " · Customer", v: r => r.p, cls: "nm" },
      { t: "Loan", v: r => r.note || "", txt: r => r.loan_id ? noteText(r) : "", cls: "lr-lnote", ph: false },
      { t: "Due", v: r => r.due || "", ph: false },
      { t: "Expected", num: true, v: r => zz(r.ex) },
      { t: "Collected", num: true, tip: "Paid on these dues (receipts to the as-on date; advances too)", v: r => zz(r.co), cls: r => N(r.co) > 0 ? "fc-co" : "" },
      { t: "Balance", num: true, v: r => zz(r.bl), cls: r => N(r.bl) > 0 ? "b" : "" },
      { t: "Paid old dues", num: true, tip: "Receipts in this week that went to older dues", v: r => r.op ? M(r.op) : "", ph: false },
      { t: "Running balance", num: true, v: r => r.run == null ? "" : M(r.run) }], rows, [T]),
      h("div", { class: "s lr-note noprint" }, "Expected = the dues of the " + wk.toLowerCase() + "; Collected = what the receipts up to " + fD(ui.ason) + " paid on those dues (oldest due first, advances too); Balance = still to come in. Pending = older dues not paid at the start of this " + wk.toLowerCase() + ". Paid old dues = receipts in this " + wk.toLowerCase() + " that went to older dues. NPA loans are left out. Tap a heading to close / open it, a loan for its detail."));
  }

  // ---------- Forecast > the customers of a period (and line): a collection list to print ----------
  const d6 = s => s ? s.slice(8, 10) + s.slice(5, 7) + s.slice(2, 4) : "";
  // "8, 9, 10, 12" -> "8–10, 12"
  const runs = t => { const n = String(t || "").split(",").map(x => Number(x.trim())).filter(x => x > 0), out = [];
    for (let i = 0; i < n.length; i++) { let j = i; while (j + 1 < n.length && n[j + 1] === n[j] + 1) j++; out.push(j > i + 1 ? n[i] + "–" + n[j] : j === i + 1 ? n[i] + ", " + n[j] : String(n[i])); i = j; }
    return out.join(", "); };
  const rep6 = r => d6(r.loan_date) + " " + (r.frequency === "MONTHLY" ? "MLY" : (d => d === 14 ? "2WK" : d + "D")(r.every_days || 1));
  function dueListView(ui, rs, openLoan, npa) {
    const back = h("button", { class: "mini noprint back-btn", onclick: () => { const y = ui.fcList.y; ui.fcList = null; render(); scroller().scrollTop = y || 0; } }, "‹ Back to Forecast");
    if (!rs.length) return h("div", {}, back, empty("No customer has a due to pay here."));
    const od = !ui.fcList.p;
    // BY DATE (owner: "show party by date order"): the customers in due-date order (the first unpaid due of the period),
    // under a heading per date when there are several dates ("Mon 28/12 · 5 · 1,20,000")
    rs = rs.slice().sort((a, b) => String(a.first_date || "").localeCompare(String(b.first_date || "")) || String(a.customer || "").localeCompare(String(b.customer || "")));
    const byDate = new Set(rs.map(r => r.first_date)).size > 1;
    const rows = []; let i = 0, cur = null;
    for (const r of rs) {
      if (byDate && r.first_date !== cur) { cur = r.first_date; const lr = rs.filter(x => x.first_date === cur); rows.push({ _k: "grp", text: (cur ? dayName(cur) + " " + fDs(cur) : "No date") + " · " + lr.length + " · " + M(sum(lr, "amount")) }); }
      rows.push(Object.assign({}, r, { _i: ++i, _go: () => openLoan(r.loan_id) }));
    }
    const dates = r => r.first_date === r.last_date ? fDs(r.first_date) : fDs(r.first_date) + " – " + fDs(r.last_date);
    return h("div", {}, back,
      table([{ t: "#", v: r => r._i, ph: false }, { t: "Customer", v: r => custL(r), cls: "nm" },
        { t: "Phone", v: r => r.phone ? h("a", { href: "tel:" + r.phone, onclick: e => e.stopPropagation() }, r.phone) : "" },
        { t: "Loan date", v: r => r.loan_date ? rep6(r) : "", ph: false }, { t: "Due", v: r => r.due_nos ? runs(r.due_nos) + " / " + r.n_dues : "", ph: false }, { t: "Due date", v: r => dates(r), ph: false },
        { t: od ? odW() : "To collect", num: true, v: r => M(r.amount), cls: od ? "bad b" : "b" },
        !od && { t: odW() + " now", num: true, v: r => Mz(r.overdue), cls: "bad", ph: false },
        { t: "Balance", num: true, v: r => M(r.balance) }, { t: "Last paid", v: r => fDs(r.last_coll), ph: false },
        { t: "Collected", v: () => "", cls: "lr-write", ph: false }].filter(Boolean), rows,
        [{ _i: "", customer: rs.length + (rs.length === 1 ? " customer" : " customers"), party_code: "", phone: "", loan_date: "", due_nos: "", n_dues: "", first_date: "", last_date: "",
           amount: sum(rs, "amount"), overdue: sum(rs, "overdue"), balance: sum(rs, "balance"), last_coll: "" }]),
      npaFollow(npa || [], openLoan),
      h("div", { class: "s lr-note noprint" }, "Print gives a list to take out: the Collected column is left empty to write in. Tap a customer for the loan detail."));
  }
  // the collection list's NPA loans: no fixed due, not in the totals; to visit and follow up
  function npaFollow(rs, openLoan) {
    if (!rs.length) return null;
    const rows = rs.slice().sort((a, b) => lineOf(a).localeCompare(lineOf(b)) || a.customer.localeCompare(b.customer)).map(r => Object.assign({}, r, { _go: () => openLoan(r.loan_id) }));
    return h("div", { class: "lr-npafol" }, h("h3", { class: "lr-h3" }, "NPA – follow up (no fixed due, not in the totals above)"),
      table([{ t: "Customer", v: r => [custL(r), npaTag(r)], cls: "nm" },
        { t: "Phone", v: r => { const p = (NP.get(r.loan_id) || {}).phone; return p ? h("a", { href: "tel:" + p, onclick: e => e.stopPropagation() }, p) : ""; } },
        { t: "Loan date", v: r => r.loan_date ? rep6(r) : "", ph: false },
        { t: "Balance", num: true, v: r => M(r.balance) }, { t: "Last paid", v: r => r.loan_date ? fDs(r.last_coll) || "none" : "" },
        { t: "Collected", v: () => "", cls: "lr-write", ph: false }], rows,
        [{ customer: rs.length + (rs.length === 1 ? " NPA loan" : " NPA loans"), party_code: "", loan_date: "", line_name: " ", balance: sum(rs, "balance"), last_coll: "" }]));
  }

  // ---------- NPA (migration 059): the NPA loans, then the overdue ageing of every running loan ----------
  function nplView(ui, st, openLoan, colls) {
    const all = st.filter(r => N(r.balance) > 0);
    if (!all.length) return empty("No running loans on this date.");
    const nd = effNpa();
    const od = r => (r.oldest_unpaid ? days(r.oldest_unpaid, ui.ason) : 0);
    const npa = all.filter(isNpa).sort((a, b) => od(b) - od(a) || (a.customer || "").localeCompare(b.customer || ""));
    const x = r => NP.get(r.loan_id) || {};
    const allBal = sum(all, "balance");
    // rate if nothing more comes: each loan, and all NPA loans together (each paid out on its own loan date)
    const stopOf = r => colls ? stopPM([{ date: r.loan_date, amt: paidOut(r) }], colls.get(r.loan_id) || []) : undefined;
    // all NPA loans: the loans' rates averaged, weighted by what each paid out (one rate over loans of different dates is not reliable)
    const allStop = colls ? (() => { let w = 0, t = 0; for (const r of npa) { const q = stopOf(r); if (q == null) continue; w += paidOut(r); t += q * paidOut(r); } return w ? t / w : null; })() : undefined;
    const chips = [["NPA loans", npa.length + " of " + all.length], ["NPA balance", M(sum(npa, "balance")) + " · " + (pct(sum(npa, "balance"), allBal) || "0%")],
      ["Eff. loss", M(sum(npa, capital)) + " · " + (pct(sum(npa, capital), sum(npa, paidOut)) || "0%") + " of paid out", "If no NPA balance is collected: paid out (loan - interest - documents) " + M(sum(npa, paidOut)) + " and not come back yet"],
      ["Rate if no more", colls ? pmSigned(allStop) : "…", "All NPA loans: each loan's rate if nothing more is collected, averaged by the money paid out" + (allStop != null && allStop > -1 ? " (" + paText(allStop) + ")" : ""), allStop != null && allStop < 0 ? "bad" : ""],
      ["Recovered since NPA", M(sum(npa, r => x(r).recovered))]];
    const B = [["0", "Not " + odW(1), 0, 0], ["1", "1 – 30 days", 1, 30], ["2", "31 – 60 days", 31, 60], ["3", "61 – 90 days", 61, 90], ["4", "91 – 180 days", 91, 180], ["5", "181 – 365 days", 181, 365], ["6", "Over 1 year", 366, 1e9]];
    const bk = r => B.find(b => od(r) >= b[2] && od(r) <= b[3])[0];
    const sumRows = B.map(([k, t]) => { const rs = all.filter(r => bk(r) === k);
      return { t, k, n: rs.length, pend: sum(rs, "pending"), bal: sum(rs, "balance"), _cls: (ui.bucket === k ? "on " : "") + (k !== "0" && B.find(b => b[0] === k)[3] > nd ? "npl" : ""),
        _go: rs.length ? () => { ui.bucket = ui.bucket === k ? null : k; render(); } : null }; });
    const list = ui.bucket ? all.filter(r => bk(r) === ui.bucket).sort((a, b) => od(b) - od(a)) : [];
    const since = r => [x(r).since ? fDs(x(r).since) : "–", h("div", { class: "lr-sub" }, od(r) ? od(r) + " days late" : "not late")];
    return h("div", {},
      h("div", { class: "lr-chips lr-npachips" }, chips.map(([t, v, tip, cls]) => h("span", { class: "lr-chip" + ((t === "NPA loans" && npa.length) || cls === "bad" ? " bad" : "") + (/^Rate/.test(t) ? " sens" : ""), title: tip || null }, h("small", {}, t), v))),
      npa.length ? h("div", { class: "lr-assume" }, ASSUME, h("span", { class: "sens" }, " " + ASSUME_RATE)) : null,
      npa.length ? table([{ t: "Customer", v: r => r._k ? r.customer : [custL(r), npaTag(r)], cls: "nm" }, { ...noteCol(), ph: false },
        { t: "Balance", num: true, v: r => M(r.balance) },
        { t: "Eff. loss", num: true, v: r => { const c = r._k ? r.cap : capital(r), po = r._k ? r.po : paidOut(r); return c ? [M(c), h("div", { class: "lr-sub" }, pct(c, po) + " of paid out")] : "0"; }, cls: "bad" },
        { t: "Rate if no more", sens: true, num: true, v: r => { const q = r._k ? allStop : stopOf(r); return q === undefined ? "…" : pmSigned(q); }, cls: r => { const q = r._k ? allStop : stopOf(r); return q != null && q < 0 ? "bad" : ""; } },
        { t: "NPA since", v: r => r._k ? "" : since(r), ph: false },
        { t: "Last paid", v: r => r._k ? "" : r.last_coll ? [fDs(r.last_coll), h("div", { class: "lr-sub" }, days(r.last_coll, ui.ason) + "d ago")] : "none", ph: false },
        { t: "Recovered", num: true, v: r => Mz(r._k ? r.rec : x(r).recovered), ph: false }],
        npa.map(r => Object.assign({}, r, { _go: () => openLoan(r.loan_id) })),
        [{ _k: "tot", customer: npa.length + " NPA loans", party_code: "", loan_amount: sum(npa, "loan_amount"), balance: sum(npa, "balance"), cap: sum(npa, capital), po: sum(npa, paidOut), rec: sum(npa, r => x(r).recovered) }])
        : empty("No NPA loans on this date."),
      h("div", { class: "s lr-note noprint" }, "NPA = loans whose closing date (last due) is more than " + nd + " days ago (by itself, until the balance is paid) and loans marked NPA by hand (Entries > NPA & Write-off, or Loan detail; Back to Live takes a hand mark off). Collections stay open: any money can still be entered."),
      h("h3", { class: "lr-h3" }, odW() + " ageing · every running loan"),
      table([{ t: "Oldest unpaid due", v: r => r.t, cls: "nm" }, { t: "Loans", num: true, v: r => r.n || "" }, { t: odW(), num: true, v: r => Mz(r.pend) },
        { t: "Balance", num: true, v: r => Mz(r.bal) }, { t: "%", num: true, v: r => r.n ? pct(r.bal, allBal) : "" }], sumRows,
        [{ t: "Total", n: all.length, pend: sum(all, "pending"), bal: allBal }], "lr-sum"),
      ui.bucket && h("div", { class: "s lr-note" }, "Showing " + B.find(b => b[0] === ui.bucket)[1] + " · tap it again to close."),
      list.length ? table([{ t: "Customer", v: r => [custL(r), npaTag(r)], cls: "nm" }, { ...noteCol(), ph: false },
        { t: "Pending", num: true, v: r => N(r.pending) > 0 ? r.pending_dues + " · " + M(r.pending) : "–", cls: r => N(r.pending) > 0 ? "bad" : "" },
        { t: "Balance", num: true, v: r => M(r.balance) }, { t: "Days", num: true, v: r => od(r) || "–", cls: r => od(r) > nd ? "bad b" : "" },
        { t: "Last receipt", v: r => r.last_coll ? fDs(r.last_coll) + " · " + days(r.last_coll, ui.ason) + "d ago" : "none", ph: false }],
        list.map(r => Object.assign({}, r, { _go: () => openLoan(r.loan_id) }))) : null);
  }

  // ---------- one loan (DOS Loan Dues Status / Loan Ledger) ----------
  function detailView(ui, d) {
    if (!d) return empty("Loan not found.");
    const L = d.loan, ason = ui.ason;
    const dues = d.dues.map(x => { const left = N(x.amount) - N(x.paid), past = x.due_date <= ason;
      let st, cls = "";
      // SMALL SHORT (migration 144): a due short within the Settings tolerance counts as paid; the short is still owed
      if (left <= N(x.short)) { const late = x.paid_on ? days(x.due_date, x.paid_on) : 0; st = "Paid " + fDs(x.paid_on) + (late > 0 ? " · " + late + " days late" : late < 0 ? " · in advance" : " · on time") + (N(x.short) > 0 ? " · short " + M(x.short) : ""); cls = late > 0 ? "warnr" : "okr"; }
      else if (past) { st = (N(x.paid) ? "Part paid · " : "Not paid · ") + days(x.due_date, ason) + " days late"; cls = "badr"; }
      else st = N(x.paid) ? "Part paid in advance" : "To pay";
      return Object.assign({}, x, { left, st, _cls: cls }); });
    const now = dues.filter(x => x.due_date <= ason);
    const collected = sum(d.collections, "amount");
    // EFFECTIVE INTEREST (owner): what was paid out on the loan date (loan - interest - documents) against the money back.
    // Given = by the dues as agreed; Now = by the real collections up to the "as on" date, what is still to pay counted on its due
    // date (an overdue amount on the "as on" date), so late payment lowers it; a closed loan shows what it earned.
    const net = N(L.loan_amount) - N(L.interest) - N(L.documents), bal = N(L.loan_amount) - collected;
    const { given, now: actual } = loanRates(net, L.eff_date || L.loan_date, dues.map(x => ({ date: x.due_date, amt: N(x.amount), left: x.left })),
      d.collections.map(c => ({ date: c.coll_date, amt: N(c.amount) })), ason);
    const chips = [["Loan", M(L.loan_amount), L.share != null ? "This branch's share: " + L.share + "% of the Common loan of " + M(L.full_amount) : ""],
      ...(L.share != null ? [["Branch share", L.share + "% of " + M(L.full_amount)]] : []), ["Due till now", now.length + " · " + M(sum(now, "amount"))], ["Paid", M(collected)],
      ["Pending", M(sum(now, "left"))], ["Balance", M(bal)],
      ["Rate given", pmText(given), "Effective interest as agreed: " + M(net) + " paid out on " + fD(L.loan_date) + " against the dues on their dates" + (given != null ? " (" + paText(given) + ")" : "")],
      [bal > 0 ? "Rate now" : "Rate earned", pmText(actual), (bal > 0 ? "Effective interest by the real collections up to " + fD(ason) + "; what is still to pay is counted on its due date (overdue on " + fD(ason) + ")"
        : "Effective interest the loan really earned, by the dates the money came in") + (actual != null ? " (" + paText(actual) + ")" : ""),
        given != null && actual != null && actual < given - 0.00005 ? "bad" : ""]];
    // an NPA loan: what is lost if its balance is never collected (ASSUME)
    const isN = bal > 0 && (NP.get(L.id) || {}).npa;
    if (isN) { const loss = Math.max(0, net - collected), stop = stopPM([{ date: L.loan_date, amt: net }], d.collections.map(c => ({ date: c.coll_date, amt: N(c.amount) })));
      chips.push(["Eff. loss", M(loss) + " · " + (pct(loss, net) || "0%") + " of paid out", "If the balance is never collected: paid out " + M(net) + " - collected " + M(collected), loss > 0 ? "bad" : ""],
        ["Rate if no more", pmSigned(stop), "Effective interest if nothing more is collected" + (stop != null && stop > -1 ? " (" + paText(stop) + ")" : ""), stop != null && stop < 0 ? "bad" : ""]); }
    const BY = canHist() && ui.data.lh && ui.data.lh.rows ? byDay(ui.data.lh.rows) : null;
    // WHO PAID WHAT (owner: "like TBrowse"): the collections up to the as-on date, oldest first, each into the oldest unpaid
    // due (the same rule as the database); Enter / a second click on a receipt = the dues it paid, on a due = its receipts
    const byDue = new Map(), byColl = new Map();
    { const left = dues.map(x => ({ x, left: N(x.amount) })); let k = 0;
      const cs = d.collections.map((c, i) => ({ c, i })).sort((a, b) => a.c.coll_date < b.c.coll_date ? -1 : a.c.coll_date > b.c.coll_date ? 1 : N(a.c.line_no) - N(b.c.line_no));
      for (const { c, i } of cs) { let amt = N(c.amount); const got = [];
        while (amt > 0 && k < left.length) { const take = Math.min(amt, left[k].left);
          if (take > 0) { got.push([left[k].x, take]); if (!byDue.has(left[k].x.due_no)) byDue.set(left[k].x.due_no, []); byDue.get(left[k].x.due_no).push([c, take]); left[k].left -= take; amt -= take; }
          if (left[k].left <= 0) k++; }
        if (amt > 0) got.push([null, amt]);
        byColl.set(i, got); } }
    const pop = o => { const back = document.activeElement; let el = null;
      const close = () => { if (el) el.remove(); if (back && back.isConnected) back.focus({ preventScroll: true }); };
      el = popup(h, Object.assign({ onClose: close, sub: "Loan Date: " + fD(L.loan_date) + " · " + M(L.loan_amount) + " · " + typeOf(L) + " · as on " + fD(ason) }, o));
      document.body.append(el); const x = el.querySelector(".cp-hd button"); if (x) x.focus({ preventScroll: true }); };
    const popColl = (c, i) => { const got = byColl.get(i) || [];
      pop({ title: "Receipt of " + fD(c.coll_date) + (c.line_no != null ? " · Sl.No " + c.line_no : "") + " · " + cust(L), chips: [["Amount", M(c.amount)], ["Mode", modeName(c.mode) || "Cash"]],
        cols: [{ t: "Due" }, { t: "Due date" }, { t: "Due amount", n: true }, { t: "Paid into it", n: true }],
        rows: got.map(([x, a]) => x ? { cells: [x.due_no, fDs(x.due_date), M(x.amount), M(a)] } : { cls: "late", cells: ["–", "", "", M(a) + " over the loan balance"] }),
        foot: ["Total", "", "", M(got.reduce((s, g) => s + g[1], 0))], empty: "This receipt is not counted up to " + fD(ason) + "." }); };
    const popDue = x => { const got = byDue.get(x.due_no) || [];
      pop({ title: "Due " + x.due_no + " of " + fD(x.due_date) + " · " + cust(L), chips: [["Due", M(x.amount)], ["Paid", M(x.paid)], ["Still to pay", M(x.left), x.left > 0 && x.due_date <= ason ? "neg" : null], ["Status", x.st]],
        cols: [{ t: "Date" }, { t: "Sl.No" }, { t: "Receipt", n: true }, { t: "Into this due", n: true }],
        rows: got.map(([c, a]) => ({ cells: [fDs(c.coll_date), c.line_no == null ? "" : String(c.line_no), M(c.amount), M(a)] })),
        foot: got.length ? ["Total", "", "", M(got.reduce((s, g) => s + g[1], 0))] : null, empty: "Nothing paid into this due up to " + fD(ason) + "." }); };
    const G = !phone();   // laptop / tablet: the two tables are standard grids (TBrowse keys), side by side
    const collRows = d.collections.map((c, i) => Object.assign({}, c, { k: "c" + i, _go: G ? () => popColl(c, i) : null }));
    // 182 the as-on line and the coloured due numbers, as every loan pop-up (loanpop.js dueMarks)
    const DMk = dueMarks(dues, ason);
    const dueRows = dues.map(x => Object.assign({}, x, { k: "d" + x.due_no, _cls: [x._cls, DMk.row(x)].filter(Boolean).join(" "), _go: G ? () => popDue(x) : null }));
    return h("div", {},
      h("div", { class: "card lr-head" },
        h("div", {}, h("b", {}, cust(L)), h("span", { class: "s" }, " · " + (L.line_name || NOLINE)), " ", npaBar(ui, L, bal)),
        h("div", { class: "s" }, "Loan Date: " + fD(L.loan_date) + " · " + typeOf(L) + " · " + L.n_dues + " dues · Interest " + M(L.interest) + " · Documents " + M(L.documents)
          + (N(L.mediator_amount) ? " · Mediator " + M(N(L.mediator_amount)) + (L.mediator_name ? " (" + L.mediator_name + ")" : "") : "") + (L.narration ? " · " + L.narration : "")),
        h("div", { class: "lr-chips" }, chips.map(([t, v, tip, cls]) => h("span", { class: "lr-chip" + ((t === "Pending" && v !== "0") || cls === "bad" ? " bad" : "") + (/^Rate/.test(t) ? " sens" : ""), title: tip || null }, h("small", {}, t), v))),
        isN && h("div", { class: "lr-assume" }, ASSUME, h("span", { class: "sens" }, " " + ASSUME_RATE))),
      // laptop / tablet SIDE BY SIDE: the COLLECTIONS on the LEFT (owner: "collections are the source of truth"), the dues they pay
      // (oldest first) on the right; phone: collections first, then the dues
      h("div", { class: "lr-side" },
      // LOAN LEDGER (owner, the Collections table of Loan detail: "make this as Loan ledger ... add a column log"): the loan
      // (Loan column), then each receipt oldest first with the running Balance and the Log (who entered / changed it);
      // Enter / a second click on a receipt = the dues it paid
      h("div", {}, !G && h("h3", { class: "lr-h3" }, "Loan ledger"), (G && (gridNext = { key: "detail-coll", title: "Loan ledger", dt: "the dues it paid", freeze: 0, rowKey: r => r.k, natural: true }), null),
      (() => { let run = N(L.loan_amount);
        const lg = [{ k: "loan", coll_date: L.eff_date || L.loan_date, posted_on: L.loan_date, desc: "Loan" + (L.narration ? " · " + L.narration : ""), loan: N(L.loan_amount), bal: run }]
          .concat(collRows.slice().sort((a, b) => a.coll_date < b.coll_date ? -1 : a.coll_date > b.coll_date ? 1 : N(a.line_no) - N(b.line_no))
            .map(c => Object.assign({}, c, { desc: [c.mode ? modeName(c.mode) : (c.book || ""), c.narration || ""].filter(Boolean).join(" · "), rec: N(c.amount), bal: (run -= N(c.amount)) })));
        const hasLog = !!BY || d.collections.some(r => r.by || r.at);
        // POSTED (owner: "add posting date"; migration 143): Date = the day the money came (collected on), Posted = the
        // Collections sheet's date (into the accounts); Sl.No is that sheet's line
        return table([{ t: "Eff. Date", tip: "Loan: the effective date (the day the money was given) · Receipt: the day it was collected", v: r => r._k ? r.coll_date : fDs(r.coll_date) },
          { t: "Posting Date", tip: "The date in the accounts: the loan date, or the Collections sheet's date", v: r => r._k || !r.posted_on ? "" : h("span", { class: r.posted_on !== r.coll_date ? "" : "s" }, fDs(r.posted_on)) },
          { t: "Sl.No", v: r => r.line_no == null ? "" : String(r.line_no), cls: "lr-sl", th: "lr-sl" },
          { t: "Particulars", v: r => r.desc || "" },
          { t: "Loan", num: true, v: r => r.loan == null ? "" : M(r.loan) }, { t: "Receipt", num: true, v: r => r.rec == null ? "" : M(r.rec) },
          { t: "Balance", num: true, v: r => r.bal == null ? "" : r._k ? h("b", { class: r.bal < 0 ? "bad" : "" }, M(r.bal)) : M(r.bal) },
          ...(hasLog ? [{ t: "Log", sens: true, v: r => r._k ? "" : r.k === "loan" ? loanLog(ui.data.lh && ui.data.lh.rows) : logOf(r, BY) }] : [])], lg,
          [{ coll_date: d.collections.length + (d.collections.length === 1 ? " receipt" : " receipts"), loan: N(L.loan_amount), rec: collected, bal: bal, _k: "tot" }]); })()),
      h("div", {}, !G && h("h3", { class: "lr-h3" }, "Dues"), (G && (gridNext = { key: "detail-dues", title: "Dues", dt: "the receipts that paid it", freeze: 0, rowKey: r => r.k, natural: true }), null),
      table([{ t: "Due", v: r => r.due_no === "" ? "" : DMk.no(h, r), txt: r => String(r.due_no) }, { t: "Date", v: r => fDs(r.due_date) }, { t: "Amount", num: true, v: r => M(r.amount) },
        { t: "Paid", num: true, v: r => Mz(r.paid) }, { t: "Still to pay", num: true, v: r => Mz(r.left) }, { t: "Status", v: r => r.st, cls: "st" }], dueRows,
        [{ due_no: "", due_date: "", amount: sum(dues, "amount"), paid: sum(dues, "paid"), left: sum(dues, "left"), st: "" }]))),
      historyCard(ui));
  }

  // Loan detail: Live / NPA and the hand marks (administrator / manager, a reason each time)
  function npaBar(ui, L, bal) {
    const w = WO.get(L.id);
    if (w) return h("span", { class: "lr-npabar" },
      h("span", { class: "lr-tag npa" }, "Written off " + fDs(w.wo_date)),
      h("span", { class: "s" }, " " + M(w.wo_amount) + " · recovered " + M(w.recovered) + " · claim " + M(w.claim) + (w.reason ? " · " + w.reason : "") + (w.wo_by ? " · " + w.wo_by : "")),
      canWo() && !N(w.recovered) && h("button", { class: "mini noprint", onclick: () => woUndo(ui, L) }, "Undo write-off"));
    return h("span", {}, npaBarLive(ui, L, bal), bal > 0 && canWo() && h("button", { class: "mini noprint lr-wobtn", title: "Take the balance out of the books (Loan write-off); the customer still owes it, and anything collected later is Bad debts recovered", onclick: () => woAsk(ui, L, bal) }, "Write off…"));
  }
  const canWo = () => state.me && state.me.role === "admin" && state.company && state.company.company_type !== "BRANCH";
  const woReload = ui => { ["wo", "np", "nh", "fc", "fl", "st", "dt", "lh"].forEach(k => delete ui.data[k]); render(); };
  async function woUndo(ui, L) {
    const note = window.prompt("Undo the write-off of " + cust(L) + " - type the reason:");
    if (note == null) return; if (!note.trim()) { window.alert("Type the reason."); return; }
    const { error } = await sb.rpc("loan_writeoff_undo", { p_loan: L.id, p_reason: note.trim() });
    if (error) { window.alert(niceError(error)); return; } woReload(ui);
  }
  // the write-off sheet (standard pop-up): the date (default: today, or the last receipt if later), the balance, the reason
  function woAsk(ui, L, bal) {
    const back = document.activeElement; let el = null, dt = todayISO(), busy = false;
    const last = ((ui.data.dt && ui.data.dt.rows && ui.data.dt.rows.collections) || []).reduce((a, c) => ((c.posted_on || c.coll_date) > a ? (c.posted_on || c.coll_date) : a), "");
    if (last > dt) dt = last;
    const close = () => { if (el) el.remove(); el = null; if (back && back.isConnected) back.focus({ preventScroll: true }); };
    const ta = h("textarea", { class: "fu-note", rows: 2, placeholder: "Reason (needed): e.g. customer not traceable, no assets" }), err = h("div", { class: "err-s" });
    const go2 = async () => { if (busy) return; if (!ta.value.trim()) { err.textContent = "Type the reason."; ta.focus(); return; }
      busy = true; err.textContent = "";
      const { error } = await sb.rpc("loan_writeoff", { p_loan: L.id, p_date: dt, p_reason: ta.value.trim() }); busy = false;
      if (error) { err.textContent = niceError(error); return; } close(); woReload(ui); };
    const body = h("div", { class: "fu-clr" },
      h("div", { class: "row" }, h("label", { class: "s" }, "Write-off date"), dateBox(h, { key: "lr-wodt", value: dt, onChange: v => { dt = v; } })),
      h("div", { class: "s lr-assume" }, "The balance (" + M(bal) + ") leaves the books: Loan write-off Dr / Loan A/C Cr" + (L.branch_pct ? "" : "") +
        ". The customer still owes it: the loan stays in Loan reports > Written off, and anything collected later goes to Bad debts recovered (income). It leaves the live reports and the Dues list."),
      ta, err, h("div", { class: "row fu-acts" }, h("button", { class: "btn sec", onclick: close }, "Cancel"), h("button", { class: "btn", onclick: go2 }, "Write off " + M(bal))));
    el = popup(h, { title: "Write off · " + cust(L), sub: "Loan of " + fD(L.loan_date) + " · " + M(L.loan_amount) + (last ? " · last receipt " + fD(last) : " · no receipt yet"),
      chips: [["Balance to write off", M(bal), "neg"]], body, onClose: close });
    document.body.append(el); setTimeout(() => ta.focus(), 0);
  }
  function npaBarLive(ui, L, bal) {
    const x = NP.get(L.id) || {};
    // 169 NPA = the hand mark only (owner: "client agreed to manually mark NPA"): Mark NPA / Back to Live
    const st = bal <= 0 ? "Closed" : x.npa ? "NPA · marked " + fDs(x.since) : isArr({ loan_id: L.id, balance: bal }) ? "Arrears · closing date " + fDs(CL.get(L.id)) + " passed" : "Live";
    const mark = async (mode, what) => {
      const note = window.prompt(what + " - type the reason:");
      if (note == null) return;
      if (!note.trim()) { window.alert("Type the reason."); return; }
      const { error } = await sb.rpc("set_loan_npa", { p_loan: L.id, p_mode: mode, p_note: note.trim() });
      if (error) { window.alert(niceError(error)); return; }
      ["np", "nh", "fc", "fl"].forEach(k => delete ui.data[k]); render();
    };
    const hist = (ui.data.nh && ui.data.nh.rows) || [];
    // NPA HISTORY (owner: "NPA marking should have activity log like by system, by user xxx"; migration 161): the hand
    // marks (by user …) and the system's own changes by the days rule (by system), newest first
    const word = m => m === "NPA" ? "NPA by hand" : m === "LIVE" ? "Keep live" : m === "NPA_SYS" ? "NPA" : m === "AUTO" ? "Live / Old arrears" : "Automatic";
    const line = g => g.sys ? (g.new === "NPA_SYS" ? "NPA" : "Out of NPA") + " by system on " + fDs(String(g.at).slice(0, 10)) + ": " + (g.note || "")
      : (g.new === "NPA" ? "Marked NPA" : g.new === "LIVE" ? "Kept live" : "Back to Live") + " by user " + (g.by || "?") + " on " + fDs(String(g.at).slice(0, 10)) + ": " + (g.note || "");
    return h("span", { class: "lr-npabar" },
      h("span", { class: "lr-tag " + (x.npa ? "npa" : isArr({ loan_id: L.id, balance: bal }) ? "old" : "live") }, st),
      bal > 0 && canMark() && [x.hand !== "NPA" && h("button", { class: "mini noprint", onclick: () => mark("NPA", "Mark this loan NPA") }, "Mark NPA"),
        x.hand === "NPA" && h("button", { class: "mini noprint", onclick: () => mark(null, "Back to Live (take the NPA mark off)") }, "Back to Live")],
      hist.length ? h("span", { class: "s lr-npahist", title: "NPA history (newest first):\n" + hist.map(line).join("\n") },
        " · " + line(hist[0]), hist.length > 1 && h("button", { class: "mini noprint", onclick: () => { ui.nhAll = !ui.nhAll; render(); } }, ui.nhAll ? "Hide history" : "NPA history (" + hist.length + ")"),
        ui.nhAll && h("ol", { class: "s lr-nhlist" }, hist.map(g => h("li", {}, line(g))))) : null);
  }

  // ---------- Collections (DOS COLLECTIONS REPORT / Collection Summary) ----------
  function collView(ui, rows, openLoan) {
    if (!rows.length) return empty("No collections in this period.");
    // the date the list goes by: collected on (r.coll_date) or the posting date (r.posted_on, the Collections sheet)
    const pst = ui.cdt === "posted", dOf = r => pst ? r.posted_on || r.coll_date : r.coll_date;
    const diff = rows.some(r => r.posted_on && r.posted_on !== r.coll_date);   // a second date column only when they differ
    const by = ui.cby, keyOf = r => by === "date" ? dOf(r) : by === "line" ? lineOf(r) : cust(r);
    const keys = [...new Set(rows.map(keyOf))].sort((a, b) => by === "date" ? (a < b ? -1 : 1) : a.localeCompare(b));
    const out = [];
    for (const k of keys) {
      const rs = rows.filter(r => keyOf(r) === k);
      out.push({ _k: "grp", text: (by === "date" ? fD(k) : k) + " · " + rs.length + (rs.length === 1 ? " receipt · " : " receipts · ") + M(sum(rs, "amount")) });
      rs.forEach(r => out.push(Object.assign({}, r, { _go: () => openLoan(r.loan_id) })));
    }
    // the totals under the list: one chip per Mode (was per Paid-in A/C)
    const books = [...new Set(rows.map(r => r.mode || "CASH"))].map(b => [modeName(b), sum(rows.filter(r => (r.mode || "CASH") === b), "amount")]);
    return h("div", {}, table([
      { t: pst ? "Posted" : "Collected", v: r => fDs(dOf(r)), ph: by !== "date" ? undefined : false },
      diff && { t: pst ? "Collected" : "Posted", v: r => r._k ? "" : fDs(pst ? r.coll_date : r.posted_on), ph: false, cls: "lr-fill" },
      { t: "Sl.No", v: r => r._k || r.line_no == null ? "" : String(r.line_no), cls: "lr-sl", th: "lr-sl" },   // the line's No on that day's Collections sheet
      { t: "Customer", v: r => r._k ? r.customer : custL(r), cls: "nm" },
      // the same loan information as the Collections ENTRY screen (owner; migration 068): Loan date + repeat ("050126 MLY"),
      // Loan amt, Due ("7/20 · 03/08" = the due this receipt paid into, "Overdue X" in red under it), the balance after it
      // 181 the short loan note as in Loan status (owner: "use the loan details (finalized as per Loan status report)")
      { t: "Loan", v: r => r._k || !r.loan_date ? "" : loanNote(h, r), txt: r => r._k || !r.loan_date ? "" : noteText(r), cls: "lr-lnote", ph: false },
      { t: "Due", v: r => r._k || r.loan_date == null ? "" : [h("span", { class: "lr-due1" }, r.due_no ? r.due_no + "/" + (r.n_dues || "?") + " · " + fDm(r.due_date) : "All paid"),
          N(r.overdue) > 0 ? h("span", { class: "lr-due2 neg" }, odW() + " " + M(r.overdue)) : null], cls: "lr-fill lr-duec" },
      // MODE instead of "Paid in" (owner: "replace Paid in with Mode"; migration 114): Cash / Bank / RTGS / GPay
      { t: "Mode", v: r => r._k === "tot" ? "Total" : r._k ? "" : modeName(r.mode || "CASH") }, { t: "Amount", num: true, v: r => M(r.amount) },
      { t: "Balance", num: true, v: r => r._k || r.balance == null ? "" : M(r.balance), ph: false, cls: "lr-fill" },
      { t: "Narration", v: r => r.narration || "", ph: false }].filter(Boolean), out,
      [{ _k: "tot", coll_date: "", customer: rows.length + (rows.length === 1 ? " receipt" : " receipts"), loan_no: "", book: "Total", amount: sum(rows, "amount"), narration: "" }]),
      h("div", { class: "lr-books" }, books.map(([b, a]) => h("span", { class: "lr-chip" }, h("small", {}, b || "?"), M(a))),
        (() => { const rec = sum(rows.filter(r => { const x = NP.get(r.loan_id); return x && x.npa && x.since && r.coll_date >= x.since; }), "amount");
          return rec ? h("span", { class: "lr-chip npa", title: "Receipts of loans that are NPA (as on the To date), taken after they became NPA" }, h("small", {}, "Recovered from NPA loans"), M(rec)) : null; })()));
  }

  // ---------- Loans & Collections: totals per Day / Week / Month / Customer (owner); tap Loans or Collections for the list, a loan for its Loan detail ----------
  function sumView(ui, loans, colls, openLoan) {
    const by = ui.sby;
    const wkStart = d => weekStartOf(d);   // the company's week start
    const ck = r => r.customer + "\u0001" + (r.party_code || "");
    const keyOf = d => by === "day" ? d : by === "week" ? wkStart(d) : d.slice(0, 7);
    const lk = r => by === "cust" ? ck(r) : keyOf(r.loan_date), ckey = r => by === "cust" ? ck(r) : keyOf(r.coll_date);
    const label = k => by === "cust" ? k.split("\u0001")[0] : by === "day" ? fD(k) + " · " + P(k).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })
      : by === "week" ? (() => { const e = addDays(k, 6); return dm(k) + (e.slice(0, 4) !== k.slice(0, 4) ? " " + k.slice(0, 4) : "") + " – " + dm(e) + " " + e.slice(0, 4); })() : mon(k + "-01");
    if (ui.sumList) {   // the loans or the collections of one row
      const L = ui.sumList, back = h("button", { class: "mini noprint back-btn", onclick: () => { ui.sumList = null; render(); } }, "‹ Back to Loans & Collections");
      const ttl = h("div", { class: "s", style: "margin:4px 0" }, (L.kind === "loans" ? "Loans given" : "Collections") + (L.key == null ? " · all" : " · " + label(L.key)));
      if (L.kind === "coll") { const rs = colls.filter(r => L.key == null || ckey(r) === L.key);
        return h("div", {}, back, ttl, collView(Object.assign({}, ui, { cby: by === "cust" ? "cust" : "date" }), rs, openLoan)); }
      const rs = loans.filter(r => L.key == null || lk(r) === L.key).sort((a, b) => String(a.loan_date).localeCompare(String(b.loan_date)) || a.customer.localeCompare(b.customer));
      if (!rs.length) return h("div", {}, back, empty("No loans."));
      return h("div", {}, back, ttl, table([
        { t: "Customer", v: r => r._k ? r.customer : [custL(r), npaTag(r)], cls: "nm" }, noteCol(),
        { t: "Interest", num: true, v: r => Mz(r.interest), ph: false }, { t: "Documents", num: true, v: r => Mz(r.documents), ph: false },
        { t: "Collected", num: true, v: r => Mz(r.collected), ph: false }, { t: "Balance", num: true, v: r => r._k ? Mz(r.balance) : N(r.balance) > 0 ? M(r.balance) : "Closed" }],
        rs.map(r => Object.assign({}, r, { _go: () => openLoan(r.loan_id) })),
        [{ _k: "tot", loan_date: "", customer: rs.length + (rs.length === 1 ? " loan" : " loans"), loan_amount: sum(rs, "loan_amount"), interest: sum(rs, "interest"), documents: sum(rs, "documents"), collected: sum(rs, "collected"), balance: sum(rs, "balance") }]),
        h("div", { class: "s lr-note noprint" }, "Tap a loan for its dues and collections."));
    }
    const m = new Map(), row = k => { if (!m.has(k)) m.set(k, { k, ln: 0, la: 0, cn: 0, ca: 0 }); return m.get(k); };
    for (const r of loans) { const x = row(lk(r)); x.ln++; x.la += N(r.loan_amount); }
    for (const r of colls) { const x = row(ckey(r)); x.cn++; x.ca += N(r.amount); }
    const rows = [...m.values()].sort((a, b) => by === "cust" ? a.k.localeCompare(b.k) : a.k < b.k ? -1 : 1);
    if (!rows.length) return empty("No loans or collections in this period.");
    const lnk = (n, amt, kind, key) => n ? h("button", { class: "linkbtn lr-lnk", title: kind === "loans" ? "See these loans" : "See these collections",
      onclick: e => { e.stopPropagation(); ui.sumList = { kind, key }; render(); scroller().scrollTop = 0; } }, M(amt)) : "";
    const tot = { _k: "tot", k: null, ln: sum(rows, "ln"), la: sum(rows, "la"), cn: sum(rows, "cn"), ca: sum(rows, "ca") };
    return h("div", {}, table([
      { t: by === "cust" ? "Customer" : by === "day" ? "Date" : by === "week" ? "Week (" + weekDayNames()[0] + " – " + weekDayNames()[6] + ")" : "Month", v: r => r._k ? "Total · " + rows.length + (by === "cust" ? " customers" : by === "day" ? " days" : by === "week" ? " weeks" : " months") : label(r.k), cls: "nm" },
      { t: "Loans", num: true, v: r => r.ln ? nf(r.ln, { count: true }) : "" },
      { t: "Loans given", num: true, v: r => lnk(r.ln, r.la, "loans", r.k) },
      { t: "Receipts", num: true, v: r => r.cn ? nf(r.cn, { count: true }) : "", ph: false },
      { t: "Collections", num: true, v: r => lnk(r.cn, r.ca, "coll", r.k) }],
      rows, [tot]),
      h("div", { class: "s lr-note noprint" }, "Loans given by loan date; collections by receipt date. Tap an amount for the loans or the collections; a loan opens its Loan detail."));
  }

  // ---------- FOLLOW-UP (migration 145; web/followup.js the words) ----------
  // every running loan's REAL follow-up status: the dues whose date + the grace (Settings, default 6 days) has passed
  // against what came, worst first; chips count each kind (a tap shows it); Enter / a second click on a line = Loan detail,
  // on Behind = the dues pop-up, on Last paid = the receipts; administrator / manager: "Clear" takes a glitch off the list
  // (a note), "Put back" undoes it
  // NPA LOANS LEFT OUT (owner: "if NPA it shouldn't show"; migration 147): as Loan status' Live loans, one red line
  // "Not shown: N NPA loans · balance X ›" (tap = the NPA tab); LOAN AMOUNT / INTEREST / BALANCE / PENDING columns
  // (Pending = every due up to the date still unpaid, no grace, as Loan status; the word follows Settings: odW)
  function followView(ui, rowsAll, openLoan, toNpa) {
    // State first, then status (owner): NPA loans are no longer left out, they are the State "NPA"
    // 182 the group buttons (A1 … C2, as Loan health) choose the loans; the status column still says what happened
    const hf = hgF(ui), rows = rowsAll.filter(r => groupOk(hf, HGM, r.loan_id));
    const canClr = state.me && ["admin", "manager"].includes(state.me.role) && state.company.company_type !== "BRANCH";
    const live = rows.filter(r => !r.cleared), cl = rows.filter(r => r.cleared);
    const shown = ui.fucl ? cl : live;
    const cnt = k => live.filter(r => fuGroupOk(k, r)).length;
    const grace = rows.length ? N(rows[0].grace) : 6;
    const chips = hgBar(ui, rowsAll.filter(r => !r.cleared).map(r => r.loan_id), { extra: [
      cl.length ? h("button", { class: "fu-chip" + (ui.fucl ? " on" : ""), onclick: () => { ui.fucl = !ui.fucl; render(); } }, "Cleared ", h("b", {}, String(cl.length))) : null,
      h("span", { class: "s fu-g" }, "Real dues: a due counts once " + grace + " days after its date (Settings > Loans)")] });
    const refetch = () => { ui.data.fu = null; render(); };
    const clearPop = r => {
      const ta = h("textarea", { class: "fu-note", rows: 2, placeholder: "Why (e.g. paid to the office, to be entered; wrong due date)" }), err = h("div", { class: "err-s" });
      let el = null; const close = () => { if (el) el.remove(); };
      const ok = async () => { const { error } = await sb.rpc("followup_clear", { p_company: state.company.id, p_loan: r.loan_id, p_code: r.code, p_behind: N(r.behind), p_note: ta.value });
        if (error) { err.textContent = niceError(error); return; } close(); refetch(); };
      el = popup(h, { title: "Clear from follow-up · " + r.customer, sub: fuLabel(r) + " · " + fuText(r).t, onClose: close,
        body: h("div", { class: "fu-clr" }, h("div", { class: "s" }, "It stays off the list while it is the same and gets no further behind; it comes back by itself when it gets worse."), ta, err,
          h("div", { class: "row" }, h("button", { class: "btn sec", onclick: close }, "Cancel"), h("button", { class: "btn", onclick: ok }, "Clear"))) });
      document.body.append(el); ta.focus(); };
    const putBack = async r => { const { error } = await sb.rpc("followup_unclear", { p_company: state.company.id, p_loan: r.loan_id }); if (error) { window.alert(niceError(error)); return; } refetch(); };
    if (!rows.length) return h("div", {}, chips, empty(rowsAll.length ? "No loans in this group as on this date." : "No running loans as on this date."));
    const cols = [
      { t: "Status", v: r => h("span", { class: "fu-st " + fuCls(r) }, fuLabel(r)) },
      { t: "Customer", v: r => custL(r), cls: "nm" },
      { ...noteCol(), ph: false },
      { t: "Phone", v: r => r.phone ? h("a", { href: "tel:" + r.phone, onclick: e => e.stopPropagation() }, r.phone) : "", ph: false },
      { t: "What happened · what to do", v: r => { const x = fuText(r); return [h("span", {}, x.t), x.todo ? h("small", { class: "fu-todo" }, " → " + x.todo) : null]; }, cls: "fu-txt" },
      { t: "Balance", num: true, v: r => M(r.balance), drill: r => () => loanPop(ui, "recs", r), dt: "the receipts" },
      { t: odW(), num: true, tip: "Every due up to the date still unpaid (as Loan status)", v: r => N(r.pending) ? M(r.pending) : "", cls: r => N(r.pending) > 0 ? "bad" : "", drill: r => () => loanPop(ui, "dues", r), dt: "the loan's dues" },
      { t: "Behind", num: true, tip: "The real dues behind: only dues more than the grace days old (Settings > Loans)", v: r => N(r.behind) ? M(r.behind) : "", cls: r => N(r.sev) <= 3 ? "bad" : "", drill: r => () => loanPop(ui, "dues", r), dt: "the loan's dues" },
      { t: "Since", v: r => fDs(r.since), ph: false },
      { t: "Last paid", v: r => r.last_coll ? fDs(r.last_coll) + " · " + N(r.days_quiet) + "d" : "none", ph: false, drill: r => () => loanPop(ui, "recs", r), dt: "the receipts" },
      { t: "Next due", v: r => r.next_due ? fDs(r.next_due) : "", ph: false },
      ...(ui.fucl ? [{ t: "Cleared", v: r => (r.cl_note || "") + (r.cl_by ? " · " + r.cl_by : "") + (r.cl_at ? " · " + fDs(String(r.cl_at).slice(0, 10)) : ""), ph: false }] : []),
      ...(canClr ? [{ t: "", v: r => h("span", { class: "fu-act" }, ui.fucl ? "↩ Put back" : "✓ Clear"), ph: false,
        drill: r => () => (ui.fucl ? putBack(r) : clearPop(r)), dt: ui.fucl ? "put it back on the list" : "clear it from the list (a glitch)" }] : [])];
    // the total row has no loan: only its Customer (count) and the money cells
    const TOT = { "Loan amt": "loan_amount", Interest: "interest", Balance: "balance", Behind: "behind" }; TOT[odW()] = "pending";
    cols.forEach(c => { const v = c.v; c.v = r => r.loan_id ? v(r) : c.t === "Customer" ? r.customer : TOT[c.t] ? M(r[TOT[c.t]]) : "";
      if (c.drill) { const d = c.drill; c.drill = r => (r.loan_id ? d(r) : null); } });
    return h("div", {}, chips, shown.length ? table(cols, shown.map(r => Object.assign({}, r, { _go: () => openLoan(r.loan_id) })),
      [{ customer: shown.length + " loans", loan_amount: sum(shown, "loan_amount"), interest: sum(shown, "interest"), balance: sum(shown, "balance"), pending: sum(shown, "pending"), behind: sum(shown, "behind") }]) : empty(ui.fucl ? "No cleared loans." : "Nothing in this group."));
  }

  // ---------- Closed loans (DOS CLOSED LOANS - STATUS REPORT) ----------
  // RATE GIVEN / RATE REALIZED (owner: "Closed loans: add rate given, realized"): the effective rate by the agreed dues and
  // by the money that really came back and when (rate.js loanRates, as Loan detail's Rate given / Rate earned); private
  // figures (sens: left off the paper with the print tick); red when realized is below given
  // WRITTEN-OFF REGISTER: each written-off loan, what was written off, what came back since and the claim still open
  // LOAN HEALTH (owner, 29/12/2026: "Divide into 3: A. Live (closing date not passed), B. Arrears (closing date passed 1 to
  // 150 days), C. NPA (more than 150)"; "B1: Paying - weekly average - number of dues order, B2: Not paying (same for NPA)
  // based on loan balance"; "NPA: auto by 150 days + marked by user"; migration 180 rpt_loan_health): the summary (every
  // group and sub-group: loans, balance, pending dues, paid after the closing date; the sub-groups add up to the group,
  // the groups to the total), a tap on a row lists its loans below (the grid): paying lists (B1 / C1, and A) most pending
  // dues first, not paying (B2 / C2) biggest balance first
  const HG = nd => GROUPS(nd).filter(g => g[0] !== "Z");      // 182 the groups live in loangroups.js (Z. Closed is the Forecast's only)
  // WEEK DUES (owner, 29/12/2026: "Add a Card here to show this week or next week (can be set) - Dues list (exact by date order
  // (with Past dues pending if any) and collected amount within that week (not necessarily adjusted with current due - put
  // mark). It is an important status like Due total / Collected against that loans). Accordingly develop Mobile screen too";
  // "In Phone give separate links (Loan Health / Week Dues) then show it separately"; migration 183 rpt_week_dues):
  // the 4th card (This week / Next week, kept on this device) and, beside the group table, the week's dues by date
  // (a heading per date), each loan: due no., the week's due, past dues pending at the week start, collected IN the week
  // (↺ = it went to the past dues first, as the books pay the oldest due first; ✓ = all paid; "ahead" = paid before the
  // week), still to collect. Phone: two buttons Loan health / Week dues, one view at a time; the list is loan cards.
  const wdWeek = () => localStorage.getItem("wdWeek") === "next" ? "next" : "this";
  function weekDues(ui, wrows, wkey, wdd) {
    const w0 = weekStartOf(ui.ason || todayISO()), wf = wdWeek() === "next" ? addDays(w0, 7) : w0, wt = addDays(wf, 6);
    const rs = wrows || [];
    const toGet = r => Math.max(0, N(r.past) + N(r.wk_amt) - N(r.ahead) - N(r.coll_wk));
    const dueT = sum(rs, "wk_amt"), pastT = sum(rs, "past"), aheadT = sum(rs, "ahead"), collT = sum(rs, "coll_wk"), getT = rs.reduce((a, r) => a + toGet(r), 0);
    const full = rs.filter(r => toGet(r) === 0).length, totDue = dueT + pastT;
    const dayN = s => new Date(s + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
    const seg = h("div", { class: "seg-row wd-seg", role: "group", "aria-label": "Week" }, [["this", "This week"], ["next", "Next week"]].map(([k, t]) =>
      h("button", { class: "seg" + (wdWeek() === k ? " on" : ""), "aria-pressed": String(wdWeek() === k), onclick: e => { e.stopPropagation(); localStorage.setItem("wdWeek", k); render(); } }, t)));
    const card = h("div", { class: "tw-card hl-card wd-card" },
      h("div", { class: "wd-hd" }, h("div", { class: "tw-q" }, "Week dues · " + fDs(wf).slice(0, 5) + " – " + fDs(wt)), seg),
      wkey ? h("div", { class: "tw-line bad" }, "Week dues could not be read: " + wkey) : !wrows ? h("div", { class: "tw-line s" }, "Loading…") : [
        h("div", { class: "tw-big" }, "Due " + M(dueT) + " · Collected " + M(collT)),   // the same figures as the summary's Total row
        h("div", { class: "tw-line" }, rs.length + (rs.length === 1 ? " loan" : " loans") + (pastT ? " · past dues pending " + M(pastT) : "") + (aheadT ? " · paid ahead " + M(aheadT) : "")),
        h("div", { class: "tw-line" + (getT ? " bad" : "") }, "Still to collect " + M(getT) + " · " + full + " paid in full" + (totDue ? " · " + pct(collT + aheadT, totDue) + " in" : ""))]);
    // 184 (owner, 29/12/2026: "dont show Customer list (list should come from the card) - instead make a summary list
    // (datewise and details from my Collections). Also make this screen proper without vertical scroll bars for Laptop"):
    // beside the group table a SUMMARY BY DAY (rpt_week_days): Past pending first, then each day: loans due / due /
    // collected from those loans / every receipt of the day; the customer list opens from the card (all) or a day (that day)
    const mark = r => { if (!N(r.coll_wk)) return N(r.ahead) && toGet(r) === 0 ? h("span", { class: "wd-mk ok", title: "Paid before the week" }, "ahead ✓") : "";
      const k = toGet(r) === 0 ? h("span", { class: "wd-mk ok", title: "All paid: past dues and this week's due" }, " ✓")
        : N(r.past) > 0 ? h("span", { class: "wd-mk adj", title: "Went to the past dues first (the books pay the oldest due first)" }, " ↺") : null;
      return [M(r.coll_wk), k, N(r.coll_n) > 1 ? h("span", { class: "s" }, " (" + r.coll_n + ")") : null]; };
    const MAXP = 500;
    // TALLY: each loan is in ONE row, its first due day in the week; a row's figures are the sums of exactly its list
    const dayLs = day => day ? rs.filter(r => r.first_due === day) : rs, collN = ls => ls.reduce((a, r) => a + N(r.coll_n), 0);
    // ONE LIST FORMAT (owner, 29/12/2026: "Loan, Loan info, Due date, Due amount, Past due pending, (Collected against the
    // loan). The Due total and Collected total tally with the summary figure. Next -> All receipts, show the same with
    // related loans (the count will differ but the format the same; Collected tallies with the summary figure)"):
    // a line per loan {r (loan fields), due_date, more, due, past, coll, n}
    const byLoan = new Map(rs.map(r => [r.loan_id, r]));
    const ason = () => ui.ason || todayISO();
    const ddTxt = l => l.due_date ? dayN(l.due_date) + " " + fDs(l.due_date).slice(0, 5) + (l.more ? " +" + l.more : "") : "";
    function linesPop(title, sub, ls, isRec, dayOnly) {
      const collLabel = "Collected";
      const shown = ls.slice(0, MAXP), T = k => ls.reduce((a, l) => a + N(l[k]), 0);
      const el = popup(h, { title: title + " · " + ls.length + (ls.length === 1 ? " loan" : " loans"), wide: true, cls: "tw-pop hl-pop", onClose: () => el.remove(),
        sub: sub + (ls.length > MAXP ? " · first " + MAXP + " shown (the totals are for all)" : ""),
        chips: [[dayOnly ? "Due that day" : "Due", M(T("due"))], ["Past due pending", M(T("past")), T("past") ? "neg" : null], [collLabel, M(T("coll")) + " (" + T("n") + ")"]],
        cols: [{ t: "Loan" }, { t: "Loan info" }, { t: "Due date" }, { t: "Due amount", n: true }, { t: "Past due pending", n: true }, { t: collLabel, n: true }],
        rows: shown.map(l => ({ line: l.r.line_name || "", cells: [h("span", {}, l.r.customer, loanBtn(h, () => loanPopUp(env, "detail", l.r, ason(), state.company.id), l.r.customer)),
          loanNote(h, l.r), ddTxt(l), N(l.due) ? M(l.due) : "", N(l.past) ? h("span", { class: "neg" }, M(l.past)) : "",
          N(l.coll) ? [h("b", {}, M(l.coll)), N(l.n) > 1 ? h("span", { class: "s" }, " (" + l.n + ")") : null] : ""] })),
        empty: "No loans here.",
        foot: ls.length ? ["Total " + ls.length, "", "", M(T("due")), Mz(T("past")), M(T("coll")) + " (" + T("n") + ")"] : null,
        note: dayOnly ? "Due amount = the loan's due on this day. Past due pending = unpaid at the week start; Collected = the loan's receipts in the week (a loan with dues on several days shows these on each of those days)."
          : "Due amount = the loan's dues in the week (+N = more dues that week). Past due pending = unpaid at the week start" + (isRec ? " (a loan with no due in the week: overdue before the receipt)" : "") +
          ". " + collLabel + " = what the loan paid, whatever due the books put it on." });
      document.body.append(el);
    }
    const wkLine = r => ({ r, due_date: r.first_due, more: Math.max(0, N(r.wk_n) - 1), due: N(r.wk_amt), past: N(r.past), coll: N(r.coll_wk), n: N(r.coll_n) });
    // WEEK DUES LIST: a group of the week's loans (the whole week, or a status line); the phone shows it as a full screen
    function listPop(title, ls) {
      linesPop("Week dues · " + title, "Week " + fD(wf) + " – " + fD(wt) + " · each loan once · Due = its dues in the week · Collected = its receipts in the week", ls.map(wkLine), false);
    }
    const allWeek = () => listPop(fD(wf) + " – " + fD(wt), rs);
    card.setAttribute("role", "button"); card.tabIndex = 0; card.title = "Tap: the loans of the week";
    card.onclick = () => wrows && allWeek(); card.onkeydown = e => { if (e.key === "Enter" && wrows) allWeek(); };
    // (owner, 29/12/2026: box 2 Money received "Remove this") ONE BOX; first planned as TWO BOXES (owner, 29/12/2026: "How to handle this to get clarity / picture?" -> "Boxes and Day split"):
    // BOX 1 THIS WEEK'S DUES (by loan): the day split (each due on its own date: a loan with dues on several days is in
    // each of those days, so the Total line counts each loan once) and the status lines Fully paid / Part paid / Not paid
    // (each loan in one line; their totals are the week's). BOX 2 MONEY RECEIVED (by receipt date): against these dues /
    // other loans (no due this week: arrears, advance) / total. The tie line: all money received = against these dues
    // (= Box 1's Collected) + other loans. Every figure opens its list and the list's total is the figure.
    let list = null;
    const dErr = null; void wdd;   // the day summary (rpt_week_days) is no longer shown (owner, 29/12/2026: "Remove")
    if (wrows) {
      const row = (cls, cells, go, tip) => h("tr", { class: (cls || "") + (go ? " tw-go-r" : ""), title: tip || null, role: go ? "button" : null, tabindex: go ? "0" : null,
          onclick: go || null, onkeydown: go ? e => { if (e.key === "Enter") go(); } : null }, cells.map((v, n) => h("td", { class: n ? "n" : "" }, v)));
      const head = cols => h("thead", {}, h("tr", {}, cols.map(([t, tip], n) => h("th", { class: n ? "n" : "", title: tip || null }, t))));
      // BOX 1
      const toColl = r => Math.max(0, N(r.past) + N(r.wk_amt) - N(r.ahead));
      const st = [["full", "Fully paid", r => toGet(r) === 0], ["part", "Part paid", r => toGet(r) > 0 && N(r.coll_wk) > 0], ["none", "Not paid yet", r => toGet(r) > 0 && !N(r.coll_wk)]]
        .map(([k, t, f]) => ({ k, t, ls: rs.filter(f) }));
      const stCells = ls => [ls.length ? String(ls.length) : "",
        ls.length && sum(ls, "coll_wk") ? M(sum(ls, "coll_wk")) + " (" + collN(ls) + ")" : "", ls.length ? Mz(ls.reduce((a, r) => a + toGet(r), 0)) : ""];
      const box1 = h("div", { class: "tw-card tw-tab wd-list wd-box1" },
        h("div", { class: "tw-q" }, "This week's dues · " + fDs(wf).slice(0, 5) + " – " + fDs(wt),
          !phone() && h("span", { class: "hl-info", title: "The loans with a due this week (closed loans left out), each once, by what it has paid this week. Tap a line for its loans." }, " ⓘ")),
        dErr ? h("div", { class: "err" }, dErr) : null,
        h("div", { class: "wd-sum" }, "Due " + M(dueT) + (pastT ? " + past pending " + M(pastT) : "") + (aheadT ? " − paid before the week " + M(aheadT) : "") +
          " = to collect " + M(rs.reduce((a, r) => a + toColl(r), 0))),
        h("table", { class: "cp-t wd-days wd-st" },
          head([["Status"], ["Loans"], ["Collected", "Their receipts this week"], ["Still due", "Still to collect"]]),
          h("tbody", {}, st.map(x => row("wd-" + x.k + (x.ls.length ? "" : " wd-nil"), [x.t].concat(stCells(x.ls)), x.ls.length ? () => listPop(x.t, x.ls) : null, "Tap: these loans"))),
          h("tfoot", {}, row("tot", [h("span", {}, "Total")].concat(stCells(rs)), allWeek, "Tap: all the loans of the week"))));
      list = h("div", { class: "wd-boxes" }, box1);
    }
    void wkey;
    return { card, list };
  }
  function healthView(ui, rows, openLoan, wrows, wkey, wdd, hc, hx) {
    const WD = weekDues(ui, wrows, wkey, wdd), ph = phone(), hv = ph && ui.hlv === "week" ? "week" : "health";
    const phSw = ph && h("div", { class: "wd-phsw", role: "group" }, [["health", "Loan health"], ["week", "Week dues"]].map(([k, t]) =>
      h("button", { class: "seg" + (hv === k ? " on" : ""), "aria-pressed": String(hv === k), onclick: () => { ui.hlv = k; render(); } }, t)));
    if (ph && hv === "week") return h("div", { class: "tw-page" }, phSw, WD.card, WD.list);
    // LIKE "THIS WEEK" (owner: "make this design like This week"; "3 cards with table below. Clicking card popup list"):
    // three cards A Live (green) / B Arrears (amber) / C NPA (red), the group table under them (groups and sub-groups,
    // like This week's age table); a tap on a card or a table row opens its loans in the standard pop-up
    const nd = effNpa(), G = HG(nd), today = ui.ason || todayISO();
    const of = k => rows.filter(r => k.length === 1 ? r.grp === k : r.sub === k);
    const since = r => r.last_paid ? days(r.last_paid, today) + " days (" + fDs(r.last_paid) + ")" : "never";
    const tot = sum(rows, "balance");
    function listPop(k) {
      const [, lab, tip] = G.find(g => g[0] === k), past = k[0] !== "A", byBal = k === "B2" || k === "C2";
      const list = of(k).sort((a, b) => byBal ? N(b.balance) - N(a.balance) : (N(b.pending_dues) - N(a.pending_dues)) || (N(b.balance) - N(a.balance)));
      const cols = [{ t: "Customer" }, { t: "Phone" }, { t: "Loan" }, past ? { t: "Days past", n: true } : { t: "Closing" }, { t: "Dues behind", n: true }]
        .concat(past ? [{ t: "Paid after", n: true }, { t: "Weekly avg", n: true }] : []).concat([{ t: "Last paid" }, { t: "(Last paid) Due", n: true }, { t: "Balance", n: true }]);
      // PHONE: CARDS, NOT A WIDE GRID (owner, 30/12/2026, Loan detail review -> "Build it"): one card per loan (name, the
      // loan line, dues behind, last paid, balance; 📞 to call) and a "📄 Loan details ›" button (full screen, ‹ Back)
      const openD = r => loanPopUp(env, "detail", r, today, state.company.id);
      const cards = ph && h("div", { class: "hl-cards" }, list.length ? list.map(r => h("div", { class: "hl-lc" },
        h("div", { class: "hl-lc1" }, h("b", {}, r.customer, r.marked ? h("small", { class: "tw-npa", title: "Marked NPA by hand" }, " ✋") : null), h("b", { class: "hl-lcb" }, M(r.balance))),
        h("div", { class: "hl-lc2 s" }, loanNote(h, r), r.line_name ? " · " + r.line_name : null),
        h("div", { class: "hl-lc2" }, N(r.pending_dues) ? h("span", { class: "neg" }, r.pending_dues + " behind · " + M(r.pending)) : h("span", { class: "cp-ok" }, "Nothing behind"),
          " · " + (past ? r.days_past + " days past closing" : "closing " + fDs(r.closing)), h("span", { class: "s" }, " · last paid " + since(r))),
        h("div", { class: "hl-lc3" }, r.phone ? h("a", { class: "btn sec", href: "tel:" + r.phone }, "📞 " + r.phone) : null,
          h("button", { class: "btn", onclick: () => openD(r) }, "📄 Loan details ›")))) : h("div", { class: "s" }, "No loans here."));
      const el = popup(h, { title: lab + " · " + list.length + (list.length === 1 ? " loan" : " loans"), wide: true, cls: "tw-pop hl-pop", onClose: () => el.remove(), ...(ph ? { body: cards, keepChips: true } : {}),
        sub: tip + " · as on " + fD(today) + " · " + (byBal ? "biggest balance first" : "most dues behind first"),
        chips: [["Balance", M(sum(list, "balance"))], ["Dues behind", sum(list, "pending_dues") + " · " + M(sum(list, "pending"))]].concat(past ? [["Paid after closing", M(sum(list, "paid_after"))]] : []),
        cols,
        rows: list.map(r => ({ line: r.line_name || "", cells: [h("span", {}, r.customer, r.marked ? h("small", { class: "tw-npa", title: "Marked NPA by hand" }, " ✋") : null,
            loanBtn(h, () => loanPopUp(env, "detail", r, today, state.company.id), r.customer)),
          r.phone ? h("a", { href: "tel:" + r.phone }, r.phone) : "", loanNote(h, r), past ? String(r.days_past) : fDs(r.closing),
          N(r.pending_dues) ? r.pending_dues + " · " + M(r.pending) : ""]
          .concat(past ? [N(r.paid_after) ? M(r.paid_after) + " (" + r.n_after + ")" : "", r.weekly_avg != null && N(r.weekly_avg) ? M(r.weekly_avg) : ""] : [])
          .concat([since(r), r.due_amt == null ? "" : [h("span", { class: "s" }, r.last_amt != null ? "(" + amtShort(r.last_amt) + ") " : "(–) "), amtShort(r.due_amt)],
            h("b", {}, M(r.balance))]) })),
        empty: "No loans here.",
        foot: list.length ? ["Total " + list.length, "", "", "", M(sum(list, "pending"))].concat(past ? [M(sum(list, "paid_after")), ""] : []).concat(["", "", M(sum(list, "balance"))]) : null });
      document.body.append(el);
    }
    const card = (g, cls) => { const [, lab, tip] = G.find(x => x[0] === g), rs = of(g);
      const bits = [pct(sum(rs, "balance"), tot) + " of the balance"];
      if (sum(rs, "pending_dues")) bits.push("dues behind " + M(sum(rs, "pending")));
      const subs = G.filter(x => x[0].length === 2 && x[0][0] === g).map(([k, l]) => l.split(" · ")[1] + " " + of(k).length);
      // COMPACT (owner, 30/12/2026: "Compact the cards in the top and make it adjust to fit the screen"): on a laptop the
      // title is the group alone (its meaning is the tip), smaller figures; the phone keeps the full title
      return h("div", { class: "tw-card hl-card " + cls, role: "button", tabindex: "0", title: lab + ": " + tip + " · tap: its loans",
          onclick: () => listPop(g), onkeydown: e => { if (e.key === "Enter") listPop(g); } },
        h("div", { class: "tw-q" }, phone() ? lab + " · " + tip.charAt(0).toLowerCase() + tip.slice(1) : lab),
        h("div", { class: "tw-big" }, rs.length + (rs.length === 1 ? " loan" : " loans") + " · " + M(sum(rs, "balance"))),
        h("div", { class: "tw-line" }, bits.join(" · ")),
        h("div", { class: "tw-line s" }, subs.join(" · ")),
        phone() && h("button", { class: "btn sec tw-go", onclick: e => { e.stopPropagation(); listPop(g); } }, "See them ›")); };
    // STYLED (owner, 29/12/2026: "Make indenting and top in different colour. Make it stylish"): a state line (A / B / C)
    // in its colour, its sub-groups indented under it
    const rowCls = k => "tw-go-r " + (k.length === 1 ? "hl-top hl-top-" + k : "hl-subr hl-subr-" + k[0]);
    const labTd = (k, lab) => h("td", { class: k.length === 1 ? "b" : "hl-sub" }, k.length === 1 ? lab : [h("span", { class: "hl-code" }, k), " " + lab.split(" · ").slice(1).join(" · ")]);
    const tr = ([k, lab, tip]) => { const rs = of(k), top = k.length === 1;
      return h("tr", { class: rowCls(k), title: tip, role: "button", tabindex: "0", onclick: () => listPop(k), onkeydown: e => { if (e.key === "Enter") listPop(k); } },
        labTd(k, lab), h("td", { class: "n" }, rs.length), h("td", { class: "n" + (top ? " b" : "") }, M(sum(rs, "balance"))),
        h("td", { class: "n" }, pct(sum(rs, "balance"), tot)), h("td", { class: "n" }, sum(rs, "pending_dues") ? M(sum(rs, "pending")) : ""),
        h("td", { class: "n hl-go" }, rs.length ? "›" : "")); };
    // COLLECTIONS BY WEEK (owner, 29/12/2026: "Collections -> Separate summary weekly (second table)"): the receipts of the
    // last 4 weeks (Mon – Sun, the last = the As on week) of the loans of each group (the group as on the As on date);
    // "Closed / other" = loans not in the groups (paid in full, written off); the Total = every receipt (Collections).
    // A figure opens its loans with what they paid that week; the list's total is the figure.
    const w0 = weekStartOf(today), wks = [-21, -14, -7, 0].map(d => addDays(w0, d)), grpOf = new Map(rows.map(r => [r.loan_id, r]));
    const hcR = hc && hc.rows || [], wkOf = d => wks.filter(w => d >= w && d <= addDays(w, 6))[0];
    const inK = (k, c) => { const r = grpOf.get(c.loan_id); return k === "Z" ? !r : k === "T" ? true : r && (k.length === 1 ? r.grp === k : r.sub === k); };
    // RELOAN (owner, 30/12/2026, migration 190: "not real repayment/collection - it is re loan taken without paying in full"):
    // a receipt with Mode ReLoan is NOT in Collected (nor in % collected); a "ReLoan" line under Collected shows it, only
    // for a group that has some in the 4 weeks
    const isRL = c => c.mode === "RELOAN";
    const cIn = (k, w, rl) => hcR.filter(c => (w ? wkOf(c.coll_date) === w : wkOf(c.coll_date)) && inK(k, c) && (rl ? isRL(c) : !isRL(c)));
    function collPop(k, w, rl) {
      const cs = cIn(k, w, rl), m = new Map();
      for (const c of cs) { if (!m.has(c.loan_id)) m.set(c.loan_id, { c, r: grpOf.get(c.loan_id), amt: 0, n: 0, last: null }); const x = m.get(c.loan_id); x.amt += N(c.amount); x.n++; if (!x.last || c.coll_date > x.last) x.last = c.coll_date; }
      const ls = [...m.values()].sort((a, b) => b.amt - a.amt), lab = k === "Z" ? "Closed / other loans" : k === "T" ? "All loans" : G.find(g => g[0] === k)[1];
      const per = w ? "week " + fDs(w).slice(0, 5) + " – " + fDs(addDays(w, 6)) : "4 weeks " + fDs(wks[0]).slice(0, 5) + " – " + fDs(addDays(wks[3], 6));
      const T = ls.reduce((a, x) => a + x.amt, 0), Tn = ls.reduce((a, x) => a + x.n, 0);
      const el = popup(h, { title: (rl ? "ReLoan · " : "Collections · ") + lab + " · " + ls.length + (ls.length === 1 ? " loan" : " loans"), wide: true, cls: "tw-pop hl-pop", onClose: () => el.remove(),
        sub: per + " · receipts by collected date · group as on " + fD(today) + (rl ? " · ReLoan: not a real collection" : ""), chips: [[rl ? "ReLoan" : "Collected", M(T) + " (" + Tn + ")"]],
        cols: [{ t: "Loan" }, { t: "Loan info" }, { t: "Group" }, { t: "Last receipt" }, { t: "Collected", n: true }],
        rows: ls.slice(0, 500).map(x => ({ line: (x.r || x.c).line_name || "", cells: [h("span", {}, x.c.customer, loanBtn(h, () => loanPopUp(env, "detail", x.r || x.c, today, state.company.id), x.c.customer)),
          loanNote(h, x.r || x.c), x.r ? x.r.sub : "closed / other", fDs(x.last), [h("b", {}, M(x.amt)), x.n > 1 ? h("span", { class: "s" }, " (" + x.n + ")") : null]] })),
        empty: "No receipts.", foot: ls.length ? ["Total " + ls.length, "", "", "", M(T) + " (" + Tn + ")"] : null });
      document.body.append(el);
    }
    // EXPECTED: the dues dated in the week of the group's loans (a loan not in the groups = Closed / other; with a Line or
    // search filter only the loans shown); under each Collected figure, a tap opens the loans with their dues that week
    const hxR = (hx && hx.rows || []).filter(d => grpOf.has(d.loan_id) || !hx.flt);
    const xIn = (k, w) => hxR.filter(d => (w ? wkOf(d.due_date) === w : wkOf(d.due_date)) && inK(k, d));
    async function expPop(k, w) {
      const ds = xIn(k, w), m = new Map(), cs = cIn(k, w), paid = new Map();
      // a loan not in the groups (closed in the period, written off): its customer and loan from the loans table
      const miss = [...new Set(ds.filter(d => !grpOf.has(d.loan_id)).map(d => d.loan_id))].filter(id => !(ui.hxNames ||= new Map()).has(id));
      if (miss.length) { const { data } = await sb.from("loans").select("id, loan_date, loan_amount, frequency, every_days, n_dues, parties(name, phone, line)").in("id", miss.slice(0, 300));
        (data || []).forEach(l => ui.hxNames.set(l.id, { loan_id: l.id, customer: (l.parties || {}).name || "?", phone: (l.parties || {}).phone, loan_date: l.loan_date, loan_amount: l.loan_amount,
          frequency: l.frequency, every_days: l.every_days, n_dues: l.n_dues, line_name: (l.parties || {}).line || "", sub: "closed / other" })); }
      for (const c of cs) paid.set(c.loan_id, (paid.get(c.loan_id) || 0) + N(c.amount));
      for (const d of ds) { if (!m.has(d.loan_id)) m.set(d.loan_id, { r: grpOf.get(d.loan_id) || ui.hxNames.get(d.loan_id), id: d.loan_id, amt: 0, n: 0, first: d.due_date }); const x = m.get(d.loan_id); x.amt += N(d.amount); x.n++; if (d.due_date < x.first) x.first = d.due_date; }
      const ls = [...m.values()].sort((a, b) => a.first.localeCompare(b.first) || b.amt - a.amt), lab = k === "Z" ? "Closed / other loans" : k === "T" ? "All loans" : G.find(g => g[0] === k)[1];
      const per = w ? "week " + fDs(w).slice(0, 5) + " – " + fDs(addDays(w, 6)) : "4 weeks " + fDs(wks[0]).slice(0, 5) + " – " + fDs(addDays(wks[3], 6));
      const T = ls.reduce((a, x) => a + x.amt, 0), P = ls.reduce((a, x) => a + (paid.get(x.id) || 0), 0);
      const el = popup(h, { title: "Expected · " + lab + " · " + ls.length + (ls.length === 1 ? " loan" : " loans"), wide: true, cls: "tw-pop hl-pop", onClose: () => el.remove(),
        sub: per + " · the dues dated then · group as on " + fD(today), chips: [["Expected", M(T)], ["Collected from these loans", M(P)]],
        cols: [{ t: "Loan" }, { t: "Loan info" }, { t: "Group" }, { t: "Due date" }, { t: "Expected", n: true }, { t: "Collected", n: true }],
        rows: ls.slice(0, 500).map(x => ({ line: x.r ? x.r.line_name || "" : "", cells: [x.r ? h("span", {}, x.r.customer, loanBtn(h, () => loanPopUp(env, "detail", x.r, today, state.company.id), x.r.customer)) : h("span", { class: "s" }, "(closed / other loan)"),
          x.r ? loanNote(h, x.r) : "", x.r ? x.r.sub : "closed / other", fDs(x.first).slice(0, 5) + (x.n > 1 ? " +" + (x.n - 1) : ""), h("b", {}, M(x.amt)), paid.get(x.id) ? M(paid.get(x.id)) : ""] })),
        empty: "No dues.", foot: ls.length ? ["Total " + ls.length, "", "", "", M(T), M(P)] : null,
        note: "Expected = the loan's dues dated in the period (+N = more dues then). Collected = its receipts in the period (they may pay older dues too)." });
      document.body.append(el);
    }
    // NOT CONGESTED (owner, 30/12/2026: "Make the second screen shot (so that it wont be congested)"): each group has two
    // lines, Expected then Collected (the Total also "% collected"), one figure in each cell
    const ccC = (k, w, strong, rl) => { const cs = cIn(k, w, rl), v = cs.reduce((a, c) => a + N(c.amount), 0);
      return h("td", { class: "n" + (strong ? " b" : "") + (rl ? " hl-rl" : "") }, v ? h("button", { class: "wd-rc", title: cs.length + (rl ? " ReLoan receipts (not real collections)" : " receipts") + " · tap: the loans", onclick: e => { e.stopPropagation(); collPop(k, w, rl); } }, M(v)) : ""); };
    const ccX = (k, w) => { const x = xIn(k, w).reduce((a, d) => a + N(d.amount), 0);
      return h("td", { class: "n hl-exp" }, !(hx && hx.rows) ? "…" : x ? h("button", { class: "wd-rc", title: "Expected: the dues dated then · tap: the loans", onclick: e => { e.stopPropagation(); expPop(k, w); } }, M(x)) : ""); };
    const ccP = (k, w) => { const v = cIn(k, w).reduce((a, c) => a + N(c.amount), 0), x = xIn(k, w).reduce((a, d) => a + N(d.amount), 0);
      return h("td", { class: "n" }, x ? h("span", { class: "hl-pct" + (v >= x ? " hl-ok" : "") }, Math.round(v * 100 / x) + "%") : ""); };
    // A / B / C first; a tap on a state opens its sub-groups (so the table fits the laptop screen)
    const hcOpen = ui.hcOpen ||= new Set();
    const collRow = ([k, lab, tip]) => { const top = k.length === 1 && k !== "T" && k !== "Z", open = top && hcOpen.has(k);
      if (k.length === 2 && !hcOpen.has(k[0])) return null;
      const rlN = cIn(k, null, true).length;   // ReLoan receipts in the 4 weeks: one more line
      const cls = k === "T" ? "tot" : k === "Z" ? "hl-z" : rowCls(k).replace("tw-go-r ", "") + (top ? " tw-go-r" : "");
      const name = k === "T" ? h("td", { rowspan: rlN ? 4 : 3 }, "Total") : h("td", { rowspan: rlN ? 3 : 2, class: k === "Z" || top ? "b" : "hl-sub" },
        k === "Z" ? "Closed / other loans" : top ? (open ? "▾ " : "▸ ") + lab : labTd(k, lab).childNodes[0] ? [...labTd(k, lab).childNodes] : lab);
      const go = top ? () => { open ? hcOpen.delete(k) : hcOpen.add(k); render(); } : null, tip2 = top ? (open ? "Tap: hide its groups" : "Tap: show its groups") : tip || null;
      const rs = [h("tr", { class: cls + " hl-xr", title: tip2, onclick: go }, name, h("td", { class: "hl-lab" }, "Expected"), wks.map(w => ccX(k, w)), ccX(k, null)),
        h("tr", { class: cls + " hl-cr", title: tip2, onclick: go }, h("td", { class: "hl-lab" }, "Collected"), wks.map(w => ccC(k, w, true)), ccC(k, null, true))];
      if (rlN) rs.push(h("tr", { class: cls + " hl-rlr", title: "ReLoan: a re-loan taken without paying in full, not a real collection (not in Collected)", onclick: go },
        h("td", { class: "hl-lab" }, "ReLoan"), wks.map(w => ccC(k, w, false, true)), ccC(k, null, false, true)));
      if (k === "T") rs.push(h("tr", { class: "tot hl-pr" }, h("td", { class: "hl-lab" }, "% collected"), wks.map(w => ccP(k, w)), ccP(k, null)));
      return rs; };
    const collT = h("div", { class: "tw-card tw-tab hl-coll" },
      h("div", { class: "tw-q" }, "Collections · by week · " + fDs(wks[0]).slice(0, 5) + " – " + fDs(addDays(wks[3], 6)),
        !ph && h("span", { class: "hl-info", title: "Expected = the dues dated in the week (Monday to Sunday) of the group's loans; Collected = their receipts by collected date; the Total also gives Collected as % of Expected. The group is the loan's group as on " + fD(today) + ". Closed / other = loans paid in full or written off. Collected can be more than Expected: receipts also pay older dues. Tap an amount for its loans." }, " ⓘ")),
      hc && hc.err ? h("div", { class: "err" }, "Collections could not be read: " + hc.err) : !hc ? h("div", { class: "s" }, "Loading…") :
      [hx && hx.err ? h("div", { class: "err" }, "Expected dues could not be read: " + hx.err) : null,
      h("table", { class: "cp-t hl-ct" },
        h("thead", {}, h("tr", {}, [h("th", {}, "Group"), h("th", {}, "")].concat(wks.map(w => h("th", { class: "n" + (w === w0 ? " hl-now" : ""), title: fD(w) + " – " + fD(addDays(w, 6)) }, (w === w0 ? "This wk " : "") + fDs(w).slice(0, 5))),
          [h("th", { class: "n" }, "4 weeks")]))),
        h("tbody", {}, G.concat([["Z", "Closed / other loans", "Loans paid in full or written off"]]).map(collRow)),
        h("tfoot", {}, collRow(["T", "Total"])))]);
    return h("div", { class: "tw-page" + (ph ? "" : " hl-slim") }, phSw,
      h("div", { class: "tw-grid hl-grid3" + (ph ? "" : " hl-grid4") }, card("A", "good"), card("B", "mid"), card("C", "bad"), !ph && WD.card),
      h("div", { class: ph ? "" : "hl-row2" }, h("div", { class: "tw-card tw-wide tw-tab" },
        h("div", { class: "tw-q" }, "Running loans by group · as on " + fD(today) + " · " + rows.length + " loans · " + M(tot),
          !ph && h("span", { class: "hl-info", title: "Closing date = the last due. A Live: closing date today or later. B Arrears: closing date passed 1 – " + nd + " days ago. C NPA: more than " + nd +
            " days ago (Settings > Loans), or marked NPA by hand (✋). Paying = a receipt after the closing date. Weekly avg = paid after closing ÷ weeks since closing. Written-off loans are left out. Tap a card or a line for its loans." }, " ⓘ")),
        h("table", { class: "cp-t" },
          h("thead", {}, h("tr", {}, [["Group"], ["Loans"], ["Balance"], ["% bal.", "% of the balance"], ["Dues behind"], ["", "Tap a line for its loans"]]
            .map(([t, tip], n) => h("th", { class: n ? "n" : "", title: tip || null }, t)))),
          h("tbody", {}, G.map(tr)),
          h("tfoot", {}, h("tr", { class: "tot" }, h("td", {}, "Total"), h("td", { class: "n" }, rows.length), h("td", { class: "n" }, M(tot)), h("td", { class: "n" }, rows.length ? "100%" : ""),
            h("td", { class: "n" }, M(sum(rows, "pending"))), h("td", {})))),
        ph && h("div", { class: "s hl-note" }, "Closing date = the last due. A Live: closing date today or later. B Arrears: closing date passed 1 – " + nd + " days ago. C NPA: more than " + nd +
          " days ago (Settings > Loans), or marked NPA by hand (✋). Paying = a receipt after the closing date. Weekly avg = paid after closing ÷ weeks since closing. Written-off loans are left out. Tap a card or a line for its loans.")), ph ? collT : h("div", { class: "hl-right" }, collT)));   // This week's dues (WD.list) kept for another place (owner, 30/12/2026: "This part keep. We'll place it some other area"); the phone's Week dues view still has it
  }
  function woView(ui, rows, openLoan) {
    if (!rows.length) return empty("No written-off loans up to this date.");
    const out = [...rows].sort((a, b) => (b.wo_date || "").localeCompare(a.wo_date || "") || (a.customer || "").localeCompare(b.customer || ""));
    const tot = { wo: sum(out, "wo_amount"), rec: sum(out, "recovered") };
    return h("div", {}, h("div", { class: "lr-chips" }, [["Written off", out.length + (out.length === 1 ? " loan · " : " loans · ") + M(tot.wo)], ["Recovered since", M(tot.rec) + " · " + (pct(tot.rec, tot.wo) || "0%")], ["Claim still open", M(sum(out, "claim"))]]
        .map(([k, v]) => h("span", { class: "lr-chip" }, h("small", {}, k), v))),
      table([
      { t: "Customer", v: r => custL(r), cls: "nm" },
      { ...noteCol(), ph: false },
      { t: "Written off", v: r => fDs(r.wo_date) }, { t: "Amount", num: true, v: r => M(r.wo_amount) },
      { t: "Recovered", num: true, v: r => N(r.recovered) ? M(r.recovered) : "", title: "Collected after the write-off (Bad debts recovered)" },
      { t: "Claim", num: true, v: r => M(r.claim), cls: r => N(r.claim) > 0 ? "bad" : "", title: "Still owed by the customer" },
      { t: "Last paid", v: r => r.last_coll ? fDs(r.last_coll) : "", ph: false },
      { t: "Phone", v: r => r.phone || "", ph: false },
      { t: "Reason", v: r => r.reason || "", ph: false }, { t: "By", v: r => r.wo_by || "", ph: false }],
      out.map(r => Object.assign({}, r, { _go: () => openLoan(r.loan_id) })),
      [{ customer: out.length + (out.length === 1 ? " loan" : " loans"), line_name: " ", loan_date: "", loan_amount: sum(out, "loan_amount"), wo_date: "", wo_amount: tot.wo, recovered: tot.rec, claim: sum(out, "claim"), last_coll: "", phone: "", reason: "", wo_by: "" }]));
  }
  function closedView(ui, st, openLoan, rates) {
    const rt = r => r._k || r.customer == null || !r.loan_id ? null : rates ? rates.get(r.loan_id) || {} : undefined;
    const rCell = k => r => { const x = rt(r); return x === null ? "" : x === undefined ? "…" : pmText(x[k]); };
    const rows = st.filter(r => N(r.balance) <= 0).sort((a, b) => (b.closed_on || "").localeCompare(a.closed_on || ""));
    if (!rows.length) return empty("No closed loans up to this date.");
    const diff = r => (r.closed_on && r.last_due ? days(r.last_due, r.closed_on) : 0);
    return h("div", {}, table([
      { t: "Customer", v: r => custL(r), cls: "nm" },
      noteCol(),
      { t: "Closed on", v: r => fDs(r.closed_on) },
      { t: "", v: r => !r.closed_on ? "" : diff(r) > 0 ? diff(r) + " days late" : diff(r) < 0 ? -diff(r) + " days early" : "on time", cls: r => !r.closed_on ? "" : diff(r) > 0 ? "bad" : "ok" },
      { t: "Receipts", num: true, v: r => r.receipts, ph: false },
      { t: "Rate given", sens: true, num: true, ph: false, v: rCell("given"), val: r => { const x = rt(r); return x && x.given != null ? x.given * 100 : 0; },
        title: "Effective interest by the agreed dues" },
      { t: "Rate realized", sens: true, num: true, ph: false, v: rCell("now"), val: r => { const x = rt(r); return x && x.now != null ? x.now * 100 : 0; },
        cls: r => { const x = rt(r); return x && x.low ? "bad b" : ""; } }],
      rows.map(r => Object.assign({}, r, { _go: () => openLoan(r.loan_id) })),
      [{ customer: rows.length + " loans", loan_no: "", line_name: " ", loan_date: "", loan_amount: sum(rows, "loan_amount"), last_due: "", closed_on: "", receipts: sum(rows, "receipts") }]));
  }

  // CUSTOMER FIRST, THEN THE LOAN (owner: "Customer selection => Loan selection, use the same table format"): a customer
  // with several loans shows them as a table (laptop: the grid; Enter / a second click opens the loan's detail),
  // running loans first, then the newest
  // LOAN LEDGER (owner: "create a Loan Ledger report like Loan detail but without big boxes, only the collection details",
  // showing the old DOS LOAN LEDGER: Date - 04/03/2024 - 14D 8 x 11250 = 90000; DATE / Description / Loan / Receipt; the totals,
  // Closing Balance, the Loan Closing Date and the status): the same customer -> loan choice as Loan detail, ONE slim line
  // about the loan, then one table: the loan on its date, each receipt up to the as-on date (Sl.No, paid in, narration),
  // the totals, the closing balance, the last due date and the status. No chips, no rates (nothing private to print).
  function ledgerView(ui, d) {
    if (!d) return empty("Loan not found.");
    const BYL = canHist() && ui.data.lh && ui.data.lh.rows ? byDay(ui.data.lh.rows) : null;   // the Log column: who changed a day
    const L = d.loan, cs = (d.collections || []).slice().sort((a, b) => a.coll_date < b.coll_date ? -1 : a.coll_date > b.coll_date ? 1 : N(a.line_no) - N(b.line_no));
    const dues = d.dues || [], amts = [...new Set(dues.map(x => N(x.amount)))], last = dues.length ? dues[dues.length - 1].due_date : null;
    const got = sum(cs, "amount"), bal = N(L.loan_amount) - got;
    let run = 0, closedOn = null; for (const c of cs) { run += N(c.amount); if (!closedOn && run >= N(L.loan_amount)) closedOn = c.coll_date; }
    const plan = dues.length ? (amts.length === 1 ? dues.length + " × " + M(amts[0]) : dues.length + " dues") + " = " + M(sum(dues, "amount")) : "";
    const x = NP.get(L.id) || {}, stat = bal <= 0 ? "Closed" + (closedOn ? " on " + fD(closedOn) : "") : x.npa ? "Running · NPA" : isArr({ loan_id: L.id, balance: bal }) ? "Running · Arrears" : "Running";
    const ndue = dues.filter(q => q.due_date <= ui.ason), pend = ndue.reduce((t, q) => t + Math.max(0, N(q.amount) - N(q.paid)), 0);
    // OVERDUE DAYS (owner): from the oldest due still not fully paid on the as-on date
    const od = bal > 0 ? ndue.find(q => N(q.amount) - N(q.paid) > 0) : null, odDays = od ? days(od.due_date, ui.ason) : 0;
    // interest, documents and the mediator's commission, small, in the HEADING (owner: "Loan ledger - just add interest,
    // Doc, Med commission in a small font", then "move to the heading, not inside the table"; mediator from migration 113)
    const extra = [N(L.interest) ? "Int " + M(N(L.interest)) : "", N(L.documents) ? "Doc " + M(N(L.documents)) : "",
      N(L.mediator_amount) ? "Med " + M(N(L.mediator_amount)) + (L.mediator_name ? " (" + L.mediator_name + ")" : "") : ""].filter(Boolean).join(" · ");
    const rows = [{ date: L.loan_date, desc: L.narration || "Loan", loan: N(L.loan_amount) }]
      .concat(cs.map(c => ({ c, date: c.coll_date, desc: ["Sl.No " + (c.line_no || "–"), c.mode && c.mode !== "CASH" ? modeName(c.mode) : "", c.narration || ""].filter(Boolean).join(" · "), rec: N(c.amount), by: byAt(c) })));
    const foot = [{ date: "", desc: cs.length + (cs.length === 1 ? " receipt" : " receipts"), loan: N(L.loan_amount), rec: got, _k: "tot" },
      { date: "", desc: "Closing balance", rec: bal, _k: "tot", _bal: true }];
    const sp = (t, v, c) => h("span", {}, h("span", { class: "s" }, t + " "), h("b", { class: c || "" }, v));
    const head = [h("div", { class: "lr-lg1" }, h("b", {}, L.customer || ""), L.line_name ? h("span", { class: "s" }, " · " + L.line_name) : null),
      h("div", { class: "lr-lg2" }, "Loan Date: " + fD(L.loan_date) + " · " + typeOf(L) + (plan ? " · " + plan : "") + " · as on " + fD(ui.ason),
        extra ? h("span", { class: "lr-lnx" }, " · " + extra) : null)];
    const tail = [h("div", { class: "lr-lgs" }, sp("Loan closing date (last due)", last ? fD(last) : "–"), sp("Status", stat, bal > 0 && x.npa ? "bad" : "")),
      bal > 0 ? h("div", { class: "lr-lgs" }, sp("Due till now", ndue.length + " of " + dues.length), sp("Pending", M(pend), pend > 0 ? "bad" : ""),
        sp(odW(), odDays > 0 ? odDays + (odDays === 1 ? " day" : " days") + " (since " + fD(od.due_date) + ")" : "–", odDays > 0 ? "bad" : "")) : null].filter(Boolean);
    const inFrame = !!gridNext;   // laptop: the lines go inside the grid's frame; phone: above / under the table
    if (inFrame) Object.assign(gridNext, { cap: head, capFoot: tail, title: null });
    return h("div", {},
      inFrame ? null : h("div", { class: "lr-lgl" }, head),
      table([{ t: "Date", v: r => r._k ? "" : fD(r.date) }, { t: "Description", v: r => r._bal ? h("b", {}, r.desc) : r.desc },
        { t: "Loan", num: true, v: r => r.loan == null ? "" : M(r.loan) },
        { t: "Receipt", num: true, v: r => r.rec == null ? "" : r._bal ? h("b", { class: r.rec < 0 ? "bad" : "" }, M(r.rec)) : M(r.rec) },
        ...(rows.some(r => r.by) || BYL ? [{ t: "Log", sens: true, v: r => r.c ? logOf(r.c, BYL) : r._k || !r.loan ? "" : loanLog(ui.data.lh && ui.data.lh.rows) }] : [])], rows, foot),
      inFrame ? null : h("div", { class: "lr-lgl" }, tail));
  }
  function custLoansView(ls, pick) {
    const rows = ls.slice().sort((a, b) => (N(b.balance) > 0) - (N(a.balance) > 0) || String(b.loan_date).localeCompare(String(a.loan_date)));
    if (!rows.length) return empty("No loans of this customer up to this date.");
    return h("div", {}, h("div", { class: "s lr-note noprint" }, rows[0].customer + " has " + rows.length + " loans: choose one (Enter, or tap it)."), table([
      { ...noteCol(), v: r => r._k ? r.loan_date + " · " + M(r.loan_amount) : loanNote(h, r) },
      { t: "Collected", num: true, v: r => M(r.collected) }, { t: "Balance", num: true, v: r => Mz(r.balance) },
      { t: "Pending", num: true, v: r => r._k ? Mz(r.pending) : N(r.pending) > 0 ? r.pending_dues + " · " + M(r.pending) : "–", cls: r => !r._k && N(r.pending) > 0 ? "bad" : "" },
      { t: "Status", v: r => r._k ? "" : N(r.balance) > 0 ? (isNpa(r) ? "Running · NPA" : isArr(r) ? "Running · Arrears" : "Running") : "Closed " + fDs(r.closed_on), cls: r => !r._k && N(r.balance) <= 0 ? "muted" : "" }],
      rows.map(r => Object.assign({}, r, { _go: () => pick(r.loan_id) })),
      [{ loan_date: rows.length + " loans", loan_amount: sum(rows, "loan_amount"), collected: sum(rows, "collected"), balance: sum(rows, "balance"), pending: sum(rows, "pending"), last_due: "", _k: "tot" }]));
  }

  page.refresh = () => { const u = state.ui.loanrep; if (u) { u.data = {}; u.err = ""; } };
  return page;
}
