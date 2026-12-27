// DUES LIST MASTER (owner: "a Dues List Master to be collected, which helps the user prior to collections entry; it can be
// customised by adding some old dues too; reschedule the dates if the client opted to postpone (mutually agreed)";
// migration 134, docs/COLLECTED_ON_PLAN.md 1.4 / 1.4a; Entry / Edit > Dues list; admin / manager / agent).
// A WEEK (the company's Week start day, Monday by default, ‹ › a week): every due EXPECTED in it that was unpaid before it (its due date or the agreed
// date), the old dues added by hand (they stay until done: "carried") and the dues rescheduled away from it. The state of
// each row: Open / Part / Collected (saved Collections lines collected on in the week) / Phone (a phone receipt) /
// Cheque / Not collected / Rescheduled. A row (Enter, a second click, phone a tap) opens its actions: Cheque collected,
// Not collected, Reschedule (a new expected date: the loan's due dates and NPA do not change), Undo / Take off the list.
// "+ Add old dues" (Alt+A): a loan with overdue dues, tick the dues, the date expected. Nothing is posted to the accounts.
import { excelBtn } from "./excel.js";   // ⬇ Excel beside Print (Alt+X)
import { nfLoan, getDisplay, odW } from "./display.js";
import { grid } from "./grid.js";
import { dateBox, weekStartOf, weekDayNo, weekDayNames } from "./datebox.js";
import { popup, textHas } from "./popup.js";
import { loanPop } from "./loanpop.js";   // the loan's dues status / receipts pop-up (as Loan reports)
import { FU, fuLabel, fuText } from "./followup.js";   // the follow-up analyser (migration 145)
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
  const rep6 = r => (r.loan_date ? r.loan_date.slice(8, 10) + r.loan_date.slice(5, 7) + r.loan_date.slice(2, 4) : "") + " " + (r.frequency === "MONTHLY" ? "MLY" : (r.every_days || 1) + "D");
  const M = n => nfLoan(Number(n) || 0), N = n => Number(n) || 0;
  // Format Full (default) / Short, kept on this device
  const fmt = () => { try { return localStorage.getItem("duesFmt") === "short" ? "short" : "full"; } catch (e) { return "full"; } };
  const setFmt = k => { try { localStorage.setItem("duesFmt", k); } catch (e) { /* full */ } };
  const U = () => (state.ui.dueslist ||= { from: monday(today()), line: "", show: "all", data: null, key: "", gst: {} });
  const can = () => ["admin", "manager", "agent"].includes(state.me && state.me.role);
  // STATES (owner: "instead of done say Posted; status will be Collected, Postponed, Marked NC, Posted; Posted full fills
  // the line"; migration 137): Open / Part posted = still to collect; Collected = a cheque (or a phone receipt) taken but
  // not on a saved Collections sheet yet; Postponed; Marked NC; Posted = the week's saved Collections lines cover the due
  const ST = { OPEN: ["Open", "dl-open"], PART: ["Part posted", "dl-part"], COLLECTED: ["Posted", "dl-done"], ADJUSTED: ["Adjusted", "dl-adj"], PART_ADJ: ["Part adjusted", "dl-part"], PHONE: ["Collected · phone", "dl-col"],
    CHEQUE: ["Collected", "dl-col"], NOT_COLLECTED: ["Marked NC", "dl-nc"], POSTPONED: ["Postponed", "dl-pp"] };
  const isOpen = r => r.state === "OPEN" || r.state === "PART" || r.state === "PART_ADJ";
  const isCol = r => r.state === "CHEQUE" || r.state === "PHONE";
  // what is still left on the due (a part payment's rest; migration 137 left_now)
  const left = r => r.left_now == null ? N(r.to_pay) : N(r.left_now);
  // TO ACT (the 🔔 alert): to collect or collected-not-posted, expected today or before
  const toAct = r => (isOpen(r) || r.state === "CHEQUE") && shown(r) <= today();
  const SHOW = [["all", "All"], ["act", "To act (till today)"], ["open", "To collect"], ["col", "Collected"], ["pp", "Postponed"], ["nc", "Marked NC"], ["posted", "Posted"]];
  const showOk = (ui, r) => ({ all: true, act: toAct(r), open: isOpen(r), col: isCol(r), pp: r.state === "POSTPONED", nc: r.state === "NOT_COLLECTED", posted: r.state === "COLLECTED" || r.state === "ADJUSTED" })[ui.show] ?? true;
  // the date it is expected (a due rescheduled AWAY from the week shows on its own date, with "→ new date")
  const shown = r => r.state === "POSTPONED" ? r.due_date : r.expect_on || r.due_date;

  function load(ui, co, force) {
    const to = addDays(ui.from, 6), key = co.id + ":" + ui.from;
    if (!force && ui.key === key && ui.data) return;
    ui.key = key; if (!ui.data || force !== "quiet") ui.data = null; ui.err = "";
    sb.rpc("dues_list", { p_company: co.id, p_from: ui.from, p_to: to }).then(({ data, error }) => {
      if (ui.key !== key) return; ui.data = data || []; if (error) ui.err = niceError(error); if (state.view === "dueslist") render(); });
    // FOLLOW-UP STATUS of each loan (migration 145), as on the list's date, loaded alongside (the list does not wait for it)
    if (!ui.fu || force !== "quiet") ui.fu = null;
    // PAST DUES (migration 146): the loans whose older dues still need follow-up, alongside
    if (!ui.past || force !== "quiet") ui.past = null;
    sb.rpc("dues_list_past", { p_company: co.id, p_from: ui.from, p_to: to }).then(({ data, error }) => {
      if (ui.key !== key) return; ui.past = data || []; if (error) ui.err = niceError(error); if (state.view === "dueslist") render(); });
    // WRITTEN-OFF LOANS (migration 153) are not followed up here (Loan reports > Written off): only their ids
    sb.rpc("loan_wo_ids", { p_company: co.id }).then(({ data }) => { if (ui.key !== key) return; ui.wo = new Set((data || []).map(x => x.loan_id)); if (state.view === "dueslist") render(); });
    sb.rpc("rpt_followup", { p_company: co.id, p_ason: asOn(ui) }).then(({ data }) => {
      if (ui.key !== key) return; ui.fu = new Map((data || []).map(x => [x.loan_id, x])); if (state.view === "dueslist") render(); });
  }
  // the loan's follow-up status: a coloured label, its suggested text as the tip
  const fuCell = (ui, r) => { const x = ui.fu && ui.fu.get(r.loan_id); if (!x) return ui.fu ? "" : "…";
    const t = fuText(x); return h("span", { class: "fu-st " + (FU[x.code] || [, ""])[1], title: t.t + (t.todo ? " → " + t.todo : "") }, fuLabel(x)); };
  // NPA ON THE DUES LIST (owner: "Past dues -> why is the NPA mark not there? Also give a filter to segregate NPAs"):
  // the follow-up status (rpt_followup, loaded alongside) says which loans are NPA (by days or marked by hand);
  // the customer gets a red "NPA" tag and the "Loans" filter shows All / Live only / NPA only
  const isNpa = (ui, r) => { const x = ui.fu && ui.fu.get(r.loan_id); return !!(x && x.npa); };
  const NPAF = [["all", "Live and NPA"], ["live", "Live only"], ["npa", "NPA only"]];
  const npaOk = (ui, r) => !(ui.wo && ui.wo.has(r.loan_id)) && (!ui.fu || !ui.npaF || ui.npaF === "all" || (ui.npaF === "npa") === isNpa(ui, r));
  const custCell = (ui, r) => r._tot || !isNpa(ui, r) ? r.customer : h("span", {}, r.customer, h("small", { class: "dl-npa", title: "NPA loan: its oldest unpaid due is past the NPA days (Settings > Loans) or it was marked NPA" }, " NPA"));
  const setWeek = (ui, f) => { ui.from = f; ui.data = null; render(); };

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
  const PST = { EXPECTED: "Expected", IN_HAND: "In hand", PRESENTED: "Presented", CLEARED: "Cleared", HELD: "Held – client asked", BOUNCED: "Bounced", RETURNED: "Returned to client" };
  const PMODE = { CHEQUE: "Cheque", RTGS: "RTGS", CASH: "Cash" };
  const pst = p => p.posted_on ? "Posted " + fDs(p.posted_on) : p.status === "CLEARED" && p.mode !== "CHEQUE" ? "Received" : PST[p.status] || p.status;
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
    closePop(); if (toast) toast(msg); load(ui, co, "quiet"); if (window.refreshDuesAlert) window.refreshDuesAlert(true); return true;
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
      pv = p ? { id: p.id, mode: p.mode, chq: p.cheque_no || "", bank: p.bank || "", amount: String(N(p.amount)), status: p.status, date: p.status_on || "", ledger: p.ledger_id || "", note: p.note || "", posted: p.posted_on }
        : { id: null, mode: "CHEQUE", chq: pays.length ? "" : r.descr || "", bank: "", amount: String(Math.max(0, Math.round(N(r.to_pay) - sumLive)) || ""), status: "EXPECTED", date: "", ledger: "", note: "" };
      mode = "pay"; await banks(); draw(); };
    const savePay = async () => {
      const { error } = await sb.rpc("due_pay_save", { p_company: co.id, p_id: pv.id, p_loan: r.loan_id, p_due_no: r.due_no, p_mode: pv.mode, p_cheque_no: pv.chq || null, p_bank: pv.bank || null,
        p_amount: Math.round(N(String(pv.amount).replace(/,/g, ""))), p_status: pv.status, p_date: pv.date || null, p_ledger: pv.status === "PRESENTED" || pv.status === "CLEARED" ? pv.ledger || null : null, p_note: pv.note || null });
      if (error) { errEl.textContent = niceError(error); return; }
      closePop(); if (toast) toast("Payment saved: " + r.customer + (pv.status === "CLEARED" ? " · ready for Collections" : "")); load(ui, co, "quiet");
    };
    const delPay = async () => {
      const { error } = await sb.rpc("due_pay_delete", { p_company: co.id, p_id: pv.id });
      if (error) { errEl.textContent = niceError(error); return; }
      closePop(); if (toast) toast("Payment removed: " + r.customer); load(ui, co, "quiet");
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
      if (mode === "chq") act(ui, co, r, "CHEQUE", v, "Cheque collected: " + r.customer);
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
        const sts = Object.keys(PST).filter(k => pv.mode === "CHEQUE" || k === "EXPECTED" || k === "CLEARED").map(k => [k, k === "CLEARED" && pv.mode !== "CHEQUE" ? "Received" : PST[k]]);
        const dl = { PRESENTED: "Presented on", CLEARED: pv.mode === "CHEQUE" ? "Cleared on" : "Received on", HELD: "Client promised by", BOUNCED: "Bounced on", RETURNED: "Returned on", IN_HAND: "Received on" }[pv.status];
        const form = [field("Mode", sel("mode", Object.entries(PMODE), true)), pv.mode === "CHEQUE" && field("Cheque no", pin("chq", "Cheque number", 30)),
          pv.mode !== "CASH" && field("Bank", pin("bank", "Customer's bank", 60)), field("Amount", pin("amount", "Amount", 14, { inputmode: "numeric", class: "amt" })),
          field("Status", sel("status", sts, true)), dl && field(dl, dateBox(h, { key: "dl-pd", value: pv.date || "", self: true, onChange: d => { pv.date = d; }, onEnter: () => go() })),
          (pv.status === "PRESENTED" || pv.status === "CLEARED") && pv.mode !== "CASH" && bankList.length > 0 && field("Into our bank book", sel("ledger", [["", "—"]].concat(bankList.map(b => [b.id, b.name])))),
          field(pv.status === "HELD" ? "Note (needed)" : "Note", pin("note", pv.status === "HELD" ? "Why held, what the client promised" : "Note (optional)", 200))];
        return h("div", {}, h("div", { class: "dl-form" }, form), errEl,
          pv.posted && h("div", { class: "s" }, "Posted in the Collections of " + fD(pv.posted) + ": only the cheque no, bank, date and note can change here."),
          h("div", { class: "s" }, "Cleared / Received payments are loaded on the Collections screen (Dues this week); nothing is posted until that sheet is saved."),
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
      if (isOpen(r)) b.push(btn("Cheque collected", "C", () => { mode = "chq"; draw(); }), btn("Not collected", "N", () => { mode = "nc"; draw(); }, "sec"));
      if (isOpen(r) || r.state === "POSTPONED") b.push(btn(r.state === "PART" || r.state === "PART_ADJ" ? "Postpone the rest" : "Postpone", "P", () => { mode = "pp"; draw(); }, "sec"));
      if (r.state === "CHEQUE" || r.state === "NOT_COLLECTED") b.push(btn(r.state === "CHEQUE" ? "Undo cheque collected" : "Undo marked NC", "U", () => act(ui, co, r, "UNDO", {}, "Undone: " + r.customer), "sec"));
      else if (r.added || r.expect_on) b.push(btn(r.added ? "Take off the list" : "Undo postpone", "U", () => act(ui, co, r, "UNDO", {}, (r.added ? "Taken off: " : "Postpone undone: ") + r.customer), "sec"));
      // NOTES (owner: "how to add notes"): on every row, whatever its state
      b.push(btn("Text note", "T", () => { v.note = r.note || ""; mode = "note"; draw(); }, "sec"));
      b.push(btn("A payment", "A", () => openPay(null), "sec"));
      b.push(btn("Dues status", "D", () => { closePop(); loanLink(ui, co, r, "dues"); }, "sec"), btn("Receipts", "R", () => { closePop(); loanLink(ui, co, r, "recs"); }, "sec"),
        btn("Loan detail", "E", () => { closePop(); loanLink(ui, co, r, "detail"); }, "sec"), btn("Loan ledger", "L", () => { closePop(); loanLink(ui, co, r, "ledger"); }, "sec"));
      const sumBy = st => pays.filter(st).reduce((a, x) => a + N(x.amount), 0);
      const payBox = pays.length > 0 && h("div", { class: "dl-pays" },
        h("table", { class: "cp-t" }, h("thead", {}, h("tr", {}, h("th", {}, "Payment"), h("th", { class: "n" }, "Amount"), h("th", {}, "Status"), h("th", {}, "Note"))),
          h("tbody", {}, pays.map(p => h("tr", { class: !live(p) ? "done" : null, style: "cursor:pointer", title: "Change it", onclick: () => openPay(p) },
            h("td", {}, PMODE[p.mode] + (p.cheque_no ? " " + p.cheque_no : "") + (p.bank ? " · " + p.bank : "")), h("td", { class: "n" }, M(p.amount)),
            h("td", {}, h("span", { class: pcls(p) }, pst(p) + (p.status_on && !p.posted_on && p.status !== "EXPECTED" ? " " + fDs(p.status_on) : "") + (p.bounces > 0 && p.status !== "BOUNCED" ? " · bounced " + p.bounces + "×" : ""))),
            h("td", {}, p.note || "")))),
          h("tfoot", {}, h("tr", {}, h("td", {}, "Cleared"), h("td", { class: "n" }, M(sumBy(p => p.status === "CLEARED"))), h("td", { colspan: 2 }, "of " + M(r.to_pay) + (sumBy(live) < N(r.to_pay) ? " · not covered " + M(N(r.to_pay) - sumBy(live)) : ""))))));
      return h("div", { class: "dl-pin" }, h("div", { class: "cs-btns dl-acts" }, b), payBox, errEl,
        r.state === "PHONE" && h("div", { class: "s" }, "A phone receipt of this loan is in this week; it reads Posted once approved."),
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

  // ---------- + Add old dues: a loan with overdue dues, tick its dues, the date expected ----------
  async function addOld(ui, co) {
    closePop();
    const back = document.activeElement, before = addDays(ui.from, -1);
    // filters (owner: "add dues -> search box, a filter check box Include NPA; ensure not already in the dues list"):
    // NPA loans only when ticked (their look-up is skipped otherwise: lighter); loans already on this week's list are
    // left out unless "Show loans already on the list" is ticked; a due already on the list cannot be ticked again
    const onList = new Set((ui.data || []).map(r => r.loan_id));
    const s = { npa: !!ui.addNpa, showOn: false, q: "", list: null, loan: null, dues: null, pick: new Set(), date: today() >= ui.from && today() <= addDays(ui.from, 6) ? today() : ui.from, cur: 0 };
    const errEl = h("div", { class: "err-s" });
    const draw = () => {
      let body;
      if (!s.list) body = h("div", { class: "s" }, "Loading the loans with " + odW(1) + " dues…");
      else if (!s.loan) {
        const base = s.list.filter(x => (s.npa || !x.npa) && (s.showOn || !onList.has(x.loan_id))), hid = s.list.filter(x => (s.npa || !x.npa) && !s.showOn && onList.has(x.loan_id)).length;
        const found = base.filter(x => textHas(x.customer + " " + (x.line_name || "") + " " + (x.area || ""), s.q)).slice(0, 60);
        const tick = (k, t, f) => h("label", { class: "dl-tick" }, h("input", { type: "checkbox", checked: s[k], onchange: e => { s[k] = e.target.checked; s.cur = 0; f && f(); draw(); } }), " " + t);
        s.cur = Math.min(s.cur, Math.max(found.length - 1, 0));
        const q = h("input", { class: "dl-q", value: s.q, placeholder: "🔍 Customer, line or area", oninput: e => { s.q = e.target.value; s.cur = 0; draw(); },
          onkeydown: e => { if (e.key === "ArrowDown") { e.preventDefault(); s.cur = Math.min(s.cur + 1, found.length - 1); draw(); }
            else if (e.key === "ArrowUp") { e.preventDefault(); s.cur = Math.max(s.cur - 1, 0); draw(); }
            else if (e.key === "Enter" && found[s.cur]) { e.preventDefault(); pickLoan(found[s.cur]); } } });
        body = h("div", {}, h("div", { class: "row dl-addf" }, q, tick("npa", "Include NPA", () => { ui.addNpa = s.npa; if (s.npa && !s.npaDone) loadNpa(); }), tick("showOn", "Show loans already on the list"),
            hid > 0 && h("span", { class: "s" }, hid + " already on the list not shown")), h("table", { class: "cp-t dl-pick" }, h("thead", {}, h("tr", {}, h("th", {}, "Customer"), h("th", {}, "Line"), h("th", {}, "Loan"), h("th", { class: "n" }, odW()), h("th", { class: "n" }, "Dues"))),
          h("tbody", {}, found.map((x, i) => h("tr", { class: (i === s.cur ? "today " : "") + "dl-click", onclick: () => pickLoan(x) },
            h("td", {}, x.customer, x.npa ? h("small", { class: "neg" }, " NPA") : null, onList.has(x.loan_id) ? h("small", { class: "dl-tag" }, " on the list") : null), h("td", {}, x.line_name || ""), h("td", {}, rep6(x)), h("td", { class: "n" }, M(x.overdue)), h("td", { class: "n" }, String(x.dues || "")))))),
          !found.length && h("div", { class: "s" }, "No loan with " + odW(1) + " dues found."));
        setTimeout(() => { const x = document.querySelector(".dl-q"); if (x && document.activeElement !== x) { x.focus(); x.setSelectionRange(x.value.length, x.value.length); } }, 0);
      } else if (!s.dues) body = h("div", { class: "s" }, "Loading the dues…");
      else {
        const L = s.loan, tot = s.dues.filter(d => s.pick.has(d.due_no)).reduce((a, d) => a + Number(d.to_pay), 0);
        body = h("div", {}, h("div", { class: "s" }, h("button", { class: "mini back-btn", onclick: () => { s.loan = null; s.dues = null; draw(); } }, "‹ Another loan"), " " + L.customer + " · Loan of " + fD(L.loan_date)),
          h("table", { class: "cp-t" }, h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", { class: "n" }, "Due"), h("th", {}, "Date"), h("th", { class: "n" }, "To pay"), h("th", {}, "On the list"))),
            h("tbody", {}, s.dues.map(d => h("tr", { class: d.marked && d.status === "OPEN" && d.expect_on ? "done" : "" },
              h("td", {}, h("input", { type: "checkbox", checked: s.pick.has(d.due_no), disabled: !!d.marked && (d.added || !!d.expect_on || d.status !== "OPEN"), title: d.marked ? "Already on the list" : null, onchange: e => { if (e.target.checked) s.pick.add(d.due_no); else s.pick.delete(d.due_no); draw(); } })),
              h("td", { class: "n" }, String(d.due_no)), h("td", {}, fDs(d.due_date)), h("td", { class: "n" }, M(d.to_pay)),
              h("td", { class: "s" }, d.marked ? (d.status !== "OPEN" ? ST[d.status][0] : d.expect_on ? "expected " + fDs(d.expect_on) : "") : ""))))),
          h("div", { class: "dl-form" }, h("label", { class: "dl-f" }, h("span", { class: "s" }, "Expected on"), dateBox(h, { key: "dl-add", value: s.date, self: true, onChange: v => { s.date = v; } }))),
          errEl, h("div", { class: "cs-btns" }, h("button", { class: "btn", disabled: !s.pick.size, onclick: save }, "Add " + s.pick.size + (s.pick.size === 1 ? " due" : " dues") + (tot ? " · " + M(tot) : ""))));
      }
      const el = popup(h, { title: "Add old dues · " + (s.loan ? s.loan.customer : odW(1) + " before " + fD(ui.from)), wide: true,
        sub: s.loan ? "Tick the dues to collect; they stay on the list until posted, marked NC or taken off." : "Live loans with dues unpaid before this week" + (s.npa ? " and NPA loans" : "") + ".",
        body, onClose: close });
      if (cur) cur.replaceWith(el); else document.body.append(el);
      cur = el;
    };
    let cur = null;
    const close = () => { if (cur) cur.remove(); cur = null; if (back && back.isConnected) back.focus({ preventScroll: true }); };
    const pickLoan = x => { s.loan = x; s.dues = null; draw();
      sb.rpc("dues_list_loan", { p_company: co.id, p_loan: x.loan_id, p_ason: before }).then(({ data, error }) => {
        if (error) { errEl.textContent = niceError(error); return; }
        s.dues = data || []; s.pick = new Set(s.dues.filter(d => !d.marked).map(d => d.due_no)); draw(); }); };
    const save = async () => {
      const nos = [...s.pick]; let n = 0;
      for (const no of nos) {
        const { error } = await sb.rpc("dues_list_set", { p_company: co.id, p_loan: s.loan.loan_id, p_due_no: no, p_action: "ADD", p_date: s.date });
        if (error) { errEl.textContent = niceError(error); break; } n++;
      }
      if (n) { if (toast) toast(n + (n === 1 ? " old due added: " : " old dues added: ") + s.loan.customer); load(ui, co, "quiet"); }
      if (n === nos.length) close();
    };
    draw();
    // live overdue loans (the collection list as on the day before the week); the NPA loans only once "Include NPA" is ticked
    const loadNpa = async () => {
      s.npaDone = true;
      const b = await sb.rpc("rpt_loan_npa", { p_company: co.id, p_ason: before });
      if (b.error) { errEl.textContent = niceError(b.error); return; }
      const npaIds = new Set((b.data || []).filter(x => x.npa).map(x => x.loan_id));
      let npa = [];
      if (npaIds.size) { const r = await sb.rpc("rpt_loan_status", { p_company: co.id, p_ason: before });
        npa = (r.data || []).filter(x => npaIds.has(x.loan_id)).map(x => ({ loan_id: x.loan_id, customer: x.customer, line_name: x.line_name, area: "", loan_date: x.loan_date,
          frequency: x.frequency, every_days: x.every_days, overdue: x.pending, dues: x.pending_dues, npa: true })); }
      s.list = [...(s.list || []).filter(x => !x.npa), ...npa].sort((x, y) => String(x.customer).localeCompare(String(y.customer)));
      if (cur) draw();
    };
    const a = await sb.rpc("rpt_loan_due_list", { p_company: co.id, p_ason: before, p_from: null, p_to: before });
    if (a.error) { s.list = []; errEl.textContent = niceError(a.error); draw(); return; }
    s.list = (a.data || []).map(x => ({ ...x, overdue: x.amount })).sort((x, y) => String(x.customer).localeCompare(String(y.customer)));
    if (s.npa) loadNpa();
    if (cur) draw();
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
  const QLIM = { late: 14, rec: 90, small: 10000, smallDays: 180, slow: 60 };
  const QS = [["B", "B · Chase", "Live, 2 or more dues behind, or more than " + QLIM.late + " days late: the weekly list, biggest past dues first"],
    ["A", "A · Reminder", "Live, 1 due behind, up to " + QLIM.late + " days late: a reminder call or message is enough"],
    ["C", "C · Recovery", "NPA, or no receipt for " + QLIM.rec + " days: decide once (Outcome with a review date), biggest balance first"],
    ["S", "Small balance", "Balance under " + nfLoan(QLIM.small) + " and no receipt for " + QLIM.smallDays + " days: close or adjust"],
    ["P", "Slow payers", "The dues have ended but it paid within " + QLIM.slow + " days: look at it once a month"],
    ["X", "Parked", "An outcome was recorded: back on its review date, when it pays, or when its past dues grow"]];
  const OUTC = [["LEGAL", "Legal"], ["SETTLE", "Settlement offer"], ["WO_CAND", "Write-off candidate"], ["SETTLED_OUT", "Settled outside (entry pending)"],
    ["WRONG_DATA", "Wrong data (check against DOS)"], ["WATCH", "Not worth watching weekly"]];
  const outLabel = k => (OUTC.find(x => x[0] === k) || [, k])[1];
  const daysTo = d => d ? Math.round((Date.parse(today()) - Date.parse(d)) / 864e5) : null;
  const noRcpt = r => daysTo(r.last_coll || r.loan_date);
  function queueOf(ui, r) {
    if (r.removed) return "X";
    const nr = noRcpt(r);
    if (N(r.balance) < QLIM.small && nr >= QLIM.smallDays) return "S";
    if (isNpa(ui, r) || nr >= QLIM.rec) return "C";
    if (r.last_due && r.last_due < ui.from && r.last_coll && nr <= QLIM.slow) return "P";
    if (N(r.whole) >= 2 || (r.since && daysTo(r.since) > QLIM.late)) return "B";
    return "A";
  }
  const whyText = (ui, r) => { const q = queueOf(ui, r), nr = noRcpt(r), late = r.since ? daysTo(r.since) : 0;
    if (q === "X") return r.mark === "OUTCOME" ? "review " + fDs(r.review_on) : "removed";
    if (q === "S") return "balance " + M(r.balance) + " · no receipt " + nr + "d";
    if (q === "C") return (isNpa(ui, r) ? "NPA" : "") + (nr >= QLIM.rec ? (isNpa(ui, r) ? " · " : "") + (r.last_coll ? "no receipt " + nr + "d" : "never paid") : "");
    if (q === "P") return "dues ended " + fDs(r.last_due) + " · paid " + nr + "d ago";
    return pastWords(r) + " · " + late + "d late"; };
  const QSORT = { B: (a, b) => N(b.past_amt) - N(a.past_amt), A: (a, b) => String(a.since).localeCompare(String(b.since)), C: (a, b) => N(b.balance) - N(a.balance),
    S: (a, b) => N(b.balance) - N(a.balance), P: (a, b) => String(a.last_coll).localeCompare(String(b.last_coll)), X: (a, b) => String(a.review_on || "").localeCompare(String(b.review_on || "")) };
  const BACK = { review: "review date", paid: "paid since", worse: "past dues grew" };
  // one loan or MANY (ticked): Promise / Note / Outcome / Undo through due_past_mark
  async function markRun(ui, co, rows, action, o) {
    const { data, error } = await sb.rpc("due_past_mark", { p_company: co.id, p_loans: rows.map(r => r.loan_id), p_pasts: rows.map(r => N(r.past_amt)),
      p_action: action, p_outcome: o.outcome || null, p_date: o.date || null, p_note: o.note || "" });
    if (error) return niceError(error);
    if (ui.tk) rows.forEach(r => ui.tk.delete(r.loan_id));
    if (toast) toast((action === "OUTCOME" ? "Outcome saved" : action === "PROMISE" ? "Promise saved" : action === "UNDO" ? "Marks undone" : "Note saved") + ": " + data + (data === 1 ? " loan" : " loans"));
    load(ui, co, "quiet"); return null;
  }
  // the bulk sheet (and the single loan's Outcome): fields by action
  function openBulk(ui, co, rows, action) {
    const back = document.activeElement; let el = null;
    const close = () => { if (el) el.remove(); el = null; if (back && back.isConnected) back.focus({ preventScroll: true }); };
    const o = { outcome: "", date: action === "OUTCOME" ? addDays(today(), 30) : addDays(today(), 1), note: "" };
    const err = h("div", { class: "err-s" }), ta = h("textarea", { class: "fu-note", rows: 2, placeholder: rows.length > 1 ? "One note for all (needed)" : "Note (needed)", oninput: e => { o.note = e.target.value; } });
    const sel = action === "OUTCOME" && h("select", { onchange: e => { o.outcome = e.target.value; } }, h("option", { value: "" }, "Choose the outcome…"), OUTC.map(([k, t]) => h("option", { value: k }, t)));
    const quick = action === "OUTCOME" && h("span", { class: "dl-qd" }, [[30, "1 month"], [90, "3 months"], [180, "6 months"]].map(([d, t]) =>
      h("button", { class: "mini", onclick: () => { o.date = addDays(today(), d); const x = el && el.querySelector('.dtb-in[data-dk="dlb-dt"]'); if (x) { x.value = fD(o.date); } } }, t)));
    const go = async () => { const e = await markRun(ui, co, rows, action, o); if (e) err.textContent = e; else close(); };
    const sum = rows.reduce((a, r) => a + N(r.past_amt), 0), bal = rows.reduce((a, r) => a + N(r.balance), 0);
    const body = h("div", { class: "fu-clr" },
      rows.length > 1 && h("div", { class: "s dl-blist" }, rows.slice(0, 8).map(r => r.customer).join(", ") + (rows.length > 8 ? " and " + (rows.length - 8) + " more" : "")),
      sel && h("div", { class: "dl-frow" }, h("label", { class: "s" }, "Outcome"), sel),
      action !== "NOTE" && action !== "UNDO" && h("div", { class: "dl-frow" }, h("label", { class: "s" }, action === "OUTCOME" ? "Review on" : "Promised on"),
        dateBox(h, { key: "dlb-dt", value: o.date, onChange: v => { o.date = v; } }), quick),
      action !== "UNDO" && ta,
      action === "UNDO" && h("div", { class: "s" }, "Their Promise / Note / Outcome marks are taken off; the loans go back to their queues."),
      err, h("div", { class: "row" }, h("button", { class: "btn sec", onclick: close }, "Cancel"),
        h("button", { class: "btn", onclick: go }, action === "OUTCOME" ? "Save outcome" : action === "PROMISE" ? "Save promise" : action === "UNDO" ? "Undo marks" : "Save note")));
    el = popup(h, { title: (action === "OUTCOME" ? "Outcome" : action === "PROMISE" ? "Promise date" : action === "UNDO" ? "Undo marks" : "Note") + " · " + (rows.length === 1 ? rows[0].customer : rows.length + " loans"),
      sub: action === "OUTCOME" ? "The loans leave the queues until the review date, unless they pay or their past dues grow" : null,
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
      busy = false; load(ui, co, "quiet");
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
  const canRemove = () => ["admin", "manager"].includes(state.me && state.me.role) && state.company && state.company.company_type !== "BRANCH";
  const pastWords = r => N(r.whole) >= 1 ? N(r.whole) + (N(r.whole) === 1 ? " due" : " dues") + (N(r.part) > 0 ? " + " + M(r.part) : "") : "part " + M(r.past_amt);
  const markText = r => !r.mark ? "" : r.mark === "OUTCOME" ? "⚑ " + outLabel(r.outcome) + " · review " + fDs(r.review_on) + (r.back_why ? " · back: " + BACK[r.back_why] : "") + (r.mark_note ? " · " + r.mark_note : "") : r.mark === "PROMISED" ? "Promised " + fDs(r.mark_on) + " · " + (r.mark_note || "") : r.mark === "REMOVED" ? "Removed · " + (r.mark_note || "") : "📝 " + (r.mark_note || "");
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
        ft && h("div", { class: "s" }, h("span", { class: "fu-st " + (FU[fu.code] || [, ""])[1] }, fuLabel(fu)), " ", ft.t, ft.todo ? h("b", { class: "fu-todo" }, " → " + ft.todo) : null),
        r.mark && h("div", { class: "s dl-note" }, markText(r) + (r.mark_by ? " · " + r.mark_by : "")),
        mode && [mode === "PROMISE" && h("div", { class: "row" }, h("label", { class: "s" }, "Promised on"), dateBox(h, { key: "dlp-dt", value: dt, onChange: v => { dt = v; } })),
          ta, err, h("div", { class: "row" }, btn("Cancel", () => { mode = null; draw(); }, "sec"),
            btn(mode === "PROMISE" ? "Save promise" : "Save note", () => run(mode)))],
        !mode && h("div", { class: "row fu-acts" },
          btn("Promise date", () => { mode = "PROMISE"; draw(); }), btn("Note", () => { mode = "NOTE"; draw(); }, "sec"),
          canRemove() && btn("Outcome…", () => { close(); openBulk(ui, co, [r], "OUTCOME"); }, "sec"),
          canWo() && N(r.balance) > 0 && btn("Write off…", () => { close(); openWriteOff(ui, co, [r]); }, "sec"),
          r.mark && btn("Undo mark", () => run("UNDO"), "sec"),
          btn("Dues status", () => { close(); loanLink(ui, co, r, "dues"); }, "sec"), btn("Receipts", () => { close(); loanLink(ui, co, r, "recs"); }, "sec"),
          btn("Loan detail", () => { close(); loanLink(ui, co, r, "detail"); }, "sec"), btn("Loan ledger", () => { close(); loanLink(ui, co, r, "ledger"); }, "sec")));
      const n = popup(h, { title: "Past dues · " + r.customer, sub: "Loan of " + fD(r.loan_date) + " · " + M(r.loan_amount) + " · balance " + M(r.balance),
        chips: [["Past dues", pastWords(r) + " · " + M(r.past_amt), "neg"], ["Since", fD(r.since)], ["Last paid", r.last_coll ? fD(r.last_coll) : "none"],
          N(r.wk_due) > 0 && ["This week", M(r.wk_paid) + " of " + M(r.wk_due)]].filter(Boolean), body, cls: "dl-big", onClose: close });
      if (el) el.replaceWith(n); else { document.body.append(n); guard(n); } el = n; if (mode) setTimeout(() => ta.focus(), 0); };
    draw();
  }
  function pastPage(ui, co, top) {
    const all = (ui.past || []).filter(r => (!ui.line || (r.line_name || "(no line)") === ui.line) && !(ui.wo && ui.wo.has(r.loan_id)));
    if (!ui.past) return h("div", { class: "gd-page" }, top, h("div", { class: "card s" }, "Loading…"));
    const q = ui.q || "B", qn = k => all.filter(r => queueOf(ui, r) === k);
    const rs = qn(q).sort(QSORT[q]);
    ui.tk ||= new Set(); const shownIds = new Set(rs.map(r => r.loan_id)); [...ui.tk].forEach(id => { if (!shownIds.has(id)) ui.tk.delete(id); });
    const ticked = rs.filter(r => ui.tk.has(r.loan_id));
    const qbar = h("div", { class: "dl-qbar" }, h("span", { class: "seg-g" }, QS.map(([k, t, tip]) => { const l = qn(k);
        return h("button", { class: "seg" + (q === k ? " on" : ""), title: tip, onclick: () => { ui.q = k; ui.tk.clear(); render(); } },
          t + " ", h("b", {}, String(l.length)), l.length && k !== "A" && k !== "X" ? h("small", { class: "s" }, " " + M(l.reduce((a, r) => a + N(k === "B" || k === "P" ? r.past_amt : r.balance), 0))) : null); })),
      h("span", { class: "s dl-qtip" }, (QS.find(x => x[0] === q) || [])[2]),
      h("span", { class: "grow" }),
      can() && rs.length && h("button", { class: "mini", onclick: () => { if (ticked.length === rs.length) ui.tk.clear(); else rs.forEach(r => ui.tk.add(r.loan_id)); render(); } },
        ticked.length === rs.length ? "Untick all" : "Tick all " + rs.length));
    // BULK (owner's plan: "tick many loans, choose an outcome and write one note for all of them")
    const bulk = ticked.length > 0 && h("div", { class: "dl-bulk" }, h("b", {}, ticked.length + (ticked.length === 1 ? " loan ticked" : " loans ticked")),
      h("span", { class: "s" }, " · past dues " + M(ticked.reduce((a, r) => a + N(r.past_amt), 0)) + " · balance " + M(ticked.reduce((a, r) => a + N(r.balance), 0))),
      canRemove() && h("button", { class: "btn", onclick: () => openBulk(ui, co, ticked, "OUTCOME") }, "Outcome…"),
      h("button", { class: "btn sec", onclick: () => openBulk(ui, co, ticked, "PROMISE") }, "Promise…"),
      h("button", { class: "btn sec", onclick: () => openBulk(ui, co, ticked, "NOTE") }, "Note…"),
      ticked.some(r => r.mark) && h("button", { class: "btn sec", onclick: () => openBulk(ui, co, ticked.filter(r => r.mark), "UNDO") }, "Undo marks"),
      canWo() && h("button", { class: "btn sec", title: "Write off the ticked loans' balances (one date and reason for all)", onclick: () => openWriteOff(ui, co, ticked.filter(r => N(r.balance) > 0)) }, "Write off…"),
      h("button", { class: "mini", onclick: () => { ui.tk.clear(); render(); } }, "Untick"));
    if (!rs.length) return h("div", { class: "gd-page" }, top, qbar, h("div", { class: "card s" }, q === "X" ? "No parked loans." : "No loans in this queue this week."));
    const typ = r => r.frequency === "MONTHLY" ? "MLY" : (r.every_days || 1) + "D";
    const tickCell = r => r._tot || !can() ? "" : h("input", { type: "checkbox", class: "dl-tk", checked: ui.tk.has(r.loan_id), title: "Tick for a bulk Outcome / Promise / Note",
      onclick: e => { e.stopPropagation(); if (e.target.checked) ui.tk.add(r.loan_id); else ui.tk.delete(r.loan_id); render(); } });
    const cols = [{ t: "#", v: (r, n) => n === "" ? "" : String(n), k: false },
      can() && { t: "✓", v: tickCell, k: false, cls: "dl-tkc", hcls: "dl-tkc" },
      { t: "Customer", v: r => custCell(ui, r), val: r => r.customer, cls: "nm" },
      { t: "Why", v: r => r._tot ? "" : h("span", { class: "s" }, whyText(ui, r)), val: r => whyText(ui, r) },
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
    return h("div", { class: "gd-page" }, top, qbar, bulk, grid(h, ui.gst, { cols: cols.filter(Boolean), rows: rs, rowKey: r => r.loan_id, freeze: can() ? 3 : 2, key: "dueslist-past-" + q, tcls: "dl-t" + (rs.some(r => r.descr || r.pr_name) ? "" : " dl-noopt"),
      title: (QS.find(x => x[0] === q) || [])[1] + " · week " + fDs(ui.from), onRow: r => openPast(ui, co, r), rowDt: "Promise / Note / Outcome",
      total: dd => [{ customer: dd.length + (dd.length === 1 ? " loan" : " loans"), past_amt: dd.reduce((a, r) => a + N(r.past_amt), 0), balance: dd.reduce((a, r) => a + N(r.balance), 0), _tot: true }],
      help: "↑ ↓ choose · Enter (or a second click) = Promise date / Note / Outcome (with a review date) / Write off / Dues status / Ledger · tick lines for a bulk Outcome / Promise / Note · on Past dues: the loan's dues; on Last paid: the receipts" }));
  }

  // ---------- the list ----------
  function page() {
    const co = state.company, ui = U();
    if (!co) return h("div", { class: "card" }, "Choose a company first.");
    load(ui, co);
    const to = addDays(ui.from, 6), all = ui.data || [];
    const lines = [...new Set(all.map(r => r.line_name || "(no line)"))].sort();
    const rs = all.filter(r => (!ui.line || (r.line_name || "(no line)") === ui.line) && showOk(ui, r) && npaOk(ui, r));
    const open = all.filter(isOpen), colN = all.filter(isCol).length, posted = all.filter(r => r.state === "COLLECTED").length, adjN = all.filter(r => r.state === "ADJUSTED").length;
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
      h("span", { class: "seg-g" }, h("button", { class: "seg" + (ui.view !== "past" ? " on" : ""), onclick: () => { ui.view = "week"; render(); } }, "Dues"),
        h("button", { class: "seg" + (ui.view === "past" ? " on" : ""), title: "Older dues still to follow up (Enter on a line: Promise / Note / Remove)", onclick: () => { ui.view = "past"; render(); } },
          "Past dues" + (ui.past ? " (" + ui.past.filter(r => !r.removed && !(ui.wo && ui.wo.has(r.loan_id))).length + ")" : ""))),
      h("label", { class: "s" }, "Line"), h("select", { onchange: e => { ui.line = e.target.value; render(); } }, h("option", { value: "" }, "All lines"), lines.map(l => h("option", { value: l, selected: ui.line === l }, l))),
      ui.view !== "past" && h("label", { class: "s" }, "Loans"), ui.view !== "past" && h("select", { title: "Live loans, NPA loans or both", onchange: e => { ui.npaF = e.target.value; render(); } },
        NPAF.map(([k, t]) => { const src = ui.view === "past" ? (ui.past || []).filter(r => !r.removed) : ui.data || [], ids = new Set(src.map(r => r.loan_id).filter(id => !(ui.wo && ui.wo.has(id))));
          const n = !ui.fu ? null : k === "all" ? null : [...ids].filter(id => { const x = ui.fu.get(id); return (k === "npa") === !!(x && x.npa); }).length;
          return h("option", { value: k, selected: (ui.npaF || "all") === k }, t + (n == null ? "" : " (" + n + ")")); })),
      ui.view !== "past" && h("label", { class: "s" }, "Show"), ui.view !== "past" && h("select", { onchange: e => { ui.show = e.target.value; render(); } },
        SHOW.map(([k, t]) => h("option", { value: k, selected: (SHOW.some(x => x[0] === ui.show) ? ui.show : "all") === k }, t + (ui.data && k !== "all" ? " (" + all.filter(r => showOk({ show: k }, r)).length + ")" : "")))),
      h("span", { class: "seg-g", title: "Format: Full or Short columns" }, [["full", "Full"], ["short", "Short"]].map(([k, t]) =>
        h("button", { class: "seg" + (fmt() === k ? " on" : ""), onclick: () => { setFmt(k); render(); } }, t))),
      h("span", { class: "grow" }),
      excelBtn(h), h("button", { class: "mini rp-print", title: "Print the list as shown", onclick: () => printAsk(h) }, "Print"),
      can() && h("button", { class: "mini", title: "Alt+A", onclick: () => addOld(ui, co) }, "+ Add old dues")),
      // FILTER BAR TEXT ON ITS OWN SMALL LINE (owner: "the filter line keeps wrapping; any text, make it small in the next line")
      ui.view === "past" && ui.past ? h("div", { class: "fb-note" }, ui.past.filter(r => !r.removed).length + " loans with past dues · " + M(ui.past.filter(r => !r.removed).reduce((a, r) => a + N(r.past_amt), 0))
        + " · sorted into queues: B Chase is the weekly list")
      : ui.data && h("div", { class: "fb-note" }, open.length + " to collect · " + M(open.reduce((a, r) => a + left(r), 0)) + " · " + colN + " collected · " + posted + " posted" + (adjN ? " · " + adjN + " adjusted" : "")));
    // PRINT (owner: "how to print?"): the Print button prints the list as shown (this Line and Show choice, Full / Short);
    // on paper the bar is replaced by one heading line
    const showName = (SHOW.find(x => x[0] === ui.show) || SHOW[0])[1];
    const ptitle = h("div", { class: "gd-ptitle dl-ptitle" }, h("b", {}, "Dues list · " + co.name), h("span", {}, "Week " + fD(ui.from) + " – " + fD(to)),
      ui.line && h("span", {}, "Line " + ui.line), ui.view === "past" && h("span", {}, "Past dues · " + (QS.find(x => x[0] === (ui.q || "B")) || [])[1]),
      ui.view !== "past" && ui.npaF && ui.npaF !== "all" && h("span", {}, ui.npaF === "npa" ? "NPA loans only" : "Live loans only"), ui.show !== "all" && h("span", {}, showName), ui.data && h("span", {}, open.length + " to collect · " + M(open.reduce((a, r) => a + left(r), 0)) + " · " + colN + " collected · " + posted + " posted" + (adjN ? " · " + adjN + " adjusted" : "")));
    { const d = new Date(), p2 = n => String(n).padStart(2, "0");
      ptitle.append(h("span", { class: "dl-pon" }, "Printed " + p2(d.getDate()) + "/" + p2(d.getMonth() + 1) + "/" + d.getFullYear() + " " + p2(d.getHours()) + ":" + p2(d.getMinutes()))); }
    bar.classList.add("noprint"); const top = [ptitle, bar];
    if (ui.err) return h("div", { class: "gd-page" }, top, h("div", { class: "err" }, ui.err));
    if (ui.view === "past") return pastPage(ui, co, top);
    if (!ui.data) return h("div", { class: "gd-page" }, top, h("div", { class: "card s" }, "Loading…"));
    if (!rs.length) return h("div", { class: "gd-page" }, top, h("div", { class: "card s" }, all.length ? "Nothing to show with this choice." : "No dues expected in this week."));
    const pill = r => { const s = ST[r.state] || [r.state, ""]; return h("span", {}, h("span", { class: "dl-st " + s[1] }, s[0]), r.note ? h("small", { class: "dl-note", title: r.note }, " 📝 " + r.note) : null); };
    // To pay = what is still LEFT on the due (a Part posted row: the rest, "of <due>" under it)
    const payCell = r => r._tot ? M(r.to_pay) : r.state === "PART" || r.state === "PART_ADJ" ? h("span", { title: (r.state === "PART" ? "Posted " : "Adjusted ") + M(r.paid_week) + " of " + M(r.to_pay) }, M(left(r)), h("small", { class: "dl-tag" }, " of " + M(r.to_pay))) : M(left(r));
    const exp = r => h("span", {}, fDs(shown(r)) + " " + dayName(shown(r)),
      r.carried ? h("small", { class: "dl-tag" + (r.nc_on ? " neg" : "") }, r.nc_on ? " carried · NC " + fDs(r.nc_on) : " carried") : r.state === "POSTPONED" ? h("small", { class: "dl-tag" }, " → " + fDs(r.expect_on)) : r.added ? h("small", { class: "dl-tag" }, " added") : r.expect_on ? h("small", { class: "dl-tag" }, " agreed") : null,
      r.pp_count > 1 ? h("small", { class: "dl-tag neg", title: "Postponed " + r.pp_count + " times: promises not kept" }, " · postponed " + r.pp_count + "\u00D7") : null);
    if (phone()) return h("div", {}, top, rs.map(r => h("button", { class: "card dr-card", onclick: () => openRow(ui, co, r) },
      h("div", { class: "row" }, h("b", {}, r.customer), h("span", { class: "grow" }), pill(r)),
      h("div", { class: "s" }, exp(r), " · due " + r.due_no + "/" + (r.n_dues || "?") + " · " + M(left(r)) + (r.state === "PART" || r.state === "PART_ADJ" ? " left of " + M(r.to_pay) : "")),
      r.note && h("div", { class: "s dl-note" }, "📝 " + r.note),
      ui.fu && ui.fu.get(r.loan_id) && N(ui.fu.get(r.loan_id).sev) <= 5 && h("div", { class: "s" }, fuCell(ui, r), " ", fuText(ui.fu.get(r.loan_id)).todo),
      h("div", { class: "s" }, "Loan " + M(r.loan_amount) + " of " + fDs(r.loan_date) + " · Bal " + M(r.balance) + (fmt() === "full" && N(r.overdue) > 0 ? " · " + odW() + " " + M(r.overdue) : "")),
      (r.descr || r.pr_name) && h("div", { class: "s" }, [r.descr, r.pr_name].filter(Boolean).join(" · ")))));
    // FORMAT (owner): Full = Expected, Customer, Loan amt, Loan date, Due, Overdue, Closing, Balance, Desc, Pr.Name, To pay;
    // Short = Expected, Customer, Loan amt, Loan date, Balance, Desc, Pr.Name, To pay; both end with the State (the
    // actions go by it); overdue / balance are AS ON TODAY, receipts paying the oldest dues first, as Loan detail (migration 140)
    const full = fmt() === "full", typ = r => r.frequency === "MONTHLY" ? "MLY" : (r.every_days || 1) + "D";
    const cols = [{ t: "#", v: (r, n) => n === "" ? "" : String(n), k: false },
      { t: "Expected", v: r => r._tot ? "" : exp(r), val: r => shown(r) }, { t: "Customer", v: r => custCell(ui, r), val: r => r.customer, cls: "nm" },
      { t: "Follow-up", tip: "The loan's real status (Loan reports > Follow-up): a due counts as behind some days after its date (Settings > Loans); the tip says what to do", v: r => r._tot ? "" : fuCell(ui, r), val: r => { const x = ui.fu && ui.fu.get(r.loan_id); return x ? x.sev : 9; } },
      { t: "Loan amt", num: true, v: r => r._tot ? "" : M(r.loan_amount), val: r => r.loan_amount },
      { t: "Loan date", v: r => r._tot ? "" : h("span", { title: "Loan of " + fD(r.loan_date) }, fDs(r.loan_date), h("small", { class: "dl-tag" }, " " + typ(r))), val: r => r.loan_date },
      full && { t: "Due", v: r => r._tot ? "" : r.due_no + "/" + (r.n_dues || "?") + " · " + fDs(r.due_date), drill: r => r._tot ? null : () => loanLink(ui, co, r, "dues"), dt: "the loan's dues status" },
      // SMALL SHORT (migration 144): a tolerated short is in the overdue money but is NOT late: shown quiet "short 100"
      full && { t: odW(), tip: getDisplay().duewk === "week" ? "As on today: dues before this week still unpaid; this week's receipts first pay this week's due, the rest the older dues (Settings > Loans)" : "As on today: dues before this week still unpaid (receipts pay the oldest dues first, as in Loan detail)", num: true, v: r => r._tot ? M(r.overdue) : odCell(r), drill: r => r._tot ? null : () => loanLink(ui, co, r, "dues"), dt: "the loan's dues status", val: r => r.overdue },
      full && { t: "Closing", v: r => r._tot ? "" : fDs(r.last_due), val: r => r.last_due },
      { t: "Balance", tip: "As on today, after every receipt · Enter or a second click: the loan's ledger (every receipt)", num: true, v: r => M(r.balance), val: r => r.balance,
        drill: r => r._tot ? null : () => loanLink(ui, co, r, "ledger"), dt: "the loan ledger" },
      { t: "Desc", v: r => r._tot ? "" : r.descr || "", cls: "dl-opt", hcls: "dl-opt" }, { t: "Pr.Name", v: r => r._tot ? "" : r.pr_name || "", cls: "dl-opt", hcls: "dl-opt" },
      { t: "To pay", tip: "Still to pay on this due; only a receipt that reached this due (after the older ones) counts", num: true, v: payCell, val: r => left(r) }, { t: "Col. amt", tip: "Payments cleared / received on the Dues list (a row's pop-up: A payment); Collections loads them", num: true,
        v: r => r._tot ? (N(r.col_amt) ? M(r.col_amt) : "") : !(r.pays || []).length ? "" : h("span", { title: (r.pays || []).map(p => PMODE[p.mode] + (p.cheque_no ? " " + p.cheque_no : "") + " " + M(p.amount) + " · " + pst(p)).join("\n") },
          N(r.col_amt) ? M(r.col_amt) : "", h("small", { class: "dl-tag" + ((r.pays || []).some(p => p.status === "BOUNCED" || p.status === "HELD") ? " neg" : "") },
            " " + (r.pays || []).length + (N(r.col_amt) ? "" : (r.pays.length === 1 ? " payment" : " payments")) + (N(r.ready_amt) ? " · ready" : ""))), val: r => N(r.col_amt) },
      { t: "State", v: r => r._tot ? "" : pill(r), val: r => (ST[r.state] || [r.state])[0] }].filter(Boolean);
    return h("div", { class: "gd-page" }, top, grid(h, ui.gst, { cols, rows: rs, rowKey: r => r.loan_id + ":" + r.due_no, freeze: 3, key: "dueslist-" + fmt(), tcls: "dl-t" + (rs.some(r => r.descr || r.pr_name) ? "" : " dl-noopt"),
      title: "Dues " + fDs(ui.from) + " – " + fDs(to), onRow: r => openRow(ui, co, r), rowDt: "its actions",
      // a loan with several dues on the list counts its overdue / balance once in the total
      total: dd => { const once = new Map(dd.map(r => [r.loan_id, r]));
        return [{ customer: dd.length + (dd.length === 1 ? " due" : " dues"), to_pay: dd.reduce((a, r) => a + left(r), 0), col_amt: dd.reduce((a, r) => a + N(r.col_amt), 0),
          overdue: [...once.values()].reduce((a, r) => a + N(r.overdue), 0), balance: [...once.values()].reduce((a, r) => a + N(r.balance), 0), _tot: true }]; },
      help: "↑ ↓ choose · Enter (or a second click) = Cheque collected (C) / Not collected (N) / Postpone (P) / Text note (T) / A payment (A) / Dues status (D) / Receipts (R) / Loan detail (E) / Loan ledger (L) / Undo (U) · on Due / " + odW() + ": the loan's dues status · on Balance: its ledger · Alt+A add old dues" }));
  }
  page.refresh = () => { const ui = U(); ui.key = ""; };
  // Alt+A = + Add old dues (only while this screen shows and no pop-up is open)
  document.addEventListener("keydown", e => { if (state.view !== "dueslist" || !can() || document.querySelector(".modal")) return;
    if (e.altKey && !e.ctrlKey && (e.code === "KeyA" || (e.key || "").toLowerCase() === "a")) { e.preventDefault(); const co = state.company; if (co) addOld(U(), co); } });
  return page;
}
