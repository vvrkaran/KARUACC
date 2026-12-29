// LOAN GROUPS IN ONE PLACE (owner, 29/12/2026: "In all the places sub buttons - use same like Loan Health. Ensure the
// same filters available in all applicable loan reports"; "make this as your own settings - so that you can reuse if any
// future changes"). The groups come from rpt_loan_health (migration 180) as on a date, by the CLOSING DATE (last due):
//   A. Live (closing date that day or later): A0 Recent loans (no due yet; migration 187) · A1 On track · A2 1 due behind · A3 2+ dues behind
//   B. Arrears (closing date passed, not NPA): B1 Paying (a receipt after the closing date) · B2 Not paying
//   C. NPA (more than the NPA days past it, or marked): C1 Paying · C2 Not paying
// Every report that filters by group uses groupChips / groupOk from here; a change to the groups is made here only.
import { getDisplay } from "./display.js";

export const npaDaysOf = () => Number(getDisplay().npa_days) || 90;
// [code, label, tip]
export const GROUPS = (nd = npaDaysOf()) => [
  ["A", "A. Live", "Closing date (last due) today or later"], ["A0", "A0 · Recent loans", "No due yet: the first due is after the date"], ["A1", "A1 · On track", "No due behind"], ["A2", "A2 · 1 due behind", "One due unpaid"], ["A3", "A3 · 2+ dues behind", "Two or more dues unpaid"],
  ["B", "B. Arrears", "Closing date passed 1 – " + nd + " days ago (not marked NPA)"], ["B1", "B1 · Paying", "A receipt after the closing date"], ["B2", "B2 · Not paying", "No receipt after the closing date"],
  ["C", "C. NPA", "Closing date passed more than " + nd + " days ago, or marked NPA"], ["C1", "C1 · Paying", "A receipt after the closing date"], ["C2", "C2 · Not paying", "No receipt after the closing date"],
  ["Z", "Z. Closed", "Paid in full (dues paid ahead); not in Loan health"]];
export const STATE_CODES = ["A", "B", "C"];
export const subsOf = s => GROUPS().filter(([k]) => k.length === 2 && (!s || s === "all" || k[0] === s));
export const groupLabel = k => (GROUPS().find(g => g[0] === k) || [, k || ""])[1];
export const groupTip = k => (GROUPS().find(g => g[0] === k) || [, , ""])[2];

// the groups by loan, kept per company + date so a pop-up can use what a report already loaded
const CACHE = new Map();
export function setGroups(company, ason, rows) {
  const k = company + "|" + ason, old = CACHE.get(k);
  if (old && old.rows === rows) return old.map;
  const map = new Map((rows || []).map(r => [r.loan_id, { grp: r.grp, sub: r.sub, marked: r.marked }]));
  CACHE.set(k, { rows, map }); if (CACHE.size > 6) CACHE.delete(CACHE.keys().next().value);
  return map;
}
export function getGroups(company, ason) { const c = CACHE.get(company + "|" + ason); return c ? c.map : null; }
const LOADING = new Map();
export function loadGroups(sb, company, ason) {
  const have = getGroups(company, ason); if (have) return Promise.resolve(have);
  const k = company + "|" + ason;
  if (!LOADING.has(k)) LOADING.set(k, sb.rpc("rpt_loan_health", { p_company: company, p_ason: ason })
    .then(({ data, error }) => { LOADING.delete(k); return error ? null : setGroups(company, ason, data || []); }));
  return LOADING.get(k);
}

// a loan's group tag: "A2 · 1 due behind" in the state's colour
export function groupTag(h, g) {
  if (!g || !g.sub) return null;
  return h("span", { class: "lg-tag lg-" + g.grp, title: groupLabel(g.grp) + ": " + groupTip(g.grp) + " · " + groupTip(g.sub) }, groupLabel(g.sub) + (g.marked ? " ✋" : ""));
}

// the filter: f = { s: "all" | "A" | "B" | "C", sub: "" | "A1" ... }
export function groupOk(f, map, id) {
  if (!f || ((!f.s || f.s === "all") && !f.sub)) return true;
  const g = map && map.get(id); if (!g) return false;
  return f.sub ? g.sub === f.sub : g.grp === f.s;
}
// the buttons, as Follow-up's: "1 · State" All / A. Live / B. Arrears / C. NPA, then "2 · Group" its sub-groups; counts
// over the report's own loans (ids); opts.states limits the states (e.g. the Forecast has no NPA), opts.extra = more chips
export function groupChips(h, f, ids, map, onPick, opts = {}) {
  const n0 = k => ids.filter(id => { const g = map && map.get(id); return g && g.grp === k; }).length;
  const states = (opts.states || STATE_CODES).concat(n0("Z") ? ["Z"] : []), all = ids.length;
  const n = k => ids.filter(id => { const g = map && map.get(id); return g && (k.length === 1 ? g.grp === k : g.sub === k); }).length;
  const chip = (on, label, cnt, tip, go) => h("button", { class: "fu-chip lg-chip" + (on ? " on" : ""), title: tip || null, onclick: go }, label + " ", h("b", {}, String(cnt)));
  const s = f.s || "all";
  const row1 = states.length > 1 ? h("div", { class: "fu-chips fu-states noprint" }, h("span", { class: "fu-lab" }, "1 · State"),
    opts.noAll ? null : chip(s === "all" && !f.sub, "All", all, "Every loan here", () => onPick({ s: "all", sub: "" })),
    states.map(k => chip(s === k && !f.sub, groupLabel(k), n(k), groupTip(k), () => onPick({ s: k, sub: "" })))) : null;
  const subs = subsOf(states.length === 1 ? states[0] : s).filter(([k]) => states.includes(k[0]));
  const row2 = h("div", { class: "fu-chips noprint" }, h("span", { class: "fu-lab" }, (row1 ? "2 · " : "") + "Group"),
    chip(!f.sub, "All" + (s !== "all" ? " " + groupLabel(s).slice(3) : states.length === 1 ? " " + groupLabel(states[0]).slice(3) : ""), s === "all" ? (states.length === 1 ? n(states[0]) : all) : n(s), null,
      () => onPick({ s: states.length === 1 ? states[0] : s, sub: "" })),
    subs.map(([k, l, t]) => chip(f.sub === k, l, n(k), t, () => onPick({ s: k[0], sub: k }))), opts.extra || null);
  return h("div", { class: "lg-chips" }, row1, row2);
}
