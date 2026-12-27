// LOAN COUNTS PER CUSTOMER (owner: "customer selection in all areas (Loan party selection / Edit, Collection party selection,
// Loan detail) uniform like a pop-up, Live / NPA / Total loans count with different colours"; chose "A chips"): for the
// working company, customer id -> { total, live, npa, closed }. NPA = a running loan that rpt_loan_npa flags today (by the
// days late or marked by hand: the same rule as Loan reports); live = the other running loans; closed = status CLOSED.
// Two calls per company, kept 2 minutes (a save on another screen shows after that, or at once after Home / a new company).
// SPEED (owner: "customer selection in Loans not working, hanging" with 1,187 customers): a pop-up asks to be told ONCE when
// the counts arrive (subs is a Set, and the screens pass onReady only when the pop-up opens, never per row), and a failed
// read is not tried again for every row (an empty answer is kept for the 2 minutes).
let C = { co: null, at: 0, map: null, wait: null, subs: new Set() };
const today = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };

// the counts now (null while loading); onReady is called once when they arrive
export function custCounts(sb, co, onReady) {
  if (!co || co.company_type === "BRANCH") return null;   // a branch has no customers of its own
  // KEPT 10 MINUTES (owner chose "A B D": no flick on the first pop-up): after that, or when marked stale (a screen opened,
  // a loan / collection saved, Home), the OLD counts are still returned at once and fresh ones are read in the background
  const fresh = C.co === co.id && Date.now() - C.at < 600000;
  if (fresh && C.map) return C.map;
  if (C.wait && C.co === co.id) { if (onReady) C.subs.add(onReady); return C.map; }
  C = { co: co.id, at: Date.now(), map: C.co === co.id ? C.map : null, wait: null, subs: C.co === co.id ? C.subs : new Set() };
  if (onReady) C.subs.add(onReady);
  const mine = C;
  mine.wait = Promise.all([
    sb.from("loans").select("id,party_id,status").eq("company_id", co.id).order("id"),
    sb.rpc("loan_npa_ids", { p_company: co.id, p_ason: today() })   // only the NPA loan ids (migration 122)
  ]).then(([l, n]) => {
    if (C !== mine) return;
    if (l.error) throw l.error;
    const npa = new Set(((n && n.data) || []).map(x => x.loan_id)), m = new Map();
    for (const r of l.data || []) {
      const x = m.get(r.party_id) || { total: 0, live: 0, npa: 0, closed: 0 }; x.total++;
      if (r.status === "CLOSED") x.closed++; else if (npa.has(r.id)) x.npa++; else x.live++;
      m.set(r.party_id, x);
    }
    mine.map = m; mine.at = Date.now(); mine.wait = null;
    const s = [...mine.subs]; mine.subs = new Set(); s.forEach(f => { try { f(); } catch (e) { /* a closed pop-up */ } });
  }).catch(() => { if (C === mine) { mine.wait = null; mine.at = Date.now(); mine.map = mine.map || new Map(); mine.subs = new Set(); } });
  return mine.map;
}
// counts out of date: keep showing them, read them again on the next ask (sb, co given: start reading now)
export function staleCustCounts(sb, co) { C.at = 0; AF.clear(); if (sb && co) custCounts(sb, co); }
export function dropCustCounts() { C = { co: null, at: 0, map: null, wait: null, subs: new Set() }; AF.clear(); }

// the chips: "2 live" green · "1 NPA" red · "3" (all loans) grey · "1 closed" quiet; null counts = nothing yet
export function loanChips(c) {
  const box = document.createElement("span"); box.className = "lc-chips";
  if (!c) { box.textContent = c === null ? "…" : ""; return box; }
  const add = (cls, txt, tip) => { const s = document.createElement("span"); s.className = cls; s.textContent = txt; s.title = tip; box.append(s); };
  if (c.live) add("lc-live", c.live + " live", "Running loans, not NPA");
  if (c.npa) add("lc-npa", c.npa + " NPA", "Running loans flagged NPA (no payment for the NPA days, or marked by hand)");
  add("lc-tot", String(c.total), "All loans of the customer");
  if (c.closed) add("lc-cl", c.closed + " closed", "Closed loans");
  return box;
}

// A/C HEAD FIGURES (owner: "A/C heads selection also like the same: A/C Head (number of entries) with Closing Balance as on
// date (Cash book - its date, Reports Ledger - the To date)"; migration 108 rpt_ledger_pick): account id -> { entries,
// closing } as on a date (the list's asOn, else today); one call per company and date, kept 2 minutes, a few dates kept.
const AF = new Map();   // "company|date" -> { at, map, wait, subs }
export function acctFigs(sb, co, date, onReady) {
  if (!co) return null;
  const d = date || today(), k = co.id + "|" + d; let e = AF.get(k);
  if (e && e.map && Date.now() - e.at < 120000) return e.map;
  if (e && e.wait) { if (onReady) e.subs.add(onReady); return e.map; }
  if (AF.size > 6) AF.clear();
  e = { at: Date.now(), map: e ? e.map : null, wait: null, subs: new Set(onReady ? [onReady] : []) }; AF.set(k, e);
  e.wait = sb.rpc("rpt_ledger_pick", { p_company: co.id, p_ason: d }).then(({ data, error }) => {
    if (error) throw error;
    e.map = new Map((data || []).map(r => [r.ledger_id, { entries: r.entries, closing: Number(r.closing) }]));
    e.at = Date.now(); e.wait = null;
    const s = [...e.subs]; e.subs = new Set(); s.forEach(f => { try { f(); } catch (x) { /* a closed pop-up */ } });
  }).catch(() => { e.wait = null; e.at = Date.now(); e.map = e.map || new Map(); e.subs = new Set(); });
  return e.map;
}
const dropAcct = () => AF.clear();
export { dropAcct };
