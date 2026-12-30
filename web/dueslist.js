// DUES LIST MASTER (owner: "a Dues List Master to be collected, which helps the user prior to collections entry; it can be
// customised by adding some old dues too; reschedule the dates if the client opted to postpone (mutually agreed)";
// migration 134, docs/COLLECTED_ON_PLAN.md 1.4 / 1.4a; Entry / Edit > Dues list; admin / manager / agent).
// A WEEK (the company's Week start day, Monday by default, ‹ › a week): every due EXPECTED in it that was unpaid before it (its due date or the agreed
// date), the old dues added by hand (they stay until done: "carried") and the dues rescheduled away from it. The state of
// each row: Open / Part / Collected (saved Collections lines collected on in the week) / Phone (a phone receipt) /
// Cheque / Not collected / Rescheduled. A row (Enter, a second click, phone a tap) opens its actions: Cheque collected,
// Not collected, Reschedule (a new expected date: the loan's due dates and NPA do not change), Undo / Take off the list.
// OLD DUES come onto the list only from Past dues > Outcome > "Move to weekly list" (migration 156: the weekly list is the
// ACTIVE work list, Past dues the decision desk; "+ Add old dues" was taken off). Nothing is posted to the accounts.
import { excelBtn } from "./excel.js";   // ⬇ Excel beside Print (Alt+X)
import { nfLoan, getDisplay, odW } from "./display.js";
import { grid } from "./grid.js";
import { dateBox, weekStartOf, weekDayNo, weekDayNames } from "./datebox.js";
import { popup, textHas } from "./popup.js";
import { loanPop, loanBtn, ldLink } from "./loanpop.js";   // the loan's dues status / receipts pop-up (as Loan reports)
import { fuCls, fuLabel, fuText, ageWords, fuCat } from "./followup.js";   // the follow-up analyser (migration 145)
import { printAsk } from "./print.js";

export function makeDuesListPage(env) {
  const { h, sb, state, render, niceError, toast } = env;
  const phone = () => window.innerWidth / (window.appZoom || 1) < 761;
  const iso = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const today = () => iso(new Date());
  const addDays = (s, n) => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  const monday = s => weekStartOf(s);   // the company's week start (Companies > Week start day)
  const fD = s => s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "";
  const fDs = s => s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(2, 4) : "";
  const dayName = s => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(s + "T00:00:00Z").getUTCDay()];
  const rep6 = r => (r.loan_date ? r.loan_date.slice(8, 10) + r.loan_date.slice(5, 7) + r.loan_date.slice(2, 4) : "") + " " + (r.frequency === "MONTHLY" ? "MLY" : (d => d === 14 ? "2WK" : d + "D")(r.every_days || 1));
  const M = n => nfLoan(Number(n) || 0), N = n => Number(n) || 0;
  // Format Full (default) / Short, kept on this device
  const fmt = () => { try { return localStorage.getItem("duesFmt") === "short" ? "short" : "full"; } catch (e) { return "full"; } };
  const setFmt = k => { try { localStorage.setItem("duesFmt", k); } catch (e) { /* full */ } };
  const U = () => (state.ui.dueslist ||= { from: monday(today()), line: "", show: "all", data: null, key: "", gst: {} });
  const can = () => ["admin", "manager", "agent"].includes(state.me && state.me.role);
  // STATES (owner: "instead of done say Posted; status will be Collected, Postponed, Marked NC, Posted; Posted full fills
  // the line"; migration 137): Open / Part posted = still to collect; Collected = a cheque (or a phone receipt) taken but
  // not on a saved Collections sheet yet; Postponed; Marked NC; Posted = the week's saved Collections lines cover the due
  // COLLECTED - PENDING POST (owner: "Payment collection in three ways: 1. Direct Collection entry 2. Cheque realized
  // 3. Collected by line person or other source in the area (part or full). Now 2 & 3 also should be treated as
  // collected 'Collected-Pending Post'"; migration 160): money in hand but not yet on a saved Collections sheet reads
  // the same everywhere: a realised cheque / collected cash (A payment, status Realised / Collected), a cheque taken on
  // the list, a phone receipt. PENDING / PART_PENDING are set on the screen from ready_amt (load()); the Collections
  // screen's F7 posts them.
  const ST = { OPEN: ["Open", "dl-open"], PART: ["Part posted", "dl-part"], COLLECTED: ["Posted", "dl-done"], ADJUSTED: ["Adjusted", "dl-adj"], PART_ADJ: ["Part adjusted", "dl-part"],
    // LIST 1 STATUSES (owner, 27/12/2026: "Open, Presented, [Realized, Bounced (only for cheque presented)], Collected,
    // Part collected"; Posted / Postponed / Marked NC kept): a cheque line (Desc = the cheque no) goes Open → Presented →
    // Realised or Bounced; the rest Open → Collected or Part collected; Posted once the Collections sheet is saved
    PHONE: ["Collected · phone", "dl-col"], CHEQUE: ["Open · cheque in hand", "dl-open"],
    PENDING: ["Collected", "dl-col"], REALISED: ["Realised", "dl-col"], PART_PENDING: ["Part collected", "dl-part dl-col"],
    PRESENTED: ["Presented", "dl-pres"], BOUNCED: ["Bounced", "dl-nc"],
    NOT_COLLECTED: ["Marked NC", "dl-nc"], POSTPONED: ["Postponed", "dl-pp"] };
  const isOpen = r => ["OPEN", "PART", "PART_ADJ", "PART_PENDING", "CHEQUE", "PRESENTED", "BOUNCED"].includes(r.state);
  const isCol = r => r.state === "PHONE" || r.state === "PENDING" || r.state === "REALISED" || r.state === "PART_PENDING";
  // a CHEQUE LINE (owner: "regardless treat Desc as Cheque no"): Desc filled, a cheque marked in hand, or a cheque payment
  const isChqLine = r => !!(r.descr || (r.state0 || r.state) === "CHEQUE" || (r.pays || []).some(p => p.mode === "CHEQUE"));
  // what is still left TO COLLECT on the due: a part payment's rest (migration 137 left_now), less the money collected
  // and not posted yet (migration 160)
  const left = r => Math.max(0, (r.left_now == null ? N(r.to_pay) : N(r.left_now)) - N(r.ready_amt));
  // a due's money collected, not posted (realised cheques / collected cash): the state the screen shows
  const pendState = r => { r.state0 = r.state;
    if (!["OPEN", "PART", "PART_ADJ", "NOT_COLLECTED", "CHEQUE", "PHONE"].includes(r.state)) return r;
    const ps = (r.pays || []).filter(p => !p.posted_on), chqClr = ps.some(p => p.mode === "CHEQUE" && p.status === "CLEARED");
    if (N(r.ready_amt) > 0) r.state = left(r) > 0 ? "PART_PENDING" : chqClr && !ps.some(p => p.mode !== "CHEQUE" && p.status === "CLEARED") ? "REALISED" : "PENDING";
    else if (ps.some(p => p.status === "PRESENTED")) r.state = "PRESENTED";
    else { const c = ps.filter(p => p.mode === "CHEQUE"), last = c[c.length - 1];
      if (last && last.status === "BOUNCED" && r.state !== "NOT_COLLECTED") r.state = "BOUNCED"; }
    return r; };
  // TO ACT (the 🔔 alert): to collect or collected-not-posted, expected today or before
  const toAct = r => (isOpen(r) || isCol(r)) && shown(r) <= today();
  const SHOW = [["all", "All states"], ["act", "To act (till today)"], ["open", "To collect"], ["col", "Collected / Realised (to post)"], ["pp", "Postponed"], ["nc", "Marked NC"], ["posted", "Posted"]];
  const showOk = (ui, r) => ({ all: true, act: toAct(r), open: isOpen(r), col: isCol(r), pp: r.state === "POSTPONED", nc: r.state === "NOT_COLLECTED", posted: r.state === "COLLECTED" || r.state === "ADJUSTED" })[ui.show] ?? true;
  // the date it is expected (a due rescheduled AWAY from the week shows on its own date, with "→ new date")
  const shown = r => r.state === "POSTPONED" ? r.due_date : r.expect_on || r.due_date;

  // ONE LOAD, ONE DRAW (owner, 28/12/2026: "no flickering, no performance impact, users work on this most of the time"):
  // the 5 reads go out together and the screen is drawn ONCE when all are in, so tabs / counts / rows never reshuffle as
  // each arrives. A load in flight is never started again (before, every early reply redrew the screen, the redraw
  // started all 5 reads again, and they piled up while dues_list was still running). After an action only the reads it
  // changes are made again (parts), the old list stays on screen until the new one is in.
  //   data = dues_list, past = dues_list_past, wl = loan_work_lists, wo = loan_wo_ids, fu = rpt_followup
  function load(ui, co, force, parts) {
    const to = addDays(ui.from, 6), key = co.id + ":" + ui.from;
    if (!force && ui.key === key && (ui.data || ui.loading === key)) return;
    const quiet = force === "quiet" && ui.key === key && ui.data;
    ui.key = key; ui.err = "";
    if (!quiet) { ui.data = null; ui.fu = null; ui.past = null; parts = null; }
    ui.loading = key;
    const want = k => !parts || parts.includes(k), none = Promise.resolve(null);
    const run = p => p.then(x => x, e => ({ error: e }));
    // the loans' follow-up status only for the loans on this list (rpt_followup_for, migration 166): ONE run of the report
    // (the whole company's would be read in pages of 1000, the report worked out again for each page)
    Promise.all([
      want("data") ? run(sb.rpc("dues_list", { p_company: co.id, p_from: ui.from, p_to: to })) : none,
      want("past") ? run(sb.rpc("dues_list_past", { p_company: co.id, p_from: ui.from, p_to: to })) : none,
      want("wl") ? run(sb.rpc("loan_work_lists", { p_company: co.id })) : none,
      want("wo") ? run(sb.rpc("loan_wo_ids", { p_company: co.id })) : none
    ]).then(([d, pa, wl, wo]) => {
      const ids = [...new Set([...((d ? d.data : ui.data) || []), ...((pa ? pa.data : ui.past) || [])].map(r => r.loan_id))];
      return (want("fu") && ui.key === key ? run(sb.rpc("rpt_followup_for", { p_company: co.id, p_ason: asOn(ui), p_loans: ids }))
        .then(x => x && x.error ? run(sb.rpc("rpt_followup", { p_company: co.id, p_ason: asOn(ui) })) : x) : none).then(fu => [d, pa, wl, wo, fu]);
    }).then(([d, pa, wl, wo, fu]) => {
      if (ui.key !== key) return;                          // another week was chosen meanwhile
      const err = [d, pa].map(x => x && x.error).find(Boolean); if (err) ui.err = niceError(err);
      if (d) ui.data = (d.data || []).map(pendState);
      if (pa) ui.past = pa.data || [];
      if (wl) ui.wl = new Map((wl.data || []).map(x => [x.loan_id, x]));
      if (wo) ui.wo = new Set((wo.data || []).map(x => x.loan_id));
      if (fu) ui.fu = new Map((fu.data || []).map(x => [x.loan_id, x]));
      if (!ui.data) ui.data = []; if (!ui.past) ui.past = [];
      if (ui.loading === key) ui.loading = null;
      // the 🔔 = exactly this week's Weekly monitoring tab with Show "To act", all lines, all loans (owner, 28/12/2026)
      if (window.duesAlertFrom && ui.fu) { const a = Object.assign({}, ui, { show: "act", line: "", npaF: "all", _wkSrc: null });
        const ids = new Set(a.data.filter(r => (!a.wo || !a.wo.has(r.loan_id)) && showOk(a, r) && listOf(a, r) === "WEEKLY").map(r => r.loan_id));   // the 🔔 = Due this week only (owner)
        window.duesAlertFrom(co.id, ui.from, ids.size, new Set(a.data.filter(r => ids.has(r.loan_id) && (r.state0 || r.state) === "CHEQUE" && showOk(a, r)).map(r => r.loan_id)).size); }
      if (state.view === "dueslist") render(); });
  }
  // the loan's follow-up status: a coloured label, its suggested text as the tip
  const fuCell = (ui, r) => { const x = ui.fu && ui.fu.get(r.loan_id); if (!x) return ui.fu ? "" : "…";
    const t = fuText(x); return h("span", { class: "fu-st " + fuCls(x), title: t.t + (t.todo ? " → " + t.todo : "") }, fuLabel(x)); };
  // NPA ON THE DUES LIST (owner: "Past dues -> why is the NPA mark not there? Also give a filter to segregate NPAs"):
  // the follow-up status (rpt_followup, loaded alongside) says which loans are NPA (by days or marked by hand);
  // the customer gets a red "NPA" tag and the "Loans" filter shows All / Live only / NPA only
  const isNpa = (ui, r) => { const x = ui.fu && ui.fu.get(r.loan_id); return !!(x && x.npa); };
  // three states (migration 158): NPA (old arrears AND stopped paying, or marked by hand), Old arrears (old arrears but
  // still paying now and then: never shown as NPA), Live
  // 181 THREE STATES (owner: "all filters should be based on this category only"; Old arrears dropped): Live / Arrears /
  // NPA by the closing date (followup.js fuCat: Arrears = closing date passed, not yet NPA)
  const isOld = (ui, r) => { const x = ui.fu && ui.fu.get(r.loan_id); return !!(x && fuCat(x) === "ARR"); };
  const stOf = (ui, id) => { const x = ui.fu && ui.fu.get(id); return !x ? "live" : { NPA: "npa", ARR: "arr", LIVE: "live" }[fuCat(x)]; };
  const NPAF = [["all", "All loans"], ["live", "Live only"], ["arr", "Arrears only"], ["npa", "NPA only"]];
  const npaOk = (ui, r) => !(ui.wo && ui.wo.has(r.loan_id)) && (!ui.fu || !ui.npaF || ui.npaF === "all" || ui.npaF === stOf(ui, r.loan_id));
  // the Follow-up column now starts with the state (NPA / Old arrears / Live), so the name tag only marks NPA, as a short reminder
  const custCell = (ui, r) => r._tot ? r.customer : r._sub ? h("span", { class: "s", title: "An older unpaid due of " + r.customer }, "↳ " + r.customer) : h("span", {}, r._sub && h("span", { class: "dl-tg", title: "An older unpaid due of this loan" }, "↳ "), custCell0(ui, r),
    // LOAN DETAIL FROM EVERY LIST (owner: "add an icon or link (small) to see loan details in all list"; the pop-ups no
    // longer carry Loan detail / Loan ledger)
    loanBtn(h, () => { if (state.company) loanLink(ui, state.company, r, "detail"); }, r.customer));
  const custCell0 = (ui, r) => isNpa(ui, r)
    ? h("span", {}, r.customer, h("small", { class: "dl-npa", title: "NPA loan: marked NPA, or closing date more than the NPA days ago" }, " NPA"))
    : isOld(ui, r) ? h("span", {}, r.customer, h("small", { class: "dl-npa dl-old", title: "Arrears: past its closing date (last due), not yet NPA" }, " Arrears"))
    : r.customer;
  const setWeek = (ui, f) => { ui.from = f; ui.data = null; render(); };
  // THE THREE LISTS (owner, 27/12/2026: "Weekly Monitoring, Past Dues worth Monitoring, NPA - Recovery ... easy way to
  // switch it across the list with activity log ... any due under weekly monitoring with existing past dues always in
  // Weekly Monitoring with some symbol - together"; migration 161). A loan is in ONE list:
  //   Weekly monitoring  on this week's dues list (a due this week, NPA or not; Old arrears; moved here) with ALL its
  //                      unpaid older dues, marked ⏪ (dues_list together)
  //   NPA – Recovery     moved here by hand (also marked NPA), or NPA (no payment for more than the NPA days)
  //   Past dues          the rest of the loans behind
  const LISTS = [["WEEKLY", "Weekly monitoring"], ["PAST", "Past dues"], ["NPA", "NPA – Recovery"]];
  const listName = k => k === "REST" ? "Weekly monitoring · Rest" : k === "WEEKLY" ? "Weekly monitoring · Due this week" : (LISTS.find(x => x[0] === k) || [])[1] || "";
  // PAYING RECENTLY (migration 170): the loans dues_list brought in for an unpaid past due and a receipt within the last
  // N days (Settings > Loans > Paying recently, standard 30); rows carry oa
  const oaIds = ui => { if (ui._oaSrc !== ui.data) { ui._oaSrc = ui.data; ui._oa = new Set((ui.data || []).filter(r => r.oa).map(r => r.loan_id)); } return ui._oa; };
  // the loans with a due IN the week (a row not marked together); a loan brought in only for its older dues (Old arrears,
  // moved here by hand) is not "on the week's list" by itself (owner, 28/12/2026: an NPA loan with no due in the week
  // showed on Weekly monitoring)
  const weekIds = ui => { if (ui._wkSrc !== ui.data) { ui._wkSrc = ui.data; ui._wk = new Set((ui.data || []).filter(r => !r.together).map(r => r.loan_id)); } return ui._wk; };
  // OLD ARREARS LIST (owner, 28/12/2026: "Separate the list -> Old Arrears started paying -> remove from Weekly
  // Monitoring list"): a loan in Old arrears (oldest unpaid due older than the NPA days, but a receipt within them) shows
  // on its own tab, not on Weekly monitoring, even with a due this week; moved by hand to Weekly monitoring (rescheduled)
  // or Past dues it goes there
  // WEEKLY MONITORING, TWO TABS (owner, 28/12/2026: "Weekly monitoring 2 tabs - a due this week & Rest"; migration 170):
  //   WEEKLY  Due this week: a due falls in the week (with its past dues in the Past column)
  //   REST    Rest: 🔄 paying recently (an unpaid past due, a receipt within the last N days) and ✋ moved here by hand,
  //           with no due in the week
  // (the Old arrears tab is gone: those loans are 🔄 on Rest, or on Due this week when a due falls in the week)
  const restWhy = (ui, id) => { const w = ui.wl && ui.wl.get(id); return w && w.list === "WEEKLY" ? "hand" : oaIds(ui).has(id) ? "pay" : ""; };
  const listOf = (ui, r) => { const w = ui.wl && ui.wl.get(r.loan_id);
    if (w && w.list === "NPA") return "NPA";
    if (weekIds(ui).has(r.loan_id)) return "WEEKLY";
    if (w && w.list === "WEEKLY") return "REST";
    if (oaIds(ui).has(r.loan_id) && !(w && w.list === "PAST")) return "REST";
    if (w && w.list === "PAST") return "PAST";
    return isNpa(ui, r) ? "NPA" : "PAST"; };
  // the tab counts: the loans the table shows for that list (the same Line / Loans / Show choice, written-off loans left out)
  const wkLoans = (ui, k) => new Set((ui.data || []).filter(r => (!ui.line || (r.line_name || "(no line)") === ui.line) && showOk(ui, r) && npaOk(ui, r) && listOf(ui, r) === k).map(r => r.loan_id)).size;
  const hasPast = (ui, id) => (ui.data || []).some(x => x.loan_id === id && x.together);
  // MOVE TO (one loan or the ticked ones): Weekly monitoring / Past dues / NPA – Recovery with a note; every move goes in
  // the Activity log; NPA – Recovery (administrator / manager) also marks the loan NPA by hand
  function openMove(ui, co, rows) {
    const back = document.activeElement; let el = null, to = "", busy = false;
    const close = () => { if (el) el.remove(); el = null; if (back && back.isConnected) back.focus({ preventScroll: true }); };
    const cur = rows.length === 1 ? listOf(ui, rows[0]) : null, w1 = rows.length === 1 && ui.wl && ui.wl.get(rows[0].loan_id);
    const err = h("div", { class: "err-s" }), info = h("div", { class: "s lr-assume" });
    const ta = h("textarea", { class: "fu-note", rows: 2, placeholder: rows.length > 1 ? "One note for all (needed): why they move, e.g. OTS agreed / rescheduled" : "Note (needed): why it moves, e.g. OTS agreed / rescheduled" });
    const TIP = { WEEKLY: "Work it every week: all its unpaid dues show on this week's list, together (⏪), until paid. Use it for a rescheduled loan expecting payments in the coming weeks.",
      PAST: "Watch it on Past dues (decide: Outcome, Note, Write off). A loan with a due this week still shows on Weekly monitoring for that week.",
      NPA: "Recovery (OTS, legal, settlement): it leaves Weekly monitoring and Past dues, and the loan is marked NPA by hand (counted in the NPA report). Moving it out later sets NPA back to automatic." };
    const chips = h("span", { class: "dl-by" }, LISTS.filter(([k]) => k !== cur && (k !== "NPA" || canRemove())).map(([k, t]) => h("button", { class: "mini", "data-k": k, onclick: e => {
      to = k; chips.querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.k === k)); info.textContent = TIP[k]; info.style.display = ""; ta.focus(); } }, t)));
    info.style.display = "none";
    const go = async () => { if (busy) return; if (!to) { err.textContent = "Choose the list."; return; } if (!ta.value.trim()) { err.textContent = "Type a note: why it moves."; ta.focus(); return; }
      busy = true; const { data, error } = await sb.rpc("loan_work_move", { p_company: co.id, p_loans: rows.map(r => r.loan_id), p_list: to, p_note: ta.value.trim() }); busy = false;
      if (error) { err.textContent = niceError(error); return; }
      if (ui.tk) rows.forEach(r => ui.tk.delete(r.loan_id));
      if (toast) toast("Moved to " + listName(to) + ": " + data + (data === 1 ? " loan" : " loans") + " · in the Activity log");
      close(); load(ui, co, "quiet"); };
    const body = h("div", { class: "fu-clr" },
      rows.length > 1 && h("div", { class: "s dl-blist" }, rows.slice(0, 8).map(r => r.customer).join(", ") + (rows.length > 8 ? " and " + (rows.length - 8) + " more" : "")),
      cur && h("div", { class: "s" }, "Now in ", h("b", {}, listName(cur)), w1 ? " · moved by " + (w1.by_name || "?") + " on " + fDs(String(w1.at).slice(0, 10)) + ": " + w1.note : ""),
      h("div", { class: "dl-frow" }, h("label", { class: "s" }, "Move to"), chips), info, ta, err,
      h("div", { class: "row" }, h("button", { class: "btn sec", onclick: close }, "Cancel"), h("button", { class: "btn", onclick: go }, "Move")));
    el = popup(h, { title: "Move to · " + (rows.length === 1 ? rows[0].customer : rows.length + " loans"), sub: "Weekly monitoring / Past dues / NPA – Recovery: every move is in the Activity log", body, cls: "dl-big", onClose: close });
    document.body.append(el); guard(el); setTimeout(() => { const b = chips.querySelector("button"); if (b) b.focus(); }, 0);
  }

  // ---------- one row's actions (standard pop-up) ----------
  let pop = null;
  // LOAN LINKS (owner: "Loan ledger / Loan dues status popup link for each loan"): the loan's DUES STATUS (each due, paid,
  // paid on, late) and its LEDGER (every receipt), the Loan reports pop-ups, as on the list's date (today, or the week's end
  // for a later week: the same as-on as Overdue / Balance); one rpt_loan_detail call per opening, nothing loaded before
  const asOn = ui => { const e = addDays(ui.from, 6), t = today(); return e > t ? e : t; };
  const odCell = r => { const od = N(r.overdue), sh = Math.min(N(r.short), od);
    if (od <= 0) return "";
    if (sh >= od) return h("span", { class: "s", title: "A small short within the Settings tolerance: counted as paid, still to collect" }, "short " + M(sh));
    return [h("span", { class: "neg" }, M(od)), sh > 0 ? h("small", { class: "s", title: "Includes a small short within the tolerance" }, " incl. short " + M(sh)) : null]; };
  const loanLink = (ui, co, r, kind) => loanPop(env, kind, r, asOn(ui), co.id);
  // ---------- DUES LIST PAYMENTS (migration 142): the pre-collection sheet; nothing posts from here ----------
  // a due's payments (cheques / RTGS / cash) and their state; Cleared ones are LOADED by the Collections screen's
  // "Dues this week" strip, which posts them on Save; a payment on a saved sheet reads Posted
  // CLEARED reads "Realised" for a cheque and "Collected" for cash / RTGS (migration 160): both = collected, pending post
  const PST = { EXPECTED: "Expected", IN_HAND: "In hand", PRESENTED: "Presented", CLEARED: "Realised", HELD: "Held – client asked", BOUNCED: "Bounced", RETURNED: "Returned to client" };
  const BY_PICK = ["Line person", "Office", "Other company"];
  const PMODE = { CHEQUE: "Cheque", RTGS: "RTGS", CASH: "Cash" };
  const pst = p => p.posted_on ? "Posted " + fDs(p.posted_on) : p.status === "CLEARED" && p.mode !== "CHEQUE" ? "Collected" : p.status === "CLEARED" ? "Realised" : PST[p.status] || p.status;
  const pcls = p => p.posted_on || p.status === "CLEARED" ? "cp-ok" : p.status === "BOUNCED" || p.status === "HELD" ? "neg" : p.status === "RETURNED" ? "s" : null;
  const live = p => p.status !== "BOUNCED" && p.status !== "RETURNED";   // still counted towards the due
  let bankList = null;   // bank books for "Presented into", read once per visit, only when a payment form opens
  const banks = async () => { if (bankList) return bankList;
    const { data } = await sb.from("ledger_accounts").select("id,name").eq("kind", "Bank").eq("active", true).order("name"); bankList = data || []; return bankList; };
  const closePop = () => { if (pop) { pop.el.remove(); const b = pop.back; pop = null; if (b && b.isConnected) b.focus({ preventScroll: true }); } };
  async function act(ui, co, r, action, args, msg) {
    const { error } = await sb.rpc("dues_list_set", { p_company: co.id, p_loan: r.loan_id, p_due_no: r.due_no, p_action: action,
      p_date: args.date || null, p_cheque_no: args.chq || null, p_bank: args.bank || null, p_note: args.note || null });
    if (error) { if (pop && pop.errEl) pop.errEl.textContent = niceError(error); return false; }
    closePop(); if (toast) toast(msg); load(ui, co, "quiet", ["data"]); return true;
  }
  // DOUBLE-CLICK GUARD (owner: "double click straight go to cheque some times"): the grid opens the pop-up on a second
  // click of the same cell, so the next click of a double-click could land on a button under the mouse; a pop-up's
  // buttons and its backdrop take no click for its first half second (only ✕ does)
  const guard = el => { const t0 = Date.now(); el.addEventListener("click", e => { if (Date.now() - t0 < 500 && !e.target.closest(".cp-hd button")) { e.preventDefault(); e.stopPropagation(); } }, true); };
  function openRow(ui, co, r) {
    closePop(); const t0 = Date.now();
    const back = document.activeElement, st = ST[r.state] || [r.state, ""];
    let mode = null;   // null = the action buttons; "chq" / "nc" / "pp" / "pay" = its small form
    const pays = r.pays || [];
    let pv = null;     // the payment being typed (mode "pay")
    const openPay = async p => {
      const sumLive = pays.filter(live).reduce((a, x) => a + N(x.amount), 0);
      pv = p ? { id: p.id, mode: p.mode, chq: p.cheque_no || "", bank: p.bank || "", amount: String(N(p.amount)), status: p.status, date: p.status_on || "", ledger: p.ledger_id || "", note: p.note || "", by: p.by || "", posted: p.posted_on }
        : { id: null, mode: "CHEQUE", chq: pays.length ? "" : r.descr || "", bank: "", amount: String(Math.max(0, Math.round(N(r.to_pay) - sumLive)) || ""), status: "EXPECTED", date: "", ledger: "", note: "", by: "" };
      pv.pr = r.pr_name || "";
      mode = "pay"; await banks(); draw(); };
    // 3rd way (owner): money collected by the line person / office / another company, part or full: cash, Collected today
    const openCollected = async full => { await openPay(null); Object.assign(pv, { mode: "CASH", chq: "", status: "CLEARED", date: today(), by: "Line person",
      amount: full ? String(Math.max(0, Math.round(left(r)))) || "" : "" }); draw();
      if (!full) setTimeout(() => { const i = pop && pop.el.querySelector(".dl-form input.amt"); if (i) i.focus(); }, 0); };
    // the 3 cheque steps (owner): Presented (cheque no = Desc, under the Pr.Name, today), then Realised or Bounced
    const chqPay = () => pays.filter(p => p.mode === "CHEQUE" && !p.posted_on && live(p)).pop() || pays.filter(p => p.mode === "CHEQUE" && !p.posted_on).pop();
    const openStep = async st => { const p = chqPay();
      if (p && (st !== "PRESENTED" || p.status !== "BOUNCED")) await openPay(p); else await openPay(null);
      Object.assign(pv, { mode: "CHEQUE", status: st, date: today() });
      if (!pv.id) Object.assign(pv, { chq: r.descr || r.cheque_no || "", amount: String(Math.max(0, Math.round(left(r)))) || "" });
      draw(); };
    // CHEQUE NO / PR.NAME BACK TO LOAN ENTRY (owner: "filling Cheque no and Pr.Name should update Loan entry too",
    // migration 162): the due line's Desc = the cheque no, Pr.Name = the name it is presented under
    const lineBack = async (chq, pr) => {
      const d = chq != null && String(chq).trim() !== String(r.descr || "") ? String(chq).trim() : null, n = pr != null && String(pr).trim() !== String(r.pr_name || "") ? String(pr).trim() : null;
      if (d == null && n == null) return null;
      const { error } = await sb.rpc("due_line_info", { p_company: co.id, p_loan: r.loan_id, p_due_no: r.due_no, p_descr: d, p_pr_name: n });
      return error ? niceError(error) : null; };
    const savePay = async () => {
      if (pv.mode === "CHEQUE" && ["PRESENTED", "CLEARED", "BOUNCED"].includes(pv.status) && !String(pv.chq || "").trim()) { errEl.textContent = "Type the cheque no (it is saved to the due line's Desc in Loan entry too)."; return; }
      const { error } = await sb.rpc("due_pay_save", { p_company: co.id, p_id: pv.id, p_loan: r.loan_id, p_due_no: r.due_no, p_mode: pv.mode, p_cheque_no: pv.chq || null, p_bank: pv.bank || null,
        p_amount: Math.round(N(String(pv.amount).replace(/,/g, ""))), p_status: pv.status, p_date: pv.date || null, p_ledger: pv.status === "PRESENTED" || pv.status === "CLEARED" ? pv.ledger || null : null, p_note: pv.note || null, p_by: pv.by || null });
      if (error) { errEl.textContent = niceError(error); return; }
      const e2 = pv.mode === "CHEQUE" ? await lineBack(pv.chq, pv.pr) : null;
      closePop(); if (toast) toast("Payment saved: " + r.customer + (pv.status === "CLEARED" ? (pv.mode === "CHEQUE" ? " · Realised" : " · Collected") + ", post it on Collections (F7)" : pv.status === "PRESENTED" ? " · Presented" : pv.status === "BOUNCED" ? " · Bounced" : "")
        + (e2 ? " · Loan entry not updated: " + e2 : pv.mode === "CHEQUE" ? " · cheque no / Pr.Name in Loan entry" : "")); load(ui, co, "quiet", ["data"]);
    };
    const delPay = async () => {
      const { error } = await sb.rpc("due_pay_delete", { p_company: co.id, p_id: pv.id });
      if (error) { errEl.textContent = niceError(error); return; }
      closePop(); if (toast) toast("Payment removed: " + r.customer); load(ui, co, "quiet", ["data"]);
    };
    const v = { chq: r.cheque_no || "", bank: r.cheque_bank || "", note: "", date: r.expect_on && r.expect_on > shown(r) ? r.expect_on : addDays(shown(r) < ui.from ? ui.from : shown(r), 7) };
    const errEl = h("div", { class: "err-s" });
    // POSTPONE RULES (migration 141): a note is needed; an agent may move the due at most N days after its due date
    const ppRule = () => { const n = Number(getDisplay().ppdays ?? 14), ag = state.me && state.me.role === "agent";
      return h("div", { class: "s" }, ag && n > 0 ? "You can postpone up to " + n + " days after the due date (" + fD(r.due_date) + " → at most " + fD(addDays(r.due_date, n)) + "); a later date needs a manager."
        : "A note is needed." + (n > 0 ? " Agents can postpone up to " + n + " days after the due date." : "")); };
    const field = (label, el) => h("label", { class: "dl-f" }, h("span", { class: "s" }, label), el);
    const inp = (k, ph, max) => h("input", { value: v[k], placeholder: ph, maxlength: max, oninput: e => { v[k] = e.target.value; },
      onkeydown: e => { if (e.key === "Enter") { e.preventDefault(); go(); } } });
    const go = () => {
      if (mode === "chq") { lineBack(v.chq, null).then(e => { if (e && toast) toast("Loan entry not updated: " + e); }); act(ui, co, r, "CHEQUE", v, "Cheque in hand: " + r.customer + " · cheque no in Loan entry"); }
      else if (mode === "nc") act(ui, co, r, "NOT_COLLECTED", v, "Not collected: " + r.customer);
      else if (mode === "pp") { if (!v.note.trim()) { errEl.textContent = "Type a note: what the customer said and agreed (needed to postpone)"; const n = pop && pop.el.querySelector(".dl-form input:not(.dtb-in)"); if (n) n.focus(); return; }
        act(ui, co, r, "POSTPONE", v, "Postponed to " + fD(v.date) + ": " + r.customer); }
      else if (mode === "note") act(ui, co, r, "NOTE", v, (v.note.trim() ? "Note saved: " : "Note cleared: ") + r.customer);
      else if (mode === "pay") savePay();
    };
    const btn = (t, k, f, cls) => { const i = Math.max(0, t.toLowerCase().indexOf(k.toLowerCase()));
      return h("button", { class: "btn" + (cls ? " " + cls : ""), title: "Key " + k, "data-k": k.toLowerCase(), onclick: f }, t.slice(0, i), h("u", {}, t.slice(i, i + 1)), t.slice(i + 1)); };
    const body = () => {
      if (!can()) return h("div", { class: "s" }, "You can see this list; your role cannot change it.");
      if (mode === "pay") {
        const pin = (k, ph, max, x) => h("input", Object.assign({ value: pv[k], placeholder: ph, maxlength: max, oninput: e => { pv[k] = e.target.value; },
          onkeydown: e => { if (e.key === "Enter") { e.preventDefault(); go(); } } }, x || {}));
        const sel = (k, opts, redraw) => h("select", { onchange: e => { pv[k] = e.target.value; if (redraw) draw(); } }, opts.map(([val, t]) => h("option", { value: val, selected: pv[k] === val }, t)));
        const sts = Object.keys(PST).filter(k => pv.mode === "CHEQUE" || k === "EXPECTED" || k === "CLEARED").map(k => [k, k === "CLEARED" && pv.mode !== "CHEQUE" ? "Collected" : PST[k]]);
        const dl = { PRESENTED: "Presented on", CLEARED: pv.mode === "CHEQUE" ? "Realised on" : "Collected on", HELD: "Client promised by", BOUNCED: "Bounced on", RETURNED: "Returned on", IN_HAND: "Received on" }[pv.status];
        const form = [field("Mode", sel("mode", Object.entries(PMODE), true)), pv.mode === "CHEQUE" && field("Cheque no", pin("chq", "Cheque number", 30)),
          pv.mode === "CHEQUE" && field("Pr.Name (presented under)", pin("pr", "The name it is presented under", 60)),
          pv.mode !== "CASH" && field("Bank", pin("bank", "Customer's bank", 60)), field("Amount", pin("amount", "Amount", 14, { inputmode: "numeric", class: "amt" })),
          field("Status", sel("status", sts, true)), dl && field(dl, dateBox(h, { key: "dl-pd", value: pv.date || "", self: true, onChange: d => { pv.date = d; }, onEnter: () => go() })),
          (pv.status === "PRESENTED" || pv.status === "CLEARED") && pv.mode !== "CASH" && bankList.length > 0 && field("Into our bank book", sel("ledger", [["", "—"]].concat(bankList.map(b => [b.id, b.name])))),
          // who has the money (migration 160): line person / office / another company, or a name
          field("Collected by", h("span", { class: "dl-by" }, pin("by", "Who collected it (e.g. Line person Ravi)", 60, { list: "dl-by-l" }),
            h("datalist", { id: "dl-by-l" }, BY_PICK.map(t => h("option", { value: t }))),
            BY_PICK.map(t => h("button", { type: "button", class: "mini" + (pv.by === t ? " on" : ""), onclick: () => { pv.by = t; draw(); } }, t)))),
          field(pv.status === "HELD" ? "Note (needed)" : "Note", pin("note", pv.status === "HELD" ? "Why held, what the client promised" : "Note (optional)", 200))];
        return h("div", {}, h("div", { class: "dl-form" }, form), errEl,
          pv.posted && h("div", { class: "s" }, "Posted in the Collections of " + fD(pv.posted) + ": only the cheque no, bank, date and note can change here."),
          h("div", { class: "s" }, "Realised / Collected: the Collections screen loads it (F7 Dues this week); it reads Posted once that sheet is saved." + (pv.mode === "CHEQUE" ? " The cheque no and Pr.Name are saved to the due line in Loan entry (Desc / Pr.Name) too." : "")),
          h("div", { class: "cs-btns" }, h("button", { class: "btn sec", onclick: () => { mode = null; draw(); } }, "Back"),
            pv.id && !pv.posted && h("button", { class: "btn sec", onclick: delPay }, "Remove"), h("button", { class: "btn", onclick: go }, "Save payment")));
      }
      if (mode) {
        const form = mode === "chq" ? [field("Cheque no", inp("chq", "Cheque number", 30)), field("Bank", inp("bank", "Bank", 60)), field("Note", inp("note", "Note (optional)", 200))]
          : mode === "nc" ? [field("Note", inp("note", "Why (optional)", 200))]
          : mode === "note" ? [field("Note", inp("note", "A note on this due (empty = clear it)", 200))]
          : [field("New date", dateBox(h, { key: "dl-pp", value: v.date, self: true, onChange: d => { v.date = d; }, onEnter: () => go() })), field("Note (needed)", inp("note", "What the customer said / agreed, who called", 200)), ppRule()];
        return h("div", { class: "dl-form" }, form, errEl, h("div", { class: "cs-btns" }, h("button", { class: "btn sec", onclick: () => { mode = null; draw(); } }, "Back"),
          h("button", { class: "btn", onclick: go }, mode === "chq" ? "Save cheque" : mode === "nc" ? "Mark NC" : mode === "note" ? "Save note" : "Postpone")));
      }
      const b = [];
      // PART PAYMENT (owner: "how to handle part payment?"): a Part posted row stays to collect for what is LEFT; the
      // same actions apply to the rest: Cheque collected, Not collected (Marked NC), Postpone the rest to a date
      // THE STEPS (owner): a cheque line (Desc = cheque no) → Presented → Realised or Bounced; the rest → Collected or
      // Part collected (cash or RTGS, by the line person / office / another company); a bounced cheque can be paid in cash
      const chqL = isChqLine(r), canCol = isOpen(r) || r.state === "NOT_COLLECTED" || r.state === "POSTPONED";
      if (r.state === "PRESENTED") b.push(btn("Realised", "I", () => openStep("CLEARED")), btn("Bounced", "O", () => openStep("BOUNCED"), "sec"));
      // (owner: "current imported data all desc field is empty, so only at setting the status we can decide whether it
      // is cheque or not"): every open line offers both; a line with a cheque no (Desc) starts with Presented
      else if (canCol) {
        const pres = btn(r.state === "BOUNCED" ? "Presented again" : "Presented", "S", () => openStep("PRESENTED"), chqL ? "" : "sec");
        const col = [btn("Collected", "O", () => openCollected(true), chqL ? "sec" : ""), btn("Part collected", "Y", () => openCollected(false), "sec")];
        if (chqL) b.push(pres, ...col); else b.push(...col, pres); }
      if (isOpen(r) && !chqL) b.push(btn("Cheque in hand", "C", () => { mode = "chq"; draw(); }, "sec"));
      if (isOpen(r) && r.state !== "PRESENTED") b.push(btn("Not collected", "N", () => { mode = "nc"; draw(); }, "sec"));
      if (isOpen(r) || r.state === "POSTPONED") b.push(btn(r.state === "PART" || r.state === "PART_ADJ" ? "Postpone the rest" : "Postpone", "P", () => { mode = "pp"; draw(); }, "sec"));
      if ((r.state0 || r.state) === "CHEQUE" || (r.state0 || r.state) === "NOT_COLLECTED") b.push(btn((r.state0 || r.state) === "CHEQUE" ? "Undo cheque in hand" : "Undo marked NC", "U", () => act(ui, co, r, "UNDO", {}, "Undone: " + r.customer), "sec"));
      else if (r.added || r.expect_on) b.push(btn(r.added ? "Take off the list" : "Undo postpone", "U", () => act(ui, co, r, "UNDO", {}, (r.added ? "Taken off: " : "Postpone undone: ") + r.customer), "sec"));
      // NOTES (owner: "how to add notes"): on every row, whatever its state
      b.push(btn("Text note", "T", () => { v.note = r.note || ""; mode = "note"; draw(); }, "sec"));
      b.push(btn("A payment", "A", () => openPay(null), "sec"));
      if (canAct()) b.push(btn("Move to…", "M", () => { closePop(); openMove(ui, co, [r]); }, "sec"));
      // (owner, 28/12/2026: "in all the pop-ups remove the buttons Dues status / Receipts": the 📄 Loan pill on the row opens them)
      const sumBy = st => pays.filter(st).reduce((a, x) => a + N(x.amount), 0);
      const payBox = pays.length > 0 && h("div", { class: "dl-pays" },
        h("table", { class: "cp-t" }, h("thead", {}, h("tr", {}, h("th", {}, "Payment"), h("th", { class: "n" }, "Amount"), h("th", {}, "Status"), h("th", {}, "Note"))),
          h("tbody", {}, pays.map(p => h("tr", { class: !live(p) ? "done" : null, style: "cursor:pointer", title: "Change it", onclick: () => openPay(p) },
            h("td", {}, PMODE[p.mode] + (p.cheque_no ? " " + p.cheque_no : "") + (p.bank ? " · " + p.bank : "")), h("td", { class: "n" }, M(p.amount)),
            h("td", {}, h("span", { class: pcls(p) }, pst(p) + (p.status_on && !p.posted_on && p.status !== "EXPECTED" ? " " + fDs(p.status_on) : "") + (p.bounces > 0 && p.status !== "BOUNCED" ? " · bounced " + p.bounces + "×" : ""))),
            h("td", {}, [p.by ? "by " + p.by : "", p.note || ""].filter(Boolean).join(" · "))))),
          h("tfoot", {}, h("tr", {}, h("td", {}, "Collected"), h("td", { class: "n" }, M(sumBy(p => p.status === "CLEARED"))), h("td", { colspan: 2 }, "of " + M(r.to_pay) + (sumBy(live) < N(r.to_pay) ? " · not covered " + M(N(r.to_pay) - sumBy(live)) : ""))))));
      return h("div", { class: "dl-pin" }, h("div", { class: "cs-btns dl-acts" }, b), payBox, errEl,
        r.state === "PHONE" && h("div", { class: "s" }, "Collected: a phone receipt of this loan is in this week; it reads Posted once approved."),
        (r.state === "PENDING" || r.state === "REALISED" || r.state === "PART_PENDING") && h("div", { class: "s" }, (r.state === "REALISED" ? "Realised " : "Collected ") + M(r.ready_amt) + (r.state === "PART_PENDING" ? " · still to collect " + M(left(r)) : "") + ": post it on the Collections screen (F7 Dues this week)."),
        r.state === "COLLECTED" && h("div", { class: "s" }, "Posted: the saved Collections cover this due."),
        r.state === "ADJUSTED" && h("div", { class: "s" }, "Adjusted: this week's payments cover this due; in the books (Loan detail) the money went to an older due first."),
        r.state === "PART_ADJ" && h("div", { class: "s" }, "Part adjusted: this week's payments cover part of this due; in the books (Loan detail) the money went to an older due first."));
    };
    const note = [r.carried && r.nc_on && "Not collected on " + fD(r.nc_on) + ": stays on the list every week until it is paid or postponed.",
      r.carried && !r.nc_on && "Carried from " + fD(shown(r)) + " (not done yet).", r.pp_count > 0 && "Postponed " + r.pp_count + (r.pp_count === 1 ? " time." : " times."), r.expect_on && r.expect_on !== r.due_date && "Due date " + fD(r.due_date) + "; expected " + fD(r.expect_on) + " (agreed).",
      r.cheque_no && "Cheque " + r.cheque_no + (r.cheque_bank ? " · " + r.cheque_bank : ""), r.note && "Note: " + r.note, r.by_name && "Last change by " + r.by_name].filter(Boolean).join(" ");
    const draw = () => {
      const el = popup(h, { wide: pays.length > 0 || mode === "pay", title: "Due " + r.due_no + "/" + (r.n_dues || "?") + " · " + r.customer,
        sub: "Loan of " + fD(r.loan_date) + " · " + M(r.loan_amount) + " · " + rep6(r).split(" ")[1] + (r.line_name ? " · " + r.line_name : "") + (r.phone ? " · " + r.phone : ""),
        // the key figures in the standard chip line (popup.js draws o.chips only without a body)
        cls: "dl-big", body: h("div", { class: "dl-pb" }, h("div", { class: "cp-chips" }, [["Expected", fD(shown(r)) + " " + dayName(shown(r))], ["Due", M(r.to_pay)], ["State", st[0], r.state === "NOT_COLLECTED" ? "neg" : null],
            r.paid_week > 0 && [r.state === "ADJUSTED" || r.state === "PART_ADJ" ? "Adjusted this week" : "Posted this week", M(r.paid_week)], (r.state === "PART" || r.state === "PART_ADJ") && ["Left", M(left(r)), "neg"]].filter(Boolean).map(([l, x, c]) => h("span", { class: c || null }, l + " ", h("b", {}, x)))),
          body(), note && h("div", { class: "s dl-pnote" }, note)), onClose: closePop });
      if (pop) pop.el.replaceWith(el);
      pop = { el, back, errEl };
      if (!el.isConnected) document.body.append(el);
      el.addEventListener("click", e => { if (Date.now() - t0 < 500 && !e.target.closest(".cp-hd button")) { e.preventDefault(); e.stopPropagation(); } }, true);
      el.addEventListener("keydown", e => { if (mode || e.ctrlKey || e.altKey || e.metaKey || !can()) return;
        const k = e.key.toLowerCase(), hit = [...el.querySelectorAll(".dl-acts button")].find(x => x.dataset.k === k);
        if (hit && "cnptuadrel".includes(k)) { e.preventDefault(); hit.click(); } });
      // the form's first box, else the first action, else ✕ (a selector LIST would take the first in page order: the ✕)
      setTimeout(() => { const f = el.querySelector(".dl-form input") || el.querySelector(".dl-acts button") || el.querySelector(".cp-hd button"); if (f) f.focus(); }, 20);
    };
    draw();
  }

  // ---------- PAST DUES (migration 146; owner: "we need something for past dues which qualify for follow-up with the
  // current / future dues; the system pulls this, then the user can flag it, may remove with notes") ----------
  // one row per loan: the dues dated more than the follow-up grace before the week still not covered (this week's receipts
  // cover this week's due first, only the rest goes to the past dues); Promise (date + note) / Note / Remove (note;
  // administrator / manager; it comes back by itself when the past dues grow) / Undo; Dues status / Ledger
  // DUES MASTER LIST: QUEUES (owner: "Build the dues master list three queues"; migration 155): the past dues are sorted
  // into queues, each looked at at its own pace (first match wins):
  //   Small balance  balance under 10,000 and no receipt for 180 days → close / adjust, not chased for ever
  //   C Recovery     NPA, or no receipt for 90 days → decide once (an OUTCOME with a review date), then only on that date
  //   Slow payers    the dues have ended and it paid within 60 days → a monthly look, not the weekly list
  //   B Chase        live, 2+ dues behind or more than 14 days late → the weekly list (DEFAULT, biggest past dues first)
  //   A Reminder     live, 1 due behind, up to 14 days → the agent's reminder; you only see the count
  //   Parked         an outcome whose review date has not come (back by itself on the date, when it pays, or when it gets worse)
  // rec = the workspace NPA days (Settings > Loans > Flag NPA after; owner set 150): never a fixed 90
  const rpDays = () => Number(getDisplay().rpdays) || 30;
  const QLIM = { late: 14, get rec() { return Number(getDisplay().npa_days) || 90; }, small: 10000, smallDays: 180, slow: 60 };
  // ALL (owner, 28/12/2026: "Past due Queue => Make All"): every loan of Past dues in one list, the first and default choice
  const QS = [["ALL", "All", "Every loan in Past dues (all queues), biggest past dues first; Why starts with its queue"],
    ["B", "B · Chase", "Live, 2 or more dues behind, or more than " + QLIM.late + " days late: the weekly list, biggest past dues first"],
    ["A", "A · Reminder", "Live, 1 due behind, up to " + QLIM.late + " days late: a reminder call or message is enough"],
    ["C", "C · Recovery", () => "NPA, Old arrears, or no receipt for " + QLIM.rec + " days: decide once (Outcome with a review date), biggest balance first"],
    ["S", "Small balance", "Balance under " + nfLoan(QLIM.small) + " and no receipt for " + QLIM.smallDays + " days: close or adjust"],
    ["P", "Slow payers", "The dues have ended but it paid within " + QLIM.slow + " days: look at it once a month"],
    ["W", "On weekly list", "Moved to the weekly list: their old dues are on the Dues list until paid; back here if the promise is broken (2 weeks missed or postponed twice)"],
    ["X", "Parked", "An outcome was recorded: back on its review date, when it pays, or when its past dues grow"]];
  // WEEKLY = "Move to weekly list" (migration 156): the decision that puts the loan's old dues on the Dues list (the active
  // list) on a date; the others PARK the loan with a review date (administrator / manager)
  const OUTC = [["LEGAL", "Legal"], ["SETTLE", "Settlement offer"], ["WO_CAND", "Write-off candidate"], ["SETTLED_OUT", "Settled outside (entry pending)"],
    ["WRONG_DATA", "Wrong data (check against DOS)"], ["WATCH", "Not worth watching weekly"]];
  const outLabel = k => (OUTC.find(x => x[0] === k) || [, k])[1];
  const daysTo = d => d ? Math.round((Date.parse(today()) - Date.parse(d)) / 864e5) : null;
  const noRcpt = r => daysTo(r.last_coll || r.loan_date);
  function queueOf(ui, r) {
    if (r.removed) return r.mark === "WEEKLY" ? "W" : "X";
    const nr = noRcpt(r);
    if (N(r.balance) < QLIM.small && nr >= QLIM.smallDays) return "S";
    if (isNpa(ui, r) || nr >= QLIM.rec) return "C";
    if (r.last_due && r.last_due < ui.from && r.last_coll && nr <= QLIM.slow) return "P";
    if (N(r.whole) >= 2 || (r.since && daysTo(r.since) > QLIM.late)) return "B";
    return "A";
  }
  const whyText = (ui, r) => { const q = queueOf(ui, r), nr = noRcpt(r), late = r.since ? daysTo(r.since) : 0;
    if (q === "W") return "expected " + fDs(r.mark_on);
    if (q === "X") return r.mark === "OUTCOME" ? "review " + fDs(r.review_on) : "removed";
    const bk = r.back_why === "broken" ? "promise broken · " : r.back_why === "off" ? "off the weekly list · " : "";
    return bk + whyQ(ui, r, q, nr, late); };
  const whyQ = (ui, r, q, nr, late) => {
    if (q === "S") return "balance " + M(r.balance) + " · no receipt " + nr + "d";
    // the age of the arrears too (migration 157): "NPA · arrears 2y 10m" when it still pays now and then
    // the state is in the Follow-up column; Why says only the reason (owner: one wording, no repeats)
    if (q === "C") return (r.since ? "behind " + ageWords(daysTo(r.since)) + " · " : "") + (r.last_coll ? (nr >= QLIM.rec ? "no receipt " + nr + "d" : "paid " + nr + "d ago") : "never paid");
    if (q === "P") return "dues ended " + fDs(r.last_due) + " · paid " + nr + "d ago";
    return pastWords(r) + " · " + late + "d late"; };
  const QSORT = { ALL: (a, b) => N(b.past_amt) - N(a.past_amt), B: (a, b) => N(b.past_amt) - N(a.past_amt), A: (a, b) => String(a.since).localeCompare(String(b.since)), C: (a, b) => N(b.balance) - N(a.balance),
    S: (a, b) => N(b.balance) - N(a.balance), W: (a, b) => String(a.mark_on || "").localeCompare(String(b.mark_on || "")), P: (a, b) => String(a.last_coll).localeCompare(String(b.last_coll)), X: (a, b) => String(a.review_on || "").localeCompare(String(b.review_on || "")) };
  const BACK = { review: "review date", paid: "paid since", worse: "past dues grew", broken: "promise broken (2 weeks missed or postponed twice)", off: "no longer on the weekly list" };
  // one loan or MANY (ticked): Promise / Note / Outcome / Undo through due_past_mark
  async function markRun(ui, co, rows, action, o) {
    const { data, error } = await sb.rpc("due_past_mark", { p_company: co.id, p_loans: rows.map(r => r.loan_id), p_pasts: rows.map(r => N(r.past_amt)),
      p_action: action, p_outcome: o.outcome || null, p_date: o.date || null, p_note: o.note || "" });
    if (error) return niceError(error);
    if (ui.tk) rows.forEach(r => ui.tk.delete(r.loan_id));
    if (toast) toast((action === "WEEKLY" ? "Moved to the weekly list" : action === "OUTCOME" ? "Outcome saved" : action === "PROMISE" ? "Promise saved" : action === "UNDO" ? "Marks undone" : "Note saved") + ": " + data + (data === 1 ? " loan" : " loans"));
    load(ui, co, "quiet", ["data", "past"]); return null;
  }
  // the bulk sheet (and the single loan's Outcome): fields by action. OUTCOME starts with "Move to weekly list" (migration
  // 156, also an agent: a date expected and a note; the old dues go on the Dues list on that date); the PARK outcomes
  // (administrator / manager) take a review date
  function openBulk(ui, co, rows, action) {
    const back = document.activeElement; let el = null;
    const close = () => { if (el) el.remove(); el = null; if (back && back.isConnected) back.focus({ preventScroll: true }); };
    const wkEnd = addDays(ui.from, 6), wkDay = today() >= ui.from && today() <= wkEnd ? today() : today() < ui.from ? ui.from : today();
    const o = { outcome: action === "OUTCOME" ? "WEEKLY" : "", date: action === "OUTCOME" ? wkDay : addDays(today(), 1), note: "" };
    const err = h("div", { class: "err-s" }), ta = h("textarea", { class: "fu-note", rows: 2, placeholder: rows.length > 1 ? "One note for all (needed): what was agreed" : "Note (needed): what was agreed", oninput: e => { o.note = e.target.value; } });
    const dateRow = h("div", { class: "dl-frow" }), info = h("div", { class: "s lr-assume" });
    const setDate = v => { o.date = v; const x = el && el.querySelector('.dtb-in[data-dk="dlb-dt"]'); if (x) x.value = fD(v); };
    const qb = list => h("span", { class: "dl-qd" }, list.map(([v, t]) => h("button", { class: "mini", onclick: () => setDate(v) }, t)));
    const fill = () => {   // the date row and the explanation follow the choice
      const wk = o.outcome === "WEEKLY";
      dateRow.replaceChildren(h("label", { class: "s" }, wk ? "Expected on" : action === "OUTCOME" ? "Review on" : "Promised on"),
        dateBox(h, { key: "dlb-dt", value: o.date, onChange: v => { o.date = v; } }),
        action === "OUTCOME" && (wk ? qb([[today(), "Today"], [addDays(monday(today()), 7), "Next week"]]) : qb([[addDays(today(), 30), "1 month"], [addDays(today(), 90), "3 months"], [addDays(today(), 180), "6 months"]])));
      info.textContent = wk ? "Their unpaid old dues go on the Dues list on this date (the weekly work list) and stay there until paid. If they are not paid within 2 weeks, or are postponed twice, the loans come back here marked \u201cpromise broken\u201d."
        : o.outcome ? "The loans are parked: they leave the queues (and the weekly list) until the review date, unless they pay or their past dues grow." : "";
      info.style.display = action === "OUTCOME" && info.textContent ? "" : "none"; };
    const sel = action === "OUTCOME" && h("select", { onchange: e => { const was = o.outcome; o.outcome = e.target.value;
        if ((was === "WEEKLY") !== (o.outcome === "WEEKLY")) o.date = o.outcome === "WEEKLY" ? wkDay : addDays(today(), 30);
        fill(); } },
      h("option", { value: "WEEKLY" }, "Move to weekly list (work it now)"),
      canRemove() && h("optgroup", { label: "Park with a review date" }, OUTC.map(([k, t]) => h("option", { value: k }, t))));
    const go = async () => { if (action === "OUTCOME" && !o.outcome) { err.textContent = "Choose the outcome."; return; }
      const e = await markRun(ui, co, rows, action === "OUTCOME" && o.outcome === "WEEKLY" ? "WEEKLY" : action, o); if (e) err.textContent = e; else close(); };
    const sum = rows.reduce((a, r) => a + N(r.past_amt), 0), bal = rows.reduce((a, r) => a + N(r.balance), 0);
    if (action !== "NOTE" && action !== "UNDO") fill();
    const body = h("div", { class: "fu-clr" },
      rows.length > 1 && h("div", { class: "s dl-blist" }, rows.slice(0, 8).map(r => r.customer).join(", ") + (rows.length > 8 ? " and " + (rows.length - 8) + " more" : "")),
      sel && h("div", { class: "dl-frow" }, h("label", { class: "s" }, "Outcome"), sel),
      action !== "NOTE" && action !== "UNDO" && dateRow, action === "OUTCOME" && info,
      action !== "UNDO" && ta,
      action === "UNDO" && h("div", { class: "s" }, "Their marks are taken off (and any old dues they put on the weekly list); the loans go back to their queues."),
      err, h("div", { class: "row" }, h("button", { class: "btn sec", onclick: close }, "Cancel"),
        h("button", { class: "btn", onclick: go }, action === "OUTCOME" ? "Save" : action === "PROMISE" ? "Save promise" : action === "UNDO" ? "Undo marks" : "Save note")));
    el = popup(h, { title: (action === "OUTCOME" ? "Outcome" : action === "PROMISE" ? "Promise date" : action === "UNDO" ? "Undo marks" : "Note") + " · " + (rows.length === 1 ? rows[0].customer : rows.length + " loans"),
      sub: action === "OUTCOME" ? "Decide once: work it on the weekly list, or park it with a review date" : null,
      chips: [["Past dues", M(sum), "neg"], ["Balance", M(bal)]], body, cls: "dl-big", onClose: close });
    document.body.append(el); guard(el); setTimeout(() => { const f = sel || ta; if (f) f.focus(); }, 0);
  }
  // WRITE OFF FROM THE LIST (owner: "I need to act from the list" for "not worth chasing: write it off"): the same
  // loan_writeoff as Loan reports > Loan detail > Write off… (migration 153), for ONE loan (its pop-up) or the TICKED loans
  // (one date and one reason for all, done one by one; a loan that cannot be written off, e.g. a receipt after the date,
  // is named and the rest go on); administrator only, not in a branch
  const canWo = () => state.me && state.me.role === "admin" && state.company && state.company.company_type !== "BRANCH";
  function openWriteOff(ui, co, rows) {
    const back = document.activeElement; let el = null, busy = false;
    const last = rows.reduce((a, r) => (r.last_coll || "") > a ? r.last_coll : a, "");
    let dt = last > today() ? last : today();
    const close = () => { if (el) el.remove(); el = null; if (back && back.isConnected) back.focus({ preventScroll: true }); };
    const tot = rows.reduce((a, r) => a + N(r.balance), 0);
    const ta = h("textarea", { class: "fu-note", rows: 2, placeholder: "Reason (needed): e.g. small leftover, customer not traceable" }), err = h("div", { class: "err-s" });
    const btn = h("button", { class: "btn" }, "Write off " + (rows.length > 1 ? rows.length + " loans · " : "") + M(tot));
    btn.onclick = async () => { if (busy) return; if (!ta.value.trim()) { err.textContent = "Type the reason."; ta.focus(); return; }
      busy = true; btn.disabled = true; err.textContent = ""; const bad = []; let ok = 0;
      for (const r of rows) { btn.textContent = "Writing off " + (ok + bad.length + 1) + " of " + rows.length + "…";
        const { error } = await sb.rpc("loan_writeoff", { p_loan: r.loan_id, p_date: dt, p_reason: ta.value.trim() });
        if (error) bad.push(r.customer + ": " + niceError(error)); else { ok++; if (ui.tk) ui.tk.delete(r.loan_id); } }
      busy = false; load(ui, co, "quiet", ["data", "past", "wo"]);
      if (toast && ok) toast("Written off: " + ok + (ok === 1 ? " loan" : " loans") + " · see Loan reports > Written off");
      if (bad.length) { err.textContent = (ok ? ok + " written off. " : "") + "Not written off: " + bad.join(" · "); btn.textContent = "Done"; btn.disabled = false; btn.onclick = close; }
      else close(); };
    const body = h("div", { class: "fu-clr" },
      rows.length > 1 && h("div", { class: "s dl-blist" }, rows.slice(0, 8).map(r => r.customer + " " + M(r.balance)).join(", ") + (rows.length > 8 ? " and " + (rows.length - 8) + " more" : "")),
      h("div", { class: "dl-frow" }, h("label", { class: "s" }, "Write-off date"), dateBox(h, { key: "dl-wodt", value: dt, onChange: v => { dt = v; } })),
      h("div", { class: "s lr-assume" }, "The balance leaves the books: Loan write-off Dr / Loan A/C Cr. The customer still owes it: the loan stays in Loan reports > Written off, and anything collected later goes to Bad debts recovered (income). It leaves the Dues list and the live reports. Undo: Loan reports > Loan detail (while nothing was recovered)."),
      ta, err, h("div", { class: "row fu-acts" }, h("button", { class: "btn sec", onclick: close }, "Cancel"), btn));
    el = popup(h, { title: "Write off · " + (rows.length === 1 ? rows[0].customer : rows.length + " loans"),
      sub: rows.length === 1 ? "Loan of " + fD(rows[0].loan_date) + " · " + M(rows[0].loan_amount) + (rows[0].last_coll ? " · last receipt " + fD(rows[0].last_coll) : " · no receipt yet") : null,
      chips: [["Balance to write off", M(tot), "neg"]], body, cls: "dl-big", onClose: close });
    document.body.append(el); guard(el); setTimeout(() => ta.focus(), 0);
  }
  // moving to the weekly list (and the Outcome sheet): admin / manager / agent, not in a branch (change it in the Common company)
  const canAct = () => can() && state.company && state.company.company_type !== "BRANCH";
  const canRemove = () => ["admin", "manager"].includes(state.me && state.me.role) && state.company && state.company.company_type !== "BRANCH";
  const pastWords = r => N(r.whole) >= 1 ? N(r.whole) + (N(r.whole) === 1 ? " due" : " dues") + (N(r.part) > 0 ? " + " + M(r.part) : "") : "part " + M(r.past_amt);
  const markText = r => !r.mark ? "" : r.mark === "WEEKLY" ? "→ Weekly list " + fDs(r.mark_on) + (r.back_why ? " · back: " + BACK[r.back_why] : "") + (r.mark_note ? " · " + r.mark_note : "") : r.mark === "OUTCOME" ? "⚑ " + outLabel(r.outcome) + " · review " + fDs(r.review_on) + (r.back_why ? " · back: " + BACK[r.back_why] : "") + (r.mark_note ? " · " + r.mark_note : "") : r.mark === "PROMISED" ? "Promised " + fDs(r.mark_on) + " · " + (r.mark_note || "") : r.mark === "REMOVED" ? "Removed · " + (r.mark_note || "") : "📝 " + (r.mark_note || "");
  function openPast(ui, co, r) {
    const back = document.activeElement; let el = null, mode = null, dt = r.mark_on || addDays(today(), 1);
    const close = () => { if (el) el.remove(); if (back && back.isConnected) back.focus({ preventScroll: true }); };
    const ta = h("textarea", { class: "fu-note", rows: 2, placeholder: "Note (needed)" }), err = h("div", { class: "err-s" });
    const run = async (action) => {
      const e = await markRun(ui, co, [r], action, { date: action === "PROMISE" ? dt : null, note: ta.value });
      if (e) { err.textContent = e; return; } close(); };
    const btn = (t, on, cls) => h("button", { class: "btn " + (cls || ""), onclick: on }, t);
    const draw = () => {
      const fu = ui.fu && ui.fu.get(r.loan_id), ft = fu ? fuText(fu) : null;
      const body = h("div", { class: "fu-clr" },
        ft && h("div", { class: "s" }, h("span", { class: "fu-st " + fuCls(fu) }, fuLabel(fu)), " ", ft.t, ft.todo ? h("b", { class: "fu-todo" }, " → " + ft.todo) : null),
        r.mark && h("div", { class: "s dl-note" }, markText(r) + (r.mark_by ? " · " + r.mark_by : "")),
        mode && [mode === "PROMISE" && h("div", { class: "row" }, h("label", { class: "s" }, "Promised on"), dateBox(h, { key: "dlp-dt", value: dt, onChange: v => { dt = v; } })),
          ta, err, h("div", { class: "row" }, btn("Cancel", () => { mode = null; draw(); }, "sec"),
            btn(mode === "PROMISE" ? "Save promise" : "Save note", () => run(mode)))],
        !mode && h("div", { class: "row fu-acts" },
          canAct() && btn("Outcome…", () => { close(); openBulk(ui, co, [r], "OUTCOME"); }),
          canAct() && btn("Move to…", () => { close(); openMove(ui, co, [r]); }, "sec"),
          btn("Note", () => { mode = "NOTE"; draw(); }, "sec"),
          canWo() && N(r.balance) > 0 && btn("Write off…", () => { close(); openWriteOff(ui, co, [r]); }, "sec"),
          r.mark && btn("Undo mark", () => run("UNDO"), "sec")));
      const n = popup(h, { title: "Past dues · " + r.customer, sub: "Loan of " + fD(r.loan_date) + " · " + M(r.loan_amount) + " · balance " + M(r.balance),
        chips: [["Past dues", pastWords(r) + " · " + M(r.past_amt), "neg"], ["Since", fD(r.since)], ["Last paid", r.last_coll ? fD(r.last_coll) : "none"],
          N(r.wk_due) > 0 && ["This week", M(r.wk_paid) + " of " + M(r.wk_due)]].filter(Boolean), body, cls: "dl-big", onClose: close });
      if (el) el.replaceWith(n); else { document.body.append(n); guard(n); } el = n; if (mode) setTimeout(() => ta.focus(), 0); };
    draw();
  }
  function pastPage(ui, co, top) {
    const npaV = ui.view === "npa", lk = npaV ? "NPA" : "PAST";
    const all = (ui.past || []).filter(r => (!ui.line || (r.line_name || "(no line)") === ui.line) && !(ui.wo && ui.wo.has(r.loan_id)) && listOf(ui, r) === lk);
    if (!ui.past || !ui.data) return h("div", { class: "gd-page" }, top, h("div", { class: "card s" }, "Loading…"));
    const q = npaV ? "N" : ui.q || "ALL", qn = k => k === "ALL" ? all : all.filter(r => queueOf(ui, r) === k);
    const qShort = k => k === "W" ? "Weekly list" : k === "X" ? "Parked" : k === "S" ? "Small" : k === "P" ? "Slow" : k;
    const whyAll = r => q === "ALL" ? qShort(queueOf(ui, r)) + " · " + whyText(ui, r) : whyText(ui, r);
    const rs = npaV ? all.filter(r => !r.removed || r.mark !== "OUTCOME").sort((a, b) => N(b.balance) - N(a.balance)) : qn(q).sort(QSORT[q]);
    ui.tk ||= new Set(); const shownIds = new Set(rs.map(r => r.loan_id)); [...ui.tk].forEach(id => { if (!shownIds.has(id)) ui.tk.delete(id); });
    const ticked = rs.filter(r => ui.tk.has(r.loan_id));
    const qbar = npaV ? h("div", { class: "dl-qbar" }, h("span", { class: "s dl-qtip" }, h("b", {}, rs.length + (rs.length === 1 ? " loan" : " loans")), " · balance " + M(rs.reduce((a, r) => a + N(r.balance), 0)) + " · loans marked NPA and loans moved here (OTS, legal, settlement). Tick lines to move them, or open one."),
        h("span", { class: "grow" }), can() && rs.length && h("button", { class: "mini", onclick: () => { if (ticked.length === rs.length) ui.tk.clear(); else rs.forEach(r => ui.tk.add(r.loan_id)); render(); } },
        ticked.length === rs.length ? "Untick all" : "Tick all " + rs.length))
      : h("div", { class: "dl-qbar" }, h("span", { class: "seg-g" }, QS.map(([k, t, tip]) => { const l = qn(k);
        return h("button", { class: "seg" + (q === k ? " on" : ""), title: typeof tip === "function" ? tip() : tip, onclick: () => { ui.q = k; ui.tk.clear(); render(); } },
          t + " ", h("b", {}, String(l.length)), l.length && k !== "A" && k !== "X" && k !== "W" ? h("small", { class: "s" }, " " + M(l.reduce((a, r) => a + N(k === "B" || k === "P" || k === "ALL" ? r.past_amt : r.balance), 0))) : null); })),
      h("span", { class: "s dl-qtip" }, (t => typeof t === "function" ? t() : t)((QS.find(x => x[0] === q) || [])[2])),
      h("span", { class: "grow" }),
      can() && rs.length && h("button", { class: "mini", onclick: () => { if (ticked.length === rs.length) ui.tk.clear(); else rs.forEach(r => ui.tk.add(r.loan_id)); render(); } },
        ticked.length === rs.length ? "Untick all" : "Tick all " + rs.length));
    // BULK (owner's plan: "tick many loans, choose an outcome and write one note for all of them")
    const bulk = ticked.length > 0 && h("div", { class: "dl-bulk" }, h("b", {}, ticked.length + (ticked.length === 1 ? " loan ticked" : " loans ticked")),
      h("span", { class: "s" }, " · past dues " + M(ticked.reduce((a, r) => a + N(r.past_amt), 0)) + " · balance " + M(ticked.reduce((a, r) => a + N(r.balance), 0))),
      canAct() && h("button", { class: "btn", title: "Move to the weekly list, or park with a review date", onclick: () => openBulk(ui, co, ticked, "OUTCOME") }, "Outcome…"),
      canAct() && h("button", { class: "btn sec", title: "Weekly monitoring / Past dues / NPA – Recovery", onclick: () => openMove(ui, co, ticked) }, "Move to…"),
      h("button", { class: "btn sec", onclick: () => openBulk(ui, co, ticked, "NOTE") }, "Note…"),
      ticked.some(r => r.mark) && h("button", { class: "btn sec", onclick: () => openBulk(ui, co, ticked.filter(r => r.mark), "UNDO") }, "Undo marks"),
      canWo() && h("button", { class: "btn sec", title: "Write off the ticked loans' balances (one date and reason for all)", onclick: () => openWriteOff(ui, co, ticked.filter(r => N(r.balance) > 0)) }, "Write off…"),
      h("button", { class: "mini", onclick: () => { ui.tk.clear(); render(); } }, "Untick"));
    if (!rs.length) return h("div", { class: "gd-page" }, top, qbar, h("div", { class: "card s" }, npaV ? "No loan in NPA – Recovery." : q === "X" ? "No parked loans." : q === "W" ? "No loan moved to the weekly list." : "No loans in this queue this week."));
    const typ = r => r.frequency === "MONTHLY" ? "MLY" : (d => d === 14 ? "2WK" : d + "D")(r.every_days || 1);
    const tickCell = r => r._tot || !can() ? "" : h("input", { type: "checkbox", class: "dl-tk", checked: ui.tk.has(r.loan_id), title: "Tick for a bulk Outcome / Promise / Note",
      onclick: e => { e.stopPropagation(); if (e.target.checked) ui.tk.add(r.loan_id); else ui.tk.delete(r.loan_id); render(); } });
    const cols = [{ t: "#", v: (r, n) => n === "" ? "" : String(n), k: false },
      can() && { t: "✓", v: tickCell, k: false, cls: "dl-tkc", hcls: "dl-tkc" },
      { t: "Customer", v: r => custCell(ui, r), val: r => r.customer, cls: "nm" },
      { t: "Why", v: r => r._tot ? "" : h("span", { class: "s" }, whyAll(r)), val: r => whyAll(r) },
      { t: "Follow-up", v: r => r._tot ? "" : fuCell(ui, r), val: r => { const x = ui.fu && ui.fu.get(r.loan_id); return x ? x.sev : 9; } },
      { t: "Loan date", v: r => r._tot ? "" : h("span", {}, fDs(r.loan_date), h("small", { class: "dl-tag" }, " " + typ(r))), val: r => r.loan_date },
      { t: "Past dues", num: true, tip: "Dues dated more than the follow-up grace before this week still not paid" + (getDisplay().duewk === "week" ? "; this week's receipts first pay this week's due" : " (oldest first, as Loan detail)"),
        v: r => r._tot ? M(r.past_amt) : h("span", { class: "neg" }, M(r.past_amt), h("small", { class: "dl-tag" }, " " + pastWords(r))), val: r => N(r.past_amt),
        drill: r => r._tot ? null : () => loanLink(ui, co, r, "dues"), dt: "the loan's dues status" },
      { t: "Since", v: r => r._tot ? "" : r.since ? fDs(r.since) + " · " + Math.round((Date.parse(today()) - Date.parse(r.since)) / 864e5) + "d" : "", val: r => r.since },
      { t: "Last paid", v: r => r._tot ? "" : r.last_coll ? fDs(r.last_coll) : "none", val: r => r.last_coll || "",
        drill: r => r._tot ? null : () => loanLink(ui, co, r, "ledger"), dt: "the loan ledger" },
      { t: "This week", num: true, tip: "This week's due and what this week's receipts paid on it", v: r => r._tot ? "" : !N(r.wk_due) ? "–" :
        N(r.wk_paid) >= N(r.wk_due) ? h("span", { class: "cp-ok" }, "✓ " + M(r.wk_due)) : N(r.wk_paid) > 0 ? M(r.wk_paid) + " of " + M(r.wk_due) : h("span", { class: "s" }, "due " + M(r.wk_due)) },
      { t: "Balance", num: true, v: r => M(r.balance), val: r => N(r.balance) },
      { t: "Mark", v: r => r._tot ? "" : h("span", { class: "s", title: r.mark_by ? "By " + r.mark_by : "" }, markText(r)), val: r => r.mark || "" }];
    return h("div", { class: "gd-page" }, top, qbar, bulk, grid(h, ui.gst, { cols: cols.filter(Boolean), rows: rs, rowKey: r => r.loan_id, freeze: can() ? 3 : 2, key: "dueslist-past-" + q,
       tcls: "dl-t" + (rs.some(r => r.descr || r.pr_name) ? "" : " dl-noopt"),
      title: (npaV ? "NPA – Recovery" : (QS.find(x => x[0] === q) || [])[1]) + " · week " + fDs(ui.from), onRow: r => openPast(ui, co, r), rowDt: "Outcome (weekly list / park) / Note",
      total: dd => [{ customer: dd.length + (dd.length === 1 ? " loan" : " loans"), past_amt: dd.reduce((a, r) => a + N(r.past_amt), 0), balance: dd.reduce((a, r) => a + N(r.balance), 0), _tot: true }],
      help: "↑ ↓ choose · Enter (or a second click) = Outcome (Move to weekly list, or park with a review date) / Note / Write off / Dues status / Ledger · tick lines for a bulk Outcome / Note · on Past dues: the loan's dues; on Last paid: the receipts" }));
  }

  // ---------- the list ----------
  function page() {
    const co = state.company, ui = U();
    if (!co) return h("div", { class: "card" }, "Choose a company first.");
    load(ui, co);
    const to = addDays(ui.from, 6), all = ui.data || [];
    const lines = [...new Set(all.map(r => r.line_name || "(no line)"))].sort();
    const lk = ui.view === "old" ? "REST" : "WEEKLY", restV = lk === "REST";
    // SHOW PICKS THE LOANS, NOT THE ROW (owner, 28/12/2026: "the due date should be 02/01/27 instead of showing 23/12" with
    // Show = To act): a loan shows when any of its dues fits the Show choice, and its row is still THIS week's due; the
    // older / carried dues stay under its ⏪ past flag (before, the week's due was filtered out and an old carried due
    // became the row)
    const base = all.filter(r => (!ui.line || (r.line_name || "(no line)") === ui.line) && npaOk(ui, r) && listOf(ui, r) === lk);
    const showIds = new Set(base.filter(r => showOk(ui, r)).map(r => r.loan_id));
    const rs0 = ui.show && ui.show !== "all" ? base.filter(r => showIds.has(r.loan_id)) : base;
    // TOGETHER: a loan's rows next to each other (its older dues ⏪ just before this week's), loans by their first date
    const firstOf = new Map(); rs0.forEach(r => { const k = (r.together ? "1" : "0") + shown(r), f = firstOf.get(r.loan_id); if (!f || k < f) firstOf.set(r.loan_id, k); });
    const rs1 = rs0.slice().sort((a, b) => String(firstOf.get(a.loan_id)).localeCompare(String(firstOf.get(b.loan_id))) || String(a.loan_id).localeCompare(String(b.loan_id)) || N(a.due_no) - N(b.due_no));
    // ONE ROW PER LOAN + PAST FLAG (owner: "it looks odd now. Better suggest me list - current flag (while indicating
    // past dues)"; chosen: one row per loan, a flag for the past dues that opens them under it): the row is this week's
    // due (else the loan's latest listed due); its other listed dues are the past, shown in grey only when opened
    ui.exp ||= new Set();
    const byLoan = new Map(); rs1.forEach(r => { if (!byLoan.has(r.loan_id)) byLoan.set(r.loan_id, []); byLoan.get(r.loan_id).push(r); });
    const rs = [];
    for (const [id, list] of byLoan) {
      const wk = list.filter(r => !r.together && shown(r) >= ui.from), nt = list.filter(r => !r.together);
      const main = wk[0] || nt[nt.length - 1] || list[list.length - 1];
      main._sub = false; main._past = restV ? list : list.filter(r => r !== main);
      rs.push(main);
      // PAST AS A COLUMN (owner, 28/12/2026: "use this format (Collections' Dues this week) for the Dues list · Past dues as
      // a separate column · no need to show this list in other lists"): no grey past rows under the loan any more

    }
    // PRIORITY (owner: "the whole objective is to monitor weekly with priority"): payments / promises to act today first,
    // then loans with past dues (oldest first, bigger first), then this week's dues by date; on Rest 🔄 paying then ✋ by hand
    const t0 = today(), oldest = r => (r._past || []).reduce((a, x) => !a || x.due_date < a ? x.due_date : a, "");
    const pri = r => restV ? (restWhy(ui, r.loan_id) === "pay" ? 3 : 4)
      : (r.state === "CHEQUE" || N(r.ready_amt) > 0 || (r.expect_on && r.expect_on <= t0 && r.state !== "COLLECTED" && r.state !== "ADJUSTED")) ? 0 : (r._past || []).length ? 1 : 2;
    rs.forEach(r => { r._pri = pri(r); r._old = oldest(r); });
    rs.sort((a, b) => a._pri - b._pri || (a._pri === 1 || a._pri >= 3 ? String(a._old).localeCompare(String(b._old)) : 0)
      || String(shown(a)).localeCompare(String(shown(b))) || String(a.customer).localeCompare(String(b.customer)));
    const pastAmt = r => (r._past || []).reduce((a, x) => a + left(x), 0);
    const pastCell = r => { const ps = r._past || []; if (!ps.length) return "";
      const since = ps.reduce((a, x) => !a || x.due_date < a ? x.due_date : a, "");
      return h("span", { class: "neg", title: ps.length + (ps.length === 1 ? " older due" : " older dues") + (since ? " since " + fD(since) : "") }, "⏪ " + ps.length + " · " + M(pastAmt(r))); };
    const pastFlag = r => { const ps = r._past || []; if (!ps.length) return null; const open = ui.exp.has(r.loan_id);
      const amt = ps.reduce((a, x) => a + left(x), 0), since = ps.reduce((a, x) => !a || x.due_date < a ? x.due_date : a, "");
      return h("button", { class: "dl-pf" + (open ? " on" : ""), title: (open ? "Hide" : "Show") + " the older dues of this loan (act on one of them from its own row)",
        onclick: e => { e.stopPropagation(); if (open) ui.exp.delete(r.loan_id); else ui.exp.add(r.loan_id); render(); } },
        "⏪ " + ps.length + " past · " + M(amt) + (since ? " since " + fDs(since).slice(0, 5) : "") + (open ? " −" : " +")); };
    // the footer counts follow the tab (Weekly monitoring / Old arrears)
    // (owner, 28/12/2026: the tab said 26, the table 23) the summary counts exactly the rows the table shows
    const vis = rs0.filter(r => showOk(ui, r));   // the summary counts the dues that fit the Show choice
    const open = vis.filter(isOpen), colN = vis.filter(isCol).length, posted = vis.filter(r => r.state === "COLLECTED").length, adjN = vis.filter(r => r.state === "ADJUSTED").length;
    const bar = h("div", { class: "card gd-fb dr-bar dl-bar" }, h("div", { class: "fb-row" },
      h("h2", {}, "Dues list"),
      h("button", { class: "mini", title: "Week before", onclick: () => setWeek(ui, addDays(ui.from, -7)) }, "‹"),
      dateBox(h, { key: "dl-from", value: ui.from, onChange: v => setWeek(ui, v) }),
      h("span", { class: "s" }, "– " + fDs(to)),
      h("button", { class: "mini", title: "Week after", onclick: () => setWeek(ui, addDays(ui.from, 7)) }, "›"),
      // THIS WEEK / NEXT WEEK (owner: "add next week, with a proper default filter so that we can see all expected dues
      // next week"): a tap goes to that week's dues with Show = All and every line
      [["This week", monday(today())], ["Next week", addDays(monday(today()), 7)]].map(([t, d]) => h("button", { class: "mini" + (ui.from === d ? " on" : ""),
        title: fD(d) + " – " + fD(addDays(d, 6)) + " · all expected dues", onclick: () => { ui.show = "all"; ui.line = ""; ui.view = "week"; ui.pastRm = false; setWeek(ui, d); } }, t)),
      // THIS WEEK'S DUES | PAST DUES (migration 146)
      h("span", { class: "seg-g" }, h("button", { class: "seg" + (ui.view !== "past" && ui.view !== "npa" && ui.view !== "old" ? " on" : ""), title: "Weekly monitoring · Due this week: loans with a due in this week, with their unpaid older dues in the Past column; payments to act first, then the loans behind, then by date", onclick: () => { ui.view = "week"; ui.tk && ui.tk.clear(); render(); } },
          "Due this week" + (ui.data && ui.fu ? " (" + wkLoans(ui, "WEEKLY") + ")" : "")),
        h("button", { class: "seg" + (ui.view === "old" ? " on" : ""), title: "Weekly monitoring · Rest: no due this week, but 🔄 paying recently (an unpaid past due and a receipt within the last " + rpDays() + " days, Settings > Loans) or ✋ moved to Weekly monitoring by hand. Expect = its recent receipts (🔄) or the due amount (✋)",
          onclick: () => { ui.view = "old"; ui.tk && ui.tk.clear(); render(); } }, "Rest" + (ui.data && ui.fu ? " (" + wkLoans(ui, "REST") + ")" : "")),
        [["past", "PAST", "Past dues", "Past dues worth monitoring: loans behind, not on this week's list and not NPA – decide each one (Outcome, Move to…)"],
         ["npa", "NPA", "NPA – Recovery", "Loans marked NPA and loans moved here (OTS, legal): recovery"]].map(([v, k, t, tip]) =>
          h("button", { class: "seg" + (ui.view === v ? " on" : ""), title: tip, onclick: () => { ui.view = v; ui.tk && ui.tk.clear(); render(); } },
            t + (ui.past && ui.data ? " (" + ui.past.filter(r => !r.removed && !(ui.wo && ui.wo.has(r.loan_id)) && listOf(ui, r) === k).length + ")" : "")))),
      h("label", { class: "s" }, "Line"), h("select", { title: "Line", onchange: e => { ui.line = e.target.value; render(); } }, h("option", { value: "" }, "All lines"), lines.map(l => h("option", { value: l, selected: ui.line === l }, l))),
      ui.view !== "past" && ui.view !== "npa" && h("label", { class: "s" }, "Loans"), ui.view !== "past" && ui.view !== "npa" && h("select", { title: "Live, Arrears or NPA loans", onchange: e => { ui.npaF = e.target.value; render(); } },
        NPAF.map(([k, t]) => { const src = ui.view === "past" ? (ui.past || []).filter(r => !r.removed) : ui.data || [], ids = new Set(src.map(r => r.loan_id).filter(id => !(ui.wo && ui.wo.has(id))));
          const n = !ui.fu ? null : k === "all" ? null : [...ids].filter(id => { const x = ui.fu.get(id); return stOf(ui, id) === k; }).length;
          return h("option", { value: k, selected: (ui.npaF || "all") === k }, t + (n == null ? "" : " (" + n + ")")); })),
      ui.view !== "past" && ui.view !== "npa" && h("label", { class: "s" }, "Show"), ui.view !== "past" && ui.view !== "npa" && h("select", { title: "Show the rows in this state", onchange: e => { ui.show = e.target.value; render(); } },
        SHOW.map(([k, t]) => h("option", { value: k, selected: (SHOW.some(x => x[0] === ui.show) ? ui.show : "all") === k }, t + (ui.data && k !== "all" ? " (" + all.filter(r => showOk({ show: k }, r)).length + ")" : "")))),
      h("span", { class: "seg-g", title: "Format: Full or Short columns" }, [["full", "Full"], ["short", "Short"]].map(([k, t]) =>
        h("button", { class: "seg" + (fmt() === k ? " on" : ""), onclick: () => { setFmt(k); render(); } }, t))),
      h("span", { class: "grow" }),
      excelBtn(h), h("button", { class: "mini rp-print", title: "Print the list as shown", onclick: () => printAsk(h) }, "Print")),
      // FILTER BAR TEXT ON ITS OWN SMALL LINE (owner: "the filter line keeps wrapping; any text, make it small in the next line")
      // TO DECIDE (migration 156): Past dues is the decision desk; the aim is to bring this to zero each week
      ui.view === "npa" ? null : ui.view === "past" && ui.past ? h("div", { class: "fb-note" }, h("b", {}, "To decide: " + ui.past.filter(r => !r.removed && !(ui.wo && ui.wo.has(r.loan_id)) && listOf(ui, r) === "PAST").length + " loans"), " · " + M(ui.past.filter(r => !r.removed && !(ui.wo && ui.wo.has(r.loan_id)) && listOf(ui, r) === "PAST").reduce((a, r) => a + N(r.past_amt), 0))
        + " past dues · give each one Outcome: Move to weekly list, or park it · " + ui.past.filter(r => r.removed && r.mark === "WEEKLY").length + " on the weekly list")
      : ui.data && h("div", { class: "fb-note" }, new Set(vis.map(r => r.loan_id)).size + " loans" + (rs.some(r => (r._past || []).length) ? " (" + rs.filter(r => (r._past || []).length).length + " ⏪ with past dues)" : "") + " · " + new Set(open.map(r => r.loan_id)).size + " loans to collect · " + M(open.reduce((a, r) => a + left(r), 0)) + " · " + (vis.some(r => r.state === "PRESENTED") ? vis.filter(r => r.state === "PRESENTED").length + " presented · " : "") + (vis.some(r => r.state === "BOUNCED") ? vis.filter(r => r.state === "BOUNCED").length + " bounced · " : "") + colN + " collected / realised (to post) · " + posted + " posted" + (adjN ? " · " + adjN + " adjusted" : "")));
    // PRINT (owner: "how to print?"): the Print button prints the list as shown (this Line and Show choice, Full / Short);
    // on paper the bar is replaced by one heading line
    const showName = (SHOW.find(x => x[0] === ui.show) || SHOW[0])[1];
    const ptitle = h("div", { class: "gd-ptitle dl-ptitle" }, h("b", {}, "Dues list · " + co.name), h("span", {}, "Week " + fD(ui.from) + " – " + fD(to)),
      ui.line && h("span", {}, "Line " + ui.line), ui.view === "old" && h("span", {}, "Weekly monitoring · Rest"), ui.view === "past" && h("span", {}, "Past dues · " + (QS.find(x => x[0] === (ui.q || "ALL")) || [])[1]),
      ui.view !== "past" && ui.view !== "npa" && ui.npaF && ui.npaF !== "all" && h("span", {}, ui.npaF === "npa" ? "NPA loans only" : ui.npaF === "arr" ? "Arrears only" : "Live loans only"), ui.show !== "all" && h("span", {}, showName), ui.data && h("span", {}, new Set(open.map(r => r.loan_id)).size + " loans to collect · " + M(open.reduce((a, r) => a + left(r), 0)) + " · " + (all.some(r => r.state === "PRESENTED") ? all.filter(r => r.state === "PRESENTED").length + " presented · " : "") + (all.some(r => r.state === "BOUNCED") ? all.filter(r => r.state === "BOUNCED").length + " bounced · " : "") + colN + " collected / realised (to post) · " + posted + " posted" + (adjN ? " · " + adjN + " adjusted" : "")));
    { const d = new Date(), p2 = n => String(n).padStart(2, "0");
      ptitle.append(h("span", { class: "dl-pon" }, "Printed " + p2(d.getDate()) + "/" + p2(d.getMonth() + 1) + "/" + d.getFullYear() + " " + p2(d.getHours()) + ":" + p2(d.getMinutes()))); }
    bar.classList.add("noprint"); const top = [ptitle, bar];
    if (ui.err) return h("div", { class: "gd-page" }, top, h("div", { class: "err" }, ui.err));
    if (ui.view === "past" || ui.view === "npa") return pastPage(ui, co, top);
    if (!ui.data) return h("div", { class: "gd-page" }, top, h("div", { class: "card s" }, "Loading…"));
    if (!rs.length) return h("div", { class: "gd-page" }, top, h("div", { class: "card s" }, ui.view === "old" ? (ui.fu ? "No loan on Rest: none paying recently without a due this week, none moved here by hand." : "Loading…") : all.length ? "Nothing to show with this choice." : "No dues expected in this week."));
    const pill = r => { const s = ST[r.state] || [r.state, ""], pp = r.state === "PRESENTED" && (r.pays || []).filter(p => p.status === "PRESENTED" && !p.posted_on).pop();
      return h("span", {}, h("span", { class: "dl-st " + s[1], title: pp ? "Cheque " + (pp.cheque_no || "") + " presented " + (pp.status_on ? fD(pp.status_on) : "") + (r.pr_name ? " under " + r.pr_name : "") : null },
        s[0] + (pp ? (r.pr_name ? " · " + r.pr_name : "") + (pp.status_on ? " · " + fDs(pp.status_on).slice(0, 5) : "") : "")), r.note ? h("small", { class: "dl-note", title: r.note }, " 📝 " + r.note) : null); };
    // To pay = what is still LEFT on the due (a Part posted row: the rest, "of <due>" under it)
    const payCell = r => r._tot ? M(r.to_pay) : r.state === "PART" || r.state === "PART_ADJ" || r.state === "PART_PENDING" ? h("span", { title: r.state === "PART_PENDING" ? "Collected (to post) " + M(r.ready_amt) + " of " + M(r.to_pay) : (r.state === "PART" ? "Posted " : "Adjusted ") + M(r.paid_week) + " of " + M(r.to_pay) }, M(left(r)), h("small", { class: "dl-tag" }, " of " + M(r.to_pay))) : M(left(r));
    const exp = r => h("span", { title: fD(shown(r)) }, dayName(shown(r)) + " " + shown(r).slice(8, 10) + "/" + shown(r).slice(5, 7),
      r.carried ? h("small", { class: "dl-tag" + (r.nc_on ? " neg" : "") }, r.nc_on ? " carried · NC " + fDs(r.nc_on) : " carried") : r.state === "POSTPONED" ? h("small", { class: "dl-tag" }, " → " + fDs(r.expect_on)) : r.by_past ? h("small", { class: "dl-tag", title: "Moved in from Past dues (Outcome: Move to weekly list)" }, " from past dues") : r.added ? h("small", { class: "dl-tag" }, " added") : r.expect_on ? h("small", { class: "dl-tag" }, " agreed") : null,
      r.pp_count > 1 ? h("small", { class: "dl-tag neg", title: "Postponed " + r.pp_count + " times: promises not kept" }, " · postponed " + r.pp_count + "\u00D7") : null);
    if (phone()) return h("div", {}, top, rs.map(r => h("div", { class: "card dr-card", role: "button", tabindex: "0", onclick: () => openRow(ui, co, r), onkeydown: e => { if (e.key === "Enter") openRow(ui, co, r); } },
      h("div", { class: "row" }, h("b", {}, r.customer), h("span", { class: "grow" }), pill(r)),
      h("div", { class: "s" }, exp(r), " · due " + r.due_no + "/" + (r.n_dues || "?") + " · " + M(left(r)) + (r.state === "PART" || r.state === "PART_ADJ" ? " left of " + M(r.to_pay) : "")),
      r.note && h("div", { class: "s dl-note" }, "📝 " + r.note),
      ui.fu && ui.fu.get(r.loan_id) && N(ui.fu.get(r.loan_id).sev) <= 5 && h("div", { class: "s" }, fuCell(ui, r), " ", fuText(ui.fu.get(r.loan_id)).todo),
      h("div", { class: "s" }, "Loan " + M(r.loan_amount) + " of " + fDs(r.loan_date) + " · Bal " + M(r.balance) + (fmt() === "full" && N(r.overdue) > 0 ? " · " + odW() + " " + M(r.overdue) : "")),
      (r.descr || r.pr_name) && h("div", { class: "s" }, [r.descr, r.pr_name].filter(Boolean).join(" · ")),
      h("div", { class: "dr-ld" }, ldLink(h, env, r, asOn(ui), co.id)))));   // step 4: the standard Loan details link
    // FORMAT (owner): Full = Expected, Customer, Loan amt, Loan date, Due, Overdue, Closing, Balance, Desc, Pr.Name, To pay;
    // Short = Expected, Customer, Loan amt, Loan date, Balance, Desc, Pr.Name, To pay; both end with the State (the
    // actions go by it); overdue / balance are AS ON TODAY, receipts paying the oldest dues first, as Loan detail (migration 140)
    const full = fmt() === "full", typ = r => r.frequency === "MONTHLY" ? "MLY" : (d => d === 14 ? "2WK" : d + "D")(r.every_days || 1);
    const fuOf = (ui, r) => (ui.fu && ui.fu.get(r.loan_id)) || {};
    // Rest: what to expect this week: 🔄 the last receipt's amount (recent_amt), ✋ the due amount (at most what is past)
    const expOf = r => { const pa = pastAmt(r), x = fuOf(ui, r); const e = restWhy(ui, r.loan_id) === "pay" ? N(x.recent_amt) || N(x.due_amt) : N(x.due_amt) || N(r.amount);
      return Math.min(pa || e, e); };
    const cols = [{ t: "#", v: (r, n) => n === "" ? "" : String(n), k: false },
      { t: "Expected", v: r => r._tot ? "" : exp(r), val: r => shown(r) }, { t: "Customer", v: r => custCell(ui, r), val: r => r.customer, cls: "nm" },
      { t: "Follow-up", tip: "The loan's real status (Loan reports > Follow-up): a due counts as behind some days after its date (Settings > Loans); the tip says what to do", v: r => r._tot ? "" : r._sub ? h("span", { class: "s" }, "↳ past due") : h("span", { class: "dl-fuc" }, fuCell(ui, r)), val: r => { const x = ui.fu && ui.fu.get(r.loan_id); return x ? x.sev : 9; } },
      { t: "Loan amt", num: true, v: r => r._tot ? "" : M(r.loan_amount), val: r => r.loan_amount },
      { t: "Loan date", v: r => r._tot ? "" : h("span", { title: "Loan of " + fD(r.loan_date) }, fDs(r.loan_date), h("small", { class: "dl-tag" }, " " + typ(r))), val: r => r.loan_date },
      full && { t: "Due", v: r => r._tot ? "" : r.due_no + "/" + (r.n_dues || "?") + " · " + fDs(r.due_date), drill: r => r._tot ? null : () => loanLink(ui, co, r, "dues"), dt: "the loan's dues status" },
      // SMALL SHORT (migration 144): a tolerated short is in the overdue money but is NOT late: shown quiet "short 100"
      full && { t: odW(), tip: getDisplay().duewk === "week" ? "As on today: dues before this week still unpaid; this week's receipts first pay this week's due, the rest the older dues (Settings > Loans)" : "As on today: dues before this week still unpaid (receipts pay the oldest dues first, as in Loan detail)", num: true, v: r => r._tot ? M(r.overdue) : odCell(r), drill: r => r._tot ? null : () => loanLink(ui, co, r, "dues"), dt: "the loan's dues status", val: r => r.overdue },
      full && { t: "Closing", v: r => r._tot ? "" : fDs(r.last_due), val: r => r.last_due },
      { t: "Balance", tip: "As on today, after every receipt · Enter or a second click: the loan's ledger (every receipt)", num: true, v: r => M(r.balance), val: r => r.balance,
        drill: r => r._tot ? null : () => loanLink(ui, co, r, "ledger"), dt: "the loan ledger" },
      { t: "Desc", v: r => r._tot ? "" : r.descr || "", cls: "dl-opt", hcls: "dl-opt" }, { t: "Pr.Name", v: r => r._tot ? "" : r.pr_name || "", cls: "dl-opt", hcls: "dl-opt" },
      restV ? { t: "Expect", tip: "🔄 paying recently: what came in its last period (else the due amount) · ✋ moved here by hand: the due amount; never more than the Past", num: true, v: r => r._tot ? (r._exp ? M(r._exp) : "") : h("span", { title: restWhy(ui, r.loan_id) === "pay" ? "Paying recently · last receipt " + (fuOf(ui, r).last_coll ? fD(fuOf(ui, r).last_coll) : "") : "Moved to Weekly monitoring by hand" },
          (restWhy(ui, r.loan_id) === "pay" ? "🔄 " : "✋ ") + M(expOf(r))), val: r => expOf(r) }
      : { t: "This week", tip: "Still to pay on this week's due; only a receipt that reached this due (after the older ones) counts", num: true, v: payCell, val: r => left(r) },
      { t: "Past", tip: "The loan's older unpaid dues on the list (⏪ how many · what is left on them)", num: true,
        v: r => r._tot ? (r._pastAmt ? M(r._pastAmt) : "") : pastCell(r), val: r => pastAmt(r) },
      { t: "To collect", tip: restV ? "Past (all of it still to collect)" : "This week + Past", num: true, v: r => r._tot ? h("b", {}, M(r._coll)) : h("b", {}, M((restV ? 0 : left(r)) + pastAmt(r))), val: r => (restV ? 0 : left(r)) + pastAmt(r) }, { t: "Col. amt", tip: "Payments cleared / received on the Dues list (a row's pop-up: A payment); Collections loads them", num: true,
        v: r => r._tot ? (N(r.col_amt) ? M(r.col_amt) : "") : !(r.pays || []).length ? "" : h("span", { title: (r.pays || []).map(p => PMODE[p.mode] + (p.cheque_no ? " " + p.cheque_no : "") + " " + M(p.amount) + " · " + pst(p)).join("\n") },
          N(r.col_amt) ? M(r.col_amt) : "", h("small", { class: "dl-tag" + ((r.pays || []).some(p => p.status === "BOUNCED" || p.status === "HELD") ? " neg" : "") },
            " " + (r.pays || []).length + (N(r.col_amt) ? "" : (r.pays.length === 1 ? " payment" : " payments")) + (N(r.ready_amt) ? " · to post" : ""))), val: r => N(r.col_amt) },
      { t: "State", v: r => r._tot ? "" : pill(r), val: r => (ST[r.state] || [r.state])[0] }].filter(Boolean);
    return h("div", { class: "gd-page" }, top, grid(h, ui.gst, { cols, rows: rs, rowKey: r => r.loan_id + ":" + r.due_no, freeze: 3, key: "dueslist-" + fmt(), tcls: "dl-t" + (rs.some(r => r.descr || r.pr_name) ? "" : " dl-noopt"),
      title: "Dues " + fDs(ui.from) + " – " + fDs(to), onRow: r => openRow(ui, co, r), rowDt: "its actions",
      // a loan with several dues on the list counts its overdue / balance once in the total
      rowCls: r => r._sub ? "dl-sub" : "",
      total: dd => { const once = new Map(dd.map(r => [r.loan_id, r])), mains = dd.filter(r => !r._sub);
        const pastAmt = mains.reduce((a, r) => a + (r._past || []).reduce((b, x) => b + left(x), 0), 0);
        return [{ customer: once.size + (once.size === 1 ? " loan" : " loans"), _pastAmt: pastAmt, _exp: restV ? mains.reduce((a, r) => a + expOf(r), 0) : 0, _coll: pastAmt + (restV ? 0 : mains.reduce((a, r) => a + left(r), 0)), to_pay: mains.reduce((a, r) => a + left(r), 0), col_amt: dd.reduce((a, r) => a + N(r.col_amt), 0),
          overdue: [...once.values()].reduce((a, r) => a + N(r.overdue), 0), balance: [...once.values()].reduce((a, r) => a + N(r.balance), 0), _tot: true }]; },
      help: "↑ ↓ choose · Enter (or a second click) = Presented (S) → Realised (I) / Bounced (O) · Collected (O) / Part collected (Y) · Cheque in hand (C) / Not collected (N) / Postpone (P) / Text note (T) / A payment (A) · Loan (by the name) = Loan detail · Past = the older dues (⏪ how many · amount) · Undo (U) · on Due / " + odW() + ": the loan's dues status · on Balance: its ledger" }));
  }
  page.refresh = () => { const ui = U(); ui.key = ""; };
  return page;
}
