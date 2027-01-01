import { toggleCalc, openCalc } from "./calc.js";
import { VERSION } from "./version.js";   // "Version 1.<build>" (name menu, sign-in screen, phone bar)
import { makeBankBooks } from "./bankbooks.js";
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { makeVoucherPage } from "./voucher.js";
import { makeVoucherDosPage } from "./voucher-dos.js";
import { makeYears } from "./years.js";
import { makePicker } from "./picker.js";
import { makeJournalPage } from "./journal.js";
import { makeReportsPage } from "./reports.js";
import { makeLoanReportsPage } from "./loanreports.js";
import { makeCoaPage } from "./coa.js";
import { makeActivityPage } from "./activity.js";
import { makeRecentPage } from "./recent.js";
import { makeDuesReconPage } from "./duesrecon.js";
import { makeNpaWoPage } from "./npawo.js";
import { makeThisWeekPage } from "./thisweek.js";
import { makeDuesListPage } from "./dueslist.js";
import { makeDashboardPage } from "./dashboard.js";
import { makePhoneDash } from "./phonedash.js";
import { makeOpening } from "./opening.js";
import { makeLoansPage } from "./loans.js";
import { makeCollectionsPage } from "./collections.js";
import { setReportMode } from "./display.js";
import { getSides, localSides, SIDE_KEYS, setSideUser, settingsDirty, dropSettingsDrafts, applyDisplay, displaySheet, settingsPage, getDisplay, setDisplay, dcWords, bookWords, useWorkspaceSettings, deviceWsValues, canChangeSettings, nf, nfAcc } from "./display.js";
import { makeImportPage } from "./import.js";
import { makeBankImportPage } from "./bankimport.js";
import { makeStmtAnalyserPage } from "./stmtanalyser.js";
import { makeWorkspaces } from "./workspaces.js";
import { makeLogins } from "./logins.js";
import { makeLedgerEditPage } from "./ledgeredit.js";
import { makeLayout, GROUPS } from "./layout.js";
import { makeDevSettings, pickCols } from "./pickcols.js";
import { setLoanBtnLook, ldLink } from "./loanpop.js";   // the 📄 Loan button look (Developer settings)
import { focusDateBox, dateField } from "./datebox.js";
import { pwBox } from "./pwbox.js";
import { grid, setCardLoan } from "./grid.js";
setCardLoan(r => ldLink(h, { h, sb, niceError }, r, isoTodayL(), state.company && state.company.id));   // step 4: every phone loan card
import { setRepSwitch, repSwitchKey } from "./repswitch.js";   // the report title = the switcher to every report
import { custCounts, dropCustCounts, staleCustCounts, acctFigs } from "./loancounts.js";   // Live / NPA / Total loans per customer (pick pop-ups)
import { makeTopBar } from "./topbar.js";   // the laptop / tablet top bar (Option A)
import { makeRail } from "./rail.js";   // the icon rail menu (laptop / tablet)   // the standard table: every master's Edit selection on laptop / tablet
import { askLeave, nav as leaveNav } from "./leave.js";
import { initAmountHelp, padIsOff, setPadOff } from "./amtwords.js";
import { initNoteTips } from "./loannote.js";   // 181 the loan note card
import { toTamil, learnFrom, setLearnt, aiReady, tamilChoices, setAiStatus } from "./tamil.js";
import { tanglish } from "./tanglish.js";   // Tanglish typing in the Tamil name boxes (owner, 30/12/2026)
import { startLang } from "./lang.js";
import { pickPop, textHas, popup } from "./popup.js";   // the pick pop-up of every ✎ Edit   // Language English / தமிழ் (Settings > Just for you)   // Tamil names of customers, automatic (migration 098)
// the workspace's learnt Tamil spellings (tamil_words), read once per sign-in / workspace
let learntP = null;
const loadLearnt = () => (learntP ||= sb.from("tamil_words").select("en,ta").then(({ data }) => setLearnt(data || []), () => {}));
applyDisplay();

const $app = document.getElementById("app");
const configured = !SUPABASE_URL.startsWith("PASTE") && !SUPABASE_ANON_KEY.startsWith("PASTE");
// ALL ROWS: the online database sends at most 1000 rows per request (Supabase "max rows"). A list read without
// its own limit (customers, accounts, a report) that comes back FULL is read on in pages of the same size and joined,
// so a workspace with more than 1000 customers (or a long report) is never cut short. Only list reads: table GETs and
// function calls (RPC) whose answer is a set of rows (Content-Range "0-999/*" = 1000 rows); never inserts / updates.
// THE WORKSPACE BELONGS TO THE TAB (owner: "You do not have access to this company ... frequently, even working on
// entries"; migration 127): the same login in two tabs / devices in different workspaces used to move the others too.
// Every database request of this tab carries the tab's workspace (header x-finyx-ws, kept in sessionStorage, so a reload
// stays); the database uses it when the login may work there, else the last workspace chosen. If a browser refused the
// header (a network error with it), the tab stops sending it and works as before.
let tabWs = null, tabWsOff = false;
try { tabWs = sessionStorage.getItem("tabWs") || null; } catch (e) {}
function setTabWs(id) { tabWs = id || null; try { if (tabWs) sessionStorage.setItem("tabWs", tabWs); else sessionStorage.removeItem("tabWs"); } catch (e) {} }
async function wsFetch(input, init) {
  const url = typeof input === "string" ? input : input.url;
  // the login service (Edge Function manage-login: New login / Reset password) gets it too (owner, 30/12/2026: "Administrator
  // but can't make login ? why": without it the database judged by the last workspace chosen, perhaps in another tab)
  const fn = /\/functions\/v1\//.test(url);
  if (!tabWs || (tabWsOff && !fn) || !(fn || /\/rest\/v1\//.test(url))) return fetch(input, init);
  const hd = new Headers((init && init.headers) || {}); hd.set("x-finyx-ws", tabWs);
  try { return await fetch(input, Object.assign({}, init, { headers: hd })); }
  catch (e) { if (navigator.onLine === false) throw e; if (fn) return fetch(input, init);   // a login service not yet updated: only this call goes without
    tabWsOff = true; console.warn("x-finyx-ws refused, sending without it", e); return fetch(input, init); }
}
async function fetchAllRows(input, init) {
  const res = await wsFetch(input, init);
  try {
    const url = typeof input === "string" ? input : input.url, method = ((init && init.method) || "GET").toUpperCase();
    if (!res.ok || !/\/rest\/v1\//.test(url)) return res;
    const isRpc = /\/rest\/v1\/rpc\//.test(url);
    if (!(method === "GET" || (method === "POST" && isRpc))) return res;
    if (/[?&](limit|offset)=/.test(url)) return res;                         // the screen asked for a page itself
    const hdr = new Headers((init && init.headers) || {});
    if (hdr.has("Range") || /vnd\.pgrst\.object/.test(hdr.get("Accept") || "")) return res;
    const m = /^(\d+)-(\d+)\//.exec(res.headers.get("Content-Range") || "");
    if (!m) return res;
    const size = Number(m[2]) - Number(m[1]) + 1;
    if (size < 1000) return res;                                              // not full: nothing more to read
    const first = await res.clone().json();
    if (!Array.isArray(first) || first.length !== size) return res;
    let all = first, from = size;
    for (let guard = 0; guard < 200; guard++) {                               // at most 200 pages
      const r = await wsFetch(url + (url.includes("?") ? "&" : "?") + "offset=" + from + "&limit=" + size, init);   // (a Range header is ignored by function calls)
      if (!r.ok) break;
      const page = await r.json();
      if (!Array.isArray(page) || !page.length) break;
      all = all.concat(page); from += page.length;
      if (page.length < size) break;
    }
    const out = new Headers(res.headers); out.set("Content-Range", "0-" + (all.length - 1) + "/*");
    return new Response(JSON.stringify(all), { status: 200, statusText: res.statusText, headers: out });
  } catch (e) { return res; }
}
const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { fetch: fetchAllRows } }) : null;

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
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
const state = { me: null, page: "dashboard", ui: {}, toast: null, companies: [], years: [], yearsMissing: false, company: null, picking: false };
function niceError(e) {
  const m = (e && (e.message || e.error_description)) || String(e);
  if (/row-level security|permission denied/i.test(m)) return "You do not have permission to do this.";
  if (/duplicate key/i.test(m)) return "This already exists (the code or name must be unique).";
  if (/companies_dates_chk/.test(m)) return "The ending date must be after the beginning date.";
  return m;
}
function toast(text, undo) {
  state.toast = { text, undo };
  render();
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { state.toast = null; render(); }, 6000);
}

const picker = makePicker({ h, layout: () => state.layout || {}, counts: onReady => custCounts(sb, state.company, onReady), figs: (date, onReady) => acctFigs(sb, state.company, date, onReady) });   // + the customers' loan counts (loancounts.js)   // layout: the owner's search box columns (Developer settings)
// "+ Add new" in a picker opens the master's own form (name already typed); the new row comes back to the picker
// "+ Add new" in a picker: a clean form; after Save the new row goes into every list that is already loaded
const addFromPicker = (key, select) => defaults => new Promise(resolve => openForm(key, null, defaults || {}, { onDone: async id => {
  if (!id) return resolve(null);
  const { data } = await sb.from(MASTERS[key].table).select(select).eq("id", id).maybeSingle();
  delete cache[key];   // the master list reloads with it
  if (data && key === "ledgers" && state.dispLedgers && !state.dispLedgers.some(r => r.id === data.id)) state.dispLedgers.push(data);
  resolve(data || null); } }));
picker.setAdder("ledger", { label: "account", can: () => !!state.me && canWrite(MASTERS.ledgers), add: addFromPicker("ledgers", "id,name,code,nature,kind,account_groups(name)") });
picker.setAdder("party", { label: "customer", can: () => !!state.me && !!state.company && canWrite(MASTERS.parties), add: addFromPicker("parties", "id,name,code,phone,area,line") });
const years = makeYears({ h, sb, state, toast, niceError, reload: () => loadCompanies() });
const voucherPage = makeVoucherPage({ h, sb, state, render, toast, niceError, years, picker });
const voucherDosPage = makeVoucherDosPage({ h, sb, state, render, toast, niceError, years, picker });   // test design
const journalPage = makeJournalPage({ h, sb, state, render, toast, niceError, years, picker });
const loansPage = makeLoansPage({ h, sb, state, render, toast, niceError, years, picker });
import { makeAgentColl } from "./agentcoll.js";
import { makeBackup } from "./backup.js";   // Settings > Backup: the workspace's data as one downloadable file (migration 112)
import { setExcelEnv, excelBtn, runExport } from "./excel.js";   // Export to Excel on every screen (Alt+X)
import { setAllow } from "./print.js";
import { setWeekDay, weekStartOf } from "./datebox.js";
import "./rows.js";   // whole rows only in every list box (pick pop-ups, grids, report tables)
const collectionsPage = makeCollectionsPage({ h, sb, state, render, toast, niceError, years, picker,
  waiting: () => (alertInfo() || {}).n || 0, openApprove: () => { state.page = "agentapprove"; render(); } });   // the phone sheet's "N waiting · Approve ›"
const importPage = makeImportPage({ h, sb, state, render, niceError,
  reload: async () => { Object.keys(cache).forEach(k => delete cache[k]); const keep = state.ui.import; state.ui = { import: keep }; await loadCompanies(); } });
// the owner opens a customer's workspace to set it up (id), or goes back to their own (null)
async function switchWorkspace(id) {
  const { error } = id ? await sb.rpc("owner_enter", { p_ws: id }) : await sb.rpc("owner_leave");
  if (error) return toast(niceError(error));
  setTabWs(null);
  state.ui = {}; state.company = null; state.companies = []; state.picking = false; state.dispLedgers = null; state.dispLedgersStarted = false;
  Object.keys(cache).forEach(k => delete cache[k]);
  state.page = id ? "dashboard" : "workspaces";
  await loadMe(); render();
}
// WORKSPACE SWITCH (migration 088, owner: "one client with 3 workspaces"): one login that works in several workspaces
// picks one; everything (companies, A/C Master, settings, role) follows it. The choice is kept: the next sign-in opens it.
const myWsList = () => (state.ws && !state.ws.acting && Array.isArray(state.ws.list) ? state.ws.list : []);
async function changeWorkspace(id, label) {
  if (state.ws && id === state.ws.id) return;
  if (switching) return;
  const open = unsavedList();
  if (importBusy()) { toast("The import is still running. Switch when it has finished."); return; }
  if (open.length) {
    const a = await askLeave({ title: "Switch workspace?", text: "Not saved yet: " + open.join(", ") + ". Switching closes " + (open.length > 1 ? "them" : "it") + " without saving.", canSave: false });
    if (a !== "discard") return;
  }
  // A COVER WHILE SWITCHING (owner, 30/12/2026, phone: "I selected company (another workspace). It is flickering and taking
  // bit time. ... show some progress (don't allow to press back)"): a full-screen "Opening …" cover above everything
  // (outside the app's root, so the in-between screens drawn meanwhile are hidden); taps and the phone's Back do nothing
  // until the new workspace and its company are on the screen
  const cover = switchCover(label);
  try {
  const { error } = await sb.rpc("switch_workspace", { p_ws: id });
  if (error) { cover.done(); return toast(niceError(error)); }
  setTabWs(null);
  document.querySelectorAll(".modal").forEach(m => m.remove());
  dropSettingsDrafts();
  state.ui = {}; state.company = null; state.companies = []; state.picking = false; state.dispLedgers = null; state.dispLedgersStarted = false;
  state.bookBack = null; state.prevPage = null; state.wsCos = null;
  Object.keys(cache).forEach(k => delete cache[k]);
  state.page = agentMode() ? "agentcoll" : "dashboard";
  await loadMe(); render();
  await new Promise(r => setTimeout(r, 700));   // the first figures of the new screen
  if (state.ws) toast("Now in " + state.ws.name);
  } finally { cover.done(); }
}
let switching = false;
function switchCover(label) {
  switching = true;
  const box = h("div", { class: "sw-cover", role: "alert", "aria-busy": "true" },
    h("div", { class: "sw-card" }, h("div", { class: "sw-spin" }), h("b", {}, "Opening " + (label || "the company") + "…"), h("div", { class: "s" }, "Please wait")));
  const stop = e => { e.preventDefault(); e.stopPropagation(); };
  box.addEventListener("click", stop, true); box.addEventListener("touchstart", stop, { capture: true, passive: false });
  document.body.append(box);
  return { done: () => { switching = false; box.remove(); } };
}
function pickWorkspace() {
  const list = myWsList();
  const box = h("div", { class: "modal" }), close = () => { box.remove(); document.removeEventListener("keydown", onKey, true); };
  const btns = list.map(w => h("button", { class: "ws-pick" + (w.id === (state.ws && state.ws.id) ? " on" : ""), onclick: () => { close(); changeWorkspace(w.id); } },
    h("b", {}, w.name), h("span", { class: "s" }, " · " + w.role + (w.home ? " · your own" : "") + (w.id === (state.ws && state.ws.id) ? " · open now" : ""))));
  const onKey = e => {
    const k = btns.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); btns[(k + (e.key === "ArrowDown" ? 1 : btns.length - 1)) % btns.length].focus(); }
  };
  box.append(h("div", { class: "sheet", style: "max-width:420px" }, h("h2", {}, "Package"),
    h("div", { class: "s", style: "margin:-4px 0 8px" }, "Each package has its own companies, A/C Master and settings."),
    h("div", { class: "ws-list" }, btns),
    h("div", { class: "row", style: "justify-content:flex-end;margin-top:10px" }, h("button", { class: "btn sec", onclick: close }, "Close"))));
  box.addEventListener("click", e => { if (e.target === box) close(); });
  document.body.append(box); document.addEventListener("keydown", onKey, true);
  (btns.find(b => b.classList.contains("on")) || btns[0]).focus();
}
// NOT SHOWN ANY MORE (owner: "remove package button"): a package is changed by picking one of its companies (Select company)
const wsBtn = cls => myWsList().length > 1 ? h("button", { class: "btn sec ws-btn " + (cls || ""), title: "Change package (now: " + state.ws.name + ")", onclick: pickWorkspace }, "\u21C4 ", h("span", { class: "ws-btn-t" }, "Package")) : null;   // owner: "I need the switch symbol like before"   // owner: "make this selection Package (no workspace name)"
const logins = makeLogins({ h, sb, toast, niceError });
const workspaces = makeWorkspaces({ h, sb, state, render, toast, niceError, switchTo: switchWorkspace, logins, hideable: () => PAGES.filter(p => p.hide).map(p => ({ id: p.id, label: p.label, group: p.group })),
  openOwnSettings: () => { state.prevPage = state.page; state.page = "prefs"; render(); } });
const bankImportPage = makeBankImportPage({ h, sb, state, render, toast, niceError, picker });
const stmtAnalyserPage = makeStmtAnalyserPage({ h, sb, state, render, toast, niceError, picker });
const opening = makeOpening({ h, sb, state, render, toast, niceError, picker });
const reportsPage = makeReportsPage({ h, sb, state, render, niceError, years, picker, switchCompany: c => shellNav.switchCompany(c) });   // Cash இருப்பு → a branch's Day book
// EDIT THE CUSTOMER FROM A LOAN REPORT (owner, 31/12/2026: "from Loan Status -> give link to open customers -> I would like
// to change customer details/line/phone no"): the usual Customers form for that customer (who may edit customers only);
// after a save the report reads its figures again (a line / name change shows at once)
async function editCustomer(partyId, after) {
  if (!partyId || !canWrite(MASTERS.parties)) return;
  const { data, error } = await sb.from("parties").select("*").eq("id", partyId).maybeSingle();
  if (error || !data) { toast(error ? niceError(error) : "Customer not found"); return; }
  openForm("parties", data, null, { onDone: id => { if (id && after) after(); } });
}
const loanReportsPage = makeLoanReportsPage({ h, sb, state, render, niceError, picker,
  editCustomer: (id, after) => editCustomer(id, after), canEditCustomer: () => canWrite(MASTERS.parties) });
const coaPage = makeCoaPage({ h, sb, state, render, toast, niceError, openForm: (...a) => openForm(...a) });
const activityPage = makeActivityPage({ h, sb, state, render, niceError, toast });
const ledgerEditPage = makeLedgerEditPage({ h, sb, state, render, toast, niceError, picker, years });
// Dashboard -> "Open in the Cash / Bank book": show that book on that date
// Menu & Dashboard layout (migration 045): one for all workspaces, set by the owner
const devset = makeDevSettings({ h, sb, state, render, toast, niceError });
setLoanBtnLook(() => state.layout);   // the 📄 Loan button follows the owner's Developer settings choice   // Developer settings: search box columns (owner)
const layout = makeLayout({ h, sb, state, render, toast, niceError, pages: () => PAGES, rail: () => rail });   // rail: the laptop menu's lists (arranged on the same screen)
// MENU RAIL (rail.js): the groups Dashboard / Master / Transactions / Reports - Accounts / Loans / Common / Settings / Extras /
// Under Dev / Recent; only screens pageAllowed lets through
const rail = makeRail({ h, state, render, bankOn: () => getDisplay().books !== "cash", allPages: () => PAGES, allowed: pageAllowed, isDev: p => layout.groupOf(p) === "dev",
  layout: () => { const L = state.layout || {}, dr = state.page === "layout" && state.ui.layout && state.ui.layout.draft;   // Menu & Dashboard: the top bar shows the unsaved arrangement
    return dr ? Object.assign({}, L, { rail: dr.rail }) : L; },
  hasCommon: () => { const co = state.company; if (!co) return false; const cid = co.company_type === "COMMON" ? co.id : co.company_type === "BRANCH" ? co.parent_id : null;
    return !!cid && (state.companies || []).some(c => c.parent_id === cid && c.company_type === "BRANCH" && c.active !== false); },
  calc: () => openCalc(h), update: () => updateApp(),
  open: id => { state.page = id; if (getDisplay().screen === "full") state.showMenu = false; render(); } });
setRepSwitch({ lists: () => rail.reportLists(), go: it => rail.goItem(it) });
const shellNav = { h, sb, state, render, niceError, years,
  canOpenVouchers: () => pageAllowed(PAGES.find(p => p.id === "vouchers")),
  // the Dashboard tabs this person may see, in the owner's order (Statements also needs the workspace's dashstmts "show")
  dashTabs: () => {
    const t = layout.dashIds().map(id => id === "cal" ? { id, label: "Calendar" } : (p => p && { id, label: p.label, page: p })(PAGES.find(p => p.id === id)))
      .filter(t => t && (!t.page || (pageAllowed(t.page) && !(t.id === "statements" && getDisplay().dashstmts === "hide"))));
    // PHONE DASHBOARD (owner, 29/12/2026): a "Today" tab first on a phone, for a company that gives loans
    if (window.innerWidth < 761 && loansAllowed(state.company)) t.unshift({ id: "today", label: "Today" });
    return t.length ? t : [{ id: "cal", label: "Calendar" }];
  },
  phoneToday: () => phoneToday(),
  refreshPage: id => refreshOnEnter(id),
  // calendar Loans / Collections marks (migration 046): open that screen on that day
  canPage: id => pageAllowed(PAGES.find(p => p.id === id)),
  openLoans: day => { state.ui.loans = { mode: "list", rows: null, q: "", error: "", day }; state.page = "loans"; render(); },
  openCollections: day => {
    const c = state.ui.collections;
    if (c && c.dirty && !confirm("Collections has changes that are not saved. Leave them and open " + day.split("-").reverse().join("/") + "?")) return;
    if (c) Object.assign(c, { date: day, menu: null, dirty: false, key: "" }); else state.collDate = day;
    state.page = "collections"; render();
  },
  // add (optional): { lines, standing } - standing entries to add to that day's book, then mark posted on Save
  openVoucher: (date, mode, bookId, add, back) => {
    const v = state.ui.voucher;
    if (v && v.dirty && !confirm("The Cash / Bank book has changes that are not saved. Leave them and open this one?")) return;
    state.bookBack = back ? { label: back } : null;     // the book shows "‹ Back to ..." (the Dashboard step it came from)
    if (v) Object.assign(v, { date, mode, bank: mode === "BANK" ? bookId : v.bank, key: "", dirty: false, menu: null, pendingAdd: add || null, standing: null });
    else state.pendingVoucher = { date, mode, bookId, add };
    state.page = "vouchers"; render();
  },
  // Recent entries (migration 080): open a loan in the loan form, another screen, or switch the working company first
  openLoan: id => { state.ui.loans = { mode: "list", rows: null, q: "", error: "", openId: id, coId: state.company && state.company.id }; state.page = "loans"; render(); },
  openPage: id => { state.page = id; render(); },
  switchCompany: c => { state.company = c; state.picking = false; state.ui = keptUi(state.ui); markCoUsed(c); Object.keys(cache).forEach(k => delete cache[k]);
    try { localStorage.setItem(workKey(), c.id); } catch (e) {} } };
const dashboardPage = makeDashboardPage(shellNav);
// PHONE DASHBOARD "Today" tab (web/phonedash.js)
const phoneToday = makePhoneDash({ h, sb, state, render, niceError, waiting: () => (alertInfo() || {}).n || 0, quick: () => phoneQuick(),
  openHealth: g => { const l = (state.ui.loanrep ||= {}); l.tab = "health"; state.page = "loanrep"; render(); },
  openFollow: () => { const l = (state.ui.loanrep ||= {}); l.tab = "follow"; state.page = "loanrep"; render(); },
  openApprove: () => { state.page = "agentapprove"; render(); } });
// AGENT COLLECTIONS (migration 100, web/agentcoll.js): "My collections" (agents' receipts wait for approval) and "Approve
// collections"; the 🔔 alert (pendBtn) in the top bar and every screen's focus bar for administrator / manager, checked
// every minute (agent_coll_pending: receipts waiting per company)
const isBoss = () => !!state.me && (state.ws && state.ws.acting ? true : ["admin", "manager"].includes(state.me.role));
let pendAt = 0, pendBusy = false;
function refreshPending(force) {
  if (!state.session || !isBoss() || pendBusy || (!force && Date.now() - pendAt < 60000)) return;
  pendBusy = true; pendAt = Date.now();
  sb.rpc("agent_coll_pending").then(({ data, error }) => { pendBusy = false; if (error) return;
    const before = JSON.stringify(state.agentPending || []); state.agentPending = data || [];
    if (JSON.stringify(state.agentPending) !== before) render(); });
}
setInterval(() => refreshPending(), 60000);
// DUES ALERT (owner, Dues list: "I need alerts notification to act"): the 🔔 also counts the working company's dues TO ACT:
// to collect (Open / Part posted) or Collected (a cheque) not posted yet, expected today or before, this week (Monday ..
// today). LIGHT: one dues_list call (about 0.4 s on 1,500 loans) when the app opens or the company changes, then at most
// every 30 minutes, and again after a Dues list action or a Collections save (window.refreshDuesAlert(true)).
const isoDay = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const mondayOf = t => weekStartOf(t);   // the company's week start (Companies > Week start day), not always Monday
let duesAt = 0, duesBusy = false, duesKey = "";
const duesOk = () => { const p = PAGES.find(x => x.id === "dueslist");
  return !!(state.session && state.company && !isBranch() && p && pageAllowed(p) && state.me && ["admin", "manager", "agent"].includes(state.me.role)); };
function refreshDuesAlert(force) {
  if (!duesOk()) return;
  const co = state.company, t = isoDay(new Date()), k = co.id + "|" + t;
  if (duesBusy || (!force && k === duesKey && Date.now() - duesAt < 1800000)) return;
  duesBusy = true; duesAt = Date.now(); duesKey = k;
  const m = mondayOf(t), d6 = new Date(m + "T00:00:00"); d6.setDate(d6.getDate() + 6);
  Promise.all([sb.rpc("dues_list", { p_company: co.id, p_from: m, p_to: isoDay(d6) }), sb.rpc("loan_wo_ids", { p_company: co.id })]).then(([d, wo]) => { duesBusy = false; if (d.error) return;
    const nx = Object.assign({ co: co.id }, weeklyAct(d.data || [], new Set(((wo && wo.data) || []).map(x => x.loan_id)), t));
    const before = JSON.stringify(state.duesAlert || null); state.duesAlert = nx; if (JSON.stringify(nx) !== before) render(); }, () => { duesBusy = false; });
}
// THE 🔔 = THE WEEKLY MONITORING COUNT (owner, 28/12/2026: "Put alert count 70 · always go with the Weekly monitoring
// count"): the LOANS on Weekly monitoring with a due to act (to collect, or collected not posted, expected today or
// before), all lines, written-off loans left out; as the tab: hand-moved Weekly monitoring in, hand NPA / Old arrears
// (dues_list oa, migration 167) out. The Dues list sends its own exact count when it reads this week (duesAlertFrom).
function weeklyAct(rows, wo, t) {
  const wk = new Set(rows.filter(r => !r.together).map(r => r.loan_id));
  // only the "Due this week" tab (owner, 28/12/2026: "the 🔔 counts only Due this week"; not Rest)
  const weekly = r => r.wlist !== "NPA" && wk.has(r.loan_id);
  const act = r => (["OPEN", "PART", "PART_ADJ", "CHEQUE", "PHONE"].includes(r.state) || Number(r.ready_amt) > 0) && (r.expect_on || r.due_date) <= t;
  const ok = rows.filter(r => !wo.has(r.loan_id) && weekly(r) && act(r));
  return { n: new Set(ok.map(r => r.loan_id)).size, chq: new Set(ok.filter(r => r.state === "CHEQUE").map(r => r.loan_id)).size };
}
window.refreshDuesAlert = refreshDuesAlert;
// THE SAME READ (owner, 28/12/2026: no extra load on the Dues list): when the Dues list reads THIS week, the 🔔 count is
// taken from those rows (no second dues_list call after each action); the Dues list draws right after, so no render here
window.duesAlertFrom = (coId, from, n, chq) => {
  if (!duesOk() || !state.company || state.company.id !== coId) return;
  const t = isoDay(new Date()); if (from !== mondayOf(t)) return;
  state.duesAlert = { co: coId, n, chq }; duesAt = Date.now(); duesKey = coId + "|" + t; };
setInterval(() => refreshDuesAlert(), 300000);
const openDuesAct = () => { const t = isoDay(new Date());
  state.ui.dueslist = Object.assign(state.ui.dueslist || { line: "", gst: {} }, { from: mondayOf(t), show: "act", view: "week", line: "", npaF: "all", data: null, key: "" }); state.page = "dueslist"; render(); };
// the 🔔's items: collections to approve (administrator / manager) and dues to act; one item opens at once, both a small choice
function alertInfo() {
  const p = PAGES.find(x => x.id === "agentapprove"), boss = isBoss() && !!p && pageAllowed(p);
  if (boss) refreshPending();
  refreshDuesAlert();
  const L = boss ? (state.agentPending || []) : [], na = L.reduce((t, x) => t + Number(x.n || 0), 0);
  const d = duesOk() && state.duesAlert && state.duesAlert.co === state.company.id ? state.duesAlert : null, nd = d ? d.n : 0;
  if (!boss && !d) return null;
  const openAppr = () => { if (na && !L.some(x => state.company && x.company_id === state.company.id)) { const c = (state.companies || []).find(x => x.id === L[0].company_id); if (c) shellNav.switchCompany(c); }
    state.page = "agentapprove"; render(); };
  const dText = nd + " loan" + (nd === 1 ? "" : "s") + " due this week to act" + (d && d.chq ? " (" + d.chq + " with a cheque to post)" : "");
  const aText = na + " collection(s) from agents waiting for approval" + (na ? ": " + L.map(x => x.code + " " + x.n).join(", ") : "");
  const title = [na && aText, nd && dText].filter(Boolean).join(" · ") || (boss ? "No collections waiting for approval" : "No dues to act today");
  const open = () => {
    if (na && nd) { const el = popup(h, { title: "Alerts", onClose: () => el.remove(), body: h("div", { class: "cs-btns alert-ch" },
        h("button", { class: "btn", onclick: () => { el.remove(); openAppr(); } }, "🔔 " + aText),
        h("button", { class: "btn sec", onclick: () => { el.remove(); openDuesAct(); } }, "📋 " + dText)) });
      document.body.append(el); setTimeout(() => { const b = el.querySelector(".alert-ch button"); if (b) b.focus(); }, 20); return; }
    if (nd && !na) openDuesAct(); else if (boss) openAppr(); else openDuesAct();
  };
  return { n: na + nd, title, open, label: na && !nd ? " to approve" : nd && !na ? " to act" : "" };
}
// THE TOP BAR, OPTION A (topbar.js; laptop / tablet; the phone keeps its bar below in build())
const topBar = makeTopBar({ h, sb, state, render, years, person: m => logins.person(m),
  goHome: () => goHome(), changeCompany: () => changeCompany(), newMenu: () => newMenu(), signOut: () => signOut(), updateApp: () => updateApp(),
  updateReady: () => updateReady, calcBtn: cls => calcBtn(cls), fsOn: () => fsOn(), fsToggle: () => fsToggle(),
  topMenus: () => rail.topMenus(), findItems: () => rail.findItems(), goItem: it => rail.goItem(it),
  // 🔔 for those who may approve agents' collections (always shown to them, a number when some wait)
  // 🔔 alerts: agents' collections to approve and the dues to act (always shown to approvers, a number when some wait)
  pending: () => alertInfo(),
  // Find's customers: Loan reports > Loan detail (a branch looks in its Common company's customers)
  // NO CUSTOMERS IN FIND (owner: "in the top menu search customers not required, only keep menu entries")
  custOk: () => false,
  custCompany: () => isBranch() ? state.company.parent_id : state.company.id,
  openCustomer: c => { const l = (state.ui.loanrep ||= { tab: "detail" }); l.goCust = c.id; state.page = "loanrep"; render(); } });
function pendBtn(cls) {
  const a = alertInfo(); if (!a || !a.n) return null;
  return h("button", { class: cls + " pend-btn", title: a.title, onclick: a.open }, "\uD83D\uDD14 " + a.n + (window.innerWidth >= 761 ? a.label : ""));
}
const agentColl = makeAgentColl({ h, sb, state, render, toast, niceError, picker, switchCompany: c => shellNav.switchCompany(c), refreshPending: () => refreshPending(true) });
const backup = makeBackup({ h, sb, state, render, toast, niceError });   // Settings > Backup
const recentPage = makeRecentPage(shellNav);
const duesReconPage = makeDuesReconPage({ ...shellNav, toast });
const npaWoPage = makeNpaWoPage({ ...shellNav, toast });
const thisWeekPage = makeThisWeekPage({ ...shellNav, toast });
const duesListPage = makeDuesListPage({ ...shellNav, toast });

// ---------- screens definition (master data) ----------
const NATURES = ["Asset", "Liability", "Income", "Expense", "Capital"];
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const SUBTYPES = [["WC", "Working capital"], ["BS", "Balance sheet"], ["TPL", "Trading P&L"], ["PL", "Profit & Loss"], ["NPL", "Non-operative"]];
const REPORTS = [["BS", "Balance Sheet"], ["TPL", "Trading P&L"], ["PL", "Profit & Loss"]];
const STATEMENTS = [["TRADING", "Trading P&L"], ["PL", "Profit and loss"], ["BS", "Balance sheet"]];
const lab = (list, v) => (list.find(x => x[0] === v) || [, v || ""])[1];
const yes = v => (v ? "Yes" : "");
// EVERY master list is a grid (gridList): each master declares its columns in `cols`
// ({ label, v: row -> text, main: the name column, num: right-aligned figure, sort: row -> value to sort on }).
// A new master only needs its `cols`. Phone: each row is a small card (name, then "Label value" pairs).
const MASTERS = {
  companies: {
    title: "Companies", one: "company", table: "companies", writeRoles: ["admin", "manager"],
    cols: [{ label: "Short name", v: r => r.code, w: "100px" }, { label: "Company name", v: r => r.name, main: true },
      { label: "Type", v: r => r.company_type === "BRANCH" ? "Branch" : r.company_type === "COMMON" ? "Common" : "Individual", w: "95px" },
      { label: "Does", v: r => r.company_type === "BRANCH" ? "Books and reports" : r.business === "ACCOUNTS" ? "Accounts only" : "Loans and accounts" },
      { label: "Branch of", v: r => r.parent_id ? (state.companies.find(c => c.id === r.parent_id) || {}).name : "" },
      { label: "Financial year", v: r => years.yearText(r).replace(/^Year /, "") },
      { label: "Mediator", v: r => yes(r.show_mediator), w: "85px" }],
    fields: [
      { k: "name", label: "Company name", req: true, sec: "Company" },
      { k: "code", label: "Short name", req: true },
      { k: "company_type", label: "Company type", sec: "What kind of company", type: "select", def: "INDIVIDUAL", options: [["INDIVIDUAL", "Individual company"], ["COMMON", "Common company (can have branches)"], ["BRANCH", "Branch company (own cash / bank books and reports; takes its share of the common company's loans)"]] },
      { k: "business", label: "What does this company do?", type: "select", def: "LOANS", hiddenValue: "LOANS", showIf: v => v.company_type === "INDIVIDUAL",
        options: [["LOANS", "Gives loans (loans, collections, customers and accounts)"], ["ACCOUNTS", "Maintains accounts only (cash / bank books, journals and reports)"]] },
      { k: "parent_id", label: "Parent company", type: "ref", ref: "companies", refFilter: { company_type: "COMMON", active: true }, req: true, showIf: v => v.company_type === "BRANCH" },
      { k: "begin_date", label: "Begins", sec: "First financial year", type: "date", req: true, addOnly: true, showIf: v => v.company_type !== "BRANCH" },
      { k: "end_date", label: "Ends", type: "date", req: true, addOnly: true, showIf: v => v.company_type !== "BRANCH" },
      { k: "show_mediator", label: "Show Mediator on loans", sec: "Loan settings", hint: "The loan form gets a Mediator name and amount (a note, or posted as set under Posting Accounts Assignment).", type: "check",
        showIf: v => v.company_type === "COMMON" || (v.company_type === "INDIVIDUAL" && v.business !== "ACCOUNTS") },
      { k: "loan_payout", label: "Loan payout", type: "select", def: "cash", hiddenValue: "cash", hint: "Full Cash: a loan pays the whole net amount from Cash (no Payout step). Choose each time: after the shares a Payout window asks Cash / bank lines and the cheque no.",
        options: [["cash", "Full Cash"], ["choose", "Choose each time (Cash / bank)"]],
        showIf: v => v.company_type === "COMMON" || (v.company_type === "INDIVIDUAL" && v.business !== "ACCOUNTS") },
      { k: "week_start_day", label: "Week start day", hint: "The first day of the week for loans and collections.", type: "select", options: WEEKDAYS, def: "Monday", hiddenValue: "Monday",
        showIf: v => v.company_type !== "BRANCH" && !(v.company_type === "INDIVIDUAL" && v.business === "ACCOUNTS") },
      { k: "order_no", label: "Show order no.", sec: "In the lists", hint: "Where the company comes in the company lists (1 = first).", type: "number", def: 1 },
    ],
  },
  chart: {
    title: "Account chart", one: "chart line", table: "chart_lines", order: "ord", writeRoles: [],
    note: "Fixed list. Each account group reports under one of these lines: the report decides where it appears (Balance Sheet, Trading P&L or Profit & Loss) and the section inside that report.",
    title1: r => r.name,
    sub1: r => ((REPORTS.find(x => x[0] === r.report_type) || [, r.report_type])[1]) + " · " + ((SUBTYPES.find(x => x[0] === r.subtype) || [, r.subtype])[1]) + " · order " + r.ord,
    tags: r => [],
    searchText: r => [r.name, r.code].join(" "),
    select: "*, account_groups(count)",
    cols: [{ label: "Line", v: r => r.code, w: "60px" }, { label: "Chart line", v: r => r.name, main: true }, { label: "Report", v: r => lab(REPORTS, r.report_type) },
      { label: "Section", v: r => lab(SUBTYPES, r.subtype) }, { label: "Order", v: r => r.ord, num: true, w: "70px" },
      { label: "Groups", v: r => cnt(r.account_groups), num: true, w: "80px" }],
    fields: [],
  },
  groups: {
    title: "Account groups", one: "account group", table: "account_groups", order: "name", writeRoles: ["admin", "manager"],
    select: "*, chart_lines(name, report_type, subtype), ledger_accounts(count), bank_book_groups(group_id)",
    cols: [{ label: "Group name", v: r => r.name, main: true }, { label: "Chart line", v: r => r.chart_lines && r.chart_lines.name },
      { label: "Report", v: r => r.chart_lines && lab(REPORTS, r.chart_lines.report_type) }, 
      { label: "Bank book", v: r => yes(Array.isArray(r.bank_book_groups) ? r.bank_book_groups.length : r.bank_book_groups), w: "90px" }, { label: "Accounts", v: r => cnt(r.ledger_accounts), num: true, w: "85px" }],
    title1: r => r.name,
    sub1: r => (STATEMENTS.find(x => x[0] === r.statement) || [, r.statement])[1] + (r.chart_lines ? " · " + r.chart_lines.name : ""),
    tags: r => [],
    searchText: r => [r.name, r.chart_lines && r.chart_lines.name].join(" "),
    fields: [
      { k: "name", label: "Group name", req: true },
      { k: "chart_line_id", label: "Account chart line", hint: "Decides the report: Balance Sheet, Trading P&L or Profit & Loss. Can be changed any time: past figures then show under the new line too.", type: "ref", ref: "chart_lines", req: true },
    ],
  },
  ledgers: {
    title: "A/C Master", one: "account", table: "ledger_accounts", order: "name", writeRoles: ["admin", "manager"],
    headTags: true, groupInfo: true, select: "*, account_groups(name, chart_lines(name, report_type))",
    cols: [{ label: "Account name", v: r => r.name, main: true }, { label: "Tamil name", v: r => r.name_ta }, { label: "Group", v: r => r.account_groups && r.account_groups.name },
      { label: "Chart line", v: r => r.account_groups && r.account_groups.chart_lines && r.account_groups.chart_lines.name },
      { label: "Report", v: r => r.account_groups && r.account_groups.chart_lines && lab(REPORTS, r.account_groups.chart_lines.report_type) },
      { label: "Bank book", v: r => yes(r.kind === "Bank"), w: "90px" }, { label: "Posting head", v: r => ((cache.headTags || {})[r.id] || []).join(", ") },
      { label: "Phone", v: r => [r.cell, r.phone].filter(Boolean).join(", ") }],
    title1: r => r.name, sub1: r => ((r.account_groups && r.account_groups.name) || r.nature),
    tags: r => (r.kind === "Bank" ? [["Bank", "bank"]] : []).concat(((cache.headTags || {})[r.id] || []).map(t => [t, "head"])),
    searchText: r => [r.name, r.name_ta, r.code, r.account_groups && r.account_groups.name].join(" "),
    fields: [
      { k: "name", label: "Account name", req: true },
      // TAMIL NAME (owner, 30/12/2026: "Keep this in A/C Master also"; migration 188): filled from the account name like a
      // customer's, may be typed in Tanglish (tanglish.js)
      { k: "name_ta", label: "Tamil name", hint: "Filled in by itself from the account name. Correct it if needed, typing in English letters: Space makes them Tamil." },
      { k: "group_id", label: "Account group", type: "ref", ref: "account_groups", req: true },
      { k: "address1", label: "Address" },
      { k: "address2", label: "Address line 2" },
      { k: "address3", label: "Address line 3" },
      { k: "phone", label: "Phone" },
      { k: "cell", label: "Cell" },
      { k: "pincode", label: "Pincode" },
    ],
  },
  parties: {
    title: "Customers", one: "customer", table: "parties", order: "name", writeRoles: ["admin", "manager"], scoped: true,
    title1: r => r.name, sub1: r => [r.phone, r.area, r.line].filter(Boolean).join(" · "),
    cols: [{ label: "Customer name", v: r => r.name, main: true }, { label: "Tamil name", v: r => r.name_ta }, { label: "Phone", v: r => r.phone },
      { label: "Area", v: r => r.area }, { label: "Line", v: r => r.line }, { label: "Address", v: r => (r.address || "").replace(/\s*\n\s*/g, ", ") }],
    tags: r => [],
    searchText: r => [r.name, r.name_ta, r.code, r.phone, r.area, r.line].join(" "),
    fields: [
      { k: "name", label: "Customer name", req: true },
      // TAMIL NAME (owner: "Karunakaran / கருணாகரன், tamil should be automatic"): filled by itself from the name (tamil.js), may be corrected
      { k: "name_ta", label: "Tamil name", hint: "Filled in by itself from the customer name. Correct it if needed: the app learns the corrected words for the next customers." },
      { k: "phone", label: "Phone" },
      { k: "area", label: "Area" },
      { k: "line_id", label: "Line", type: "ref", ref: "lines", none: "No line", req: true },   // LINE REQUIRED (owner, 30/12/2026: "Make Line mandatory for Customers"): new and edited customers; existing data untouched
      { k: "address", label: "Address", type: "area" },
      { k: "notes", label: "Notes", type: "area" },
    ],
  },
};

MASTERS.lines = {
  title: "Line Master", one: "line", table: "lines", order: "name", writeRoles: ["admin", "manager"],
  note: "Lines group the customers (for example a collection route or an area). Common for all companies. Choose a customer's line on the customer form.",
  select: "*, parties(count)",
  title1: r => r.name, sub1: r => [r.code, r.description].filter(Boolean).join(" · "), tags: r => [],
  searchText: r => [r.name, r.code, r.description].join(" "),
  cols: [{ label: "Code", v: r => r.code, w: "90px" }, { label: "Line name", v: r => r.name, main: true }, { label: "Description", v: r => r.description },
    { label: "Customers", v: r => cnt(r.parties), num: true, w: "95px" }],
  fields: [
    { k: "name", label: "Line name", req: true },
    { k: "code", label: "Code (optional)" },
    { k: "description", label: "Description" },
  ],
};

MASTERS.standing = {
  title: "Standing entries", one: "standing entry", table: "standing_entries", order: "name", writeRoles: ["admin", "manager"], scoped: true,
  note: "Fixed entries that fall due again and again (rent, EMI ...). On the due date the Dashboard calendar shows \u201cdue\u201d; tap it to put the entry in the Cash / Bank book, check it and Save.",
  title1: r => r.name,
  sub1: r => [(r.direction === "IN" ? bookWords().rcpt + " " : bookWords().pay + " ") + nf(Number(r.amount), { minimumFractionDigits: 2 }),
    r.freq === "DAYS" ? "every " + r.every_days + " days" : "every month on day " + (r.day_of_month || Number(String(r.start_date).slice(8, 10))),
    r.mode === "BANK" ? "Bank book" : "Cash book", "from " + fmtD(r.start_date) + (r.end_date ? " to " + fmtD(r.end_date) : "")].join(" · "),
  tags: r => [],
  searchText: r => [r.name, r.narration, r.acc && r.acc.name].join(" "),
  select: "*, acc:ledger_accounts!standing_entries_ledger_id_fkey(name), bank:ledger_accounts!standing_entries_bank_id_fkey(name)",
  cols: [{ label: "Name", v: r => r.name, main: true }, { label: "Book", v: r => r.mode === "BANK" ? (r.bank ? r.bank.name : "Bank book") : "Cash book" },
    { label: "Account", v: r => r.acc && r.acc.name }, { get label() { return bookWords().ty; }, v: r => r.direction === "IN" ? bookWords().rcpt : bookWords().pay, w: "95px" },
    { label: "Amount", v: r => nf(Number(r.amount), { minimumFractionDigits: 2 }), sort: r => Number(r.amount), num: true },
    { label: "Falls due", v: r => r.freq === "DAYS" ? "every " + r.every_days + " days" : "monthly, day " + (r.day_of_month || Number(String(r.start_date).slice(8, 10))) },
    { label: "From", v: r => fmtD(r.start_date), sort: r => r.start_date, w: "100px" }, { label: "To", v: r => fmtD(r.end_date), sort: r => r.end_date || "", w: "100px" }],
  fields: [
    { k: "name", label: "Name (for example Shop rent, Car EMI)", req: true },
    { k: "mode", label: "Book", type: "select", options: [["CASH", "Cash book"], ["BANK", "Bank book"]], def: "CASH" },
    { k: "bank_id", label: "Bank book", type: "ref", ref: "ledger_accounts", refFilter: { active: true, kind: "Bank" }, req: true, showIf: v => v.mode === "BANK" },
    { k: "ledger_id", label: "Particulars (the account)", type: "ref", ref: "ledger_accounts", req: true },
    { k: "direction", get label() { return bookWords().ty; }, type: "select", get options() { const W = bookWords(); return [["IN", W.rcpt + " - money received"], ["OUT", W.pay + " - money paid out"]]; }, def: "OUT" },
    { k: "amount", label: "Amount", type: "number", req: true },
    { k: "narration", label: "Narration", hint: "{month} becomes the month: Rent for {month} -> Rent for December 2026." },
    { k: "freq", label: "Falls due", type: "select", options: [["MONTHLY", "Every month"], ["DAYS", "Every few days"]], def: "MONTHLY" },
    { k: "day_of_month", label: "Day of the month", hint: "Empty = the start date's day; 31 = the last day of the month.", type: "number", showIf: v => v.freq !== "DAYS" },
    { k: "every_days", label: "Every how many days", type: "number", req: true, showIf: v => v.freq === "DAYS" },
    { k: "start_date", label: "Start date", type: "date", req: true },
    { k: "end_date", label: "End date", hint: "Empty = no end. For an EMI, the last instalment date.", type: "date" },
  ],
};

// ---------- companies: loading, tree, working company ----------
const WORK_KEY_BASE = "work_company";
const workKey = () => WORK_KEY_BASE + (state.ws && state.ws.id ? ":" + state.ws.id : "");
const fmtD = d => (d ? d.split("-").reverse().join("/") : "");
async function loadCompanies() {
  const { data, error } = await sb.from("companies").select("*").order("name");
  if (error) throw error;
  state.companies = data || [];
  const fy = await sb.from("financial_years").select("*").order("start_date");
  state.yearsMissing = !!fy.error;
  state.years = fy.data || [];
  if (state.company) state.company = state.companies.find(c => c.id === state.company.id && c.active) || null;
}
function companyTree(includeInactive) {
  const list = state.companies.filter(c => includeInactive || c.active);
  const by = (a, b) => (a.order_no - b.order_no) || a.name.localeCompare(b.name);
  const mains = list.filter(c => c.company_type !== "BRANCH").sort(by);
  const out = [];
  for (const m of mains) {
    out.push({ c: m, depth: 0 });
    list.filter(b => b.parent_id === m.id).sort(by).forEach(b => out.push({ c: b, depth: 1 }));
  }
  list.filter(b => b.company_type === "BRANCH" && !mains.some(m => m.id === b.parent_id)).forEach(b => out.push({ c: b, depth: 1 }));
  return out;
}
const isBranch = () => !!state.company && state.company.company_type === "BRANCH";
// LAST USED CHOICES (owner: "Calendar always opens with the last used month regardless of company change; similarly make
// report selections default to the last used values"): changing the company or pressing Home keeps the calendar month /
// day and the report choices (Reports, Loan reports: which report, dates, options), also over a reload in this tab
// (sessionStorage); never data, loading / error flags or (Loan reports) a customer / loan of the old company.
const KEEP_UI = { dash: ["calMonth", "calSel"], stmts: ["view", "fin"], reports: "*", loanrep: "*" };
const NOT_KEPT = /^(key|data|error|err|loading|busy|saving|dirty|back|menu|coId)$|Key$|Err$|Loading$|Started$|^\w+Data$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;
function keptUi(from) {
  const out = {};
  for (const [k, keys] of Object.entries(KEEP_UI)) {
    const o = from && from[k]; if (!o) continue;
    const c = {};
    for (const [f, v] of Object.entries(o)) {
      if (keys !== "*" ? !keys.includes(f) : NOT_KEPT.test(f)) continue;
      if (v == null || !["string", "number", "boolean"].includes(typeof v)) continue;
      if (k === "loanrep" && typeof v === "string" && UUID.test(v)) continue;
      c[f] = v;
    }
    if (Object.keys(c).length) out[k] = c;
  }
  return out;
}
const keepKey = () => "keptui:" + (state.session && state.session.user ? state.session.user.id : "");
window.addEventListener("pagehide", () => { try { if (state.session) sessionStorage.setItem(keepKey(), JSON.stringify(keptUi(state.ui))); } catch (e) {} });
function seedUi() { try { return JSON.parse(sessionStorage.getItem(keepKey()) || "{}"); } catch (e) { return {}; } }
const loansAllowed = c => !!c && c.company_type !== "BRANCH" && c.business !== "ACCOUNTS";
const kindText = c => c.company_type === "BRANCH" ? "Branch" : c.company_type === "COMMON" ? "Common company" : (c.business === "ACCOUNTS" ? "Individual company · accounts only" : "Individual company");
function chooseCompany(c) {
  state.company = c; state.picking = false; state.ui = keptUi(state.ui); markCoUsed(c);
  Object.keys(cache).forEach(k => delete cache[k]);
  try { localStorage.setItem(workKey(), c.id); } catch (e) {}
  const p = PAGES.find(x => x.id === state.page);
  if (!p || !pageAllowed(p)) state.page = "vouchers";
  render();
}

// ---------- data access ----------
const cache = {};
const bankBooks = makeBankBooks({ h, sb, state, render, toast, niceError, cache });   // Settings > Bank book groups
async function loadRows(key) {
  const m = MASTERS[key];
  let q = sb.from(m.table).select(m.select || "*");
  if (m.scoped) q = q.eq("company_id", state.company.id);
  // the list and its lookups are fetched together (one wait, not three)
  const [{ data, error }, hd, g] = await Promise.all([q.order(m.order),
    m.headTags ? sb.from("account_heads").select("head_key,ledger_id") : null,      // which accounts are standard heads?
    m.groupInfo ? sb.from("account_groups").select("id,with_address") : null]);     // which groups ask for an address?
  if (error) throw error;
  if (hd) { cache.headTags = {}; for (const x of hd.data || []) (cache.headTags[x.ledger_id] ||= []).push(HEAD_LABEL[x.head_key] || x.head_key); }
  if (g) { cache.groupInfo = {}; for (const x of g.data || []) cache.groupInfo[x.id] = x; }
  cache[key] = data;
  return data;
}
async function refOptions(table, filter, exceptId) {
  let q = sb.from(table).select("id,name");
  for (const [k, v] of Object.entries(filter || { active: true })) q = q.eq(k, v);
  const { data, error } = await q.order("name");
  if (error) throw error;
  return data.filter(x => x.id !== exceptId).map(x => [x.id, x.name]);
}
const canWrite = m => state.me && m.writeRoles.includes(state.me.role);
async function refresh(key) { if (key === "companies") await loadCompanies(); else await loadRows(key); }

// ---------- master list page ----------
// MASTER PICK POP-UP (laptop / tablet; popup.js pickPop): ✎ Edit shows every row in the pop-up; Enter / a tap CLOSES it and
// loads the row into the form on the page (owner: "once Enter or a click, close the pop-up and load the details to the fixed
// entry form; the same for all edits"); ⊘ / ↺ make a row inactive / active
// an EDIT window of a master: Save / Esc / Cancel / + New come back to a blank New window (back)
function editHooks(key, back) { return { again: back, back, newBtn: true }; }
function masterPick(key) {
  const m = MASTERS[key], ui = (state.ui[key] ||= {});
  const many = m.title.toLowerCase().replace("a/c master", "accounts");
  let showOff = false, pp = null;
  const rowsNow = () => (cache[key] || []).filter(r => showOff || r.active !== false);
  // THE DEVELOPER SETTINGS COLUMNS (owner: "Customer edit NOT followed the column set in Developer settings"): Customers use
  // the "Customer pick" columns (with the Live / NPA / Total chips), A/C Master the "Account pick" columns (entries and closing
  // balance as on today); the figures are asked for ONCE at open and the pop-up redrawn when they come (no per-row requests)
  const kind = key === "parties" ? "cust" : key === "ledgers" ? "acct" : null;
  const redraw = () => { if (pp) pp.redraw(); };
  if (kind === "cust") custCounts(sb, state.company, redraw); else if (kind === "acct") acctFigs(sb, state.company, null, redraw);
  const getRow = kind === "cust" ? r => { const cm = custCounts(sb, state.company);
      const c = cm ? (cm.get(r.id) || { total: 0, live: 0, npa: 0, closed: 0 }) : null;   // + Loans (number) / Running from the same counts
      return { ...r, address: (r.address || "").replace(/\s*\n\s*/g, ", "), counts: c, loans: c ? c.total : null, running: c ? c.live + c.npa : null }; }
    : r => { const fm = state.company ? acctFigs(sb, state.company) : undefined;
      return { ...r, figs: fm === undefined ? undefined : fm ? (fm.get(r.id) || { entries: 0, closing: 0 }) : null }; };
  pp = pickPop(h, { title: m.title + (m.scoped ? " · " + state.company.code : ""), what: [m.one, many],
    placeholder: "Search " + many + " · ↑ ↓ choose · Enter = load it into the form",
    cols: kind ? pickCols(kind, state.layout || {}, getRow)
      : m.cols.map(c => ({ t: c.label, n: !!c.num, v: r => { const v = c.v(r); return v == null ? "" : String(v); } })),
    rows: rowsNow(), find: r => (m.searchText ? m.searchText(r) : m.title1(r)), rowCls: r => (r.active === false ? "done" : ""),
    extra: h("label", { class: "mp-off" }, h("input", { type: "checkbox", onchange: e => { showOff = e.target.checked; pp.setRows(rowsNow()); } }), "Show inactive"),
    act: r => [r.active === false && h("span", { class: "tag off" }, "Inactive"),
      h("button", { class: "mini mp-act", title: r.active === false ? "Make active" : "Make inactive", onclick: async () => {
        if (!confirm((r.active === false ? "Make active: " : "Make inactive: ") + (m.title1 ? m.title1(r) : "") + "?")) return;
        await setActive(key, r, r.active === false); pp.setRows(rowsNow()); } }, r.active === false ? "↺" : "⊘")],
    onPick: r => openForm(key, r, null, ui.editHooks),
    // Esc on the pick list: back to the New window (owner: "Esc closes the edit / search box")
    onClose: () => { if (state.view === key && ui.newForm) ui.newForm(); } });
  if (!cache[key]) loadRows(key).then(() => pp.setRows(rowsNow())).catch(() => {});
}

// "Fill Tamil names": every customer of the company without a Tamil name gets one (learnt words, the offline AI model, the rules)
async function fillTamil(btn) {
  await loadLearnt();
  const todo = (cache.parties || []).filter(r => !String(r.name_ta || "").trim() && r.name);
  if (!todo.length) { toast("Every customer already has a Tamil name."); return; }
  if (!confirm("Fill the Tamil name of " + todo.length + " customer(s) from their English names? You can correct any of them afterwards.")) return;
  btn.disabled = true;
  // the offline AI model spells the words first (one-time download on a new device); without it, the rules
  for (let i = 0; i < todo.length; i += 50) {
    toast("Working out Tamil names… " + Math.min(i + 50, todo.length) + " of " + todo.length);
    if (!(await aiReady(todo.slice(i, i + 50).map(r => r.name)))) break;
  }
  let n = 0;
  for (let i = 0; i < todo.length; i += 500) {
    const { data, error } = await sb.rpc("set_tamil_names", { p_rows: todo.slice(i, i + 500).map(r => ({ id: r.id, ta: toTamil(r.name) })) });
    if (error) { btn.disabled = false; toast(niceError(error)); break; }
    n += data || 0;
  }
  await refresh("parties"); render();
  toast("Tamil names filled for " + n + " customer(s). Check them in the list and correct any (tap a row).");
}

function masterPage(key) {
  const m = MASTERS[key];
  const ui = (state.ui[key] ||= { q: "", pg: 0, showInactive: false, menu: null, loading: true, error: "" });
  if (ui.loading && !ui.started) {
    ui.started = true;
    loadRows(key).then(() => { ui.loading = false; render(); }).catch(e => { ui.loading = false; ui.error = niceError(e); render(); });
  }
  const rows = (cache[key] || []).filter(r => (ui.showInactive || r.active) &&
    (!ui.q || textHas(m.searchText ? m.searchText(r) : m.title1(r), ui.q)));
  // MASTER FORMS IN A POP-UP WINDOW (owner: "remove the Edit hyperlink, as we have the Entries > Edit menus; it looks sloppy;
  // modal windows for masters with a vertical arrangement of fields; Enter = the next field, the last field passes to Save,
  // Esc closes"): the screen itself is the list (search, the grid); opening it (Entries > Entry, the menu) puts a blank NEW
  // form in a pop-up window over it (openForm, fields one under the other); Entries > Edit (or Alt+E) opens the pick pop-up,
  // and the row picked opens in the same window; a row of the list opens it too. After saving a new one a fresh blank
  // window follows (Esc closes it). The hidden .mf-edit button is what the Edit menu and Alt+E press.
  const can = canWrite(m);
  ui.newTok = ui.newTok || 0;
  // THE FLOW (owner: "except loans, all master entries are modal forms, so an Edit button behind them won't work"; "mode switch
  // in the form: the pop-up's own header has New / ✎ Edit"; "Esc closes the edit / search box"; "Esc always cancels; double
  // Esc goes Home"; "any save clears the form / back to default"): the New window has ✎ Edit (Alt+E) in its title line; the
  // pick list over it (Esc closes it: back to the New window); a record picked opens in the same window with + New; Save or
  // Esc (or Cancel) of an edit comes back to a blank New window; Esc on a New window with something typed empties it, on an
  // empty one asks for a second Esc, which goes Home (escTwice)
  const newForm = () => { const tok = ++ui.newTok;
    openForm(key, null, null, { alive: () => ui.newTok === tok && state.view === key, again: () => { if (state.view === key) newForm(); }, escHome: true, editBtn: () => editNow() }); };
  const editNow = () => { ui.newTok++; document.querySelectorAll(".modal.mf-modal").forEach(x => x.remove());
    if (wideScreen()) masterPick(key); else { ui.listOn = true; ui.focusQ = true; render(); } };
  ui.newForm = newForm; ui.editHooks = editHooks(key, () => { if (state.view === key) newForm(); });
  // PHONE: THE LIST FIRST (owner, 30/12/2026, phone review: "full data grid ... replace with small grid with cards"; the
  // masters opened straight into a New form): on a phone the screen opens on the search + list (cards), "+ New" on top;
  // the laptop keeps the clean page with the New window
  if (can && ui.autoNew !== false && wideScreen()) { ui.autoNew = false; setTimeout(() => { if (state.view === key) newForm(); }, 0); }
  const extra = [key === "ledgers" && h("button", { class: "btn sec", title: "The groups the accounts belong to", onclick: () => { state.page = "coa"; render(); } }, "Chart of accounts ›"),
    key === "groups" && h("button", { class: "back-btn", onclick: () => { state.page = "ledgers"; render(); } }, "‹ Back to A/C Master"),
    key === "parties" && can && h("button", { class: "btn sec mini", title: "Fill the Tamil name of every customer that has none, from the English name (check and correct them in the list)",
      onclick: e => fillTamil(e.currentTarget) }, "அ Fill Tamil names")];
  const scopedT = m.scoped ? " - " + state.company.code : "";
  if (ui.focusQ) { ui.focusQ = false; setTimeout(() => { const q = document.querySelector('[data-k="mq"]'); if (q) q.focus(); }, 0); }

  const W = wideScreen();   // laptop / tablet: slim header above the standard grid
  // (the phone has no Entries > Edit menu: there the Edit button shows)
  // CLEAN PAGE (owner: "I don't want the existing list in the background; make it clean / crisp"): someone who may change
  // the master sees only the title, "+ New" and a short line; the list is in the Edit pick pop-up (phone: Edit shows it,
  // ui.listOn); a viewer still gets the list to read
  const showList = !can || ui.listOn || !wideScreen();
  return h("div", { class: W ? "gd-page" : "" },
    h("div", { class: "row" + (W ? " gd-slim" : "") }, h("h2", {}, m.title + scopedT),
      can && h("button", { class: "btn sec mini", title: "Add a new " + m.one + " (Entries > Entry)", onclick: newForm }, "+ New " + m.one),
      can && h("button", { class: "mf-edit btn sec mini", title: "Find a saved " + m.one + " to change (Alt+E)", onclick: editNow }, "\u270E Edit"), h("span", { class: "grow" }), extra),
    m.note && h("div", { class: "s pg-desc" }, m.note),
    key === "parties" && h("div", { class: "s pg-desc" }, "Customers of " + state.company.name + " only (each company has its own customers)"),
    m.headTags && h("div", { class: "s pg-desc" }, "Common for all companies. The Posting head column shows the accounts chosen in Posting Accounts Assignment." + (W ? "" : " Tap a column title to sort.")),
    !showList && h("div", { class: "mf-clean" }, h("p", {}, "+ New " + m.one + " adds one; ✎ Edit (Alt+E) finds one to change.")),
    showList && h("div", { class: "card" + (W ? " gd-fb" : "") },
      h("div", { class: "row" },
        h("div", { class: "grow" }, h("input", { placeholder: "Search " + m.title.toLowerCase().replace("a/c master", "accounts") + (can ? (W ? " · then ↓ and Enter to change one" : " · tap a row to change it") : ""), value: ui.q, "data-k": "mq",
          oninput: e => { ui.q = e.target.value; ui.pg = 0; render(); },
          onkeydown: e => { if (e.key === "Enter" && can && rows.length === 1) { e.preventDefault(); openForm(key, rows[0]); }
            else if ((e.key === "ArrowDown" || e.key === "Enter") && W) { const g = document.querySelector(".gd-box"); if (g) { e.preventDefault(); g.focus(); } } } })),
        h("label", { style: "display:flex;gap:8px;align-items:center;margin:0;white-space:nowrap" },
          h("input", { type: "checkbox", style: "width:20px;height:20px", checked: ui.showInactive, onchange: e => { ui.showInactive = e.target.checked; ui.pg = 0; render(); } }),
          "Show inactive"))),
    ui.error && h("div", { class: "err" }, ui.error),
    showList && h("div", { class: W && !ui.loading && rows.length ? "" : "card" },
      ui.loading ? "Loading..." : (rows.length === 0 ? h("div", { class: "s" }, ui.q ? "Nothing matches the search." : "Nothing here yet.") :
        masterGrid(key, m.cols, rows, ui, r => [can && rowMenu(key, r, ui, [])], can ? { onRow: r => openForm(key, r, null, ui.editHooks), title: m.title } : { title: m.title }))));
}

// ---------- the grid used by every master list ----------
// cols: see the note at the top (MASTERS). rows: already filtered. ui keeps the sort (sortK / sortDir) and the page (pg).
// actions(r): tags and the "..." menu for the last column. opts.noSort keeps the given order (a tree); opts.indent(r) indents the name.
const cnt = x => (Array.isArray(x) && x[0] && x[0].count != null ? Number(x[0].count) : 0);
function gridList(cols, rows, ui, actions, opts) {
  opts = opts || {};
  let list = rows;
  const sc = cols[ui.sortK];
  if (sc && !opts.noSort) {
    const val = r => { const v = sc.sort ? sc.sort(r) : sc.v(r); return v == null ? "" : v; };
    list = rows.slice().sort((a, b) => { const x = val(a), y = val(b);
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en", { numeric: true, sensitivity: "base" });
      return ui.sortDir === "desc" ? -c : c; });
  }
  const ps = window.innerWidth < 760 ? 10 : 25, pages = Math.max(1, Math.ceil(list.length / ps)), pg = Math.min(ui.pg || 0, pages - 1);
  const view = list.slice(pg * ps, pg * ps + ps);
  const tracks = cols.map(c => c.w || (c.main ? "minmax(150px,1fr)" : "minmax(56px,max-content)")).join(" ") + " auto";
  const sortBy = i => { if (opts.noSort) return; if (ui.sortK === i) ui.sortDir = ui.sortDir === "desc" ? "asc" : "desc"; else { ui.sortK = i; ui.sortDir = "asc"; } ui.pg = 0; render(); };
  return [h("div", { class: "mgrid", style: "--mg-cols:" + tracks },
      h("div", { class: "mg-r mg-h" }, cols.map((c, i) => h("span", { class: (c.num ? "num" : "") + (opts.noSort ? "" : " sortable"), onclick: () => sortBy(i), role: opts.noSort ? null : "button",
        title: opts.noSort ? null : "Sort by " + c.label }, c.label, ui.sortK === i && !opts.noSort ? (ui.sortDir === "desc" ? " \u25BE" : " \u25B4") : "")), h("span", {})),
      view.map(r => h("div", { class: "mg-r" + (r.active === false ? " off" : "") + (opts.onRow ? " mg-click" : "") },
        cols.map(c => { const v = c.v(r); const t = v == null ? "" : String(v);
          return h("span", { class: (c.main ? "main" : "") + (c.num ? " num" : ""), "data-l": c.label, title: t.length > 18 ? t : null, onclick: opts.onRow ? () => opts.onRow(r) : null, style: c.main && opts.indent && opts.indent(r) ? "padding-left:22px" : null },
            c.main && opts.indent && opts.indent(r) ? ">> " + t : t); }),
        h("span", { class: "act" }, r.active === false && h("span", { class: "tag off" }, "Inactive"), actions(r))))),
    list.length > ps && h("div", { class: "pager" },
      h("button", { class: "btn sec", disabled: pg === 0, onclick: () => { ui.pg = pg - 1; render(); } }, "Previous"),
      h("span", {}, `${pg * ps + 1} to ${Math.min(list.length, pg * ps + ps)} of ${list.length}`),
      h("button", { class: "btn sec", disabled: pg >= pages - 1, onclick: () => { ui.pg = pg + 1; render(); } }, "Next"))];
}

// TABLE SELECTION (owner: "all selections like Customers, A/C Master, Companies, A/C Group, Loans should follow the same
// table format - grid with the necessary columns; Edit pressed should show the table selection screen"): on laptop / tablet a
// master's Edit list is the STANDARD GRID (grid.js: keys, Find in a column, column searches, Enter / a second click = open
// it to change); the phone keeps gridList (cards). Same cols as gridList; the last column holds Inactive and the "…" menu.
const wideScreen = () => window.innerWidth / (window.appZoom || 1) >= 761;
function masterGrid(key, cols, rows, ui, actions, opts) {
  opts = opts || {};
  if (!wideScreen()) return gridList(cols, rows, ui, actions, opts);
  const mi = Math.max(0, cols.findIndex(c => c.main));
  const st = (ui.gst ||= { c: mi });
  const txt = (c, r) => { const v = c.v(r); return v == null ? "" : String(v); };
  const gc = cols.map((c, i) => ({ t: c.label, num: !!c.num, txt: r => txt(c, r),
    v: r => i === mi && opts.indent && opts.indent(r) ? h("span", { style: "padding-left:20px" }, "› " + txt(c, r)) : txt(c, r) }));
  gc.push({ t: "", k: false, txt: r => (r.active === false ? "Inactive" : ""), v: r => [r.active === false && h("span", { class: "tag off" }, "Inactive"), actions(r)] });
  return grid(h, st, { key: "m-" + key, cols: gc, rows, rowKey: r => r.id, freeze: mi + 1, title: opts.title || null,
    rowCls: r => (r.active === false ? "off" : ""), onRow: opts.onRow || null, rowDt: "change it",
    help: "↑ ↓ choose · type to find in the column · Ctrl+F searches every column" + (opts.onRow ? " · Enter (or a second click) = change it" : "") + " · … = more" });
}

// the "..." popup used on every list
function rowMenu(key, r, ui, extra) {
  return h("div", { class: "menuwrap" },
    h("button", { class: "dots", "aria-label": "Row actions", onclick: () => { ui.menu = r.id; render(); } }, "…"),
    ui.menu === r.id && [
      h("div", { class: "backdrop", onclick: () => { ui.menu = null; render(); } }),
      h("div", { class: "menu" },
        h("button", { onclick: () => { ui.menu = null; render(); openForm(key, r); } }, "Edit"),
        extra.map(([label, fn]) => h("button", { onclick: () => { ui.menu = null; render(); fn(); } }, label)),
        h("button", { class: r.active ? "danger" : "", onclick: () => { ui.menu = null; render(); setActive(key, r, !r.active); } }, r.active ? "Make inactive" : "Make active"))]);
}

async function setActive(key, r, active) {
  const m = MASTERS[key];
  const { error } = await sb.from(m.table).update({ active }).eq("id", r.id);
  if (error) return toast(niceError(error));
  await refresh(key);
  toast(active ? "Made active" : "Made inactive", async () => {
    await sb.from(m.table).update({ active: !active }).eq("id", r.id); await refresh(key); state.toast = null; render(); });
}

// ---------- add / edit form (popup) ----------
// hooks.onDone(id): called once when the form closes, with the saved row's id or null (used by "+ Add new" in a picker)
async function openForm(key, row, defaults, hooks) {
  const m = MASTERS[key];
  defaults = defaults || {};
  let doneId = null, doneCalled = false, start = null;   // start: the values as opened (Esc: something typed?)
  const done = () => { if (!doneCalled && hooks && hooks.onDone) { doneCalled = true; return hooks.onDone(doneId); } };
  const vals = {}, opts = {};
  for (const f of m.fields) vals[f.k] = row ? (row[f.k] ?? (f.type === "check" ? false : "")) : (defaults[f.k] ?? f.def ?? (f.type === "check" ? false : ""));
  // every choice list (and the account's opening balance) is fetched at the same time
  const opPromise = key === "ledgers" && state.company ? opening.forLedger(row && row.id) : null;
  await Promise.all(m.fields.filter(f => f.type === "ref").map(async f => { opts[f.k] = await refOptions(f.ref, f.refFilter, row && row.id).catch(() => []); }));
  // hooks.inline: a holder on the page (a master screen's New form); no popup, Cancel = hooks.onCancel, after Save hooks.onSaved(id)
  const inl = hooks && hooks.inline;
  const box = inl ? null : h("div", { class: "modal mf-modal" });
  const close = () => { if (inl) { hooks.onCancel && hooks.onCancel(); return; } box.remove(); done(); if (hooks && hooks.back) hooks.back(); };
  const msg = h("div");
  // laptop: wide, fields side by side; the bottom bar shows the help of the field being typed in (or an error) and Save
  const baseDesc = m.desc || "Fields marked * are needed.";
  const desc = h("div", { class: "fw-desc" }, baseDesc);
  const say = t => { msg.replaceChildren(); desc.replaceChildren(t || baseDesc); };
  const body = h("div", { class: "fw-body" });
  // THE POP-UP WINDOW (owner: "modal windows for masters with a vertical arrangement of fields; Enter = the next field, the
  // last field passes to Save; Esc closes"): one field under the other (label on the left), title "New <one>" / "Edit <one> ·
  // name" with ✕; hooks.title another title, hooks.acts [[text, tip, fn]] small buttons in the title line (a company's years ...)
  const ttl = (hooks && hooks.title) || (row ? "Edit " + m.one + ((m.title1 || (r => r.name))(row) ? " · " + (m.title1 || (r => r.name))(row) : "") : "New " + m.one);
  const sheet = h("div", { class: "sheet fwide" + (inl ? " fw-inline" : " fw-vert") }, !inl && h("div", { class: "fw-head" }, h("h2", {}, ttl), h("span", { class: "grow" }),
      ((hooks && hooks.acts) || []).map(([t, tip, fn]) => h("button", { class: "mini", title: tip, onclick: fn }, t)),
      // the mode switch in the title line: a New window finds a saved one (✎ Edit, Alt+E); an Edit window goes back to New
      hooks && hooks.editBtn && h("button", { class: "mini fw-mode", title: "Find a saved " + m.one + " to change (Alt+E)", onclick: () => { box.remove(); hooks.editBtn(); } }, "\u270E Edit"),
      hooks && hooks.newBtn && h("button", { class: "mini fw-mode", title: "Leave this one (not saved) and add a new " + m.one, onclick: () => close() }, "+ New"),
      h("button", { class: "mini", title: "Close (Esc)", onclick: () => close() }, "✕")), body);
  let nextFrom = () => {};
  const inputs = {}, wraps = {};
  const cur = () => { const o = {}; for (const f of m.fields) { const i = inputs[f.k]; o[f.k] = f.type === "check" ? i.checked : i.value; } return o; };
  const secs = [];
  const fixVis = () => { const c = cur(); for (const f of m.fields) wraps[f.k].style.display = ((!f.addOnly || !row) && (!f.showIf || f.showIf(c))) ? "" : "none";
    secs.forEach(x => { x.el.style.display = x.ks.some(k => wraps[k].style.display !== "none") ? "" : "none"; }); };
  for (const f of m.fields) {
    let inp, wrap;
    if (f.type === "check") {
      inp = h("input", { type: "checkbox", style: "width:20px;height:20px", checked: !!vals[f.k] });
      wrap = h("label", { class: "chk" }, inp, f.label);
    } else {
      if (f.type === "ref") {
        // a choice from another list (group, chart line, parent company): the searchable picker; the value sits in a hidden input
        inp = h("input", { type: "hidden", value: vals[f.k] ?? "" });
        const items = (opts[f.k] || []).map(([v, t]) => ({ id: v, name: t }));
        // "+ Add new" for a list a user may add to (account group, account); not chart lines (fixed) or companies
        const mk = { account_groups: "groups", ledger_accounts: "ledgers", lines: "lines" }[f.ref];
        if (mk && MASTERS[mk]) items.add = { adder: { label: MASTERS[mk].one === "account group" ? "group" : MASTERS[mk].one, can: () => canWrite(MASTERS[mk]), add: addFromPicker(mk, mk === "ledgers" ? "id,name,kind" : "id,name") },
          need: f.refFilter && f.refFilter.kind === "Bank" ? picker.bankNeed : null };
        const fld = picker.pickerField({ items, value: inp.value, placeholder: f.none || "Select...", title: f.label,
          clearLabel: f.req ? null : (f.none || "None"), onPick: id => { inp.value = id || ""; inp.dispatchEvent(new Event("change")); if (!inl) setTimeout(() => nextFrom(fld), 0); } });
        wrap = h("div", {}, h("label", {}, f.label + (f.req ? " *" : "")), fld, inp);
      } else if (f.type === "select") {
        const list = f.options.map(o => (Array.isArray(o) ? o : [o, o]));
        inp = h("select", {}, list.map(([v, t]) => h("option", { value: v }, t)));
        inp.value = vals[f.k] ?? "";
      } else if (f.type === "area") inp = h("textarea", {}, String(vals[f.k] ?? ""));
      else if (f.type === "date") inp = dateField(h, { key: "mf-" + f.k, value: vals[f.k] || "", empty: true, label: f.label });   // the app's date box (dd/mm/yyyy), like every date
      else if (f.type === "number") inp = h("input", { type: "number", inputmode: "numeric", value: vals[f.k] });
      else inp = h("input", { value: vals[f.k] });
      wrap ||= h("div", {}, h("label", {}, f.label + (f.req ? " *" : "")), inp);
    }
    inp.addEventListener("change", fixVis);
    wrap.addEventListener("focusin", () => { if (!msg.childNodes.length) say(f.hint); });
    if (f.wide) wrap.classList.add("wide");
    if (inl && inp.type !== "hidden" && f.type !== "date") inp.dataset.k = "mf-" + f.k;   // on the page: the cursor survives a redraw
    // SECTIONS (owner, 30/12/2026: "make clear forms ... with related controls"): f.sec starts a heading line
    if (f.sec) { secs.push({ el: h("h3", { class: "fw-sec wide" }, f.sec), ks: [] }); body.append(secs[secs.length - 1].el); }
    if (secs.length) secs[secs.length - 1].ks.push(f.k);
    inputs[f.k] = inp; wraps[f.k] = wrap; body.append(wrap);
  }
  fixVis();
  // TANGLISH TYPING in every Tamil name box (customers, accounts): the அ / A switch inside the box, a one-line hint under it
  if (inputs.name_ta) { const t = tanglish(h, inputs.name_ta); inputs.name_ta._tg = t; const box = h("span", { class: "tg-box" }); inputs.name_ta.replaceWith(box); box.append(inputs.name_ta, t.btn); }
  // customer / account: the Tamil name follows the English name until the person types in it
  if ((key === "parties" || key === "ledgers") && inputs.name_ta) {
    loadLearnt();
    let touched = !!(row && row.name_ta && row.name_ta !== toTamil(row.name)), tk = 0;
    // the offline AI model (tamil.js aiReady) spells the words; until it answers, the rules fill the box. Up to 3 choices
    // show as chips under the box (tap = use it); the first time on a device a short "getting ready" line shows.
    const chips = h("div", { class: "ta-chips" }), note = h("div", { class: "ta-note" });
    wraps.name_ta.append(chips, note);
    setAiStatus(t => { note.textContent = t ? "Tamil helper " + t + "…" : ""; });
    // SUGGESTIONS ALWAYS (owner, 31/12/2026: "Tamil word suggestions is not coming"): the spelling(s) of the English name
    // show as chips whenever there is more than one, or the box is empty / holds something else (one choice too); while
    // English letters are typed in the box, the word being typed shows in Tamil ("Space = …") before Space changes it
    let force = false;
    const drawChips = () => {
      const nm = inputs.name.value.trim(), v = inputs.name_ta.value;
      const c = nm ? [...new Set([...tamilChoices(nm), toTamil(nm)].filter(Boolean))].slice(0, 4) : [];   // the helper's spellings + the rules
      // "Suggest" (owner, 31/12/2026: "give separate button to force to give suggestion though it is already filled"):
      // shows the choices from the English name even when the box is already filled
      // ONLY WHEN EMPTY OR ASKED (owner, 31/12/2026: "Suggestion should not come once tamil name is filled. Suggestions ->
      // If empty or click star"): a filled box shows just the ✨ Suggest button
      const show = force || !v.trim();
      const m = /([A-Za-z]+)$/.exec(v.slice(0, inputs.name_ta.selectionStart == null ? v.length : inputs.name_ta.selectionStart)), pv = m ? toTamil(m[1], true) : "";
      chips.replaceChildren(...[
        pv && pv !== m[1] ? h("span", { class: "ta-pv", title: "Space, Enter or Tab changes the word typed into Tamil" }, "Space = " + pv) : null,
        // the other spelling of the word just changed: one tap swaps it (Tanglish typing, tanglish.js altNow / useAlt)
        (x => x ? h("button", { type: "button", tabIndex: -1, class: "ta-chip ta-alt", title: "Use the other spelling (tap again to go back)",
          onmousedown: e => e.preventDefault(), onclick: () => inputs.name_ta._tg.useAlt() }, x.from + " → " + x.to) : null)(inputs.name_ta._tg && inputs.name_ta._tg.altNow()),
        !show && c.length ? h("button", { type: "button", tabIndex: -1, class: "ta-chip ta-sug", title: "Show the Tamil spellings of the customer name",
          onmousedown: e => e.preventDefault(), onclick: () => { force = true; drawChips(); } }, "✨ Suggest") : null,
        ...(show ? c.map(t => h("button", { type: "button", tabIndex: -1, class: "ta-chip" + (t === v ? " on" : ""), title: "Use this Tamil name",
          onmousedown: e => e.preventDefault(),
          onclick: () => { inputs.name_ta.value = t; touched = true; force = false; drawChips(); } }, t)) : [])].filter(Boolean));
    };
    let wait = 0;
    const follow = () => {
      const v = inputs.name.value, my = ++tk;
      if (!touched) inputs.name_ta.value = toTamil(v);
      clearTimeout(wait);   // the model is asked once typing pauses (not for every half-typed word)
      wait = setTimeout(() => aiReady(v).then(() => { if (my !== tk) return; if (!touched) inputs.name_ta.value = toTamil(v); drawChips(); }), 350);
    };
    inputs.name.addEventListener("input", follow);
    inputs.name_ta.addEventListener("input", () => { touched = inputs.name_ta.value.trim() !== ""; drawChips(); });
    if (!row && defaults.name && !vals.name_ta) { inputs.name_ta.value = toTamil(defaults.name); follow(); }
    else if (row && row.name && !touched) follow();
    drawChips();   // the Suggest button / the choices from the start
  }
  // Ledger accounts: opening balance of this account in the company being worked in (first financial year)
  let opInfo = null, opCtl = null, saved = null;
  if (key === "ledgers" && state.company) {
    opInfo = await opPromise;
    if (opInfo && opInfo.year) {
      opCtl = opening.amountControl(opInfo.amount);
      const opHint = ("Leave empty if none. Dr for assets, Cr for liabilities and capital." + (opInfo.first ? "" : " Later years start from the previous year's closing; a different figure here is stored as an adjustment and the previous year is not changed.") + " All opening balances are listed under Opening balances.");
      const opWrap = h("div", {}, h("label", {}, "Opening balance in " + state.company.name + " (year " + opInfo.year.label + ")"), opCtl.el);
      opWrap.addEventListener("focusin", () => { if (!msg.childNodes.length) say(opHint); });
      body.append(opWrap);
    }
  }
  const save = h("button", { class: "btn", onclick: async () => {
    const c = cur(), out = {};
    for (const f of m.fields) {
      if (f.addOnly && row) continue;                       // first-year dates are only asked when adding
      const visible = !f.showIf || f.showIf(c);
      let v = f.type === "check" ? c[f.k] : String(c[f.k] ?? "").trim();
      if (!visible && f.addOnly) { out[f.k] = v || null; continue; }   // branch: dates come from its common company
      if (!visible) { out[f.k] = f.hiddenValue ?? (f.type === "check" ? false : null); continue; }   // a hidden tick box is "no" (never empty)
      if (f.req && !v) { msg.replaceChildren(h("div", { class: "err" }, `${f.label} is required.`)); desc.replaceChildren(msg);
        // the cursor goes to the missing field (owner: users "not reading the red indicators")
        const fx = wraps[f.k] && wraps[f.k].querySelector("input:not([type=hidden]), select, textarea, button.pickfld"); if (fx) fx.focus(); return; }
      out[f.k] = f.type === "check" ? v : (v === "" ? null : (f.type === "number" ? Number(v) : v));
    }
    if (m.scoped && !row) out.company_id = state.company.id;
    save.disabled = true;
    const rid = row ? row.id : saved;
    // the saved row comes back in the same call, so the list shows it at once (no waiting for a full reload)
    const sel = key === "companies" ? "id" : (m.select || "*");
    const q = rid ? sb.from(m.table).update(out).eq("id", rid).select(sel).maybeSingle() : sb.from(m.table).insert(out).select(sel).maybeSingle();
    const { data: ins, error } = await q;
    if (error) { save.disabled = false; msg.replaceChildren(h("div", { class: "err" }, niceError(error))); desc.replaceChildren(msg); return; }
    if (!rid && ins) saved = ins.id;
    if (opCtl && (rid || saved)) {
      const v = opCtl.value();
      if (v !== opInfo.amount) {
        const r2 = await opening.setOne(opInfo.year.id, rid || saved, v);
        if (r2.error) { save.disabled = false; await refresh(key); msg.replaceChildren(h("div", { class: "err" }, "The account is saved, but its opening balance was not: " + niceError(r2.error))); desc.replaceChildren(msg); return; }
        opInfo.amount = v;
      }
    }
    doneId = rid || saved;
    if ((key === "parties" || key === "ledgers") && out.name && out.name_ta) {   // learn the words spelt differently from the rules
      const words = learnFrom(out.name, out.name_ta);
      if (words.length && canWrite(m)) sb.rpc("learn_tamil", { p_words: words }).then(({ error: e2 }) => { if (!e2) { learntP = null; loadLearnt(); } });
    }
    if (key === "companies" || !ins) await refresh(key);
    else {
      const list = cache[key];
      if (list) { const i = list.findIndex(r => r.id === ins.id);
        if (i >= 0) list[i] = ins; else { list.push(ins); if (m.order) list.sort((a, b) => String(a[m.order] ?? "").localeCompare(String(b[m.order] ?? ""))); } }
      refresh(key).then(() => { if (state.view === key) render(); }).catch(() => {});   // head tags and the rest, quietly
    }
    // opened from a list's "+ Add new": no redraw of the screen (it would rebuild the list before the new row is in it);
    // the list opens again with the new row
    if (inl) { hooks.onSaved && hooks.onSaved(doneId, ins); return; }
    if (hooks && hooks.onDone) { box.remove(); await done(); }
    else if (hooks && hooks.again) { box.remove(); done(); toast("Saved: " + ((ins && m.title1 ? m.title1(ins) : "") || m.one)); render(); hooks.again(); }   // a new one saved: a fresh blank window
    else { close(); render(); }
  } }, "Save");
  save.title = "Ctrl+S";
  sheet.append(h("div", { class: "fw-foot" }, desc, h("button", { class: "btn sec", title: inl ? "Empty the form" : "Esc", onclick: close }, inl ? "Clear" : "Cancel"), save));
  if (inl) {
    sheet.addEventListener("keydown", e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); if (!save.disabled) save.click(); } });
    inl.replaceChildren(sheet);
    if (hooks.focus) { const fo = (n = 0) => { const i = sheet.querySelector("input:not([type=hidden]):not([type=checkbox]), select, textarea, .pickfld");
      if (i && i.isConnected) i.focus(); else if (n < 20) setTimeout(() => fo(n + 1), 50); }; setTimeout(fo, 0); }
    return;
  }
  box.append(sheet);
  box.addEventListener("click", e => { if (e.target === box) close(); });
  // ENTER = THE NEXT FIELD (the fields as they show, top to bottom); from the last one the cursor goes to Save (Enter there
  // saves). A choice box: Enter opens its list when empty, else moves on (a letter typed opens the search with it; after a
  // choice the cursor moves on by itself); a date box takes the date first; Shift+Enter = a new line in a text area.
  const fieldsNow = () => [...body.querySelectorAll("input:not([type=hidden]), select, textarea, button.pickfld")].filter(x => !x.disabled && x.tabIndex >= 0 && x.offsetParent !== null);
  nextFrom = from => { const L = fieldsNow(); let i = L.indexOf(from); if (i < 0) i = L.findIndex(x => x.contains(from) || from.contains(x));
    const n = L[i + 1]; if (n) { n.focus(); if (n.tagName === "INPUT" && n.select && n.type !== "checkbox") n.select(); } else save.focus(); };
  box.addEventListener("keydown", e => {
    const t = e.target, mods = e.ctrlKey || e.metaKey || e.altKey;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); if (!save.disabled) save.click(); return; }
    // ESC: a New window with something typed is emptied; an empty one asks for a second Esc (Home); any other window closes
    // (an Edit window: back to a blank New window, hooks.back)
    if (e.key === "Escape") { e.preventDefault();
      if (hooks && hooks.escHome) { if (start !== null && JSON.stringify(cur()) !== start) { box.remove(); done(); if (hooks.again) hooks.again(); } else if (window.escTwice) window.escTwice(); else close(); return; }
      close(); return; }
    if (e.altKey && !e.ctrlKey && (e.code === "KeyE") && hooks && hooks.editBtn) { e.preventDefault(); e.stopPropagation(); box.remove(); hooks.editBtn(); return; }
    if (!body.contains(t) || mods) return;
    if (t.classList && t.classList.contains("pickfld") && e.key.length === 1 && e.key !== " " && t.openSearch) { e.preventDefault(); t.openSearch(e.key); return; }
    if (e.key !== "Enter") return;
    if (t.tagName === "TEXTAREA" && e.shiftKey) return;
    if (t.classList && t.classList.contains("pickfld") && t.querySelector(".ph")) return;   // empty: Enter opens the list
    if (t.classList && t.classList.contains("dtb-in")) { setTimeout(() => nextFrom(t), 0); return; }   // the date box commits it first
    if (t.tagName === "BUTTON" && !t.classList.contains("pickfld")) return;
    e.preventDefault(); nextFrom(t);
  }, true);
  if (hooks && hooks.alive && !hooks.alive()) { done(); return; }   // the screen moved on (Entries > Edit) while the lists loaded
  document.body.append(box);
  setTimeout(() => { start = JSON.stringify(cur()); const f = fieldsNow()[0]; if (f) { f.focus(); if (f.select && f.tagName === "INPUT") f.select(); } }, 0);
}

// ---------- companies page (main companies with their branches) ----------
function companiesPage() {
  const m = MASTERS.companies;
  const ui = (state.ui.companies ||= { showInactive: false, menu: null });
  const tree = companyTree(ui.showInactive);
  // NEW FIRST, EDIT = THE TABLE (owner: "Loan / Master -> open in New entry with Edit nearby; Edit shows the table selection
  // screen"): like every master screen; with no company yet, the New form
  const can = canWrite(m);
  // LIKE EVERY MASTER (owner: "modal windows for masters, vertical fields; Entries > Edit for changes"): the list on the page,
  // a blank New window on opening, Entries > Edit / Alt+E = the pick pop-up (with Financial years / Users / + Branch), the
  // company picked opens in the same window (its buttons in the window's title line)
  ui.newTok = ui.newTok || 0;
  const branchDef = c => ({ company_type: "BRANCH", parent_id: c.id, begin_date: c.begin_date, end_date: c.end_date, week_start_day: c.week_start_day });
  const newForm = def => { const tok = ++ui.newTok;
    openForm("companies", null, def || null, { alive: () => ui.newTok === tok && state.view === "companies", title: def ? "New branch" : null,
      again: () => { if (state.view === "companies") newForm(); }, escHome: !def, editBtn: () => editNow() }); };
  const editNow = () => { ui.newTok++; document.querySelectorAll(".modal.mf-modal").forEach(x => x.remove()); if (wideScreen()) companyPick(); else { ui.listOn = true; render(); } };
  ui.newForm = () => newForm();
  const showList = !can || ui.listOn || !tree.length || !wideScreen();   // clean page (owner), like every master; phone: the list first
  if (can && ui.autoNew !== false && wideScreen()) { ui.autoNew = false; setTimeout(() => { if (state.view === "companies") newForm(); }, 0); }
  const W = wideScreen();
  return h("div", { class: W ? "gd-page" : "" }, h("div", { class: "row" + (W ? " gd-slim" : "") }, h("h2", {}, "Companies"),
      can && h("button", { class: "btn sec mini", title: "Add a new company (Entries > Entry)", onclick: () => newForm() }, "+ New company"),
      can && tree.length > 0 && h("button", { class: "mf-edit btn sec mini", title: "Find a company to change (Alt+E)", onclick: editNow }, "\u270E Edit")),
    !showList && h("div", { class: "mf-clean" }, h("p", {}, "+ New company adds one; ✎ Edit (Alt+E) finds one to change, with its years, users and branches.")),
    showList && h("div", { class: "card" + (W ? " gd-fb" : "") }, h("div", { class: "row" },
      h("label", { class: "grow", style: "display:flex;gap:8px;align-items:center;margin:0" },
        h("input", { type: "checkbox", style: "width:20px;height:20px", checked: ui.showInactive, onchange: e => { ui.showInactive = e.target.checked; render(); } }), "Show inactive"))),
    showList && h("div", { class: W && tree.length ? "" : "card" }, tree.length === 0 ? h("div", { class: "s" }, "No companies yet. Add your main company first, then its branches.") :
      masterGrid("companies", m.cols, tree.map(x => x.c), ui, c => [canWrite(m) && rowMenu("companies", c, ui, [["Financial years", () => years.openYears(c)]].concat(state.me.role === "admin" ? [["Users who can use it", () => openCompanyUsers(c)]] : []).concat(c.company_type === "COMMON" && c.active ? [["Add branch", () => openForm("companies", null,
          { company_type: "BRANCH", parent_id: c.id, begin_date: c.begin_date, end_date: c.end_date, week_start_day: c.week_start_day })]] : []))],
        { noSort: true, indent: c => !!c.parent_id, title: "Companies", onRow: canWrite(m) ? c => openForm("companies", c) : null })),
    h("div", { class: "s pg-desc" }, "A company either gives loans (customers, loans and collections) or maintains accounts only (cash / bank books, journals and reports). Common companies always give loans. A Branch keeps its own cash / bank books and shows reports only; when a loan or collection is saved in its Common company, the branch's portion is posted to the branch automatically. The ledger master is shared by all companies."));
}

// the buttons of a company being edited / in the Edit pop-up: [text, tip, action]
function companyActs(c, addBranch) {
  return [["Financial years", "Its financial years", () => years.openYears(c)]]
    .concat(state.me.role === "admin" ? [["Users", "Users who can use it", () => openCompanyUsers(c)]] : [])
    .concat(c.company_type === "COMMON" && c.active && addBranch ? [["+ Branch", "Add a branch under this Common company", addBranch]] : []);
}
// ✎ Edit on Companies (laptop / tablet). UNIFORM WITH "SELECT COMPANY" (owner: "use uniform display; company edit search
// box: can we have all companies across workspaces?"): the same columns (Company, branches indented under their Common
// company · Short name · Type · Entries · Cash today) and, for a login in several packages, every package as a heading
// row with its companies (my_ws_companies, active ones; ↑ ↓ skip the headings; the search finds a package by its name).
// Enter on a company of this package opens its form (Financial years, Users, + Branch are buttons in the form); on one of
// another package it switches the package (asks first about unsaved work) and opens the company's form there. ⊘ / ↺
// (make inactive / active) for this package's companies; "Show inactive" adds this package's inactive ones.
async function companyPick() {
  let showOff = false, pp = null, all = null;
  if (myWsList().length > 1) {
    all = wsCompanies();
    if (!all) { const { data, error } = await sb.rpc("my_ws_companies"); state.wsCosAt = Date.now(); all = state.wsCos = error ? [] : data || []; }
  }
  const curWs = state.ws && state.ws.id;
  const branchDef = c => ({ company_type: "BRANCH", parent_id: c.id, begin_date: c.begin_date, end_date: c.end_date, week_start_day: c.week_start_day });
  const rowsNow = () => {
    const mine = companyTree(showOff).map(x => ({ c: x.c, depth: x.c.parent_id ? 1 : 0, ws: curWs }));
    if (!all) return mine;
    return coPickTree(all).flatMap(x => x.hd ? [{ hd: x.hd }, ...(x.hd.id === curWs ? mine : [])] : x.ws === curWs ? [] : [x]); };
  const nameOf = x => x.c.name + " " + (x.c.code || "");
  const find = x => x.hd ? x.hd.name + " " + rowsNow().filter(y => y.c && y.ws === x.hd.id).map(nameOf).join(" ")
    : nameOf(x) + " " + (all ? ((rowsNow().find(y => y.hd && y.hd.id === x.ws) || {}).hd || {}).name || "" : "");
  const pad = x => all ? (x.depth ? 30 : 14) : (x.depth ? 16 : 0);
  const back = () => { const u = state.ui.companies; if (state.view === "companies" && u && u.newForm) u.newForm(); };
  const openOne = c => openForm("companies", c, null, { ...editHooks("companies", back), acts: companyActs(c, () => openForm("companies", null, branchDef(c), { title: "New branch" })) });
  const otherWs = async x => {
    const name = ((rowsNow().find(y => y.hd && y.hd.id === x.ws) || {}).hd || {}).name || "the other package";
    if (!confirm("Switch to " + name + " to edit " + x.c.name + "?")) return;
    await pickInWorkspace(x.ws, x.c);
    if (!state.ws || state.ws.id !== x.ws) return;                       // not switched (unsaved work kept)
    const c = (state.companies || []).find(r => r.id === x.c.id); if (!c) return;
    state.page = "companies"; render();
    // the Companies screen opens its blank "New company" form: close it, then the company's own form
    setTimeout(() => { (state.ui.companies ||= {}).newTok = (state.ui.companies.newTok || 0) + 1; document.querySelectorAll(".modal.mf-modal").forEach(m => m.remove()); openOne(c); }, 150); };
  pp = pickPop(h, { title: "Companies", what: ["company", "companies"], keepOrder: true, rows: rowsNow(), find,
    placeholder: "Search companies" + (all ? " (every package)" : "") + " · ↑ ↓ choose · Enter = load it into the form",
    cols: [{ t: "Company", v: x => x.hd ? h("b", {}, x.hd.name) : h("span", { style: "padding-left:" + pad(x) + "px" }, (x.depth ? ">> " : "") + x.c.name) },
           { t: "Short name", v: x => x.hd ? "" : x.c.code || "" },
           { t: "Type", v: x => x.hd ? "" : coType(x.c) },
           { t: "Entries", n: true, v: x => x.hd ? "" : coEntCell(x.c) },
           { t: "Cash today", n: true, v: x => x.hd ? "" : coCashCell(x.c) }],
    rowCls: x => x.hd ? "mp-grp" : x.c.active === false ? "done" : null,
    skip: x => !!x.hd, best: (x, q) => !!x.c && textHas(nameOf(x), q),
    extra: h("label", { class: "mp-off" }, h("input", { type: "checkbox", onchange: e => { showOff = e.target.checked; pp.setRows(rowsNow()); } }), "Show inactive"),
    act: x => x.hd || x.ws !== curWs ? [] : [x.c.active === false && h("span", { class: "tag off" }, "Inactive"),
      h("button", { class: "mini mp-act", title: x.c.active === false ? "Make active" : "Make inactive", onclick: async e => { e.stopPropagation();
        if (!confirm((x.c.active === false ? "Make active: " : "Make inactive: ") + x.c.name + "?")) return;
        await setActive("companies", x.c, x.c.active === false); pp.setRows(rowsNow()); } }, x.c.active === false ? "↺" : "⊘")],
    onPick: x => { if (x.hd) return; if (x.ws !== curWs) otherWs(x); else openOne(x.c); }, onClose: back });
  coStats(rowsNow().filter(x => x.c).map(x => x.c.id), () => pp && pp.redraw());
}

// ---------- company selection (shared by everyone, for info and to choose where to work) ----------
// EASY TO FIND (owner: "company selection -> easy search; reorder the list, unused company last"): a search box (name or
// short code; a branch found brings its Common company along; ↑ ↓ move, Enter opens the marked one) and the order
// "Recent first" (DEFAULT: the companies this person opened on this device, latest first; a Common company and its
// branches stay together, the group placed by its latest use; never opened ones last, in the set-up order) or "As set up".
// Kept per person on this device (localStorage "coUsed:<user>", "coOrder").
const coUsedKey = () => "coUsed:" + (state.session && state.session.user ? state.session.user.id : "");
function coUsed() { try { return JSON.parse(localStorage.getItem(coUsedKey()) || "{}"); } catch (e) { return {}; } }
function markCoUsed(c) { if (!c) return; try { const u = coUsed(); u[c.id] = Date.now(); localStorage.setItem(coUsedKey(), JSON.stringify(u)); } catch (e) {} }
// ALWAYS THE SET-UP ORDER (owner, 30/12/2026: "select company still flickering - (remove recent first/setup both laptop and
// mobile)"): no Recent first / As set up buttons any more; the list keeps the order of Settings > Companies (it no longer jumps)
function pickOrder() { return "setup"; }
function orderedTree() {
  const tree = companyTree(false);
  if (pickOrder() !== "recent") return tree;
  const u = coUsed(), groups = [];
  for (const x of tree) { if (x.depth === 0 || !groups.length || groups[groups.length - 1].top.depth === 1) groups.push({ top: x, kids: [] }); else groups[groups.length - 1].kids.push(x); }
  const t = x => u[x.c.id] || 0, last = g => Math.max(t(g.top), ...g.kids.map(t));
  const sortUse = arr => arr.map((x, i) => ({ x, i })).sort((a, b) => t(b.x) - t(a.x) || a.i - b.i).map(o => o.x);
  return groups.map((g, i) => ({ g, i, n: last(g) })).sort((a, b) => b.n - a.n || a.i - b.i).flatMap(({ g }) => [g.top, ...sortUse(g.kids)]);
}
// ALL PACKAGES IN ONE LIST (owner: "Workspace indent Company name indent Branches; seamless workspace switching, like the
// user is selecting one company"; migration 111 my_ws_companies): a login in several workspaces sees each package as a
// heading with its companies under it (branches indented under their Common company): this package first (in the chosen
// order), then the others; picking a company of another package switches the package (changeWorkspace, asks first about
// unsaved work) and opens that company (its id is put as that package's working company first). The search also finds
// a package by its name.
const WS_COS_AGE = 60000;
function wsCompanies() {
  if (myWsList().length < 2) return null;
  if ((!state.wsCos || Date.now() - (state.wsCosAt || 0) > WS_COS_AGE) && !state.wsCosBusy) {
    state.wsCosBusy = true;
    sb.rpc("my_ws_companies").then(({ data, error }) => { state.wsCosBusy = false; state.wsCosAt = Date.now(); state.wsCos = error ? [] : data || [];
      if (state.picking || !state.company) render(); });
  }
  return state.wsCos;
}
async function pickInWorkspace(wsId, c) {
  try { localStorage.setItem(WORK_KEY_BASE + ":" + wsId, c.id); } catch (e) {}
  markCoUsed(c);
  await changeWorkspace(wsId, c.name);
}
// COMPANY SELECTION FIGURES (owner: "in companies I need to know any transactions as a count and Cash Balance (today)",
// "everywhere company selection pop up"; migration 124 company_pick_stats): every company pick list shows "Entries" (book
// lines + journals + loans + collection receipts; the parts in the tip) and "Cash today" (the Cash head at the end of today).
// ONE call for all companies, kept for a minute; the list opens at once and the figures fill in when they come.
// migration 125: the companies IN THE LIST are asked for (every package of the person), "--" = no entries / not loaded.
let coSt = new Map(), coStAt = 0, coStBusy = null, coStErr = "";
function coStats(ids, onReady) {
  ids = [...new Set((ids || []).filter(Boolean))];
  const want = Date.now() - coStAt > 60000 || ids.some(id => !coSt.has(id));
  if (want && ids.length && !coStBusy) coStBusy = sb.rpc("company_pick_stats", { p_ids: ids }).then(({ data, error }) => {
    coStBusy = null; coStAt = Date.now(); coStErr = error ? niceError(error) : "";
    const m = new Map(); for (const id of ids) m.set(id, null);   // asked, nothing came back = "--"
    if (!error) for (const r of data || []) m.set(r.company_id, r);
    coSt = m; if (error) console.warn("company_pick_stats", error); });
  if (coStBusy && onReady) coStBusy.then(() => onReady());
}
const coStRow = c => (c && coSt.get(c.id)) || null;
const coStWait = c => !!(c && !coSt.has(c.id) && coStBusy);
const coEntries = r => r ? Number(r.book_lines) + Number(r.journals) + Number(r.loans) + Number(r.receipts) : 0;
const coEntTip = r => r ? ["Cash / Bank book lines " + r.book_lines, "journals " + r.journals, "loans " + r.loans, "collections " + r.receipts].join(" · ")
  : coStErr ? "Could not load the figures: " + coStErr : "No entries";
function coEntCell(c) { if (coStWait(c)) return h("span", { class: "co-ent zero" }, "…");
  const r = coStRow(c), n = coEntries(r);
  return h("span", { class: "co-ent" + (n ? "" : " zero"), title: coEntTip(r) }, n ? nf(n, { count: true }) : "--"); }
function coCashCell(c) { if (coStWait(c)) return h("span", { class: "co-cash zero" }, "…");
  const r = coStRow(c), v = r ? Number(r.cash) || 0 : 0;
  if (!r || (!v && !coEntries(r))) return h("span", { class: "co-cash zero", title: coEntTip(r) }, "--");
  return h("span", { class: "co-cash" + (v < 0 ? " neg" : v === 0 ? " zero" : ""), title: "Cash at the end of today" }, nfAcc(v)); }
function coPickTree(all) {
  const curWs = state.ws && state.ws.id;
  let tree = orderedTree().map(x => ({ ...x, ws: curWs, wsName: state.ws && state.ws.name }));
  if (all) {   // every package: a heading, then its companies (Common, its branches indented)
    // THE OPEN WORKSPACE BY ITS ID (owner, 01/01/2027: "Chennai company repeat"): the list's "current" flag can be left over
    // from before a switch (another tab / a cached list), which showed the open workspace's companies twice (under the old
    // name and its own) and hid the old one's; the open workspace is state.ws, every other one comes from my_ws_companies
    const wsl = myWsList(), cur = Object.assign({}, wsl.find(w => w.id === curWs) || { id: curWs, name: state.ws.name, role: state.me.role }, { current: true });
    const out = [{ hd: cur, n: tree.length }, ...tree];
    for (const w of wsl.filter(x => x.id !== curWs)) {
      const cs = all.filter(r => r.ws_id === w.id), by = (a, b) => (a.order_no - b.order_no) || String(a.name).localeCompare(String(b.name));
      const mains = cs.filter(r => r.company_type !== "BRANCH").sort(by), part = [];
      for (const m of mains) { part.push({ c: m, depth: 0, ws: w.id, wsName: w.name }); cs.filter(b => b.parent_id === m.id).sort(by).forEach(b => part.push({ c: b, depth: 1, ws: w.id, wsName: w.name })); }
      cs.filter(b => b.company_type === "BRANCH" && !mains.some(m => m.id === b.parent_id)).forEach(b => part.push({ c: b, depth: 1, ws: w.id, wsName: w.name }));
      out.push({ hd: w, n: part.length }, ...part);
    }
    tree = out;
  }
  return tree;
}
const coType = c => c.company_type === "BRANCH" ? "Branch" : c.company_type === "COMMON" ? "Common" : "Individual";
// CHANGE COMPANY = THE PICK POP-UP (owner: "make it like a pop-up window, the design we preferred earlier": popup.js pickPop,
// the same look as the customer / ✎ Edit pick lists): Company | Type; with several packages each package's name is a heading
// row (not choosable; ↑ ↓ skip it) and its companies under it, branches indented; search (a package's name finds all its
// companies, a branch brings its Common company), ↑ ↓ Enter, Esc. The first choice after sign-in (no company yet) keeps the page.
async function openCompanyPop() {
  let all = null;
  if (myWsList().length > 1) {
    all = wsCompanies();
    if (!all) { const { data, error } = await sb.rpc("my_ws_companies"); state.wsCosAt = Date.now(); all = state.wsCos = error ? [] : data || []; }
  }
  // ONE LIST OF COMPANIES (owner, 30/12/2026: "for company selection it shouldn't show workspaces (thinking of it for admin
  // too)"): no package heading rows; a company of another package still switches to it (the package's name still finds its companies)
  // GROUPED AGAIN EXCEPT FOR AN AGENT (owner, 30/12/2026: "each workspace - indented or gap (like before) - Only agent keep
  // the current setting"): admin / manager / viewer see each workspace as a heading with its companies indented under it;
  // an agent (role agent here, or the Agent screen on) sees one list with a small Workspace column
  const flat = coFlat();
  const curWs = state.ws && state.ws.id, tree0 = coPickTree(all), tree = flat ? tree0.filter(x => x.c) : tree0;
  const wsName = id => { const t = tree0.find(x => x.hd && x.hd.id === id); return t ? t.hd.name : ""; };
  const nameOf = x => x.c.name + " " + (x.c.code || "");
  const kidsOf = x => tree.filter(y => y.c && y.ws === x.ws && y.c.parent_id === x.c.id).map(nameOf).join(" ");
  const find = x => x.hd ? x.hd.name + " " + tree.filter(y => y.c && y.ws === x.hd.id).map(nameOf).join(" ")
    : nameOf(x) + " " + (all ? wsName(x.ws) : "") + " " + kidsOf(x);
  const pad = x => !flat && all ? (x.depth ? 30 : 14) : (x.depth ? 16 : 0);
  const pp = pickPop(h, { title: "Select company", rows: tree, find, what: ["company", "companies"],
    placeholder: "Search company · ↑ ↓ · Enter = open",
    cols: [{ t: "Company", v: x => x.hd ? h("b", {}, x.hd.name) : h("span", { style: "padding-left:" + pad(x) + "px" }, (x.depth ? ">> " : "") + x.c.name) },
           { t: "Type", v: x => x.hd ? "" : coType(x.c) },
           // WORKSPACE COLUMN (owner, 30/12/2026: "In the company selection - better add workspace name (a small font)" -> "a column")
           all && flat && { t: "Workspace", v: x => x.hd ? "" : h("span", { class: "s co-wsn" }, wsName(x.ws)) },
           { t: "Entries", n: true, v: x => x.hd ? "" : coEntCell(x.c) },
           { t: "Cash today", n: true, v: x => x.hd ? "" : coCashCell(x.c) }].filter(Boolean),
    rowCls: x => x.hd ? "mp-grp" : state.company && x.c.id === state.company.id && x.ws === curWs ? "cur" : null,
    skip: x => !!x.hd, best: (x, q) => !!x.c && textHas(nameOf(x), q),
    start: x => !!(x.c && state.company && x.c.id === state.company.id && x.ws === curWs),
    onPick: x => { if (x.hd) return; if (all && x.ws !== curWs) pickInWorkspace(x.ws, x.c); else chooseCompany(x.c); } });
  coStats(tree.filter(x => x.c).map(x => x.c.id), () => pp && pp.redraw());
}
// AN AGENT GETS BIG CARDS (owner, 30/12/2026: "Agent company selection showing small grid. It should be a big card."):
// the Select company page (its own big-card style .copick-big), not the small table pop-up
const changeCompany = async () => {
  if (state.company && !state.offline && !coFlat()) return openCompanyPop();
  // the page is drawn ONCE with everything in it (it used to draw, then redraw when the other workspaces' companies came,
  // then again with the figures: the flicker)
  if (!state.offline && myWsList().length > 1 && (!state.wsCos || Date.now() - (state.wsCosAt || 0) > WS_COS_AGE)) {
    const { data, error } = await sb.rpc("my_ws_companies"); state.wsCosAt = Date.now(); state.wsCos = error ? [] : data || [];
  }
  if (!state.offline) {
    const ids = coPickTree(wsCompanies()).filter(x => x.c).map(x => x.c.id);
    coStats(ids);
    if (coStBusy) await Promise.race([coStBusy, new Promise(r => setTimeout(r, 1500))]);
  }
  state.picking = true; render();
};
// an agent's company list is one list (no workspace headings); everyone else's is grouped by workspace
const coFlat = () => (state.me && state.me.role === "agent") || document.body.classList.contains("agent-mode");
function selectCompanyPage() {
  const used = coUsed(), all = wsCompanies(), curWs = state.ws && state.ws.id, flat = coFlat();
  const tree = coPickTree(all);
  const ui = (state.ui.copick ||= { q: "" });
  const subOf = c => years.yearText(c) + (!loansAllowed(c) ? " · " + (c.company_type === "BRANCH" ? "Branch" : "Accounts only") + ": cash / bank books and reports" : "");
  const item = ({ c, depth, ws, wsName }) => { const other = all && ws !== curWs;
    return h("button", { class: "pick" + (state.company && state.company.id === c.id ? " cur" : "") + (used[c.id] ? "" : " unused") + (all ? " wsco" : ""),
      style: all && !flat ? "padding-left:" + (depth ? 46 : 22) + "px" : depth ? "padding-left:26px" : "",
      "data-co": c.id, onclick: () => other ? pickInWorkspace(ws, c) : chooseCompany(c) },
    h("span", { class: "grow" }, h("span", { class: "t" }, (depth ? ">> " : "") + c.name),
      h("span", { class: "s", style: "display:block" }, all ? coType(c) + (flat && wsName ? " · " + wsName : "") : subOf(c))),
    (() => { const r = coStRow(c), n = coEntries(r);   // "88 entries" / "--", then "Cash 2,76,425.00"
      return h("span", { class: "co-fig" }, coStWait(c) || !n ? coEntCell(c) : [h("span", { class: "co-ent", title: coEntTip(r) }, nf(n, { count: true })), h("small", {}, " entries")],
        h("br"), n ? h("small", {}, "Cash ") : null, coCashCell(c)); })()); };
  // the figures fill in place (only the list is redrawn, not the page: no flicker)
  coStats(tree.filter(x => x.c).map(x => x.c.id), () => { if (list.isConnected) fill(); else if (state.picking || !state.company) render(); });
  // owner: "no extra information, just the company and its type" (no role, year, "open now")
  const head = w => h("div", { class: "copick-ws" + (w.id === curWs ? " cur" : "") }, h("b", {}, w.name));
  // the list follows the search box WITHOUT a redraw (the cursor stays in the box)
  const list = h("div", { class: "copick-list" });
  let shown = [], hi = 0;
  const match = (c, q) => textHas(c.name + " " + (c.code || ""), q);
  const cos = tree.filter(x => x.c);
  const fill = () => {
    const q = ui.q.trim().toLowerCase();
    // a package whose NAME matches brings all its companies
    const wsHit = new Set(tree.filter(x => x.hd && q && String(x.hd.name).toLowerCase().includes(q)).map(x => x.hd.id));
    const ok = x => !q || match(x.c, q) || wsHit.has(x.ws);
    if (!q) shown = cos;
    else { const hit = new Set(cos.filter(ok).map(x => x.c.id));
      shown = cos.filter(x => hit.has(x.c.id) || (x.depth === 0 && cos.some(y => y.c.parent_id === x.c.id && hit.has(y.c.id)))); }
    hi = q ? Math.max(0, shown.findIndex(ok)) : -1;
    const els = [];
    shown.forEach((x, i) => {
      if (all && !flat && (i === 0 || shown[i - 1].ws !== x.ws)) { const w = (tree.find(t => t.hd && t.hd.id === x.ws) || {}).hd; if (w) els.push(head(w)); }   // headings, except for an agent
      const b = item(x); if (i === hi) b.classList.add("hi"); if (q && !ok(x)) b.classList.add("ctx"); els.push(b); });

    if (all && !flat) for (const t of tree) if (t.hd && !t.n && !q) els.push(head(t.hd), h("div", { class: "s copick-none" }, "No company given to you in this package."));
    list.replaceChildren(...(els.length ? els : [h("div", { class: "s", style: "padding:10px 8px" }, "No company matches “" + ui.q.trim() + "”.")]));
  };
  const mark = k => { const bs = [...list.querySelectorAll("button.pick")]; if (!bs.length) return; hi = Math.max(0, Math.min(bs.length - 1, (hi < 0 ? -1 : hi) + k));
    bs.forEach((b, i) => b.classList.toggle("hi", i === hi)); bs[hi].scrollIntoView({ block: "nearest" }); };
  const search = h("input", { class: "copick-q", type: "search", placeholder: "Search company (name or code)", "aria-label": "Search company", value: ui.q, autocomplete: "off",
    oninput: e => { ui.q = e.target.value; fill(); },
    onkeydown: e => {
      if (e.key === "ArrowDown") { e.preventDefault(); mark(1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); mark(-1); }
      else if (e.key === "Enter") { e.preventDefault(); const x = shown[hi < 0 ? 0 : hi]; if (x) { if (all && x.ws !== curWs) pickInWorkspace(x.ws, x.c); else chooseCompany(x.c); } }
      else if (e.key === "Escape" && ui.q) { e.preventDefault(); ui.q = ""; e.target.value = ""; fill(); } } });
  fill();
  if (cos.length > 1 && window.innerWidth > 760) setTimeout(() => { if (search.isConnected && !document.querySelector(".modal")) search.focus(); }, 0);
  return h("div", { class: "login" + (flat ? " copick-big" : ""), style: "max-width:520px;margin-top:6vh" },
    h("div", { class: "row", style: "align-items:center;gap:8px" }, h("h2", { class: "grow", style: "margin:0" }, "Select company")),
    myWsList().length > 1 && !all && h("div", { class: "s", style: "margin:4px 0 8px" }, all ? "" : "Package: " + state.ws.name + " · " + state.me.role + " (Package button to change)"),
    cos.length > 1 && h("div", { class: "copick-bar" }, search),
    h("div", { class: "card copick-card" }, cos.length === 0 && !all ? [h("div", { class: "s" }, canWrite(MASTERS.companies) ? "No companies have been created yet, or none is assigned to you." : "No company is assigned to you yet. Ask the administrator to give you companies (Users page)."),
        canWrite(MASTERS.companies) && h("button", { class: "btn", style: "margin-top:10px", onclick: () => { state.picking = false; state.page = "companies"; render(); } }, "Add companies")] : list),
    state.company && h("button", { class: "btn sec", onclick: () => { state.picking = false; render(); } }, "Back"),
    !all && h("div", { class: "s", style: "font-size:13px;color:var(--muted);margin-top:10px" }, "Branch companies keep their own cash / bank books and see reports. Loans, collections and customers are entered in Individual and Common companies; a branch gets its share of the common company's loans automatically."));
}

// ---------- account heads (which ledger account plays each fixed role) ----------
const HEADS = [
  ["cash", "Cash account", "Counter-account of every loan, collection and cash / bank book posting"],
  ["loan", "Loan account", "Loan entry: loan amount"],
  ["interest", "Interest account", "Loan entry: interest"],
  ["documents", "Document charges", "Loan entry: document charges"],
  ["collections", "Collections account", "Not used for loan collections any more: a collection is credited to the Loan account (the reverse of the loan)", true],
  ["mediator_commission", "Mediator commission", "Loan entry: mediator commission (when posting is switched on below)"],
  ["loan_writeoff", "Loan write-off", "The old DOS \"Pending loans A/c\". Loan reports > Loan detail > Write off: the loan's balance (Dr; the Loan account Cr)"],
  ["bad_recovered", "Bad debts recovered", "Income: a collection on a written-off loan, dated after the write-off (Cr, instead of the Loan account)"]];
const HEAD_LABEL = Object.fromEntries(HEADS.map(x => [x[0], x[1]]));
function headsPage() {
  const ui = (state.ui.heads ||= { data: null, error: "" });
  if (!ui.data && !ui.started) {
    ui.started = true;
    Promise.all([sb.from("ledger_accounts").select("id,name,code,nature,account_groups(name)").eq("active", true).order("name"),
                 sb.from("account_heads").select("*")]).then(([l, hd]) => {
      const er = l.error || hd.error; if (er) ui.error = niceError(er);
      ui.data = { ledgers: l.data || [], heads: hd.data || [] }; render(); });
  }
  const can = canWrite(MASTERS.companies);
  const setHead = async (key, ledgerId) => {
    const { error } = ledgerId ? await sb.from("account_heads").upsert({ head_key: key, ledger_id: ledgerId })
                               : await sb.from("account_heads").delete().eq("head_key", key);
    if (error) { ui.data = null; ui.started = false; toast(niceError(error)); return; }
    ui.data.heads = ui.data.heads.filter(x => x.head_key !== key).concat(ledgerId ? [{ head_key: key, ledger_id: ledgerId }] : []);
    toast("Saved");
  };
  // NEEDED HEADS (migration 154): every workspace gets a standard account for each (made when missing: a new workspace,
  // a new company, after an import); they can be changed to another account but not left "Not set"; the last two are optional
  const need = HEADS.filter(x => !x[3]);
  const unset = ui.data ? need.filter(([k]) => !ui.data.heads.some(x => x.head_key === k)).length : 0;
  return h("div", {}, h("h2", {}, "Posting Accounts Assignment"),
    h("div", { class: "s pg-desc" }, "One-time setup, common for all companies (branches too). Choose which account is used for each fixed purpose when a loan, collection or cash / bank book entry is saved."),
    ui.error && h("div", { class: "err" }, ui.error),
    ui.data && unset > 0 && h("div", { class: "warn" }, unset + " of " + need.length + " needed heads not set yet. They are made by themselves when a company is added or after an import; or choose an account here."),
    h("div", { class: "card heads-grid" }, !ui.data ? "Loading..." : HEADS.map(([k, label, used, opt], i) => {
      const cur = (ui.data.heads.find(x => x.head_key === k) || {}).ledger_id || "";
      const sel = picker.pickerField({ items: picker.ledgerItems(ui.data.ledgers), value: cur, placeholder: "Not set", title: "Choose the account for " + label, disabled: !can,
        clearLabel: opt || !cur ? "Not set" : undefined, onPick: id => setHead(k, id) });
      return h("div", { class: "item", style: "flex-wrap:wrap" },
        h("span", { class: "tag" }, String(i + 1)),
        h("div", { class: "grow", style: "min-width:150px" }, h("div", { class: "t" }, label), h("div", { class: "s" }, used)), h("div", { style: "width:min(100%,280px);flex:none" }, sel),
        k === "mediator_commission" && mediatorPosting());
    })));
}

// Mediator commission on loans: posted to the head (Dr Mediator commission / Cr Cash) or a note only; one choice per workspace (migration 032)
function mediatorPosting() {
  const on = !!(state.ws && state.ws.mediator_post), can = state.me.role === "admin";
  const pick = async v => {
    if (v === on) return;
    const { error } = await sb.rpc("set_mediator_posting", { p_post: v });
    if (error) return toast(niceError(error));
    state.ws.mediator_post = v; render(); toast(v ? "Mediator commission will be posted" : "Mediator commission is a note only");
  };
  return h("div", { style: "flex-basis:100%;display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:6px 0 2px 34px" },
    h("div", { class: "seg-g", role: "radiogroup", "aria-label": "Mediator commission on loans" },
      [[true, "Post to accounts"], [false, "Note only"]].map(([v, t]) => h("button", { class: on === v ? "on" : "", role: "radio", "aria-checked": String(on === v), disabled: !can, onclick: () => pick(v) }, t))),
    h("span", { class: "s" }, on ? "Saved loans post Mediator commission Dr / Cash Cr (paid separately; in a Common company's branches by the loan %)." : "The mediator name and amount are kept on the loan for information; nothing is posted."),
    !can && h("span", { class: "s" }, "(only the administrator can change this)"));
}

function soon(title) {
  return h("div", {}, h("h2", {}, title + " - " + state.company.code),
    h("div", { class: "card" }, h("div", { class: "t" }, "Coming in an upcoming step"),
      h("div", { class: "s" }, "You are working in " + state.company.name + (isBranch() ? " (branch)." : state.company.company_type === "COMMON" ? " (common company)." : state.company.business === "ACCOUNTS" ? " (accounts only)." : " (individual company)."))));
}

// people of the workspace you are in (the owner setting up a customer's workspace is not one of them)
const inWs = q => (state.ws && state.ws.id ? q.eq("workspace_id", state.ws.id) : q);
// ---------- users page (admin): approve people, give roles, choose which companies each may work in ----------
function usersPage() {
  const ui = (state.ui.users ||= { rows: null, comps: null, access: null, error: "" });
  if (!ui.rows && !ui.started) {
    ui.started = true;
    Promise.all([inWs(sb.from("app_users").select("*")).order("created_at"),
                 sb.from("companies").select("id,name,code,company_type,parent_id,order_no,active").order("name"),
                 sb.from("user_companies").select("*"),
                 sb.from("workspace_access_log").select("*").order("started_at", { ascending: false }).limit(30),
                 sb.rpc("ws_members")]).then(([u, c, a, g, m]) => {
      const er = u.error || c.error || a.error; if (er) ui.error = niceError(er);
      ui.members = m.error ? [] : m.data || [];   // logins from other workspaces (migration 088)
      ui.rows = (u.data || []).map(r => Object.assign(r, { id: r.user_id }));
      ui.comps = c.data || []; ui.access = a.data || []; ui.log = g.error ? [] : g.data || []; render(); });
  }
  const countFor = r => (ui.access || []).filter(x => x.user_id === r.user_id).length;
  const reload = () => { ui.rows = null; ui.started = false; render(); };
  // CLEAR LIST + ONE FORM (owner, 30/12/2026: "Completely review and make clear forms (like other master screen) with related
  // controls" -> "For users"): the list like every master (Name, Signs in with, Role, Companies, Print, Excel, Status); a
  // tap / Enter opens the person's form (userForm) where everything about the login is changed in one place
  const cols = [
    { label: "Name", main: true, v: r => r.name || logins.signInText(r) },
    { label: "Signs in with", v: r => logins.signInText(r) },
    { label: "Role", v: r => r.role },
    { label: "Companies", v: r => r.role === "admin" ? "All" : (n => n ? n + (n === 1 ? " company" : " companies") : "None yet")(countFor(r)) },
    { label: "Print", v: r => r.role === "admin" || r.can_print !== false ? "\u2713" : "\u2715", w: "60px" },
    { label: "Excel", v: r => r.role === "admin" || r.can_excel !== false ? "\u2713" : "\u2715", w: "60px" },
    { label: "Status", v: r => (r.active ? "Active" : "Switched off") + (r.must_change_pw ? " · own password not chosen yet" : "") }];
  const open = r => userForm(r, ui, reload);
  return h("div", {}, h("div", { class: "row", style: "align-items:center;gap:8px;flex-wrap:wrap" }, h("h2", { class: "grow", style: "margin:0" }, "Users"),
      adminWs().length ? h("button", { class: "btn sec", title: "A login of another workspace you administer also works here", onclick: () => addFromMyWs(ui, reload) }, "+ Add from my other workspaces") : null,
      h("button", { class: "btn", onclick: () => userForm(null, ui, reload) }, "+ New login")),
    h("div", { class: "s", style: "font-size:13px;color:var(--muted);margin:6px 0 10px" }, "One login for each person. Tap a person to change their name, sign-in, role, companies, Print / Excel or to switch the login off."),
    ui.error && h("div", { class: "err" }, ui.error),
    !ui.rows ? h("div", { class: "card s" }, "Loading...") : ui.rows.length === 0 ? h("div", { class: "card s" }, "No users in this workspace yet.")
      : masterGrid("users", cols, ui.rows, ui, r => h("button", { class: "mini", title: "Change " + logins.person(r), onclick: e => { e.stopPropagation(); open(r); } }, "\u270E Edit"),
          { title: "Users", onRow: open }),
    membersCard(ui, reload),
    h("div", { class: "s pg-desc" }, "admin: everything, all companies · manager: masters and entries · agent: collections and entries · viewer: read only. Everyone except the admin works only in the companies you assign."),
    ui.log && ui.log.length ? h("details", { class: "us-log" }, h("summary", {}, "Access record: visits, logins made, passwords reset (latest 30)"), accessRecord(ui.log)) : null);
}

// THE PERSON'S FORM (Users): New login (r null) or one login. Sections: Person · Sign-in (· First password) · Role ·
// Companies (ticks; not for an admin) · Allowed (Print, Excel; not for an admin) · Login (switched on). Save changes only
// what was changed, each with its own check in the database (login_set_name, login_change, app_users, set_user_companies);
// Reset password and ⇄ Workspaces are buttons in the title line. The same look as every master form (label on the left).
function userForm(r, ui, reload) {
  const isNew = !r, me = r && r.user_id === state.me.user_id;
  const box = h("div", { class: "modal mf-modal" }), close = () => box.remove();
  const fld = (label, inp, hint) => { const w = h("div", {}, h("label", {}, label), inp); if (hint) w.dataset.hint = hint; return w; };
  const name = h("input", { value: r ? r.name || "" : "", maxlength: 60, placeholder: "Person's name", autocomplete: "off" });
  const login = h("input", { value: r ? r.login_name || "" : "", maxlength: 30, placeholder: "e.g. ravi or ravi.k", autocapitalize: "off", autocomplete: "off", spellcheck: false });
  const mobile = h("input", { type: "tel", value: r ? r.mobile || "" : "", maxlength: 16, placeholder: "10-digit mobile", autocomplete: "off" });
  const pass = isNew ? h("input", { value: logins.newPassword(), autocomplete: "off", spellcheck: false }) : null;
  const role = h("select", { disabled: me }, ["admin", "manager", "agent", "viewer"].map(x => h("option", { value: x, selected: x === (r ? r.role : "agent") }, x)));
  const chk = (label, on, dis) => { const i = h("input", { type: "checkbox", style: "width:20px;height:20px", checked: on, disabled: !!dis }); return [i, h("label", { class: "chk" }, i, label)]; };
  const [pr, prW] = chk("Print allowed", !r || r.can_print !== false), [ex, exW] = chk("Excel allowed", !r || r.can_excel !== false);
  const [act, actW] = chk(me ? "Switched on (your own login stays on)" : "Login switched on (off = the person cannot sign in)", !r || r.active !== false, me);
  // companies: Common companies with their branches under them (each ticked on its own)
  const chosen = new Set(r ? (ui.access || []).filter(x => x.user_id === r.user_id).map(x => x.company_id) : []);
  const list = (ui.comps || []).filter(c => c.active), by = (a, b) => (a.order_no - b.order_no) || a.name.localeCompare(b.name);
  const mains = list.filter(c => c.company_type !== "BRANCH").sort(by), crows = [];
  for (const m of mains) { crows.push([m, 0]); list.filter(b => b.parent_id === m.id).sort(by).forEach(b => crows.push([b, 1])); }
  list.filter(b => b.company_type === "BRANCH" && !mains.some(m => m.id === b.parent_id)).forEach(b => crows.push([b, 1]));
  const boxes = {};
  const coList = h("div", { class: "us-cos" }, crows.length ? crows.map(([c, d]) => {
    const cb = h("input", { type: "checkbox", style: "width:20px;height:20px", checked: chosen.has(c.id) }); boxes[c.id] = cb;
    // a Common company is ticked ALONE (owner, 30/12/2026: "While ticking common company, it is ticking all branches. For
    // agent collection - we use only common company"): each branch is its own tick
    return h("label", { class: "us-co" + (d ? " br" : "") }, cb, h("span", { class: "grow" }, c.name), h("span", { class: "tag" }, c.code)); }) : h("div", { class: "s" }, "No companies yet."));
  const coAll = on => Object.values(boxes).forEach(b => { b.checked = on; });
  const coW = h("div", { class: "us-cow" }, h("label", {}, "Companies"), h("div", {}, coList,
    crows.length ? h("div", { class: "row", style: "gap:6px;margin-top:4px" }, h("button", { type: "button", class: "mini", onclick: () => coAll(true) }, "All"), h("button", { type: "button", class: "mini", onclick: () => coAll(false) }, "None")) : null));
  const sec = t => h("h3", { class: "fw-sec wide" }, t);
  const nonAdmin = [], vis = () => nonAdmin.forEach(x => { x.style.display = role.value === "admin" ? "none" : ""; });
  const sCo = sec("Companies this person works in"), sAl = sec("Allowed");
  const adminNote = h("div", { class: "s us-admin" }, "An admin works in every company and may print and export.");
  nonAdmin.push(sCo, coW, sAl, prW, exW);
  role.addEventListener("change", () => { vis(); adminNote.style.display = role.value === "admin" ? "" : "none"; });
  const baseDesc = isNew ? "No email needed: the person signs in with the user name OR the mobile number, and the password." : "Save keeps what you changed. The password stays the same.";
  const desc = h("div", { class: "fw-desc" }, baseDesc), say = t => desc.replaceChildren(t ? h("div", { class: "err" }, t) : baseDesc);
  const body = h("div", { class: "fw-body" },
    sec("Person"), fld("Name", name),
    sec("Signs in with"), fld("User name", login), fld("Mobile number", mobile),
    isNew && fld("First password", h("div", { class: "row", style: "gap:6px" }, h("div", { class: "grow" }, pass), h("button", { type: "button", class: "mini", title: "Make another password", onclick: () => { pass.value = logins.newPassword(); } }, "New"))),
    isNew && h("div", { class: "s us-note" }, "They choose their own password at the first sign-in."),
    sec("Role"), fld("Role", role), adminNote,
    sCo, coW, sAl, prW, exW,
    sec("Login"), actW);
  vis(); adminNote.style.display = role.value === "admin" ? "" : "none";
  const who = r ? logins.person(r) : "";
  const acts = r ? [!me && ["\uD83D\uDD11 Password", "Reset password: give a new password (the old one stops at once)", () => logins.resetPassword(r, () => { close(); reload(); })],
                    !me && adminWs().length && ["\u21C4", "Workspaces: let this login also work in your other workspaces", () => wsAccessPop(r)]].filter(Boolean) : [];
  const save = h("button", { class: "btn", onclick: async () => {
    say(""); const L = login.value.trim(), M = mobile.value.trim();
    if (!L && !M) return say("Give a user name or a mobile number (or both)."), login.focus();
    if (isNew && pass.value.length < 8) return say("The password must have at least 8 characters.");
    const ids = Object.keys(boxes).filter(id => boxes[id].checked);
    save.disabled = true;
    try {
      let uid = r && r.user_id;
      if (isNew) {
        const d = await logins.createLogin({ workspace_id: state.ws && state.ws.id, name: name.value.trim(), login_name: L, mobile: M, role: role.value, password: pass.value });
        uid = d && d.user_id;
      } else {
        if (name.value.trim() !== (r.name || "")) { const { error } = await sb.rpc("login_set_name", { p_user: uid, p_name: name.value }); if (error) throw error; }
        if (L.toLowerCase() !== (r.login_name || "") || M !== (r.mobile || "")) { const { error } = await sb.rpc("login_change", { p_user: uid, p_login: L, p_mobile: M }); if (error) throw error; }
      }
      if (uid) {
        const patch = {};
        if (!isNew && role.value !== r.role) patch.role = role.value;
        if (role.value !== "admin") { if (pr.checked !== (!r || r.can_print !== false)) patch.can_print = pr.checked; if (ex.checked !== (!r || r.can_excel !== false)) patch.can_excel = ex.checked; }
        if (!me && act.checked !== (!r || r.active !== false)) patch.active = act.checked;
        if (Object.keys(patch).length) { const { error } = await sb.from("app_users").update(patch).eq("user_id", uid); if (error) throw error; }
        if (role.value !== "admin" && (isNew ? ids.length : (ids.length !== chosen.size || ids.some(x => !chosen.has(x))))) {
          const { error } = await sb.rpc("set_user_companies", { p_user: uid, p_companies: ids }); if (error) throw error; }
      }
      close();
      if (isNew) { const lines = []; if (L) lines.push(["User name", L.toLowerCase()]); if (M) lines.push(["Mobile", M]); lines.push(["Password", pass.value]);
        logins.handOut("Login made" + (name.value.trim() ? " for " + name.value.trim() : ""), lines, reload); }
      else { toast("Saved: " + (name.value.trim() || who)); reload(); }
    } catch (err) { save.disabled = false; say(err.message ? (err.code ? niceError(err) : err.message) : String(err)); if (isNew && !r) { /* a login made but a later step failed: list again */ } }
  } }, isNew ? "Make login" : "Save");
  const sheet = h("div", { class: "sheet fwide fw-vert us-form" },
    h("div", { class: "fw-head" }, h("h2", {}, isNew ? "New login" : "Edit user · " + who), h("span", { class: "grow" }),
      acts.map(([t, tip, fn]) => h("button", { class: "mini", title: tip, onclick: fn }, t)),
      h("button", { class: "mini", title: "Close (Esc)", onclick: close }, "\u2715")),
    body, h("div", { class: "fw-foot" }, desc, h("button", { class: "btn sec", onclick: close }, "Cancel"), save));
  // Enter = the next box (the last one: Save), Esc = close
  const order = () => [...body.querySelectorAll("input:not([type=checkbox]),select")].filter(x => x.offsetParent && !x.disabled);
  body.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.matches("input:not([type=checkbox]),select")) { e.preventDefault();
    const o = order(), i = o.indexOf(e.target); if (i >= 0 && i < o.length - 1) o[i + 1].focus(); else save.focus(); } });
  box.addEventListener("keydown", e => { if (e.key === "Escape") { e.preventDefault(); close(); } });
  box.addEventListener("click", e => { if (e.target === box) close(); });
  box.append(sheet); document.body.append(box); setTimeout(() => (isNew ? name : name).focus(), 0);
}

// WORKSPACE ADMIN SHARES HIS PEOPLE (owner: "workspace admin: 1. create user and 2. grant him access to the workspaces he is
// admin of"; migration 138): the OTHER workspaces where the signed-in person is an administrator (my_workspace().list)
const adminWs = () => myWsList().filter(w => w.role === "admin" && !(state.ws && w.id === state.ws.id));

// one login of this workspace: each other workspace I administer, with his role there or "No access" (a change saves at once)
async function wsAccessPop(r) {
  const { data, error } = await sb.rpc("admin_user_ws", { p_user: r.user_id });
  if (error) return toast(niceError(error));
  const box = h("div", { class: "modal" }), close = () => box.remove(), who = r.name || logins.signInText(r);
  // COMPANY TICKS UNDER EACH WORKSPACE (owner, 30/12/2026: "how to grant access to company in other workspaces ?" -> "Build
  // Workspace ticks"; migration 189): a role other than admin shows that workspace's companies as ticks (each its own; an
  // agent usually needs only the Common company) and a Save; no switching to the other workspace
  const rows = (data || []).map(w => {
    const sel = h("select", { style: "width:150px" }, [["", "No access"], ["admin", "admin"], ["manager", "manager"], ["agent", "agent"], ["viewer", "viewer"]]
      .map(([v, t]) => h("option", { value: v, selected: (w.role || "") === v }, t)));
    const coBox = h("div", { class: "wsa-cos" });
    const drawCos = async () => {
      coBox.replaceChildren();
      if (!w.role) return;
      if (w.role === "admin") { coBox.append(h("div", { class: "s" }, "An admin works in every company of " + w.workspace + ".")); return; }
      coBox.append(h("div", { class: "s" }, "Loading companies…"));
      const { data: cs, error: e2 } = await sb.rpc("admin_ws_user_companies", { p_user: r.user_id, p_ws: w.workspace_id });
      if (e2) { coBox.replaceChildren(h("div", { class: "err" }, niceError(e2))); return; }
      const list = cs || [], by = (a, b) => (a.order_no - b.order_no) || String(a.name).localeCompare(String(b.name));
      const mains = list.filter(c => c.company_type !== "BRANCH").sort(by), ord = [];
      for (const m of mains) { ord.push([m, 0]); list.filter(b => b.parent_id === m.id).sort(by).forEach(b => ord.push([b, 1])); }
      list.filter(b => b.company_type === "BRANCH" && !mains.some(m => m.id === b.parent_id)).forEach(b => ord.push([b, 1]));
      const boxes = {};
      const saveB = h("button", { class: "btn", style: "height:34px", onclick: async () => {
        saveB.disabled = true;
        const ids = Object.keys(boxes).filter(id => boxes[id].checked);
        const { data: n, error: e3 } = await sb.rpc("admin_set_ws_user_companies", { p_user: r.user_id, p_ws: w.workspace_id, p_companies: ids });
        saveB.disabled = false;
        if (e3) return toast(niceError(e3));
        toast(who + ": " + n + (n === 1 ? " company" : " companies") + " in " + w.workspace); } }, "Save companies");
      coBox.replaceChildren(
        h("div", { class: "s", style: "margin-bottom:4px" }, "Companies in " + w.workspace + " (each ticked on its own):"),
        ord.length ? h("div", { class: "us-cos" }, ord.map(([c, d]) => { const cb = h("input", { type: "checkbox", style: "width:20px;height:20px", checked: !!c.ticked }); boxes[c.id] = cb;
          return h("label", { class: "us-co" + (d ? " br" : "") }, cb, h("span", { class: "grow" }, c.name), h("span", { class: "tag" }, c.code)); })) : h("div", { class: "s" }, "No companies there yet."),
        ord.length ? h("div", { class: "row", style: "justify-content:flex-end;margin-top:6px" }, saveB) : null);
    };
    sel.addEventListener("change", async () => {
      const { error } = await sb.rpc("admin_set_access", { p_user: r.user_id, p_ws: w.workspace_id, p_role: sel.value || null });
      if (error) { sel.value = w.role || ""; return toast(niceError(error)); }
      w.role = sel.value || null; toast(sel.value ? who + " can work in " + w.workspace + " as " + sel.value : who + " taken out of " + w.workspace);
      drawCos();
    });
    drawCos();
    return h("div", { class: "wsa-item" }, h("div", { class: "item" }, h("div", { class: "grow t" }, w.workspace), sel), coBox);
  });
  box.append(h("div", { class: "sheet", style: "max-width:480px" }, h("h2", {}, "Workspaces · " + who),
    h("div", { class: "s", style: "margin:-4px 0 8px" }, "Your other workspaces where you are the administrator. " + who + " keeps one login and password and switches (\u21C4) between them. A role is saved at once; tick the companies under it, then Save companies. Each change is recorded in that workspace."),
    h("div", { class: "card" }, rows.length ? rows : h("div", { class: "s" }, "You administer no other workspace.")),
    h("div", { class: "row", style: "margin-top:12px;justify-content:flex-end" }, h("button", { class: "btn sec", onclick: close }, "Close"))));
  box.addEventListener("click", e => { if (e.target === box) close(); });
  document.body.append(box); const f = box.querySelector("select"); if (f) f.focus();
}

// this workspace: bring in a login of another workspace I administer, with a role here
async function addFromMyWs(ui, reload) {
  const wss = adminWs(), here = new Set([...(ui.rows || []), ...(ui.members || [])].map(x => x.user_id));
  const res = await Promise.all(wss.map(w => sb.rpc("admin_ws_logins", { p_ws: w.id }).then(x => ({ w, rows: (x.data || []).filter(u => !here.has(u.user_id)) }))));
  const groups = res.filter(g => g.rows.length);
  if (!groups.length) return toast("Everyone of your other workspaces already works here.");
  const box = h("div", { class: "modal" }), close = () => box.remove(), msg = h("div");
  const userSel = h("select", { size: "8", style: "height:auto;min-height:180px" }, groups.map(g => h("optgroup", { label: g.w.name },
    g.rows.map(u => h("option", { value: u.user_id }, (u.name || logins.signInText(u)) + " · " + (logins.signInText(u) || "") + " · " + u.role + (u.active ? "" : " · switched off"))))));
  userSel.selectedIndex = 0;
  const roleSel = h("select", {}, ["admin", "manager", "agent", "viewer"].map(x => h("option", { value: x, selected: x === "manager" }, x)));
  const save = async () => {
    if (!userSel.value) { msg.replaceChildren(h("div", { class: "err" }, "Choose the login")); return userSel.focus(); }
    const { error } = await sb.rpc("admin_set_access", { p_user: userSel.value, p_ws: state.ws.id, p_role: roleSel.value });
    if (error) return msg.replaceChildren(h("div", { class: "err" }, niceError(error)));
    close(); toast("Added to " + state.ws.name); reload();
  };
  userSel.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); roleSel.focus(); } });
  roleSel.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); save(); } });
  box.append(h("div", { class: "sheet", style: "max-width:520px" }, h("h2", {}, "Add from my other workspaces"),
    h("div", { class: "s", style: "margin:-4px 0 8px" }, "People of the other workspaces you administer. They keep their own login and password and switch (\u21C4) to " + state.ws.name + "."),
    h("label", {}, "Login"), userSel, h("label", {}, "Role in " + state.ws.name), roleSel, msg,
    h("div", { class: "row", style: "margin-top:14px;justify-content:flex-end;gap:8px" }, h("button", { class: "btn sec", onclick: close }, "Cancel"), h("button", { class: "btn", onclick: save }, "Add"))));
  box.addEventListener("click", e => { if (e.target === box) close(); });
  document.body.append(box); setTimeout(() => userSel.focus(), 0);
}

// Users: people who sign in with a login of ANOTHER workspace and also work here (the owner added them; migration 088).
// Here: their role in this workspace, their companies, switch off / on. Their sign-in and password belong to their own workspace.
function membersCard(ui, reload) {
  const list = ui.members || [];
  if (!list.length) return null;
  const set = async (r, role, active) => {
    const { error } = await sb.rpc("set_ws_member", { p_user: r.user_id, p_role: role, p_active: active });
    if (error) return toast(niceError(error));
    r.role = role; r.active = active; render();
  };
  return h("div", {}, h("h3", { style: "margin:18px 0 6px" }, "From other workspaces"),
    h("div", { class: "s", style: "font-size:13px;color:var(--muted);margin-bottom:6px" }, "They sign in with their own login and switch to this workspace (⇄). Their user name and password are looked after in their own workspace."),
    h("div", { class: "card" }, list.map(r => {
      const n = (ui.access || []).filter(x => x.user_id === r.user_id).length;
      return h("div", { class: "item", style: "flex-wrap:wrap" },
        h("div", { class: "grow", style: "min-width:200px" }, h("div", { class: "t" }, r.name || logins.signInText(r), " ", h("span", { class: "tag" }, "⇄ other workspace")),
          h("div", { class: "s" }, (r.name && logins.signInText(r) ? logins.signInText(r) + " · " : "") + (r.active && r.login_active ? "Active" : !r.login_active ? "Login switched off in its own workspace" : "Switched off here")),
          r.role === "admin" ? h("div", { class: "s" }, "All companies") :
          h("div", { class: "s", style: n === 0 && r.active ? "color:var(--warn)" : "" }, n === 0 ? "No companies assigned" : n + (n === 1 ? " company" : " companies"))),
        h("select", { style: "width:120px", disabled: r.user_id === state.me.user_id, onchange: e => set(r, e.target.value, r.active) },
          ["admin", "manager", "agent", "viewer"].map(x => h("option", { value: x, selected: x === r.role }, x))),
        r.role !== "admin" && h("button", { class: "btn sec", style: "width:130px", onclick: () => openUserCompanies(r, ui) }, "Companies"),
        h("button", { class: r.active ? "btn sec" : "btn", style: "width:110px", disabled: r.user_id === state.me.user_id, onclick: () => set(r, r.role, !r.active) }, r.active ? "Switch off" : "Switch on"));
    })));
}

// Users: every visit by the service owner (setting up / support), every login made and password reset (migrations 028, 030)
function accessRecord(log) {
  if (!log || !log.length) return null;
  const dt = s => { const d = new Date(s); return d.toLocaleDateString("en-GB") + " " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); };
  const what = r => r.kind === "setup" ? "Visit by the service owner (setting up)" + (r.ended_at ? " until " + dt(r.ended_at) : " · still inside")
    : r.kind === "support" ? "Support visit" + (r.ended_at ? " until " + dt(r.ended_at) : " · still inside") : r.note || r.kind;
  return h("div", {}, h("h3", { style: "margin:18px 0 6px" }, "Access record"),
    h("div", { class: "s", style: "font-size:13px;color:var(--muted);margin-bottom:6px" }, "Visits by the service owner, logins made and passwords reset in this workspace (latest 30)."),
    h("div", { class: "card" }, log.map(r => h("div", { class: "item" },
      h("div", { class: "grow" }, h("div", { class: "t", style: "font-size:15px" }, what(r)), h("div", { class: "s" }, dt(r.started_at) + (r.email ? (/@login\.invalid$/.test(r.email) ? " · by your administrator" : " · by " + r.email) : "")))))));
}

function openUserCompanies(user, ui) {
  const chosen = new Set((ui.access || []).filter(x => x.user_id === user.user_id).map(x => x.company_id));
  const list = (ui.comps || []).filter(c => c.active);
  const by = (a, b) => (a.order_no - b.order_no) || a.name.localeCompare(b.name);
  const mains = list.filter(c => c.company_type !== "BRANCH").sort(by);
  const rows = [];
  for (const m of mains) { rows.push([m, 0]); list.filter(b => b.parent_id === m.id).sort(by).forEach(b => rows.push([b, 1])); }
  list.filter(b => b.company_type === "BRANCH" && !mains.some(m => m.id === b.parent_id)).forEach(b => rows.push([b, 1]));
  const box = h("div", { class: "modal" });
  const close = () => box.remove();
  const boxes = {};
  const msg = h("div");
  const body = h("div", { class: "sheet" }, h("h2", {}, "Companies for " + logins.person(user)),
    h("div", { class: "s", style: "margin:-6px 0 8px;font-size:13px;color:var(--muted)" }, "Tick each company the person works in: a Common company and each of its branches are ticked on their own (an agent usually needs only the Common company)."),
    h("div", { class: "row", style: "margin-bottom:6px" },
      h("button", { class: "btn sec", style: "height:36px", onclick: () => Object.values(boxes).forEach(b => b.checked = true) }, "Select all"),
      h("button", { class: "btn sec", style: "height:36px", onclick: () => Object.values(boxes).forEach(b => b.checked = false) }, "Select none")));
  if (rows.length === 0) body.append(h("div", { class: "s" }, "No companies yet."));
  for (const [c, depth] of rows) {
    const cb = h("input", { type: "checkbox", style: "width:22px;height:22px", checked: chosen.has(c.id) });
    boxes[c.id] = cb;
    body.append(h("label", { class: "item", style: "margin:0;color:var(--ink);font-size:16px;padding-left:" + (depth ? 26 : 4) + "px" }, cb,
      h("span", { class: "grow" }, (depth ? ">> " : "") + c.name), h("span", { class: "tag" }, c.code)));
  }
  const save = h("button", { class: "btn", onclick: async () => {
    save.disabled = true;
    const ids = Object.keys(boxes).filter(id => boxes[id].checked);
    const { error } = await sb.rpc("set_user_companies", { p_user: user.user_id, p_companies: ids });
    if (error) { save.disabled = false; msg.replaceChildren(h("div", { class: "err" }, niceError(error))); return; }
    ui.access = (ui.access || []).filter(x => x.user_id !== user.user_id).concat(ids.map(id => ({ user_id: user.user_id, company_id: id })));
    close(); render(); toast("Companies saved");
  } }, "Save");
  body.append(msg, h("div", { class: "row", style: "margin-top:16px;justify-content:flex-end" }, h("button", { class: "btn sec", onclick: close }, "Cancel"), save));
  box.append(body);
  box.addEventListener("click", e => { if (e.target === box) close(); });
  document.body.append(box);
}

// who may work in one company (administrator): the same setting as Users > Companies, seen from the company side
async function openCompanyUsers(c) {
  const [u, a] = await Promise.all([inWs(sb.from("app_users").select("user_id,email,name,login_name,mobile,role,active")).order("email"),
                                    sb.from("user_companies").select("user_id").eq("company_id", c.id)]);
  if (u.error || a.error) return toast(niceError(u.error || a.error));
  const chosen = new Set((a.data || []).map(x => x.user_id));
  const people = (u.data || []).filter(x => x.role !== "admin" && x.active);
  const box = h("div", { class: "modal" }), close = () => box.remove(), boxes = {}, msg = h("div");
  const body = h("div", { class: "sheet" }, h("h2", {}, "Who can use " + c.name),
    h("div", { class: "s", style: "margin:-6px 0 8px;font-size:13px;color:var(--muted)" }, "Administrators can use every company. Tick the other people who may work in this company."));
  if (people.length === 0) body.append(h("div", { class: "s" }, "No other active users yet. Approve people on the Users page first."));
  for (const p of people) {
    const cb = h("input", { type: "checkbox", style: "width:22px;height:22px", checked: chosen.has(p.user_id) });
    boxes[p.user_id] = cb;
    body.append(h("label", { class: "item", style: "margin:0;color:var(--ink);font-size:16px" }, cb, h("span", { class: "grow" }, logins.person(p)), h("span", { class: "tag" }, p.role)));
  }
  const save = h("button", { class: "btn", disabled: people.length === 0, onclick: async () => {
    save.disabled = true;
    const { error } = await sb.rpc("set_company_users", { p_company: c.id, p_users: Object.keys(boxes).filter(id => boxes[id].checked) });
    if (error) { save.disabled = false; msg.replaceChildren(h("div", { class: "err" }, niceError(error))); return; }
    close(); toast("Saved");
  } }, "Save");
  body.append(msg, h("div", { class: "row", style: "margin-top:16px;justify-content:flex-end" }, h("button", { class: "btn sec", onclick: close }, "Cancel"), save));
  box.append(body); box.addEventListener("click", e => { if (e.target === box) close(); });
  document.body.append(box);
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
    h("div", { class: "card" }, !ui.rows ? "Loading..." : ui.comps.length === 0 ? h("div", {}, h("div", { class: "t" }, "No companies yet"), h("div", { class: "s" }, "The lock is set per company. Add a company first (Companies page), then come back here.")) : ui.comps.map(c => {
      const cur = (ui.rows.find(x => x.company_id === c.id) || {}).locked_upto || "";
      const inp = dateField(h, { key: "lock-" + c.id, value: cur, empty: true, disabled: !isAdmin, label: "Lock date" });
      return h("div", { class: "item lk-item" }, h("div", { class: "grow t" }, c.name), inp,
        isAdmin && h("button", { class: "btn", onclick: () => (!cur && !inp.value ? toast("Choose the lock date first") : setLock(c.id, inp.value || null)), title: cur ? "Save the date (an empty date removes the lock)" : "Lock up to this date" }, cur ? "Save lock" : "Set lock"));   // (was "Remove lock" when none was set)
    })));
}

// ---------- login ----------
// sign in with a user name, a mobile number or an email (migration 030 login_lookup finds the account);
// logins are made by the owner or the workspace administrator (Users), there is no sign-up here
function loginPage() {
  const msg = h("div");
  const who = h("input", { autocomplete: "username", autocapitalize: "off", spellcheck: false, placeholder: "User name or mobile number" });
  const pass = h("input", { type: "password", autocomplete: "current-password", placeholder: "Password" });
  const go = async e => {
    msg.replaceChildren();
    if (!who.value.trim() || !pass.value) return msg.replaceChildren(h("div", { class: "err" }, "Enter your user name (or mobile number) and password."));
    const btn = e && e.target && e.target.tagName === "BUTTON" ? e.target : null; if (btn) btn.disabled = true;
    const l = await sb.rpc("login_lookup", { p_login: who.value.trim() });
    const email = l.error ? who.value.trim() : l.data;
    const { error } = await sb.auth.signInWithPassword({ email, password: pass.value });
    if (btn) btn.disabled = false;
    if (error) return msg.replaceChildren(h("div", { class: "err" }, /invalid login|invalid_credentials/i.test(error.message) ? "The user name / mobile number or the password is wrong." : niceError(error)));
  };
  [who, pass].forEach(i => i.addEventListener("keydown", e => { if (e.key === "Enter") go(); }));
  return h("div", { class: "login" },
    h("h2", { class: "login-brand" }, h("img", { src: "icon.svg", alt: "", width: 40, height: 40 }), "FINyx Books"),
    h("div", { class: "card" },
      h("label", {}, "User name or mobile number"), who, h("label", {}, "Password"), pwBox(h, pass), msg,
      h("div", { class: "row", style: "margin-top:14px" },
        h("button", { class: "btn grow", onclick: go }, "Sign in"))),
    h("div", { class: "s", style: "font-size:13px;color:var(--muted)" }, "No login yet, or forgot the password? Ask your administrator."),
    h("div", { class: "s app-ver" }, "Version " + VERSION));
}

// ---------- shell ----------
const PAGES = [
  { id: "dashboard", label: "Dashboard", group: "Work", needsCompany: true, view: () => dashboardPage() },
  // the Balance Sheet / Working Capital / Profit & Loss of the Dashboard as a screen of its own (standard: Under Dev)
  { id: "statements", hide: true, label: "Statements", group: "Work", needsCompany: true, view: () => dashboardPage("fin") },
  // VOUCHERS AND BANK VOUCHER (owner: "Cash Book => change to Vouchers; Bank Book will be separated and renamed Bank Voucher"):
  // one screen (voucher.js), two menu items: Vouchers = the Cash book, Bank Voucher = the bank books (rail.js "v:bank")
  { id: "vouchers", label: "Vouchers", group: "Work", needsCompany: true, view: voucherPage },
  { id: "vouchers_dos", hide: true, label: "Cash / Bank book (table - test)", group: "Work", needsCompany: true, view: voucherDosPage },
  { id: "opening", hide: true, label: "Opening balances", group: "Work", needsCompany: true, roles: ["admin", "manager"], view: opening.page },
  { id: "journals", hide: true, label: "Journals", group: "Work", needsCompany: true, roles: ["admin", "manager"], view: journalPage },
  { id: "loans", hide: true, label: "Loans", group: "Work", needsCompany: true, feature: "main", view: loansPage },
  { id: "collections", hide: true, label: "Collections", group: "Work", needsCompany: true, feature: "main", view: collectionsPage },
  { id: "agentcoll", hide: true, label: "My collections", group: "Work", needsCompany: true, feature: "main", roles: ["admin", "manager", "agent"], view: () => agentColl.myPage() },
  { id: "agenthist", menu: false, label: "My collections report", group: "Work", needsCompany: true, feature: "main", roles: ["admin", "manager", "agent"], view: () => agentColl.histPage() },
  { id: "agentloan", menu: false, label: "Loan details", group: "Work", needsCompany: true, feature: "main", roles: ["admin", "manager", "agent"], view: () => agentColl.loanPage() },
  { id: "agentapprove", hide: true, label: "Approve collections", group: "Work", needsCompany: true, feature: "main", roles: ["admin", "manager"], view: () => agentColl.approvePage() },
  { id: "loanrep", hide: true, label: "Loan reports", group: "Work", needsCompany: true, feature: "loanrep", view: loanReportsPage },
  { id: "bankimport", hide: true, label: "Bank import", group: "Work", needsCompany: true, roles: ["admin", "manager", "agent"], view: bankImportPage },
  { id: "stmtan", hide: true, label: "Statement Analyser", group: "Work", needsCompany: true, view: stmtAnalyserPage },
  { id: "ledgeredit", hide: true, label: "Reconciliation", group: "Work", needsCompany: true, roles: ["admin", "manager", "agent"], view: ledgerEditPage },
  { id: "reports", label: "Reports", group: "Work", needsCompany: true, view: reportsPage },
  // the signed-in person's own latest money entries with a link to each (migration 080); standard: a Dashboard tab
  { id: "recent", hide: true, label: "Recent entries", group: "Work", needsCompany: true, view: () => recentPage() },
  // LOAN DUES RECONCILIATION (owner; migration 130, web/duesrecon.js): live loans with dues in the next 1 / 2 / 3 months, open a
  // loan to change its due dates, Desc and Pr.Name (nothing is posted)
  { id: "duesrec", hide: true, label: "Dues reconciliation", group: "Work", needsCompany: true, feature: "main", roles: ["admin", "manager", "agent"], view: () => duesReconPage() },
  // DUES LIST MASTER (owner; migration 134, web/dueslist.js): the week's dues to collect, old dues added by hand, agreed
  // reschedules, Cheque collected / Not collected; viewers read it
  { id: "dueslist", hide: true, label: "Dues list (backup)", group: "Work", needsCompany: true, feature: "main", view: () => duesListPage() },
  // NPA & WRITE-OFF (owner, 28/12/2026; migration 168, web/npawo.js): tick loans, Mark NPA / Back to Live / Write off (NPA only)
  // THIS WEEK (owner, 28/12/2026; migration 172, web/thisweek.js): five plain questions for the weekly check, all loan companies
  { id: "thisweek", hide: true, label: "This week", group: "Work", needsCompany: true, roles: ["admin", "manager"], view: () => thisWeekPage() },
  { id: "npawo", hide: true, label: "NPA & Write-off", group: "Work", needsCompany: true, feature: "main", roles: ["admin", "manager"], view: () => npaWoPage() },
  // NO MASTERS MENU (owner: "Masters -> completely remove; wherever I want to add, I use the related search box -> Add new"): new rows
  // come from the "+ Add new" button of each search list; the full lists stay under Settings for changes; Account groups is not
  // in the menu at all (menu: false): A/C Master has an "Account groups ›" button
  { id: "parties", hide: true, label: "Customers", group: "Settings", needsCompany: true, feature: "main", view: () => masterPage("parties") },
  { id: "lines", hide: true, label: "Line Master", group: "Settings", feature: "main", view: () => masterPage("lines") },   // loan companies only (owner: "Line Master is not required for company accounts only")
  { id: "groups", hide: true, menu: false, label: "Account groups", group: "Settings", view: () => masterPage("groups") },
  { id: "coa", label: "Chart of accounts", group: "Settings", view: () => coaPage() },
  { id: "ledgers", label: "A/C Master", group: "Settings", view: () => masterPage("ledgers") },
  { id: "companies", label: "Companies", group: "Settings", view: companiesPage },
  { id: "heads", label: "Posting Accounts Assignment", group: "Settings", view: headsPage },
  { id: "standing", hide: true, label: "Standing entries", group: "Settings", needsCompany: true, view: () => masterPage("standing") },
  { id: "chart", hide: true, menu: false, label: "Account chart", group: "Settings", view: () => masterPage("chart") },
  { id: "prefs", label: "App settings", group: "Settings", view: () => settingsPage(h, render, calAccountField(), bankBooks.row(), closeSettings) },
  { id: "lock", hide: true, label: "Period lock", group: "Settings", view: lockPage },
  { id: "users", label: "Users", group: "Settings", roles: ["admin"], view: usersPage },
  { id: "activity", label: "Activity log", group: "Settings", roles: ["admin", "manager"], view: () => activityPage() },
  { id: "backup", label: "Backup", group: "Settings", roles: ["admin"], view: () => backup.page() },
  { id: "import", hide: true, label: "Import (old DOS)", group: "Settings", roles: ["admin"], view: importPage },
  { id: "workspaces", label: "Workspaces", group: "Settings", owner: true, view: () => workspaces.page() },
  { id: "layout", label: "Menu & Dashboard", group: "Settings", owner: true, view: () => layout.page() },
  { id: "devset", label: "Developer settings", group: "Settings", owner: true, view: () => devset.page() },
];
// HOME (owner: "a Home button - it should close all active windows / refresh / go home"; ⌂ in the top bar, Alt+H): screens with
// unsaved changes are named first (Keep working / Close without saving); then every open sheet, form and screen state is
// dropped, the lists are read again and the Dashboard opens with fresh figures. A running import is never cut off.
// the screens with changes not saved yet (Home and Update ask first)
function unsavedList() {
  const u = state.ui, open = [];
  if (u.voucher && u.voucher.dirty) open.push("Cash / Bank book");
  if (u.collections && u.collections.dirty) open.push("Collections");
  if (settingsDirty()) open.push("Settings (changes not applied)");
  if (u.loans && u.loans.mode === "form" && u.loans.form && u.loans.form.dirty) open.push("Loan");
  return open;
}
const importBusy = () => { const u = state.ui; return !!(u.import && (u.import.busy || (u.import.loans && u.import.loans.busy))); };
// NEW VERSION (owner: "users must refresh so the latest build reaches them; some button to cleanly do that"): the app asks the
// server for a new version every 5 minutes and whenever the window comes back to the front (service worker update; sw.js V is
// bumped with every change). When one is in, "⟳ Update" shows in the top bar and in each screen's own bar. Update (also in the
// Aa box, any time): asks first if something is not saved, clears the stored app files and reloads with the newest build.
let updateReady = false;
async function updateApp() {
  if (importBusy()) { toast("The import is still running. Update when it has finished."); return; }
  const open = unsavedList();
  if (open.length) {
    const a = await askLeave({ title: "Update the app?", text: "Not saved yet: " + open.join(", ") + ". Save first, then Update. Updating now closes " + (open.length > 1 ? "them" : "it") + " without saving.", canSave: false });
    if (a !== "discard") return;
  }
  toast("Updating to the latest version…");
  try {
    const r = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (r) await r.update().catch(() => {});
    if (window.caches) { const ks = await caches.keys(); await Promise.all(ks.filter(k => !k.startsWith("xlit-")).map(k => caches.delete(k))); }
  } catch (e) { /* reload anyway */ }
  location.reload();
}
window.updateApp = updateApp;
window.updateBtn = () => updateBtn();
const updateBtn = () => updateReady && h("button", { class: "btn upd-btn", title: "A new version of the app is ready: reload it now (asks first if something is not saved)", onclick: updateApp }, "⟳ Update");
function watchUpdates() {
  if (!("serviceWorker" in navigator) || !location.protocol.startsWith("http")) return;
  let ctl = navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {   // a new version took over (the first install is not an update)
    if (ctl && !updateReady) { updateReady = true; render(); }
    ctl = navigator.serviceWorker.controller; });
  const check = () => navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => {});
  setInterval(check, 5 * 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
}
async function goHome() {
  rail.closeTop();
  staleCustCounts();   // fresh loan counts in the customer pop-ups (read again in the background)
  const open = unsavedList();
  if (importBusy()) { toast("The import is still running. Go Home when it has finished."); return; }
  if (open.length) {
    const a = await askLeave({ title: "Go Home?", text: "Not saved yet: " + open.join(", ") + ". Going Home closes " + (open.length > 1 ? "them" : "it") + " without saving.", canSave: false });
    if (a !== "discard") return;
  }
  document.querySelectorAll(".modal").forEach(m => m.remove());
  Object.keys(cache).forEach(k => delete cache[k]); dropSettingsDrafts();
  state.ui = keptUi(state.ui); state.bookBack = null; state.display = false; state.picking = false; state.prevPage = null; state.toast = null;
  state.page = "dashboard"; render();
  try { await loadCompanies(); } catch (e) { /* the Dashboard is open; the lists load again on the next screen */ }
  render();
}
leaveNav.home = goHome;
// NEW… (Alt+N, owner: "most of the time the user opens a screen to enter something new"): a small menu, each choice opens ready
// to type: New loan · Cash entry · Bank entry · Collection (today) · Customer (the customer form). Letters or arrows + Enter.
const isoTodayL = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const pageOk = id => { const p = PAGES.find(x => x.id === id); return !!p && pageAllowed(p); };
// open a new Cash / Bank book entry for today, and today's Collections sheet (the New… menu, the phone Dashboard)
function newBook(mode) { const isoToday = isoTodayL; const v = state.ui.voucher;
    if (v && v.dirty && !confirm("The Cash / Bank book has changes that are not saved. Leave them and open a new entry?")) return;
    state.bookBack = null;
    if (v) Object.assign(v, { date: isoToday(), mode, key: "", dirty: false, menu: null, pendingAdd: null, standing: null }); else state.pendingVoucher = { date: isoToday(), mode };
    state.page = "vouchers"; render();
    if (mode === "BANK") setTimeout(() => { const b = document.querySelector(".vb-books .pickfld"); if (b) b.click(); }, 400); }
function newCollToday() { const c = state.ui.collections;
  if (c && c.dirty && !confirm("Collections has changes that are not saved. Leave them?")) return;
  if (c) Object.assign(c, { date: isoTodayL(), menu: null, dirty: false, key: "" }); else state.collDate = isoTodayL();
  state.page = "collections"; render(); }
// PHONE DASHBOARD quick buttons (phonedash.js): Vouchers · Posting · Temporary entries · Dues list, the same screens as New…
function phoneQuick() {
  const a = alertInfo();
  return [pageOk("vouchers") && { icon: "\u20B9", label: "Vouchers", go: () => newBook("CASH") },
    pageOk("collections") && { icon: "1", label: "Posting", go: newCollToday },
    pageOk("agentcoll") && { icon: "2", label: "Temp entry", badge: a && a.n ? String(a.n) : "", go: () => { state.page = "agentcoll"; render(); } },
    false && pageOk("dueslist") && { icon: "\u2630", label: "Dues list", go: () => { state.page = "dueslist"; render(); } }].filter(Boolean);   // backup only (Extras), 30/12/2026
}
function newMenu() {
  const isoToday = isoTodayL;
  const ok = pageOk;
  const book = newBook;
  const items = [
    ok("loans") && ["l", "New loan", () => { const u = state.ui.loans;
      if (u && u.mode === "form" && u.form && u.form.dirty) { toast("A loan is open with changes: save or close it first"); state.page = "loans"; render(); return; }
      delete state.ui.loans; state.page = "loans"; render(); }],
    ok("vouchers") && ["c", "Cash entry", () => book("CASH")],
    ok("vouchers") && getDisplay().books !== "cash" && ["b", "Bank entry", () => book("BANK")],
    ok("collections") && ["k", "Collection (today)", newCollToday],
    loansAllowed(state.company) && canWrite(MASTERS.parties) && ["u", "Customer", () => { openForm("parties", null); setTimeout(() => { const i = document.querySelector(".modal input:not([type=checkbox]), .modal select"); if (i) i.focus(); }, 150); }],
  ].filter(Boolean);
  if (!items.length) return;
  // PHONE QUICK ENTRIES (owner, 29/12/2026: the mobile sample screens, "Match our existing work flows"): the ＋ button at the
  // bottom of a phone opens the same choices grouped as the laptop works: Vouchers (Cash book; Bank Voucher only with
  // Settings > Books = Cash and Bank), Collections 1. Posting (the day's sheet) and 2. Temporary entries (My collections:
  // Bank cheque / Col Ac cash, waiting for approval), then Loans. Each opens the same screen as on the laptop.
  if (window.innerWidth < 761) {
    const pick = id => items.find(it => it[0] === id);
    const waitN = (alertInfo() || {}).n || 0;
    const qBox = h("div", { class: "modal qe-modal" }), qDone = () => qBox.remove();
    const row = (it, icon, title, sub, badge) => it && h("button", { class: "qe-it", onclick: () => { qDone(); it[2](); } },
      h("span", { class: "qe-ic", "aria-hidden": "true" }, icon), h("span", { class: "qe-t" }, h("b", {}, title), h("span", { class: "s" }, sub)),
      badge ? h("span", { class: "qe-badge" }, badge) : null, h("span", { class: "qe-go", "aria-hidden": "true" }, "\u203A"));
    const tempIt = ok("agentcoll") && ["t", "Temporary entries", () => { state.page = "agentcoll"; render(); }];
    const grp = (t, rows, note) => { rows = rows.filter(Boolean); return rows.length ? h("div", { class: "qe-g" }, h("div", { class: "qe-gt" }, t), h("div", { class: "qe-card" }, rows), note ? h("div", { class: "s qe-note" }, note) : null) : null; };
    const cashOnly = getDisplay().books === "cash";
    qBox.onclick = e => { if (e.target === qBox) qDone(); };
    qBox.append(h("div", { class: "sheet qe-sheet" }, h("div", { class: "qe-grab", "aria-hidden": "true" }),
      h("div", { class: "qe-head" }, h("h2", {}, "Quick entries"), h("button", { class: "qe-x", "aria-label": "Close", onclick: qDone }, "\u2715")),
      grp("Vouchers", [row(pick("c"), "\u20B9", "Vouchers", "Cash book \u00B7 Pymt / Rcpt lines"), row(pick("b"), "\u{1F3E6}", "Bank Voucher", "Bank book \u00B7 choose the bank")],
        cashOnly ? "Settings \u203A Books is Cash book only: bank money is a line in Vouchers." : null),
      grp("Collections", [row(pick("k"), "1", "1. Posting", "Today\u2019s collection sheet \u00B7 posts to the books"),
        row(tempIt, "2", "2. Temporary entries", "Bank (cheque) / Col Ac (cash) \u00B7 waits for approval", waitN ? waitN + " waiting" : null)]),
      grp("Loans", [row(pick("l"), "+", "New loan", "Customer, amount, dues"), row(pick("u"), "\u263A", "Customer", "Add a new customer")]),
      // AGENT SCREEN (owner, 29/12/2026: "If for Manager/Admin, let them choose the screen")
      agentCan() && grp("Screen", [row(["a", "Agent screen", () => setPhoneMode("agent")], "\u{1F4F1}", "Agent screen", "Entry \u00B7 My collections \u00B7 Loan details")])));
    document.body.append(qBox); return;
  }
  const box = h("div", { class: "modal leave-modal" }), done = () => { document.removeEventListener("keydown", onKey, true); box.remove(); };
  const go = it => { done(); it[2](); };
  const btns = items.map(it => h("button", { class: "btn sec new-it", onclick: () => go(it) }, h("span", { class: "new-k" }, it[0].toUpperCase()), " " + it[1]));
  const onKey = e => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(); return; }
    const k = btns.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); btns[(k + (e.key === "ArrowDown" ? 1 : btns.length - 1)) % btns.length].focus(); return; }
    const it = !e.altKey && !e.ctrlKey && items.find(x => x[0] === e.key.toLowerCase()); if (it) { e.preventDefault(); e.stopPropagation(); go(it); }
  };
  box.onclick = e => { if (e.target === box) done(); };
  box.append(h("div", { class: "sheet leave-sheet new-sheet" }, h("h2", {}, "New…"), h("div", { class: "new-list" }, btns), h("div", { class: "s" }, "Press the letter, or ↑ ↓ and Enter · Esc closes")));
  document.body.append(box); document.addEventListener("keydown", onKey, true); btns[0].focus();
}
// SCREEN FORMS: a master's New / Edit window and the ✎ Edit pick list belong to the screen; a key that goes to another
// screen (Alt+H / C / L / K / N, Ctrl+K) closes them first (owner: those keys did nothing while a master form was open).
// Any other pop-up (a question, the split sheet, the calculator ...) still stops the key. true = nothing else is open.
function closeScreenForms() {
  const all = [...document.querySelectorAll(".modal")];
  if (all.some(m => !m.matches(".mf-modal, .mpick"))) return false;
  all.forEach(m => m.remove()); return true;
}
window.closeScreenForms = closeScreenForms;
// keys from any screen (laptop): Alt+C Cash / Bank book, Alt+L Loans, Alt+K Collections, Alt+D the screen's date box, Alt+N New…
document.addEventListener("keydown", e => {
  if (e.key === "F9" && !e.altKey && !e.ctrlKey && !e.metaKey && state.me) { e.preventDefault(); openCalc(h); return; }
  if (!e.altKey || e.ctrlKey || e.metaKey || !state.me || !state.company) return;
  const k = (e.code || "").replace("Key", "").toLowerCase();
  if (document.querySelector(".modal") && !(k.length === 1 && "hnclke".includes(k) && closeScreenForms())) return;
  if (k === "h") { e.preventDefault(); goHome(); return; }
  if (k === "n") { e.preventDefault(); newMenu(); return; }
  if (k === "e") { const b = document.querySelector(".mf-edit, .ln-edit"); if (b) { e.preventDefault(); b.click(); } return; }   // Edit: find a saved one
  if (k === "d") { if (focusDateBox()) e.preventDefault(); return; }
  if (k === "r" && repSwitchKey()) { e.preventDefault(); return; }   // a report screen: the list of reports (repswitch.js)
  const id = { c: "vouchers", l: "loans", k: "collections" }[k];
  const p = id && PAGES.find(x => x.id === id);
  if (!p || !pageAllowed(p)) return;
  e.preventDefault();
  if (id === "loans" && state.ui.loans && state.ui.loans.mode === "form" && state.page === "loans") return;   // already in a loan
  state.page = id; render();
});
function pageAllowed(p) {
  if (!layout.devOk(p)) return false;                 // Under Dev (owner's Menu & Dashboard): only the owner, in every workspace
  if (p.owner && !(state.ws && state.ws.owner && !state.ws.acting)) return false;   // the owner, in their own workspace
  if (p.roles && !p.roles.includes(state.ws && state.ws.acting ? "admin" : state.me.role)) return false;
  if (p.feature === "main" && !loansAllowed(state.company)) return false;
  // Loan reports: loan companies, and a branch (its share of the Common company's loans, migration 061)
  if (p.feature === "loanrep" && !(loansAllowed(state.company) || (state.company && state.company.company_type === "BRANCH" && state.company.business !== "ACCOUNTS"))) return false;
  if (state.ws && !state.ws.acting && (state.ws.hidden || []).includes(p.id)) return false;   // hidden for this workspace by the owner (migration 029); shown while the owner sets it up   // branch or accounts-only company: no loans / collections / parties
  return true;
}
let shownPage = null;
// Opening a screen again shows fresh figures and account lists: what was saved elsewhere since (a Cash book entry
// made from the Dashboard, a new account in A/C Master) must show at once. Unsaved work on a screen is kept.
// Settings "Done": back to the screen that was open before (else the Dashboard)
function closeSettings() {
  const p = state.prevPage && PAGES.find(x => x.id === state.prevPage);
  state.page = p && pageAllowed(p) ? p.id : "dashboard"; render();
}
function refreshOnEnter(id) {
  staleCustCounts();   // a screen opened again: the customer pop-ups count the loans afresh (the old counts show meanwhile, no flick)
  const u = state.ui;
  if (id === "dashboard" && u.dash) { Object.assign(u.dash, { key: "", lkey: "", ekey: "", calKey: "" });
    if (u.dash.tab && u.dash.tab !== "cal" && u.dash.tab !== "statements") refreshOnEnter(u.dash.tab); }   // a screen shown as a Dashboard tab
  else if (id === "statements" && u.stmts) Object.assign(u.stmts, { key: "", lkey: "", ekey: "" });
  else if (id === "layout") layout.refresh();
  else if (id === "devset") devset.refresh();
  else if (id === "reports" && u.reports) Object.assign(u.reports, { key: "", ledgers: null, ledgersStarted: false });
  else if (id === "vouchers" && u.voucher && !u.voucher.dirty) Object.assign(u.voucher, { staticStarted: false, key: "" });
  else if (id === "collections" && u.collections && !u.collections.dirty) Object.assign(u.collections, { staticStarted: false, key: "" });
  else if (id === "agentcoll" && u.agentcoll) Object.assign(u.agentcoll, { list: null, loans: null });
  else if (id === "agentapprove" && u.agentapp) { Object.assign(u.agentapp, { list: null, done: null }); refreshPending(true); }
  else if (id === "journals" && u.journal) Object.assign(u.journal, { started: false, ledgers: null });
  else if (id === "opening" && u.opening) Object.assign(u.opening, { started: false, ledgers: null });
  else if (id === "loans" && u.loans && u.loans.mode === "list") Object.assign(u.loans, { listStarted: false, staticStarted: false, fresh: !u.loans.day });
  else if (id === "loans" && u.loans && u.loans.mode === "form" && !(u.loans.form && u.loans.form.dirty)) Object.assign(u.loans, { fresh: true, listStarted: false, rows: null });
  else if (id === "ledgeredit" && u.ledgeredit) ledgerEditPage.refresh(u.ledgeredit);
  else if (id === "workspaces" && u.workspaces) u.workspaces.setWs = null;
  else if (id === "stmtan" && u.stmtan) stmtAnalyserPage.refresh(u.stmtan);
  else if (id === "loanrep") loanReportsPage.refresh();
  else if (id === "coa") coaPage.refresh();
  else if (id === "activity") activityPage.refresh();
  else if (id === "recent") recentPage.refresh();
  else if (id === "duesrec") duesReconPage.refresh();
  else if (id === "npawo") npaWoPage.refresh();
  else if (id === "thisweek") thisWeekPage.refresh();
  else if (id === "dueslist") duesListPage.refresh();
  else if (id === "prefs") state.dispLedgers = null, state.dispLedgersStarted = false;
  else if (MASTERS[id] && u[id] && u[id].started && id !== "companies") { Object.assign(u[id], { autoNew: null, q: "", listOn: false });   // opens with a blank New window again
    loadRows(id).then(() => { if (state.view === id) render(); }).catch(() => {}); }
  if (id === "companies" && u.companies) Object.assign(u.companies, { autoNew: null, listOn: false });   // opens with a blank New window again
  if (id === "loans" && u.loans && u.loans.mode === "pick") u.loans.mode = "list";   // the Edit table is not kept
}
// A row's "…" menu opens inside a grid that scrolls (Cash / Bank book, collections, dues, lists): it would be cut off
// at the grid's edge (Delete hidden). Float it over everything next to its button; open it upwards when there is no
// room below, and keep it inside the window.
function placeMenus() {
  const z = window.appZoom || 1;
  $app.querySelectorAll(".menu").forEach(m => {
    const a = m.parentElement; if (!a) return;
    const btn = a.querySelector(".dots") || a, r = btn.getBoundingClientRect();
    m.style.position = "fixed"; m.style.right = "auto"; m.style.bottom = "auto";
    const mh = m.offsetHeight * z, mw = m.offsetWidth * z, vh = window.innerHeight, vw = window.innerWidth;
    const down = r.bottom + 4 + mh <= vh - 8 || r.top - 4 - mh < 8;
    const top = down ? Math.min(r.bottom + 4, vh - 8 - mh) : r.top - 4 - mh;
    const left = Math.max(8, Math.min(r.right - mw, vw - 8 - mw));
    m.style.top = Math.max(8, top) / z + "px"; m.style.left = left / z + "px";
  });
}
// a redraw (a list loaded, a message closed) must not drop the cursor: the field with the same name gets it back
// (data-k, data-dk date boxes, data-c cells with their row data-i), with the caret where it was
function focusKey() {
  const a = document.activeElement;
  if (!a || a === document.body || !$app.contains(a) || !a.dataset) return null;
  const at = a.dataset.k ? '[data-k="' + a.dataset.k + '"]' : a.dataset.dk ? '[data-dk="' + a.dataset.dk + '"]' : a.dataset.c ? '[data-c="' + a.dataset.c + '"]' : null;
  if (!at) return null;
  const row = a.closest("[data-i]");
  let s = null, e = null; try { s = a.selectionStart; e = a.selectionEnd; } catch (x) {}
  return { q: (row ? '[data-i="' + row.dataset.i + '"] ' : "") + at, s, e };
}
function restoreFocus(fk) {
  const a = document.activeElement;
  if (a && a !== document.body && a.isConnected) return;          // something already has the cursor
  const n = $app.querySelector(".main " + fk.q);
  if (!n || n.disabled) return;
  n.focus({ preventScroll: true });
  if (fk.s != null && n.setSelectionRange) try { n.setSelectionRange(fk.s, fk.e); } catch (x) {}
}
function render() {
  if (shownPage !== null && state.page !== shownPage) refreshOnEnter(state.page);
  // CLEAN CLOSE (owner: "any forms in an opened state, hanging? ensure a clear close of the back screens"): another screen
  // drawn = the old screen's forms and pick lists are closed (a master's New / Edit window, ✎ Edit's list)
  if (shownPage !== null && state.page !== shownPage) document.querySelectorAll(".modal.mf-modal, .modal.mpick").forEach(m => m.remove());
  state.view = state.page;                            // the screen drawn: the Dashboard sets it to the screen shown in its tab
  document.documentElement.dataset.rep = ["reports", "loanrep", "opening"].includes(state.page) ? "1" : "";   // + Opening balances (centred like a report; its .00 stays as Settings)   // styles.css REPORTS CENTRED
  setReportMode(state.page === "reports" || state.page === "loanrep");   // the reports' own .00 switch (display.js paiseSwitch)
  const keep = document.activeElement && document.activeElement.placeholder === "Search" ? document.activeElement.selectionStart : null;
  // laptop: the menu and the page scroll inside themselves; keep where they were when the same page is drawn again
  const oldMain = $app.querySelector(".main"), oldNav = $app.querySelector(".nav");
  const st = { main: oldMain ? oldMain.scrollTop : 0, nav: oldNav ? oldNav.scrollTop : 0, page: shownPage };
  // INNER SCROLL BOXES KEEP THEIR PLACE (owner, Collections: "flickers, focus going to the top row when working on the last
  // row"): a full redraw (the 🔔 check every minute, a toast, a list loaded) rebuilt the lines box at the top while the cursor
  // stayed on the last line; the entry lines and grids now come back where they were (same page only)
  const inner = [...$app.querySelectorAll(".main .vb-lines, .main .gd-box, .main .ln2-dues")].map(n => n.scrollTop);
  const fk = shownPage === state.page && !document.querySelector(".modal") ? focusKey() : null;
  $app.replaceChildren(...build());
  // FOCUS (owner: use the menu / top bar room for collection entry): on the Collections screen the laptop hides the side menu
  // and the top bar (CSS, >= 761px); its bar has ☰ Menu (state.showMenu), ⌂ Home and the company name
  // EVERY SCREEN (owner: "apply this setting for all areas", App setting `screen`, default "full"): the same on all screens; the screen's
  // own title line gets ☰ (show the menu and the top bar), ⌂ Home and the company name (focusBar); Collections has its own bar
  const collF = state.view === "collections" && state.page === "collections" && state.collFocus;
  const focusOn = !state.picking && !!state.company && !!$app.querySelector(".shell") && focusWanted(collF);
  document.body.classList.toggle("focus-entry", focusOn);
  // SIMPLER FOCUS (owner: "clicking focus 1. hides the menu icons 2. makes the top line small fonts (regardless of Aa) but
  // placement the same; clicking ☰ brings back the menu and the big top line"): on a laptop the top bar STAYS (small,
  // styles.css FOCUS = SMALL TOP BAR), so no bar is added into the screen's title line any more; the phone has no focus
  if (focusOn && window.matchMedia("(min-width:761px)").matches && !document.querySelector(".top")) focusBar();
  if (shownPage && shownPage !== state.page && shownPage !== "prefs") state.prevPage = shownPage;   // Settings > Done goes back there
  if (state.page !== shownPage) logOpen(state.page);
  shownPage = state.page;
  if (state.page !== "vouchers" && state.page !== "prefs") state.bookBack = null;   // left the book another way: no Back button next time
  const nm = $app.querySelector(".main"), nn = $app.querySelector(".nav");
  if (nn) nn.scrollTop = st.nav;
  if (nm && st.page === state.page) nm.scrollTop = st.main;
  if (st.page === state.page && inner.some(Boolean)) {
    const back = () => [...$app.querySelectorAll(".main .vb-lines, .main .gd-box, .main .ln2-dues")].forEach((n, k) => {
      if (inner[k] && n.scrollTop === 0) { n.scrollTop = inner[k];   // the screen's own fit (max-height) may come a moment later
        const a = document.activeElement; if (a && n.contains(a)) a.scrollIntoView({ block: "nearest" }); } });
    back(); setTimeout(back, 0);
  }
  // LOAD THE LOAN COUNTS EARLY (owner chose "A"): on the screens with a customer pop-up they are read as the screen opens,
  // so the pop-up has them at once (cheap when already in: custCounts returns the kept map)
  if (state.company && ["loans", "collections", "loanrep", "agentcoll"].includes(state.view)) custCounts(sb, state.company);
  backInline(); placeMenus(); fitReports(); foldFilters();
  if (keep !== null) { const s = $app.querySelector('input[placeholder="Search"]'); if (s) { s.focus(); s.setSelectionRange(keep, keep); } }
  else if (fk) restoreFocus(fk);
}
// REPORTS FIT THE WINDOW (owner: "scroll bars not visible at the last line; adjust the fonts so that scroll bars are not
// necessary; apply for all reports"): every report table box (Loan reports .lr-wrap, Recent entries, Activity log; a NEW
// report table must use one of these boxes or add its class to REPORT_BOXES) is made smaller in steps until it fits
// across; one that still does not fit scrolls in its own box up to the bottom of the window (both scroll bars in view)
const REPORT_BOXES = ".lr-wrap, .rc-wrap, .act-wrap, .cm-wrap";
// PHONE FILTERS FOLDED (owner, 29/12/2026: "All Filters - Load with defaults - By opening dot we can set filter. Maintain this
// in all report screens"): on a phone the filter card of every report screen (.rp-ctl Reports / Loan reports, .act-ctl
// Activity log, .gd-fb the newer reports) starts FOLDED: one line "⋯ Filters · <the values in use>"; a tap opens it (kept
// open for that screen and tab until closed). The defaults are what each screen already loads with; nothing else changes.
const FOLD_SEL = ".main .rp-ctl, .main .act-ctl, .main .gd-fb";
function foldFilters() {
  if (window.innerWidth >= 761) return;
  const open = (state.ui.fold ||= {});
  document.querySelectorAll(FOLD_SEL).forEach((el, i) => {
    if (el.closest(".modal") || el.parentElement.closest(".rp-ctl, .act-ctl, .gd-fb")) return;
    if (!el.querySelector("input, select, .pickfld")) return;
    const key = (state.view || state.page) + ":" + i + ":" + ((state.ui[state.page] || {}).tab || "");
    const vals = [];
    el.querySelectorAll("input, select, .pickfld").forEach(x => {
      if (x.closest("[hidden]")) return;
      if (x.tagName === "SELECT") { const o = x.options[x.selectedIndex]; if (o && o.text) vals.push(o.text.trim()); }
      else if (x.classList && x.classList.contains("pickfld")) { const t = (x.textContent || "").replace(/[▾▼]/g, "").trim(); if (t) vals.push(t); }
      else if (x.type === "date" && x.value) vals.push(x.value.slice(8, 10) + "/" + x.value.slice(5, 7) + "/" + x.value.slice(2, 4));
      else if (x.type === "checkbox") { if (x.checked) { const l = x.closest("label"); vals.push((l && l.textContent.trim()) || "✓"); } }
      else if (x.type !== "hidden" && x.type !== "button" && x.value && x.value.trim()) vals.push("“" + x.value.trim() + "”");
    });
    let btn = el.previousElementSibling;
    if (!btn || !btn.classList.contains("ph-fold")) {
      btn = document.createElement("button"); btn.type = "button"; btn.className = "ph-fold noprint";
      btn.addEventListener("click", () => { open[btn.dataset.k] = !open[btn.dataset.k]; foldFilters(); });
      el.parentNode.insertBefore(btn, el);
    }
    btn.dataset.k = key;
    const on = !!open[key];
    btn.setAttribute("aria-expanded", String(on));
    btn.innerHTML = "";
    const a = document.createElement("span"); a.className = "phf-i"; a.textContent = on ? "✕" : "⋯"; a.setAttribute("aria-hidden", "true");
    const b = document.createElement("b"); b.textContent = on ? "Hide filters" : "Filters";
    const c = document.createElement("span"); c.className = "phf-v"; c.textContent = on ? "" : vals.slice(0, 4).join(" · ");
    btn.append(a, b, c);
    el.classList.toggle("ph-folded", !on);
  });
}
function fitReports() {
  if (window.innerWidth <= 760) return;
  const main = $app.querySelector(".main"); if (!main) return;
  main.querySelectorAll(REPORT_BOXES).forEach(w => {
    if (!w.querySelector(":scope > table")) return;
    w.classList.remove("rf1", "rf2", "rf3", "rf4", "rf-box"); w.style.maxHeight = "";
    const wide = () => w.scrollWidth > w.clientWidth + 1;
    if (!wide()) return;
    for (const c of ["rf1", "rf2", "rf3", "rf4"]) { w.classList.remove("rf1", "rf2", "rf3", "rf4"); w.classList.add(c); if (!wide()) return; }
    w.classList.add("rf-box"); w.style.maxHeight = Math.max(240, main.clientHeight - 24) + "px";
  });
}
let fitTimer = 0;
window.addEventListener("resize", () => { clearTimeout(fitTimer); fitTimer = setTimeout(fitReports, 150); });
// ☰ ⌂ company at the start of the screen's title line (the first h2 of the page; else the loan form's head; else a slim line on top)
// FOCUS / NOT FOCUS on every screen (owner: "a symbol everywhere, so that in any screen, also with the non-focus setting, we can
// use the full screen"): ⤢ in the top bar hides the menu and the top bar, ☰ in the screen's own bar brings them back. With the
// setting "Hide on every screen" (or the Collections Focus layout) focus is the start (state.showMenu = shown for now); with
// "Always show" the start is the menu (state.zen = focus chosen for now)
// NO FOCUS ON LAPTOP / TABLET ANY MORE (owner, the ☰ at the left of the top bar: "this button is not required; make the
// top banner bigger"): the menus live in the top bar (rail.js topMenus) and there is no side menu, so "focus" only made the
// top bar small; on >= 761 px focus is never on (the bar keeps its full size) and the top bar has no ☰ / ⤢
function focusWanted(forced) { if (window.innerWidth >= 761) return false; return forced || getDisplay().screen === "full" ? !state.showMenu : !!state.zen; }
function setFocus(on) { state.showMenu = !on; state.zen = on; render(); }
window.focusWanted = focusWanted; window.setFocus = setFocus;
// the calculator: 🧮 on every screen (focus bar, top bar, the Collections bar) and F9 anywhere (web/calc.js)
const calcBtn = cls => h("button", { class: "calc-btn" + (cls ? " " + cls : ""), title: "Calculator (F9). Opened from an amount box, it can put the answer back there.", "aria-label": "Calculator",
  onmousedown: e => e.preventDefault(),            // keep the cursor in the amount box, so the answer can go back there
  onclick: () => toggleCalc(h) }, "🧮");
window.calcBtn = calcBtn;
window.excelBtn = cls => excelBtn(h, cls);
// EXCEL INSIDE THE MENU (owner, 28/12/2026: "Main screen -> Excel download sign, move inside"): the top bar has no bare ⬇;
// "Export to Excel" is in the top-right menu (when allowed); each screen keeps its "⬇ Excel" beside Print; Alt+X as before
window.excelMenu = () => excelBtn(h) ? runExport : null;
window.appToast = t => toast(t);
// the open company's week start day; a branch follows its Common company
setWeekDay(() => { const c = state.company; if (!c) return "Monday";
  const p = c.company_type === "BRANCH" && c.parent_id ? (state.companies || []).find(x => x.id === c.parent_id) : null;
  return (p && p.week_start_day) || c.week_start_day || "Monday"; });
setExcelEnv({ toast: t => toast(t),
  co: () => state.company ? { name: state.company.name, code: state.company.code } : null,
  fy: () => { const y = state.company && years.currentYear(state.company.id); return y ? y.label : ""; },
  screen: () => { const p = PAGES.find(x => x.id === state.page); return p ? p.label : ""; },
  who: () => state.me ? (state.me.login_name || state.me.mobile || String(state.me.email || "").split("@")[0] || logins.person(state.me)) : "" });
// Aa, SETTINGS AND FULL SCREEN IN EVERY BAR (owner, the Dashboard in focus: "keep Aa and settings visible like this;
// similarly switching between full screen / normal"): the focus bar, the top bar and the Collections bar all have
// Aa (text size, colours), ⚙ (App settings) and ⛶ (the browser's full screen on / off; Esc or F11 also leaves it)
const fsOn = () => !!document.fullscreenElement;
const fsToggle = async () => { try { fsOn() ? await document.exitFullscreen() : await document.documentElement.requestFullscreen(); } catch (e) { /* refused */ } render(); };
document.addEventListener("fullscreenchange", () => render());
const barTools = cls => [
  h("button", { class: cls, title: "Display: text size, colours, full screen", "aria-label": "Display: text size, colours, full screen", onclick: () => { state.display = true; render(); } }, "Aa"),
  h("button", { class: cls, title: "Settings", "aria-label": "Settings", onclick: () => { state.page = "prefs"; render(); } }, "\u2699"),
  document.documentElement.requestFullscreen ? h("button", { class: cls + " fs-btn" + (fsOn() ? " on" : ""), title: fsOn() ? "Normal: leave full screen (Esc)" : "Full screen: hide the browser bars",
    "aria-label": fsOn() ? "Leave full screen" : "Full screen", onclick: fsToggle }, fsOn() ? "\u2750" : "\u26F6") : null];
window.barTools = barTools;
// ESC CLOSES THE SCREEN (owner: "check Esc keys should close current screens"; then, STRICT RULE: "Home is Dashboard; in any
// screen back to Dashboard by Esc; Esc should go previous back; review all screens"): when nothing else used the Esc (a
// pop-up, a pick list, the menu's list, the calculator, a figure being typed: those call preventDefault / stopPropagation),
// Esc goes ONE STEP BACK: a drill-down's "‹ Back to …" button, else the screen's own Close button (entry screens and
// Settings: asks first about unsaved work), else the Dashboard. The cursor in a box does NOT stop it (only a multi-line
// box or a rich text box keeps its Esc). Laptop / tablet; runs last (window, bubbling), so every screen's own Esc comes
// first. A NEW Esc handler MUST call e.preventDefault() (or stopPropagation) when it used the key, or Esc does both.
// ESC = CANCEL, DOUBLE ESC = HOME (owner: "Esc always cancels; ensure all places like this; in any edit or entry screen double
// Esc goes back to Home"): when nothing else used the Esc (a pop-up, a pick list, the menu's list, a figure being typed ...),
// 1) a report's "‹ Back to …" goes back one step (reports keep one Esc for Home);
// 2) an entry screen with unsaved work DROPS it without a question (ESC_CANCEL; "… cleared, not saved · Undo" for a few
//    seconds brings it back);
// 3) otherwise the first Esc shows "Esc again = Home" and a second Esc within 2.5 s goes Home (escTwice; also from a
//    master's empty New window).
const REPORT_PAGES = new Set(["reports", "loanrep", "statements", "stmtan", "recent", "activity", "duesrec", "npawo", "thisweek"]);
const undoToast = (text, undo) => toast(text, () => { state.toast = null; undo(); render(); });
const ESC_CANCEL = {
  vouchers: () => { const u = state.ui.voucher; if (!u || !u.dirty || u.saving) return false;
    state.ui.voucher = { ...u, lines: [], key: "", dirty: false, menu: null, split: null, narEdit: null, focusKey: null, error: "" }; render();
    undoToast("Changes cleared, not saved", () => { state.ui.voucher = u; }); return true; },
  collections: () => { const u = state.ui.collections; if (!u || !u.dirty || u.saving) return false;
    state.ui.collections = { ...u, lines: [], key: "", dirty: false, menu: null, linePop: null, focusKey: null, error: "" }; render();
    undoToast("Changes cleared, not saved", () => { state.ui.collections = u; }); return true; },
  ledgeredit: () => { const u = state.ui.ledgeredit; if (!u || u.saving || !u.edits || !Object.keys(u.edits).length) return false;
    const old = u.edits; u.edits = {}; u.error = ""; render(); undoToast("Changes cleared, not saved", () => { u.edits = old; }); return true; },
  prefs: () => { if (!settingsDirty()) return false; dropSettingsDrafts(); render(); toast("Settings changes cleared, not applied"); return true; },
};
let escAt = 0, escHint = null;
function escTwice() {
  if (Date.now() - escAt < 2500) { escAt = 0; if (escHint) { escHint.remove(); escHint = null; } goHome(); return; }
  escAt = Date.now();
  if (escHint) escHint.remove();
  escHint = h("div", { class: "esc-hint", role: "status" }, "Press Esc again for Home");
  document.body.append(escHint);
  const me = escHint; setTimeout(() => { if (escHint === me) { me.remove(); escHint = null; } }, 2500);
}
window.escTwice = escTwice;
window.addEventListener("keydown", e => {
  if (e.key !== "Escape" || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
  // ANY POP-UP WITHOUT ITS OWN Esc (the journal, a company's years, users ...; found by the Esc audit): Esc presses its own
  // Cancel / Close / ✕, else closes it (the top one only)
  const top = [...document.querySelectorAll(".modal")].pop();
  if (top) { if (top.matches(".mf-modal, .mpick, .leave-modal")) return;
    const b = [...top.querySelectorAll("button")].find(x => x.offsetParent !== null && (/^(\u2715|\u00D7|✕|×|Cancel|Close|மூடு)$/.test(x.textContent.trim()) || /^close$/i.test(x.getAttribute("aria-label") || "")));
    e.preventDefault(); if (b) b.click(); else top.remove(); return; }
  if (window.innerWidth < 761) return;
  if (!state.session || !state.company || state.page === "dashboard" && !document.querySelector(".main .back-btn")) return;
  if (document.querySelector(".rail-fly, .calc-in, .cpop, .leave-modal")) return;
  const a = document.activeElement;
  if (a && a.matches("textarea, [contenteditable]")) return;
  const main = document.querySelector(".main"); if (!main) return;
  const vis = el => el && el.offsetParent !== null;
  const back = [...main.querySelectorAll(".back-btn")].find(vis);
  if (back) { e.preventDefault(); back.click(); return; }
  if (REPORT_PAGES.has(state.page)) {
    const close = [...main.querySelectorAll("button")].find(b => vis(b) && !b.disabled && /^(Close|மூடு)$/.test(b.textContent.trim()));
    e.preventDefault(); if (close) close.click(); else { state.page = "dashboard"; render(); } return;
  }
  e.preventDefault();
  const c = ESC_CANCEL[state.page]; if (c && c()) return;
  escTwice();
});
// BACK IN THE FILTER LINE (owner, Loan detail's "‹ Back to Loan status" on its own line: "any other better placement or make
// it a bit trimmed"): laptop / tablet, a report's "‹ Back to X" button (.back-btn) moves to the START of its filter line,
// before the report title (.rs-title), trimmed to "‹ X"; drawn after every render, so any report gets it. The phone keeps it.
function backInline() {
  if (window.innerWidth < 761) return;
  const t = document.querySelector(".main .rs-title"); if (!t) return;
  const b = [...document.querySelectorAll(".main .back-btn")].find(x => !x.closest(".modal") && !t.parentElement.contains(x)); if (!b) return;
  // owner: "use a different style or colour (differ from the theme colour); add Back to": the words stay "‹ Back to X"
  b.classList.add("back-in"); b.title = "Back (Esc or Alt+←)";
  t.parentElement.insertBefore(b, t);
}
document.addEventListener("keydown", e => {   // Alt+← = that Back button
  if (e.altKey && !e.ctrlKey && e.key === "ArrowLeft" && !document.querySelector(".modal")) {
    const b = document.querySelector(".main .back-in"); if (b && b.offsetParent) { e.preventDefault(); e.stopPropagation(); b.click(); } } }, true);
function focusBar() {
  const main = $app.querySelector(".main"); if (!main) return;
  const bar = h("span", { class: "fbar" },
    h("button", { class: "btn sec fbar-menu", title: "Not focus: show the side menu and the top bar", "aria-label": "Show the menu", onclick: () => setFocus(false) }, "☰"),
    h("button", { class: "home-btn", title: "Home: close everything and open the Dashboard (Alt+H)", "aria-label": "Home", onclick: goHome }, "⌂"),
    calcBtn(), excelBtn(h, "btn sec fbar-tool"), pendBtn("btn sec fbar-tool"), barTools("btn sec fbar-tool"), updateBtn(),
    h("button", { class: "fbar-co", title: state.company.name + " · change company", onclick: changeCompany }, state.company.name + (isBranch() ? " (branch)" : "")));
  const t = main.querySelector("h2, .ln2-head > div:first-child");
  if (!t || t.closest(".modal")) { main.prepend(h("div", { class: "fbar-line" }, bar)); return; }
  const p = t.parentElement, flex = p && p !== main && /flex/.test(getComputedStyle(p).display);
  if (flex) { p.insertBefore(bar, t); p.classList.add("fbar-row"); } else { t.classList.add("fbar-h"); t.prepend(bar); }
}
// PHONE AGENT SCREEN (owner, 29/12/2026: "For Phone: Regular and Agent. Agent: keep Aa. My collections Report (to see his
// historic collections), My Collections Entry (Customer give link to Loan details), Loan Details (Remove Sensitive
// Information). Agent means default Agent screen. If for Manager/Admin, let them choose the screen"): on a phone an AGENT
// always gets the Agent screen; an administrator / manager chooses it (Quick entries › Screen › Agent screen; "⇄ Regular"
// goes back), kept per person on this phone (localStorage "phmode:<user>"). Only a loan company (not a branch).
// Top bar: the company, Aa, Sign out; bottom tabs Entry (My collections entry) · My collections (report) · Loan details.
const AGENT_PAGES = ["agentcoll", "agenthist", "agentloan"];
const agentCan = () => !!(state.me && ["admin", "manager"].includes(state.me.role));
function agentMode() {
  if (window.innerWidth >= 761 || !state.me || !state.company || isBranch() || !loansAllowed(state.company)) return false;
  if (state.me.role === "agent") return true;
  return agentCan() && localStorage.getItem("phmode:" + state.me.user_id) === "agent";
}
function setPhoneMode(m) {
  if (!state.me) return;
  localStorage.setItem("phmode:" + state.me.user_id, m);
  state.page = m === "agent" ? "agentcoll" : "dashboard"; render();
}
// START CHOICE (owner, 30/12/2026, phone review: "While start the app itself if the user is admin / manager -> Ask
// 'Regular Login' 'Agent Login'"): on a phone, an administrator / manager of a loan company is asked once each time the app
// starts (sessionStorage "phask:<user>"), unless "Remember on this phone" was ticked (localStorage "phrem:<user>"; the
// More menu's App section and the Agent screen's ⇄ Regular still switch). An agent never sees it (always the Agent screen).
function phoneAsk() {
  if (window.innerWidth >= 761 || !agentCan() || !state.company || isBranch() || !loansAllowed(state.company)) return false;
  const u = state.me.user_id;
  try { if (localStorage.getItem("phrem:" + u) || sessionStorage.getItem("phask:" + u)) return false; } catch (e) { return false; }
  return true;
}
function startChoice() {
  const u = state.me.user_id; let rem = false;
  const pick = m => { try { sessionStorage.setItem("phask:" + u, "1"); if (rem) localStorage.setItem("phrem:" + u, "1"); } catch (e) { /* private mode */ }
    setPhoneMode(m); };
  const who = state.me.name || state.me.login_name || logins.person(state.me);
  const card = (m, ic, t, d) => h("button", { class: "st-card st-" + m, onclick: () => pick(m) },
    h("span", { class: "st-ic", "aria-hidden": "true" }, ic), h("span", { class: "st-tx" }, h("b", {}, t), h("span", {}, d)), h("span", { class: "st-go", "aria-hidden": "true" }, "›"));
  return h("div", { class: "st-page" },
    h("div", { class: "st-hd" }, h("img", { class: "st-logo", src: "icon.svg", alt: "" }),
      h("div", {}, h("div", { class: "st-hi" }, "Welcome, " + who), h("div", { class: "s" }, state.company.name))),
    h("div", { class: "st-q" }, "How do you want to work today?"),
    card("regular", "\uD83D\uDCCA", "Regular", "Dashboard, entries, reports and settings: the full app"),
    card("agent", "\uD83D\uDCB5", "Agent · collect", "Field collection: enter receipts, see your collections and the customers' loans"),
    h("label", { class: "st-rem" }, h("input", { type: "checkbox", onchange: e => { rem = e.target.checked; } }), " Remember on this phone (do not ask again)"),
    h("div", { class: "s st-note" }, "You can switch any time: ☰ Menu › App › Agent screen, or ⇄ Regular on the Agent screen."));
}
function agentShell(cur) {
  const tab = (id, icon, label) => h("button", { class: "agt-t" + (cur.id === id ? " on" : ""), "aria-current": cur.id === id ? "page" : null, onclick: () => { state.page = id; render(); } },
    h("span", { class: "agt-i", "aria-hidden": "true" }, icon), h("span", {}, label));
  return [
    workspaces.banner(),
    h("div", { class: "top agt-top" },
      h("img", { class: "brand-ic", src: "icon.svg", alt: "", "aria-hidden": "true" }),
      h("button", { class: "chip", title: state.company.name, onclick: changeCompany }, h("span", { class: "chip-t" }, state.company.name), " \u25BE"),
      h("span", { class: "grow" }),
      h("button", { class: "disp-btn", title: "Text size and colours", "aria-label": "Text size and colours", onclick: () => { state.display = true; render(); } }, "Aa"),
      agentCan() && h("button", { class: "btn sec agt-reg", title: "Back to the regular phone screen", onclick: () => setPhoneMode("regular") }, "\u21C4 Regular"),
      h("button", { class: "btn sec agt-out", title: "Sign out", "aria-label": "Sign out", onclick: signOut }, "\u23FB")),
    h("div", { class: "shell agt-shell" }, h("div", { class: "main" },
      state.offline && cur.id !== "agentcoll" && h("div", { class: "warn" }, "📴 No signal: only the Entry tab works now."), cur.view())),
    h("nav", { class: "agt-nav", "aria-label": "Agent screens" }, tab("agentcoll", "\uFF0B", "Entry"), tab("agenthist", "\u2630", "My collections"), tab("agentloan", "\u{1F4C4}", "Loan details")),
    state.display && displaySheet(h, () => { state.display = false; render(); }, render, null),
    state.toast && h("div", { class: "toast" }, state.toast.text, state.toast.undo && h("button", { onclick: state.toast.undo }, "Undo")),
  ].filter(Boolean);
}
// PHONE TOP BAR AND MENU (owner, 30/12/2026, phone review step 1: "The menu should be intuitive / grouped. Currently all
// links / options showing long scroll method"): the top bar keeps only ⌂ Home, the company, 🔔, Aa and ☰ Menu (it fits a
// 360 px phone); the old sideways row of every screen is gone. ☰ opens the grouped menu (rail.phoneMenu: search, Recent,
// the laptop's groups); the calculator, update, full screen, sign out and the version moved into its App section.
// The bottom bar (Home · Entry · Loans · Reports · More) shows on the screens without their own Save bar (it replaces the ＋).
const PH_TAB_PAGES = ["dashboard", "reports", "loanrep", "dueslist", "thisweek", "recent", "npawo", "duesrec", "statements"];
function phoneMenuOpen() {
  const tail = [
    { label: "Calculator", act: () => { const b = calcBtn(); b.click(); } },
    { label: updateReady ? "Update ready: tap to update" : "Get the latest version", act: updateApp },
    document.documentElement.requestFullscreen ? { label: fsOn() ? "Leave full screen" : "Full screen", act: fsToggle } : null,
    // the app's number pad in money boxes (amtwords.js; ABC on the pad turns it off on this phone)
    { label: padIsOff() ? "Number pad: off (tap to turn on)" : "Number pad: on (tap to turn off)", act: () => { setPadOff(!padIsOff()); toast(padIsOff() ? "Money boxes use the phone's keyboard" : "Money boxes use the app's number pad (L, " + (getDisplay().thou === "t" ? "T" : "K") + ", C)"); } },
    agentCan() && state.company && !isBranch() && loansAllowed(state.company) ? { label: "Agent screen (collect)", act: () => setPhoneMode("agent") } : null,
    agentCan() && (() => { try { return localStorage.getItem("phrem:" + state.me.user_id); } catch (e) { return null; } })() ? { label: "Ask Regular / Agent at start again", act: () => { try { localStorage.removeItem("phrem:" + state.me.user_id); } catch (e) {} toast("The next start asks again"); } } : null,
    { label: "Sign out (" + (state.me.login_name || state.me.mobile || String(state.me.email || "").split("@")[0] || logins.person(state.me)) + ")", act: signOut },
    { label: "Version v" + VERSION + " (tell this when you call for help)", act: () => {} }].filter(Boolean).map((x, i) => Object.assign({ key: "app:" + i }, x));
  rail.phoneMenu(popup, tail);
}
function phoneTop() {
  const foc = state.company && state.page === "collections" && (focusWanted(state.view === "collections" && state.collFocus)
    ? h("button", { class: "btn sec fbar-menu top-focus", title: "Show the menu and the normal top bar", "aria-label": "Show the menu", onclick: () => setFocus(false) }, "☰")
    : null);
  return h("div", { class: "top ph-top" }, foc,
    h("button", { class: "home-btn", title: "Home: the Dashboard with fresh figures", "aria-label": "Home", onclick: goHome }, "⌂"),
    h("button", { class: "chip", title: state.company ? state.company.name : null, onclick: changeCompany }, state.company ? h("span", { class: "chip-t" }, state.company.name + (isBranch() ? " (branch)" : "")) : null, state.company ? " ▾" : "Select company ▾"),
    pendBtn("disp-btn"),
    barTools("disp-btn")[0],
    h("button", { class: "disp-btn ph-menu-btn" + (updateReady ? " ready" : ""), title: "Menu: every screen and report, in groups", "aria-label": "Menu", onclick: phoneMenuOpen }, "☰"));
}
function phoneTabs() {
  const ok = id => PAGES.some(p => p.id === id && pageAllowed(p));
  const T = (on, ic, t, fn) => h("button", { class: "ph-tab" + (on ? " on" : ""), "aria-current": on ? "page" : null, onclick: fn }, h("span", { class: "ph-tic", "aria-hidden": "true" }, ic), h("span", { class: "ph-tt" }, t));
  const goP = (id, lr) => () => { if (lr) { const l = (state.ui.loanrep ||= {}); Object.assign(l, { tab: lr, back: null }); } state.page = id; render(); };
  return h("nav", { class: "ph-tabs", "aria-label": "Main" },
    T(state.page === "dashboard", "⌂", "Home", goHome),
    T(false, "\uFF0B", "Entry", newMenu),
    ok("loanrep") ? T(state.page === "loanrep", "\uD83D\uDCB0", "Loans", goP("loanrep")) : null,
    ok("reports") ? T(state.page === "reports", "\uD83D\uDCCA", "Reports", goP("reports")) : null,
    T(false, "☰", "More", phoneMenuOpen));
}
function build() {
  if (!configured) return [h("div", { class: "login" }, h("h2", {}, "Almost there"), h("div", { class: "warn" }, "Open web/config.js and paste your Supabase project URL and anon key, then upload the file again."))];
  if (!state.session) return [loginPage()];
  if (!state.me) return [h("p", { style: "padding:24px" }, "Loading...")];
  if (state.me.active && state.me.must_change_pw) return [logins.changePasswordPage(async () => { await loadMe(); render(); })];
  if (!state.me.active) return [h("div", { class: "login" }, h("h2", {}, "Waiting for approval"),
    h("div", { class: "warn" }, "Your account is created but not active yet. Ask the administrator to approve you."),
    h("button", { class: "btn sec", onclick: signOut }, "Sign out"))];
  const pages = PAGES.filter(pageAllowed);
  let cur = pages.find(p => p.id === state.page) || pages[0];
  if (state.picking || (cur.needsCompany && !state.company)) return [workspaces.banner(), selectCompanyPage()].filter(Boolean);
  if (phoneAsk()) { document.body.classList.remove("agent-mode"); return [workspaces.banner(), startChoice()].filter(Boolean); }
  const am = agentMode(); document.body.classList.toggle("agent-mode", am);
  if (am) { if (!AGENT_PAGES.includes(state.page)) state.page = "agentcoll"; return agentShell(pages.find(p => p.id === state.page) || pages.find(p => p.id === "agentcoll")); }
  return [
    workspaces.banner(),
    window.innerWidth >= 761 ? topBar.bar() : phoneTop(),
    // the ＋ only on screens without their own Save bar (entry screens keep their buttons free)
    window.innerWidth < 761 && state.company && PH_TAB_PAGES.includes(state.page) && phoneTabs(),
    h("div", { class: "shell" }, h("div", { class: "main" }, state.offline && state.page !== "agentcoll" && h("div", { class: "warn" }, "📴 No signal: only My collections works now. Everything loads again when the signal is back."),
      state.yearsMissing && h("div", { class: "err" }, "The database update 009 (financial years) has not been run yet. Run sql/1_FINAL_database_script.sql in Supabase."), cur.view())),
    state.display && displaySheet(h, () => { state.display = false; render(); }, render, () => { state.page = "prefs"; render(); }),
    state.toast && h("div", { class: "toast" }, state.toast.text, state.toast.undo && h("button", { onclick: state.toast.undo }, "Undo")),
  ].filter(Boolean);
}

// Aa box: the account whose closing balance the Dashboard calendar shows (empty = the Cash head)
function calAccountField() {
  if (!canChangeSettings()) return null;   // set by the administrator: only the account's name is shown
  if (!state.dispLedgers) {
    if (!state.dispLedgersStarted) { state.dispLedgersStarted = true;
      sb.from("ledger_accounts").select("id,name,code,nature,account_groups(name)").eq("active", true).order("name")
        .then(({ data }) => { state.dispLedgers = data || []; if (state.page === "prefs") render(); }); }
    return null;
  }
  const d = getDisplay();
  return picker.pickerField({ items: picker.ledgerItems(state.dispLedgers), value: d.calacc, placeholder: "Cash (the Cash head)", title: "Closing balance of",
    clearLabel: "Cash (the Cash head)",
    onPick: id => { const l = state.dispLedgers.find(x => x.id === id); setDisplay({ calacc: id || "", calaccName: l ? l.name : "" }).catch(e => toast(niceError(e))); render(); } });
}

// ACTIVITY LOG (migration 070): sign-ins and screens opened, for the Activity log (administrator / manager). Fire and forget:
// a failure never stops the app. A screen is logged at most once in 10 minutes per company (the database checks it too).
const actOpened = {};
function logAct(kind, area, title, company) {
  if (!state.me || !state.me.active) return;
  sb.rpc("log_activity", { p_kind: kind, p_area: area, p_title: title, p_company: company || null }).then(() => {}, () => {});
}
function logOpen(id) {
  const p = PAGES.find(x => x.id === id); if (!p || !state.me || !state.me.active) return;
  const co = p.needsCompany && state.company ? state.company.id : null, k = id + "|" + (co || ""), now = Date.now();
  if (actOpened[k] && now - actOpened[k] < 600000) return;
  actOpened[k] = now; logAct("open", "Screen", p.label, co);
}
function logSignin() {
  const k = "act-signin:" + state.me.user_id;
  try { if (sessionStorage.getItem(k)) return; sessionStorage.setItem(k, "1"); } catch (e) {}
  const ua = navigator.userAgent || "", dev = /Android/i.test(ua) ? "Android" : /iPhone|iPad/i.test(ua) ? "iPhone / iPad" : /Windows/i.test(ua) ? "Windows"
    : /Mac OS/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : "Other";
  const br = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "browser";
  logAct("signin", "Sign-in", dev + " · " + br + (window.innerWidth < 761 ? " (phone size)" : ""));
}
// OFFLINE START (owner: "Offline phone entry"; agentcoll.js): after each start-up WITH the signal the person, workspace,
// layout, companies and years are kept on the phone ("boot:<user>"); with NO signal the app starts from that copy
// (state.offline), opens My collections (receipts wait on the phone and are sent by themselves) and shows the 📴 strip;
// when the signal is back everything is loaded afresh.
const bootKey = () => "boot:" + (state.session && state.session.user ? state.session.user.id : "");
const isNetErr = e => !navigator.onLine || /failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(String((e && (e.message || e.details)) || e || ""));
function offlineStart() {
  let b = null; try { b = JSON.parse(localStorage.getItem(bootKey()) || "null"); } catch (e) {}
  if (!b || !b.me) return false;
  state.offline = true;
  state.me = b.me; state.ws = b.ws || null; state.layout = b.layout || {}; state.companies = b.companies || []; state.years = b.years || [];
  setSideUser(state.me.user_id || state.session.user.id);
  useWorkspaceSettings(state.ws && state.ws.settings || null, null);
  setAllow(state.me.role === "admin" || state.me.can_print !== false, state.me.role === "admin" || state.me.can_excel !== false);
  startLang(getSides().lang, () => Promise.resolve([]), () => true);   // offline: the words only (no customer names fetched)
  let saved = null; try { saved = localStorage.getItem(workKey()); } catch (e) {}
  state.company = state.companies.find(c => c.id === saved && c.active) || null;
  if (!state.company) { const t = companyTree(false); state.picking = t.length > 0; }
  if (state.company && PAGES.find(p => p.id === "agentcoll" && pageAllowed(p))) state.page = "agentcoll";
  return true;
}
async function backOnline() {
  if (!state.offline || !navigator.onLine) return;
  const { data } = await sb.auth.getSession();
  if (!data.session) return;                         // still no answer: try again with the next "online"
  state.session = data.session; const page = state.page;
  await loadMe();
  if (!state.offline) { state.page = page; toast("Back online"); render(); }
}
window.addEventListener("online", () => setTimeout(backOnline, 1500));
function signOut() {
  const n = agentColl.queue().length;
  if (n && !confirm(n + " receipt(s) on this phone are not sent yet. They stay on this phone and are sent when you sign in again here. Sign out?")) return;
  setTabWs(null);
  sb.auth.signOut();
}
async function loadMe() {
  const { data, error } = await sb.from("app_users").select("*").eq("user_id", state.session.user.id).maybeSingle();
  if (error && isNetErr(error) && offlineStart()) return;
  state.offline = false;
  state.me = data || { user_id: state.session.user.id, email: state.session.user.email, role: "viewer", active: false };
  setSideUser(state.me.user_id || state.session.user.id);   // the old per-user sides / language on this device (until the workspace has them)
  if (error) console.error(error);
  state.ws = null;
  if (state.me.active) {
    const [w, lay] = await Promise.all([sb.rpc("my_workspace"), sb.rpc("ui_layout")]);
    if (!w.error) { state.ws = w.data; setTabWs(state.ws && state.ws.id); }
    state.layout = lay.error ? {} : lay.data || {};     // (database not updated yet: the standard layout)
    logSignin();
    if (state.ws && state.ws.acting) state.me.role = "admin";   // the owner sets up a customer's workspace as its administrator
    else if (state.ws && state.ws.role) state.me.role = state.ws.role;   // the role in THIS workspace (a member of another one, migration 088)
    // Print / Excel allowed for this login (migration 149; an administrator and the owner always)
    { const free = state.me.role === "admin" || (state.ws && (state.ws.owner || state.ws.acting || state.ws.role === "admin"));
      setAllow(free || state.me.can_print !== false, free || state.me.can_excel !== false); }
    // the Settings screen's choices belong to the workspace (migration 035); only the administrator saves them
    if (state.ws && state.ws.settings) {   // (no settings key = database not updated yet: keep the device's own)
      const isAdmin = state.me.role === "admin";
      const save = isAdmin ? async patch => { const r = await sb.rpc("set_app_settings", { p_settings: patch }); if (r.error) throw r.error; if (state.ws && r.data) state.ws.settings = r.data; return r.data; } : null;
      let set = state.ws.settings || {};
      // first time: an administrator's own device choices start the workspace's settings
      // (not the Dr / Cr words: an old device kept "en" only because it was the old default; the default is now Dr / Cr)
      const seed = deviceWsValues(); delete seed.words;
      if (isAdmin && !state.ws.acting && !Object.keys(set).length && Object.keys(seed).length) {
        try { set = await save(seed) || set; } catch (e) { console.error(e); }
      }
      // STATEMENT SIDES ARE WORKSPACE SETTINGS (migration 118; the language is per user again): the first administrator who
      // opens the workspace after the change starts them from their own old choice on this device
      const mySides = localSides(), sideSeed = {};
      SIDE_KEYS.forEach(k => { if (typeof mySides[k] === "string" && !(k in set)) sideSeed[k] = mySides[k]; });
      if (isAdmin && !state.ws.acting && Object.keys(sideSeed).length && !SIDE_KEYS.some(k => k in set)) {
        try { set = await save(sideSeed) || set; } catch (e) { console.error(e); }
      }
      useWorkspaceSettings(set, save);
    } else useWorkspaceSettings(null, null);
    // the language (this person's own, on this device); in Tamil the customers' Tamil names show, except on the Customers screen itself
    startLang(getSides().lang, () => sb.from("parties").select("name,name_ta").not("name_ta", "is", null).then(r => r.data || []), () => state.view === "parties");
    try {
      await loadCompanies();
      let saved = null; try { saved = localStorage.getItem(workKey()) || (state.ws && !state.ws.acting ? localStorage.getItem(WORK_KEY_BASE) : null); } catch (e) {}
      state.company = state.companies.find(c => c.id === saved && c.active) || null;
      if (!state.company) { const t = companyTree(false); state.picking = t.length > 0; }
    } catch (e) { console.error(e); }
    try { localStorage.setItem(bootKey(), JSON.stringify({ at: new Date().toISOString(), me: state.me, ws: state.ws, layout: state.layout,
      companies: state.companies, years: state.years })); } catch (e) {}
    agentColl.sync(true);                              // receipts kept on this phone (no signal earlier): send them now
  }
}
async function start() {
  if (configured) {
    const { data } = await sb.auth.getSession();
    state.session = data.session;
    // no signal and the sign-in is older than an hour: it cannot be renewed now, but it is still on the phone; start
    // offline with it (nothing can reach the database anyway); it is renewed when the signal is back (backOnline)
    if (!state.session && !navigator.onLine) try {
      const k = Object.keys(localStorage).find(x => /^sb-.*-auth-token$/.test(x)), v = k && JSON.parse(localStorage.getItem(k));
      if (v && v.user && v.refresh_token) state.session = v;
    } catch (e) {}
    if (state.session) state.ui = seedUi();   // the last used choices of this tab (keptUi), e.g. after ⟳ Update
    if (state.session) await loadMe();
    sb.auth.onAuthStateChange(async (ev, session) => {
      // The sign-in is renewed by itself: every hour (TOKEN_REFRESHED) and each time the browser tab or window is
      // shown again (supabase-js reports SIGNED_IN then). The same person stays signed in, so keep the screen as it
      // is (open ledger, report, unsaved entries); only a sign-out or another person starts afresh.
      const sameUser = session && state.session && state.session.user && session.user && session.user.id === state.session.user.id;
      if (sameUser && ev !== "SIGNED_OUT" && ev !== "USER_DELETED") { state.session = session; return; }
      state.session = session; state.me = null; state.ui = seedUi(); state.company = null; state.companies = []; state.picking = false;
      Object.keys(cache).forEach(k => delete cache[k]);
      if (session) await loadMe();
      render();
    });
  }
  render();
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
  watchUpdates();
  initNoteTips();     // 181 the short loan note's card (hover / tap ⓘ)
  initAmountHelp();   // every money box: the figure in words while typing; 50K / 1.5L / 2C
}
// "Auto" text size follows the window width; re-draw when it changes
let lastZoom = window.appZoom;
window.addEventListener("resize", () => { applyDisplay(); if (window.appZoom !== lastZoom) { lastZoom = window.appZoom; render(); } });
// PHONE BACK (owner, 29/12/2026: "In Mobile screen, pop up wont work. Make it like screen with < back button. Check in all
// the areas, Back button. I tried in Collection entry loading due list, i can't go back"): on a phone (< 761 px)
// (1) every pop-up (.sheet.cpop: Dues / Receipts / Loan detail / report lists ...) is a FULL SCREEN with "‹ Back" at the top
//     (phoneBackBtns: the button presses the pop-up's own ✕, so each screen's own closing runs; the ✕ is hidden);
// (2) the phone's own BACK key never leaves the app by mistake: one history entry is kept; Back = close the top sheet /
//     pick list / menu (its ✕ / Close / Cancel, else Esc), else the screen's "‹ Back to …" button, else Home (goHome asks
//     first about unsaved work); on Home a second Back leaves the app
const isPhone = () => window.innerWidth < 761;
// NO POP-UPS ON THE PHONE (owner, 29/12/2026: "In phones, we need to avoid pop ups, instead show it with < back"): every
// other sheet over the screen (pick lists, forms, the narration box, Quick entries, Aa, calendar day cards ...) is a full
// screen too, with a top bar "‹ Back · <its title>" (closeLayer: its own ✕ / Cancel / Close, else Esc); the short
// "Changes not saved?" questions (.leave-sheet) stay small boxes, so a choice cannot be skipped by mistake
function phoneFull(root) {
  const ms = root.matches && root.matches(".modal") ? [root] : root.querySelectorAll ? root.querySelectorAll(".modal") : [];
  ms.forEach(m => { const sh = m.querySelector(":scope > .sheet"); if (!sh || sh.classList.contains("cpop") || sh.classList.contains("ph-full")) return;
    if (sh.classList.contains("leave-sheet") && !sh.classList.contains("new-sheet")) return;
    sh.classList.add("ph-full"); m.classList.add("ph-fullm");
    if (sh.querySelector(".ph-back")) return;
    const back = () => h("button", { class: "cp-back ph-back", "aria-label": "Back", onclick: e => { e.stopPropagation(); closeLayer(m); } }, "‹ Back");
    // a sheet with its own title line: ‹ Back goes at its start and the line stays on top
    const own = [...sh.children].slice(0, 2).find(c => c.matches(".pk-head, .qe-head, .disp-head, .fw-head, .le-head, .cv-head") || (c.tagName === "DIV" && c.querySelector(":scope > h2, :scope > h3")));
    if (own) { own.classList.add("ph-own"); own.prepend(back()); return; }
    const first = sh.firstElementChild, ownT = first && first.matches("h2, h3") ? first : null;
    const t = ownT || sh.querySelector("h2, h3, b"), title = t ? t.textContent.trim().slice(0, 60) : "";
    if (ownT) ownT.classList.add("ph-hide");
    sh.prepend(h("div", { class: "ph-bar" }, h("button", { class: "cp-back ph-back", "aria-label": "Back", onclick: e => { e.stopPropagation(); closeLayer(m); } }, "‹ Back"),
      h("b", { class: "ph-bt" }, title))); });
}
function phoneBackBtns(root) {
  if (!isPhone() || !root || !root.querySelectorAll) return;
  phoneFull(root);
  const hds = root.matches && root.matches(".cpop .cp-hd") ? [root] : root.querySelectorAll(".cpop .cp-hd");
  hds.forEach(hd => { if (hd.querySelector(".cp-back")) return;
    const x = [...hd.querySelectorAll("button")].reverse().find(b => /^\s*(✕|×|x)\s*$/i.test(b.textContent)) || hd.querySelector("button:last-of-type");
    if (!x) return;
    x.classList.add("cp-x-ph");
    hd.prepend(h("button", { class: "cp-back", "aria-label": "Back", onclick: e => { e.stopPropagation(); x.click(); } }, "‹ Back")); });
}
// FROZEN POP-UP HEADER (owner, 29/12/2026: "In all pop ups, while scrolling down, I can't close. Close button / heading
// not visible. I need header to be frozen"): every .sheet.cpop (laptop and phone) keeps its title line (✕ / ‹ Back), the
// line under it, the figure chips and the table's column headings on top while the lines scroll (sticky; the tops are
// measured once the sheet is drawn)
function stickPop(sheet) {
  if (!sheet || !sheet.isConnected || !sheet.offsetHeight) return;
  // only a sheet that scrolls itself: a pick list (.mp-sheet) keeps its own heading and scrolls its own list box, so a
  // top measured here would push its column headings down over the rows (owner, 30/12/2026: customer search in Loan edit)
  if (getComputedStyle(sheet).overflowY === "hidden" || sheet.classList.contains("mp-sheet")) return;
  const scroller = el => { for (let p = el.parentElement; p && p !== sheet; p = p.parentElement) { const o = getComputedStyle(p).overflowY; if (o === "auto" || o === "scroll") return p; } return sheet; };
  // layout units (offsetTop / offsetHeight), not screen pixels: the text size (Aa) zooms the page
  const rel = el => { let t = 0; while (el && el !== sheet) { t += el.offsetTop; el = el.offsetParent; if (el && !sheet.contains(el)) return null; } return t; };
  // + the Collections Load tabs and day buttons (owner, 30/12/2026: "Buttons hidden": the frozen chips line slid over them)
  const head = [...sheet.children].filter(e => e.matches(".cp-hd, .cp-sub, .cp-chips, .lr-chips, .cdl-kind, .cdl-days"));
  if (!head.length || rel(head[0]) == null) return;
  const base = rel(head[0]), pt = parseFloat(getComputedStyle(sheet).paddingTop) || 0;
  let bottom = 0;
  head.forEach((e, i) => { const t = rel(e) - base, nx = head[i + 1], sh = [];
    Object.assign(e.style, { position: "sticky", top: t + "px", zIndex: 4, background: "var(--card)" });
    bottom = Math.max(bottom, t + e.offsetHeight);
    if (i === 0 && pt) sh.push("0 -" + pt + "px 0 var(--card)");
    if (nx) { const gap = rel(nx) - base - (t + e.offsetHeight); if (gap > 0) sh.push("0 " + gap + "px 0 var(--card)"); }
    if (sh.length) e.style.boxShadow = sh.join(","); });
  // the column headings: right under the frozen lines (or where they are, when the table starts lower)
  // only a single list (a table straight in the sheet or its body); tables side by side (Loan detail) scroll as they are
  sheet.querySelectorAll("table").forEach(t => { const th0 = t.querySelector("thead th"); if (!th0 || t.closest(".cp-two, .lr-side") || scroller(t) !== sheet) return;
    const at = rel(th0), top = at == null ? bottom : Math.max(bottom, Math.min(at - base, bottom));
    t.querySelectorAll("thead th").forEach(th => { th.style.position = "sticky"; th.style.top = top + "px"; th.style.zIndex = 3;
      if (getComputedStyle(th).backgroundColor === "rgba(0, 0, 0, 0)") th.style.background = "var(--card)"; }); });
}
function stickAll(root) { const ss = root.matches && root.matches(".sheet.cpop") ? [root] : root.querySelectorAll ? root.querySelectorAll(".sheet.cpop") : [];
  ss.forEach(x => requestAnimationFrame(() => { stickPop(x); setTimeout(() => stickPop(x), 300); })); }
new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (isPhone()) phoneBackBtns(n); stickAll(n); } })
  .observe(document.body, { childList: true, subtree: true });
function closeTopLayer() {
  const ms = [...document.querySelectorAll(".modal, .calc-panel")].filter(m => m.isConnected && m.offsetParent !== null || getComputedStyle(m).position === "fixed");
  const m = ms[ms.length - 1]; if (!m) return false;
  return closeLayer(m);
}
function closeLayer(m) {
  const bs = [...m.querySelectorAll("button")].filter(x => !x.classList.contains("ph-back"));
  const b = m.querySelector(".cp-back:not(.ph-back)") || bs.find(x => /^\s*(✕|×)\s*$/.test(x.textContent) || /^(close|back)$/i.test(x.getAttribute("aria-label") || ""))
    || bs.find(x => /^\s*(Cancel|Close|Keep working)\s*$/i.test(x.textContent));
  if (b) { b.click(); if (!m.isConnected) return true; }
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  if (m.isConnected) m.remove();
  return true;
}
let backGuard = false;
function armBackNow() { try { history.pushState({ fxBack: 1 }, ""); backGuard = true; } catch (e) { /* ignore */ } }
function armBack() { if (!isPhone() || backGuard) return; try { history.pushState({ fxBack: 1 }, ""); backGuard = true; } catch (e) { /* ignore */ } }
window.addEventListener("popstate", () => {
  if (switching) { backGuard = false; armBackNow(); return; }   // no Back while a workspace opens
  if (!backGuard) return; backGuard = false;
  if (!isPhone()) return;
  if (state.display) { state.display = false; render(); armBack(); return; }
  if (closeTopLayer()) { armBack(); return; }
  const bb = [...document.querySelectorAll(".main .back-btn")].find(b => !b.closest(".modal") && b.offsetParent !== null);
  if (bb) { bb.click(); armBack(); return; }
  const home = agentMode() ? "agentcoll" : "dashboard";
  if (state.session && state.page !== home) { armBack(); goHome(); return; }
  toast("Press Back again to close the app");   // on Home: the next Back leaves
});
document.addEventListener("click", armBack, true); document.addEventListener("touchstart", armBack, { capture: true, passive: true });
start();
