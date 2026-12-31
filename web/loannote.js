// SHORT LOAN NOTE (owner, 29/12/2026: "in all the reports a short version of loan details; hovering may show full details;
// to avoid multiple long columns"; chose the format "10/08–25/01/27 · 2WK · 20L · 9(12)" and "Option 2 late count";
// "Start with Loan reports"). ONE cell instead of the Loan date / Type / Loan / Last due columns:
//   10/08–25/01/27 · 2WK · 20L · 9(12) 1↓
//   loan date – closing date (the last due; the start year only when the two are more than a year apart) · the repeat
//   (MLY / 7D / 2WK / 10D / 15D, as in Collections) · the amount short (20L, 1.5L, 75K or 75T, 1.2Cr) · dues paid (all dues)
//   and, only when dues are late, a small red "N↓". Paid green when nothing is late; a closed loan "12(12) ✓".
// The tip (hover; no prefix, owner: "Dont use Loan of") gives everything in full.
// Print and Excel take the note as it shows (first step; full columns on paper can come later).
import { getDisplay, nfLoan } from "./display.js";

const N = v => Number(v) || 0;
const D = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dm = s => s ? s.slice(8, 10) + "/" + s.slice(5, 7) : "";
const dmy = s => s ? dm(s) + "/" + s.slice(2, 4) : "";
const long = s => { if (!s) return ""; const d = new Date(s + "T00:00:00Z"); return D[d.getUTCDay()] + " " + s.slice(8, 10) + " " + MO[d.getUTCMonth()] + " " + s.slice(0, 4); };
export const repShort = r => !r.frequency ? "" : r.frequency === "MONTHLY" ? "MLY" : (d => d === 14 ? "2WK" : d + "D")(r.every_days || (r.frequency === "WEEKLY" ? 7 : 1));
const repLong = r => r.frequency === "MONTHLY" ? "Monthly" : (d => ({ 1: "Daily", 7: "Weekly", 10: "Every 10 days", 14: "Every 2 weeks", 15: "Every 15 days" }[d] || "Every " + d + " days"))(r.every_days || (r.frequency === "WEEKLY" ? 7 : 1));
// 20L, 1.5L, 75K / 75T, 1.2Cr, 900
export function amtShort(n) {
  const v = Math.abs(N(n)), t = (getDisplay().thou === "t" ? "T" : "K"), f = x => String(Math.round(x * 100) / 100).replace(/\.0+$/, "");
  const s = v >= 1e7 ? f(v / 1e7) + "Cr" : v >= 1e5 ? f(v / 1e5) + "L" : v >= 1e3 ? f(v / 1e3) + t : String(Math.round(v));
  return (N(n) < 0 ? "-" : "") + s;
}
// r: loan_date, last_due (or closing / closing_date), frequency, every_days, loan_amount, n_dues, paid_dues, pending_dues
// (late), balance, closed_on, next_due, next_amount, to_pay; missing parts are left out
export function noteParts(r) {
  const close = r.last_due || r.closing || r.closing_date || null, n = r.n_dues == null ? null : N(r.n_dues);
  const paid = r.paid_dues == null ? null : N(r.paid_dues), late = N(r.pending_dues);
  const far = r.loan_date && close && (Number(close.slice(0, 4)) - Number(r.loan_date.slice(0, 4)) > 1);
  const dates = r.loan_date ? (far ? dmy(r.loan_date) : dm(r.loan_date)) + (close ? "–" + dmy(close) : "") : "";
  const done = n != null && paid != null && n > 0 && paid >= n || (r.balance != null && N(r.balance) <= 0 && N(r.loan_amount) > 0);
  return { dates, rep: repShort(r), amt: r.loan_amount != null ? amtShort(r.loan_amount) : "", n, paid, late, done, close };
}
export function noteTip(r) {
  const p = noteParts(r), out = [];
  if (r.loan_date) out.push(long(r.loan_date) + (p.close ? " – " + long(p.close) : ""));
  if (r.loan_amount != null) out.push("₹" + nfLoan(N(r.loan_amount)));
  if (r.frequency) out.push(repLong(r));
  if (p.n != null) out.push(p.n + (p.n === 1 ? " due" : " dues"));
  if (p.paid != null) out.push("paid " + p.paid);
  if (p.late) out.push("late " + p.late + (r.pending != null && N(r.pending) ? " (₹" + nfLoan(N(r.pending)) + ")" : ""));
  if (p.n != null && p.paid != null) { const come = Math.max(0, p.n - p.paid - p.late); if (come) out.push("to come " + come); }
  if (r.next_due && !p.done) out.push("next due " + dmy(r.next_due) + (r.next_amount != null ? " ₹" + nfLoan(N(r.next_amount)) : ""));
  if (r.closed_on) out.push("closed on " + dmy(r.closed_on));
  if (r.balance != null) out.push("balance ₹" + nfLoan(N(r.balance)));
  return out.join(" · ");
}
// the cell
export function loanNote(h, r, extra) {
  const p = noteParts(r), how = getDisplay().lnote || "full";   // Settings > Loans > Loan column (migration 193)
  const bits = (how === "dues" ? [] : how === "short" ? [p.rep, p.amt] : [p.dates, p.rep, p.amt]).filter(Boolean).join(" · ");
  const dues = p.n == null ? null : p.paid == null ? h("span", { class: "ln-n" }, "(" + p.n + ")")
    : p.done ? h("span", { class: "ln-ok" }, p.n + "(" + p.n + ") ✓")
    : h("span", {}, h("span", { class: p.late ? "ln-pd" : "ln-ok" }, String(p.paid)), h("span", { class: "ln-n" }, "(" + p.n + ")"),
        p.late ? h("span", { class: "ln-late" }, " " + p.late + "↓") : null);
  // 181 A STYLISH TIP (owner: "that tool tip -> bit stylish (even pop up with (i) icon)"): no plain browser tip; a small
  // ⓘ after the note and, on hover (or a tap on the ⓘ), a card with the loan in full (initNoteTips below)
  const el = h("span", { class: "ln-note", "aria-label": noteTip(r) }, bits, dues && bits ? " · " : "", dues, extra || null, h("span", { class: "ln-i noprint", role: "button", title: "Loan details", "aria-label": "Loan details" }, "ⓘ"));
  el._ln = r; return el;
}
// the card: the loan in full, one fact a line
function noteCard(r) {
  const p = noteParts(r), rows = [];
  if (r.loan_date) rows.push(["Loan date", long(r.loan_date)]);
  if (p.close) rows.push(["Closing date", long(p.close)]);
  if (r.frequency) rows.push(["Type", repLong(r)]);
  if (r.loan_amount != null) rows.push(["Loan", "₹" + nfLoan(N(r.loan_amount))]);
  if (p.n != null) { const come = p.paid != null ? Math.max(0, p.n - p.paid - p.late) : null;
    rows.push(["Dues", p.n + (p.paid != null ? " · paid " + p.paid : "") + (p.late ? " · late " + p.late : "") + (come ? " · to come " + come : "")]); }
  if (p.late && r.pending != null && N(r.pending)) rows.push(["Late amount", "₹" + nfLoan(N(r.pending)), "bad"]);
  if (r.next_due && !p.done) rows.push(["Next due", dmy(r.next_due) + (r.next_amount != null ? " · ₹" + nfLoan(N(r.next_amount)) : "")]);
  if (r.closed_on) rows.push(["Closed on", long(r.closed_on)]);
  if (r.balance != null) rows.push(["Balance", "₹" + nfLoan(N(r.balance)), N(r.balance) > 0 ? "b" : "ok"]);
  const c = document.createElement("div"); c.className = "ln-card";
  const hd = document.createElement("div"); hd.className = "ln-card-h"; hd.textContent = [p.rep, p.amt].filter(Boolean).join(" · ") + (p.done ? "  ✓ closed" : p.late ? "  " + p.late + " late" : "");
  c.append(hd);
  for (const [k, v, cls] of rows) { const row = document.createElement("div"); row.className = "ln-card-r";
    const a = document.createElement("span"); a.textContent = k; const b = document.createElement("b"); b.textContent = v; if (cls) b.className = cls;
    row.append(a, b); c.append(row); }
  return c;
}
let tipEl = null, tipFor = null, tipT = 0;
function hideTip() { clearTimeout(tipT); if (tipEl) tipEl.remove(); tipEl = null; tipFor = null; }
function showTip(el) {
  if (tipFor === el) return; hideTip(); tipFor = el;
  tipEl = noteCard(el._ln); document.body.append(tipEl);
  const b = el.getBoundingClientRect(), w = tipEl.offsetWidth, hh = tipEl.offsetHeight;
  let x = Math.min(Math.max(6, b.left), window.innerWidth - w - 6), y = b.bottom + 6;
  if (y + hh > window.innerHeight - 6) y = Math.max(6, b.top - hh - 6);
  tipEl.style.left = x + "px"; tipEl.style.top = y + "px";
}
// 182 THE LOAN'S FULL DETAILS IN ONE LINE (owner: "Loan details popup ... so the look will be uniform and if any changes it
// will be easy"): the head of every loan pop-up, built here only: Loan date · Closing date · amount · type · dues paid
// (late in red) · balance, then the tag given (the loan's group, loangroups.js groupTag)
export function loanHead(h, r, tag) {
  const p = noteParts(r), bit = (k, v, cls) => v ? h("span", { class: "lh-b" + (cls ? " " + cls : "") }, k ? h("small", {}, k + " ") : null, v) : null;
  return h("span", { class: "lh" },
    bit("Loan date", r.loan_date ? dmy(r.loan_date) : ""), bit("Closing", p.close ? dmy(p.close) : ""),
    bit("", r.loan_amount != null ? "₹" + nfLoan(N(r.loan_amount)) : ""), bit("", r.frequency ? repLong(r) : ""),
    bit("Dues", p.n == null ? "" : (p.paid != null ? p.paid + "/" : "") + p.n + (p.done ? " ✓" : ""), p.done ? "ln-ok" : ""),
    p.late && !p.done ? bit("", p.late + " late", "ln-late") : null,
    r.closed_on ? bit("Closed on", dmy(r.closed_on)) : bit("Balance", r.balance != null ? "₹" + nfLoan(N(r.balance)) : ""),
    tag || null);
}
// once, from app.js: a click / tap on a note's ⓘ shows the card; leaving / scrolling / Esc hides it
export function initNoteTips() {
  const noteOf = t => t && t.closest ? t.closest(".ln-note") : null;
  // CLICK, NOT HOVER (owner, 31/12/2026: "whenever hover, it is showing a box with all details; instead make click show the
  // details"): only a click / tap on the ⓘ opens the card (again = closes); a click anywhere else closes it
  document.addEventListener("click", e => { const i = e.target.closest && e.target.closest(".ln-i"); if (i) { const n = noteOf(i); if (n && n._ln) { e.stopPropagation(); e.preventDefault(); tipFor === n ? hideTip() : showTip(n); } } else if (tipFor) hideTip(); }, true);
  document.addEventListener("scroll", hideTip, true);
  document.addEventListener("keydown", e => { if (e.key === "Escape" && tipFor) hideTip(); }, true);
}
// plain text of the note (column search, find box, sorting)
export function noteText(r) {
  const p = noteParts(r);
  return [p.dates, p.rep, p.amt, p.n == null ? "" : p.paid == null ? "(" + p.n + ")" : p.paid + "(" + p.n + ")" + (p.late ? " " + p.late + "↓" : "")].filter(Boolean).join(" · ");
}
