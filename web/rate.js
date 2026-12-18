// Effective interest rate (IRR): the money paid out on the loan date (loan amount - interest - documents, deducted at payout)
// against the money coming back on its dates. Returned PER MONTH (the owner's way: "2.85% PM"); null when it cannot be worked out.
const ms = iso => { const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number); return Date.UTC(y, m - 1, d); };
export function effPM(net, date, flows) {
  const rows = (flows || []).filter(x => x && x.date && Number(x.amt) > 0);
  const total = rows.reduce((a, x) => a + Number(x.amt), 0);
  if (!rows.length || !(net > 0) || total <= net || !date) return null;
  const t0 = ms(date);
  const f = r => rows.reduce((a, x) => a + Number(x.amt) / Math.pow(1 + r, Math.max(0, ms(x.date) - t0) / 864e5), 0) - net;
  let lo = 0, hi = 1, k = 0;
  while (f(hi) > 0 && k < 20) { hi *= 2; k++; }
  for (let i = 0; i < 70; i++) { const m = (lo + hi) / 2; if (f(m) > 0) lo = m; else hi = m; }
  return Math.pow(1 + (lo + hi) / 2, 365.25 / 12) - 1;
}
export const pmText = r => r == null ? "n/a" : (r * 100).toFixed(2) + "% PM";
// the same rate a year (compounded), for a tip
export const paText = r => r == null ? "" : ((Math.pow(1 + r, 12) - 1) * 100).toFixed(1) + "% a year";
// Both rates of one loan (Loan detail chips, Loan status columns): net = loan - interest - documents paid out on `date`;
// dues [{date, amt, left}] (left = still unpaid by `ason`, dues paid oldest first); colls [{date, amt}] up to `ason`.
// given = by the dues as agreed; now = by the real collections, what is still to pay counted on its due date
// (on `ason` when overdue), so late payment lowers it; for a closed loan it is what the loan earned.
export function loanRates(net, date, dues, colls, ason) {
  const given = effPM(net, date, dues.map(x => ({ date: x.date, amt: x.amt })));
  const now = effPM(net, date, colls.concat(dues.filter(x => x.left > 0).map(x => ({ date: x.date < ason ? ason : x.date, amt: x.left }))));
  return { given, now, low: given != null && now != null && now < given - 0.00005 };
}
