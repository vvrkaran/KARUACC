// Statement Analyser: the analysis itself (pure functions, no screen, no database). Input: statement lines
// { date "YYYY-MM-DD", dir "IN" | "OUT", amt, nar, ref, bal|null } from web/stmtread.js buildLines.
// Output: the report (months, regular dues, warning signs, large credits) and a summary with a suggested risk.
// It is a GUIDE: banks word their narrations in many ways, so the screen lets the user tick / untick items.
import { nf } from "./display.js";   // figures: Settings > Figures

const r2 = x => Math.round(x * 100) / 100;
const median = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };

// what a narration says (upper case; words cut by / - _ too)
export const RX = {
  bounce: /(RETURN|\bRTN\b|\bRET\b|BOUNCE|DISHONOU?R|INSUFF|INSUF FUND|FUNDS INSUFF|UNPAID|REJECT|REVERSAL OF NACH|NACH FAIL|ECS FAIL)/,
  charge: /(PENAL|LATE PAY|LATE FEE|OVERDUE INT|MIN BAL|NON MAINT|AMB CHG|MAB CHG|(RETURN|RTN|RET|BOUNCE|DISHONOU?R)\S*\s*(CHG|CHRG|CHARGE))/,
  emi: /(\bEMI\b|NACH|\bECS\b|\bACH\b|\bSI\b|STANDING INSTR|\bLOAN\b|\bLN\b|FINANCE|FINCORP|FINSERV|FIN SERV|CAPITAL|CREDIT CARD|CC PAY|CARD PAY|CARD DUES|BAJAJ|HOME CREDIT|MUTHOOT|MANAPPURAM|\bCHIT|\bLIC\b|INSURANCE|\bHFC\b|HOUSING)/,
  salary: /(SALARY|\bSAL\b|PAYROLL|SAL CR)/,
  cashIn: /(CASH DEP|BY CASH|\bCDM\b|CASH-DEP|CSH DEP|CASH CR)/,
  cashOut: /(\bATM\b|CASH WDL|CASH WITHDRAW|\bATW\b|\bNWD\b|\bSELF\b|CASH PAID|CSH WDL)/,
  loanIn: /(DISB|DISBURS|LOAN CR|LOAN A\/C CR)/,
};
const STOP = new Set(["NEFT", "RTGS", "IMPS", "UPI", "TO", "BY", "FROM", "TRANSFER", "TRF", "TFR", "PAYMENT", "PAY", "CHQ", "CHEQUE", "INB", "MOB", "MB", "IB",
  "THE", "AND", "FOR", "PVT", "LTD", "LIMITED", "BANK", "CR", "DR", "REF", "NO", "DEBIT", "CREDIT", "INWARD", "OUTWARD", "ONLINE", "INTERNET", "MOBILE", "BRANCH", "TXN", "TRAN",
  "ACH", "NACH", "ECS", "PAYTM", "YBL", "IBL", "AXL", "APL", "GPAY", "PHONEPE", "BHIM", "RAZORPAY", "BILLDESK"]);

// the payee of a line: the first meaningful words of the narration (numbers and reference codes dropped)
export function payeeKey(nar) {
  const w = (nar.toUpperCase().replace(/[^A-Z& ]+/g, " ").match(/[A-Z&]{3,}/g) || []).filter(x => !STOP.has(x) && !/^OK[A-Z]{3,}$/.test(x));
  return w.slice(0, 3).join(" ");
}
const nice = s => s.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());
const month = d => d.slice(0, 7);
const monthsBetween = (a, b) => { const out = []; let [y, m] = a.split("-").map(Number); const [y2, m2] = b.split("-").map(Number);
  while (y < y2 || (y === y2 && m <= m2)) { out.push(y + "-" + String(m).padStart(2, "0")); m++; if (m > 12) { m = 1; y++; } } return out; };
const days = (a, b) => Math.round((new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / 86400000);
const lastDay = ym => new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0).getDate();

// lines -> report. choices (from the screen): { recurringOff: {key: true}, recurringOn: {key: true}, creditsOff: {fp: true} }
export function analyse(lines, choices = {}) {
  lines = lines.filter(l => l.date && l.amt > 0).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.i - b.i));
  if (!lines.length) return null;
  const U = l => (l.nar + " " + (l.ref || "")).toUpperCase();
  for (const l of lines) {
    const t = U(l);
    l.tags = {
      charge: RX.charge.test(t), bounce: RX.bounce.test(t) && !RX.charge.test(t), emi: RX.emi.test(t), salary: l.dir === "IN" && RX.salary.test(t),
      cashIn: l.dir === "IN" && RX.cashIn.test(t), cashOut: l.dir === "OUT" && RX.cashOut.test(t), loanIn: l.dir === "IN" && RX.loanIn.test(t),
    };
    l.key = payeeKey(l.nar) || ("AMOUNT " + Math.round(l.amt));
    l.fp = l.fp || [l.date, l.dir, l.amt, l.nar].join("|");
  }
  const first = lines[0].date, last = lines[lines.length - 1].date;
  const months = monthsBetween(month(first), month(last));
  const hasBal = lines.filter(l => l.bal != null && !isNaN(l.bal)).length >= lines.length * 0.6;

  // ----- large credits: the user may leave some out of income (own transfers, loans received, returned cheques) -----
  const creditsOff = choices.creditsOff || {};
  const autoOff = l => l.tags.loanIn || l.tags.bounce;          // money that is not income
  const counted = l => l.dir === "IN" && !(l.fp in creditsOff ? creditsOff[l.fp] : autoOff(l));

  // ----- month by month -----
  const M = months.map(m => ({ m, partial: false, in: 0, inc: 0, out: 0, nIn: 0, nOut: 0, cashIn: 0, cashOut: 0, salary: 0, bounces: 0, minBal: null, endBal: null }));
  const byM = Object.fromEntries(M.map(x => [x.m, x]));
  for (const l of lines) {
    const x = byM[month(l.date)];
    if (l.dir === "IN") { x.in += l.amt; x.nIn++; if (counted(l)) x.inc += l.amt; if (l.tags.cashIn) x.cashIn += l.amt; if (l.tags.salary) x.salary += l.amt; }
    else { x.out += l.amt; x.nOut++; if (l.tags.cashOut) x.cashOut += l.amt; }
    if (l.tags.bounce) x.bounces++;
    if (hasBal && l.bal != null && !isNaN(l.bal)) { x.minBal = x.minBal == null ? l.bal : Math.min(x.minBal, l.bal); x.endBal = l.bal; }
  }
  if (M.length) { M[0].partial = Number(first.slice(8, 10)) > 5; const lm = M[M.length - 1]; lm.partial = Number(last.slice(8, 10)) < lastDay(lm.m) - 5; }
  for (const x of M) for (const k of ["in", "inc", "out", "cashIn", "cashOut", "salary"]) x[k] = r2(x[k]);
  const full = M.filter(x => !x.partial), base = full.length >= 2 ? full : M;
  const avg = k => r2(base.reduce((a, x) => a + x[k], 0) / base.length);

  // ----- regular payments (EMIs, card dues, chits, rent ...): the same payee, a similar amount, in 3+ months -----
  const groups = {};
  for (const l of lines) if (l.dir === "OUT" && !l.tags.cashOut && !l.tags.bounce && !l.tags.charge) (groups[l.key] ||= []).push(l);
  const recurring = [];
  for (const [key, ls] of Object.entries(groups)) {
    const left = ls.slice().sort((a, b) => a.amt - b.amt);
    while (left.length) {                                      // clusters of similar amounts (within 5%)
      const a0 = left[0].amt, cl = left.filter(l => l.amt <= a0 * 1.05 + 1);
      left.splice(0, cl.length);
      const ms = new Set(cl.map(l => month(l.date))), isEmi = cl.some(l => l.tags.emi);
      const need = isEmi ? 2 : 3;
      if (ms.size < need || cl.length / ms.size > 5) continue;   // a few months; not many small daily spends
      const amt = median(cl.map(l => l.amt));
      if (amt < (isEmi ? 100 : 500)) continue;
      const dts = cl.map(l => l.date).sort(), f = dts[0], la = dts[dts.length - 1];
      const perMonth = r2(amt * Math.max(1, Math.round(cl.length / ms.size)));   // a re-presented EMI is not a 2nd due
      const running = days(la, last) <= 45;
      const id = key + "|" + Math.round(amt);
      const auto = running && isEmi;                          // EMIs / loans counted; rent, chits ... only when ticked
      const on = choices.recurringOn && id in choices.recurringOn ? !!choices.recurringOn[id] : auto;
      const sample = cl[cl.length - 1].nar.slice(0, 80);
      recurring.push({ id, name: nice(key.startsWith("AMOUNT ") ? sample.slice(0, 40) || key : key), kind: isEmi ? "EMI / loan" : "Regular payment",
        amount: r2(amt), count: cl.length, months: ms.size, first: f, last: la, perMonth, running, on, sample });
    }
  }
  recurring.sort((a, b) => b.on - a.on || b.perMonth - a.perMonth);

  // ----- warning signs -----
  const warnings = [];
  for (const l of lines) {
    if (l.tags.bounce) warnings.push({ date: l.date, dir: l.dir, amt: l.amt, nar: l.nar.slice(0, 90), why: "Return / bounce" });
    else if (l.tags.charge) warnings.push({ date: l.date, dir: l.dir, amt: l.amt, nar: l.nar.slice(0, 90), why: "Penalty / charge" });
  }
  let negDays = 0;
  if (hasBal) { const seen = new Set(); for (const l of lines) if (l.bal < 0 && !seen.has(l.date)) { seen.add(l.date); negDays++; } }
  if (negDays) warnings.push({ date: "", dir: "", amt: 0, nar: "Balance below zero on " + negDays + (negDays === 1 ? " day" : " days"), why: "Overdrawn" });
  // money in, then most of it out in cash within 2 days
  for (const l of lines) if (l.dir === "IN" && l.amt >= 10000 && !l.tags.cashIn) {
    const out = lines.filter(o => o.tags.cashOut && o.date >= l.date && days(l.date, o.date) <= 2).reduce((a, o) => a + o.amt, 0);
    if (out >= l.amt * 0.8) warnings.push({ date: l.date, dir: "IN", amt: l.amt, nar: "Withdrawn in cash within 2 days: " + nf(r2(out)), why: "Cash out after credit" });
  }

  // ----- the largest credits (tick off what is not income) -----
  const credits = lines.filter(l => l.dir === "IN").sort((a, b) => b.amt - a.amt).slice(0, 12)
    .map(l => ({ fp: l.fp, date: l.date, amt: l.amt, nar: l.nar.slice(0, 90), on: counted(l), why: l.tags.loanIn ? "Loan received?" : l.tags.bounce ? "Returned" : l.tags.salary ? "Salary" : l.tags.cashIn ? "Cash deposit" : "" }));

  // ----- summary and a suggested risk -----
  const avgIn = avg("inc"), avgOut = avg("out"), emi = r2(recurring.filter(x => x.on).reduce((a, x) => a + x.perMonth, 0));
  const bounces = lines.filter(l => l.tags.bounce).length, charges = lines.filter(l => l.tags.charge).length;
  const burden = avgIn > 0 ? emi / avgIn : (emi > 0 ? 1 : 0);
  const totIn = M.reduce((a, x) => a + x.in, 0), cashIn = M.reduce((a, x) => a + x.cashIn, 0), salary = M.reduce((a, x) => a + x.salary, 0);
  const bals = hasBal ? M.filter(x => x.endBal != null) : [];
  const avgBal = bals.length ? r2(bals.reduce((a, x) => a + x.endBal, 0) / bals.length) : null;
  const minBal = hasBal ? Math.min(...lines.filter(l => l.bal != null).map(l => l.bal)) : null;
  let score = 0; const why = [];
  if (bounces >= 3) { score += 3; why.push(bounces + " returns / bounces"); } else if (bounces) { score += 2; why.push(bounces + (bounces === 1 ? " return / bounce" : " returns / bounces")); }
  if (burden > 0.6) { score += 3; why.push("existing dues " + Math.round(burden * 100) + "% of income"); }
  else if (burden > 0.4) { score += 2; why.push("existing dues " + Math.round(burden * 100) + "% of income"); }
  else if (burden > 0.25) { score += 1; why.push("existing dues " + Math.round(burden * 100) + "% of income"); }
  if (negDays) { score += 1; why.push("overdrawn " + negDays + (negDays === 1 ? " day" : " days")); }
  if (totIn > 0 && cashIn / totIn > 0.6) { score += 1; why.push("mostly cash deposits"); }
  if (avgIn <= 0) { score += 2; why.push("no regular income seen"); }
  if (base.length < 3) why.push("short statement (" + M.length + (M.length === 1 ? " month" : " months") + ")");
  const autoRisk = score >= 4 ? "HIGH" : score >= 2 ? "MEDIUM" : "LOW";
  const summary = { from: first, to: last, months: M.length, fullMonths: full.length, lines: lines.length, avgIn, avgOut, emi, burden: r2(burden),
    leftAfterEmi: r2(avgIn - emi), bounces, charges, negDays, avgBal, minBal: minBal == null ? null : r2(minBal),
    cashInShare: totIn ? r2(cashIn / totIn) : 0, salaryShare: totIn ? r2(salary / totIn) : 0, score, autoRisk, why };
  return { summary, report: { hasBal, months: M, recurring, warnings, credits } };
}
