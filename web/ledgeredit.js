// RECONCILIATION (Work > Reconciliation; replaces "Ledger lines"; migrations 037 + 043).
// Step 1, the summary: As on a date, or a Period From - To. The balance sheet split into Working Capital, the Rest of the
// balance sheet and the Net Profit (income and expenses of the period); each opens to its groups and accounts.
// An account (tapped there, or chosen straight from the A/C picker at the top) opens step 2: its LEDGER, where every
// Cash / Bank book line can be changed on the spot: A/C particulars (the line's head), Dr / Cr amount (typing in the other
// column moves the line to that side), Narration and the Bill (attach / open / remove). Save sends the changed lines, one
// call per book day (edit_voucher_lines -> save_voucher, so every Cash / Bank book rule applies: role, access, period lock,
// financial year, the bill belongs to the company). Journals, loans, collections and openings are read-only here.
import { dcWords } from "./display.js";
import { pickAndUpload, openBill } from "./bills.js";

export function makeLedgerEditPage(env) {
  const { h, sb, state, render, toast, niceError, picker, years } = env;

  const pad = n => String(n).padStart(2, "0");
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const r2 = x => Math.round(x * 100) / 100;
  const money = n => { const v = r2(n); return v === 0 ? "" : Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  const moneyZ = n => Math.abs(r2(n)).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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
    return Object.keys(c).length ? c : null;
  };
  const badAmt = (ui, r) => { const e = ui.edits[keyOf(r)]; if (!e || e.amt == null) return false; const a = num(e.amt); return !(a > 0) || r2(a) !== a; };
  const changed = ui => (ui.rows || []).filter(r => r.kind === "voucher" && changeOf(ui, r));
  const anyBad = ui => (ui.rows || []).some(r => r.kind === "voucher" && badAmt(ui, r));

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
    if (ui.step !== "sum") return;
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
  const openLedger = (ui, id, fromSum) => {
    if (ui.step === "led" && id === ui.ledger) return;
    if (!okToLeave(ui)) return;
    if (fromSum) { const m = document.querySelector(".main"); ui.sumY = m ? m.scrollTop : 0; }
    if (ui.step === "sum" && !fromSum) { const m = document.querySelector(".main"); ui.sumY = m ? m.scrollTop : 0; }
    Object.assign(ui, { ledger: id, step: "led", rows: null, edits: {}, key: "", q: "" });
    render(); const m = document.querySelector(".main"); if (m) m.scrollTop = 0;
  };
  const backToSum = ui => {
    if (!okToLeave(ui)) return;
    Object.assign(ui, { step: "sum", rows: null, edits: {}, key: "" }); render();
    const y = ui.sumY || 0; requestAnimationFrame(() => { const m = document.querySelector(".main"); if (m) m.scrollTop = y; });
  };

  async function save(ui) {
    const list = changed(ui);
    if (!list.length || ui.saving) return;
    if (anyBad(ui)) { ui.error = "An amount must be more than 0 (at most 2 decimals)."; render(); return; }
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
    else if (e.key === "Escape") { e.preventDefault(); e.target.value = old; e.target.dispatchEvent(new Event("input")); }
  }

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
    const setDate = k => e => { if (!e.target.value) return; if (!okToLeave(ui)) { e.target.value = ui[k]; return; } ui[k] = e.target.value; ui.key = ""; render(); };
    const date = (k, label) => h("label", { class: "le-d" }, label, h("input", { type: "date", value: ui[k], onchange: setDate(k) }));
    const mode = h("div", { class: "seg-g rc-mode" },
      ["asof", "period"].map(m => h("button", { class: ui.mode === m ? "on" : "", onclick: () => { if (ui.mode === m || !okToLeave(ui)) return; ui.mode = m; ui.key = ""; render(); } }, m === "asof" ? "As on" : "Period")));
    const acc = picker.pickerField({ items: picker.ledgerItems(ui.ledgers || []), value: led ? ui.ledger : "", placeholder: "Open an account (A/C Master)", title: "Account",
      onPick: id => id && openLedger(ui, id, false) });
    const top = h("div", { class: "le-top" }, h("h2", {}, "Reconciliation"), mode,
      ui.mode === "asof" ? date("asof", "As on") : [date("from", "From"), date("to", "To")],
      h("div", { class: "le-acc" }, acc),
      led && h("input", { type: "search", class: "le-q", placeholder: "Find in narration, particulars, amount", value: ui.q,
        oninput: e => { ui.q = e.target.value; clearTimeout(ui.qt); ui.qt = setTimeout(() => { render(); const s = document.querySelector(".le-q"); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } }, 250); } }));

    if (!led) return summaryView(ui, w, top);
    return ledgerView(ui, w, edit, top);
  }

  // ---------- step 1 ----------
  // the summary is a BALANCE SHEET as on the To date (Liabilities | Assets). Working Capital (all current assets and
  // current liabilities) is ONE line and Profit & Loss (this year's income and expenses up to the To date) is ONE line;
  // every other balance-sheet group is a line of its own. A line opens (▸ / ▾) to its groups / accounts; an account opens
  // its ledger. Profit of earlier years not closed to Capital and a difference in the opening balances are lines too,
  // so both sides always total the same.
  function summaryView(ui, w, top) {
    const root = h("div", { class: "rc" }, top);
    if (ui.serror) { root.append(h("div", { class: "err" }, ui.serror)); return root; }
    if (!ui.sum) { root.append(h("div", { class: "card s" }, "Loading…")); return root; }
    const isPL = r => r.report_type !== "BS" || r.nature === "Income" || r.nature === "Expense";
    const p = period(ui), rows = ui.sum.rows, cl = r => Number(r.closing);
    const sumOf = list => r2(list.reduce((a, r) => a + cl(r), 0));
    const byGroup = list => { const gs = []; for (const r of list) { let g = gs.find(x => x.id === r.group_id); if (!g) gs.push(g = { id: r.group_id, name: r.group_name, rows: [] }); g.rows.push(r); } return gs; };
    // a group: its accounts under it; a section (WC / P&L): its groups, each with its accounts (Dr / Cr words inside)
    const accs = list => list.map(r => ({ name: r.ledger_name, v: cl(r), acc: r.ledger_id }));
    const grpItem = (g, key) => ({ key, name: g.name, kids: accs(g.rows) });
    const items = { L: [], A: [] };
    const put = (it, v) => { if (r2(v) === 0 && !it.kids?.length) return; (v >= 0 ? items.A : items.L).push({ ...it, amt: Math.abs(v) }); };
    // other balance-sheet groups: assets (Dr) on the right, liabilities (Cr) on the left
    for (const g of byGroup(rows.filter(r => !isPL(r) && r.subtype !== "WC"))) put(grpItem(g, "g:" + g.id), sumOf(g.rows));
    const wcRows = rows.filter(r => !isPL(r) && r.subtype === "WC"), wc = sumOf(wcRows);
    put({ key: "wc", name: wc >= 0 ? "Working Capital" : "Working Capital (shortfall)", big: true,
      kids: byGroup(wcRows).map(g => ({ ...grpItem(g, "wc:" + g.id), v: sumOf(g.rows) })) }, wc);
    const plRows = rows.filter(isPL), pl = sumOf(plRows);       // Dr = loss
    put({ key: "pl", name: pl <= 0 ? "Profit & Loss (net profit)" : "Profit & Loss (net loss)", big: true,
      kids: byGroup(plRows).map(g => ({ ...grpItem(g, "pl:" + g.id), v: sumOf(g.rows) })) }, pl);
    const prior = r2(ui.sum.prior);                                     // + = earlier loss not closed
    if (prior) put({ name: prior < 0 ? "Profit of earlier years (not yet closed to Capital)" : "Loss of earlier years (not yet closed to Capital)" }, prior);
    const diff = r2(rows.reduce((a, r) => a + cl(r), 0) + prior);
    if (diff) put({ name: "Difference in opening balances", bad: true }, -diff);
    const tot = r2(items.A.reduce((a, x) => a + x.amt, 0));

    const tog = k => () => { ui.open[k] = !ui.open[k]; render(); };
    const rowEl = (it, depth) => {
      const op = it.key && ui.open[it.key], has = it.kids && it.kids.length;
      const out = [h("div", { class: "rc-r d" + depth + (it.big ? " big" : "") + (it.bad ? " bad" : "") + (has || it.acc ? " click" : ""), role: has || it.acc ? "button" : null,
        title: it.acc ? "Open the ledger" : null,
        onclick: it.acc ? () => openLedger(ui, it.acc, true) : has ? tog(it.key) : null },
        h("span", { class: "nm" }, (has ? (op ? "▾ " : "▸ ") : "") + it.name),
        h("span", { class: "am" }, depth === 0 ? moneyZ(it.amt) : bal(it.v, w)))];
      if (op) for (const k of it.kids) out.push(...rowEl(k, depth + 1));
      return out;
    };
    const sideEl = (title, list) => h("div", { class: "rc-side" }, h("div", { class: "rc-h" }, h("b", {}, title)),
      list.length ? list.flatMap(it => rowEl(it, 0)) : h("div", { class: "s" }, "—"),
      h("div", { class: "rc-r tot" }, h("span", { class: "nm" }, "Total"), h("span", { class: "am" }, moneyZ(tot))));
    root.append(...[diff ? h("div", { class: "note-bad" }, "Books differ by " + moneyZ(diff) + " (opening balances)") : null,
      h("div", { class: "card rc-bs" }, h("div", { class: "rc-t" }, h("b", {}, "Balance Sheet as on " + fmtD(p.to)),
          h("span", { class: "s" }, " · Profit & Loss " + fmtD(years.yearFor(state.company.id, p.to)?.start_date || p.from) + " to " + fmtD(p.to) + " · ledgers open " + fmtD(p.from) + " to " + fmtD(p.to))),
        h("div", { class: "rc-grid" }, sideEl("Liabilities", items.L), sideEl("Assets", items.A))),
      h("div", { class: "pg-desc" }, "Tap Working Capital, Profit & Loss or a group to open it, an account for its ledger. In the ledger, change a Cash / Bank book line's particulars, amount, Dr / Cr, narration or bill, then Save.")].filter(Boolean));
    return root;
  }

  // ---------- step 2 ----------
  function ledgerView(ui, w, edit, top) {
    const foot = h("div", { class: "le-foot" });
    const paintFoot = () => {
      const n = changed(ui).length, bad = anyBad(ui);
      foot.replaceChildren(...[
        h("span", { class: "grow s" }, ui.error ? h("span", { class: "err" }, ui.error)
          : bad ? h("span", { class: "err" }, "An amount must be more than 0 (at most 2 decimals).")
          : n ? n + " line(s) changed, not saved yet. Ctrl+S saves." : phone() ? "" : "Change particulars, Dr / Cr, narration or the bill of a Cash / Bank book line, then Save. Journals, loans and collections are read-only here."),
        n > 0 && h("button", { class: "btn sec", disabled: !!ui.saving, onclick: () => { ui.edits = {}; ui.error = ""; render(); } }, "Undo changes"),
        h("button", { class: "btn", disabled: !n || bad || !!ui.saving || !edit, onclick: () => save(ui) }, ui.saving ? "Saving…" : "Save " + (n || ""))].filter(Boolean));
    };
    paintFoot();
    const back = h("button", { class: "mini back-btn", onclick: () => backToSum(ui) }, "‹ Back to Reconciliation");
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
      if (words.length && !words.every(x => t.includes(x))) continue;
      lines.push({ r, run });
    }

    const lineEl = ({ r, run }) => {
      const vo = r.kind === "voucher", k = vo ? keyOf(r) : null, e = vo ? (ui.edits[k] ||= {}) : {};
      const can = vo && edit;
      let rowEl, drIn, crIn;
      const mark = () => { rowEl.classList.toggle("chg", !!changeOf(ui, r)); rowEl.classList.toggle("bad", badAmt(ui, r)); paintFoot(); };
      const head = can
        ? picker.pickerField({ items: picker.ledgerItems(ui.ledgers || [], null), value: e.head || r.head_id, title: "A/C particulars for: " + (e.nar ?? r.narration ?? money(amtOf(r))),
            onPick: id => { if (!id) return; e.head = id; mark(); } })
        : h("span", { class: "le-ro" }, r.head || "");
      const side = e.side || sideOf(r), amt = e.amt != null ? e.amt : String(amtOf(r));
      // one amount per line: typing in the other column moves the line to that side
      const amtBox = s => {
        const box = h("input", { class: "le-amt le-amt-" + s, inputmode: "decimal", value: side === s ? amt : "", "aria-label": s === "dr" ? w.dr : w.cr,
          onfocus: ev => ev.target.select(),
          oninput: ev => { const v = ev.target.value; if (v.trim() !== "") { e.side = s; e.amt = v; const o = s === "dr" ? crIn : drIn; if (o) o.value = ""; }
            else if (e.side === s || (!e.side && sideOf(r) === s)) e.amt = ""; mark(); },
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
      if (phone()) {
        const amtRow = can ? h("div", { class: "row le-amts" }, h("label", { class: "le-d" }, w.dr, drIn), h("label", { class: "le-d" }, w.cr, crIn))
          : h("b", { class: "am " + (Number(r.dr) ? "dr" : "cr") }, Number(r.dr) ? w.dr + " " + moneyZ(r.dr) : w.cr + " " + moneyZ(r.cr));
        rowEl = h("div", { class: "le-card" + (vo ? "" : " ro") },
          h("div", { class: "row" }, h("b", {}, fmtD(r.date)), h("span", { class: "s grow" }, book), billEl),
          h("div", { class: "le-pk" }, head), amtRow, nar, h("div", { class: "s" }, "Bal " + bal(run, w)));
      } else {
        rowEl = h("tr", { class: vo ? "" : "ro" }, h("td", { class: "nw" }, fmtD(r.date)), h("td", { class: "le-bk" }, book), h("td", { class: "le-hd" }, head),
          h("td", { class: "am dr" }, can ? drIn : money(r.dr)), h("td", { class: "am cr" }, can ? crIn : money(r.cr)),
          h("td", { class: "le-nc" }, nar), h("td", { class: "le-bl" }, billEl), h("td", { class: "am nw s" }, bal(run, w)));
      }
      rowEl.classList.toggle("chg", !!(vo && changeOf(ui, r))); rowEl.classList.toggle("bad", !!(vo && badAmt(ui, r)));
      return rowEl;
    };
    const L = ui.ledgers && (ui.ledgers.find(l => l.id === ui.ledger) || {}).name;
    const p = period(ui);
    const sum = h("div", { class: "le-sum s" }, h("b", {}, L || ""), " · " + fmtD(p.from) + " to " + fmtD(p.to) + " · Opening " + bal(ui.opening, w) + " · " + w.dr + " " + moneyZ(tdr) + " · " + w.cr + " " + moneyZ(tcr) +
      " · Closing " + bal(ui.opening + tdr - tcr, w) + (words.length ? " · showing " + lines.length + " of " + ui.rows.length + " lines" : " · " + ui.rows.length + " lines"));
    const list = phone() ? h("div", { class: "le-list" }, lines.map(lineEl))
      : h("div", { class: "le-list card" }, h("table", { class: "bi-tbl le-tbl" },
          h("thead", {}, h("tr", {}, h("th", {}, "Date"), h("th", {}, "Book"), h("th", {}, "A/C particulars"), h("th", { class: "am" }, w.dr), h("th", { class: "am" }, w.cr),
            h("th", {}, "Narration"), h("th", {}, "Bill"), h("th", { class: "am" }, "Balance"))),
          h("tbody", {}, lines.map(lineEl))));
    root.append(...[back ? h("div", { class: "row le-bar" }, back, sum) : sum,
      lines.length ? list : h("div", { class: "card s" }, ui.rows.length ? "No line matches the search." : "No entries in this period."), foot].filter(Boolean));
    return root;
  }
}
