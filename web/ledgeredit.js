import { gate } from "./leave.js";   // Save says why it cannot save
import { textHas } from "./popup.js";   // search ignoring spaces / dots
// RECONCILIATION (Work > Reconciliation; replaces "Ledger lines"; migrations 037 + 043).
// Step 1, the summary: As on a date, or a Period From - To. The balance sheet split into Working Capital, the Rest of the
// balance sheet and the Net Profit (income and expenses of the period); each opens to its groups and accounts.
// An account (tapped there, or chosen straight from the A/C picker at the top) opens step 2: its LEDGER, where every
// Cash / Bank book line can be changed on the spot: A/C particulars (the line's head), Dr / Cr amount (typing in the other
// column moves the line to that side), Narration and the Bill (attach / open / remove). Save sends the changed lines, one
// call per book day (edit_voucher_lines -> save_voucher, so every Cash / Bank book rule applies: role, access, period lock,
// financial year, the bill belongs to the company). Journals, loans, collections and openings are read-only here.
// COMMON COMPANY (owner: "Reconciliation -> Common / Branch split voucher functionality is not incorporated"; migration 079):
// every Cash / Bank book line has its branch split, as in the book: a Split column (phone: a ⑂ chip) shows "⑂ n" / "⑂ Split"
// and opens the same split sheet (branch, branch A/C head, amount; + Add a branch row, Load previous share, Same A/C head for
// all); a changed AMOUNT refits the split in the same proportion (the last branch takes the rounding), a changed A/C HEAD moves
// the branch rows that had the old head. A line not split / not adding up cannot be saved. In a BRANCH the lines written by
// the Common split are read only ("⑂ from Common": change them in the Common company).
import { periodQuick, dateBox } from "./datebox.js";
import { dcWords, getDisplay, arrangeNegatives, nf, sideSwap } from "./display.js";
import { pickAndUpload, openBill } from "./bills.js";

export function makeLedgerEditPage(env) {
  const { h, sb, state, render, toast, niceError, picker, years } = env;

  const pad = n => String(n).padStart(2, "0");
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const r2 = x => Math.round(x * 100) / 100;
  const money = n => { const v = r2(n); return v === 0 ? "" : nf(Math.abs(v), { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  const moneyZ = n => nf(Math.abs(r2(n)), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtD = iso => (iso ? iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) : "");
  const phone = () => window.innerWidth / (window.appZoom || 1) < 760;
  const canEdit = () => state.me && ["admin", "manager", "agent"].includes(state.me.role);
  const keyOf = r => r.voucher_id + ":" + r.line_no;
  const bal = (v, w) => (r2(v) === 0 ? "0.00" : moneyZ(v) + " " + (v > 0 ? w.dr : w.cr));
  const num = s => { const v = Number(String(s == null ? "" : s).replace(/,/g, "").trim()); return isFinite(v) ? v : NaN; };

  // the period of the screen: As on = the financial year start .. the date
  const period = ui => {
    if (ui.mode === "period") return { from: ui.from, to: ui.to };
    const y = years.yearFor(state.company.id, ui.asof);
    return { from: y ? y.start_date : ui.asof.slice(0, 4) + "-04-01", to: ui.asof };
  };

  // ---------- step 2: the ledger lines ----------
  const sideOf = r => (Number(r.dr) ? "dr" : "cr");
  const amtOf = r => Number(r.dr) || Number(r.cr);
  // what is changed on a line compared with the database (null = nothing); bad = an amount that cannot be saved
  const changeOf = (ui, r) => {
    const e = ui.edits[keyOf(r)]; if (!e) return null;
    const c = {};
    if (e.head && e.head !== r.head_id) c.ledger_id = e.head;
    if (e.nar != null && e.nar !== (r.narration || "")) c.narration = e.nar;
    if (e.amt != null) { const a = num(e.amt); if (r2(a) !== r2(amtOf(r))) c.amount = r2(a); }
    if (e.side && e.side !== sideOf(r)) c.direction = (e.side === "dr") === !!r.own ? "IN" : "OUT";
    if (e.bill !== undefined && (e.bill || null) !== (r.bill_path || null)) c.bill_path = e.bill || null;
    if (needsSplit(r) && e.splits !== undefined && !sameSp(e.splits, r.splits)) c.splits = normSp(e.splits);
    return Object.keys(c).length ? c : null;
  };
  const badAmt = (ui, r) => { const e = ui.edits[keyOf(r)]; if (!e || e.amt == null) return false; const a = num(e.amt); return !(a > 0) || r2(a) !== a; };
  const changed = ui => (ui.rows || []).filter(r => r.kind === "voucher" && changeOf(ui, r));
  // a changed Common line whose split does not add up cannot be saved
  const badSplit = (ui, r) => needsSplit(r) && !!changeOf(ui, r) && !badAmt(ui, r) && !splitOk(ui, r);
  const anyBad = ui => (ui.rows || []).some(r => r.kind === "voucher" && (badAmt(ui, r) || badSplit(ui, r)));
  const badText = ui => (ui.rows || []).some(r => r.kind === "voucher" && badAmt(ui, r)) ? "An amount must be more than 0 (at most 2 decimals)."
    : "Split each changed line to the branches so that it adds up to its amount (⑂ Split).";

  // ---------- a Common company: the branch split of a book line ----------
  const isCommon = () => !!state.company && state.company.company_type === "COMMON";
  const branchesOf = () => (state.companies || []).filter(c => c.parent_id === state.company.id && c.company_type === "BRANCH" && c.active !== false)
    .sort((a, b) => String(a.code).localeCompare(String(b.code), undefined, { numeric: true }));
  // a line typed in a Common book (not one from a loan / collection import link) carries a split
  const needsSplit = r => isCommon() && r.kind === "voucher" && !r.common && !r.old_link;
  const spOf = (ui, r) => { const e = ui.edits[keyOf(r)]; return e && e.splits !== undefined ? e.splits : (r.splits || null); };
  const curAmt = (ui, r) => { const e = ui.edits[keyOf(r)]; return e && e.amt != null ? num(e.amt) : amtOf(r); };
  const spTot = sp => r2((sp || []).reduce((t, x) => t + Number(x.amount || 0), 0));
  const splitOk = (ui, r) => { if (!needsSplit(r)) return true; const sp = spOf(ui, r);
    return !!(sp && sp.length && sp.every(x => x.company_id && x.ledger_id && Number(x.amount) > 0) && spTot(sp) === r2(curAmt(ui, r))); };
  const normSp = sp => (sp || []).map(x => ({ company_id: x.company_id, ledger_id: x.ledger_id, amount: r2(Number(x.amount)) }));
  const sameSp = (a, b) => JSON.stringify(normSp(a)) === JSON.stringify(normSp(b));
  // the split fitted to a new amount in the same proportion; whole rupees when the amounts are whole; the last branch takes the rest
  const fitSplit = (sp, amt) => {
    const t = spTot(sp), whole = Number.isInteger(amt) && sp.every(x => Number.isInteger(Number(x.amount))); let left = amt;
    return normSp(sp).map((x, k) => { const raw = t ? x.amount * amt / t : 0;
      const a = k === sp.length - 1 ? r2(left) : whole ? Math.round(raw) : r2(raw); left = r2(left - a); return { ...x, amount: a }; })
      .filter(x => x.amount !== 0);
  };
  const coCode = id => ((state.companies || []).find(c => c.id === id) || {}).code || "?";

  function loadLedger(ui) {
    if (!ui.ledger || ui.step !== "led") return;
    const p = period(ui), k = [state.company.id, ui.ledger, p.from, p.to].join("|");
    if (ui.key === k) return;
    ui.key = k; ui.loading = true; ui.error = "";
    sb.rpc("ledger_edit_lines", { p_company: state.company.id, p_ledger: ui.ledger, p_from: p.from, p_to: p.to }).then(({ data, error }) => {
      if (ui.key !== k) return;
      ui.loading = false;
      if (error) { ui.error = niceError(error); ui.rows = null; }
      else { ui.rows = data.rows || []; ui.opening = Number(data.opening || 0); ui.edits = {}; }
      render();
    });
  }
  // ---------- step 1: the summary ----------
  function loadSum(ui) {
    if (ui.step === "led") return;
    const p = period(ui), k = [state.company.id, p.from, p.to].join("|");
    if (ui.skey === k) return;
    ui.skey = k; ui.sloading = true; ui.serror = "";
    Promise.all([sb.rpc("rpt_balances", { p_company: state.company.id, p_from: p.from, p_to: p.to, p_branches: false }),
      sb.rpc("rpt_prior_pl", { p_company: state.company.id, p_asof: p.to, p_branches: false })]).then(([a, b]) => {
      if (ui.skey !== k) return;
      ui.sloading = false;
      const err = a.error || b.error;
      if (err) { ui.serror = niceError(err); ui.sum = null; } else ui.sum = { rows: a.data || [], prior: Number(b.data || 0) };
      render();
    });
  }
  function loadLedgers(ui) {
    if (ui.ledgers || ui.ledgersStarted) return;
    ui.ledgersStarted = true;
    sb.from("ledger_accounts").select("id,name,code,nature,kind,account_groups(name)").eq("active", true).order("name")
      .then(({ data, error }) => { if (error) ui.error = niceError(error); ui.ledgers = data || []; render(); });
  }
  // leaving unsaved changes behind (another account / period / the summary) is asked first
  const okToLeave = ui => !changed(ui).length || confirm(changed(ui).length + " changed line(s) are not saved. Leave them?");
  // steps: "sum" (Balance Sheet) -> "wc" / "pl" (Working Capital / Profit & Loss report) -> "led" (a ledger).
  // ui.via = the step a ledger was opened from (its Back goes there); ui.ys = each step's scroll position.
  const STEP = { sum: "Reconciliation", wc: "Working Capital", pl: "Profit & Loss" };
  const mainEl = () => document.querySelector(".main");
  const keepY = ui => { const m = mainEl(); (ui.ys ||= {})[ui.step] = m ? m.scrollTop : 0; };
  const goStep = (ui, step) => {
    if (!okToLeave(ui)) return;
    if (ui.step !== "led") keepY(ui);
    Object.assign(ui, { step, rows: null, edits: {}, key: "" }); render();
    const y = (ui.ys || {})[step] || 0; requestAnimationFrame(() => { const m = mainEl(); if (m) m.scrollTop = y; });
  };
  const openSection = (ui, k) => { keepY(ui); ui.step = k; render(); const m = mainEl(); if (m) m.scrollTop = 0; };
  const openLedger = (ui, id) => {
    if (ui.step === "led" && id === ui.ledger) return;
    if (!okToLeave(ui)) return;
    if (ui.step !== "led") { keepY(ui); ui.via = ui.step; }
    Object.assign(ui, { ledger: id, step: "led", rows: null, edits: {}, key: "", q: "" });
    render(); const m = mainEl(); if (m) m.scrollTop = 0;
  };

  async function save(ui) {
    const list = changed(ui);
    if (!list.length || ui.saving) return;
    if (anyBad(ui)) { ui.error = badText(ui); render(); return; }
    ui.saving = true; ui.error = ""; render();
    const byV = new Map();
    for (const r of list) { if (!byV.has(r.voucher_id)) byV.set(r.voucher_id, { version: r.version, date: r.date, book: r.book, ch: [] });
      byV.get(r.voucher_id).ch.push({ line_no: r.line_no, ...changeOf(ui, r) }); }
    const errs = []; let ok = 0;
    for (const [id, v] of byV) {
      const { error } = await sb.rpc("edit_voucher_lines", { p_voucher: id, p_version: v.version, p_changes: v.ch });
      if (error) errs.push(fmtD(v.date) + " " + v.book + ": " + niceError(error)); else ok += v.ch.length;
    }
    ui.saving = false;
    // reload: saved lines show their new values (a line moved to another account leaves this ledger)
    const keep = ui.edits; ui.key = ""; ui.skey = ""; loadLedger(ui);
    if (errs.length) { ui.error = errs.join(" · "); ui.keepAfterLoad = keep; }
    if (ok) toast(ok + " line(s) saved");
    render();
  }

  // keys in the boxes of a line: Up / Down / Enter move to the same box of the next line, Esc puts the old value back
  function boxKeys(e, cls, old) {
    const all = [...document.querySelectorAll("." + cls)].filter(x => !x.disabled);
    const i = all.indexOf(e.target);
    if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); const n = all[i + 1]; if (n) { n.focus(); n.select(); } }
    else if (e.key === "ArrowUp") { e.preventDefault(); const n = all[i - 1]; if (n) { n.focus(); n.select(); } }
    // Esc puts the old value back; when nothing was changed it is the screen's Esc (one step back)
    else if (e.key === "Escape" && String(e.target.value) !== String(old ?? "")) { e.preventDefault(); e.target.value = old; e.target.dispatchEvent(new Event("input")); }
  }

  const isPL = r => r.report_type !== "BS" || r.nature === "Income" || r.nature === "Expense";
  const cl = r => Number(r.closing);
  const sumOf = list => r2(list.reduce((a, r) => a + cl(r), 0));
  // the SAME sides as Reports (Balance Sheet / Working Capital / P&L), so the figures and totals agree:
  //   "wc": Current Liabilities (chart 3) left | Current Assets (chart 1) right
  //   "bs": liabilities (chart 3, 4, 5) left | assets (chart 1, 2) right, an account on no chart line by its balance
  //   then a balance on the other side follows the Settings choice `neg` (brackets / move the group / move the account);
  //   "pl": each account by its balance, Dr (expenses) left | Cr (income) right (P&L always splits accounts).
  // Each group of a side is one line (▸ opens its accounts); a moved part of a group is a line of its own on the other side.
  const groupItems = (list, key, kind) => {
    const mk = (r, amt) => ({ ...r, amt: r2(amt), ord: r.chart_ord });
    let L = [], R = [];
    if (kind === "pl") { for (const r of list) { const v = cl(r); if (r2(v) > 0) L.push(mk(r, v)); else if (r2(v) < 0) R.push(mk(r, -v)); } }
    else {
      for (const r of list) { const v = cl(r), c = r.chart_code;
        if (c === "1" || c === "2") R.push(mk(r, v)); else if (c === "3" || c === "4" || c === "5") L.push(mk(r, -v));
        else if (v >= 0) R.push(mk(r, v)); else L.push(mk(r, -v)); }
      [L, R] = arrangeNegatives(L, R, getDisplay().neg);
    }
    const items = (rows, sd) => {
      const gs = [];
      for (const r of rows.slice().sort((a, b) => (a.moved ? 1 : 0) - (b.moved ? 1 : 0) || (a.ord || 0) - (b.ord || 0))) {
        const gk = r.group_id + (r.moved ? ":m" : ""); let g = gs.find(x => x.gk === gk);
        if (!g) gs.push(g = { gk, name: r.group_name || "No group", rows: [] }); g.rows.push(r); }
      return gs.map(g => ({ key: key + ":" + sd + ":" + g.gk, name: g.name, amt: r2(g.rows.reduce((a, r) => a + r.amt, 0)),
        kids: g.rows.map(r => ({ name: r.ledger_name, amt: r.amt, acc: r.ledger_id })) }));
    };
    return { L: items(L, "L"), R: items(R, "R") };
  };
  const sideAmt = v => (r2(v) < 0 ? "(" + moneyZ(-v) + ")" : moneyZ(v));     // a balance on the other side: (amount)
  function rowEl(ui, w, it, depth) {
    // a group starts open or closed as the Settings screen says ("Statement groups"); a tap changes it here
    const op = it.key && (it.key in ui.open ? ui.open[it.key] : getDisplay().groups === "open"), has = it.kids && it.kids.length, go = it.acc ? () => openLedger(ui, it.acc) : it.go || (has ? () => { ui.open[it.key] = !op; render(); } : null);
    const out = [h("div", { class: "rc-r d" + depth + (it.big ? " big" : "") + (it.link ? " link " + it.link : "") + (it.bad ? " bad" : "") + (go ? " click" : ""), role: go ? "button" : null,
      title: it.acc ? "Open the ledger" : it.go ? "Open the " + it.name.replace(/ \(.*/, "") + " report" : null, onclick: go },
      h("span", { class: "nm" }, (has ? (op ? "▾ " : "▸ ") : "") + it.name),
      h("span", { class: "am" }, sideAmt(it.amt)))];
    if (op) for (const k of it.kids) out.push(...rowEl(ui, w, k, depth + 1));
    return out;
  }
  const twoSides = (ui, w, lt, rt, L, R, kind) => {
    if (sideSwap(kind || "bs")) [lt, rt, L, R] = [rt, lt, R, L];   // the user's own left / right choice (Settings > Just for you)
    const side = (title, list) => h("div", { class: "rc-side" }, h("div", { class: "rc-h" }, h("b", {}, title)),
      list.length ? list.flatMap(it => rowEl(ui, w, it, 0)) : h("div", { class: "s" }, "—"),
      h("div", { class: "rc-r tot" }, h("span", { class: "nm" }, "Total"), h("span", { class: "am" }, sideAmt(r2(list.reduce((a, x) => a + x.amt, 0))))));
    return h("div", { class: "rc-grid" }, side(lt, L), side(rt, R));
  };
  const plStart = ui => fmtD(years.yearFor(state.company.id, period(ui).to)?.start_date || period(ui).from);
  const wait = (ui, root) => { if (ui.serror) root.append(h("div", { class: "err" }, ui.serror)); else if (!ui.sum) root.append(h("div", { class: "card s" }, "Loading…")); return !ui.sum; };

  // opening the screen again: fresh figures and accounts, unless there are unsaved changes
  view.refresh = ui => { if (!changed(ui).length) Object.assign(ui, { key: "", skey: "", ledgers: null, ledgersStarted: false }); };
  return view;

  function view() {
    const co = state.company;
    const ui = (state.ui.ledgeredit ||= { mode: "asof", step: "sum", ledger: null, rows: null, edits: {}, q: "", key: "", skey: "", error: "", open: {} });
    if (ui.coId !== co.id) Object.assign(ui, { coId: co.id, asof: null, from: null, to: null, step: "sum", rows: null, sum: null, edits: {}, key: "", skey: "", error: "", open: {} });
    if (!ui.asof) {
      const cy = years.currentYear(co.id), t = todayISO(), s = cy ? cy.start_date : t.slice(0, 4) + "-04-01", e = cy ? cy.end_date : t;
      ui.from = s; ui.to = ui.asof = t < s ? s : (t > e ? e : t);
    }
    ui.mode ||= "asof"; ui.step ||= "sum"; ui.open ||= {};
    loadLedgers(ui); loadSum(ui); loadLedger(ui);
    if (ui.keepAfterLoad && ui.rows && !ui.loading) {     // a day that failed to save keeps its typed changes
      const k = ui.keepAfterLoad; ui.keepAfterLoad = null;
      for (const r of ui.rows) if (r.kind === "voucher" && k[keyOf(r)]) ui.edits[keyOf(r)] = k[keyOf(r)];
    }
    const w = dcWords(), edit = canEdit(), led = ui.step === "led";

    // ---------- the top bar: As on / Period, the dates, any account ----------
    const setDate = k => v => { if (okToLeave(ui)) { ui[k] = v; ui.key = ""; } render(); };
    const date = (k, label) => h("label", { class: "le-d" }, label, dateBox(h, { key: "le-" + k, value: ui[k], label, onChange: setDate(k) }));
    const mode = h("div", { class: "seg-g rc-mode" },
      ["asof", "period"].map(m => h("button", { class: ui.mode === m ? "on" : "", onclick: () => { if (ui.mode === m || !okToLeave(ui)) return; ui.mode = m; ui.key = ""; render(); } }, m === "asof" ? "As on" : "Period")));
    const acc = picker.pickerField({ items: picker.ledgerItems(ui.ledgers || []), value: led ? ui.ledger : "", placeholder: "Open an account (A/C Master)", title: "Account",
      onPick: id => id && openLedger(ui, id) });
    const top = h("div", { class: "le-top" }, h("h2", {}, "Reconciliation"), mode,
      ui.mode === "asof" ? date("asof", "As on") : [date("from", "From"), date("to", "To")],
      h("div", { class: "le-acc" }, acc),
      ui.mode === "asof" ? null : periodQuick(h, ui.from, ui.to, (f, t) => { if (!okToLeave(ui)) return; ui.from = f; ui.to = t; ui.key = ""; render(); }),
      led && h("input", { type: "search", class: "le-q", placeholder: "Find in narration, particulars, amount", value: ui.q,
        oninput: e => { ui.q = e.target.value; clearTimeout(ui.qt); ui.qt = setTimeout(() => { render(); const s = document.querySelector(".le-q"); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } }, 250); } }));

    if (ui.step === "wc" || ui.step === "pl") return sectionView(ui, w, top, ui.step);
    if (!led) return summaryView(ui, w, top);
    return ledgerView(ui, w, edit, top);
  }

  // ---------- step 1 (Balance Sheet) and the Working Capital / Profit & Loss reports ----------
  // the BALANCE SHEET as on the To date (Liabilities | Assets): Working Capital ONE line and Profit & Loss ONE line, each
  // opening its own report (next screen); every other balance-sheet group a line that opens to its accounts. Profit of
  // earlier years not closed to Capital and a difference in the opening balances are lines too, so both sides total the same.
  function summaryView(ui, w, top) {
    const root = h("div", { class: "rc" }, top);
    if (wait(ui, root)) return root;
    const p = period(ui), rows = ui.sum.rows;
    const it = groupItems(rows.filter(r => !isPL(r) && r.subtype !== "WC"), "g", "bs");
    // Working Capital and Profit & Loss always show (also at 0: e.g. a company whose accounts are all current ones has
    // Working Capital 0, and its accounts are reached only through that line); the other lines only when not 0
    const put = (item, v) => { if (r2(v) === 0 && !item.go) return; (v > 0 || (v === 0 && !item.zl) ? it.R : it.L).push({ ...item, amt: Math.abs(v) }); };
    const wc = sumOf(rows.filter(r => !isPL(r) && r.subtype === "WC"));
    put({ name: wc >= 0 ? "Working Capital" : "Working Capital (shortfall)", link: "wc", go: () => openSection(ui, "wc") }, wc);
    const pl = sumOf(rows.filter(isPL));                       // Dr = loss
    put({ name: pl === 0 ? "Profit & Loss" : pl < 0 ? "Profit & Loss (net profit)" : "Profit & Loss (net loss)", link: "pl", zl: true, go: () => openSection(ui, "pl") }, pl);
    const prior = r2(ui.sum.prior);                            // + = earlier loss not closed
    put({ name: prior < 0 ? "Profit of earlier years (not yet closed to Capital)" : "Loss of earlier years (not yet closed to Capital)" }, prior);
    const diff = r2(rows.reduce((a, r) => a + cl(r), 0) + prior);
    put({ name: "Difference in opening balances", bad: true }, -diff);
    root.append(...[diff ? h("div", { class: "note-bad" }, "Books differ by " + moneyZ(diff) + " (opening balances)") : null,
      h("div", { class: "card rc-bs" }, h("div", { class: "rc-t" }, h("b", {}, "Balance Sheet as on " + fmtD(p.to)),
          h("span", { class: "s" }, " · ledgers open " + fmtD(p.from) + " to " + fmtD(p.to))),
        twoSides(ui, w, "Liabilities", "Assets", it.L, it.R)),
      h("div", { class: "pg-desc" }, "Tap Working Capital or Profit & Loss for its report, a group for its accounts, an account for its ledger. In the ledger, change a Cash / Bank book line's particulars, amount, Dr / Cr, narration or bill, then Save.")].filter(Boolean));
    return root;
  }

  // the WORKING CAPITAL report (Current Liabilities | Current Assets) or the PROFIT & LOSS report (Dr: expenses | Cr: income,
  // the financial year start .. the To date); groups open to their accounts, an account opens its ledger.
  function sectionView(ui, w, top, k) {
    const root = h("div", { class: "rc" }, top, h("div", { class: "row le-bar" }, h("button", { class: "mini back-btn", onclick: () => goStep(ui, "sum") }, "‹ Back to Reconciliation")));
    if (wait(ui, root)) return root;
    const p = period(ui), wc = k === "wc";
    const rows = ui.sum.rows.filter(r => wc ? !isPL(r) && r.subtype === "WC" : isPL(r));
    const it = groupItems(rows, k, wc ? "wc" : "pl");         // the same sides as Reports
    const tl = r2(it.L.reduce((a, x) => a + x.amt, 0)), tr = r2(it.R.reduce((a, x) => a + x.amt, 0));
    if (wc) { const net = r2(tr - tl); if (net >= 0) it.L.push({ name: "Working Capital", amt: net, big: true }); else it.R.push({ name: "Working Capital (shortfall)", amt: -net, big: true }); }
    else { const np = r2(tr - tl); if (np > 0) it.L.push({ name: "Net Profit", amt: np, big: true }); else if (np < 0) it.R.push({ name: "Net Loss", amt: -np, big: true }); }
    root.append(h("div", { class: "card rc-bs rc-sec " + k }, h("div", { class: "rc-t" },
        h("b", {}, wc ? "Working Capital as on " + fmtD(p.to) : "Profit & Loss " + plStart(ui) + " to " + fmtD(p.to)),
        h("span", { class: "s" }, " · ledgers open " + fmtD(p.from) + " to " + fmtD(p.to))),
      wc ? twoSides(ui, w, "Current Liabilities", "Current Assets", it.L, it.R) : twoSides(ui, w, w.dr + " (expenses)", w.cr + " (income)", it.L, it.R, "pl")),
      h("div", { class: "pg-desc" }, "Tap a group for its accounts, an account for its ledger."));
    return root;
  }

  // ---------- the split sheet (the same as the Cash / Bank book's) ----------
  async function openSplit(ui, r) {
    const e = ui.edits[keyOf(r)] ||= {};
    const head = e.head || r.head_id, amt = curAmt(ui, r);
    if (!head || !(amt > 0)) { toast("Choose the A/C head and type the amount first"); return; }
    const own = spOf(ui, r), brs = branchesOf();
    if (!brs.length) { toast("This Common company has no branches yet"); return; }
    const { data } = await sb.rpc("common_last_split", { p_company: state.company.id, p_ledger: head });
    const last = Array.isArray(data) ? data.filter(x => brs.some(b => b.id === x.company_id)) : [];
    ui.split = { k: keyOf(r), rows: own && own.length ? normSp(own).map(x => ({ ...x, amount: String(x.amount) })) : [{ company_id: "", ledger_id: head, amount: String(amt) }], last,
      focusBranch: own && own.length ? null : 0 };   // a new split: ONE row, the line's A/C head, the whole amount, the branch to choose (as the Cash / Bank book)
    render();
  }
  function splitSheet(ui, w) {
    const sp = ui.split; if (!sp) return null;
    const r = (ui.rows || []).find(x => x.kind === "voucher" && keyOf(x) === sp.k); if (!r) { ui.split = null; return null; }
    const e = ui.edits[sp.k] ||= {}, brs = branchesOf(), amt = curAmt(ui, r), head = e.head || r.head_id;
    const fig = n => nf(Number(n) || 0, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const tot = () => spTot(sp.rows), used = () => sp.rows.filter(x => num(x.amount) > 0);
    const okNow = () => used().length > 0 && used().every(x => x.company_id && x.ledger_id) && tot() === r2(amt);
    const close = () => { ui.split = null; render(); };
    const addRow = () => { const prev = sp.rows[sp.rows.length - 1];
      sp.rows.push({ company_id: "", ledger_id: prev && prev.ledger_id ? prev.ledger_id : head, amount: String(Math.max(r2(amt - tot()), 0) || "") });
      sp.focusBranch = sp.rows.length - 1; render(); };
    const loadPrev = () => { if (!sp.last.length) return; sp.rows = fitSplit(sp.last, amt).map(x => ({ ...x, amount: String(x.amount) })); sp.focus = 0; render(); };
    const sameHead = () => { sp.rows.forEach(x => { if (!x.ledger_id) x.ledger_id = head; }); sp.focus = 0; render(); };
    const prevText = sp.last.length ? sp.last.map(x => coCode(x.company_id) + " " + fig(x.amount)).join(" · ") : "";
    const foot = h("div", { class: "cv-tot" });
    const okBtn = h("button", { class: "btn", onclick: () => { if (!okNow()) return;
      e.splits = used().map(x => ({ company_id: x.company_id, ledger_id: x.ledger_id, amount: num(x.amount) })); e.spBase = e.splits; close(); } }, "OK");
    const upd = () => { const d = r2(amt - tot());
      foot.textContent = "Split total " + fig(tot()) + " of " + fig(amt) + (d ? " · " + (d > 0 ? "still to split " : "too much by ") + fig(Math.abs(d)) : " ✓");
      foot.classList.toggle("bad", !!d); okBtn.disabled = !okNow(); };
    const rowEl = (x, k) => {
      const toAmt = () => setTimeout(() => { const a = document.querySelector('.cv-sheet input[data-cvk="' + k + '"]'); if (a) { a.focus(); a.select(); } }, 0);
      let kb = false;   // the branch was chosen with the keys (Enter then goes on)
      const taken = new Set(sp.rows.filter((y, j) => j !== k).map(y => y.company_id).filter(Boolean));
      const sel = h("select", { "data-cvb": String(k), onchange: ev => { x.company_id = ev.target.value; upd(); if (x.company_id && !kb) toAmt(); },   // a mouse pick goes on; ↑ ↓ only choose
          onkeydown: ev => { kb = ev.key !== "Enter"; if (ev.key === "Enter" && x.company_id) { ev.preventDefault(); toAmt(); } }, onmousedown: () => { kb = false; } },
        h("option", { value: "" }, "— choose the branch —"), brs.filter(b => !taken.has(b.id) || b.id === x.company_id).map(b => h("option", { value: b.id }, b.name + " (" + b.code + ")")));
      sel.value = x.company_id || "";
      const hd = picker.pickerField({ items: picker.ledgerItems(ui.ledgers || [], r.header_id), value: x.ledger_id, placeholder: "A/C head", title: "The branch's A/C head",
        onPick: id => { const old = x.ledger_id; x.ledger_id = id; sp.rows.slice(k + 1).forEach(y => { if (!y.ledger_id || y.ledger_id === old) y.ledger_id = id; }); sp.focus = k; render(); } });
      const inp = h("input", { class: "amt", inputmode: "decimal", value: x.amount, placeholder: "0", "data-cvk": String(k),
        oninput: ev => { x.amount = ev.target.value; upd(); },
        onkeydown: ev => { if (ev.key !== "Enter") return; ev.preventDefault();
          if (okNow()) { okBtn.focus(); return; }
          const nx = document.querySelector('.cv-sheet input[data-cvk="' + (k + 1) + '"]'); if (nx) { nx.focus(); nx.select(); }
          else if (tot() < amt && sp.rows.length < brs.length) addRow(); } });
      return h("div", { class: "cv-row" }, sel, h("div", { class: "cv-head" }, hd), inp,
        h("button", { class: "btn sec sq", title: "Remove this row", "aria-label": "Remove this row", onclick: () => { sp.rows.splice(k, 1); render(); } }, "✕"));
    };
    const headName = ((ui.ledgers || []).find(l => l.id === head) || {}).name || "";
    const side = e.side || sideOf(r);
    const sheet = h("div", { class: "modal", onclick: ev => { if (ev.target === ev.currentTarget) close(); }, onkeydown: ev => { if (ev.key === "Escape") { ev.stopPropagation(); close(); }
        else if (ev.altKey && ev.code === "KeyA") { ev.preventDefault(); ev.stopPropagation(); addRow(); }
        else if (ev.altKey && ev.code === "KeyP") { ev.preventDefault(); ev.stopPropagation(); loadPrev(); }
        else if (ev.altKey && ev.code === "KeyS") { ev.preventDefault(); ev.stopPropagation(); sameHead(); } } },
      h("div", { class: "sheet cv-sheet" },
        h("h2", {}, "Split to the branches · " + fmtD(r.date)),
        h("div", { class: "s" }, headName + " · " + (side === "dr" ? w.dr : w.cr) + " " + fig(amt) + " · " + r.book + " in every branch"),
        h("div", { class: "row cv-load" },
          h("button", { class: "btn sec", disabled: !prevText, title: prevText ? "The split used last time with this A/C head, fitted to this amount (Alt+P)" : "This A/C head has not been split before", onclick: loadPrev }, "↺ Load previous share"),
          h("button", { class: "btn sec", title: "Put this line's A/C head on every branch row without a head (Alt+S)", onclick: sameHead }, "Same A/C head for all"),
          prevText && h("span", { class: "s" }, "Last time: " + prevText)),
        h("div", { class: "cv-rows" }, h("div", { class: "cv-row cv-hd" }, h("span", {}, "Branch"), h("span", {}, "Branch A/C head"), h("span", {}, "Amount"), h("span", {})), sp.rows.map(rowEl)),
        h("button", { class: "btn sec", title: "Alt+A", onclick: addRow }, "+ Add a branch row"),
        foot,
        h("div", { class: "row", style: "justify-content:flex-end;margin-top:10px" }, h("button", { class: "btn sec", onclick: close }, "Cancel"), okBtn)));
    upd();
    if (sp.focusBranch != null) { const fb = sp.focusBranch; sp.focusBranch = null; setTimeout(() => { const b = document.querySelector('.cv-sheet select[data-cvb="' + fb + '"]'); if (b) b.focus(); }, 0); return sheet; }
    setTimeout(() => { const fk = sp.focus; sp.focus = null; const f = document.querySelector('.cv-sheet input[data-cvk="' + (fk != null ? fk : 0) + '"]');
      if (f && (fk != null || !document.activeElement || !document.activeElement.closest(".cv-sheet"))) { f.focus(); f.select(); } }, 0);
    return sheet;
  }

  // ---------- step 2 ----------
  function ledgerView(ui, w, edit, top) {
    const foot = h("div", { class: "le-foot" });
    const paintFoot = () => {
      const n = changed(ui).length, bad = anyBad(ui);
      // a Common day with other lines not split yet cannot be saved (save_voucher refuses it): say so before Save
      const stuck = changed(ui).filter(r => r.day_unsplit > 0);
      foot.replaceChildren(...[
        h("span", { class: "grow s" }, ui.error ? h("span", { class: "err" }, ui.error)
          : bad ? h("span", { class: "err" }, badText(ui))
          : stuck.length ? h("span", { class: "err" }, [...new Set(stuck.map(r => fmtD(r.date) + " " + r.book + ": " + r.day_unsplit + " other line(s) not split to the branches yet"))].join(" · ")
              + ". Split them in the Cash / Bank book first, or that day cannot be saved.")
          : n ? n + " line(s) changed, not saved yet. Ctrl+S saves." : phone() ? "" : "Change particulars, Dr / Cr, narration or the bill of a Cash / Bank book line, then Save. Journals, loans and collections are read-only here."),
        n > 0 && h("button", { class: "btn sec", disabled: !!ui.saving, onclick: () => { ui.edits = {}; ui.error = ""; render(); } }, "Undo changes"),
        edit ? (b => (gate(b, () => bad ? [{ t: badText(ui) }] : stuck.length ? [{ t: "A Common day has other lines not split to the branches yet: split them in the Cash / Bank book first" }]
            : !n ? [{ t: "Nothing changed yet: change a line first", soft: true }] : [], { busy: !!ui.saving }), b))(h("button", { class: "btn", onclick: () => save(ui) }, ui.saving ? "Saving…" : "Save " + (n || "")))
          : h("button", { class: "btn", disabled: true }, "Save")].filter(Boolean));
    };
    paintFoot();
    const via = STEP[ui.via] ? ui.via : "sum";
    const back = h("button", { class: "mini back-btn", onclick: () => goStep(ui, via) }, "‹ Back to " + STEP[via]);
    const root = h("div", { class: "le", onkeydown: e => { if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S")) { e.preventDefault(); save(ui); } } }, top);
    if (!ui.rows) { root.append(...[back, h("div", { class: "card s" }, ui.error || "Loading…"), foot].filter(Boolean)); return root; }

    // running balance over ALL lines; the search only hides lines
    let run = ui.opening, tdr = 0, tcr = 0;
    const words = ui.q.toLowerCase().split(/\s+/).filter(Boolean);
    const lines = [];
    for (const r of ui.rows) {
      run = r2(run + Number(r.dr || 0) - Number(r.cr || 0)); tdr += Number(r.dr || 0); tcr += Number(r.cr || 0);
      const e = ui.edits[keyOf(r)] || {};
      const headName = r.kind === "voucher" && e.head ? ((ui.ledgers || []).find(l => l.id === e.head) || {}).name : r.head;
      const t = [r.narration, e.nar, headName, r.book, money(r.dr), money(r.cr), fmtD(r.date)].join(" ").toLowerCase();
      if (words.length && !textHas(t, ui.q)) continue;
      lines.push({ r, run });
    }

    const lineEl = ({ r, run }) => {
      const vo = r.kind === "voucher", k = vo ? keyOf(r) : null, e = vo ? (ui.edits[k] ||= {}) : {};
      const can = vo && edit && !r.common;   // a branch line written by the Common split: change it in the Common company
      const sps = vo && needsSplit(r);
      let rowEl, drIn, crIn, chip;
      // the split chip: "⑂ n" (adds up) / "⑂ Split" (to do); its tip lists the branches
      const paintChip = () => { if (!chip) return; const ok = splitOk(ui, r), sp = spOf(ui, r) || [];
        chip.classList.toggle("ok", ok); chip.classList.toggle("no", !ok); chip.textContent = ok ? "⑂ " + sp.length : "⑂ Split";
        chip.title = (ok ? "Split to the branches: " + sp.map(x => coCode(x.company_id) + " " + moneyZ(x.amount)).join(", ") : "Split this line to the branches (it must add up to the line)")
          + (r.day_unsplit > 0 ? ". " + r.day_unsplit + " other line(s) of this day are not split yet." : ""); };
      const mark = () => { rowEl.classList.toggle("chg", !!changeOf(ui, r)); rowEl.classList.toggle("bad", badAmt(ui, r) || badSplit(ui, r)); paintChip(); paintFoot(); };
      // a new amount refits the split in the same proportion; back to the old amount = the old split
      const refit = () => { if (!sps) return; const a = num(e.amt), base = e.spBase || r.splits;
        if (!base || !base.length || !(a > 0) || r2(a) !== a) return;
        e.splits = !e.spBase && r2(a) === r2(amtOf(r)) ? undefined : fitSplit(base, a); };
      const head = can
        ? picker.pickerField({ items: picker.ledgerItems(ui.ledgers || [], r.header_id || null), value: e.head || r.head_id, title: "A/C particulars for: " + (e.nar ?? r.narration ?? money(amtOf(r))),
            onPick: id => { if (!id) return;
              if (sps) { const old = e.head || r.head_id, sw = sp => sp && sp.map(x => (x.ledger_id === old ? { ...x, ledger_id: id } : x));   // the branch rows with the old head follow
                const cur = spOf(ui, r); if (cur) e.splits = sw(cur); if (e.spBase || r.splits) e.spBase = sw(e.spBase || r.splits); }
              e.head = id; mark(); } })
        : h("span", { class: "le-ro" }, r.head || "");
      const side = e.side || sideOf(r), amt = e.amt != null ? e.amt : String(amtOf(r));
      // one amount per line: typing in the other column moves the line to that side
      const amtBox = s => {
        const box = h("input", { class: "le-amt le-amt-" + s, inputmode: "decimal", value: side === s ? amt : "", "aria-label": s === "dr" ? w.dr : w.cr,
          onfocus: ev => ev.target.select(),
          oninput: ev => { const v = ev.target.value; if (v.trim() !== "") { e.side = s; e.amt = v; const o = s === "dr" ? crIn : drIn; if (o) o.value = ""; }
            else if (e.side === s || (!e.side && sideOf(r) === s)) e.amt = ""; refit(); mark(); },
          onkeydown: ev => boxKeys(ev, "le-amt-" + s, side === s ? String(amtOf(r)) : "") });
        return box;
      };
      if (can) { drIn = amtBox("dr"); crIn = amtBox("cr"); }
      const nar = can
        ? h("input", { class: "le-nar", value: e.nar ?? r.narration ?? "", "aria-label": "Narration",
            oninput: ev => { e.nar = ev.target.value; mark(); }, onkeydown: ev => boxKeys(ev, "le-nar", r.narration || "") })
        : h("span", { class: "le-ro" }, r.narration || "");
      const billPath = e.bill !== undefined ? e.bill : r.bill_path;
      const billEl = !vo ? h("span") : h("span", { class: "le-bill" },
        billPath && h("button", { class: "lnk", title: "Open the bill", onclick: () => openBill(sb, billPath, toast) }, "📎"),
        billPath && can && h("button", { class: "lnk s", title: "Remove the bill", onclick: () => { e.bill = null; render(); } }, "✕"),
        !billPath && can && h("button", { class: "lnk s", title: "Attach a bill (photo or PDF)", disabled: !!e.up, onclick: async () => {
          e.up = true; render();
          const res = await pickAndUpload(sb, state.company.id, r.date); e.up = false;
          if (res && res.error) toast(res.error); else if (res) { e.bill = res.path; toast("Bill attached. Save to keep it."); }
          render(); } }, e.up ? "…" : "+ Bill"));
      const book = vo ? (r.vtype + " · " + r.book) : r.book;
      if (sps) chip = h("button", { class: "cv-chip", type: "button", disabled: !can, onclick: () => openSplit(ui, r) });
      paintChip();
      const spCell = !isCommon() ? null : sps ? chip : vo && r.old_link ? h("span", { class: "s", title: "From a loan / collection: no split needed" }, "–") : h("span");
      const fromCommon = vo && r.common ? h("span", { class: "cv-chip", title: "Written by the Common company's book (its branch split). Change it there." }, "⑂ from Common") : null;
      if (phone()) {
        const amtRow = can ? h("div", { class: "row le-amts" }, h("label", { class: "le-d" }, w.dr, drIn), h("label", { class: "le-d" }, w.cr, crIn))
          : h("b", { class: "am " + (Number(r.dr) ? "dr" : "cr") }, Number(r.dr) ? w.dr + " " + moneyZ(r.dr) : w.cr + " " + moneyZ(r.cr));
        rowEl = h("div", { class: "le-card" + (vo ? "" : " ro") },
          h("div", { class: "row" }, h("b", {}, fmtD(r.date)), h("span", { class: "s grow" }, book), fromCommon, billEl),
          sps ? h("div", { class: "row le-pk" }, h("div", { class: "grow" }, head), chip) : h("div", { class: "le-pk" }, head), amtRow, nar, h("div", { class: "s" }, "Bal " + bal(run, w)));
      } else {
        rowEl = h("tr", { class: can ? "" : "ro" }, h("td", { class: "nw" }, fmtD(r.date)), h("td", { class: "le-bk" }, fromCommon || book), h("td", { class: "le-hd" }, head),
          h("td", { class: "am dr" }, can ? drIn : money(r.dr)), h("td", { class: "am cr" }, can ? crIn : money(r.cr)),
          isCommon() && h("td", { class: "le-sp" }, spCell),
          h("td", { class: "le-nc" }, nar), h("td", { class: "le-bl" }, billEl), h("td", { class: "am nw s" }, bal(run, w)));
      }
      rowEl.classList.toggle("chg", !!(vo && changeOf(ui, r))); rowEl.classList.toggle("bad", !!(vo && (badAmt(ui, r) || badSplit(ui, r))));
      return rowEl;
    };
    const L = ui.ledgers && (ui.ledgers.find(l => l.id === ui.ledger) || {}).name;
    const p = period(ui);
    const sum = h("div", { class: "le-sum s" }, h("b", {}, L || ""), " · " + fmtD(p.from) + " to " + fmtD(p.to) + " · Opening " + bal(ui.opening, w) + " · " + w.dr + " " + moneyZ(tdr) + " · " + w.cr + " " + moneyZ(tcr) +
      " · Closing " + bal(ui.opening + tdr - tcr, w) + (words.length ? " · showing " + lines.length + " of " + ui.rows.length + " lines" : " · " + ui.rows.length + " lines"));
    const list = phone() ? h("div", { class: "le-list" }, lines.map(lineEl))
      : h("div", { class: "le-list card" }, h("table", { class: "bi-tbl le-tbl" },
          h("thead", {}, h("tr", {}, h("th", {}, "Date"), h("th", {}, "Book"), h("th", {}, "A/C particulars"), h("th", { class: "am" }, w.dr), h("th", { class: "am" }, w.cr),
            isCommon() && h("th", { title: "Split to the branches: ⑂ n = done, ⑂ Split = still to do. Tap it to open." }, "Split"),
            h("th", {}, "Narration"), h("th", {}, "Bill"), h("th", { class: "am" }, "Balance"))),
          h("tbody", {}, lines.map(lineEl))));
    root.append(...[back ? h("div", { class: "row le-bar" }, back, sum) : sum,
      lines.length ? list : h("div", { class: "card s" }, ui.rows.length ? "No line matches the search." : "No entries in this period."), foot, splitSheet(ui, w)].filter(Boolean));
    return root;
  }
}
