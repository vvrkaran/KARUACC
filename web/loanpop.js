// THE DUES / RECEIPTS POP-UP OF ONE LOAN (popup.js standard, as on the Collections screen's F3 / F4), as on a date.
// Shared by Loan reports (Loan status: Due / Pending / Paid / Balance cells) and the Dues list (owner: "Loan ledger /
// Loan dues status popup link for each loan"). kind "dues" = each due with paid / paid on / late; "recs" = the receipts.
// r needs loan_id, customer, loan_date, loan_amount, frequency, every_days; one rpt_loan_detail call per opening.
import { popup } from "./popup.js";
import { nfLoan, odW } from "./display.js";
const MODE_TXT = { CASH: "Col Ac", RTGS: "RTGS", CHEQUE: "Bank", GPAY: "GPay" };
const modeName = m => MODE_TXT[m] || m || "";
const N = v => Number(v) || 0;
const P = s => Date.parse(s + "T00:00:00Z");
const days = (a, b) => Math.round((P(b) - P(a)) / 86400000);
const fD = s => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "");
const fDs = s => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(2, 4) : "");
const fDm = s => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) : "");
const sum = (rows, k) => rows.reduce((a, r) => a + N(r[k]), 0);
const typeOf = r => r.frequency === "MONTHLY" ? "Monthly" : ({ 1: "Daily", 7: "Weekly", 14: "14 days", 15: "15 days", 10: "10 days" }[r.every_days] || "Every " + r.every_days + " days");
export function loanPop(env, kind, r, ason, companyId) {
  const { h, sb, niceError } = env;
  const back = document.activeElement;
  let el = null, gone = false;
  const close = () => { gone = true; if (el) el.remove(); if (back && back.isConnected) back.focus({ preventScroll: true }); };
  const F = n => nfLoan(N(n)), sd = x => fDs(x);
  const sub = "Loan Date: " + fD(r.loan_date) + " · " + F(r.loan_amount) + " · " + typeOf(r) + " · as on " + fD(ason);
  const title = (kind === "dues" ? "Dues" : "Receipts") + " · " + r.customer;
  const show = o => { if (gone) return; const n = popup(h, { title, sub, onClose: close, ...o }); if (el) el.replaceWith(n); else document.body.append(n); el = n;
    const x = n.querySelector(".cp-hd button"); if (x) x.focus({ preventScroll: true }); };
  show({ body: h("div", { class: "s" }, "Loading...") });
  sb.rpc("rpt_loan_detail", { p_loan: r.loan_id, p_ason: ason, p_company: companyId }).then(({ data, error }) => {
    if (error) return show({ body: h("div", { class: "err" }, niceError(error)) });
    const d = data || {};
    if (kind === "dues") {
      // SMALL SHORT (migration 144): a due short within the Settings tolerance counts as paid (x.short), the short shown
      const ds = d.dues || [], ok = x => N(x.paid) + N(x.short) >= N(x.amount), paidN = ds.filter(ok).length, od = ds.filter(x => x.due_date <= ason && !ok(x));
      const odAmt = od.reduce((a, x) => a + N(x.amount) - N(x.paid), 0), tt = sum(ds, "amount"), pd = sum(ds, "paid");
      const stTxt = x => { if (ok(x)) { const late = x.paid_on ? days(x.due_date, x.paid_on) : 0;
          return [h("span", { class: "cp-ok" }, "✓ " + fDm(x.paid_on)), late > 0 ? h("span", { class: "s" }, " +" + late + "d") : null,
            N(x.short) > 0 ? h("span", { class: "s" }, " · short " + F(x.short)) : null]; }
        if (x.due_date <= ason) return h("span", { class: "neg" }, (N(x.paid) ? "Part · " : "") + days(x.due_date, ason) + "d late");
        return h("span", { class: "s" }, N(x.paid) ? "Part paid" : "–"); };
      show({ chips: [["Paid", paidN + "/" + ds.length], odAmt > 0 && [odW(), F(odAmt) + " (" + od.length + ")", "neg"], ["Balance", F(tt - pd)], sum(ds, "short") > 0 && ["Short", F(sum(ds, "short"))]],
        cols: [{ t: "No" }, { t: "Date" }, { t: "Due", n: true }, { t: "Paid", n: true }, { t: "" }],
        rows: ds.map(x => ({ cls: ok(x) ? "done" : x.due_date <= ason ? "late" : "", cells: [x.due_no, sd(x.due_date), F(x.amount), N(x.paid) ? F(x.paid) : "", stTxt(x)] })),
        foot: ["", "Total", F(tt), F(pd), ""], empty: "No dues." });
    } else {
      const cs = d.collections || [], tt = sum(cs, "amount");
      show({ chips: [["Receipts", String(cs.length)], ["Collected", F(tt)], ["Balance", F(N(r.loan_amount) - tt)]],
        cols: [{ t: "Date" }, { t: "Posted" }, { t: "Sl.No", cls: "cp-sl" }, { t: "Amount", n: true }, { t: "Mode" }, { t: "Narration" }], wide: true,
        rows: cs.map(x => ({ cells: [sd(x.coll_date), x.posted_on ? sd(x.posted_on) : "", x.line_no == null ? "" : String(x.line_no), F(x.amount), modeName(x.mode) || x.book || "", x.narration || ""] })),
        foot: [cs.length + (cs.length === 1 ? " receipt" : " receipts"), "", "", F(tt), "", ""], empty: "No receipts yet." });
    }
  });
}
