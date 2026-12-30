// Reports > Common (owner: "refer my old DOS source and create reports under Common"; the old program had
// "REPORTS FOR SELECTED COMPANY / ALL COMPANY"). For a Common company and its branches, BRANCH-WISE COLUMNS:
// one column per branch, "Branches total" (the branches added up, each figure counted once), then the Common
// company's own books for checking. Trial Balance, Profit & Loss, Balance Sheet, Working Capital (the database's
// rpt_balances / rpt_prior_pl per company) and Loans & collections (rpt_loan_status / rpt_collections / rpt_loan_npa
// per company: a branch gets its share). Read only, no drill-down; a company the person may not open shows "No access".
import { periodQuick, dateBox } from "./datebox.js";
import { grid, coCtx } from "./grid.js";
import { popup } from "./popup.js";   // the Cash difference analysis
// (Cash இருப்பு: no pop-up; the dates are a report step, then the Day book)
import { getDisplay, dcWords, dcPair, rpWords, nfu, nf, unitNote, odW } from "./display.js";

export function makeCommonReports(env) {
  const { h, sb, state, render, niceError, years } = env;
  const r2 = n => Math.round(Number(n || 0) * 100) / 100;
  const fmtD = d => (d ? d.split("-").reverse().join("/") : "");
  const pad = n => String(n).padStart(2, "0");
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  // ---------- CASH இருப்பு (owner: "for each branch / Common company Cash A/C இருப்பு status, as on date"): one line per
  // company, the Common company first, then its branches: the Cash head's balance at the end of the as-on date (the same
  // figure as that company's Day book Closing Balance); below zero = more paid out than held, in (brackets) and red ----------
  // DRILL-DOWN (owner: "give drill down for last 3 months", "only activity dates, datewise", then "no pop-up: the dates
  // should come as a report, then the Day book"): a company's Cash for the 3 months up to the as-on date as the NEXT
  // STEP OF THE REPORT (ui.cashCo), only the dates with Cash entries: Date / முன் இருப்பு (before the day) / பற்று (out) /
  // வரவு (in) / இருப்பு (at the end of the day); Enter / a second click on a date = that company's Day book on that date
  const back3 = to => { const f = new Date(to + "T00:00:00"); f.setMonth(f.getMonth() - 3); f.setDate(f.getDate() + 1);
    return f.getFullYear() + "-" + String(f.getMonth() + 1).padStart(2, "0") + "-" + String(f.getDate()).padStart(2, "0"); };
  function cashDaysView(g, ui, fmt) {
    const c = [g.common].concat(g.branches).find(x => x && x.id === ui.cashCo);
    if (!c) { ui.cashCo = null; return null; }
    const to = ui.cAsof, from = back3(to), k = [c.id, from, to, ui.cCash].join("|");
    if (!ui.cDays || ui.cDays.k !== k) {
      ui.cDays = { k, loading: true };
      sb.rpc("rpt_ledger", { p_company: c.id, p_ledger: ui.cCash, p_from: from, p_to: to, p_branches: false }).then(({ data, error }) => {
        if (!ui.cDays || ui.cDays.k !== k) return; ui.cDays = { k, d: data, err: error ? niceError(error) : "" }; render(); });
    }
    const name = c.name || c.code;   // owner: the name, no code
    ui.cCtx = coCtx(c, ["A/C", ui.cCashName || "Cash"]);   // owner: "Branch: ... A/C: ..." on top of the dates
    ui.gTitle = "Cash இருப்பு · " + name + " · " + fmtD(from) + " to " + fmtD(to);
    const backB = h("button", { class: "mini noprint back-btn", onclick: () => { ui.cashCo = null; render(); } }, "‹ Back to Cash இருப்பு");
    const x = ui.cDays;
    if (x.loading) return [backB, h("div", { class: "card s" }, "Loading...")];
    if (x.err) return [backB, h("div", { class: "err" }, x.err)];
    const d = x.d || {}, days = new Map();
    for (const r of d.rows || []) { const dk = String(r.date).slice(0, 10), y = days.get(dk) || { i: 0, o: 0 }; y.i += Number(r.dr) || 0; y.o += Number(r.cr) || 0; days.set(dk, y); }
    let run = r2(Number(d.opening) || 0), ti = 0, tout = 0;
    const rows = [];
    for (const [dk, y] of [...days.entries()].sort()) { const mun = run; run = r2(run + y.i - y.o); ti += y.i; tout += y.o;
      rows.push({ k: "day", name: fmtD(dk), v: { mun, out: y.o ? r2(y.o) : undefined, inn: y.i ? r2(y.i) : undefined, bal: run }, go: () => env.cashDay && env.cashDay(c, dk, ui.cAsof, c.id) }); }
    rows.push({ k: "tot", name: days.size + (days.size === 1 ? " day" : " days"), v: { mun: r2(Number(d.opening) || 0), out: r2(tout), inn: r2(ti), bal: r2(Number(d.closing) || 0) }, plain: true });
    const cols = [{ key: "mun", label: "முன் இருப்பு", tip: "The cash before the day", neg: true }, { key: "out", label: "பற்று", tip: "Paid out" },
      { key: "inn", label: "வரவு", tip: "Received" }, { key: "bal", label: "இருப்பு", tip: "The cash at the end of the day", neg: true }];
    return [backB, days.size ? table(cols, rows, fmt, "Date", "cashd", ui.gTitle) : h("div", { class: "card s" }, "No Cash entries in these 3 months."),
      h("div", { class: "s cm-note noprint" }, name + ": only the dates with Cash entries, " + fmtD(from) + " to " + fmtD(to) + ". (Brackets, red) = below zero. Enter / a second click on a date = its Day book.")];
  }
  function cashRows(g, data, ui) {
    const bal = d => { const r = (d.rows || []).find(x => x.ledger_id === ui.cCash); return r ? r2(r.closing) : 0; };
    // TWO COLUMNS LIKE THE DAY BOOK'S LAST ROW (owner: "make 2 columns பற்று / வரவு, place the balance accordingly (refer the
    // Day book last row); red colour for பற்று"): cash in hand under வரவு, a balance below zero (more paid out) under பற்று, red
    const side = n => n < 0 ? { out: r2(-n) } : { inn: r2(n) };
    // the branches INDENTED under the Common company, with » (owner: "indent + >> for branches")
    const one = (c, id, tag, br) => { const d = data[id]; return { k: "co" + (br ? " br" : ""), name: (br ? "» " : "") + (c && c.code ? c.code + " · " : "") + (c ? c.name : "?") + (tag || ""), v: !d || d.err ? { inn: "–" } : side(bal(d)) }; };
    const out = [];
    if (g.common) out.push(one(g.common, g.cid, " (Common)"));
    for (const b of g.branches) out.push(one(b, b.id, "", !!g.common));
    const tot = r2(g.branches.reduce((a, b) => a + (data[b.id] && !data[b.id].err ? bal(data[b.id]) : 0), 0));
    out.forEach((r, i) => { const c = i === 0 && g.common ? g.common : g.branches[i - (g.common ? 1 : 0)]; if (c) r.go = () => { ui.cashCo = c.id; render(); }; });
    out.push({ k: "tot", name: "Branches total", v: side(tot), plain: true });
    // owner: "if Branches total <> the Common company's Cash A/C, show some text as the last line"
    const cd = g.common && data[g.cid] && !data[g.cid].err ? bal(data[g.cid]) : null;
    if (cd !== null && r2(tot - cd) !== 0) out.push({ k: "line diff", name: "Difference: Branches total " + (tot > cd ? "more" : "less") + " than " + (g.common.code || "Common") + " Cash by", v: side(r2(tot - cd)), plain: true,
      go: () => cashDiff(g, ui, r2(tot - cd)) });
    return out;
  }
  // WHERE DOES THE CASH DIFFERENCE COME FROM (owner: "why is there a 10 difference? I need an analysis pinpointing a date for
  // this difference, by clicking the difference"): the Cash A/C of the Common company and of each branch, day by day in the
  // financial year up to the as-on date (rpt_ledger per company, its own books). The difference = the branches added up
  // minus the Common company: at the year's opening, then each day's movement (in - out). Only the days where they do not
  // agree are listed, with the running difference; the first is where it starts. A date's button = the Common company's Day
  // book that day. If the opening already differs, "Check the year before" runs the same for the earlier year.
  async function cashDiff(g, ui, want, yearOf) {
    const F = n => nf(n), asof = ui.cAsof, y0 = years.yearFor(g.cid, yearOf || asof);
    const from = y0 ? y0.start_date : String(asof).slice(0, 4) + "-04-01";
    const to = yearOf ? (y0 ? y0.end_date : yearOf) : asof;
    let el = null; const close = () => { if (el) el.remove(); el = null; };
    const show = o => { const nx = popup(h, Object.assign({ title: "Cash difference · " + (g.common.name || g.common.code), wide: true, onClose: close,
      sub: (g.common.code || "Common") + " Cash vs its " + g.branches.length + " branches added up · " + fmtD(from) + " to " + fmtD(to) }, o));
      if (el) el.replaceWith(nx); else document.body.append(nx); el = nx; };
    show({ body: h("div", { class: "s", style: "padding:10px 0" }, "Reading the Cash of " + (g.branches.length + 1) + " companies, " + fmtD(from) + " to " + fmtD(to) + "…") });
    const cos = [g.common, ...g.branches];
    const res = await Promise.all(cos.map(c => sb.rpc("rpt_ledger", { p_company: c.id, p_ledger: ui.cCash, p_from: from, p_to: to, p_branches: false })));
    if (!el) return;
    const bad = res.map((r, i) => r.error ? (cos[i].code || cos[i].name) + ": " + niceError(r.error) : null).filter(Boolean);
    if (bad.length) { show({ body: h("div", { class: "err" }, bad.join(" · ")) }); return; }
    const day = cos.map(() => new Map()), open = res.map(r => r2((r.data && r.data.opening) || 0));
    res.forEach((r, i) => { for (const x of (r.data && r.data.rows) || []) { const k = String(x.date).slice(0, 10); day[i].set(k, r2((day[i].get(k) || 0) + (Number(x.dr) || 0) - (Number(x.cr) || 0))); } });
    const openDiff = r2(open.slice(1).reduce((a, n) => a + n, 0) - open[0]);
    const dates = [...new Set(day.flatMap(m => [...m.keys()]))].sort();
    let run = openDiff; const rows = [];
    const who = (k, list) => list.map(i => (cos[i].code || cos[i].name) + " " + F(day[i].get(k) || 0)).join(" · ");
    if (openDiff) rows.push({ cls: "late", cells: ["Opening " + fmtD(from), F(open[0]), F(r2(open[0] + openDiff)), F(openDiff), F(openDiff), "Already in the opening balance"] });
    for (const k of dates) {
      const c = day[0].get(k) || 0, bsum = r2(cos.slice(1).reduce((a, _, j) => a + (day[j + 1].get(k) || 0), 0)), d = r2(bsum - c);
      if (!d) continue;
      run = r2(run + d);
      const moved = cos.map((_, i) => i).filter(i => i > 0 && day[i].has(k));
      rows.push({ cls: rows.length === (openDiff ? 1 : 0) ? "late" : null, cells: [
        h("button", { class: "mini", title: "The Common company's Day book on this date", onclick: () => { close(); env.cashDay && env.cashDay(g.common, k, asof, g.common.id); } }, fmtD(k)),
        F(c), F(bsum), F(d), F(run), h("span", { class: "s" }, moved.length ? who(k, moved) : "no branch entry this day")] });
    }
    const first = rows[0];
    show({
      chips: [["Difference now", F(run), run ? "neg" : ""], ["Opening difference", F(openDiff), openDiff ? "neg" : ""], ["Days that do not agree", String(rows.length - (openDiff ? 1 : 0))]],
      cols: [{ t: "Date" }, { t: (g.common.code || "Common") + " in − out", n: true }, { t: "Branches in − out", n: true }, { t: "Difference", n: true, cls: "neg" }, { t: "Running", n: true }, { t: "Branch entries that day" }],
      rows, empty: "Every day agrees in this period.",
      note: (first ? "It starts " + (openDiff ? "in the opening balance of " + fmtD(from) : "on " + (first.cells[0].textContent || "")) + ". " : "")
        + "Difference = the branches added up − " + (g.common.code || "Common") + ". On each listed date the Common company's Cash and its branches' Cash moved by different amounts: an entry in only one of them, or different amounts. Tap a date for " + (g.common.code || "Common") + "'s Day book; compare it with the branches' Day books."
        + (r2(run) !== r2(want) && !yearOf ? " (Up to " + fmtD(asof) + ".)" : ""),
      body: null });
    if (openDiff && el) {   // already in the opening: the year before
      const py = years.yearFor(g.cid, (() => { const d = new Date(from + "T00:00:00"); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); })());
      if (py) el.querySelector(".cpop").append(h("div", { class: "row", style: "margin-top:8px" }, h("button", { class: "btn sec", onclick: () => cashDiff(g, ui, openDiff, py.start_date) }, "Check the year before (" + fmtD(py.start_date) + " to " + fmtD(py.end_date) + ")")));
    }
  }
  const dayBefore = d => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() - 1); return x.toISOString().slice(0, 10); };
  // LOAN A/C CHECK (owner: "a report to analyse: Loan balances should match the Loan A/C; each company's Loan A/C = its
  // customers' loan balances. The customers' loan balances as on 31/03 = the opening balance of the Loan A/C; the same for
  // the as-on date"): one line per company (the Common company, then its branches »): the Loan A/C at the year's opening
  // (opening_info, as in Entries > Opening balances) vs the customers' loan balances the day before the year starts
  // (rpt_loan_status), and the Loan A/C on the as-on date (rpt_balances) vs the customers' balances that day; the
  // differences. The Loan A/C is compared as it stands on either side (a Cr balance is turned round, sg). A line opens
  // the day-by-day analysis (lacDiff).
  // REPLACE THE OLD PROGRAM'S COLLECTION POSTINGS (owner: "imported from DOS, now the data to be cleaned" -> "replace the
  // DOS collection postings"; migration 117): administrator only. Each company of the group (the Common company and its
  // branches) with imported collection days from its first financial year: the old 'C:<date>' lines are removed (in the
  // company and its branches) and the day is posted from its collections with this app's split (clean_imported_collections,
  // 15 days a call, until none is left). Shown above the Loan A/C check while there are such days.
  function dosClean(g, ui) {
    if (!state.me || state.me.role !== "admin") return null;
    const cos = [g.common, ...g.branches].filter(Boolean);
    const key = cos.map(c => c.id).join(",");
    if (ui.dosKey !== key) { ui.dosKey = key; ui.dos = null;
      Promise.all(cos.map(c => sb.rpc("imported_collection_days", { p_company: c.id }))).then(rs => {
        if (ui.dosKey !== key) return; ui.dos = cos.map((c, i) => ({ c, d: rs[i].data || {}, err: rs[i].error })); render(); }); }
    if (!ui.dos) return null;
    const left = ui.dos.filter(x => !x.err && Number(x.d.days) > 0);
    if (!left.length && !ui.dosMsg) return null;
    const days = left.reduce((a, x) => a + Number(x.d.days), 0);
    // the old lines credit another account than the Loan head (collections are the reverse of the loan): replacing would move the
    // collections out of it, so the button waits until the head is set (the database refuses it too)
    const other = [...new Set(left.flatMap(x => x.d.old_accounts || []))], head = (left[0] && left[0].d.head) || "Loan";
    const run = async () => {
      if (!confirm("Post the collections of " + days + " day(s) again in " + left.map(x => x.c.code || x.c.name).join(", ")
        + "?\n\nAn old DOS day loses its old lines (Cash / Loan A/C, in the company and its branches); every day is posted again from its collections: Cash / bank Dr, Loan A/C Cr, split between the branches the way this app does. The collections themselves do not change.\n\nTake a backup first (Settings > Backup).")) return;
      ui.dosBusy = true; let done = 0;
      try {
        for (const x of left) {
          for (;;) {
            ui.dosMsg = "Posting again… " + (x.c.code || x.c.name) + ": " + done + " of " + days + " day(s) done"; render();
            const { data, error } = await sb.rpc("clean_imported_collections", { p_company: x.c.id, p_limit: 15 });
            if (error) throw error;
            done += data.done;
            if (!data.left || !data.done) break;
          }
        }
        ui.dosMsg = "Done: " + done + " day(s) posted again (Loan A/C, this app's split). The Loan A/C check below is read again.";
      } catch (e) { ui.dosMsg = "Stopped after " + done + " day(s): " + niceError(e); }
      ui.dosBusy = false; ui.dosKey = ""; ui.cKey = ""; render();
    };
    return h("div", { class: "card cm-dos noprint" },
      left.length ? h("div", {}, h("b", {}, "Collection days to post again: "), days + " day(s) · ",
        left.map(x => (x.c.code || x.c.name) + " " + x.d.days + " (" + fmtD(x.d.first) + " – " + fmtD(x.d.last) + ")").join(" · ")) : null,
      left.length ? h("div", { class: "s" }, (() => { const imp = left.reduce((a, x) => a + Number(x.d.imported || 0), 0), app = days - imp;
        return [imp ? imp + " day(s) still carry the old DOS program's postings (its branch shares were rounded, so they do not match the customers' balances)" : "",
          app ? app + " day(s) were posted by this app to another account than the Loan A/C" : ""].filter(Boolean).join("; ")
          + ". Post them again: each collection is credited to the Loan A/C (the reverse of the loan), split between the branches the way this app does. The collections themselves do not change."; })()) : null,
      ui.dosMsg && h("div", { class: /Stopped/.test(ui.dosMsg) ? "err" : "s" }, ui.dosMsg),
      left.length && other.length ? h("div", { class: "err" }, "The old program credited the collections to " + other.map(x => "\"" + x + "\"").join(", ") + ", but this app credits collections to the Loan account \"" + head
        + "\" (Settings > Posting Accounts Assignment > Loan). Set the Loan account to " + other.map(x => "\"" + x + "\"").join(" / ") + " first; then replace.") : null,
      left.length ? h("div", { class: "row", style: "margin-top:6px" }, h("button", { class: "btn", disabled: ui.dosBusy || other.length ? true : null, onclick: run }, ui.dosBusy ? "Working…" : "Post these collections again")) : null);
  }
  const lacSign = x => (x.acNow || x.acOpen) < 0 ? -1 : 1;
  // MAKE THE LOAN A/C OPENING EQUAL TO THE CUSTOMERS' BALANCES (owner: "Reliable source is Customers loan balances", then
  // "Build opening fix"; migration 119 fix_loan_opening): administrator only, under the Loan A/C check. The pop-up lists each
  // company whose Loan A/C opening differs from its customers' balances the day before the year (Loan A/C opening /
  // Customers / Change), an optional BALANCING ACCOUNT (the same change goes the other way into its opening, so the year's
  // opening stays in balance; none = it shows as "Difference in opening balances") and the button. Loans and collections
  // are not touched; one company per call (each in one transaction), then the check is read again.
  function lacFix(g, data, ui) {
    if (!state.me || state.me.role !== "admin") return null;
    const cos = [g.common, ...g.branches].filter(Boolean);
    const list = cos.map(c => { const x = data[c.id] && data[c.id].lac, y = years.yearFor(c.id, ui.cAsof);
      if (!x || !y) return null;
      const tgt = r2(x.acOpen < 0 ? -x.custOpen : x.custOpen), chg = r2(tgt - x.acOpen);
      return chg ? { c, y, x, tgt, chg } : null; }).filter(Boolean);
    if (!list.length) return ui.fixMsg ? h("div", { class: "s cm-note" }, ui.fixMsg) : null;
    let el = null, bal = ui.fixBal || "", busy = false, msg = "";
    const close = () => { if (el) el.remove(); el = null; };
    const ledgers = () => ui.fixLedgers || [];
    const show = () => {
      const F = n => nf(n), tot = r2(list.reduce((a, r) => a + r.chg, 0));
      const nx = popup(h, { title: "Loan A/C opening · " + g.commonName, wide: true, onClose: close,
        sub: "Set each company's " + (ui.cLoanName || "Loan A/C") + " opening to its customers' loan balances the day before the year starts",
        chips: [["Companies", String(list.length)], ["Total change", F(tot), tot < 0 ? "neg" : ""]],
        cols: [{ t: "Company" }, { t: "Year" }, { t: "Loan A/C opening", n: true }, { t: "Customers", n: true }, { t: "Change", n: true }, { t: "New opening", n: true }],
        rows: list.map(r => ({ cells: [(r.c.code ? r.c.code + " · " : "") + r.c.name, r.y.label, F(r.x.acOpen), F(r.x.custOpen), F(r.chg), F(r.tgt)] })),
        note: "Loans and collections do not change. Take a backup first (Settings > Backup)." });
      const balName = (ledgers().find(l => l.id === bal) || {}).name;
      nx.querySelector(".sheet").append(h("div", { class: "lof-act" },
        h("label", {}, "Balance the change in"),
        env.picker.pickerField({ items: env.picker.ledgerItems(ledgers().filter(l => l.id !== ui.cLoan)), value: bal, placeholder: ui.fixLedgers ? "None (shows as Difference in opening balances)" : "Loading...",
          title: "Balancing account for the opening change", clearLabel: "None", onPick: id => { bal = id || ""; ui.fixBal = bal; show(); } }),
        h("div", { class: "s" }, bal ? "Each change goes the other way into " + balName + "'s opening, so the opening stays in balance."
          : "No balancing account: each change shows in that company's Balance Sheet as \"Difference in opening balances\"."),
        msg && h("div", { class: /Stopped/.test(msg) ? "err" : "s" }, msg),
        h("div", { class: "row", style: "justify-content:flex-end;gap:8px;margin-top:6px" },
          h("button", { class: "btn sec", onclick: close }, "Cancel"),
          h("button", { class: "btn", disabled: busy ? true : null, onclick: run }, busy ? "Working…" : "Set " + list.length + " opening balance" + (list.length === 1 ? "" : "s")))));
      if (el) el.replaceWith(nx); else document.body.append(nx); el = nx; };
    const run = async () => {
      busy = true; let done = 0; show();
      try {
        for (const r of list) {
          msg = "Setting… " + (r.c.code || r.c.name) + " (" + done + " of " + list.length + " done)"; show();
          const { error } = await sb.rpc("fix_loan_opening", { p_company: r.c.id, p_year: r.y.id, p_balance: bal || null });
          if (error) throw Object.assign(error, { co: r.c.code || r.c.name });
          done++;
        }
        ui.fixMsg = "Done: the Loan A/C opening of " + done + " compan" + (done === 1 ? "y" : "ies") + " now equals the customers' balances.";
        close(); ui.cKey = ""; render();
      } catch (e) { busy = false; msg = "Stopped at " + (e.co || "?") + " after " + done + ": " + niceError(e); show(); if (done) { ui.cKey = ""; render(); } }
    };
    const open = () => { show();
      if (!ui.fixLedgers) sb.from("ledger_accounts").select("id,name,code,nature,kind,account_groups(name)").eq("active", true).order("name").then(({ data: d }) => { ui.fixLedgers = d || []; if (el) show(); }); };
    return h("div", { class: "card cm-dos noprint" },
      h("div", {}, h("b", {}, "Opening differences: "), list.length + " compan" + (list.length === 1 ? "y" : "ies") + " · the Loan A/C opening is not the customers' balance on " + fmtD(dayBefore(list[0].y.start_date))),
      h("div", { class: "row", style: "margin-top:6px" }, h("button", { class: "btn", onclick: open }, "Make the Loan A/C opening equal to the customers' balances")));
  }
  function lacRows(g, data, ui) {
    const out = [], T = { ao: 0, co: 0, an: 0, cn: 0 };
    const one = (c, br) => { const d = data[c.id];
      const nm = (br ? "» " : "") + (c.code ? c.code + " · " : "") + c.name + (br ? "" : " (Common)");
      if (!d || d.err || !d.lac) return { k: "co" + (br ? " br" : ""), name: nm, v: { ao: "–", co: "–", dO: "–", an: "–", cn: "–", dN: "–" } };
      const x = d.lac, sg = lacSign(x), ao = r2(sg * x.acOpen), an = r2(sg * x.acNow);
      if (br) { T.ao += ao; T.co += x.custOpen; T.an += an; T.cn += x.custNow; }
      return { k: "co" + (br ? " br" : "") + (r2(ao - x.custOpen) || r2(an - x.custNow) ? " cm-off" : ""), name: nm, go: () => lacDiff(c, x, ui),
        v: { ao, co: x.custOpen, dO: r2(ao - x.custOpen), an, cn: x.custNow, dN: r2(an - x.custNow) } };
    };
    if (g.common) out.push(one(g.common, false));
    for (const b of g.branches) out.push(one(b, !!g.common));
    if (g.branches.length > 1) out.push({ k: "tot", name: "Branches total", plain: true, v: { ao: r2(T.ao), co: r2(T.co), dO: r2(T.ao - T.co), an: r2(T.an), cn: r2(T.cn), dN: r2(T.an - T.cn) } });
    return out;
  }
  // WHERE A COMPANY'S LOAN A/C AND ITS CUSTOMERS PART: the year's opening difference, then each day from the year's start to
  // the as-on date: the Loan A/C's movement (rpt_ledger, in − out) vs the customers' (loans given that day − collections that
  // day: rpt_loan_status / rpt_coll_lines); only the days that differ, with the running difference (ends at the report's)
  async function lacDiff(c, x, ui) {
    const F = n => nf(n), asof = ui.cAsof, from = x.from, sg = lacSign(x);
    let el = null; const close = () => { if (el) el.remove(); el = null; };
    const show = o => { const nx = popup(h, Object.assign({ title: "Loan A/C check · " + (c.code || c.name), wide: true, onClose: close,
      sub: (ui.cLoanName || "Loan A/C") + " vs the customers' loan balances · " + c.name + " · " + fmtD(from) + " to " + fmtD(asof) }, o));
      if (el) el.replaceWith(nx); else document.body.append(nx); el = nx; };
    show({ body: h("div", { class: "s", style: "padding:10px 0" }, "Reading the Loan A/C, loans and collections…") });
    const [lg, co] = await Promise.all([sb.rpc("rpt_ledger", { p_company: c.id, p_ledger: ui.cLoan, p_from: from, p_to: asof, p_branches: false }),
      sb.rpc("rpt_coll_lines", { p_company: c.id, p_from: from, p_to: asof })]);
    if (!el) return;
    const e = lg.error || co.error; if (e) { show({ body: h("div", { class: "err" }, niceError(e)) }); return; }
    // the owner's steps: each day the loans given = the Loan A/C's debits; the day's collections = the Loan A/C's credits
    // (a collection is the reverse of the loan). A Cr Loan A/C is turned round (sg).
    const D = new Map(), K = new Map(), L = new Map(), C = new Map(), add = (m, k, n) => m.set(k, r2((m.get(k) || 0) + n));
    for (const r of (lg.data && lg.data.rows) || []) { const k = String(r.date).slice(0, 10), dr = Number(r.dr) || 0, cr = Number(r.cr) || 0;
      add(sg > 0 ? D : K, k, dr); add(sg > 0 ? K : D, k, cr); }
    for (const r of x.st) { const k = String(r.loan_date || "").slice(0, 10); if (k >= from && k <= asof) add(L, k, Number(r.loan_amount) || 0); }
    for (const r of co.data || []) add(C, String(r.coll_date).slice(0, 10), Number(r.amount) || 0);
    const openD = r2(sg * x.acOpen - x.custOpen);
    // the opening balance is either carried into the ledger's opening (a later year) or posted as entries on the first day
    // (the first year): only the part that is in the first day's entries is taken out of that day
    const inDay1 = r2(sg * (x.acOpen - Number((lg.data && lg.data.opening) || 0)));
    if (inDay1 > 0) add(D, from, -inDay1); else if (inDay1 < 0) add(K, from, inDay1);
    const dates = [...new Set([...D.keys(), ...K.keys(), ...L.keys(), ...C.keys()])].sort();
    const rows = []; let run = openD, nL = 0, nC = 0;
    const cell = (v, bad) => h("span", { class: bad ? "neg" : null }, F(v));
    if (openD) rows.push({ cls: "late", cells: ["Opening " + fmtD(from), "", "", "", "", "", "", F(openD), F(openD)] });
    for (const k of dates) {
      const lo = L.get(k) || 0, dr = D.get(k) || 0, cl = C.get(k) || 0, cr = K.get(k) || 0, d1 = r2(dr - lo), d2 = r2(cl - cr);
      if (!d1 && !d2) continue;
      if (d1) nL++; if (d2) nC++;
      run = r2(run + d1 + d2);
      rows.push({ cls: rows.length === (openD ? 1 : 0) ? "late" : null, cells: [
        h("button", { class: "mini", title: (c.code || c.name) + "'s Day book on this date", onclick: () => { close(); env.cashDay && env.cashDay(c, k, asof, c.id); } }, fmtD(k)),
        lo ? F(lo) : "", dr ? F(dr) : "", d1 ? cell(d1, true) : "", cl ? F(cl) : "", cr ? F(cr) : "", d2 ? cell(d2, true) : "", F(r2(d1 + d2)), F(run)] });
    }
    const nowD = r2(sg * x.acNow - x.custNow);
    show({
      chips: [["Difference on " + fmtD(asof), F(nowD), nowD ? "neg" : ""], ["Opening difference", F(openD), openD ? "neg" : ""], ["Loan days that differ", String(nL), nL ? "neg" : ""], ["Collection days that differ", String(nC), nC ? "neg" : ""]],
      cols: [{ t: "Date" }, { t: "Loans given", n: true }, { t: "Loan A/C Dr", n: true }, { t: "Loans diff.", n: true }, { t: "Collections", n: true }, { t: "Loan A/C Cr", n: true }, { t: "Coll. diff.", n: true }, { t: "Day's difference", n: true }, { t: "Running", n: true }],
      rows, empty: "The Loan A/C and the customers' balances agree every day in this period.",
      note: (rows.length ? "It starts " + (openD ? "in the opening balance (" + fmtD(from) + ")" : "on " + (rows[0].cells[0].textContent || "")) + ". " : "")
        + "Step 1: each day's loans given should equal the Loan A/C's debits. Step 2: each day's collections should equal the Loan A/C's credits (a collection is the reverse of the loan). Only the days that differ are listed; Running = the Loan A/C − the customers' balances so far. Tap a date for that day's Day book."
        + (r2(run) !== nowD ? " (The running figure " + F(run) + " differs from the report's " + F(nowD) + ": a loan or collection was changed after its date, or a loan dated before the year was entered in this year.)" : "") });
  }
  const SUB = [["tb", "Trial Balance"], ["pl", "Profit & Loss"], ["bs", "Balance Sheet"], ["wc", "Working Capital"], ["ln", "Loans & collections"],
    ["ls", "Loan status"], ["lc", "Collections"], ["lg", "Loans given"], ["cash", "Cash இருப்பு"], ["lac", "Loan A/C check"]];
  const LOAN = ["ln", "ls", "lc", "lg"];   // the loan reports: whole rupees, never in lakhs
  const AS_ON = ["tb", "bs", "wc", "ls", "cash", "lac"];
  const phone = () => window.innerWidth / (window.appZoom || 1) < 761;
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  // a loan as on the Collections entry screen: the loan date as 6 digits and its repeat (160226 14D, 050126 MLY)
  const loanD = r => (r.loan_date ? r.loan_date.slice(8, 10) + r.loan_date.slice(5, 7) + r.loan_date.slice(2, 4) : "") +
    (!r.frequency ? "" : r.frequency === "MONTHLY" ? " MLY" : " " + (d => d === 14 ? "2WK" : d + "D")(r.every_days || 1));

  // the Common company of the working company (itself, or its parent) and its branches; null when it has none
  function group(co) {
    if (!co) return null;
    const cid = co.company_type === "COMMON" ? co.id : co.company_type === "BRANCH" ? co.parent_id : null;
    if (!cid) return null;
    const all = state.companies || [];
    const common = all.find(c => c.id === cid) || null;
    const branches = all.filter(c => c.parent_id === cid && c.company_type === "BRANCH" && c.active !== false)
      .sort((a, b) => String(a.code).localeCompare(String(b.code), undefined, { numeric: true }));
    if (!branches.length) return null;
    return { cid, common, commonName: common ? common.name : "Common company", branches };
  }

  // fetch each company's figures; a failure for one company (no access, no financial year) stays in that column
  // AT MOST 3 database calls at a time (owner's PDF: with every company asked at once, the big ones stopped with
  // "statement timeout"); a call that still times out is tried once more on its own
  const SLOTS = 3;
  async function fetchAll(g, ui) {
    const ids = g.branches.map(b => b.id).concat(g.common ? [g.cid] : []);
    let busy = 0; const wait = [];
    const slot = () => new Promise(res => { if (busy < SLOTS) { busy++; res(); } else wait.push(res); });
    const free = () => { const n = wait.shift(); if (n) n(); else busy--; };
    const slow = e => e && (e.code === "57014" || /statement timeout/i.test(e.message || ""));
    const rpc = async (fn, args) => {
      await slot();
      try { let r = await sb.rpc(fn, args); if (slow(r.error)) r = await sb.rpc(fn, args); return r; } finally { free(); }
    };
    const one = async id => {
      try {
        if (ui.sub === "ls" || ui.sub === "lg") {
          const st = await rpc("rpt_loan_status", { p_company: id, p_ason: ui.sub === "ls" ? ui.cAsof : ui.cTo });
          return st.error ? { err: niceError(st.error) } : { st: st.data || [] };
        }
        if (ui.sub === "lc") {
          const co = await rpc("rpt_coll_lines", { p_company: id, p_from: ui.cFrom, p_to: ui.cTo });
          return co.error ? { err: niceError(co.error) } : { co: co.data || [] };
        }
        if (ui.sub === "ln") {
          const [st, co, np] = await Promise.all([rpc("rpt_loan_status", { p_company: id, p_ason: ui.cTo }),
            rpc("rpt_coll_lines", { p_company: id, p_from: ui.cFrom, p_to: ui.cTo }), rpc("rpt_loan_npa", { p_company: id, p_ason: ui.cTo })]);
          const e = st.error || co.error || np.error; if (e) return { err: niceError(e) };
          return { st: st.data || [], co: co.data || [], np: np.data || [] };
        }
        if (ui.sub === "lac") {   // the Loan A/C check: the Loan A/C and the customers' loan balances, at the year's opening and on the date
          const y = years.yearFor(id, ui.cAsof);
          if (!y) return { err: "No financial year on " + fmtD(ui.cAsof) };
          if (!ui.cLoan) return { err: "No Loan account is set (Settings > Posting Accounts Assignment)" };
          const [o, a, sO, sA] = await Promise.all([rpc("opening_info", { p_company: id, p_year: y.id }),
            rpc("rpt_balances", { p_company: id, p_from: y.start_date, p_to: ui.cAsof, p_branches: false }),
            rpc("rpt_loan_status", { p_company: id, p_ason: dayBefore(y.start_date) }), rpc("rpt_loan_status", { p_company: id, p_ason: ui.cAsof })]);
          const e = o.error || a.error || sO.error || sA.error; if (e) return { err: niceError(e) };
          const opRow = ((o.data && o.data.rows) || []).find(r => r.ledger_id === ui.cLoan), acRow = (a.data || []).find(r => r.ledger_id === ui.cLoan);
          const sum = rs => r2((rs || []).reduce((t, r) => t + Number(r.balance || 0), 0));
          return { lac: { from: y.start_date, acOpen: r2(opRow ? opRow.opening : 0), acNow: r2(acRow ? acRow.closing : 0), custOpen: sum(sO.data), custNow: sum(sA.data), st: sA.data || [] } };
        }
        if (ui.sub === "pl") {
          const a = await rpc("rpt_balances", { p_company: id, p_from: ui.cFrom, p_to: ui.cTo, p_branches: false });
          return a.error ? { err: niceError(a.error) } : { rows: a.data || [] };
        }
        const y = years.yearFor(id, ui.cAsof);
        if (!y) return { err: "No financial year on " + fmtD(ui.cAsof) };
        const [a, b, o] = await Promise.all([rpc("rpt_balances", { p_company: id, p_from: y.start_date, p_to: ui.cAsof, p_branches: false }),
          rpc("rpt_prior_pl", { p_company: id, p_asof: ui.cAsof, p_branches: false }),
          ui.sub === "tb" ? rpc("opening_info", { p_company: id, p_year: y.id }) : null]);
        const e = a.error || b.error; if (e) return { err: niceError(e) };
        // Trial Balance: also each A/C head's opening balance of the year (the same as Entries > Opening balances), for the
        // "Opening balances only" filter
        const op = {}; if (o && !o.error) for (const r of (o.data && o.data.rows) || []) if (r2(r.opening)) op[r.ledger_id] = r2(r.opening);
        return { rows: a.data || [], prior: Number(b.data || 0), op, opErr: o && o.error ? niceError(o.error) : "" };
      } catch (e) { return { err: niceError(e) }; }
    };
    // Cash இருப்பு: the Cash head (Posting Accounts Assignment, shared by the workspace) is the account to read
    if (ui.sub === "lac") { const hd = await sb.from("account_heads").select("ledger_id, ledger_accounts(name)").eq("head_key", "loan");
      ui.cLoan = hd.data && hd.data[0] ? hd.data[0].ledger_id : null;
      ui.cLoanName = hd.data && hd.data[0] && hd.data[0].ledger_accounts ? hd.data[0].ledger_accounts.name : "Loan A/C"; }
    if (ui.sub === "cash") { const hd = await sb.from("account_heads").select("ledger_id, ledger_accounts(name)").eq("head_key", "cash");
      ui.cCash = hd.data && hd.data[0] ? hd.data[0].ledger_id : null;
      ui.cCashName = hd.data && hd.data[0] && hd.data[0].ledger_accounts ? hd.data[0].ledger_accounts.name : "Cash"; }
    const [res, go] = await Promise.all([Promise.all(ids.map(one)),
      ui.sub === "tb" ? sb.from("account_groups").select("id,tb_order").not("tb_order", "is", null) : null]);
    const tbo = {}; if (go && !go.error) for (const x of go.data || []) tbo[x.id] = x.tb_order;
    const out = {}; ids.forEach((id, i) => { out[id] = res[i]; if (ui.sub === "tb" && res[i] && !res[i].err) res[i].tbo = tbo; });
    return out;
  }

  // ---------- a table: rows of figures, one cell per column ----------
  // cols: [{ key, label, tip, cls }]; rows: [{ k: 'grp'|'acc'|'gtot'|'tot'|'line'|'sec', name, v: { colKey: number } }]
  // the table scrolls INSIDE its card (both scroll bars in view, owner: "scroll bars not there"): laptop / tablet
  // up to the bottom of the window, phone most of the screen; the heads and the names stay in view
  function fitWrap(w) {
    if (!w || !w.isConnected) return;
    const z = window.appZoom || 1;
    if (phone()) { w.style.maxHeight = Math.max(window.innerHeight * 0.78 / z, 260) + "px"; return; }
    w.style.maxHeight = "none";
    const r = w.getBoundingClientRect(), mn = w.closest(".main");
    const bottom = Math.min(mn ? mn.getBoundingClientRect().bottom : window.innerHeight, window.innerHeight);
    let after = mn ? parseFloat(getComputedStyle(mn).paddingBottom) * z || 0 : 0;
    for (let n = w.nextElementSibling; n; n = n.nextElementSibling) after += n.getBoundingClientRect().height + 6 * z;
    w.style.maxHeight = Math.max((bottom - r.top - after - 4 * z) / z, 260) + "px";
  }
  window.addEventListener("resize", () => fitWrap(document.querySelector(".cm-wrap")));
  // LAPTOP / TABLET: THE STANDARD GRID (owner: "make Common reports use the same table format"; web/grid.js): the same
  // rows in the same order (sections and group names as headings, group / section totals as total lines), the name
  // column frozen, the keys of Loan status; a column search (Ctrl+F) keeps the found lines and adds them up
  // (not when money and counts share a column). The phone keeps the table below.
  const gst = k => ((state.ui.reports.gst ||= {})[k] ||= {});
  const HELP = "↑ ↓ ← → move · PgUp / PgDn · Ctrl+Home / Ctrl+End first / last line · type to find in the column (Enter = next) · Ctrl+F search under each heading";
  // the "Common: X and its branches" line on top of every Common report (or the one company and its A/C: ui.cCtx)
  const groupCtx = () => { const g = group(state.company); return state.ui.reports && state.ui.reports.cCtx ? state.ui.reports.cCtx
    : g && g.common ? [["", g.common.name + " and its " + g.branches.length + " branches"]] : null; };   // no "Common:" (owner)
  const gtName = n => String(n || "").toLowerCase().replace(/(^|[\s(\-\/&,.])([a-z])/g, (m, a, b) => a + b.toUpperCase()) + " Total";
  function tableGrid(cols, rows, fmt, first, key, title) {
    const head = r => r.k === "sec" || (r.k === "grp" && !Object.keys(r.v || {}).length);
    const isTot = r => /^(tot|gtot)/.test(r.k);
    const data = rows.filter(r => !head(r) && !isTot(r));
    const layout = (d, filtered) => filtered ? d.map(r => ({ r })) : rows.map(r => head(r) ? { grp: true, text: r.name } : isTot(r) ? { tot: true, r } : { r });
    const total = (d, filtered) => { if (!filtered || rows.some(r => r.cnt)) return null;
      const v = {}; for (const c of cols) { const ns = d.map(r => r.v[c.key]).filter(n => typeof n === "number"); v[c.key] = ns.length ? r2(ns.reduce((a, n) => a + n, 0)) : ""; }
      return { k: "tot", name: d.length + " of " + data.length + " found", v, plain: true }; };
    const cell = (c, r) => { const v = r.v[c.key]; return v === undefined || v === null ? "" : typeof v === "string" ? v : fmt(v, r); };
    const gcols = [{ t: first || "Account", v: r => r.name, cls: r => "nm" + (r.k === "gtot" ? " gt-lbl" : "") + (r.k === "acc" ? " cm-acc" : "") + (/line/.test(r.k) ? " cm-line" : "") + (/\bbr\b/.test(r.k) ? " cm-br" : "") + (r.go && /diff/.test(r.k) ? " cm-golink" : "") },
      ...cols.map(c => ({ t: c.label, num: true, v: r => cell(c, r), txt: r => { const v = r.v[c.key]; return typeof v === "number" ? String(v) : v || ""; },
        val: r => typeof r.v[c.key] === "number" ? r.v[c.key] : 0, cls: r => (c.cls || "") + (/diff/.test(r.k) || (c.neg && !r.nored && typeof r.v[c.key] === "number" && r.v[c.key] < 0) || (c.red && typeof r.v[c.key] === "number") ? " bad" : "") + (r.k === "gtot" && typeof r.v[c.key] === "number" ? " gt-n" : "") }))];
    return grid(h, gst(key), { sl: false, key: "cm-" + key, ctx: groupCtx(), cols: gcols, rows: data, layout, total, freeze: 1, title, tcls: "cm-tbl cm-g" + (/^cash/.test(key) ? " cm-cash" : ""), rowKey: r => r.name, help: HELP,
      onRow: r => r.go && r.go(), natural: /^cash/.test(key) });
  }
  function table(cols, rows, fmt, first, key, title) {
    if (!phone() && key) return tableGrid(cols, rows, fmt, first, key, title);
    const w = h("div", { class: "card cm-wrap" }, h("table", { class: "cm-tbl" },
      h("thead", {}, h("tr", {}, h("th", { class: "nm" }, first || "Account"), cols.map(c => h("th", { class: "am " + (c.cls || ""), title: c.tip || "" }, c.label)))),
      h("tbody", {}, rows.map(r => h("tr", { class: r.k + (r.go ? " click" : ""), onclick: r.go || null },
        h("td", { class: "nm" }, r.name),
        r.k === "sec" ? cols.map(() => h("td", {})) : cols.map(c => {
          const v = r.v[c.key];
          return h("td", { class: "am " + (c.cls || "") + ((c.neg && !r.nored && typeof v === "number" && v < 0) || (c.red && typeof v === "number") ? " bad" : "") }, v === undefined || v === null ? "" : typeof v === "string" ? v : fmt(v, r));
        }))))));
    requestAnimationFrame(() => fitWrap(w));
    return w;
  }

  // columns: each branch, Branches total, the Common company
  function columns(g, data) {
    const cols = g.branches.map(b => ({ key: b.id, label: b.code || b.name, tip: b.name }));
    cols.push({ key: "T", label: "Branches total", tip: "The branches added up", cls: "cm-t" });
    if (g.common) cols.push({ key: g.cid, label: (g.common.code || "Common") + " (Common)", tip: g.common.name + ": its own books, for checking", cls: "cm-c" });
    return cols;
  }
  const okIds = (g, data) => g.branches.map(b => b.id).filter(id => data[id] && !data[id].err);

  // add one value per company (and the branches' total) to a row
  function fill(g, data, fn) {
    const v = {}; let t = 0;
    for (const b of g.branches) { const d = data[b.id]; if (!d || d.err) { v[b.id] = "–"; continue; } const x = r2(fn(d, b.id)); v[b.id] = x; t += x; }
    v.T = r2(t);
    if (g.common) { const d = data[g.cid]; v[g.cid] = !d || d.err ? "–" : r2(fn(d, g.cid)); }
    return v;
  }

  // THE GROUP ORDER (Settings > Chart of accounts > ⇅ Order): rpt_balances lists the rows by chart line, the group's order,
  // its name; a group's place = where it first comes in a company's rows (the same for every company of the workspace)
  function gRank(data) {
    const m = new Map();
    for (const d of Object.values(data)) { if (!d || d.err) continue; let n = 0; const seen = new Set();
      for (const r of d.rows || []) if (!seen.has(r.group_id)) { seen.add(r.group_id); n++; if (!m.has(r.group_id) || m.get(r.group_id) > n) m.set(r.group_id, n); } }
    return id => m.has(id) ? m.get(id) : 9999;
  }
  // the Trial Balance order (Settings > Chart of accounts > Trial Balance order; only on the Trial Balance): a compare of two
  // rows' groups: the ordered groups first in that order, then the others in chart order (chart line, group order, name)
  function grpCmp(data, chartOrd, gid, gname) {
    const gr0 = gRank(data), d0 = Object.values(data).find(d => d && d.tbo), o = d0 && Object.keys(d0.tbo).length ? d0.tbo : null;
    return (a, b) => {
      if (o) { const x = o[gid(a)], y = o[gid(b)]; const c = (x == null) - (y == null) || (x != null && y != null ? x - y : 0); if (c) return c;
        if (x != null && y != null) return 0; }
      return (chartOrd(a) - chartOrd(b)) || (gr0(gid(a)) - gr0(gid(b))) || String(gname(a)).localeCompare(String(gname(b)));
    };
  }
  // the accounts of all companies, grouped by group in chart order; pick(row) = the figure of that account
  function accountRows(g, data, filter, sign, ui, label) {
    const acc = new Map();
    for (const id of Object.keys(data)) { const d = data[id]; if (!d || d.err) continue;
      for (const r of d.rows) if (filter(r)) { if (!acc.has(r.ledger_id)) acc.set(r.ledger_id, r); } }
    const gc = grpCmp(data, r => r.chart_ord, r => r.group_id, r => r.group_name);
    const list = [...acc.values()].sort((a, b) => gc(a, b) || String(a.ledger_name).localeCompare(String(b.ledger_name)));
    const fig = (d, lid) => { const r = d.rows.find(x => x.ledger_id === lid); return r ? sign(r) : 0; };
    const out = [], groups = [];
    for (const r of list) { let gr = groups.find(x => x.id === r.group_id); if (!gr) groups.push(gr = { id: r.group_id, name: r.group_name, acc: [] }); gr.acc.push(r); }
    for (const gr of groups) {
      const rowsA = gr.acc.map(r => ({ k: "acc", name: r.ledger_name, v: fill(g, data, d => fig(d, r.ledger_id)) }))
        .filter(x => Object.values(x.v).some(n => typeof n === "number" && n !== 0));
      if (!rowsA.length) continue;
      const gv = fill(g, data, d => gr.acc.reduce((a, r) => a + fig(d, r.ledger_id), 0));
      if (ui.cMode === "groups") { out.push({ k: "grp1", name: gr.name, v: gv }); continue; }
      out.push({ k: "grp", name: gr.name, v: {} });
      out.push(...rowsA);
      // GROUP TOTAL LIKE REPORTS (owner, 28/12/2026: "apply the same group total style in Common reports"): "<Group> Total"
      // in small bold proper case, the figures double-underlined (no line across the row)
      if (rowsA.length > 1) out.push({ k: "gtot", name: gtName(gr.name), v: gv });
    }
    return out;
  }

  const isPL = r => r.report_type !== "BS" || r.nature === "Income" || r.nature === "Expense";

  // OPENING BALANCES ONLY (owner: "Reports > Common > Trial Balance: give me a filter - Opening Balances Only"): the same
  // figures, each company's rows with the closing replaced by the year's opening balance of the A/C head (opening_info),
  // only the heads that have one; no earlier years' profit line. The difference line then = the opening balances' difference.
  function openOnly(data) {
    const out = {};
    for (const [id, d] of Object.entries(data)) {
      if (!d || d.err) { out[id] = d; continue; }
      if (d.opErr) { out[id] = { err: d.opErr }; continue; }
      const op = d.op || {}, seen = new Set();
      const rows = (d.rows || []).filter(r => op[r.ledger_id] && !seen.has(r.ledger_id) && seen.add(r.ledger_id)).map(r => ({ ...r, closing: op[r.ledger_id] }));
      out[id] = { ...d, rows, prior: 0 };
    }
    return out;
  }
  function tbRows(g, data, ui) {
    const W = rpWords();
    const rows = accountRows(g, data, r => r2(r.closing) !== 0, r => r2(r.closing), ui);
    rows.push({ k: "line", name: "Profit / loss of earlier years (not yet closed to Capital)", v: fill(g, data, d => r2(d.prior || 0)) });
    const dr = d => r2(d.rows.reduce((a, r) => a + (r.closing > 0 ? Number(r.closing) : 0), 0) + (d.prior > 0 ? d.prior : 0));
    const cr = d => r2(d.rows.reduce((a, r) => a + (r.closing < 0 ? -Number(r.closing) : 0), 0) + (d.prior < 0 ? -d.prior : 0));
    rows.push({ k: "tot", name: W.dr + " total", v: fill(g, data, dr), plain: true });
    rows.push({ k: "tot", name: W.cr + " total", v: fill(g, data, cr), plain: true });
    rows.push({ k: "line diff", name: ui.tbOpen === "open" ? "Difference" : "Difference (opening balances)", v: fill(g, data, d => r2(dr(d) - cr(d))), plain: true });
    return rows;
  }
  // ---------- Trial Balance like the old DOS screen (owner: "Common Report => Trial Balance => Filter A/C Group or All.
  // Prepare it like this": NO. / A/C HEAD / COMPANY / Debit / Credit; each A/C head once, then a line for each company
  // that has a balance in it, the Common company first, then the branches) ----------
  // the groups present in the figures, in chart order (for the A/C group filter)
  function tbGroups(data) {
    const m = new Map();
    for (const d of Object.values(data)) { if (!d || d.err) continue;
      for (const r of d.rows || []) if (r2(r.closing) !== 0 && !m.has(r.group_id)) m.set(r.group_id, r); }
    const gc = grpCmp(data, r => r.chart_ord, r => r.group_id, r => r.group_name);
    return [...m.values()].sort(gc)
      .map(r => ({ id: r.group_id, name: r.group_name }));
  }
  function tbDos(g, data, ui, F) {
    const W = rpWords(), ph = phone();
    const cos = [g.common ? { id: g.cid, code: g.common.code || "Common", name: g.common.name, common: true } : null,
      ...g.branches.map(b => ({ id: b.id, code: b.code || b.name, name: b.name }))]
      .filter(c => c && data[c.id] && !data[c.id].err);
    const grp = ui.tbGrp && tbGroups(data).some(x => x.id === ui.tbGrp) ? ui.tbGrp : "";
    // the heads: accounts (or groups) with a balance in any company, in chart order
    const heads = new Map();
    for (const c of cos) for (const r of data[c.id].rows) {
      if (r2(r.closing) === 0 || (grp && r.group_id !== grp)) continue;
      const k = ui.cMode === "groups" ? r.group_id : r.ledger_id;
      let x = heads.get(k);
      if (!x) heads.set(k, x = { name: ui.cMode === "groups" ? r.group_name : r.ledger_name, ord: r.chart_ord, gid: r.group_id, gname: r.group_name, v: {} });
      x.v[c.id] = r2((x.v[c.id] || 0) + Number(r.closing));
    }
    const gc = grpCmp(data, x => x.ord, x => x.gid, x => x.gname);
    const list = [...heads.values()].sort((a, b) => gc(a, b) || String(a.name).localeCompare(String(b.name)));
    if (!grp) {   // the profit / loss of earlier years, not yet closed to Capital
      const v = {}; for (const c of cos) { const p = r2(data[c.id].prior || 0); if (p) v[c.id] = p; }
      if (Object.keys(v).length) list.push({ name: "Profit / loss of earlier years", v, line: true });
    }
    const amt = (n, side) => (side > 0 ? n > 0 : n < 0) ? F(Math.abs(n), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "";
    const tot = {}, rows = [], G = [];   // G: the same lines for the grid (laptop / tablet)
    let no = 0;
    for (const x of list) {
      const lines = cos.filter(c => r2(x.v[c.id] || 0) !== 0);
      if (!lines.length) continue;
      no++;
      lines.forEach((c, i) => {
        const n = x.v[c.id], t = tot[c.id] || (tot[c.id] = { dr: 0, cr: 0 });
        if (n > 0) t.dr += n; else t.cr -= n;
        G.push({ r: { key: x.name + "|" + c.id, no: i ? "" : String(no), name: i ? "" : x.name, head: x.name, co: c.code, coName: c.name, common: c.common, dr: amt(n, 1), cr: amt(n, -1), line: x.line } });
        rows.push(h("tr", { class: "dl" + (i ? "" : " first") + (x.line ? " line" : "") },
          ph ? null : h("td", { class: "no" }, i ? "" : String(no)),
          h("td", { class: "nm" }, i ? "" : x.name),
          h("td", { class: "co" + (c.common ? " cm-cc" : ""), title: c.name }, c.code),
          ph ? h("td", { class: "am" }, F(Math.abs(n), { minimumFractionDigits: 2, maximumFractionDigits: 2 }), h("span", { class: "cm-dc" }, n > 0 ? W.dr : W.cr))
            : dcPair(h("td", { class: "am" }, amt(n, 1)), h("td", { class: "am" }, amt(n, -1)))));
      });
    }
    if (!no) rows.push(h("tr", {}, h("td", { colspan: ph ? 3 : 5, class: "s" }, "No balances" + (grp ? " in this group." : "."))));
    else if (no > 1) {   // ONE A/C head: its lines are the totals already (owner: "if it is one line, no grand total")
      // the totals of each company (of the lines shown)
      const F2 = n => F(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const totRow = (cls, label, code, tip, t) => h("tr", { class: cls },
        ph ? null : h("td", { class: "no" }), h("td", { class: "nm" }, label), h("td", { class: "co", title: tip || "" }, code),
        ph ? h("td", { class: "am" }, ...dcPair(h("div", {}, F2(t.dr), h("span", { class: "cm-dc" }, W.dr)), h("div", {}, F2(t.cr), h("span", { class: "cm-dc" }, W.cr))))
          : dcPair(h("td", { class: "am" }, F2(t.dr)), h("td", { class: "am" }, F2(t.cr))));
      const T = { dr: 0, cr: 0 }; let first = true;
      for (const c of cos) { const t = tot[c.id] || { dr: 0, cr: 0 };
        G.push({ tot: true, r: { name: first ? "Total" + (grp ? " (this group)" : "") : "", co: c.code, coName: c.name, dr: F2(t.dr), cr: F2(t.cr) } });
        if (!grp && r2(t.dr - t.cr) !== 0) G.push({ tot: true, r: { name: "", co: "", diff: "Difference (opening balances) " + F2(Math.abs(t.dr - t.cr)) + " " + (t.dr > t.cr ? W.dr : W.cr) } });
        rows.push(totRow("dt" + (first ? " first" : ""), first ? "Total" + (grp ? " (this group)" : "") : "", c.code, c.name, t)); first = false;
        if (!c.common) { T.dr += t.dr; T.cr += t.cr; }
        if (!grp && r2(t.dr - t.cr) !== 0) rows.push(h("tr", { class: "dd" }, ph ? null : h("td", {}), h("td", { class: "nm" }, ""),
          h("td", { class: "co" }, ""), h("td", { colspan: ph ? 1 : 2, class: "am" }, "Difference (opening balances) " + F2(Math.abs(t.dr - t.cr)) + " " + (t.dr > t.cr ? W.dr : W.cr)))); }
      if (cos.filter(c => !c.common).length > 1) { rows.push(totRow("dt bt", "", "Branches", "The branches added up", T));
        G.push({ tot: true, r: { name: "", co: "Branches", coName: "The branches added up", dr: F2(T.dr), cr: F2(T.cr) } }); }
    }
    if (!ph && no) {
      const data = G.filter(x => !x.tot).map(x => x.r);
      const layout = (d, filtered) => filtered ? d.map(r => ({ r: Object.assign({}, r, { name: r.head }) })) : G;
      const cols = [{ t: "No.", v: r => r.no || "" }, { t: ui.cMode === "groups" ? "A/C group" : "A/C head", v: r => r.name, txt: r => r.head || r.name, cls: r => "nm" + (r.line ? " cm-line" : "") },
        { t: "Company", v: r => r.co, cls: r => "co" + (r.common ? " cm-cc" : "") },
        ...dcPair({ t: W.dr, num: true, v: r => r.dr, txt: r => r.dr || "" }, { t: W.cr, num: true, v: r => r.cr, txt: r => r.cr || "" })];   // Settings > Dr / Cr columns: the order
      // the "Difference (opening balances)" note goes in the first amount column, whichever it is
      cols[3].v = (v => r => r.diff ? h("span", { class: "bad" }, r.diff) : v(r))(cols[3].v); cols[4].v = (v => r => r.diff ? "" : v(r))(cols[4].v);
      return grid(h, gst("tbdos" + (ui.cMode || "")), { sl: false, key: "cm-tbdos", ctx: groupCtx(), cols, rows: data, layout, freeze: 2, title: ui.gTitle, tcls: "cm-tbl cm-dos cm-g", rowKey: r => r.key, help: HELP });
    }
    const w = h("div", { class: "card cm-wrap" }, h("table", { class: "cm-tbl cm-dos" },
      h("thead", {}, h("tr", {}, ph ? null : h("th", { class: "no" }, "No."), h("th", { class: "nm" }, ui.cMode === "groups" ? "A/C group" : "A/C head"),
        h("th", { class: "co" }, "Company"), ph ? h("th", { class: "am" }, "Balance") : dcPair(h("th", { class: "am" }, W.dr), h("th", { class: "am" }, W.cr)))),
      h("tbody", {}, rows)));
    requestAnimationFrame(() => fitWrap(w));
    return w;
  }

  function plRows(g, data, ui) {
    const inc = r => isPL(r) && r.nature === "Income", exp = r => isPL(r) && r.nature !== "Income";
    const rows = [{ k: "sec", name: "Income", v: {} }];
    rows.push(...accountRows(g, data, r => inc(r) && r2(r.dr) - r2(r.cr) !== 0, r => r2(Number(r.cr) - Number(r.dr)), ui));
    const ti = d => d.rows.filter(inc).reduce((a, r) => a + Number(r.cr) - Number(r.dr), 0);
    const te = d => d.rows.filter(exp).reduce((a, r) => a + Number(r.dr) - Number(r.cr), 0);
    rows.push({ k: "tot", name: "Total income", v: fill(g, data, ti), plain: true });
    rows.push({ k: "sec", name: "Expenses", v: {} });
    rows.push(...accountRows(g, data, r => exp(r) && r2(r.dr) - r2(r.cr) !== 0, r => r2(Number(r.dr) - Number(r.cr)), ui));
    rows.push({ k: "tot", name: "Total expenses", v: fill(g, data, te), plain: true });
    rows.push({ k: "tot np", name: "Net profit (loss in brackets)", v: fill(g, data, d => ti(d) - te(d)), plain: true });
    return rows;
  }
  function bsRows(g, data, ui) {
    const bs = r => !isPL(r);
    const liab = r => bs(r) && ["3", "4", "5"].includes(r.chart_code), asset = r => bs(r) && !liab(r);
    const profit = d => -d.rows.filter(isPL).reduce((a, r) => a + Number(r.closing), 0);
    const rows = [{ k: "sec", name: "Liabilities", v: {} }];
    rows.push(...accountRows(g, data, r => liab(r) && r2(r.closing) !== 0, r => -r2(r.closing), ui));
    rows.push({ k: "line", name: "Net profit this year (loss in brackets)", v: fill(g, data, profit) });
    rows.push({ k: "line", name: "Profit of earlier years (not yet closed to Capital)", v: fill(g, data, d => -r2(d.prior || 0)) });
    const tl = d => d.rows.filter(liab).reduce((a, r) => a - Number(r.closing), 0) + profit(d) - r2(d.prior || 0);
    rows.push({ k: "tot", name: "Total liabilities", v: fill(g, data, tl), plain: true });
    rows.push({ k: "sec", name: "Assets", v: {} });
    rows.push(...accountRows(g, data, r => asset(r) && r2(r.closing) !== 0, r => r2(r.closing), ui));
    const ta = d => d.rows.filter(asset).reduce((a, r) => a + Number(r.closing), 0);
    rows.push({ k: "tot", name: "Total assets", v: fill(g, data, ta), plain: true });
    rows.push({ k: "line diff", name: "Difference (opening balances)", v: fill(g, data, d => ta(d) - tl(d)), plain: true });
    return rows;
  }
  function wcRows(g, data, ui) {
    const wc = r => r.report_type === "BS" && r.subtype === "WC";
    const cl = r => wc(r) && r.chart_code === "3", ca = r => wc(r) && r.chart_code === "1";
    const rows = [{ k: "sec", name: "Current assets", v: {} }];
    rows.push(...accountRows(g, data, r => ca(r) && r2(r.closing) !== 0, r => r2(r.closing), ui));
    const tA = d => d.rows.filter(ca).reduce((a, r) => a + Number(r.closing), 0), tL = d => d.rows.filter(cl).reduce((a, r) => a - Number(r.closing), 0);
    rows.push({ k: "tot", name: "Total current assets", v: fill(g, data, tA), plain: true });
    rows.push({ k: "sec", name: "Current liabilities", v: {} });
    rows.push(...accountRows(g, data, r => cl(r) && r2(r.closing) !== 0, r => -r2(r.closing), ui));
    rows.push({ k: "tot", name: "Total current liabilities", v: fill(g, data, tL), plain: true });
    rows.push({ k: "tot np", name: "Working capital (shortfall in brackets)", v: fill(g, data, d => tA(d) - tL(d)), plain: true });
    return rows;
  }
  function lnRows(g, data) {
    const run = d => d.st.filter(r => Number(r.balance) > 0);
    const inP = d => d.st.filter(r => r.loan_date >= state.ui.reports.cFrom && r.loan_date <= state.ui.reports.cTo);
    const npaIds = d => new Set(d.np.filter(x => x.npa).map(x => x.loan_id));
    const cnt = true;
    // a Common loan is shared by several branches (rows keep the Common loan's id), so the Branches total of a COUNT is
    // the number of different loans / receipts, not the branch counts added up
    const uniq = (v, keys) => { const s = new Set(); for (const b of g.branches) { const d = data[b.id]; if (d && !d.err) keys(d).forEach(k => s.add(k)); } v.T = s.size; return v; };
    const cntRow = (name, keys) => ({ k: "acc", name, cnt, v: uniq(fill(g, data, d => keys(d).length), keys) });
    return [
      { k: "sec", name: "Loans given " + fmtD(state.ui.reports.cFrom) + " to " + fmtD(state.ui.reports.cTo), v: {} },
      cntRow("Number of loans", d => inP(d).map(r => r.loan_id)),
      { k: "acc", name: "Loan amount", v: fill(g, data, d => inP(d).reduce((a, r) => a + Number(r.loan_amount), 0)) },
      { k: "acc", name: "Interest", v: fill(g, data, d => inP(d).reduce((a, r) => a + Number(r.interest), 0)) },
      { k: "acc", name: "Documents", v: fill(g, data, d => inP(d).reduce((a, r) => a + Number(r.documents), 0)) },
      { k: "sec", name: "Collections " + fmtD(state.ui.reports.cFrom) + " to " + fmtD(state.ui.reports.cTo), v: {} },
      cntRow("Receipts", d => d.co.map(r => r.coll_date + "|" + r.line_no + "|" + r.loan_id)),
      { k: "tot", name: "Collected", v: fill(g, data, d => d.co.reduce((a, r) => a + Number(r.amount), 0)) },
      { k: "sec", name: "Running loans as on " + fmtD(state.ui.reports.cTo), v: {} },
      cntRow("Running loans", d => run(d).map(r => r.loan_id)),
      { k: "tot", name: "Balance to collect", v: fill(g, data, d => run(d).reduce((a, r) => a + Number(r.balance), 0)) },
      { k: "acc", name: odW() + " (dues not paid on time)", v: fill(g, data, d => run(d).reduce((a, r) => a + Number(r.pending), 0)) },
      cntRow("NPA loans", d => [...npaIds(d)].filter(id => run(d).some(r => r.loan_id === id))),
      { k: "acc", name: "NPA balance", v: fill(g, data, d => { const s = npaIds(d); return run(d).filter(r => s.has(r.loan_id)).reduce((a, r) => a + Number(r.balance), 0); }) },
    ];
  }

  // ---------- loan lists (owner: "I have loans / collections also in common reports", the old DOS ALL COMPANY loan
  // reports): one row per loan / day / month / customer / line, under their Line when grouped, with totals ----------
  // o.recs(d) = a company's records; o.key(r) = its row; o.info(r) = { name, grp, sort } (taken once per row);
  // o.val(r) = the figure; a Common loan keeps its id in every branch, so a branch's share lands on the same row
  function listRows(g, data, o) {
    const sums = {}, info = new Map();
    for (const id of Object.keys(data)) { const d = data[id]; if (!d || d.err) continue; const m = sums[id] = new Map();
      for (const r of o.recs(d)) { const k = o.key(r); if (!info.has(k)) info.set(k, o.info(r)); m.set(k, (m.get(k) || 0) + Number(o.val(r) || 0)); } }
    const gs = x => (x.grp ? "0" + x.grp : "1");   // "No line" last
    const keys = [...info.keys()].sort((a, b) => { const x = info.get(a), y = info.get(b);
      return (o.grouped ? gs(x).localeCompare(gs(y)) : 0) || String(x.sort).localeCompare(String(y.sort)); });
    const sumOf = ks => fill(g, data, (d, id) => { const m = sums[id]; return m ? ks.reduce((a, k) => a + (m.get(k) || 0), 0) : 0; });
    const row = k => ({ k: "acc", name: info.get(k).name, v: fill(g, data, (d, id) => (sums[id] && sums[id].get(k)) || 0) });
    const out = [];
    if (o.grouped) {
      const groups = []; for (const k of keys) { const n = info.get(k).grp || "No line"; let gr = groups[groups.length - 1];
        if (!gr || gr.n !== n) groups.push(gr = { n, ks: [] }); gr.ks.push(k); }
      for (const gr of groups) {
        if (o.grpOnly) { out.push({ k: "grp1", name: gr.n + " · " + o.count(gr.ks.length), v: sumOf(gr.ks) }); continue; }
        out.push({ k: "grp", name: gr.n, v: {} }, ...gr.ks.map(row), { k: "gtot", name: o.count(gr.ks.length), v: sumOf(gr.ks) });
      }
    } else out.push(...keys.map(row));
    out.push({ k: "tot", name: keys.length ? "Total · " + o.count(keys.length) : "Nothing in this period", v: keys.length ? sumOf(keys) : {} });
    return out;
  }
  const loanName = r => h("span", {}, r.customer || "", h("span", { class: "cm-ld", title: "Loan Date: " + fmtD(r.loan_date) }, " " + loanD(r)),
    Number(r.balance) > 0 ? null : h("span", { class: "cm-ld" }, " · closed"));
  const nLoans = n => n + (n === 1 ? " loan" : " loans");
  const monName = m => MON[Number(m.slice(5, 7)) - 1] + " " + m.slice(0, 4);
  const dayName = d => fmtD(d) + " " + new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
  // Loan status as on a date: each loan under its Line (or the Lines only); Show = Balance / Loan amount / Collected / Overdue
  function lsRows(g, data, ui) {
    const f = { bal: "balance", amt: "loan_amount", col: "collected", od: "pending" }[ui.lsShow || "bal"];
    return listRows(g, data, { grouped: true, grpOnly: ui.lsList === "grp", count: nLoans,
      recs: d => (ui.lsRun === "all" ? d.st : d.st.filter(r => Number(r.balance) > 0)),
      key: r => r.loan_id, info: r => ({ name: loanName(r), grp: r.line_name, sort: String(r.customer || "").toLowerCase() + "|" + r.loan_date }), val: r => r[f] });
  }
  // Collections in a period: totals by Day / Month / Customer (under its Line) / Line
  function lcRows(g, data, ui) {
    const by = ui.lcBy || "day", n = by === "day" ? "days" : by === "mon" ? "months" : by === "cus" ? "customers" : "lines";
    const one = { days: "day", months: "month", customers: "customer", lines: "line" }[n];
    return listRows(g, data, { grouped: by === "cus", count: x => x + " " + (x === 1 ? one : n), recs: d => d.co, val: r => r.amount,
      key: r => by === "day" ? r.coll_date : by === "mon" ? r.coll_date.slice(0, 7) : by === "cus" ? (r.party_code || "") + "|" + r.customer : r.line_name || "",
      info: r => by === "day" ? { name: dayName(r.coll_date), sort: r.coll_date } : by === "mon" ? { name: monName(r.coll_date), sort: r.coll_date.slice(0, 7) }
        : by === "cus" ? { name: r.customer, grp: r.line_name, sort: String(r.customer || "").toLowerCase() } : { name: r.line_name || "No line", sort: r.line_name ? "0" + r.line_name : "1" } });
  }
  // Loans given in a period: each loan (by date) / Day / Month / Line; Show = Loan amount / Interest / Documents / Paid out
  function lgRows(g, data, ui) {
    const by = ui.lgBy || "loan", sh = ui.lgShow || "amt";
    const val = r => sh === "int" ? r.interest : sh === "doc" ? r.documents : sh === "net" ? Number(r.loan_amount) - Number(r.interest) - Number(r.documents) : r.loan_amount;
    return listRows(g, data, { grouped: false, count: x => by === "loan" ? nLoans(x) : x + " " + ({ day: "days", mon: "months", line: "lines" }[by]), val,
      recs: d => d.st.filter(r => r.loan_date >= ui.cFrom && r.loan_date <= ui.cTo),
      key: r => by === "loan" ? r.loan_id : by === "day" ? r.loan_date : by === "mon" ? r.loan_date.slice(0, 7) : r.line_name || "",
      info: r => by === "loan" ? { name: h("span", {}, h("span", { class: "cm-ld" }, fmtD(r.loan_date) + " "), loanName(r)), sort: r.loan_date + "|" + String(r.customer || "").toLowerCase() }
        : by === "day" ? { name: dayName(r.loan_date), sort: r.loan_date } : by === "mon" ? { name: monName(r.loan_date), sort: r.loan_date.slice(0, 7) }
        : { name: r.line_name || "No line", sort: r.line_name ? "0" + r.line_name : "1" } });
  }

  // ---------- the tab ----------
  // returns { ctr: controls, body, period } for reports.js; ui = state.ui.reports
  function view(ui, co) {
    const g = group(co);
    if (!g) return { ctr: [], body: h("div", { class: "card s" }, "This company has no branches."), period: "" };
    if (!ui.sub) ui.sub = "tb";
    if (!ui.cAsof) ui.cAsof = ui.asof || todayISO();
    if (!ui.cFrom) { ui.cFrom = ui.from || todayISO(); ui.cTo = ui.to || todayISO(); }
    const isAsOn = AS_ON.includes(ui.sub), isLoan = LOAN.includes(ui.sub);
    const key = JSON.stringify([g.cid, ui.sub, isAsOn ? ui.cAsof : [ui.cFrom, ui.cTo]]);
    if (ui.cKey !== key) {
      ui.cKey = key; ui.cLoading = true; ui.cErr = "";
      fetchAll(g, ui).then(d => { if (ui.cKey !== key) return; ui.cData = d; ui.cLoading = false; render(); })
        .catch(e => { if (ui.cKey !== key) return; ui.cLoading = false; ui.cErr = niceError(e); render(); });
    }
    const setK = (k, v) => { ui[k] = v; render(); };
    const dateIn = (v, on, key) => dateBox(h, { key: "cm-" + key, value: v, onChange: on });
    // laptop / tablet: no button row, the report switcher (the title) lists the Common reports (repswitch.js)
    const ctr = window.innerWidth >= 761 ? [] : [h("div", { class: "cm-sub" }, SUB.map(([k, t]) => h("button", { class: "seg" + (ui.sub === k ? " on" : ""), onclick: () => setK("sub", k) }, t)))];
    if (isAsOn) ctr.push(h("div", {}, h("label", {}, "As on"), dateIn(ui.cAsof, v => setK("cAsof", v), "asof")));
    else ctr.push(h("div", {}, h("label", {}, "From"), dateIn(ui.cFrom, v => { ui.cFrom = v; if (ui.cTo < v) ui.cTo = v; render(); }, "from")),
      h("div", {}, h("label", {}, "To"), dateIn(ui.cTo, v => { ui.cTo = v; if (ui.cFrom > v) ui.cFrom = v; render(); }, "to")),
      h("div", { class: "pq-w" }, periodQuick(h, ui.cFrom, ui.cTo, (f, t) => { ui.cFrom = f; ui.cTo = t; render(); })));
    const sel = (k, label, opts, def) => { const s = h("select", { onchange: e => setK(k, e.target.value) }, opts.map(([v, t]) => h("option", { value: v }, t)));
      s.value = ui[k] || def; ctr.push(h("div", {}, h("label", {}, label), s)); };
    const dos = ui.sub === "tb" && (ui.tbLay || "dos") === "dos";
    if (ui.sub === "tb") sel("tbLay", "Layout", [["dos", "Company lines (old DOS)"], ["cols", "Branch columns"]], "dos");
    const opOnly = ui.sub === "tb" && ui.tbOpen === "open";
    const cData = ui.cData && opOnly ? openOnly(ui.cData) : ui.cData;
    if (ui.sub === "tb") sel("tbOpen", "Balances", [["all", "All (as on)"], ["open", "Opening balances only"]], "all");
    if (dos && cData && !ui.cLoading) sel("tbGrp", "A/C group", [["", "All groups"], ...tbGroups(cData).map(x => [x.id, x.name])], "");
    if (!isLoan && ui.sub !== "cash" && ui.sub !== "lac") sel("cMode", "Show", [["accounts", dos ? "A/C heads" : "Accounts under their groups"], ["groups", "Groups only"]], "accounts");
    if (ui.sub === "ls") { sel("lsShow", "Show", [["bal", "Balance"], ["amt", "Loan amount"], ["col", "Collected"], ["od", odW()]], "bal");
      sel("lsRun", "Loans", [["run", "Running"], ["all", "All (closed too)"]], "run");
      sel("lsList", "List", [["each", "Each loan under its Line"], ["grp", "Lines only"]], "each"); }
    if (ui.sub === "lc") sel("lcBy", "Totals by", [["day", "Day"], ["mon", "Month"], ["cus", "Customer"], ["line", "Line"]], "day");
    if (ui.sub === "lg") { sel("lgBy", "Totals by", [["loan", "Each loan"], ["day", "Day"], ["mon", "Month"], ["line", "Line"]], "loan");
      sel("lgShow", "Show", [["amt", "Loan amount"], ["int", "Interest"], ["doc", "Documents"], ["net", "Paid out (less interest, documents)"]], "amt"); }
    const period = isAsOn ? "as on " + fmtD(ui.cAsof) : fmtD(ui.cFrom) + " to " + fmtD(ui.cTo);
    const title = ((SUB.find(x => x[0] === ui.sub) || [])[1] || "") + (ui.sub === "ls" ? " · " + { bal: "Balance", amt: "Loan amount", col: "Collected", od: odW() }[ui.lsShow || "bal"] + (ui.lsRun === "all" ? " · all loans" : " · running loans")
      : ui.sub === "lc" ? " by " + { day: "day", mon: "month", cus: "customer", line: "line" }[ui.lcBy || "day"]
      : ui.sub === "lg" ? " · " + { amt: "Loan amount", int: "Interest", doc: "Documents", net: "Paid out" }[ui.lgShow || "amt"]
      : dos && ui.tbGrp && cData ? " [ " + ((tbGroups(cData).find(x => x.id === ui.tbGrp) || {}).name || "All groups") + " ]" : "")
      + (opOnly ? " · Opening balances only" : "");
    let body;
    ui.gTitle = "Common · " + title + " · " + period;   // the grid bar's title (the printed title stays above)
    if (ui.cErr) body = h("div", { class: "err" }, ui.cErr);
    else if (ui.cLoading || !ui.cData) body = h("div", { class: "card s" }, "Loading...");
    else {
      const data = cData, cash = ui.sub === "cash", cols = cash ? [{ key: "out", label: "பற்று", tip: "Cash below zero: more paid out than held", red: true }, { key: "inn", label: "வரவு", tip: "Cash in hand at the end of the day (as the Day book's Closing Balance)" }] : columns(g, data);
      const U = !isLoan && !cash;   // Cash இருப்பு: in rupees, like the Day book
      const F = (n, o) => (U ? nfu : nf)(n, o);
      const fmt = (v, r) => {
        if (r.cnt) return nf(v, { count: true });
        const P = U || cash;   // paise: accounts figures (Cash இருப்பு too, in rupees)
        if (r2(v) === 0) return r.plain || r.k === "tot" || cash ? (P ? "0.00" : "0") : "";
        const s = F(Math.abs(v), { minimumFractionDigits: P ? 2 : 0, maximumFractionDigits: P ? 2 : 0 });
        // the Dr / Cr word and the bracket sit in their own fixed-width place, so the figures line up
        if (ui.sub === "tb" && !r.plain) return h("span", {}, s, h("span", { class: "cm-dc" }, v > 0 ? rpWords().dr : rpWords().cr));
        return h("span", {}, v < 0 ? "(" + s : s, h("span", { class: "cm-rp" + (v < 0 ? "" : " off") }, ")"));
      };
      const RB = { lac: lacRows, cash: cashRows, tb: tbRows, pl: plRows, bs: bsRows, wc: wcRows, ls: lsRows, lc: lcRows, lg: lgRows };
      const rows = RB[ui.sub] ? RB[ui.sub](g, data, ui) : lnRows(g, data);
      const first = ui.sub === "ln" ? "Loans and collections" : ui.sub === "ls" ? (ui.lsList === "grp" ? "Line" : "Customer · loan")
        : ui.sub === "lc" ? { day: "Day", mon: "Month", cus: "Customer", line: "Line" }[ui.lcBy || "day"]
        : ui.sub === "lg" ? { loan: "Loan date · customer", day: "Day", mon: "Month", line: "Line" }[ui.lgBy || "loan"] : cash ? "Company" : "Account";
      const bad = Object.entries(data).filter(([, d]) => d && d.err).map(([id, d]) => { const c = (state.companies || []).find(x => x.id === id); return (c ? c.code || c.name : "?") + ": " + d.err; });
      ui.cCtx = null;
      if (cash && !ui.cCash) body = h("div", { class: "err" }, "No Cash account is set (Settings > Posting Accounts Assignment).");
      else if (cash && ui.cashCo && (body = cashDaysView(g, ui, fmt))) { /* the dates step */ }
      else if (ui.sub === "lac") { const W = d => "Loan A/C " + d, Cu = d => "Customers " + d;
        const lcols = [{ key: "ao", label: W("opening") }, { key: "co", label: Cu(fmtD(dayBefore((years.yearFor(g.cid, ui.cAsof) || { start_date: ui.cAsof }).start_date))) }, { key: "dO", label: "Difference", neg: true },
          { key: "an", label: W(fmtD(ui.cAsof)) }, { key: "cn", label: Cu(fmtD(ui.cAsof)) }, { key: "dN", label: "Difference", neg: true }];
        body = [bad.length ? h("div", { class: "note-bad" }, "Not included (– in its line): " + bad.join(" · ")) : null,
          dosClean(g, ui),
          table(lcols, lacRows(g, data, ui), fmt, "Company", "lac", ui.gTitle),
          lacFix(g, data, ui),
          h("div", { class: "s cm-note noprint" }, "Each company's " + (ui.cLoanName || "Loan A/C") + " in its own books vs the loan balances of its customers (a branch: its share). At the year's opening: the Loan A/C's opening balance (Entries > Opening balances) vs the customers' balances the day before the year starts. On the as-on date: the Loan A/C's balance vs the customers' balances. They should be equal. Open a line (Enter / a second click) for the dates where they part.")]; }
      else if (cash) body = [bad.length ? h("div", { class: "note-bad" }, "Not included (– in its line): " + bad.join(" · ")) : null,
        table(cols, rows, fmt, first, "cash", ui.gTitle),
        h("div", { class: "s cm-note noprint" }, "Cash இருப்பு = the Cash account's balance at the end of " + fmtD(ui.cAsof) + " in each company's own books, the same as its Day book Closing Balance. வரவு = cash in hand; பற்று (red) = below zero, more paid out than held. Enter / a second click on a company = its last 3 months, date by date.")];
      else if (dos) body = [bad.length ? h("div", { class: "note-bad" }, "Not included: " + bad.join(" · ")) : null, tbDos(g, data, ui, F),
        h("div", { class: "s cm-note noprint" }, "Each A/C head with a line for every company that has a balance in it: " + g.commonName + " (Common) first, its own books; then the branches. Totals per company at the end.")];
      else body = [bad.length ? h("div", { class: "note-bad" }, "Not included (– in its column): " + bad.join(" · ")) : null,
        table(cols, rows, fmt, first, ui.sub + (ui.cMode || "") + (ui.lsList || "") + (ui.lcBy || "") + (ui.lgBy || ""), ui.gTitle),
        h("div", { class: "s cm-note noprint" }, "Branches total = the branches added up. " + g.commonName + " (Common) = its own books, shown for checking"
          + (isLoan ? "; a branch's loan figures are its share" + (ui.sub === "ln" ? "; the counts in Branches total are different loans (a loan shared by two branches counts once)." : "; a loan shared by branches is one row.") : ": they need not equal the total, as a branch may have entries of its own."))];
      if (!okIds(g, data).length) body = h("div", { class: "err" }, "No branch figures: " + bad.join(" · "));
    }
    return { ctr, body, period, title: "Common · " + title, unit: !isLoan && unitNote() ? unitNote() : "", name: g.commonName + " and its branches" };
  }

  return { group, view };
}
