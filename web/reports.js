// Reports: Day book, Ledger, Trial Balance, Profit & Loss (with Trading), Balance Sheet, Working Capital.
// The database does the adding up (rpt_* functions, which also check the user may see the company);
// this file lays the figures out: two-sided statements on a wide screen, stacked on a phone.
import { excelBtn } from "./excel.js";   // ⬇ Excel beside Print (Alt+X)
import { printAsk } from "./print.js";
import { repSwitch } from "./repswitch.js";   // the report title = the switcher to every report   // Print: leave out private details when the screen has any
import { periodQuick, dateBox } from "./datebox.js";
import { makeCommonReports } from "./commonreports.js";
import { popup } from "./popup.js";   // the opening balances list (Balance Sheet / Trial Balance difference)
import { grid, coCtx } from "./grid.js";   // the standard report grid (Trial Balance, Ledger, Day book on laptop / tablet)
import { sideSwap, getDisplay, arrangeNegatives, ledgerLine, voucherName, dcWords, dcPair, rpWords, nf, nfu, unitNote, paiseSwitch } from "./display.js";
export function makeReportsPage(env) {
  const { h, sb, state, render, niceError, years, picker } = env;
  const KINDS = [["ledger", "Ledger"], ["tb", "Trial Balance"], ["pl", "Profit & Loss"], ["bs", "Balance Sheet"], ["wc", "Working Capital"], ["daybook", "Day book"]];
  const pad = n => String(n).padStart(2, "0");
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const fmtD = d => (d ? d.split("-").reverse().join("/") : "");
  const r2 = n => Math.round(Number(n || 0) * 100) / 100;
  const common = makeCommonReports(env);
  // CASH இருப்பு → DAY BOOK (owner: "drill down only activity dates -> datewise In / Out / Balance, then drill down to the Day
  // book"): a date in the Cash இருப்பு pop-up opens that company's Day book on that date (the working company changes when
  // it is another company of the group) with "‹ Back to Cash இருப்பு" (ui.cashBack: the company and the as-on date)
  env.cashDay = (c, date, asof, cashCo) => {
    const was = state.company;
    if (was && c.id !== was.id && env.switchCompany) env.switchCompany(c);
    const ui = (state.ui.reports ||= {});
    Object.assign(ui, { kind: "daybook", dbFrom: date, dbTo: date, key: "", data: null, back: null, cashBack: { coId: was && was.id, asof, cashCo } });
    state.page = "reports"; render();
  };
  const cashBackBtn = ui => h("button", { class: "mini noprint back-btn", onclick: () => { const b = ui.cashBack; ui.cashBack = null;
    const c = (state.companies || []).find(x => x.id === b.coId);
    if (c && state.company && c.id !== state.company.id && env.switchCompany) env.switchCompany(c);
    Object.assign(state.ui.reports ||= {}, { kind: "common", sub: "cash", cAsof: b.asof, cKey: "", cashBack: null, cashCo: b.cashCo || null, cDays: null }); render(); } }, "‹ Back to Cash இருப்பு · dates");
  // U: this screen is a summary (TB, P&L, BS, WC): figures follow Settings > Figures > Show in (lakhs etc.)
  let U = false;
  const F = (n, o) => (U ? nfu : nf)(n, o);
  const money = n => { const v = r2(n); return v === 0 ? "" : F(Math.abs(v), { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  const moneyZ = n => F(Math.abs(r2(n)), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const drcr = n => { const v = r2(n); return v === 0 ? "0.00" : moneyZ(v) + (v > 0 ? " " + rpWords().dr : " " + rpWords().cr); };

  // ---------- figures -> two sides ----------
  // rows: [{ id, name, group_id, group_name, show_schedule, chart_code, chart_name, amt }]  (amt already signed for its side)
  // returns display rows [{k:'sec'|'grp'|'acc'|'line', name, amt, id}] and the total
  // GROUPS follow the Settings screen "Statement groups" (Closed / Open, getDisplay().groups); ui.mode "detail" = all open,
  // "groups" = all closed; a tap on a group opens / closes it (ui.openG: { group id: true / false }, cleared when Show changes)
  function side(rows, mode, ui) {
    const open = (ui && (ui.openG && !(ui.openG instanceof Set) ? ui.openG : (ui.openG = {}))) || {};
    const dflt = mode === "detail" ? true : mode === "groups" ? false : getDisplay().groups === "open";
    const tog = (id, was) => () => { open[id] = !was; render(); };
    const out = []; let total = 0;
    const secs = [];
    for (const r of rows) { let s = secs.find(x => x.code === r.chart_code); if (!s) secs.push(s = { code: r.chart_code, name: r.chart_name, rows: [] }); s.rows.push(r); }
    for (const s of secs) {
      const st = r2(s.rows.reduce((a, r) => a + r.amt, 0)); total += st;
      // FLAT GROUPS (owner, 28/12/2026: "non expandable, flat heading (bold), with totals double line, without COA totals,
      // grand total in the bottom; Trial Balance, BS, PL, WC all"): no chart line (COA) heading / total rows any more
      const gs = [];
      for (const r of s.rows) { let g = gs.find(x => x.id === r.group_id); if (!g) gs.push(g = { id: r.group_id, name: r.group_name, rows: [] }); g.rows.push(r); }
      for (const g of gs) {
        const gt = r2(g.rows.reduce((a, r) => a + r.amt, 0));
        // not expandable: Settings "Statement groups" / Show decide; closed = one line per group with its total
        const isOpen = dflt;
        if (!isOpen) { out.push({ k: "line", name: g.name, amt: gt }); continue; }
        // AN OPEN GROUP LIKE THE TRIAL BALANCE (owner, 28/12/2026: "group total for Balance Sheet / PL / WC all should look
        // like Trial Balance group totals"): the heading (no figure), its accounts, then the group total (just the figure,
        // bold, a line over it; a group of one account has no total line)
        out.push({ k: "grp", name: g.name, amt: null });
        for (const r of g.rows) out.push({ k: "acc", name: r.name, amt: r.amt, id: r.id, indent: true });
        if (g.rows.length > 1) out.push({ k: "gtot", name: gtName(g.name), amt: gt });
      }
    }
    return { rows: out, total: r2(total) };
  }
  const line = (name, amt) => ({ k: "line", name, amt, bold: true });
  // GROUP TOTAL LABEL (owner, 28/12/2026: "add in small letter bold, proper case, 'Advances Total' label for the total; apply
  // for all"): "ADVANCES" -> "Advances Total" (TB, BS, P&L, WC, Trading)
  const gtName = n => String(n || "").toLowerCase().replace(/(^|[\s(\-\/&,.])([a-z])/g, (m, a, b) => a + b.toUpperCase()) + " Total";

  function sideEl(title, s, total, onAcc, cls) {
    return h("div", { class: "stm-side " + (cls || "") },
      h("div", { class: "stm-h" }, title),
      s.map(r => r.k === "pad" ? h("div", { class: "stm-r sp" }, " ") :
        h("div", { class: "stm-r " + r.k + (r.bold ? " bold" : "") + (r.id || r.tog ? " click" : ""), onclick: r.id ? () => onAcc(r.id) : r.tog || null, role: r.id || r.tog ? "button" : null },
          h("span", { class: "nm" + (r.indent ? " ind" : "") }, r.name),
          h("span", { class: "am" }, r.amt == null ? "" : h("span", { class: r.k === "gtot" ? "gt-u" : null }, r2(r.amt) < 0 ? "(" + moneyZ(r.amt) + ")" : moneyZ(r.amt))))),
      h("div", { class: "stm-r tot" }, h("span", { class: "nm" }, "Total"), h("span", { class: "am" }, moneyZ(total))));
  }
  // one two-sided block; left and right are display-row lists, kept the same length for the wide layout
  // LIKE THE OLD DOS STATEMENT (owner: "in DOS: 4 columns, Assets / Amount / Liabilities / Amount (Cr / Dr goes to the
  // opposite side) in one table; create it the same way"): laptop / tablet = ONE grid of four columns, row by row the
  // left side's line and the right side's line (web/grid.js keys; Enter / a second click on a line = what a tap did:
  // an account opens its ledger, a group opens / closes); the totals in the last row. Which balances move to the other
  // side follows Settings > Ledger and statements (neg: brackets / Move group / Move A/c), as before.
  let stmGrid = false;
  function blockGrid(titleL, titleR, L, R, onAcc, head, kind) {
    const a = L.rows.filter(r => r.k !== "pad"), b = R.rows.filter(r => r.k !== "pad"), n = Math.max(a.length, b.length);
    const pairs = Array.from({ length: n }, (_, i) => ({ i, l: a[i] || null, r: b[i] || null }));
    const T = Math.max(L.total, R.total);
    const amtT = x => !x || x.amt == null ? "" : (r2(x.amt) < 0 ? "(" + moneyZ(x.amt) + ")" : moneyZ(x.amt));
    const nm = x => !x ? "" : x.name;
    const cl = x => !x ? "" : ["nm", "st-" + x.k, x.bold || x.k === "sec" ? "b" : "", x.indent ? "st-ind" : "", x.id || x.tog ? "st-go" : ""].join(" ");
    const act = x => !x ? null : x.id ? () => onAcc(x.id) : x.tog || null;
    const side = (k, t) => [{ t, v: p => p.tot ? "Total" : nm(p[k]), txt: p => nm(p[k]), cls: p => p.tot ? "nm" : cl(p[k]), drill: p => p.tot ? null : act(p[k]), dt: "the ledger / open the group", w: "200px" },
      { t: "Amount", num: true, v: p => p.tot ? moneyZ(T) : p[k] && p[k].k === "gtot" ? h("span", { class: "gt-u" }, amtT(p[k])) : amtT(p[k]), val: p => p[k] && p[k].amt, cls: p => p.tot ? "" : cl(p[k]).replace("nm", ""), drill: p => p.tot ? null : act(p[k]), dt: "the ledger / open the group" }];
    const ui = state.ui.reports;
    return h("div", { class: "stm-g" }, head && h("div", { class: "stm-title" }, head),
      grid(h, ((ui.gst ||= {})["stm-" + kind + (head || "")] ||= {}), { sl: false, key: "rp-stm-" + kind + (head ? "-" + head.length : ""), ctx: coCtx(state.company), cols: [...side("l", titleL), ...side("r", titleR)],
        rows: pairs, total: () => ({ tot: true }), rowKey: p => p.i, tcls: "rp-gt rp-stm", title: head || null, cellOk: (p, c) => !!p[c < 2 ? "l" : "r"],
        help: "↑ ↓ ← → move · PgUp / PgDn · type to find in the column (Enter = next) · Ctrl+F search under each heading · Enter or a second click: an account = its ledger, a group = open / close" }));
  }
  function block(titleL, titleR, L, R, onAcc, head, kind) {
    if (sideSwap(kind)) [titleL, titleR, L, R] = [titleR, titleL, R, L];   // the user's own left / right choice (Settings > Just for you)
    if (stmGrid) return blockGrid(titleL, titleR, L, R, onAcc, head, kind);
    const a = L.rows.slice(), b = R.rows.slice();
    while (a.length < b.length) a.push({ k: "pad" });
    while (b.length < a.length) b.push({ k: "pad" });
    return h("div", { class: "card stm" }, head && h("div", { class: "stm-title" }, head),
      h("div", { class: "stm-grid" }, sideEl(titleL, a, Math.max(L.total, R.total), onAcc, "left"), sideEl(titleR, b, Math.max(L.total, R.total), onAcc, "right")));
  }
  // add the balancing figure on the lighter side and return both sides with equal totals
  function balance(L, R, leftName, rightName) {
    const d = r2(L.total - R.total);          // positive: left heavier -> right needs the balancing line
    if (d > 0) { R.rows.push(line(rightName, d)); R.total = r2(R.total + d); }
    else if (d < 0) { L.rows.push(line(leftName, -d)); L.total = r2(L.total - d); }
  }

  // ---------- statements ----------
  function plView(rows, ui, drill) {
    const els = [];
    const mk = r => ({ id: r.ledger_id, name: r.ledger_name, group_id: r.group_id, group_name: r.group_name, show_schedule: r.show_schedule, chart_code: r.chart_code, chart_name: r.chart_name, net: r2(Number(r.dr) - Number(r.cr)) });
    const sideRows = (list, sign) => list.filter(x => sign * x.net > 0).map(x => ({ ...x, amt: sign * x.net }));
    const trade = rows.filter(r => r.report_type === "TPL").map(mk), pl = rows.filter(r => r.report_type !== "TPL" && r.report_type !== "BS").map(mk);
    let gp = 0, hasT = trade.length > 0;
    if (hasT) {
      const L = side(sideRows(trade, 1), ui.mode, ui), R = side(sideRows(trade, -1), ui.mode, ui);
      gp = r2(R.total - L.total);
      if (gp >= 0) L.rows.push(line("Gross Profit c/d", gp)); else R.rows.push(line("Gross Loss c/d", -gp));
      if (gp >= 0) L.total = r2(L.total + gp); else R.total = r2(R.total - gp);
      els.push(block(dcWords().dr, dcWords().cr, L, R, drill, "Trading Account", "pl"));
    }
    const L = side(sideRows(pl, 1), ui.mode, ui), R = side(sideRows(pl, -1), ui.mode, ui);
    if (hasT) { if (gp >= 0) { R.rows.unshift(line("Gross Profit b/d", gp)); R.total = r2(R.total + gp); } else { L.rows.unshift(line("Gross Loss b/d", -gp)); L.total = r2(L.total - gp); } }
    const np = r2(R.total - L.total);
    balance(L, R, "Net Profit", "Net Loss");
    els.push(block(dcWords().dr, dcWords().cr, L, R, drill, hasT ? "Profit & Loss Account" : null, "pl"));
    els.push(h("div", { class: "card " + (np >= 0 ? "ok" : "warn"), style: "font-weight:700" }, (np >= 0 ? "Net profit " : "Net loss ") + moneyZ(np) + " for the period"));
    if (!trade.length && !pl.length) return [h("div", { class: "card s" }, "No income or expense entries in this period.")];
    return els;
  }

  function bsRows(data, which) {
    return data.rows.filter(r => which(r)).map(r => ({ id: r.ledger_id, name: r.ledger_name, group_id: r.group_id, group_name: r.group_name, show_schedule: r.show_schedule, chart_code: r.chart_code, chart_name: r.chart_name, close: r2(r.closing), ord: r.chart_ord }));
  }
  // OPENING BALANCES ONLY (owner: "in Balance sheet, Opening Balance difference: share a link to show only the opening
  // balance Dr / Cr list"): every A/C head with an opening balance in this report's year (rpt_balances' opening), by group,
  // Dr / Cr, the totals and their difference (= the report's difference in opening balances)
  async function openingPop(data, ui) {
    const co = state.company, W = rpWords(), y = co && years.yearFor(co.id, ui.asof || ui.to);
    let el = null; const close = () => { if (el) el.remove(); el = null; };
    const show = o => { const nx = popup(h, Object.assign({ title: "Opening balances · " + (co ? co.name : ""), wide: true, onClose: close,
      sub: "Each A/C head's opening balance of the year " + (y ? (y.label || "") + " (" + fmtD(y.start_date) + ")" : "") }, o));
      if (el) el.replaceWith(nx); else document.body.append(nx); el = nx; const x = nx.querySelector(".cp-hd button"); if (x) x.focus({ preventScroll: true }); };
    if (!y) { show({ body: h("div", { class: "err" }, "No financial year on this date.") }); return; }
    show({ body: h("div", { class: "s", style: "padding:10px 0" }, "Loading…") });
    // the same figures as Entries > Opening balances (opening_info: the year's opening per A/C head, carried + adjustment)
    const { data: oi, error } = await sb.rpc("opening_info", { p_company: co.id, p_year: y.id });
    if (!el) return;
    if (error) { show({ body: h("div", { class: "err" }, niceError(error)) }); return; }
    const op = ((oi && oi.rows) || []).map(r => ({ id: r.ledger_id, op: r2(r.opening) })).filter(r => r.op);
    const { data: la } = op.length ? await sb.from("ledger_accounts").select("id,name,account_groups(name)").in("id", op.map(r => r.id)) : { data: [] };
    if (!el) return;
    const nm = new Map((la || []).map(a => [a.id, a]));
    const rows = op.map(r => { const a = nm.get(r.id) || {}; return { ...r, n: a.name || "?", g: (a.account_groups && a.account_groups.name) || "" }; })
      .sort((a, b) => a.g.localeCompare(b.g) || a.n.localeCompare(b.n));
    const dr = r2(rows.reduce((a, r) => a + (r.op > 0 ? r.op : 0), 0)), cr = r2(rows.reduce((a, r) => a + (r.op < 0 ? -r.op : 0), 0)), d = r2(dr - cr);
    show({ sub: "Each A/C head's opening balance of the year " + (y.label || "") + " (" + fmtD(y.start_date) + ") · " + rows.length + " heads · " + (co.name || ""),
      chips: [[W.dr + " total", moneyZ(dr)], [W.cr + " total", moneyZ(cr)], ["Difference", moneyZ(d) + (d ? (d > 0 ? " more " + W.dr : " more " + W.cr) : ""), d ? "neg" : ""]],
      cols: [{ t: "Group" }, { t: "A/C head" }, { t: W.dr, n: true }, { t: W.cr, n: true }],
      rows: rows.map(r => ({ cells: [h("span", { class: "s" }, r.g), r.n, r.op > 0 ? money(r.op) : "", r.op < 0 ? money(-r.op) : ""] })),
      foot: ["", h("b", {}, "Total"), h("b", {}, moneyZ(dr)), h("b", {}, moneyZ(cr))], empty: "No opening balances in this year.",
      note: d ? "The two totals should be equal. Correct the opening balances (Entries > Opening balances) until the difference is 0."
        + (ui.branches ? " These are this company's own opening balances (the report includes its branches)." : "") : "The opening balances agree." });
  }
  const openLink = (data, ui) => h("button", { class: "mini", style: "margin-left:10px", onclick: () => openingPop(data, ui) }, "Show the opening balances");
  function bsView(data, ui, drill) {
    const isPL = r => r.report_type !== "BS" || r.nature === "Income" || r.nature === "Expense";
    const bs = bsRows(data, r => !isPL(r));
    const profit = r2(-data.rows.filter(isPL).reduce((a, r) => a + Number(r.closing), 0));
    const prior = r2(-Number(data.prior || 0));
    // chart lines: ord 1 Current Assets, 3 Fixed Assets -> assets side; 2 Current Liabilities, 4 LongTerm, 5 Capital -> liabilities side
    const ASSET = new Set(["1", "2"]);
    const A = [], Lb = [];
    for (const x of bs) { if (ASSET.has(x.chart_code)) A.push({ ...x, amt: x.close }); else if (["3", "4", "5"].includes(x.chart_code)) Lb.push({ ...x, amt: -x.close }); else (x.close >= 0 ? A : Lb).push({ ...x, amt: x.close >= 0 ? x.close : -x.close, chart_code: "x", chart_name: "Not in a group" }); }
    // sort by chart order so the lines stay in the chart sequence
    const ordA = (a, b) => (a.ord - b.ord);
    const [L2, A2] = arrangeNegatives(Lb, A, getDisplay().neg);
    A2.sort(ordA); L2.sort(ordA);
    const sA = side(A2, ui.mode, ui), sL = side(L2, ui.mode, ui);
    const addPL = (amt, labelP, labelL) => { if (r2(amt) === 0) return; if (amt > 0) { sL.rows.push(line(labelP, amt)); sL.total = r2(sL.total + amt); } else { sA.rows.push(line(labelL, -amt)); sA.total = r2(sA.total - amt); } };
    addPL(profit, "Net Profit (this year)", "Net Loss (this year)");
    addPL(prior, "Profit of earlier years (not yet closed to Capital)", "Loss of earlier years (not yet closed to Capital)");
    const diff = r2(sA.total - sL.total);
    if (diff !== 0) { if (diff > 0) { sL.rows.push(line("Difference in opening balances", diff)); sL.total = r2(sL.total + diff); } else { sA.rows.push(line("Difference in opening balances", -diff)); sA.total = r2(sA.total - diff); } }
    const els = [];
    if (diff !== 0) els.push(h("div", { class: "note-bad" }, "Sides differ by " + moneyZ(diff) + " (opening balances; shown as a separate line)", openLink(data, ui)));
    els.push(block("Liabilities", "Assets", sL, sA, drill, null, "bs"));
    return { els, diff };
  }

  function wcView(data, ui, drill) {
    const wc = bsRows(data, r => r.subtype === "WC" && r.report_type === "BS");
    const L0 = wc.filter(x => x.chart_code === "3").map(x => ({ ...x, amt: -x.close })), A0 = wc.filter(x => x.chart_code === "1").map(x => ({ ...x, amt: x.close }));
    const [Lb, A] = arrangeNegatives(L0, A0, getDisplay().neg);
    const sL = side(Lb, ui.mode, ui), sA = side(A, ui.mode, ui);
    const net = r2(sA.total - sL.total);
    const ca = r2(A0.reduce((a, x) => a + x.amt, 0)), cl = r2(L0.reduce((a, x) => a + x.amt, 0));     // current ratio from the true figures
    if (net >= 0) { sL.rows.push(line("- Working Capital -", net)); sL.total = r2(sL.total + net); }
    else { sA.rows.push(line("- Working Capital (shortfall) -", -net)); sA.total = r2(sA.total - net); }
    return [block("Current Liabilities", "Current Assets", sL, sA, drill, null, "bs"),
      h("div", { class: "card " + (net >= 0 ? "ok" : "warn"), style: "font-weight:700" }, "Working capital " + (net < 0 ? "shortfall " : "") + moneyZ(net) + (cl > 0 ? " · Current ratio " + (ca / cl).toFixed(2) + " : 1" : ""))];
  }

  // ---------- trial balance ----------
  // Every account's balance as on a date (balance-sheet accounts from the start, income / expense from the year start),
  // under its group in chart order. Columns Closing Dr / Closing Cr; with the App setting "Trial Balance columns" =
  // With movements also Opening, Debit, Credit (this year up to the date) on a laptop and in print (phone: closing only). Two lines keep it honest, as in the Balance Sheet: profit or loss of earlier years not
  // yet closed to Capital, and a difference in the opening balances. Then Dr total = Cr total.
  function tbView(data, ui, drill) {
    const rows = data.rows.map(r => ({ id: r.ledger_id, name: r.ledger_name, gid: r.group_id, gname: r.group_name, chart: r.chart_code, ord: r.chart_ord,
      op: r2(r.opening), dr: r2(r.dr), cr: r2(r.cr), cl: r2(r.closing) })).filter(r => r.op || r.dr || r.cr || r.cl);
    if (!rows.length) return h("div", { class: "card s" }, "No balances on this date.");
    const groups = [];
    for (const r of rows) { let g = groups.find(x => x.id === r.gid); if (!g) groups.push(g = { id: r.gid, name: r.gname, rows: [] }); g.rows.push(r); }
    const sum = (list, k) => r2(list.reduce((a, r) => a + r[k], 0));
    const sd = v => r2(v) > 0 ? money(v) : "", sc = v => r2(v) < 0 ? money(v) : "";
    const opT = v => r2(v) === 0 ? "" : moneyZ(v) + (v > 0 ? " " + rpWords().dr : " " + rpWords().cr);
    const row = (cls, name, x, onclick) => h("div", { class: "tb-r " + cls + (onclick ? " click" : ""), onclick, role: onclick ? "button" : null },
      h("span", { class: "nm" }, name), h("span", { class: "am w" }, x.op == null ? "" : opT(x.op)), h("span", { class: "am w" }, x.dr == null ? "" : money(x.dr)),
      h("span", { class: "am w" }, x.cr == null ? "" : money(x.cr)), h("span", { class: "am" }, sd(x.cl)), h("span", { class: "am" }, sc(x.cl)));
    const body = [];
    for (const g of groups) {
      const gx = { op: sum(g.rows, "op"), dr: sum(g.rows, "dr"), cr: sum(g.rows, "cr"), cl: sum(g.rows, "cl") };
      if (ui.tbMode === "groups") { body.push(row("grp1", g.name, gx)); continue; }
      body.push(row("grp", g.name, { op: null, dr: null, cr: null, cl: 0 }));
      for (const r of g.rows) body.push(row("acc", r.name, r, () => drill(r.id)));
      if (g.rows.length > 1) body.push(row("gtot", "", gx));   // owner: no "Total <group>" words, just the line
    }
    // balancing lines: earlier years' profit / loss (P&L postings before the year start, not in any balance above)
    const prior = r2(Number(data.prior || 0));
    if (prior) body.push(row("line", prior > 0 ? "Loss of earlier years (not yet closed to Capital)" : "Profit of earlier years (not yet closed to Capital)", { op: null, dr: null, cr: null, cl: prior }));
    let tdr = r2(rows.reduce((a, r) => a + (r.cl > 0 ? r.cl : 0), 0) + (prior > 0 ? prior : 0));
    let tcr = r2(rows.reduce((a, r) => a + (r.cl < 0 ? -r.cl : 0), 0) + (prior < 0 ? -prior : 0));
    const diff = r2(tdr - tcr);
    if (diff) { body.push(row("line", "Difference in opening balances", { op: null, dr: null, cr: null, cl: -diff })); if (diff > 0) tcr = r2(tcr + diff); else tdr = r2(tdr - diff); }
    const els = [];
    if (diff) els.push(h("div", { class: "note-bad" }, "Differs by " + moneyZ(diff) + " (opening balances; shown as a separate line)", openLink(data, ui)));
    els.push(h("div", { class: "card tb" + (getDisplay().tbcols === "full" ? "" : " closing") },
      h("div", { class: "tb-r head" }, h("span", { class: "nm" }, "Account"), h("span", { class: "am w" }, "Opening"), h("span", { class: "am w" }, rpWords().dr), h("span", { class: "am w" }, rpWords().cr),
        h("span", { class: "am" }, "Closing " + rpWords().dr), h("span", { class: "am" }, "Closing " + rpWords().cr)),
      body,
      h("div", { class: "tb-r tot" }, h("span", { class: "nm" }, "Total"), h("span", { class: "am w" }, ""), h("span", { class: "am w" }, moneyZ(sum(rows, "dr"))), h("span", { class: "am w" }, moneyZ(sum(rows, "cr"))),
        h("span", { class: "am" }, moneyZ(tdr)), h("span", { class: "am" }, moneyZ(tcr)))));
    els.push(h("div", { class: "card " + (r2(tdr - tcr) === 0 ? "ok" : "warn rp-bad"), style: "font-weight:700" }, r2(tdr - tcr) === 0 ? rpWords().dr + " total = " + rpWords().cr + " total: " + moneyZ(tdr) : rpWords().dr + " and " + rpWords().cr + " totals differ"));
    return els;
  }

  // ---------- day book / ledger ----------
  // Day book laid out like the old DOS DAY BOOK (migration 039 rpt_daybook_dos): Date / Particulars / Dr / Cr.
  // Each day: Opening Balance (Cash at the start of the day; money in hand stands in the Cr column), the entries as
  // "To X" (Dr) / "By Y" (Cr) with the narration under the first line of an entry and the amount on its last line,
  // then the day's totals (opening included) between a single and a double rule; the Closing Balance comes ONCE, at the end.
  function daybookView(data, ui) {
    const days = (data && data.days) || [];
    if (!days.length) return h("div", { class: "card s" }, "No entries in this period.");
    const W = dcWords();
    // column TITLES only: in Tamil the Day book reads from the cash side, so the left column (To ..., money paid) is
    // பற்று and the right one (By ..., money received, the opening cash) is வரவு (owner). Every other screen keeps வரவு / பற்று.
    const HD = getDisplay().words === "ta" ? { l: "பற்று", r: "வரவு" } : { l: W.dr, r: W.cr };
    const amtCells = (dr, cr) => [h("span", { class: "am" }, dr), h("span", { class: "am" }, cr)];
    let last = 0;
    const out = days.map(d => {
      const op = Number(d.opening); let tdr = op < 0 ? -op : 0, tcr = op > 0 ? op : 0;
      const lines = [h("div", { class: "dbk-r op" }, h("span", { class: "dt" }), h("span", { class: "pt" }, "Opening Balance"),
        ...amtCells(op < 0 ? moneyZ(op) : "", op >= 0 ? moneyZ(op) : ""))];
      (d.rows || []).forEach((r, i) => {
        const a = Number(r.amount); if (r.to) tdr += a; else tcr += a;
        lines.push(h("div", { class: "dbk-r ent" },
          h("span", { class: "dt" }, i === 0 ? fmtD(d.date) : ""),
          h("span", { class: "pt" }, h("span", { class: "nm" }, (r.to ? "To " : "By ") + r.name), r.narration && h("span", { class: "nr" + (r.loan ? " lo" : "") }, r.narration)),
          ...amtCells(r.to ? moneyZ(a) : "", r.to ? "" : moneyZ(a))));
      });
      last = tcr - tdr;   // Cash at the end of this day = the next day's Opening Balance
      lines.push(h("div", { class: "dbk-r tot" }, h("span", { class: "dt" }), h("span", { class: "pt" }),
        h("span", { class: "am" }, h("span", { class: "rule" }, moneyZ(tdr))), h("span", { class: "am" }, h("span", { class: "rule" }, moneyZ(tcr)))));
      return h("div", { class: "dbk-day" }, lines);
    });
    return h("div", { class: "card dbk" },
      h("div", { class: "dbk-r hd" }, h("span", { class: "dt" }, "Date"), h("span", { class: "pt" }, "Particulars"), h("span", { class: "am" }, HD.l), h("span", { class: "am" }, HD.r)),
      out,
      // CLOSING BALANCE ONCE, after the last day's totals (owner, like the old DOS DAY BOOK: "closing balance only as the
      // last line after totals; between days it is understood from the next day's Opening Balance"), on the same side as an opening
      h("div", { class: "dbk-day" }, h("div", { class: "dbk-r op cl" }, h("span", { class: "dt" }), h("span", { class: "pt" }, "Closing Balance"),
        ...amtCells(last < 0 ? moneyZ(-last) : "", last >= 0 ? moneyZ(last) : ""))),
      h("div", { class: "s dbk-note" }, "Opening Balance = " + (data.cash || "Cash") + " at the start of the day; Closing Balance = " + (data.cash || "Cash") + " at the end of the period."));
  }
  // CLOSING BALANCE ON ITS SIDE (owner: "move closing balance to the correct side Dr / Cr"): under the Dr column when
  // the balance is Dr (or 0), under Cr when it is Cr, no Dr / Cr word there; the Balance cell stays empty. Phone (the Dr / Cr
  // columns are hidden): the balance with its word in the amount spot, as before.
  const closeRow = (c, fmt) => { const v = Number(c) || 0, cr = v < 0;
    return h("div", { class: "lg-r tot lg-close" }, h("span", { class: "dt" }), h("span", { class: "ds" }, "Closing balance"),
      h("span", { class: "am dr w" }, cr ? "" : fmt(v)), h("span", { class: "am cr w" }, cr ? fmt(-v) : ""),
      h("span", { class: "am n" }, drcr(c)), h("span", { class: "am bl" }, "")); };
  function ledgerView(d) {
    let bal = Number(d.opening);
    const body = d.rows.map(r => { bal = r2(bal + Number(r.dr) - Number(r.cr));
      return h("div", { class: "lg-r ent" }, h("span", { class: "dt" }, fmtD(r.date)),
        (() => { const L = ledgerLine(r); return h("span", { class: "ds" }, L.main, L.tag && h("span", { class: "vtag" }, L.tag),
          r.narration && h("span", { class: "s rp-nr" + (r.type === "loan" ? " lo" : ""), style: "display:block" }, r.narration)); })(),
        h("span", { class: "am dr w" }, money(r.dr)), h("span", { class: "am cr w" }, money(r.cr)),
        h("span", { class: "am n " + (Number(r.dr) ? "dr" : "cr") }, (Number(r.dr) ? rpWords().dr + " " + moneyZ(r.dr) : rpWords().cr + " " + moneyZ(r.cr))),
        h("span", { class: "am bl" }, drcr(bal))); });
    return h("div", { class: "card lg" },
      h("div", { class: "lg-h" }, h("b", {}, d.ledger.name), h("span", { class: "s" }, (d.ledger.group || ""))),
      h("div", { class: "lg-r head" }, h("span", { class: "dt" }, "Date"), h("span", { class: "ds" }, "Particulars"), h("span", { class: "am w" }, rpWords().dr), h("span", { class: "am w" }, rpWords().cr), h("span", { class: "am n" }, "Amount"), h("span", { class: "am bl" }, "Balance")),
      h("div", { class: "lg-r" }, h("span", { class: "dt" }), h("span", { class: "ds" }, h("b", {}, "Opening balance")), h("span", { class: "am w" }), h("span", { class: "am w" }), h("span", { class: "am n" }), h("span", { class: "am bl" }, drcr(d.opening))),
      body.length ? body : h("div", { class: "s", style: "padding:10px 4px" }, "No entries in this period."),
      h("div", { class: "lg-r tot" }, h("span", { class: "dt" }), h("span", { class: "ds" }, "Period total"), h("span", { class: "am dr w" }, moneyZ(d.dr)), h("span", { class: "am cr w" }, moneyZ(d.cr)), h("span", { class: "am n" }, rpWords().dr + " " + moneyZ(d.dr) + " · " + rpWords().cr + " " + moneyZ(d.cr)), h("span", { class: "am bl" }, "")),
      closeRow(d.closing, moneyZ));
  }

  // the report switcher at the start of the filter line (laptop / tablet; repswitch.js)
  const RS = (label, cur) => window.innerWidth >= 761 ? repSwitch(h, { label, code: state.company && state.company.code, cur }) : null;
  // ---------- Common tab (web/commonreports.js) ----------
  function commonTab(co, ui, kinds) {
    const v = common.view(ui, co);
    const sl = window.innerWidth / (window.appZoom || 1) >= 761;   // laptop / tablet: the grid with the slim header
    return h("div", { class: sl ? "gd-page" : null }, window.innerWidth < 761 && h("div", { class: "row noprint rp-top" + (sl ? " gd-slim" : "") }, h("h2", {}, "Reports - " + co.code),   // laptop: the title is the report switcher in the filter line (repswitch.js)
        h("div", { class: "rp-tabs" }, kinds.map(([k, t]) => h("button", { class: "seg" + (ui.kind === k ? " on" : ""), onclick: () => { ui.kind = k; ui.back = null; ui.key = ""; ui.data = null; render(); } }, t)))),
      h("div", { class: "card noprint rp-ctl" + (sl ? " gd-fb rp-slim" : "") }, h("div", { class: "row" + (sl ? " lr-ctl" : ""), style: sl ? null : "align-items:flex-end;flex-wrap:wrap" }, RS(v.title, "c:" + ui.sub), v.ctr,
        h("span", { class: "grow" }), paiseSwitch(h, render, "acc"), excelBtn(h), h("button", { class: "mini rp-print", onclick: () => printAsk(h) }, "Print"))),
      h("div", { class: "rep-title" + (sl ? " gd-ptitle" : "") }, h("b", {}, v.name || co.name), h("span", {}, (v.title || "Common") + (v.period ? " · " + v.period : "") + (v.unit ? " · " + v.unit : ""))),
      v.body);
  }

  // ---------- THE GRID VERSIONS (owner: "ensure all reports including accounting reports follow the table structured
  // report like Loan status"; laptop / tablet; the phone keeps the layouts above). P&L, Balance Sheet and Working Capital
  // stay two-sided (owner: "keep left right"). Same keys as Loan status (web/grid.js); a column search shows only the
  // found lines and the totals add up those. The Ledger and the Day book have no drill-down (owner); a Trial Balance
  // account opens its ledger (Enter / a second click), as a tap did.
  const gst = (ui, k) => ((ui.gst ||= {})[k] ||= {});
  const HELP = "↑ ↓ ← → move · PgUp / PgDn · Ctrl+Home / Ctrl+End first / last line · type to find in the column (Enter = next) · Ctrl+F search under each heading";
  // OPENING BALANCES ONLY (owner: "the Balances: All / Opening balances only filter to Accounts > Trial Balance too"): only the
  // A/C heads with an opening balance in the year, the opening as the balance (no period Dr / Cr, no earlier years' profit)
  // TRIAL BALANCE ORDER (owner: "overall groups order to show in the Trial Balance"): the groups with a place in the Trial
  // Balance order first, in that order; the others after them, in the chart order (the server's order)
  function tbSort(data) {
    const o = data.tbo; if (!o || !Object.keys(o).length) return data;
    const rows = (data.rows || []).map((r, i) => [r, i]).sort((a, b) => {
      const x = o[a[0].group_id], y = o[b[0].group_id];
      return (x == null) - (y == null) || (x != null && y != null ? x - y : 0) || a[1] - b[1]; }).map(z => z[0]);
    return { ...data, rows };
  }
  function openOnlyTb(data) {
    const op = data.op || {}, seen = new Set();
    const rows = (data.rows || []).filter(r => op[r.ledger_id] && !seen.has(r.ledger_id) && seen.add(r.ledger_id))
      .map(r => ({ ...r, opening: 0, dr: 0, cr: 0, closing: op[r.ledger_id] }));
    return { ...data, rows, prior: 0 };
  }
  function tbGrid(data, ui, drill, title) {
    const rows = data.rows.map(r => ({ id: r.ledger_id, name: r.ledger_name, gid: r.group_id, gname: r.group_name,
      op: r2(r.opening), dr: r2(r.dr), cr: r2(r.cr), cl: r2(r.closing), kind: "acc" })).filter(r => r.op || r.dr || r.cr || r.cl);
    if (!rows.length) return h("div", { class: "card s" }, "No balances on this date.");
    const W = rpWords(), full = getDisplay().tbcols === "full";
    const sum = (list, k) => r2(list.reduce((a, r) => a + (r[k] || 0), 0));
    const groups = [];
    for (const r of rows) { let g = groups.find(x => x.id === r.gid); if (!g) groups.push(g = { id: r.gid, name: r.gname, rows: [] }); g.rows.push(r); }
    const gx = g => ({ name: gtName(g.name),   // the group total: just the figures under a line (owner: "no need to repeat Total ADVANCES")
      gname: g.name, op: sum(g.rows, "op"), dr: sum(g.rows, "dr"), cr: sum(g.rows, "cr"), cl: sum(g.rows, "cl"), kind: "gtot" });
    const extra = [];
    const prior = r2(Number(data.prior || 0));
    if (prior) extra.push({ name: prior > 0 ? "Loss of earlier years (not yet closed to Capital)" : "Profit of earlier years (not yet closed to Capital)", cl: prior, kind: "line" });
    let tdr = r2(rows.reduce((a, r) => a + (r.cl > 0 ? r.cl : 0), 0) + (prior > 0 ? prior : 0));
    let tcr = r2(rows.reduce((a, r) => a + (r.cl < 0 ? -r.cl : 0), 0) + (prior < 0 ? -prior : 0));
    const diff = r2(tdr - tcr);
    if (diff) { extra.push({ name: "Difference in opening balances", cl: -diff, kind: "line" }); if (diff > 0) tcr = r2(tcr + diff); else tdr = r2(tdr - diff); }
    const byGroup = ui.tbMode === "groups";
    const all = (byGroup ? groups.map(g => Object.assign(gx(g), { name: g.name, kind: "grp1" })) : rows).concat(extra);
    // headings, accounts and the group totals (a group of one account has no total line), then the balancing lines
    const layout = (d, filtered) => filtered || byGroup ? d.map(r => ({ r })) : [].concat(...groups.map(g => [{ grp: true, text: g.name }, ...g.rows.map(r => ({ r })),
      ...(g.rows.length > 1 ? [{ tot: true, r: gx(g) }] : [])]), extra.map(r => ({ r })));
    const opT = v => !v ? "" : moneyZ(v) + (v > 0 ? " " + W.dr : " " + W.cr);
    const cdr = r => r.cdr != null ? moneyZ(r.cdr) : r2(r.cl) > 0 ? money(r.cl) : "";
    const ccr = r => r.ccr != null ? moneyZ(r.ccr) : r2(r.cl) < 0 ? money(r.cl) : "";
    const total = (d, filtered) => { const a = d.filter(r => r.kind !== "line");
      return { name: filtered ? d.length + " of " + all.length + " found" : "Total", dr: sum(a, "dr"), cr: sum(a, "cr"),
        cdr: filtered ? r2(d.reduce((x, r) => x + (r.cl > 0 ? r.cl : 0), 0)) : tdr, ccr: filtered ? r2(d.reduce((x, r) => x + (r.cl < 0 ? -r.cl : 0), 0)) : tcr }; };
    const go = r => r.kind === "acc" ? () => drill(r.id) : null;
    const L = { drill: go, dt: "the ledger" };
    const cols = [{ t: "Account", v: r => r.name, cls: r => "nm" + (r.kind === "acc" && !byGroup ? " tbg-acc" : "") + (r.kind === "line" ? " bad" : "") + (r.kind === "gtot" ? " gt-lbl" : ""), ...L },
      ...(full ? [{ t: "Opening", num: true, v: r => opT(r.op), val: r => r.op, ...L },
        ...dcPair({ t: W.dr, num: true, v: r => r.dr == null ? "" : money(r.dr), val: r => r.dr, ...L },
          { t: W.cr, num: true, v: r => r.cr == null ? "" : money(r.cr), val: r => r.cr, ...L })] : []),
      ...dcPair({ t: "Closing " + W.dr, num: true, v: cdr, val: r => r.cl > 0 ? r.cl : 0, ...L },
        { t: "Closing " + W.cr, num: true, v: ccr, val: r => r.cl < 0 ? -r.cl : 0, ...L })];   // Settings > Dr / Cr columns: the order
    return [grid(h, gst(ui, "tb" + (byGroup ? "g" : "") + (full ? "f" : "")), { sl: false, key: "rp-tb", ctx: coCtx(state.company), cols, rows: all, layout, total, freeze: 1, title, tcls: "rp-gt",
        rowKey: r => r.id || r.name, help: HELP + " · Enter or a second click on an account = its ledger" }),
      h("div", { class: "card " + (r2(tdr - tcr) === 0 ? "ok" : "warn rp-bad"), style: "font-weight:700;margin-top:6px" },
        r2(tdr - tcr) === 0 ? dcPair(W.dr, W.cr).join(" total = ") + " total: " + moneyZ(tdr) : dcPair(W.dr, W.cr).join(" and ") + " totals differ")];
  }
  // the Ledger: the Opening balance first, each line with its running balance; Period total and the Closing balance (on its
  // side: Dr column when Dr or 0, Cr column when Cr, as the old layout) at the bottom
  function ledgerGrid(d, ui, title) {
    const W = rpWords();
    let bal = Number(d.opening);
    const rows = [{ k: "op", name: "Opening balance", bal: Number(d.opening) }].concat(d.rows.map((r, i) => { bal = r2(bal + Number(r.dr) - Number(r.cr));
      const L = ledgerLine(r); return { k: "e" + i, date: r.date, name: L.main, tag: L.tag, nr: r.narration, lo: r.type === "loan", dr: Number(r.dr), cr: Number(r.cr), bal }; }));
    const sum = (list, k) => r2(list.reduce((a, r) => a + (r[k] || 0), 0));
    const total = (dd, filtered) => { const a = dd.filter(r => r.k !== "op");
      const t = [{ name: filtered ? a.length + " of " + (rows.length - 1) + " found" : "Period total", dr: filtered ? sum(a, "dr") : Number(d.dr), cr: filtered ? sum(a, "cr") : Number(d.cr), z: true }];
      if (!filtered) { const v = Number(d.closing) || 0; t.push({ name: "Closing balance", dr: v < 0 ? null : v, cr: v < 0 ? -v : null, z: true }); }
      return t; };
    const am = k => r => r[k] == null ? "" : r.z ? moneyZ(r[k]) : money(r[k]);
    const cols = [{ t: "Date", v: r => fmtD(r.date), txt: r => fmtD(r.date) },
      { t: "Particulars", v: r => r.k === "op" ? h("b", {}, r.name) : [r.name, r.tag ? h("span", { class: "vtag" }, r.tag) : null, r.nr ? h("div", { class: "s rp-nr" + (r.lo ? " lo" : "") }, r.nr) : null],
        txt: r => [r.name, r.tag, r.nr].filter(Boolean).join(" "), cls: "nm" },
      ...dcPair({ t: W.dr, num: true, v: am("dr"), val: r => r.dr }, { t: W.cr, num: true, v: am("cr"), val: r => r.cr }),   // Settings > Dr / Cr columns
      { t: "Balance", num: true, v: r => r.bal == null ? "" : drcr(r.bal), val: r => r.bal }];
    return [h("div", { class: "rp-lgh" }, h("b", {}, d.ledger.name), h("span", { class: "s" }, " " + (d.ledger.group || ""))),
      grid(h, gst(ui, "lg"), { key: "rp-lg", ctx: coCtx(state.company, ["A/C", d.ledger && d.ledger.name]), cols, rows, total, freeze: 2, title, tcls: "rp-gt", rowKey: r => r.k, help: HELP })];
  }
  // the Day book (old DOS DAY BOOK): each day its Opening Balance, the entries as To / By with the narration under them,
  // the day total (opening included); the Closing Balance ONCE at the bottom, on the same side as an opening
  function daybookGrid(data, ui, title) {
    const days = (data && data.days) || [];
    if (!days.length) return h("div", { class: "card s" }, "No entries in this period.");
    const W = dcWords(), HD = getDisplay().words === "ta" ? { l: "பற்று", r: "வரவு" } : { l: W.dr, r: W.cr };
    const all = [], lay = []; let last = 0;
    days.forEach((d, di) => {
      const op = Number(d.opening); let tdr = op < 0 ? -op : 0, tcr = op > 0 ? op : 0;
      const o = { k: di + "o", date: d.date, name: "Opening Balance", dr: op < 0 ? -op : null, cr: op >= 0 ? op : null, op: true };
      all.push(o); lay.push({ r: o });
      (d.rows || []).forEach((r, i) => { const a = Number(r.amount); if (r.to) tdr += a; else tcr += a;
        const x = { k: di + "-" + i, date: d.date, first: i === 0, name: (r.to ? "To " : "By ") + r.name, nr: r.narration, loan: !!r.loan, dr: r.to ? a : null, cr: r.to ? null : a };
        all.push(x); lay.push({ r: x }); });
      last = tcr - tdr;
      lay.push({ tot: true, r: { name: "Day total · " + fmtD(d.date), dr: tdr, cr: tcr } });
    });
    const layout = (dd, filtered) => filtered ? dd.map(r => ({ r })) : lay;
    const total = (dd, filtered) => filtered
      ? { name: dd.length + " of " + all.length + " found", dr: dd.filter(r => !r.op).reduce((a, r) => a + (r.dr || 0), 0), cr: dd.filter(r => !r.op).reduce((a, r) => a + (r.cr || 0), 0) }
      : { name: "Closing Balance", dr: last < 0 ? -last : null, cr: last >= 0 ? last : null };
    const cols = [{ t: "Date", v: r => r.first ? fmtD(r.date) : "", txt: r => fmtD(r.date) },   // the date on the day's first entry (DOS)
      { t: "Particulars", v: r => r.op ? h("i", {}, r.name) : [r.name, r.nr ? h("div", { class: "s rp-nr" + (r.loan ? " lo" : "") }, r.nr) : null], txt: r => [r.name, r.nr].filter(Boolean).join(" "), cls: "nm" },
      { t: HD.l, num: true, v: r => r.dr == null ? "" : moneyZ(r.dr), val: r => r.dr },
      { t: HD.r, num: true, v: r => r.cr == null ? "" : moneyZ(r.cr), val: r => r.cr }];
    return [grid(h, gst(ui, "db"), { key: "rp-db", ctx: coCtx(state.company, ["A/C", data && data.cash]), cols, rows: all, layout, total, freeze: 1, title, tcls: "rp-gt", rowKey: r => r.k, help: HELP }),
      h("div", { class: "s dbk-note" }, "Opening Balance = " + (data.cash || "Cash") + " at the start of the day; Closing Balance = " + (data.cash || "Cash") + " at the end of the period.")];
  }

  // ---------- page ----------
  return function reportsPage() {
    const co = state.company;
    const ui = (state.ui.reports = state.ui.reports && "loading" in state.ui.reports ? state.ui.reports   // kept choices (app.js keptUi) + defaults
      : { kind: "ledger", mode: "set", branches: false, ledgers: null, data: null, error: "", key: "", loading: false, ...(state.ui.reports || {}) });
    // another company: its figures go; the last used dates stay (owner: "report selections default to the last used values")
    if (ui.coId !== co.id) { const keep = { from: ui.from, to: ui.to, dbFrom: ui.dbFrom, dbTo: ui.dbTo, asof: ui.asof, cAsof: ui.cAsof, cFrom: ui.cFrom, cTo: ui.cTo };
      Object.assign(ui, { coId: co.id, from: null, to: null, dbFrom: null, dbTo: null, asof: null, data: null, key: "", error: "", branches: false, ledger: null, cKey: "", cData: null, cAsof: null, cFrom: null, cTo: null });
      Object.keys(keep).forEach(k => { if (keep[k]) ui[k] = keep[k]; }); }
    const cy = years.currentYear(co.id);
    if (!ui.from) {
      const t = todayISO(), s = cy ? cy.start_date : t.slice(0, 4) + "-04-01", e = cy ? cy.end_date : t;
      ui.from = s; ui.to = t < s ? s : (t > e ? e : t); ui.asof = ui.to;
    }
    // the day book keeps its own period: the last 3 months up to today
    if (!ui.dbFrom) { const t = todayISO(), d = new Date(t + "T00:00:00"); d.setMonth(d.getMonth() - 3); d.setDate(d.getDate() + 1);
      ui.dbFrom = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; ui.dbTo = t; }
    // Reports > Common: only for a Common company or a branch of one
    const kinds = common.group(co) ? KINDS.concat([["common", "Common"]]) : KINDS;
    if (ui.kind === "common" && !common.group(co)) ui.kind = "ledger";
    if (ui.kind === "common") return commonTab(co, ui, kinds);
    const DB = ui.kind === "daybook", FK = DB ? "dbFrom" : "from", TK = DB ? "dbTo" : "to";
    if (!ui.ledgers && !ui.ledgersStarted) {
      ui.ledgersStarted = true;
      sb.from("ledger_accounts").select("id,name,code,nature,kind,account_groups(name)").eq("active", true).order("name").then(({ data }) => { ui.ledgers = data || []; render(); });
    }
    const isStm = ["pl", "bs", "wc"].includes(ui.kind);
    const gridOn = window.innerWidth / (window.appZoom || 1) >= 761 && ["tb", "ledger", "daybook", "pl", "bs", "wc"].includes(ui.kind);
    stmGrid = gridOn && isStm;
    const set = (k, v) => { ui[k] = v; ui.key = ""; render(); };
    // laptop: .main scrolls; phone: the page
    const scroller = () => { const m = document.querySelector(".main"); return m && m.scrollHeight > m.clientHeight + 1 && getComputedStyle(m).overflowY !== "visible" ? m : document.scrollingElement; };
    // a drill-down from a report to a ledger remembers where it came from: "‹ Back to Trial Balance" returns there
    const drill = id => { ui.back = { kind: ui.kind, from: ui.from, to: ui.to, ledger: ui.ledger, y: scroller().scrollTop }; ui.ledger = id; if (ui.kind === "bs" || ui.kind === "wc" || ui.kind === "tb") { const y = years.yearFor(co.id, ui.asof); if (y) ui.from = y.start_date; ui.to = ui.asof; } else if (ui.kind === "pl") { /* keep period */ } ui.kind = "ledger"; ui.key = ""; ui.data = null; render();
      scroller().scrollTop = 0; };

    // what to fetch
    let params = null, run = null;
    const bsFrom = () => { const y = years.yearFor(co.id, ui.asof); return y ? y.start_date : null; };
    if (ui.kind === "daybook") { params = { p_company: co.id, p_from: ui.dbFrom, p_to: ui.dbTo, p_branches: ui.branches }; run = () => sb.rpc("rpt_daybook_dos", params); }
    else if (ui.kind === "ledger") { if (ui.ledger) { params = { p_company: co.id, p_ledger: ui.ledger, p_from: ui.from, p_to: ui.to, p_branches: ui.branches }; run = () => sb.rpc("rpt_ledger", params); } }
    else if (ui.kind === "pl") { params = { p_company: co.id, p_from: ui.from, p_to: ui.to, p_branches: ui.branches }; run = () => sb.rpc("rpt_balances", params); }
    else { const f = bsFrom(); if (f) { params = { p_company: co.id, p_from: f, p_to: ui.asof, p_branches: ui.branches };
      run = async () => { const a = await sb.rpc("rpt_balances", params); if (a.error) return a; const b = await sb.rpc("rpt_prior_pl", { p_company: co.id, p_asof: ui.asof, p_branches: ui.branches }); if (b.error) return b;
        // Trial Balance: also the year's opening balances (opening_info, the same as Entries > Opening balances; with branches,
        // the company's and its branches' added up), for the "Opening balances only" filter
        let op = null;
        if (ui.kind === "tb") { op = {};
          const ids = [co.id].concat(ui.branches ? (state.companies || []).filter(c => c.parent_id === co.id).map(c => c.id) : []);
          const rs = await Promise.all(ids.map(id => { const y = years.yearFor(id, ui.asof); return y ? sb.rpc("opening_info", { p_company: id, p_year: y.id }) : { data: null }; }));
          const e = rs.find(r => r.error); if (e) return e;
          for (const r of rs) for (const x of (r.data && r.data.rows) || []) if (r2(x.opening)) op[x.ledger_id] = r2((op[x.ledger_id] || 0) + Number(x.opening)); }
        let tbo = null;   // the Trial Balance order of the groups (Settings > Chart of accounts > Trial Balance order)
        if (ui.kind === "tb") { const go = await sb.from("account_groups").select("id,tb_order").not("tb_order", "is", null); if (!go.error) { tbo = {}; for (const x of go.data || []) tbo[x.id] = x.tb_order; } }
        return { data: { rows: a.data, prior: b.data, op, tbo } }; }; } }
    const key = params ? ui.kind + JSON.stringify(params) : "";
    if (!params) { ui.data = null; ui.error = ui.kind === "ledger" ? "" : ((isStm || ui.kind === "tb") && !bsFrom() ? "No financial year of " + co.name + " covers " + fmtD(ui.asof) + ". Add the year under Companies > Financial years." : ""); }
    else if (key !== ui.key) {
      ui.key = key; ui.loading = true; ui.error = "";
      run().then(({ data, error }) => { if (ui.key !== key) return; ui.loading = false; ui.error = error ? niceError(error) : ""; ui.data = error ? null : data; ui.dataKind = ui.kind; render();
        if (ui.restoreY != null) { scroller().scrollTop = ui.restoreY; ui.restoreY = null; } });
    }

    // controls
    const dateIn = (v, on, key) => dateBox(h, { key: "rp-" + key, value: v, onChange: on });
    const ctr = [];
    if (ui.kind === "bs" || ui.kind === "wc" || ui.kind === "tb") ctr.push(h("div", {}, h("label", {}, "As on"), dateIn(ui.asof, v => set("asof", v), "asof")));
    else ctr.push(h("div", {}, h("label", {}, "From"), dateIn(ui[FK], v => { ui[FK] = v; if (ui[TK] < v) ui[TK] = v; set(FK, v); }, "from")), h("div", {}, h("label", {}, "To"), dateIn(ui[TK], v => { ui[TK] = v; if (ui[FK] > v) ui[FK] = v; set(TK, v); }, "to")),
      h("div", { class: "pq-w" }, periodQuick(h, ui[FK], ui[TK], (f, t) => { ui[FK] = f; ui[TK] = t; set(FK, f); })));
    if (ui.kind === "daybook") ctr.push(h("div", { class: "row", style: "align-self:flex-end" },
      h("button", { class: "btn sec", onclick: () => { const d = new Date(ui.dbFrom + "T00:00:00"); d.setDate(d.getDate() - 1); const s = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; ui.dbFrom = s; ui.dbTo = s; set("dbFrom", s); } }, "‹ Day"),
      h("button", { class: "btn sec", onclick: () => { const d = new Date(ui.dbTo + "T00:00:00"); d.setDate(d.getDate() + 1); const s = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; ui.dbFrom = s; ui.dbTo = s; set("dbTo", s); } }, "Day ›")));
    if (ui.kind === "ledger") ctr.push(h("div", { class: "grow", style: "min-width:200px" }, h("label", {}, "Account"),
      picker.pickerField({ items: Object.assign(picker.ledgerItems(ui.ledgers), { asOn: ui.to }), value: ui.ledger || "", placeholder: ui.ledgers ? "Choose the account..." : "Loading...", title: "Choose the account", disabled: !ui.ledgers, onPick: id => { ui.ledger = id; set("ledger", id); } })));
    if (isStm) { const s = h("select", { onchange: e => { ui.openG = {}; set("mode", e.target.value); } }, h("option", { value: "set" }, "Groups " + (getDisplay().groups === "open" ? "open" : "closed") + " (Settings)"), h("option", { value: "detail" }, "All groups open"), h("option", { value: "groups" }, "All groups closed")); if (!["set", "detail", "groups"].includes(ui.mode)) ui.mode = "set"; s.value = ui.mode;
      ctr.push(h("div", {}, h("label", {}, "Show"), s)); }
    if (ui.kind === "tb") { const s = h("select", { onchange: e => { ui.tbOpen = e.target.value; render(); } }, h("option", { value: "all" }, "All (as on)"), h("option", { value: "open" }, "Opening balances only")); s.value = ui.tbOpen || "all";
      ctr.push(h("div", {}, h("label", {}, "Balances"), s)); }
    if (ui.kind === "tb") { const s = h("select", { onchange: e => { ui.tbMode = e.target.value; render(); } }, h("option", { value: "accounts" }, "Accounts under their groups"), h("option", { value: "groups" }, "Groups only")); s.value = ui.tbMode || "accounts";
      ctr.push(h("div", {}, h("label", {}, "Show"), s)); }

    let body;
    U = ["tb", "pl", "bs", "wc"].includes(ui.kind);
    // laptop / tablet: Trial Balance, Ledger and Day book as the standard grid with the slim header (the title in the grid bar)
    const gTitle = ({ daybook: "Day book", ledger: "Ledger", tb: "Trial Balance" }[ui.kind] || "") + " · " +
      ((ui.kind === "tb" || ui.kind === "bs" || ui.kind === "wc") ? "as on " + fmtD(ui.asof) : fmtD(ui[FK]) + (ui[TK] !== ui[FK] ? " to " + fmtD(ui[TK]) : "")) + (U && unitNote() ? " · " + unitNote() : "") + (ui.kind === "tb" && ui.tbOpen === "open" ? " · Opening balances only" : "");
    if (ui.error) body = h("div", { class: "err" }, ui.error);
    else if (ui.kind === "ledger" && !ui.ledger) body = h("div", { class: "card s" }, "Choose an account to see its ledger.");
    else if (!ui.data || ui.dataKind !== ui.kind || ui.loading) body = h("div", { class: "card s" }, "Loading...");
    else if (ui.kind === "daybook") body = gridOn ? daybookGrid(ui.data, ui, gTitle) : daybookView(ui.data, ui);
    else if (ui.kind === "ledger") body = gridOn ? ledgerGrid(ui.data, ui, gTitle) : ledgerView(ui.data);
    else if (ui.kind === "pl") body = plView(ui.data, ui, drill);
    else if (ui.kind === "bs") body = bsView(ui.data, ui, drill).els;
    else if (ui.kind === "tb") { const d = tbSort(ui.tbOpen === "open" ? openOnlyTb(ui.data) : ui.data); body = gridOn ? tbGrid(d, ui, drill, gTitle) : tbView(d, ui, drill); }
    else body = wcView(ui.data, ui, drill);

    const titleOf2 = k => ({ daybook: "Day book", tb: "Trial Balance", pl: "Profit & Loss", bs: "Balance Sheet", wc: "Working Capital" }[k] || "the report");
    const titleOf = { daybook: "Day book", ledger: "Ledger", tb: "Trial Balance", pl: "Profit & Loss", bs: "Balance Sheet", wc: "Working Capital" }[ui.kind];
    const period = (isStm && ui.kind !== "pl") || ui.kind === "tb" ? "as on " + fmtD(ui.asof) : fmtD(ui[FK]) + (ui[TK] !== ui[FK] ? " to " + fmtD(ui[TK]) : "");
    return h("div", { class: gridOn ? "gd-page" : null }, window.innerWidth < 761 && h("div", { class: "row noprint rp-top" + (gridOn ? " gd-slim" : "") }, h("h2", {}, "Reports - " + co.code),   // laptop: the title is the report switcher in the filter line (repswitch.js)
        h("div", { class: "rp-tabs" }, kinds.map(([k, t]) => h("button", { class: "seg" + (ui.kind === k ? " on" : ""), onclick: () => { ui.kind = k; ui.back = null; ui.key = ""; ui.data = null; render(); } }, t)))),
      h("div", { class: "card noprint rp-ctl" + (gridOn ? " gd-fb rp-slim" : "") }, h("div", { class: "row" + (gridOn ? " lr-ctl" : ""), style: gridOn ? null : "align-items:flex-end;flex-wrap:wrap" }, RS(titleOf, "r:" + ui.kind), ctr,
          h("span", { class: "grow" }), paiseSwitch(h, render, "acc"), excelBtn(h), h("button", { class: "mini rp-print", onclick: () => printAsk(h) }, "Print"))),
      ui.cashBack && ui.kind === "daybook" && cashBackBtn(ui),
      ui.back && ui.kind === "ledger" && h("button", { class: "mini noprint back-btn", onclick: () => { const b = ui.back; ui.back = null;
        Object.assign(ui, { kind: b.kind, from: b.from, to: b.to, ledger: b.ledger, key: "", data: null, restoreY: b.y }); render(); } },
        "‹ Back to " + titleOf2(ui.back.kind)),
      h("div", { class: "rep-title" + (gridOn ? " gd-ptitle" : "") }, h("b", {}, co.name), h("span", {}, titleOf + " · " + period + (U && unitNote() ? " · " + unitNote() : ""))),
      body);
  };
}
