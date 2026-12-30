// THE DUES / RECEIPTS POP-UP OF ONE LOAN (popup.js standard, as on the Collections screen's F3 / F4), as on a date.
// Shared by Loan reports (Loan status: Due / Pending / Paid / Balance cells) and the Dues list (owner: "Loan ledger /
// Loan dues status popup link for each loan"). kind "dues" = each due with paid / paid on / late; "recs" = the receipts.
// r needs loan_id, customer, loan_date, loan_amount, frequency, every_days; one rpt_loan_detail call per opening.
// LOAN DETAIL / LOAN LEDGER AS POP-UPS (owner: "in the Dues list or Alert list give a link to Loan ledger and Loan details;
// better make it a pop up screen (like in Collection entry)"): kind "detail" = the key figures (loan, interest, documents,
// paid n/N, pending, collected, balance) then Collections and Dues side by side (phone: one under the other); kind
// "ledger" = the DOS LOAN LEDGER: the loan on its date, each receipt, the running balance, the closing balance.
import { popup } from "./popup.js";
import { loanHead } from "./loannote.js";               // 182 the standard loan details line (one place)
import { loadGroups, groupTag, npaDaysOf } from "./loangroups.js";   // 182 the loan's group A1 … C2 (as Loan health)
import { nfLoan, odW } from "./display.js";
import { weekStartOf } from "./datebox.js";
const MODE_TXT = { CASH: "Col Ac", RTGS: "RTGS", CHEQUE: "Bank", GPAY: "GPay", RELOAN: "ReLoan" };
const modeName = m => MODE_TXT[m] || m || "";
const N = v => Number(v) || 0;
const P = s => Date.parse(s + "T00:00:00Z");
const days = (a, b) => Math.round((P(b) - P(a)) / 86400000);
const fD = s => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "");
const fDs = s => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(2, 4) : "");
const fDm = s => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) : "");
const sum = (rows, k) => rows.reduce((a, r) => a + N(r[k]), 0);
// 📄 LOAN BUTTON (owner, 28/12/2026: "I like this icon; I need Loan details instead of Ledger; in all Loan reports and pop-ups
// add this icon and give a link to the loan details"): the small "📄 Loan" button next to a customer's name, opening the
// Loan detail pop-up. Not printed, not in Excel (noprint); the click does not reach the row (no drill, no row cursor).
// THE LOOK IS THE OWNER'S CHOICE (Developer settings, migration 175; layout keys licon / lword, one for all workspaces)
export const LOAN_ICONS = [["doc", "📄", "Page"], ["clip", "📋", "Clipboard"], ["folder", "🗂️", "Folder"], ["find", "🔍", "Magnifier"],
  ["eye", "👁️", "Eye"], ["info", "ℹ️", "Info"], ["open", "↗", "Open arrow"], ["ledger", "📒", "Ledger book"], ["receipt", "🧾", "Receipt"], ["card", "🪪", "Card"]];
let lookOf = () => ({});
export function setLoanBtnLook(get) { lookOf = get; }
export function loanBtnLook(lay) { const L = lay || lookOf() || {}, ic = LOAN_ICONS.find(x => x[0] === L.licon) || LOAN_ICONS[0];
  return { id: ic[0], icon: ic[1], word: L.lword !== "n" }; }
export function loanBtn(h, open, name) {
  const k = loanBtnLook();
  return h("button", { class: "dl-ld noprint" + (k.word ? "" : " dl-ico"), title: "Loan detail" + (name ? " of " + name : ""), "aria-label": "Loan detail",
    onclick: e => { e.stopPropagation(); e.preventDefault(); open(); } }, h("span", { "aria-hidden": "true" }, k.icon), k.word ? " Loan" : null);
}
const typeOf = r => r.frequency === "MONTHLY" ? "Monthly" : ({ 1: "Daily", 7: "Weekly", 14: "Every 2 weeks", 15: "15 days", 10: "10 days" }[r.every_days] || "Every " + r.every_days + " days");
// 182 THE DUES OF A LOAN, THE SAME EVERYWHERE (owner: "Always Loan Details - in several places we are showing dues list -
// dues from as on date - put one colour line. Coloured numbers to show Past week / This week. Always show full dues. Make
// it general"): every due is listed (all of them); a coloured line sits under the last due on or before the as-on date;
// the due number is coloured: green = paid, red = past due (before the as-on's week, not paid), blue = this week (not
// paid), plain = still to come. dueMarks(ds, ason) -> { row(x): the row class, no(h, x): the number cell }
// THE STANDARD "📄 LOAN DETAILS ›" LINK (owner, 30/12/2026, phone review: "A standard where ever we are showing list with
// customer details (there should be a link to show Loan Details with back option - No Pop up)"): one button, the same
// words everywhere; it opens the Loan detail (on a phone full screen with ‹ Back, app.js phoneFull); the click does not
// reach the row / card under it. r needs loan_id (customer, loan_date … help the first line until the loan is read).
export function ldLink(h, env, r, ason, companyId) {
  return h("button", { class: "mini ld-link noprint", type: "button", title: "Loan details of " + (r.customer || "this loan"),
    onclick: e => { e.stopPropagation(); e.preventDefault(); loanPop(env, "detail", r, ason, companyId); } }, "\uD83D\uDCC4 Loan details \u203A");
}
export function dueMarks(ds, ason) {
  const wS = weekStartOf(ason), wE = (() => { const d = new Date(wS + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 6); return d.toISOString().slice(0, 10); })();
  const ok = x => N(x.paid) + N(x.short) >= N(x.amount);
  const firstAfter = (ds || []).filter(x => x.due_date > ason).reduce((m, x) => m == null || x.due_no < m ? x.due_no : m, null);
  const kind = x => ok(x) ? "paid" : x.due_date < wS ? "past" : x.due_date <= wE ? "cur" : "next";
  const TIP = { paid: "Paid", past: "Past due: before this week (" + fD(wS) + "), not paid", cur: "This week (" + fD(wS) + " – " + fD(wE) + "), not paid", next: "Still to come" };
  return {
    wS, wE,
    row: x => (x.due_no === firstAfter ? "dm-cut" : "") + (ds.length && firstAfter == null && x.due_no === Math.max(...ds.map(y => y.due_no)) ? " dm-end" : ""),
    no: (h, x) => h("span", { class: "dm-no dm-" + kind(x), title: TIP[kind(x)] }, String(x.due_no)),
    asOnTip: "The line = as on " + fD(ason) + " (dues above it fall on or before that date)"
  };
}
// the small key beside a dues heading
export function dmLegend(h, ason) {
  return h("span", { class: "dm-leg" }, h("span", { class: "dm-no dm-past" }, "n"), " past due ", h("span", { class: "dm-no dm-cur" }, "n"), " this week ",
    h("span", { class: "dm-line" }), " as on " + fD(ason).slice(0, 5));
}
export function loanPop(env, kind, r, ason, companyId) {
  const { h, sb, niceError } = env;
  const back = document.activeElement;
  let el = null, gone = false;
  const close = () => { gone = true; if (el) el.remove(); if (back && back.isConnected) back.focus({ preventScroll: true }); };
  const F = n => nfLoan(N(n)), sd = x => fDs(x);
  let sub = "Loan Date: " + fD(r.loan_date) + " · " + F(r.loan_amount) + " · " + typeOf(r) + " · as on " + fD(ason);
  let title = ({ dues: "Dues", detail: "Loan detail", ledger: "Loan ledger" }[kind] || "Receipts") + " · " + (r.customer || "…");
  const show = o => { if (gone) return; const n = popup(h, { title, sub, onClose: close, wide: kind === "detail" || kind === "ledger", ...o }); if (el) el.replaceWith(n); else document.body.append(n); el = n;
    const x = n.querySelector(".cp-hd button"); if (x) x.focus({ preventScroll: true }); };
  const tbl = (cols, rows, foot) => h("table", { class: "cp-t" }, h("thead", {}, h("tr", {}, cols.map(c => h("th", { class: c.n ? "n" : null, title: c.tip || null }, c.t)))),
    h("tbody", {}, rows.map(x => h("tr", { class: x.cls || null }, x.cells.map((v, i) => h("td", { class: cols[i].n ? "n" : null }, v == null ? "" : v))))),
    foot && h("tfoot", {}, h("tr", {}, foot.map((v, i) => h("td", { class: cols[i].n ? "n" : null }, v)))));
  const chipLine = cs => h("div", { class: "cp-chips" }, cs.filter(Boolean).map(([l, v, c]) => h("span", { class: c || null }, l + " ", h("b", {}, v))));
  const okDue = x => N(x.paid) + N(x.short) >= N(x.amount);
  // CURRENT / PAST DUE (owner, 28/12/2026: "in the Loan ledger pop-up give some indication like current / past due"): an
  // unpaid due in the as-on date's week (the company's week start) = "This week"; before that week = "Past due"
  const wS = weekStartOf(ason), wE = (() => { const d = new Date(wS + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 6); return d.toISOString().slice(0, 10); })();
  // 182 no "Past due" / "This week" words any more (owner: "No need for label"): the coloured due number says it (dueMarks)
  const tag = () => null;
  const rowCls0 = x => okDue(x) ? "done" : x.due_date < wS ? "late lp-pastrow" : x.due_date <= wE ? "lp-currow" + (x.due_date <= ason ? " late" : "") : "";
  let DM = null;      // the dues marks (dueMarks), made once the dues are read
  const rowCls = x => rowCls0(x) + (DM ? " " + DM.row(x) : "");
  const noCell = x => DM ? DM.no(h, x) : x.due_no;
  // USER-FRIENDLY LOAN DETAIL (owner, 30/12/2026: "Check the Loan Health screen drill down to loan details. Check that in
  // details accommodate all - user friendly" -> "Build it"): the customer line (📞 phone to call, line, area) and the group
  // with its reason in plain words in the heading (never repeating the tag's own words: owner "1 due behind is repeating"); ONE figure line (no repeats); the schedule line; actions (📞 Call ·
  // 📒 Ledger); Dues and Collections side by side (phone: one under the other); Collections = date, amount, mode (the
  // posting date only when it differs). Interest / documents / paid out stay hidden on the Agent screen (agsens).
  function detailBody(d, P0) {
    const L = d.loan || {}, ds = d.dues || [], cs = [...(d.collections || [])].sort((a, b) => (a.coll_date || "").localeCompare(b.coll_date || "") || N(a.line_no) - N(b.line_no)), col = sum(cs, "amount"), amt = N(L.loan_amount || r.loan_amount), bal = amt - col;
    const od = ds.filter(x => x.due_date <= ason && !okDue(x)), odAmt = od.reduce((a, x) => a + N(x.amount) - N(x.paid) - N(x.short), 0);
    const last = cs[cs.length - 1], out = amt - N(L.interest) - N(L.documents);
    const st = x => okDue(x) ? h("span", { class: "cp-ok" }, "✓ " + fDm(x.paid_on) + (x.paid_on && days(x.due_date, x.paid_on) > 0 ? " +" + days(x.due_date, x.paid_on) + "d" : ""))
      : [tag(x), x.due_date < wS ? h("span", { class: "neg" }, (N(x.paid) ? "Part · " : "") + days(x.due_date, ason) + "d late") : x.due_date <= wE ? (N(x.paid) ? h("span", { class: "s" }, "Part") : null) : h("span", { class: "s" }, N(x.paid) ? "Part" : "–")];
    const due1 = ds.length ? N(ds[0].amount) : 0, same = ds.every(x => N(x.amount) === due1);
    const first = ds.length ? ds[0].due_date : null, lastDue = ds.length ? ds[ds.length - 1].due_date : null;
    const sched = h("div", { class: "ld-sched" }, "Given " + fD(L.loan_date || r.loan_date) + (L.eff_date && L.eff_date !== L.loan_date ? " (money paid " + fD(L.eff_date) + ")" : "") + " · " +
      ds.length + " dues" + (same && due1 ? " × " + F(due1) : "") + " · " + typeOf(L.frequency ? L : r).toLowerCase() + (first ? " · " + fD(first) + " → " + fD(lastDue) + " (closing)" : "") +
      "");   // no Loan no. / old no. (owner, 30/12/2026: "All yellow marked remove")
    const acts = h("div", { class: "ld-acts" },
      null);   // the phone is in the heading's customer line (tap = call)   // no Ledger button (owner, 30/12/2026: "No need for Ledger Button")
    return h("div", {},
      chipLine([["Loan", F(amt)], ["Interest", F(L.interest), "agsens"], N(L.documents) > 0 && ["Documents", F(L.documents), "agsens"], ["Paid out", F(out), "agsens"],
        ["Collected", F(col) + " (" + cs.length + ")"], ["Balance", F(bal), bal > 0 && od.length ? "neg" : bal <= 0 ? "cp-ok" : null],
        odAmt > 0 && [odW(), F(odAmt) + " (" + od.length + (od.length === 1 ? " due)" : " dues)"), "neg"],
        ["Last paid", last ? fDs(last.coll_date) + " · " + (days(last.coll_date, ason) === 0 ? "today" : days(last.coll_date, ason) + " days ago") : "never", last && days(last.coll_date, ason) > 30 && bal > 0 ? "neg" : null]]),
      sched, acts,
      h("div", { class: "cp-two" },   // COLLECTIONS FIRST, THEN DUES (owner, 30/12/2026: "users already fluent with that format")
        h("div", {}, h("div", { class: "cp-h" }, "Collections · " + cs.length), cs.length ? tbl([{ t: "Date" }, { t: "Amount", n: true }, { t: "Mode" }],
          cs.map(x => ({ cells: [[sd(x.coll_date), x.posted_on && x.posted_on !== x.coll_date ? h("span", { class: "s", title: "Posted in the Collections sheet of " + fD(x.posted_on) }, " · posted " + fDm(x.posted_on)) : null],
            F(x.amount), modeName(x.mode) || x.book || ""] })), ["Total", F(col), ""]) : h("div", { class: "s" }, "No receipts yet.")),
        h("div", {}, h("div", { class: "cp-h" }, "Dues · " + ds.length), tbl([{ t: "No" }, { t: "Date" }, { t: "Due", n: true }, { t: "Paid", n: true }, { t: "" }],
          ds.map(x => ({ cls: rowCls(x), cells: [noCell(x), sd(x.due_date), F(x.amount), N(x.paid) ? F(x.paid) : "", st(x)] })),
          ["", "Total", F(sum(ds, "amount")), F(sum(ds, "paid")), ""]))));
  }
  function ledgerBody(d) {
    const L = d.loan || {}, ds = d.dues || [], cs = [...(d.collections || [])].sort((a, b) => (a.coll_date || "").localeCompare(b.coll_date || "") || N(a.line_no) - N(b.line_no));
    const amt = N(L.loan_amount || r.loan_amount), da = ds.length ? N(ds[0].amount) : 0;
    let run = amt;
    // LOAN LEDGER DATES (owner: "a generalized heading (Eff. Date / Posting Date); eff. date is the same as the posting date for
    // old loans"): the loan row = its EFFECTIVE date (the day the money was given; old loans: the loan date) and its posting
    // date = the loan date (the accounts); a receipt = the day collected and the Collections sheet's date
    const ld = L.loan_date || r.loan_date, ed = L.eff_date || ld;
    const rows = [{ cells: [sd(ed), sd(ld), "Loan · " + typeOf(L.frequency ? L : r) + " · " + ds.length + " × " + F(da) + " = " + F(sum(ds, "amount")), F(amt), "", F(run)] }];
    cs.forEach(x => { run -= N(x.amount); rows.push({ cells: [sd(x.coll_date), x.posted_on ? sd(x.posted_on) : "", "Receipt" + (x.line_no == null ? "" : " · Sl." + x.line_no) + (modeName(x.mode) ? " · " + modeName(x.mode) : "") + (x.narration ? " · " + x.narration : ""), "", F(x.amount), F(run)] }); });
    const col = sum(cs, "amount"), last = cs.length ? cs[cs.length - 1].coll_date : null;
    return h("div", {}, chipLine([["Loan", F(amt)], ["Receipts", String(cs.length)], ["Collected", F(col)], ["Closing balance", F(amt - col), amt - col > 0 ? null : "cp-ok"],
        amt - col <= 0 && last && ["Closed on", fD(last)]]),
      tbl([{ t: "Eff. Date", tip: "Loan: the effective date (the day the money was given) · Receipt: the day it was collected" }, { t: "Posting Date", tip: "The date in the accounts: the loan date, or the Collections sheet's date" }, { t: "Description" }, { t: "Loan", n: true }, { t: "Receipt", n: true }, { t: "Balance", n: true }], rows, ["", "", "Total", F(amt), F(col), F(amt - col)]));
  }
  const toDetail = () => h("span", {}, "See the whole loan: ", loanBtn(h, () => { close(); loanPop(env, "detail", r, ason, companyId); }, r.customer));
  show({ body: h("div", { class: "s" }, "Loading..."), wide: kind === "detail" || kind === "ledger" || kind === "recs" });
  Promise.all([sb.rpc("rpt_loan_detail", { p_loan: r.loan_id, p_ason: ason, p_company: companyId }),
    companyId ? loadGroups(sb, companyId, ason).catch(() => null) : null,
    kind === "detail" ? sb.from("loans").select("parties(phone, area)").eq("id", r.loan_id).maybeSingle().then(x => x, () => ({})) : null]).then(([{ data, error }, gm, pr]) => {
    if (error) return show({ body: h("div", { class: "err" }, niceError(error)) });
    const d = data || {};
    d._party = Object.assign({ phone: r.phone || null }, pr && pr.data && pr.data.parties || {});
    if (d.loan && d.loan.customer && d.loan.customer !== r.customer) { r = Object.assign({}, r, { customer: d.loan.customer }); title = title.split(" · ")[0] + " · " + d.loan.customer; }   // a link that knew only the loan (Recent entries)
    DM = dueMarks(d.dues || [], ason);
    // CLOSING DATE (owner: "in Loan details, at the top, add the closing date"): the loan's last due date, and "Closed on"
    // the day its last receipt cleared it (when the balance is nothing)
    { const ds = d.dues || [], cs = d.collections || [], lastDue = ds.length ? ds.reduce((m, x) => x.due_date > m ? x.due_date : m, ds[0].due_date) : null;
      const bal = N((d.loan || {}).loan_amount || r.loan_amount) - sum(cs, "amount"), lastC = cs.reduce((m, x) => x.coll_date > m ? x.coll_date : m, "");
      // 182 the standard loan details (loannote.js loanHead) and the group tag (loangroups.js), the same in every pop-up
      const L = d.loan || {}, okD = x => N(x.paid) + N(x.short) >= N(x.amount);
      const lr = { loan_date: L.loan_date || r.loan_date, last_due: lastDue, frequency: L.frequency || r.frequency, every_days: L.every_days || r.every_days,
        loan_amount: L.loan_amount != null ? L.loan_amount : r.loan_amount, n_dues: ds.length || L.n_dues, paid_dues: ds.filter(okD).length,
        pending_dues: ds.filter(x => x.due_date <= ason && !okD(x)).length, balance: bal, closed_on: bal <= 0 && lastC ? lastC : null };
      sub = h("span", {}, loanHead(h, lr, groupTag(h, gm && gm.get(r.loan_id))), h("span", { class: "lh-as" }, " · as on " + fD(ason)));
      if (kind === "detail") {
        const g = gm && gm.get(r.loan_id), nd = npaDaysOf(), past = lastDue ? days(lastDue, ason) : 0, od = ds.filter(x => x.due_date <= ason && !okD(x));
        const nxt = ds.find(x => x.due_date > ason && !okD(x)), lastC2 = lastC ? days(lastC, ason) : null;
        const why = !g ? (bal <= 0 ? "Paid in full" + (lastC ? " on " + fD(lastC) : "") : "")
          : g.sub === "A0" ? "No due yet · the first due is on " + fD(ds.length ? ds[0].due_date : "")
          : g.sub === "A1" ? "Nothing behind" + (nxt ? " · next due " + fD(nxt.due_date) + " (" + F(nxt.amount) + ")" : "")
          : g.grp === "A" ? (g.sub === "A3" ? od.length + " dues behind · " : "") + "the oldest unpaid since " + fD(od[0].due_date) + " (" + days(od[0].due_date, ason) + " days)"
          : g.grp === "B" ? "Closing date passed " + past + " days ago · becomes NPA in " + Math.max(0, nd - past) + " days"
          : g.marked ? "Marked NPA by hand" : "NPA: closing date passed " + past + " days ago (more than " + nd + ")" + (lastC2 != null ? " · last receipt " + lastC2 + " days ago" : "");
        const P0 = d._party || {}, cust = [L.line_name || r.line_name, P0.area, P0.phone ? h("a", { href: "tel:" + P0.phone, class: "ld-ph", title: "Call " + P0.phone }, "📞 " + P0.phone) : null].filter(Boolean);
        // CLEAN HEADING (owner, 30/12/2026, on the Loan detail: "Remove the high lighted and place customer phone no at the
        // appropriate place (If available). All yellow marked remove"): Line · Area · 📞 phone; the group tag alone (its
        // reason is the tag's tip); no Code, no "as on", no Loan no. / old no., no colour key beside Dues
        sub = h("div", { class: "ld-head" }, cust.length ? h("div", { class: "ld-cust" }, cust.map((x, i) => [i ? " · " : "", x])) : null,
          h("div", { class: "ld-grp", title: why || null }, groupTag(h, g))); } }
    if (kind === "detail" || kind === "ledger") return show({ body: kind === "detail" ? detailBody(d, d._party) : ledgerBody(d) });
    if (kind === "dues") {
      // SMALL SHORT (migration 144): a due short within the Settings tolerance counts as paid (x.short), the short shown
      const ds = d.dues || [], ok = x => N(x.paid) + N(x.short) >= N(x.amount), paidN = ds.filter(ok).length, od = ds.filter(x => x.due_date <= ason && !ok(x));
      const odAmt = od.reduce((a, x) => a + N(x.amount) - N(x.paid), 0), tt = sum(ds, "amount"), pd = sum(ds, "paid");
      const stTxt = x => { if (ok(x)) { const late = x.paid_on ? days(x.due_date, x.paid_on) : 0;
          return [h("span", { class: "cp-ok" }, "✓ " + fDm(x.paid_on)), late > 0 ? h("span", { class: "s" }, " +" + late + "d") : null,
            N(x.short) > 0 ? h("span", { class: "s" }, " · short " + F(x.short)) : null]; }
        if (x.due_date < wS) return [tag(x), h("span", { class: "neg" }, (N(x.paid) ? "Part · " : "") + days(x.due_date, ason) + "d late")];
        if (x.due_date <= wE) return [tag(x), N(x.paid) ? h("span", { class: "s" }, "Part paid") : null];
        return h("span", { class: "s" }, N(x.paid) ? "Part paid" : "–"); };
      show({ chips: [["Paid", paidN + "/" + ds.length], odAmt > 0 && [odW(), F(odAmt) + " (" + od.length + ")", "neg"], ["Balance", F(tt - pd)], sum(ds, "short") > 0 && ["Short", F(sum(ds, "short"))]],
        cols: [{ t: "No" }, { t: "Date" }, { t: "Due", n: true }, { t: "Paid", n: true }, { t: "" }],
        rows: ds.map(x => ({ cls: rowCls(x), cells: [noCell(x), sd(x.due_date), F(x.amount), N(x.paid) ? F(x.paid) : "", stTxt(x)] })),
        foot: ["", "Total", F(tt), F(pd), ""], empty: "No dues.", note: h("span", {}, dmLegend(h, ason), " · ", toDetail()) });
    } else {
      const cs = d.collections || [], tt = sum(cs, "amount");
      show({ chips: [["Receipts", String(cs.length)], ["Collected", F(tt)], ["Balance", F(N(r.loan_amount) - tt)]],
        cols: [{ t: "Collected Dt" }, { t: "Posting Date" }, { t: "Sl.No", cls: "cp-sl" }, { t: "Amount", n: true }, { t: "Mode" }, { t: "Narration" }], wide: true,
        rows: cs.map(x => ({ cells: [sd(x.coll_date), x.posted_on ? sd(x.posted_on) : "", x.line_no == null ? "" : String(x.line_no), F(x.amount), modeName(x.mode) || x.book || "", x.narration || ""] })),
        foot: [cs.length + (cs.length === 1 ? " receipt" : " receipts"), "", "", F(tt), "", ""], empty: "No receipts yet.", note: toDetail() });
    }
  });
}
