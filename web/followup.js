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
// ONE WORDING EVERYWHERE (owner: "map sub categories - follow up status - with this broad category, so everyone will
// understand clearly; now it is so confusing, everywhere different terms"): every follow-up status sits under ONE of the
// three broad states (migration 158), and the label always starts with it:
//   NPA          · Stopped / Never paid (arrears past the NPA days, no money lately), or any status when marked NPA by hand (✋)
//   Old arrears  · <age> (arrears past the NPA days, but money still comes in)
//   Live         · Stopped / Never paid (not yet NPA days) · Paying, skipped · Slowing · Part short · Pays late · Small short
//                · Paid ahead · On track
// 181 THREE STATES EVERYWHERE (owner: "adapt this categorization in all reports"; "Old arrears" dropped): by the CLOSING
// DATE (last due) as on the report date (r.ason, else today): Live = closing date that day or later; Arrears = closing
// date passed 1 .. NPA days ago; NPA = more than the NPA days ago, or marked NPA (r.npa from the database: both rules)
const isoToday = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
export function stateOf(closing, npa, ason) { return npa ? "NPA" : closing && closing < (ason || isoToday()) ? "ARR" : "LIVE"; }
export function fuCat(r) { return stateOf(r.last_due, r.npa, r.ason); }
export const CAT_WORD = { NPA: "NPA", ARR: "Arrears", LIVE: "Live" };
const npaDays = () => Number(getDisplay().npa_days) || 90;
const addD = (s, n) => { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// NPA by hand: marked although the closing date is not yet more than the NPA days ago
const byHand = r => r.npa && !(r.last_due && addD(r.last_due, npaDays()) < (r.ason || isoToday()));
// the day a loan becomes NPA by itself: the closing date + the NPA days + 1
const npaOn = r => r.last_due ? fD(addD(r.last_due, npaDays() + 1)) : "";
// the colour: NPA red, Arrears amber, Live by its status
export function fuCls(r) { const c = fuCat(r); return c === "NPA" ? "fu-red" : c === "ARR" ? "fu-old" : (FU[r.code] || [, ""])[1]; }
// THE FOLLOW-UP REPORT FILTERS (owner: "first select any of these 3, then select sub category"): State first, then the
// status inside it. FU_STATES = the three states; FU_GROUPS = the statuses ("follow" = needs follow-up, "all" = every one)
export const FU_STATES = [["all", "All states"], ["LIVE", "Live"], ["ARR", "Arrears"], ["NPA", "NPA"]];
export const FU_GROUPS = [["follow", "To follow up"], ["stop", "Stopped / never paid"], ["paying", "Paying, but behind"],
  ["slow", "Slowing"], ["part", "Part short"], ["late", "Pays late"], ["small", "Small short"], ["ok", "On track / ahead"], ["all", "All statuses"]];
export const fuStateOk = (st, r) => !st || st === "all" || fuCat(r) === st;
export const fuGroupOk = (g, r) => g === "all" || (g === "follow" ? N(r.sev) <= 4 : !!(FU[r.code] && FU[r.code][0] === g));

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

// the short label in the Status column: the broad state first, then the status ("NPA · Stopped · 5 dues · 1y 4m",
// "Old arrears · 2y 10m", "Live · Paying · skipped 2 dues")
export function fuLabel(r) {
  const c = fuCat(r), sub = subLabel(r);
  return CAT_WORD[c] + (byHand(r) ? " ✋" : "") + " · " + sub;
}
function subLabel(r) {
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
      todo = r.npa ? "Recovery: decide once (Outcome: settlement, legal or write-off)." : "Visit or call now" + (npaOn(r) ? "; it becomes NPA on " + npaOn(r) + " (closing date + " + npaDays() + " days)" : "") + "."; break;
    case "NOPAY": t = "No payment since the loan (" + fD(r.loan_date) + "): " + behindWords(r) + " behind" + since + ".";
      todo = r.npa ? "Recovery: decide once (Outcome: settlement, legal or write-off)." : "Call today."; break;
    case "OLD": t = "Dues unpaid since " + fD(r.since) + " (" + ageWords(r.days_behind) + ", " + behindWords(r) + "); only small payments now and then (last " + last + (N(r.recent_amt) ? ", " + M(r.recent_amt) + " lately" : "") + ").";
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
  // the broad state in words first, so the text and the label say the same
  const c = fuCat(r);
  t = (c === "NPA" ? (byHand(r) ? "NPA (marked by hand). " : "NPA: closing date (" + fD(r.last_due) + ") more than " + npaDays() + " days ago. ")
    : c === "ARR" ? "Arrears: closing date (" + fD(r.last_due) + ") passed; NPA on " + npaOn(r) + ". " : "Live. ") + t;
  return { t, todo };
}
