// FOLLOW-UP ANALYSER: the words for each loan's status (migration 145 rpt_followup gives the figures). Owner: "an expert
// analyzer algorithm for each loan with suggested best text; clear status at due; payment stopped, skipped 2 dues, skipped
// 1 due, skipped partial amount ...; a week (6 days) tolerance; real dues (not based on the loan due date) to follow up"
// and "we can follow the dues with the person who is paying at least but behind dues".
// Used by Loan reports > Follow-up, the Dues list and Loan detail. Pure functions: figures in, words out.
import { nfLoan, getDisplay } from "./display.js";

const N = n => Number(n) || 0;
const M = n => nfLoan(N(n));
const fD = s => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(2, 4) : "");
const dues = n => n + (n === 1 ? " due" : " dues");

// status: [group, colour class, worst first]
export const FU = {
  STOPPED: ["stop", "fu-red"], NOPAY: ["stop", "fu-red"], OLD: ["old", "fu-red"], BEHIND: ["paying", "fu-org"], SLOW: ["slow", "fu-org"],
  PART: ["part", "fu-yel"], LATE: ["late", "fu-blu"], SMALL: ["small", "fu-mut"], AHEAD: ["ok", "fu-grn"], OK: ["ok", "fu-grn"],
};
// the filter chips of the Follow-up tab, in this order
export const FU_GROUPS = [["follow", "To follow up"], ["stop", "Stopped / never paid"], ["old", "Old arrears"], ["paying", "Paying, but behind"],
  ["slow", "Slowing"], ["part", "Part short"], ["late", "Pays late"], ["small", "Small short"], ["ok", "On track / ahead"], ["all", "All"]];
export const fuGroupOk = (g, r) => g === "all" || (g === "follow" ? N(r.sev) <= 4 : FU[r.code] && FU[r.code][0] === g);

// what is behind, in words: "2 dues + 35,000 (11,35,000)"
function behindWords(r) {
  const w = N(r.whole), p = N(r.part);
  if (w < 1) return M(r.behind);
  return dues(w) + (p > 0 ? " + " + M(p) : "") + " (" + M(r.behind) + ")";
}

// HOW OLD THE ARREARS ARE (migration 157, owner: "differentiate 3 years before dues - current active dues"): days behind
// in short words, 45d / 8m / 2y 10m
export function ageWords(d) {
  d = N(d); if (d < 60) return d + "d";
  const m = Math.floor(d / 30.44); if (m < 12) return m + "m";
  const y = Math.floor(m / 12), r = m % 12; return y + "y" + (r ? " " + r + "m" : "");
}
// the arrears' age next to a Stopped / Never paid label, only when it is old (more than 3 months)
// the workspace NPA days (Settings > Loans; owner set 150), not a fixed 90
const oldTag = r => N(r.days_behind) > (Number(getDisplay().npa_days) || 90) ? " · " + ageWords(r.days_behind) : "";

// the short label in the Status column
export function fuLabel(r) {
  const w = N(r.whole);
  switch (r.code) {
    case "STOPPED": return "Stopped" + (w ? " · " + dues(w) : "") + oldTag(r);
    case "NOPAY": return "Never paid" + (w ? " · " + dues(w) : "") + oldTag(r);
    // OLD ARREARS: some money lately, but the oldest unpaid due is older than the NPA days: a recovery case
    case "OLD": return "Old arrears · " + ageWords(r.days_behind);
    case "BEHIND": return "Paying · skipped " + dues(w) + (N(r.part) > 0 ? " + part" : "");
    case "SLOW": return "Slowing · skipped " + dues(w);
    case "PART": return "Skipped part · " + M(r.behind);
    case "LATE": return "Pays late · ~" + N(r.late_avg) + "d";
    case "SMALL": return "Small short";
    case "AHEAD": return "Paid ahead";
    case "OK": return "On track";
    // a status this app version does not know yet (the database is newer): never say "On track" for it
    default: return "Update the app (⟳) to see this status";
  }
}

// the suggested text: what happened, then what to do
export function fuText(r) {
  const since = r.since ? " since " + fD(r.since) + " (" + N(r.days_behind) + " days)" : "";
  const next = r.next_due ? fD(r.next_due) + (N(r.next_amt) ? " · " + M(r.next_amt) : "") : "";
  const last = r.last_coll ? fD(r.last_coll) : "";
  let t, todo = "";
  switch (r.code) {
    case "STOPPED": t = "Payment stopped: nothing since " + last + " (" + N(r.days_quiet) + " days). " + behindWords(r) + " behind" + since + ".";
      todo = "Visit or call now; if it stays, mark NPA."; break;
    case "NOPAY": t = "No payment since the loan (" + fD(r.loan_date) + "): " + behindWords(r) + " behind" + since + ".";
      todo = "Call today."; break;
    case "OLD": t = "Old arrears: dues unpaid since " + fD(r.since) + " (" + ageWords(r.days_behind) + ", " + behindWords(r) + "); only small payments now and then (last " + last + (N(r.recent_amt) ? ", " + M(r.recent_amt) + " lately" : "") + ").";
      todo = "Treat it as recovery: decide once (Outcome: settlement, legal or write-off), not a weekly chase."; break;
    case "BEHIND": t = "Paying (last " + last + (N(r.recent_amt) ? ", " + M(r.recent_amt) + " lately" : "") + "), but skipped " + behindWords(r) + since + ".";
      todo = "Ask for the skipped " + (N(r.whole) === 1 ? "due" : "dues") + (next ? " with the next due (" + next + ")" : "") + "."; break;
    case "SLOW": t = "Slowing: no receipt for " + N(r.days_quiet) + " days (last " + last + "); skipped " + behindWords(r) + since + ".";
      todo = "Call before the next due" + (next ? " (" + next + ")" : "") + "."; break;
    case "PART": t = "Part paid: " + M(r.behind) + " short" + since + ".";
      todo = "Collect the balance with the next due" + (next ? " (" + next + ")" : "") + "."; break;
    case "LATE": t = "Up to date, but pays about " + N(r.late_avg) + " days after each due (last 6 dues).";
      todo = "Remind a day before the due" + (next ? " (" + next + ")" : "") + "."; break;
    case "SMALL": t = "Small short " + M(r.short) + " within the tolerance."; todo = "Collect when convenient."; break;
    case "AHEAD": t = "Paid ahead: dues covered" + (r.ahead_till ? " till " + fD(r.ahead_till) : "") + "."; break;
    default: t = "On track." + (next ? " Next due " + next + "." : "");
  }
  if (r.ended) t += " Past the last due (" + fD(r.last_due) + "); " + M(r.balance) + " still to close.";
  return { t, todo };
}
