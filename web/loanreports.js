// Loan reports (Work > Loan reports; migration 048). Built from the old DOS reports (Loan Status, Loan Balance Only,
// Loan Dues Status, Collections report / summary, Weekly Due report, Closed Loans) plus new ones:
//   Loan status     every loan as on a date, under its Line: dues till then, paid, pending, balance (Full / Balance only)
//   Line balances   one line per Line (collection route): loans, given, collected, balance, overdue
//   Forecast        what is still to come in, week by week or month by month (first row: already overdue)
//   Overdue (NPL)   ageing of the oldest unpaid due: 1-30, 31-60, 61-90, 91-180, 181-365, over a year; NPL after N days
//   Loan detail     one loan: each due with paid / still to pay / paid on / days late, and its collections
//   Collections     the receipts of a period by date, line or customer, with Cash / bank totals
//   Closed loans    loans fully collected, when, and how early or late against the last due
// Dues are paid OLDEST FIRST from what was collected (as on the Collections screen). Read only, every role.
import { dateBox } from "./datebox.js";
import { pmText, paText, loanRates } from "./rate.js";
import { nf, nfu, unitNote } from "./display.js";   // figures: Settings > Figures
export function makeLoanReportsPage(env) {
  const { h, sb, state, render, niceError, picker } = env;
  const TABS = [["status", "Loan status"], ["lines", "Line balances"], ["forecast", "Forecast"], ["npl", "Overdue (NPL)"], ["detail", "Loan detail"], ["coll", "Collections"], ["closed", "Closed loans"]];
  const pad = n => String(n).padStart(2, "0");
  const isoOf = d => d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate());
  const P = s => { const [y, m, d] = String(s).split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const todayISO = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  const addDays = (s, n) => { const d = P(s); d.setUTCDate(d.getUTCDate() + n); return isoOf(d); };
  const addMonths = (s, n) => { const d = P(s); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); return isoOf(d); };
  const days = (a, b) => Math.round((P(b) - P(a)) / 86400000);       // b - a
  const fD = s => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "");
  const fDs = s => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(2, 4) : "");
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
  const typeOf = r => r.frequency === "MONTHLY" ? "Monthly" : ({ 1: "Daily", 7: "Weekly", 14: "14 days", 15: "15 days", 10: "10 days" }[r.every_days] || "Every " + r.every_days + " days");
  const cust = r => r.customer + (r.party_code ? " (" + r.party_code + ")" : "");
  const NOLINE = "(no line)";
  // NO LOAN NUMBERS on screen (owner: the old DOS program never showed one); a loan is its customer + loan date. A search still finds the number.
  const lineOf = r => r.line_name || NOLINE;

  // ---------- table ----------
  // cols: [{ t, v(row), num, ph: false = hidden on a phone, cls }]; rows: data rows (row._k: 'grp' heading / 'tot' total; row._go: tap)
  function table(cols, rows, foot, cls) {
    const cs = cols.filter(c => c.ph !== false || !phone());
    const td = (c, r) => h("td", { class: (c.num ? "n " : "") + (c.cls ? (typeof c.cls === "function" ? c.cls(r) || "" : c.cls) : "") }, c.v(r));
    const tr = r => r._k === "grp" ? h("tr", { class: "grp" }, h("td", { colspan: cs.length }, r.text))
      : h("tr", { class: (r._k || "") + (r._go ? " go" : "") + (r._cls ? " " + r._cls : ""), onclick: r._go || null, role: r._go ? "button" : null, tabindex: r._go ? "0" : null,
          onkeydown: r._go ? e => { if (e.key === "Enter") r._go(); } : null }, cs.map(c => td(c, r)));
    return h("div", { class: "lr-wrap " + (cls || "") }, h("table", { class: "lr-t" },
      h("thead", {}, h("tr", {}, cs.map(c => h("th", { class: c.num ? "n" : "" }, c.t)))),
      h("tbody", {}, rows.map(tr)),
      foot && foot.length ? h("tfoot", {}, foot.map(r => h("tr", { class: "tot" }, cs.map(c => td(c, r))))) : null));
  }
  const sum = (rows, k) => rows.reduce((a, r) => a + N(typeof k === "function" ? k(r) : r[k]), 0);

  // ---------- page ----------
  function page() {
    const co = state.company;
    const ui = (state.ui.loanrep ||= { tab: "status" });
    if (ui.coId !== co.id) Object.assign(ui, { coId: co.id, ason: todayISO(), line: "", q: "", cond: "all", condN: "", fmt: "full", show: "run",
      fto: addMonths(todayISO().slice(0, 8) + "01", 3), step: "week", open: new Set(), npl: 90, bucket: null,
      cfrom: todayISO().slice(0, 8) + "01", cto: todayISO(), cby: "date", loan: null, back: null, key: "", data: {}, err: "" });
    const set = (k, v) => { ui[k] = v; render(); };
    const go = (tab, extra) => { ui.back = { tab: ui.tab, y: scroller().scrollTop, label: TABS.find(t => t[0] === ui.tab)[1] }; Object.assign(ui, extra || {}, { tab }); render(); scroller().scrollTop = 0; };
    const openLoan = id => go("detail", { loan: id });

    // what to fetch (each kind cached by its parameters)
    const need = [];
    const statusTabs = ["status", "lines", "npl", "closed", "detail"];
    if (statusTabs.includes(ui.tab)) need.push(["st", "rpt_loan_status", { p_company: co.id, p_ason: ui.ason }]);
    if (ui.tab === "forecast") need.push(["fc", "rpt_loan_forecast", { p_company: co.id, p_ason: ui.ason, p_to: ui.fto < ui.ason ? ui.ason : ui.fto, p_step: ui.step }]);
    if (ui.tab === "forecast" && ui.fcList) { const [f, t] = fcRange(ui, ui.fcList.p); need.push(["fl", "rpt_loan_due_list", { p_company: co.id, p_ason: ui.ason, p_from: f, p_to: t }]); }
    if (ui.tab === "detail" && ui.loan) need.push(["dt", "rpt_loan_detail", { p_loan: ui.loan, p_ason: ui.ason }]);
    // Loan status (Full): each loan's dues and collections for the Rate given / Rate now columns (migration 055)
    if (ui.tab === "status" && (ui.fmt === "full" || ui.cond === "low")) need.push(["rf", "rpt_loan_flows", { p_company: co.id, p_ason: ui.ason }]);
    if (ui.tab === "coll") need.push(["cl", "rpt_collections", { p_company: co.id, p_from: ui.cfrom, p_to: ui.cto < ui.cfrom ? ui.cfrom : ui.cto }]);
    let loading = false;
    for (const [k, fn, args] of need) {
      const key = fn + JSON.stringify(args), d = ui.data[k];
      if (d && d.key === key) { if (d.loading) loading = true; continue; }
      ui.data[k] = { key, loading: true }; loading = true; ui.err = "";
      sb.rpc(fn, args).then(({ data, error }) => { if (ui.data[k].key !== key) return; ui.data[k] = { key, rows: data }; if (error) ui.err = niceError(error);
        if (state.view === "loanrep") render(); });
    }
    const st = ui.data.st && ui.data.st.rows || [];

    // controls
    const ctl = [];
    const lab = (t, el) => h("div", { class: "lr-f" }, h("label", {}, t), el);
    const sel = (val, opts, on) => { const s = h("select", { onchange: e => on(e.target.value) }, opts.map(([v, t]) => h("option", { value: v }, t))); s.value = val; return s; };
    const lines = [...new Set(st.map(lineOf))].sort((a, b) => (a === NOLINE) - (b === NOLINE) || a.localeCompare(b));
    const lineSel = () => lab("Line", sel(ui.line, [["", "All lines"], ...lines.map(l => [l, l])], v => set("line", v)));
    if (ui.tab !== "coll") ctl.push(lab("As on", dateBox(h, { key: "lr-ason", value: ui.ason, onChange: v => set("ason", v) })));
    if (ui.tab === "status") {
      ctl.push(lineSel(), lab("Loans", sel(ui.show, [["run", "Running"], ["all", "All"]], v => set("show", v))),
        lab("Condition", sel(ui.cond, [["all", "All"], ["od", "Overdue days ≥"], ["dues", "Pending dues ≥"], ["amt", "Pending ₹ ≥"], ["over", "Days after last due ≥"], ["low", "Rate now below given"]], v => set("cond", v))),
        ui.cond !== "all" && ui.cond !== "low" && lab("Value", h("input", { class: "lr-n", inputmode: "numeric", value: ui.condN, oninput: e => { ui.condN = e.target.value.replace(/[^0-9]/g, ""); clearTimeout(ui.t); ui.t = setTimeout(render, 350); } })),
        lab("Format", sel(ui.fmt, [["full", "Full"], ["bal", "Balance only"]], v => set("fmt", v))));
    }
    if (ui.tab === "forecast") ctl.push(lab("Up to", dateBox(h, { key: "lr-fto", value: ui.fto, onChange: v => set("fto", v) })),
      lab("By", sel(ui.step, [["week", "Week"], ["month", "Month"]], v => set("step", v))), lineSel());
    if (ui.tab === "npl") ctl.push(lineSel(), lab("NPL after", sel(String(ui.npl), [["30", "30 days"], ["60", "60 days"], ["90", "90 days"], ["180", "180 days"]], v => set("npl", Number(v)))));
    if (ui.tab === "coll") ctl.push(lab("From", dateBox(h, { key: "lr-cf", value: ui.cfrom, onChange: v => set("cfrom", v) })),
      lab("To", dateBox(h, { key: "lr-ct", value: ui.cto, onChange: v => set("cto", v) })),
      lab("Group by", sel(ui.cby, [["date", "Date"], ["line", "Line"], ["cust", "Customer"]], v => set("cby", v))), lineSel());
    if (ui.tab === "closed") ctl.push(lineSel());
    if (ui.tab === "detail") {
      const items = st.map(r => ({ id: r.loan_id, name: r.customer + " · " + fD(r.loan_date), code: r.party_code || "", find: [r.loan_no, r.old_no].filter(Boolean).join(" "), sub: M(r.loan_amount) + (N(r.balance) > 0 ? " · bal " + M(r.balance) : " · closed") + " · " + lineOf(r) }));
      ctl.push(h("div", { class: "lr-f grow", style: "min-width:220px" }, h("label", {}, "Loan"),
        picker.pickerField({ items, value: ui.loan || "", placeholder: st.length ? "Choose the customer / loan..." : "Loading...", title: "Choose the loan", disabled: !st.length, onPick: id => { ui.back = null; set("loan", id || null); } })));
    }
    if (["status", "npl", "closed", "coll"].includes(ui.tab)) ctl.push(h("div", { class: "lr-f" }, h("label", {}, "Search"),
      h("input", { class: "lr-q", value: ui.q, placeholder: "Customer, ID", "data-k": "lr-q", oninput: e => { ui.q = e.target.value; clearTimeout(ui.t); ui.t = setTimeout(render, 300); } })));

    const qOk = r => { const w = ui.q.trim().toLowerCase().split(/\s+/).filter(Boolean); if (!w.length) return true;
      const t = (r.customer + " " + (r.party_code || "") + " " + r.loan_no + " " + (r.old_no || "") + " " + lineOf(r)).toLowerCase(); return w.every(x => t.includes(x)); };
    const lnOk = r => !ui.line || lineOf(r) === ui.line;

    let body;
    U = ["status", "lines", "npl"].includes(ui.tab) || (ui.tab === "forecast" && !ui.fcList);
    const wait = (k) => !ui.data[k] || ui.data[k].loading;
    if (ui.err) body = h("div", { class: "err" }, ui.err);
    else if (ui.tab === "status") body = wait("st") ? loadingEl() : statusView(ui, st.filter(r => lnOk(r) && qOk(r)), openLoan, ratesOf(ui));
    else if (ui.tab === "lines") body = wait("st") ? loadingEl() : linesView(ui, st, l => go("status", { line: l, show: "run", cond: "all" }));
    else if (ui.tab === "forecast" && ui.fcList) body = wait("fl") ? loadingEl() : dueListView(ui, (ui.data.fl.rows || []).filter(r => lnOk(r) && (ui.fcList.line == null || lineOf(r) === ui.fcList.line)), openLoan);
    else if (ui.tab === "forecast") body = wait("fc") ? loadingEl() : forecastView(ui, (ui.data.fc.rows || []).filter(r => lnOk(r)));
    else if (ui.tab === "npl") body = wait("st") ? loadingEl() : nplView(ui, st.filter(r => lnOk(r) && qOk(r)), openLoan);
    else if (ui.tab === "detail") body = !ui.loan ? h("div", { class: "card s" }, "Choose a loan to see its dues, what was paid and when.") : wait("dt") ? loadingEl() : detailView(ui, ui.data.dt.rows);
    else if (ui.tab === "coll") body = wait("cl") ? loadingEl() : collView(ui, (ui.data.cl.rows || []).filter(r => lnOk(r) && qOk(r)), openLoan);
    else body = wait("st") ? loadingEl() : closedView(ui, st.filter(r => lnOk(r) && qOk(r)), openLoan);

    const tabName = TABS.find(t => t[0] === ui.tab)[1];
    const listOf = ui.tab === "forecast" && ui.fcList ? " · Collection list " + fcLabel(ui, ui.fcList.p) + (ui.fcList.line != null ? " · " + ui.fcList.line : "") : "";
    const period = ui.tab === "coll" ? fD(ui.cfrom) + (ui.cto !== ui.cfrom ? " to " + fD(ui.cto) : "") : ui.tab === "forecast" ? fD(ui.ason) + " to " + fD(ui.fto) : "as on " + fD(ui.ason);
    return h("div", { class: "lr" },
      h("div", { class: "row noprint rp-top" }, h("h2", {}, "Loan reports - " + co.code),
        h("div", { class: "rp-tabs" }, TABS.map(([k, t]) => h("button", { class: "seg" + (ui.tab === k ? " on" : ""), onclick: () => { ui.back = null; ui.bucket = null; ui.fcList = null; set("tab", k); } }, t)))),
      h("div", { class: "card noprint rp-ctl" }, h("div", { class: "row lr-ctl" }, ctl, h("span", { class: "grow" }), h("button", { class: "mini rp-print", onclick: () => window.print() }, "Print"))),
      ui.back && h("button", { class: "mini noprint back-btn", onclick: () => { const b = ui.back; ui.back = null; ui.tab = b.tab; render(); scroller().scrollTop = b.y; } }, "‹ Back to " + ui.back.label),
      h("div", { class: "rep-title" }, h("b", {}, co.name), h("span", {}, tabName + listOf + (ui.line && ui.tab !== "detail" ? " · " + ui.line : "") + " · " + period + (U && unitNote() ? " · " + unitNote() : ""))),
      body);
  }
  const loadingEl = () => h("div", { class: "card s" }, "Loading...");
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
      f.rates.set(x.loan_id, loanRates(net, L.loan_date, (x.dues || []).map(([d, a, p]) => ({ date: d, amt: N(a), left: N(a) - N(p) })),
        (x.colls || []).map(([d, a]) => ({ date: d, amt: N(a) })), ui.ason)); }
    return f.rates;
  }
  // ---------- Loan status (DOS LOANS STATUS REPORT / Loan Balance Only) ----------
  function statusView(ui, all, openLoan, rates) {
    const rt = r => (r._k ? null : rates ? rates.get(r.loan_id) || {} : undefined);   // undefined = still loading
    const rtTip = (r, k) => { const x = rt(r); return x && x[k] != null ? paText(x[k]) : ""; };
    const n = N(ui.condN);
    const od = r => (r.oldest_unpaid ? days(r.oldest_unpaid, ui.ason) : 0);
    const over = r => (r.last_due && N(r.balance) > 0 ? Math.max(0, days(r.last_due, ui.ason)) : 0);
    const ok = r => (ui.show === "all" || N(r.balance) > 0) && (ui.cond === "all" || (!n && ui.cond !== "low") ||
      (ui.cond === "low" ? !!(rt(r) && rt(r).low) : ui.cond === "over" ? over(r) >= n : ui.cond === "dues" ? r.pending_dues >= n : ui.cond === "amt" ? N(r.pending) >= n : od(r) >= n));
    const rows = all.filter(ok);
    if (!rows.length) return empty("No loans to show.");
    const full = ui.fmt === "full";
    const cols = full ? [
      { t: "#", v: r => r._i, ph: false }, { t: "Customer", v: r => cust(r), cls: "nm" },
      { t: "Type", v: r => r._k ? "" : typeOf(r), ph: false }, { t: "Date", v: r => fDs(r.loan_date), ph: false }, { t: "Loan", num: true, v: r => M(r.loan_amount) },
      { t: "Due till now", num: true, v: r => r._k === "tot" ? Mz(r.to_pay) : r.dues_now ? r.dues_now + " · " + M(r.to_pay) : "", ph: false },
      { t: "Paid", num: true, v: r => r._k === "tot" ? Mz(r.collected) : N(r.collected) ? (r.paid_dues ? r.paid_dues + " · " : "") + M(r.collected) : "", ph: false },
      { t: "Pending", num: true, v: r => r._k === "tot" ? Mz(r.pending) : r.pending_dues ? r.pending_dues + " · " + M(r.pending) : "", cls: r => N(r.pending) > 0 ? "bad" : "" },
      { t: "Balance", num: true, v: r => Mz(r.balance) },
      { t: "Last due", v: r => r._k ? "" : [fDs(r.last_due), over(r) ? h("div", { class: "lr-sub" }, over(r) + "d over") : null], ph: false, cls: r => over(r) ? "bad" : "" },
      // effective interest % per month (owner): as agreed, and by the real collections (red when below the agreed rate)
      { t: "Rate % PM", num: true, ph: false, v: r => { const x = rt(r); if (r._k) return ""; if (x === undefined) return "…";
          return h("span", { class: "lr-rate", title: "Rate given " + pct2(x.given) + " a month (" + rtTip(r, "given") + ") · rate " + (N(r.balance) > 0 ? "now " : "earned ") + pct2(x.now) + " a month (" + rtTip(r, "now") + ")" },
            num2(x.given), h("span", { class: "s" }, " → "), h("span", { class: x.low ? "bad" : "" }, num2(x.now))); } }]
      : [{ t: "#", v: r => r._i }, { t: "Customer", v: r => cust(r), cls: "nm" }, { t: "Date", v: r => fDs(r.loan_date) },
        { t: "Loan", num: true, v: r => M(r.loan_amount) }, { t: "Balance", num: true, v: r => Mz(r.balance) }, { t: "Last due", v: r => fDs(r.last_due), ph: false }];
    const tot = (rs, label) => ({ _k: "tot", _i: "", customer: label, loan_no: "", loan_amount: sum(rs, "loan_amount"), to_pay: sum(rs, "to_pay"), collected: sum(rs, "collected"), pending: sum(rs, "pending"), balance: sum(rs, "balance") });
    const out = []; let i = 0;
    for (const l of [...new Set(rows.map(lineOf))]) {
      const rs = rows.filter(r => lineOf(r) === l);
      out.push({ _k: "grp", text: l + " · " + rs.length + (rs.length === 1 ? " loan" : " loans") });
      rs.forEach(r => out.push(Object.assign({}, r, { _i: ++i, _go: () => openLoan(r.loan_id) })));
      if (rs.length > 1 || ui.line === "") out.push(Object.assign(tot(rs, "Line total"), { party_code: "" }));
    }
    const g = tot(rows, "Grand total · " + rows.length + " loans");
    return h("div", {}, table(cols, out, [g]), h("div", { class: "s lr-note noprint" }, "Dues are paid oldest first. Pending = dues up to the date not yet paid." + (full ? " Rate PM = effective interest a month: as given (by the agreed dues) → now (by the real collections; red when lower)." : "") + " Tap a loan for its dues."));
  }

  // ---------- Line balances ----------
  function linesView(ui, st, openLine) {
    const run = st.filter(r => N(r.balance) > 0);
    if (!run.length) return empty("No running loans on this date.");
    const ls = [...new Set(run.map(lineOf))].sort((a, b) => (a === NOLINE) - (b === NOLINE) || a.localeCompare(b));
    const rows = ls.map(l => { const rs = run.filter(r => lineOf(r) === l);
      return { line: l, n: rs.length, amt: sum(rs, "loan_amount"), coll: sum(rs, "collected"), bal: sum(rs, "balance"), pend: sum(rs, "pending"), odn: rs.filter(r => N(r.pending) > 0).length,
        _go: () => openLine(l) }; });
    const T = { line: "Total", n: sum(rows, "n"), amt: sum(rows, "amt"), coll: sum(rows, "coll"), bal: sum(rows, "bal"), pend: sum(rows, "pend"), odn: sum(rows, "odn") };
    return h("div", {}, table([
      { t: "Line", v: r => r.line, cls: "nm" }, { t: "Loans", num: true, v: r => r.n }, { t: "Given", num: true, v: r => M(r.amt) },
      { t: "Collected", num: true, v: r => M(r.coll) }, { t: "Balance", num: true, v: r => M(r.bal) },
      { t: "Overdue", num: true, v: r => Mz(r.pend), cls: r => r.pend > 0 ? "bad" : "" }, { t: "Loans overdue", num: true, v: r => r.odn || "", ph: false },
      { t: "Collected %", num: true, v: r => pct(r.coll, r.amt), ph: false }], rows, [T]),
      h("div", { class: "s lr-note noprint" }, "Running loans only (balance left). Tap a line for its loans."));
  }

  // ---------- Forecast (DOS Weekly Due report, by week or month) ----------
  // a forecast period: its label and the due dates it covers ("" = overdue now: every unpaid due up to the as-on date)
  const fcLabel = (ui, p) => !p ? "Overdue now (till " + fDs(ui.ason) + ")" : ui.step === "month" ? mon(p) : dm(p) + " – " + dm(addDays(p, 6)) + " " + addDays(p, 6).slice(0, 4);
  function fcRange(ui, p) {
    if (!p) return [null, ui.ason];
    const end = ui.step === "month" ? addDays(addMonths(p, 1), -1) : addDays(p, 6), to = ui.fto < ui.ason ? ui.ason : ui.fto, next = addDays(ui.ason, 1);
    return [p > next ? p : next, end < to ? end : to];
  }
  function forecastView(ui, fc) {
    if (!fc.length) return empty("Nothing is due in this period.");
    const keys = [...new Set(fc.map(r => r.period || ""))];
    const lbl = p => fcLabel(ui, p);
    // tap a period: its lines (or, with one line, its customers); tap a line: its customers - a collection list to print (owner)
    const list = (p, line) => () => { ui.fcList = { p, line, y: scroller().scrollTop }; render(); scroller().scrollTop = 0; };
    let run = 0; const rows = [];
    for (const p of keys) {
      const rs = fc.filter(r => (r.period || "") === p), amt = sum(rs, "amount"); run += amt;
      const open = ui.open.has(p), many = rs.length > 1;
      rows.push({ p: (many ? (open ? "▾ " : "▸ ") : "") + lbl(p), dues: sum(rs, "dues"), loans: sum(rs, "loans"), amt, run, _cls: p ? "" : "od",
        _go: many ? () => { open ? ui.open.delete(p) : ui.open.add(p); render(); } : list(p, null) });
      if (open) { rs.forEach(r => rows.push({ p: "   " + lineOf(r) + " ›", dues: r.dues, loans: r.loans, amt: r.amount, run: null, _cls: "sub", _go: list(p, lineOf(r)) }));
        rows.push({ p: "   All lines: customer list ›", dues: "", loans: "", amt: null, run: null, _cls: "sub", _go: list(p, null) }); }
    }
    const T = { p: "Total", dues: sum(fc, "dues"), loans: "", amt: sum(fc, "amount"), run: null };
    return h("div", {}, table([
      { t: ui.step === "month" ? "Month" : "Week", v: r => r.p, cls: "nm" }, { t: "Dues", num: true, v: r => r.dues }, { t: "Loans", num: true, v: r => r.loans, ph: false },
      { t: "To come in", num: true, v: r => r.amt == null ? "" : M(r.amt) }, { t: "Running total", num: true, v: r => r.run == null ? "" : M(r.run) }], rows, [T]),
      h("div", { class: "s lr-note noprint" }, "What customers still have to pay on their dues (advance payments already taken off). Tap a period for its lines, a line for its customers (a collection list to print)."));
  }

  // ---------- Forecast > the customers of a period (and line): a collection list to print ----------
  const d6 = s => s ? s.slice(8, 10) + s.slice(5, 7) + s.slice(2, 4) : "";
  // "8, 9, 10, 12" -> "8–10, 12"
  const runs = t => { const n = String(t || "").split(",").map(x => Number(x.trim())).filter(x => x > 0), out = [];
    for (let i = 0; i < n.length; i++) { let j = i; while (j + 1 < n.length && n[j + 1] === n[j] + 1) j++; out.push(j > i + 1 ? n[i] + "–" + n[j] : j === i + 1 ? n[i] + ", " + n[j] : String(n[i])); i = j; }
    return out.join(", "); };
  const rep6 = r => d6(r.loan_date) + " " + (r.frequency === "MONTHLY" ? "MLY" : (r.every_days || 1) + "D");
  function dueListView(ui, rs, openLoan) {
    const back = h("button", { class: "mini noprint back-btn", onclick: () => { const y = ui.fcList.y; ui.fcList = null; render(); scroller().scrollTop = y || 0; } }, "‹ Back to Forecast");
    if (!rs.length) return h("div", {}, back, empty("No customer has a due to pay here."));
    const od = !ui.fcList.p, byLine = ui.fcList.line == null && new Set(rs.map(lineOf)).size > 1;
    const rows = []; let i = 0, cur = null;
    for (const r of rs) {
      if (byLine && lineOf(r) !== cur) { cur = lineOf(r); const lr = rs.filter(x => lineOf(x) === cur); rows.push({ _k: "grp", text: cur + " · " + lr.length + " · " + M(sum(lr, "amount")) }); }
      rows.push(Object.assign({}, r, { _i: ++i, _go: () => openLoan(r.loan_id) }));
    }
    const dates = r => r.first_date === r.last_date ? fDs(r.first_date) : fDs(r.first_date) + " – " + fDs(r.last_date);
    return h("div", {}, back,
      table([{ t: "#", v: r => r._i, ph: false }, { t: "Customer", v: r => cust(r), cls: "nm" },
        { t: "Phone", v: r => r.phone ? h("a", { href: "tel:" + r.phone, onclick: e => e.stopPropagation() }, r.phone) : "" },
        { t: "Loan date", v: r => r.loan_date ? rep6(r) : "", ph: false }, { t: "Due", v: r => r.due_nos ? runs(r.due_nos) + " / " + r.n_dues : "", ph: false }, { t: "Due date", v: r => dates(r), ph: false },
        { t: od ? "Overdue" : "To collect", num: true, v: r => M(r.amount), cls: od ? "bad b" : "b" },
        !od && { t: "Overdue now", num: true, v: r => Mz(r.overdue), cls: "bad", ph: false },
        { t: "Balance", num: true, v: r => M(r.balance) }, { t: "Last paid", v: r => fDs(r.last_coll), ph: false },
        { t: "Collected", v: () => "", cls: "lr-write", ph: false }].filter(Boolean), rows,
        [{ _i: "", customer: rs.length + (rs.length === 1 ? " customer" : " customers"), party_code: "", phone: "", loan_date: "", due_nos: "", n_dues: "", first_date: "", last_date: "",
           amount: sum(rs, "amount"), overdue: sum(rs, "overdue"), balance: sum(rs, "balance"), last_coll: "" }]),
      h("div", { class: "s lr-note noprint" }, "Print gives a list to take out: the Collected column is left empty to write in. Tap a customer for the loan detail."));
  }

  // ---------- Overdue / NPL ageing ----------
  function nplView(ui, st, openLoan) {
    const run = st.filter(r => N(r.balance) > 0);
    if (!run.length) return empty("No running loans on this date.");
    const B = [["0", "Not overdue", 0, 0], ["1", "1 – 30 days", 1, 30], ["2", "31 – 60 days", 31, 60], ["3", "61 – 90 days", 61, 90], ["4", "91 – 180 days", 91, 180], ["5", "181 – 365 days", 181, 365], ["6", "Over 1 year", 366, 1e9]];
    const od = r => (r.oldest_unpaid ? days(r.oldest_unpaid, ui.ason) : 0);
    const bk = r => B.find(b => od(r) >= b[2] && od(r) <= b[3])[0];
    const allBal = sum(run, "balance");
    const sumRows = B.map(([k, t]) => { const rs = run.filter(r => bk(r) === k);
      return { t, k, n: rs.length, pend: sum(rs, "pending"), bal: sum(rs, "balance"), _cls: (ui.bucket === k ? "on " : "") + (k !== "0" && B.find(b => b[0] === k)[2] > ui.npl ? "npl" : ""),
        _go: rs.length ? () => { ui.bucket = ui.bucket === k ? null : k; render(); } : null }; });
    const npl = run.filter(r => od(r) > ui.npl);
    // no group picked: every overdue loan; a group picked (also "Not overdue"): the loans of that group
    const list = run.filter(r => ui.bucket ? bk(r) === ui.bucket : od(r) > 0).sort((a, b) => od(b) - od(a) || (a.customer || "").localeCompare(b.customer || ""));
    return h("div", {},
      h("div", { class: "lr-npl" + (npl.length ? " bad" : "") }, h("b", {}, "NPL (overdue more than " + ui.npl + " days): "),
        npl.length + " loans · balance " + M(sum(npl, "balance")) + " · " + (pct(sum(npl, "balance"), allBal) || "0%") + " of all running balance"),
      table([{ t: "Oldest unpaid due", v: r => r.t, cls: "nm" }, { t: "Loans", num: true, v: r => r.n || "" }, { t: "Overdue", num: true, v: r => Mz(r.pend) },
        { t: "Balance", num: true, v: r => Mz(r.bal) }, { t: "%", num: true, v: r => r.n ? pct(r.bal, allBal) : "" }], sumRows,
        [{ t: "Total", n: run.length, pend: sum(run, "pending"), bal: allBal }], "lr-sum"),
      ui.bucket && h("div", { class: "s lr-note" }, "Showing " + B.find(b => b[0] === ui.bucket)[1] + " · tap it again for all overdue loans."),
      list.length ? table([{ t: "Customer", v: r => cust(r), cls: "nm" }, { t: "Loan date", v: r => fDs(r.loan_date), ph: false }, { t: "Line", v: r => lineOf(r), ph: false },
        { t: "Loan", num: true, v: r => M(r.loan_amount), ph: false }, { t: "Pending", num: true, v: r => N(r.pending) > 0 ? r.pending_dues + " · " + M(r.pending) : "–", cls: r => N(r.pending) > 0 ? "bad" : "" },
        { t: "Balance", num: true, v: r => M(r.balance) }, { t: "Oldest unpaid", v: r => fDs(r.oldest_unpaid), ph: false },
        { t: "Days", num: true, v: r => od(r) || "–", cls: r => od(r) > ui.npl ? "bad b" : "" },
        { t: "Last receipt", v: r => r.last_coll ? fDs(r.last_coll) + " · " + days(r.last_coll, ui.ason) + "d ago" : "none", ph: false }],
        list.map(r => Object.assign({}, r, { _go: () => openLoan(r.loan_id) })))
        : empty(ui.bucket ? "No loans in this group." : "No overdue loans."));
  }

  // ---------- one loan (DOS Loan Dues Status / Loan Ledger) ----------
  function detailView(ui, d) {
    if (!d) return empty("Loan not found.");
    const L = d.loan, ason = ui.ason;
    const dues = d.dues.map(x => { const left = N(x.amount) - N(x.paid), past = x.due_date <= ason;
      let st, cls = "";
      if (left <= 0) { const late = x.paid_on ? days(x.due_date, x.paid_on) : 0; st = "Paid " + fDs(x.paid_on) + (late > 0 ? " · " + late + " days late" : late < 0 ? " · in advance" : " · on time"); cls = late > 0 ? "warnr" : "okr"; }
      else if (past) { st = (N(x.paid) ? "Part paid · " : "Not paid · ") + days(x.due_date, ason) + " days late"; cls = "badr"; }
      else st = N(x.paid) ? "Part paid in advance" : "To pay";
      return Object.assign({}, x, { left, st, _cls: cls }); });
    const now = dues.filter(x => x.due_date <= ason);
    const collected = sum(d.collections, "amount");
    // EFFECTIVE INTEREST (owner): what was paid out on the loan date (loan - interest - documents) against the money back.
    // Given = by the dues as agreed; Now = by the real collections up to the "as on" date, what is still to pay counted on its due
    // date (an overdue amount on the "as on" date), so late payment lowers it; a closed loan shows what it earned.
    const net = N(L.loan_amount) - N(L.interest) - N(L.documents), bal = N(L.loan_amount) - collected;
    const { given, now: actual } = loanRates(net, L.loan_date, dues.map(x => ({ date: x.due_date, amt: N(x.amount), left: x.left })),
      d.collections.map(c => ({ date: c.coll_date, amt: N(c.amount) })), ason);
    const chips = [["Loan", M(L.loan_amount)], ["Due till now", now.length + " · " + M(sum(now, "amount"))], ["Paid", M(collected)],
      ["Pending", M(sum(now, "left"))], ["Balance", M(bal)],
      ["Rate given", pmText(given), "Effective interest as agreed: " + M(net) + " paid out on " + fD(L.loan_date) + " against the dues on their dates" + (given != null ? " (" + paText(given) + ")" : "")],
      [bal > 0 ? "Rate now" : "Rate earned", pmText(actual), (bal > 0 ? "Effective interest by the real collections up to " + fD(ason) + "; what is still to pay is counted on its due date (overdue on " + fD(ason) + ")"
        : "Effective interest the loan really earned, by the dates the money came in") + (actual != null ? " (" + paText(actual) + ")" : ""),
        given != null && actual != null && actual < given - 0.00005 ? "bad" : ""]];
    return h("div", {},
      h("div", { class: "card lr-head" },
        h("div", {}, h("b", {}, cust(L)), h("span", { class: "s" }, " · " + (L.line_name || NOLINE))),
        h("div", { class: "s" }, "Loan of " + fD(L.loan_date) + " · " + typeOf(L) + " · " + L.n_dues + " dues · Interest " + M(L.interest) + " · Documents " + M(L.documents) + (L.narration ? " · " + L.narration : "")),
        h("div", { class: "lr-chips" }, chips.map(([t, v, tip, cls]) => h("span", { class: "lr-chip" + ((t === "Pending" && v !== "0") || cls === "bad" ? " bad" : ""), title: tip || null }, h("small", {}, t), v)))),
      // laptop / tablet: the dues and the real collections SIDE BY SIDE (owner); phone: one under the other
      h("div", { class: "lr-side" }, h("div", {}, h("h3", { class: "lr-h3" }, "Dues"),
      table([{ t: "Due", v: r => r.due_no }, { t: "Date", v: r => fDs(r.due_date) }, { t: "Amount", num: true, v: r => M(r.amount) },
        { t: "Paid", num: true, v: r => Mz(r.paid) }, { t: "Still to pay", num: true, v: r => Mz(r.left) }, { t: "Status", v: r => r.st, cls: "st" }], dues,
        [{ due_no: "", due_date: "", amount: sum(dues, "amount"), paid: sum(dues, "paid"), left: sum(dues, "left"), st: "" }])),
      h("div", {}, h("h3", { class: "lr-h3" }, "Collections"),
      d.collections.length ? table([{ t: "Date", v: r => fDs(r.coll_date) }, { t: "Amount", num: true, v: r => M(r.amount) }, { t: "Paid in", v: r => r.book || "" },
        { t: "Narration", v: r => r.narration || "", ph: false }], d.collections, [{ coll_date: "", amount: collected, book: d.collections.length + " receipts", narration: "" }])
        : empty("No collections up to " + fD(ason) + "."))));
  }

  // ---------- Collections (DOS COLLECTIONS REPORT / Collection Summary) ----------
  function collView(ui, rows, openLoan) {
    if (!rows.length) return empty("No collections in this period.");
    const by = ui.cby, keyOf = r => by === "date" ? r.coll_date : by === "line" ? lineOf(r) : cust(r);
    const keys = [...new Set(rows.map(keyOf))].sort((a, b) => by === "date" ? (a < b ? -1 : 1) : a.localeCompare(b));
    const out = [];
    for (const k of keys) {
      const rs = rows.filter(r => keyOf(r) === k);
      out.push({ _k: "grp", text: (by === "date" ? fD(k) : k) + " · " + rs.length + (rs.length === 1 ? " receipt · " : " receipts · ") + M(sum(rs, "amount")) });
      rs.forEach(r => out.push(Object.assign({}, r, { _go: () => openLoan(r.loan_id) })));
    }
    const books = [...new Set(rows.map(r => r.book || ""))].map(b => [b, sum(rows.filter(r => (r.book || "") === b), "amount")]);
    return h("div", {}, table([
      { t: "Date", v: r => fDs(r.coll_date), ph: by !== "date" ? undefined : false }, { t: "Customer", v: r => r._k ? r.customer : cust(r), cls: "nm" },
      { t: "Line", v: r => r._k ? "" : lineOf(r), ph: false },
      { t: "Paid in", v: r => r.book || "" }, { t: "Amount", num: true, v: r => M(r.amount) }, { t: "Narration", v: r => r.narration || "", ph: false }], out,
      [{ _k: "tot", coll_date: "", customer: rows.length + " receipts", loan_no: "", book: "Total", amount: sum(rows, "amount"), narration: "" }]),
      h("div", { class: "lr-books" }, books.map(([b, a]) => h("span", { class: "lr-chip" }, h("small", {}, b || "?"), M(a)))));
  }

  // ---------- Closed loans (DOS CLOSED LOANS - STATUS REPORT) ----------
  function closedView(ui, st, openLoan) {
    const rows = st.filter(r => N(r.balance) <= 0).sort((a, b) => (b.closed_on || "").localeCompare(a.closed_on || ""));
    if (!rows.length) return empty("No closed loans up to this date.");
    const diff = r => (r.closed_on && r.last_due ? days(r.last_due, r.closed_on) : 0);
    return h("div", {}, table([
      { t: "Customer", v: r => cust(r), cls: "nm" }, { t: "Line", v: r => lineOf(r), ph: false },
      { t: "Date", v: r => fDs(r.loan_date) }, { t: "Loan", num: true, v: r => M(r.loan_amount) }, { t: "Last due", v: r => fDs(r.last_due), ph: false },
      { t: "Closed on", v: r => fDs(r.closed_on) },
      { t: "", v: r => !r.closed_on ? "" : diff(r) > 0 ? diff(r) + " days late" : diff(r) < 0 ? -diff(r) + " days early" : "on time", cls: r => diff(r) > 0 ? "bad" : "ok" },
      { t: "Receipts", num: true, v: r => r.receipts, ph: false }],
      rows.map(r => Object.assign({}, r, { _go: () => openLoan(r.loan_id) })),
      [{ customer: rows.length + " loans", loan_no: "", line_name: " ", loan_date: "", loan_amount: sum(rows, "loan_amount"), last_due: "", closed_on: "", receipts: sum(rows, "receipts") }]));
  }

  page.refresh = () => { const u = state.ui.loanrep; if (u) { u.data = {}; u.err = ""; } };
  return page;
}
