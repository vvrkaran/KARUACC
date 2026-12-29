// Dashboard: Balance Sheet, Working Capital, Profit & Loss as on one date.
// Each statement shows its GROUPS (closed); tap a group to open its accounts (A/C heads); tap an account to see
// its ledger; tap a ledger line to see the whole voucher / journal behind it. A path at the top goes back.
// The database adds up (rpt_balances, rpt_prior_pl, rpt_ledger, rpt_entry); this file only lays it out.
import { excelBtn } from "./excel.js";   // ⬇ Excel beside Print (Alt+X)
import { printAsk } from "./print.js";   // Print: leave out private details when the screen has any
import { sideSwap, getDisplay, arrangeNegatives, ledgerLine, voucherName, dcWords, nf, nfu, unitNote } from "./display.js";
import { makeCalendar } from "./calendar.js";
import { dateBox } from "./datebox.js";
export function makeDashboardPage(env) {
  const { h, sb, state, render, niceError, years } = env;
  const pad = n => String(n).padStart(2, "0");
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const fmtD = d => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "");
  const r2 = n => Math.round(Number(n || 0) * 100) / 100;
  const fig = n => nf(Math.abs(r2(n)), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = n => (r2(n) === 0 ? "" : fig(n));
  // the statements (sides, tiles) follow Settings > Figures > Show in (lakhs etc.); ledgers and entries stay in rupees
  const figU = n => nfu(Math.abs(r2(n)), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const signed = n => (r2(n) < 0 ? "(" + figU(n) + ")" : figU(n));
  const drcr = n => { const v = r2(n); return v === 0 ? "0.00" : fig(v) + (v > 0 ? " " + dcWords().dr : " " + dcWords().cr); };
  const VIEWS = { bs: "Balance Sheet", wc: "Working Capital", pl: "Profit & Loss", cal: "Calendar" };
  const cal = makeCalendar({ h, sb, render, niceError, canAdd: () => env.canOpenVouchers() && state.me && ["admin", "manager", "agent"].includes(state.me.role), openVoucher: (d, m, id, add) => env.openVoucher(d, m, id, add, backLabel()), canOpen: () => env.canOpenVouchers(),
    canPage: id => !!(env.canPage && env.canPage(id)), openLoans: d => env.openLoans(d), openCollections: d => env.openCollections(d) });
  // the Cash / Bank book opened from here shows "‹ Back to <this step>" (the Dashboard keeps its path)
  const backLabel = () => { const ui = state.ui.dash; if (!ui) return "Dashboard";
    const top = ui.stack[ui.stack.length - 1];
    return top ? (top.t === "books" ? (top.day ? "the books of " + top.label : top.label) : top.label) : ui.view === "cal" ? "the calendar" : "Dashboard"; };

  // ---------- figures -> sides of sections -> groups -> accounts ----------
  // rows: [{ id, name, code, group_id, group_name, chart_code, chart_name, ord, amt }]
  function tree(rows) {
    const secs = [];
    for (const r of rows.slice().sort((a, b) => a.ord - b.ord)) {
      let s = secs.find(x => x.code === r.chart_code); if (!s) secs.push(s = { code: r.chart_code, name: r.chart_name, groups: [], total: 0 });
      const gid = r.group_id || "none:" + r.chart_code;
      let g = s.groups.find(x => x.id === gid); if (!g) s.groups.push(g = { id: gid, name: r.group_name, accs: [], total: 0 });
      g.accs.push(r); g.total = r2(g.total + r.amt); s.total = r2(s.total + r.amt);
    }
    return { secs, extra: [], total: r2(secs.reduce((a, s) => a + s.total, 0)) };
  }
  const addLine = (side, name, amt, note) => { side.extra.push({ name, amt, note }); side.total = r2(side.total + amt); };

  function balRows(data, which, amtOf) {
    return data.rows.filter(which).map(r => ({ id: r.ledger_id, name: r.ledger_name, code: r.ledger_code, group_id: r.group_id, group_name: r.group_name,
      chart_code: r.chart_code, chart_name: r.chart_name, ord: r.chart_ord, close: r2(r.closing), tpl: r.report_type === "TPL" }))
      .map(x => ({ ...x, amt: amtOf ? amtOf(x) : x.close }));
  }
  const isPL = r => r.report_type !== "BS" || r.nature === "Income" || r.nature === "Expense";

  function computeBS(data) {
    const bs = balRows(data, r => !isPL(r));
    const A = [], L = [];
    for (const x of bs) {
      if (x.chart_code === "1" || x.chart_code === "2") A.push({ ...x, amt: x.close });
      else if (["3", "4", "5"].includes(x.chart_code)) L.push({ ...x, amt: -x.close });
      else (x.close >= 0 ? A : L).push({ ...x, amt: Math.abs(x.close), chart_code: "x", chart_name: "Not in a group", ord: 99 });
    }
    const [L2, A2] = arrangeNegatives(L, A, getDisplay().neg);
    const sA = tree(A2), sL = tree(L2);
    const profit = r2(-data.rows.filter(isPL).reduce((a, r) => a + Number(r.closing), 0));
    const prior = r2(-Number(data.prior || 0));
    const put = (amt, p, l) => { if (r2(amt) === 0) return; if (amt > 0) addLine(sL, p, amt, "pl"); else addLine(sA, l, -amt, "pl"); };
    put(profit, "Net Profit (this year)", "Net Loss (this year)");
    put(prior, "Profit of earlier years (not yet closed to Capital)", "Loss of earlier years (not yet closed to Capital)");
    const diff = r2(sA.total - sL.total);
    if (diff > 0) addLine(sL, "Difference in opening balances", diff, "diff"); else if (diff < 0) addLine(sA, "Difference in opening balances", -diff, "diff");
    return { left: ["Liabilities", sL], right: ["Assets", sA], diff, total: sA.total, profit };
  }
  function computeWC(data) {
    const wc = balRows(data, r => r.subtype === "WC" && r.report_type === "BS");
    const L0 = wc.filter(x => x.chart_code === "3").map(x => ({ ...x, amt: -x.close })), A0 = wc.filter(x => x.chart_code === "1").map(x => ({ ...x, amt: x.close }));
    const [L2, A2] = arrangeNegatives(L0, A0, getDisplay().neg);
    const sA = tree(A2), sL = tree(L2);
    const ca = r2(A0.reduce((a, x) => a + x.amt, 0)), cl = r2(L0.reduce((a, x) => a + x.amt, 0)), net = r2(ca - cl);
    if (net >= 0) addLine(sL, "Working Capital", net, "wc"); else addLine(sA, "Working Capital (shortfall)", -net, "wc");
    return { left: ["Current Liabilities", sL], right: ["Current Assets", sA], net, ratio: cl > 0 ? ca / cl : null };
  }
  function computePL(data) {
    const all = balRows(data, isPL).filter(x => x.amt !== 0);
    const trade = all.filter(x => x.tpl), pl = all.filter(x => !x.tpl);
    const dr = list => tree(list.filter(x => x.amt > 0)), cr = list => tree(list.filter(x => x.amt < 0).map(x => ({ ...x, amt: -x.amt })));
    const out = [];
    let gp = 0;
    if (trade.length) {
      const L = dr(trade), R = cr(trade); gp = r2(R.total - L.total);
      if (gp >= 0) addLine(L, "Gross Profit c/d", gp, "pl"); else addLine(R, "Gross Loss c/d", -gp, "pl");
      out.push({ title: "Trading Account", kind: "pl", left: [dcWords().dr, L], right: [dcWords().cr, R] });
    }
    const L = dr(pl), R = cr(pl);
    if (trade.length) { if (gp >= 0) addLine(R, "Gross Profit b/d", gp, "pl"); else addLine(L, "Gross Loss b/d", -gp, "pl"); }
    const np = r2(R.total - L.total);
    if (np >= 0) addLine(L, "Net Profit", np, "pl"); else addLine(R, "Net Loss", -np, "pl");
    out.push({ title: trade.length ? "Profit & Loss Account" : "", kind: "pl", left: [dcWords().dr + " (Expenses)", L], right: [dcWords().cr + " (Income)", R] });
    return { blocks: out, np, empty: !all.length };
  }

  // ---------- drawing a statement ----------
  function sideEl(ui, title, s, total) {
    const open = ui.open[ui.view] ||= {};
    const rows = [];
    for (const sec of s.secs) {
      const own = s.secs.filter(x => !/m$/.test(x.code)).length;     // moved groups ("...m") get no heading of their own
      if (!/m$/.test(sec.code) && (own > 1 || sec.code === "x")) rows.push(h("div", { class: "dsh-r sec" }, h("span", { class: "nm" }, sec.name), h("span", { class: "am" }, signed(sec.total))));
      for (const g of sec.groups) {
        const isOpen = g.id in open ? !!open[g.id] : getDisplay().groups === "open";
        rows.push(h("div", { class: "dsh-r grp click" + (isOpen ? " open" : ""), role: "button", "aria-expanded": isOpen ? "true" : "false",
          onclick: () => { open[g.id] = !isOpen; render(); } },
          h("span", { class: "nm" }, h("span", { class: "tw" }, isOpen ? "▾" : "▸"), g.name),
          h("span", { class: "am" }, signed(g.total))));
        if (isOpen) for (const a of g.accs) rows.push(h("div", { class: "dsh-r acc click", role: "button", onclick: () => openLedger(ui, a.id, a.name) },
          h("span", { class: "nm" }, a.name), h("span", { class: "am" }, signed(a.amt))));
      }
    }
    if (!s.secs.length) rows.push(h("div", { class: "dsh-r" }, h("span", { class: "nm s" }, "Nothing here")));
    for (const x of s.extra) rows.push(h("div", { class: "dsh-r line " + (x.note || "") }, h("span", { class: "nm" }, x.name), h("span", { class: "am" }, figU(x.amt))));
    return h("div", { class: "dsh-side" }, h("div", { class: "stm-h" }, title), rows,
      h("div", { class: "dsh-r tot" }, h("span", { class: "nm" }, "Total"), h("span", { class: "am" }, figU(total))));
  }
  function blockEl(ui, b) {
    const t = Math.max(b.left[1].total, b.right[1].total);
    // the user's own left / right choice (Settings > Just for you): P&L / Trading blocks have a Dr / Cr left title, the others are Balance Sheet / Working Capital
    const [l, r] = sideSwap(b.kind || "bs") ? [b.right, b.left] : [b.left, b.right];
    return h("div", { class: "card dsh-blk" }, b.title && h("div", { class: "stm-title" }, b.title),
      h("div", { class: "dsh-grid" }, sideEl(ui, l[0], l[1], t), sideEl(ui, r[0], r[1], t)));
  }


  // ---------- drilling ----------
  function openLedger(ui, id, name) { ui.stack = [{ t: "ledger", id, name }]; ui.lkey = ""; window.scrollTo(0, 0); render(); }
  function openEntry(ui, type, sid, label) { ui.stack = ui.stack.filter(s => s.t !== "entry").concat([{ t: "entry", type, sid, label }]); ui.ekey = ""; window.scrollTo(0, 0); render(); }

  // CLOSING BALANCE ON ITS SIDE (owner: "move closing balance to the correct side Dr / Cr"): under the Dr column when
  // the balance is Dr (or 0), under Cr when it is Cr, no Dr / Cr word there; the Balance cell stays empty. Phone (the Dr / Cr
  // columns are hidden): the balance with its word in the amount spot, as before.
  const closeRow = (c, fmt) => { const v = Number(c) || 0, cr = v < 0;
    return h("div", { class: "lg-r tot lg-close" }, h("span", { class: "dt" }), h("span", { class: "ds" }, "Closing balance"),
      h("span", { class: "am dr w" }, cr ? "" : fmt(v)), h("span", { class: "am cr w" }, cr ? fmt(-v) : ""),
      h("span", { class: "am n" }, drcr(c)), h("span", { class: "am bl" }, "")); };
  function ledgerEl(ui, d) {
    let bal = Number(d.opening);
    const body = d.rows.map(r => { bal = r2(bal + Number(r.dr) - Number(r.cr));
      const L = ledgerLine(r);
      const label = (r.type === "voucher" ? voucherName(r.book, r.vtype === "bv") : r.type === "journal" ? "Journal " + (r.jno || "") : r.ref) + " · " + fmtD(r.date);
      // a Cash / Bank book line opens its book day; a GROUP entry (loan, journal, collection ...) only with the setting "Drill down"
      const go = r.source_id && (r.type === "voucher" || getDisplay().grpdrill === "on") ? () => openEntry(ui, r.type, r.source_id, label) : null;
      return h("div", { class: "lg-r ent" + (go ? " click" : ""), role: go ? "button" : null, onclick: go },
        h("span", { class: "dt" }, fmtD(r.date)),
        h("span", { class: "ds" }, L.main, L.tag && h("span", { class: "vtag" }, L.tag), r.narration && h("span", { class: "s rp-nr" + (r.type === "loan" ? " lo" : ""), style: "display:block" }, r.narration)),
        h("span", { class: "am dr w" }, money(r.dr)), h("span", { class: "am cr w" }, money(r.cr)),
        h("span", { class: "am n " + (Number(r.dr) ? "dr" : "cr") }, (Number(r.dr) ? dcWords().dr + " " + fig(r.dr) : dcWords().cr + " " + fig(r.cr))),
        h("span", { class: "am bl" }, drcr(bal))); });
    return h("div", { class: "card lg" },
      h("div", { class: "lg-h" }, h("b", {}, d.ledger.name), h("span", { class: "s" }, (d.ledger.group ? d.ledger.group + " · " : "") + fmtD(ui.from) + " to " + fmtD(ui.asof))),
      h("div", { class: "lg-r head" }, h("span", { class: "dt" }, "Date"), h("span", { class: "ds" }, "Particulars"), h("span", { class: "am w" }, dcWords().dr), h("span", { class: "am w" }, dcWords().cr), h("span", { class: "am n" }, "Amount"), h("span", { class: "am bl" }, "Balance")),
      h("div", { class: "lg-r" }, h("span", { class: "dt" }), h("span", { class: "ds" }, h("b", {}, "Opening balance")), h("span", { class: "am w" }), h("span", { class: "am w" }), h("span", { class: "am n" }), h("span", { class: "am bl" }, drcr(d.opening))),
      body.length ? body : h("div", { class: "s", style: "padding:10px 4px" }, "No entries in this period."),
      h("div", { class: "lg-r tot" }, h("span", { class: "dt" }), h("span", { class: "ds" }, "Period total"), h("span", { class: "am dr w" }, fig(d.dr)), h("span", { class: "am cr w" }, fig(d.cr)), h("span", { class: "am n" }, dcWords().dr + " " + fig(d.dr) + " · " + dcWords().cr + " " + fig(d.cr)), h("span", { class: "am bl" }, "")),
      closeRow(d.closing, fig),
      body.length ? h("div", { class: "s noprint", style: "margin-top:8px" }, getDisplay().grpdrill === "on" ? "Tap a line to see the whole entry." : "Tap a Cash / Bank book line to see that day's entry.") : null);
  }

  async function openBill(path) {
    const w = window.open("", "_blank");
    const { data, error } = await sb.storage.from("bills").createSignedUrl(path, 300);
    if (error) { if (w) w.close(); alert(niceError(error)); return; }
    if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
  }

  function entryEl(ui, e) {
    const els = [];
    if (e.voucher) {
      const v = e.voucher; let i = 0, o = 0;
      const lines = v.lines.map(l => { if (l.direction === "IN") i += Number(l.amount); else o += Number(l.amount);
        return h("div", { class: "dsh-v" },
          h("span", { class: "no" }, l.line_no),
          h("span", { class: "nm click", role: "button", onclick: () => openLedger(ui, l.ledger_id, l.ledger_name) }, l.ledger_name,
            l.narration && h("span", { class: "s nar" }, l.narration)),
          h("span", { class: "am" }, l.direction === "IN" ? fig(l.amount) : ""), h("span", { class: "am" }, l.direction === "OUT" ? fig(l.amount) : ""),
          h("span", { class: "bl" }, l.bill_path ? h("button", { class: "lnk", title: "Open the bill", onclick: () => openBill(l.bill_path) }, "📎") : "")); });
      const canOpen = v.company_id === state.company.id && env.canOpenVouchers();
      els.push(h("div", { class: "card" },
        h("div", { class: "lg-h" }, h("b", {}, (v.book_kind === "Bank" ? "Bank book - " : "Cash book - ") + v.book, getDisplay().books !== "cash" && h("span", { class: "vtag" }, v.book_kind === "Bank" ? "bv" : "cv")), h("span", { class: "s" }, fmtD(v.date) + (ui.branches ? " · " + v.company : ""))),
        h("div", { class: "dsh-v head" }, h("span", { class: "no" }, "No"), h("span", { class: "nm" }, "Particulars"), h("span", { class: "am" }, dcWords().dr + " (received)"), h("span", { class: "am" }, dcWords().cr + " (paid)"), h("span", { class: "bl" }, "")),
        lines,
        h("div", { class: "dsh-v tot" }, h("span", { class: "no" }), h("span", { class: "nm" }, "Total of this entry"), h("span", { class: "am" }, fig(i)), h("span", { class: "am" }, fig(o)), h("span", { class: "bl" })),
        canOpen && h("div", { class: "row noprint", style: "margin-top:10px" }, h("button", { class: "btn sec", onclick: () => env.openVoucher(v.date, v.book_kind === "Bank" ? "BANK" : "CASH", v.book_id, null, backLabel()) }, "Open in the Cash / Bank book"))));
    }
    // a cash / bank voucher shows only the book above (no "posted to the accounts" list)
    if (e.voucher) return els;
    // journals, loans, openings: the accounts they posted to
    let dr = 0, cr = 0;
    const rows = e.rows.map(r => { dr += Number(r.dr); cr += Number(r.cr);
      return h("div", { class: "dsh-p" },
        h("span", { class: "nm click", role: "button", onclick: () => openLedger(ui, r.ledger_id, r.ledger_name) }, r.ledger_name + (ui.branches ? " · " + r.company : ""),
          r.narration && h("span", { class: "s nar" }, r.narration)),
        h("span", { class: "am" }, money(r.dr)), h("span", { class: "am" }, money(r.cr))); });
    els.push(h("div", { class: "card" },
      h("div", { class: "lg-h" }, h("b", {}, e.ref), h("span", { class: "s" }, e.rows.length ? fmtD(e.rows[0].date) : "", e.narration ? " · " + e.narration : "")),
      h("div", { class: "dsh-p head" }, h("span", { class: "nm" }, "Account"), h("span", { class: "am" }, dcWords().dr), h("span", { class: "am" }, dcWords().cr)),
      rows,
      h("div", { class: "dsh-p tot" }, h("span", { class: "nm" }, "Total"), h("span", { class: "am" }, fig(dr)), h("span", { class: "am" }, fig(cr))),
      h("div", { class: "s noprint", style: "margin-top:8px" }, "Tap an account to see its ledger.")));
    return els;
  }

  // ---------- page ----------
  // only = "fin": the Statements screen of its own (menu Statements): Balance Sheet / Working Capital / P&L, no tabs
  return function dashboardPage(only) {
    const co = state.company, fixed = only === "fin";
    // a kept part (app.js keptUi: the calendar month, the statement) is filled up with the defaults
    const ui = fixed ? (state.ui.stmts = state.ui.stmts && state.ui.stmts.stack ? state.ui.stmts : { view: getDisplay().start || "bs", fin: getDisplay().start || "bs", open: {}, stack: [], branches: false, ...(state.ui.stmts || {}) })
      : (state.ui.dash = state.ui.dash && state.ui.dash.stack ? state.ui.dash : { view: "cal", fin: getDisplay().start, open: {}, stack: [], branches: false, ...(state.ui.dash || {}) });
    if (ui.coId !== co.id) Object.assign(ui, { coId: co.id, asof: null, data: null, key: "", calc: null, error: "", stack: [], open: {}, branches: false, ledger: null, entry: null });

    // TABS in the owner's order (Settings > Menu & Dashboard); the first opens. "cal" = Calendar, "statements" =
    // the statements below, any other = that screen drawn inside the Dashboard (its own data and keys).
    const tabsList = fixed ? [] : env.dashTabs();
    // the first tab: Settings > Dashboard > Opens on (dashfirst, per workspace) when that tab is shown, else the first one
    if (!fixed && !tabsList.some(t => t.id === ui.tab)) { const want = getDisplay().dashfirst; ui.tab = (tabsList.find(t => t.id === want) || tabsList[0]).id; ui.view = ui.tab === "cal" ? "cal" : (ui.fin || "bs"); ui.stack = []; }
    if (!fixed && ui.tab === "cal") ui.view = "cal";
    if (!fixed && ui.tab === "statements" && ui.view === "cal") ui.view = ui.fin || "bs";
    if (fixed && ui.view === "cal") ui.view = ui.fin || "bs";
    const tabBtn = t => { const on = ui.tab === t.id;
      return h("button", { class: "dsh-tab" + (on ? " on" : ""), role: "tab", "aria-selected": on ? "true" : "false",
        onclick: () => { if (on) return; ui.tab = t.id; ui.stack = [];
          if (t.id === "cal") ui.view = "cal"; else if (t.id === "statements") ui.view = ui.fin || "bs"; else env.refreshPage(t.id);
          render(); } }, t.label); };
    const tabs = tabsList.length > 1 ? h("div", { class: "dsh-tabs noprint", role: "tablist" }, tabsList.map(tabBtn)) : null;
    // PHONE "Today" tab (app.js dashTabs, web/phonedash.js); on a phone it opens first
    if (!fixed && !ui.phoneSeen && tabsList.some(t => t.id === "today")) { ui.phoneSeen = true; ui.tab = "today"; }
    if (!fixed && ui.tab === "today") { state.view = "dashboard"; return h("div", { class: "dsh-embed pd-page" }, h("div", { class: "dsh-hd noprint" }, h("h2", {}, "Dashboard - " + co.code), tabs), env.phoneToday()); }
    const pg = !fixed && ui.tab !== "cal" && ui.tab !== "statements" ? (tabsList.find(t => t.id === ui.tab) || {}).page : null;
    if (pg) { state.view = pg.id;                     // the screen's keys and window-size checks work as on its own page
      return h("div", { class: "dsh-embed" }, h("div", { class: "dsh-hd noprint" }, h("h2", {}, "Dashboard - " + co.code), tabs), pg.view()); }
    if (!ui.asof) { const t = todayISO(), cy = years.currentYear(co.id); ui.asof = cy ? (t < cy.start_date ? cy.start_date : t > cy.end_date ? cy.end_date : t) : t; }
    const y = years.yearFor(co.id, ui.asof);
    ui.from = y ? y.start_date : null;
    if (!ui.calMonth) ui.calMonth = ui.asof.slice(0, 7);
    if (!fixed) cal.load(ui, co.id);

    // Settings "Statements on the Dashboard: Hide" (dashstmts): no Statements tab (app.js dashTabs), no money figures
    const noFin = !fixed && getDisplay().dashstmts === "hide";
    if (noFin && ui.view !== "cal") { ui.view = "cal"; ui.stack = []; }
    // the statements: one fetch for all three (year start .. as on); only on the Statements tab
    if (ui.view === "cal") { /* the Calendar tab does not fetch the figures */ }
    else if (!y) { ui.error = "No financial year of " + co.name + " covers " + fmtD(ui.asof) + ". Add the year under Companies > Financial years."; ui.calc = null; ui.raw = null; ui.key = ""; }
    else {
      const p = { p_company: co.id, p_from: ui.from, p_to: ui.asof, p_branches: ui.branches }, key = JSON.stringify(p);
      if (key !== ui.key) {
        ui.key = key; ui.error = ""; ui.calc = null; ui.raw = null;
        (async () => {
          const a = await sb.rpc("rpt_balances", p); if (ui.key !== key) return;
          if (a.error) { ui.error = niceError(a.error); render(); return; }
          const b = await sb.rpc("rpt_prior_pl", { p_company: co.id, p_asof: ui.asof, p_branches: ui.branches }); if (ui.key !== key) return;
          if (b.error) { ui.error = niceError(b.error); render(); return; }
          const data = { rows: a.data || [], prior: b.data };
          ui.raw = data; ui.calc = null;
          render();
        })();
      }
    }
    // worked out again on each draw, so the "balance on the other side" setting applies at once
    if (ui.raw) ui.calc = { bs: computeBS(ui.raw), wc: computeWC(ui.raw), pl: computePL(ui.raw) };
    const top = ui.stack[ui.stack.length - 1];
    // ledger of the chosen account
    const led = ui.stack[0];
    if (led && led.t === "ledger" && y) {
      const p = { p_company: co.id, p_ledger: led.id, p_from: ui.from, p_to: ui.asof, p_branches: ui.branches }, key = JSON.stringify(p);
      if (key !== ui.lkey) { ui.lkey = key; ui.ledger = null; ui.lerr = "";
        sb.rpc("rpt_ledger", p).then(({ data, error }) => { if (ui.lkey !== key) return; ui.lerr = error ? niceError(error) : ""; ui.ledger = data; render(); }); }
    }
    if (top && top.t === "entry") {
      const p = { p_company: co.id, p_branches: ui.branches, p_source_type: top.type, p_source_id: top.sid }, key = JSON.stringify(p);
      if (key !== ui.ekey) { ui.ekey = key; ui.entry = null; ui.eerr = "";
        sb.rpc("rpt_entry", p).then(({ data, error }) => { if (ui.ekey !== key) return; ui.eerr = error ? niceError(error) : ""; ui.entry = data; render(); }); }
    }

    const c = ui.calc;
    const tile = (k, label, main, sub, tone) => h("button", { class: "dsh-tile" + (ui.view === k && !ui.stack.length ? " on" : ""), onclick: () => { ui.view = ui.fin = k; ui.stack = []; render(); } },
      h("span", { class: "tl" }, label), h("span", { class: "tv " + (tone || "") }, main), h("span", { class: "ts" }, sub));
    const tiles = h("div", { class: "dsh-tiles noprint" },
      tile("bs", "Balance Sheet", c ? figU(c.bs.total) : "…", c ? (c.bs.diff ? "Total · opening differs by " + figU(c.bs.diff) : "Total of each side") + (unitNote() ? " · " + unitNote() : "") : "", c && c.bs.diff ? "bad" : ""),
      tile("wc", "Working Capital", c ? (c.wc.net < 0 ? "(" + figU(c.wc.net) + ")" : figU(c.wc.net)) : "…", c ? (c.wc.ratio != null ? "Current ratio " + c.wc.ratio.toFixed(2) + " : 1" : (c.wc.net < 0 ? "Shortfall" : "No current liabilities")) : "", c && c.wc.net < 0 ? "bad" : "good"),
      tile("pl", "Profit & Loss", c ? figU(c.pl.np) : "…", c ? (c.pl.np >= 0 ? "Net profit" : "Net loss") + " from " + fmtD(ui.from) + (unitNote() ? " · " + unitNote() : "") : "", c && c.pl.np < 0 ? "bad" : "good"));

    // path: Balance Sheet › account › voucher
    // each earlier step is a button that goes straight back to it; the step on screen is plain bold text
    const rootName = ui.view === "cal" ? cal.rootLabel(ui) : VIEWS[ui.view];
    const crumbs = [ui.stack.length ? h("button", { class: "crumb", title: "Back to " + rootName, onclick: () => { ui.stack = []; render(); } }, rootName) : h("b", { class: "crumb-now" }, rootName)];
    ui.stack.forEach((s, i) => { crumbs.push(h("span", { class: "crumb-sep", "aria-hidden": "true" }, "›"));
      const name = s.t === "ledger" ? s.name : s.label;
      crumbs.push(i === ui.stack.length - 1 ? h("b", { class: "crumb-now" }, name) : h("button", { class: "crumb", title: "Back to " + name, onclick: () => { ui.stack = ui.stack.slice(0, i + 1); render(); } }, name)); });

    let body;
    const isCal = ui.view === "cal";
    if (top && top.t === "books") body = cal.booksView(ui, top, openEntry);
    else if (top && top.t === "vlist") body = cal.vlistView(ui, top, openEntry);
    else if (isCal && !top) body = cal.monthView(ui, openEntry, todayISO());
    else if (ui.error && !isCal) body = h("div", { class: "err" }, ui.error);
    else if (top && top.t === "ledger") body = ui.lerr ? h("div", { class: "err" }, ui.lerr) : !ui.ledger ? h("div", { class: "card s" }, "Loading...") : ledgerEl(ui, ui.ledger);
    else if (top && top.t === "entry") body = ui.eerr ? h("div", { class: "err" }, ui.eerr) : !ui.entry ? h("div", { class: "card s" }, "Loading...") : entryEl(ui, ui.entry);
    else if (!c) body = h("div", { class: "card s" }, "Loading...");
    if (!ui.error && !top && c && !isCal) {
      if (ui.view === "bs") body = blockEl(ui, c.bs);       // a difference in openings shows as a red line in the statement and on the tile
      else if (ui.view === "wc") body = blockEl(ui, c.wc);
      else body = c.pl.empty ? h("div", { class: "card s" }, "No income or expense entries in this period.") : c.pl.blocks.map(b => blockEl(ui, b));
    }

    const dateIn = dateBox(h, { key: "dsh-asof", value: ui.asof, label: "As on", onChange: v => { ui.asof = v; render(); } });
    return h("div", {},
      h("div", { class: "dsh-hd noprint" }, h("h2", {}, (fixed ? "Statements - " : "Dashboard - ") + co.code), tabs,
        h("div", { class: "dsh-top noprint" },
          !isCal && h("label", { class: "s" }, "As on"), !isCal && dateIn,
          h("span", { class: "grow" }), excelBtn(h), h("button", { class: "mini rp-print", onclick: () => printAsk(h) }, "Print"))),
      !isCal && tiles,
      h("div", { class: "dsh-bar" + (isCal && !ui.stack.length ? " root" : "") },
        ui.stack.length ? h("button", { class: "mini noprint dsh-back back-btn", "aria-label": "Back one step", onclick: () => { ui.stack.pop(); render(); } },
          "‹ Back to " + (ui.stack.length > 1 ? (s => (s.t === "ledger" ? s.name : s.label))(ui.stack[ui.stack.length - 2]) : rootName)) : null,
        h("div", { class: "crumbs" }, crumbs, h("span", { class: "s when" }, " · " + co.name +
          (isCal ? "" : " · " + (ui.view === "pl" || ui.stack.length ? fmtD(ui.from) + " to " + fmtD(ui.asof) : "as on " + fmtD(ui.asof))))),
      ),
      body);
  };
}
