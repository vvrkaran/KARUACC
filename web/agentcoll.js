// AGENT COLLECTIONS WITH APPROVAL (owner: "any entries by an agent, regardless of line, should be saved in a temporary space;
// an alert should come to the Manager / Admin to review and approve; added into the day's Collections screen in the
// approving order with a flag; the Manager can still modify / delete as usual; once approved the agent can't update / delete";
// "separate lines": two receipts of one loan on one day are allowed, with a warning; mostly online; no customer receipt now).
// Migration 100 (agent_coll_* functions). Two screens:
//   "My collections" (page agentcoll; admin / manager / agent; phone first): customer -> loan -> amount (the due filled in)
//     -> mode -> Save = WAITING; the day's own receipts with their status (Waiting: change / delete; Approved: locked;
//     Rejected: the reason)
//   "Approve collections" (page agentapprove; admin / manager): every WAITING receipt of the company, tick and Approve (in
//     the order ticked) or Reject with a reason; other companies with receipts waiting are listed to switch to
// The 🔔 alert in the top bar (app.js pendBtn) opens the approve screen.
import { dateBox } from "./datebox.js";
import { nfLoan, odW } from "./display.js";
import { loanPop } from "./loanpop.js";
import { inWords } from "./amtwords.js";
// the amount in words for the Amount box ("5,000 · Five thousand"); nothing for an empty / odd figure
const agWords = v => { const n = Number(String(v || "").replace(/,/g, "")); if (!(n > 0)) return "\u00A0"; const w = inWords(n); return nfLoan(n) + " · " + w.charAt(0).toUpperCase() + w.slice(1); };   // the Loan detail pop-up (agent screen: interest / documents left out)

const MODES = [["CHEQUE", "Bank"], ["CASH", "Col Ac"]];   // owner: only Bank (default) and Col Ac (= the Cash mode); migration 131
const modeName = m => (MODES.find(x => x[0] === m) || [m, m])[1];
const today = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const fmtD = s => s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(2, 4) : "";
const time = s => { try { return new Date(s).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }); } catch (e) { return ""; } };
const loanShort = r => { const d = String(r.loan_date || ""); const t = r.frequency === "MONTHLY" ? "MLY" : (d => d === 14 ? "2WK" : d + "D")(r.every_days || (r.frequency === "WEEKLY" ? 7 : 1));
  return d.slice(8, 10) + d.slice(5, 7) + d.slice(2, 4) + " " + t; };
const R = n => nfLoan(Number(n || 0));
// THREE STEPS (owner, 30/12/2026, migration 191): Collected (WAITING) -> Approved (optional) -> Posted (on a Collections
// sheet line: r.posted); posting is done in Collections > Load > Phone entries
const stK = r => r.posted ? "POSTED" : r.status;
const ST = { WAITING: ["Collected", "ag-w"], APPROVED: ["Approved", "ag-ok"], REJECTED: ["Rejected", "ag-no"], POSTED: ["Posted", "ag-ok"] };

export function makeAgentColl(env) {
  const { h, sb, state, render, toast, niceError, picker } = env;

  // ---------------- OFFLINE (owner: "Offline phone entry"; migration 101) ----------------
  // On the phone, per person (keys carry the user id, so another login on the same phone sees nothing of it):
  //   agPack:<user>:<company>  the company's running loans (customer, line, area, phone) with their due figures
  //                            (agent_coll_pack as on the day it was saved) and the receipts lists last seen, saved each
  //                            time My collections loads with the signal; used when there is none
  //   agQ:<user>               receipts typed with no signal (any company), in order; each has an id made on the phone (cid)
  // sync() sends the waiting ones (agent_coll_save with p_client = cid and p_at = the time typed: a receipt sent twice is
  // saved once); it runs when the signal comes back, every 30 s while some wait, on opening the screen and at start-up.
  // A receipt the database refuses (e.g. the loan was deleted) stays on the phone in red with the reason, to delete.
  const uid = () => (state.me && (state.me.user_id || state.me.id)) || (state.session && state.session.user && state.session.user.id) || "";
  const lsGet = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* the phone's storage is full */ } };
  const packKey = co => "agPack:" + uid() + ":" + co, qKey = () => "agQ:" + uid();
  const queue = () => lsGet(qKey(), []);
  const setQueue = q => lsSet(qKey(), q);
  const netErr = e => !navigator.onLine || /failed to fetch|networkerror|network request failed|load failed|fetch failed|timed? ?out/i.test(String((e && (e.message || e.details)) || e || ""));
  const newId = () => (crypto && crypto.randomUUID) ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16); });
  // weak signal: a call that does not answer in time counts as no signal (a receipt then waits on the phone; if the slow
  // call did get through after all, sending it again returns the same receipt: no second one)
  const timed = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r({ error: { message: "timed out" } }), ms))]);
  let syncing = false, lastSync = null;
  async function sync(quiet) {
    if (syncing || !uid()) return 0;
    let q = queue(); const todo = q.filter(x => !x.err);
    if (!todo.length || !navigator.onLine) return 0;
    syncing = true; let sent = 0;
    try {
      for (const it of todo) {
        const { error } = await timed(sb.rpc("agent_coll_save", { p_id: null, p_company: it.company_id, p_loan: it.loan_id, p_date: it.date, p_amount: it.amount,
          p_mode: it.pm, p_note: it.note || "", p_client: it.cid, p_at: it.at }), 20000);
        q = queue();
        if (error && netErr(error)) break;
        if (error) { const x = q.find(y => y.cid === it.cid); if (x) { x.err = niceError(error); setQueue(q); } continue; }
        setQueue(q.filter(y => y.cid !== it.cid)); sent++;
      }
    } finally { syncing = false; }
    if (sent) { lastSync = new Date(); const u = state.ui.agentcoll; if (u) u.list = null;
      if (!quiet) toast("Sent " + sent + " receipt" + (sent > 1 ? "s" : "") + " kept on this phone · waiting for approval"); render(); }
    return sent;
  }
  // the signal is back: fetch the fresh lists (the screen used the phone's copy), then send what waits
  window.addEventListener("online", () => { const u = state.ui.agentcoll;
    if (u) { u.listWait = false; u.list = null; if (u.off || u.noPack) { u.loans = null; u.noPack = false; } }
    sync(); render(); });
  window.addEventListener("offline", () => render());
  setInterval(() => { if (queue().some(x => !x.err) && navigator.onLine) sync(); }, 30000);

  // ---------------- My collections ----------------
  function myPage() {
    const co = state.company;
    const ui = (state.ui.agentcoll ||= { date: today(), list: null, loans: null, st: null, f: null, coId: null });
    if (ui.coId !== co.id) Object.assign(ui, { coId: co.id, list: null, loans: null, st: null, f: null, off: false, listOld: null });
    ui.f ||= { pm: "CHEQUE" };   // Bank is the default mode (owner)
    const f = ui.f;
    if (!ui.loans && !ui.loadingL && !ui.noPack) loadLoans(ui, co);
    if (!ui.list && !ui.loadingList && !ui.listWait) loadList(ui);
    if (!ui.synced) { ui.synced = true; sync(true); }
    const custs = () => { const m = new Map(); for (const l of ui.loans || []) { const p = l.parties || {};
        if (!m.has(l.party_id)) m.set(l.party_id, { id: l.party_id, name: p.name || "?", code: "", n: 0, find: [p.name_ta, p.phone, p.area].filter(Boolean).join(" "), line: p.line || "", area: p.area || "" });
        m.get(l.party_id).n++; }
      return [...m.values()].sort((a, b) => a.name.localeCompare(b.name)).map(c => ({ ...c, sub: [c.n > 1 ? c.n + " loans" : "", c.line, c.area].filter(Boolean).join(" · ") })); };
    const pickCust = () => picker.openPicker({ title: "Customer", items: custs(), value: f.party, onPick: id => {
      if (!id) return; const it = custs().find(c => c.id === id); Object.assign(f, { party: id, partyName: it ? it.name : "", loan: null, chk: null, amt: "", amtTyped: false });
      const ls = (ui.loans || []).filter(l => l.party_id === id); if (ls.length === 1) chooseLoan(ls[0]); else render(); } });
    const chooseLoan = l => { f.loan = l.id; f.loanRow = l; f.chk = null; render(); check(); };
    // the receipts of this loan on the day kept on this phone (not sent yet), for the warning
    const phoneSame = () => queue().filter(x => x.loan_id === f.loan && x.date === ui.date && x.cid !== f.qid)
      .map(x => ({ src: "on this phone", amount: x.amount, at: x.at }));
    // with no signal: the loan's figures as saved on the phone (rpt_loan_status of that day)
    const offCheck = () => { const s = (ui.st || {})[f.loan] || {}, l = f.loanRow || {};
      const seen = (ui.listOld || ui.list || []).filter(x => x.loan_id === f.loan && x.coll_date === ui.date && x.status === "WAITING" && x.id !== f.id)
        .map(x => ({ src: "waiting", amount: x.amount, at: x.entered_at }));
      return { off: true, n_dues: s.n_dues || l.n_dues, due_no: s.due_no, due_date: s.due_date, due: Number(s.due || 0),
        overdue: s.overdue || 0, balance: s.balance != null ? s.balance : l.loan_amount, same: seen }; };
    const check = async () => {
      if (!f.loan) return;
      let data = null;
      if (navigator.onLine) { const r = await timed(sb.rpc("agent_coll_check", { p_company: co.id, p_loan: f.loan, p_date: ui.date, p_except: f.id || null }), 8000);
        if (r.error && !netErr(r.error)) { toast(niceError(r.error)); return; } data = r.error ? null : r.data; }
      f.chk = data || offCheck();
      f.chk.same = [...(f.chk.same || []), ...phoneSame()];
      if (!f.amtTyped) { const due = Number(f.chk.due || 0), bal = Number(f.chk.balance || 0); f.amt = String(Math.max(0, Math.round(due > 0 ? Math.min(due, bal > 0 ? bal : due) : bal))); }
      // the due is filled in and the cursor waits at its end, NOT selected (owner, 30/12/2026: "after party selection, it is
      // showing amount with selected looks not good"): on a phone the app's number pad replaces it with the first key
      render(); setTimeout(() => { const a = document.querySelector(".ag-amt"); if (a) { a.focus(); try { a.setSelectionRange(a.value.length, a.value.length); } catch (e) {} } }, 0);
    };
    const keepOnPhone = amt => {
      const l = f.loanRow || {}, q = queue();
      const it = { cid: f.qid || newId(), company_id: co.id, co_code: co.code, loan_id: f.loan, party_id: f.party, customer: f.partyName,
        loan_date: l.loan_date, frequency: l.frequency, every_days: l.every_days, date: ui.date, amount: amt, pm: f.pm, note: f.note || "",
        at: f.qid ? (q.find(x => x.cid === f.qid) || {}).at || new Date().toISOString() : new Date().toISOString() };
      const k = q.findIndex(x => x.cid === it.cid);
      if (k >= 0) q[k] = it; else q.push(it);
      setQueue(q);
    };
    const save = async () => {
      if (!f.loan) return toast("Choose the customer and the loan");
      const amt = Number(String(f.amt || "").replace(/,/g, ""));
      if (!(amt > 0) || amt !== Math.trunc(amt)) return toast("Enter the amount in whole rupees");
      if (f.qid) { keepOnPhone(amt); toast("Changed on this phone: " + f.partyName + " " + R(amt)); ui.f = { pm: f.pm }; render(); sync(); return; }
      if (f.id && !navigator.onLine) return toast("No signal: a receipt already sent can be changed when the signal is back");
      ui.saving = true; render();
      const cid = f.id ? null : newId(), at = new Date().toISOString();
      let error = null;
      if (navigator.onLine || f.id) ({ error } = await timed(sb.rpc("agent_coll_save", { p_id: f.id || null, p_company: co.id, p_loan: f.loan, p_date: ui.date, p_amount: amt,
        p_mode: f.pm, p_note: f.note || "", p_client: cid, p_at: at }), 15000));
      else error = { message: "Failed to fetch" };
      ui.saving = false;
      if (error && netErr(error) && !f.id) { f.qid = cid; keepOnPhone(amt); f.qid = null;
        toast("No signal: kept on this phone · it is sent by itself when the signal is back"); ui.f = { pm: f.pm }; render(); return; }
      if (error) { toast(niceError(error)); render(); return; }
      toast((f.id ? "Changed: " : "Saved: ") + f.partyName + " " + R(amt) + " · waiting for approval");
      ui.f = { pm: f.pm }; ui.list = null; render();
    };
    const edit = r => { ui.f = { id: r.id, party: r.party_id, partyName: r.customer, loan: r.loan_id, loanRow: (ui.loans || []).find(l => l.id === r.loan_id) || r,
      amt: String(Number(r.amount)), amtTyped: true, pm: r.pay_mode, note: r.narration || "" }; render(); check(); window.scrollTo(0, 0); };
    const editQ = x => { ui.f = { qid: x.cid, party: x.party_id, partyName: x.customer, loan: x.loan_id, loanRow: (ui.loans || []).find(l => l.id === x.loan_id) || x,
      amt: String(x.amount), amtTyped: true, pm: x.pm, note: x.note || "" }; render(); check(); window.scrollTo(0, 0); };
    const del = async r => { if (!confirm("Delete this receipt: " + r.customer + " " + R(r.amount) + "?")) return;
      const { error } = await sb.rpc("agent_coll_delete", { p_id: r.id }); if (error) return toast(netErr(error) ? "No signal: delete it when the signal is back" : niceError(error));
      ui.list = null; if (ui.f.id === r.id) ui.f = { pm: f.pm }; render(); };
    const delQ = x => { if (!confirm("Delete this receipt kept on the phone: " + x.customer + " " + R(x.amount) + "? It was not sent.")) return;
      setQueue(queue().filter(y => y.cid !== x.cid)); if (ui.f.qid === x.cid) ui.f = { pm: f.pm }; render(); };

    const loansOf = f.party ? (ui.loans || []).filter(l => l.party_id === f.party) : [];
    const c = f.chk;
    const same = c && (c.same || []);
    const online = navigator.onLine;
    const Q = queue(), Qhere = Q.filter(x => x.company_id === co.id && x.date === ui.date), Qother = Q.length - Qhere.length;
    const pack = lsGet(packKey(co.id), null);
    const strip = (!online || Q.length || ui.off) ? h("div", { class: "ag-off" + (online ? " on" : "") },
      online ? (Q.some(x => !x.err) ? ["⟳ " + Q.filter(x => !x.err).length + " on this phone, sending… ", h("button", { class: "mini", onclick: () => sync() }, "Send now")]
                                    : (ui.off ? "Back online" : (Q.length ? Q.length + " receipt(s) on this phone could not be sent: see below" : "")))
        : ["📴 No signal · receipts are kept on this phone and sent by themselves when the signal is back",
           pack && pack.at ? h("span", { class: "s" }, "Customers and dues as of " + fmtD(pack.at.slice(0, 10)) + " " + time(pack.at)) : null],
      Qother > 0 ? h("div", { class: "s" }, Qother + " more on this phone for other days / companies") : null) : null;
    // MOBILE LOOK (owner, 29/12/2026: "Temporary entries first", the mobile sample screens): a customer card, a big amount with
    // quick fills (this due / late total / balance), Mode as a two-way switch Bank (cheque) / Col Ac (cash), the note, and
    // the Save bar kept at the bottom of the phone screen; the same saving, checks and offline queue as before
    const initials = n => String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase();
    const fill = v => { f.amt = String(Math.max(0, Math.round(Number(v || 0)))); f.amtTyped = true; render(); };
    const amtNow = Number(String(f.amt || "").replace(/,/g, ""));
    const fills = c ? [["This due", c.due], ["Late total", c.overdue], ["Balance", c.balance]].filter(([, v]) => Number(v) > 0)
      .filter((x, i, a) => a.findIndex(y => Math.round(y[1]) === Math.round(x[1])) === i) : [];
    const form = h("div", { class: "ag-form" },
      h("button", { class: "card ag-cust" + (f.party ? "" : " empty"), onclick: pickCust, disabled: !ui.loans },
        h("span", { class: "ag-av", "aria-hidden": "true" }, f.party ? initials(f.partyName) : "+"),
        h("span", { class: "ag-cn" },
          h("b", {}, f.party ? f.partyName : ui.loans ? "Choose the customer" : ui.noPack ? "No signal, and no customer list on this phone yet" : "Loading…"),
          f.loan ? h("span", { class: "s" }, loanShort(f.loanRow || {}) + " · " + R((f.loanRow || {}).loan_amount),
            c && c.due_no ? " · due " + c.due_no + "/" + c.n_dues + (c.due_date ? " " + fmtD(c.due_date) : "") : c ? " · all dues paid" : "",
            c && Number(c.overdue) > 0 ? h("span", { class: "neg" }, " · " + odW() + " " + R(c.overdue)) : null,
            c ? " · bal " + R(c.balance) : "", c && c.off ? h("span", { class: "ag-w" }, " (as of the last signal)") : null)
            : h("span", { class: "s" }, f.party ? "Choose the loan below" : "Name, phone or area")),
        h("span", { class: "ag-chg" }, f.party ? "Change" : "›")),
      // AGENT: the customer's Loan details (owner, 29/12/2026: "My Collections Entry (Customer give link to Loan details)")
      f.loan && !ui.off && h("button", { class: "mini ag-ld", onclick: () => openLoanDetail(f.loanRow || {}, f.partyName) }, "📄 Loan details ›"),
      f.party && loansOf.length > 1 && h("div", { class: "ag-chips" }, loansOf.map(l => h("button", { class: "chip" + (f.loan === l.id ? " on" : ""), onclick: () => chooseLoan(l) }, "Loan " + fmtD(l.loan_date) + " · " + R(l.loan_amount)))),
      same && same.length ? h("div", { class: "ag-warn" }, "⚠ Already today for this loan: " + same.map(x => R(x.amount) + " (" + (x.src === "sheet" ? "on the sheet" : x.src) + (x.by ? ", " + x.by : "") + ", " + time(x.at) + ")").join(" · ") + ". Saving adds another receipt.") : null,
      f.loan && h("div", { class: "card ag-box" },
        h("label", { class: "ag-lb", for: "ag-amt" }, f.amtTyped ? "Amount" : "Amount (the due filled in)"),
        h("div", { class: "ag-big" }, h("span", { "aria-hidden": "true" }, "₹"),
          // the amount in words on its own line under the box (the floating tip covered the label); the pad's Next goes to
          // the cheque box (Enter here saves)
          h("input", { id: "ag-amt", class: "ag-amt", inputmode: "numeric", "data-money": "1", "data-notip": "1", "data-pad-enter": "0", value: f.amt || "",
            oninput: e => { f.amt = e.target.value; f.amtTyped = true; const w = document.querySelector(".ag-words"); if (w) w.textContent = agWords(e.target.value); },
            onkeydown: e => { if (e.key === "Enter") { e.preventDefault(); save(); } } })),
        h("div", { class: "ag-words s" }, agWords(f.amt)),
        fills.length ? h("div", { class: "ag-fills" }, fills.map(([t, v]) => h("button", { class: "ag-fill" + (Math.round(v) === amtNow ? " on" : ""), onclick: () => fill(v) },
          h("span", {}, t), h("b", {}, R(Math.round(v)))))) : null,
        h("div", { class: "ag-lb" }, "Mode"),
        h("div", { class: "ag-seg", role: "group", "aria-label": "Mode" }, MODES.map(([k, t]) => h("button", { class: f.pm === k ? "on" : "", "aria-pressed": f.pm === k ? "true" : "false", onclick: () => { f.pm = k; render(); } },
          t + (k === "CHEQUE" ? " (cheque)" : " (cash)")))),
        h("input", { class: "ag-note", value: f.note || "", "aria-label": "Note", placeholder: f.pm === "CHEQUE" ? "Cheque no. / bank (optional)" : "Note (optional)", oninput: e => { f.note = e.target.value; } })),
      (f.party || f.id || f.qid) && h("div", { class: "ag-btns" },   // no grey Save bar until a customer is chosen
        (f.party || f.id || f.qid) && h("button", { class: "btn sec", onclick: () => { ui.f = { pm: f.pm }; render(); } }, f.id || f.qid ? "Cancel change" : "Clear"),
        h("button", { class: "btn", disabled: !f.loan || ui.saving, onclick: save }, ui.saving ? "Saving…" : f.id || f.qid ? "Save change" : online ? "Save · waits for approval" : "Save on phone")));

    const L = ui.list || ui.listOld || [];
    const tot = st => L.filter(r => stK(r) === st).reduce((s, r) => s + Number(r.amount), 0);
    const qTot = Qhere.reduce((s, x) => s + Number(x.amount), 0);
    const qItem = x => h("div", { class: "ag-it ag-q" + (x.err ? " bad" : "") },
      h("div", { class: "ag-l1" }, h("b", {}, x.customer), h("span", { class: "grow" }), h("b", {}, R(x.amount))),
      h("div", { class: "ag-l2 s" }, time(x.at) + " · " + loanShort(x) + " · " + modeName(x.pm) + (x.note ? " · " + x.note : ""),
        h("span", { class: "grow" }), h("span", { class: "ag-st " + (x.err ? "ag-no" : "ag-ph") }, x.err ? "Not accepted" : "On this phone")),
      x.err ? h("div", { class: "ag-no s" }, x.err + " · delete it and enter it again if needed") : null,
      h("div", { class: "ag-acts" }, !x.err && h("button", { class: "mini", onclick: () => editQ(x) }, "✎ Change"), h("button", { class: "mini danger", onclick: () => delQ(x) }, "Delete")));
    const list = h("div", { class: "card ag-list" },
      h("div", { class: "ag-lh" }, h("b", {}, "My receipts · " + fmtD(ui.date)),
        h("span", { class: "s" }, (L.length || Qhere.length) ? [(L.length + Qhere.length) + " · ",
          Qhere.length ? [h("span", { class: "ag-ph" }, "On phone " + R(qTot)), " · "] : null,
          h("span", { class: "ag-w" }, "Collected " + R(tot("WAITING"))), " · ", h("span", { class: "ag-ok" }, "Approved " + R(tot("APPROVED"))), " · ", h("span", { class: "ag-ok" }, "Posted " + R(tot("POSTED")))] : "")),
      ui.listOldAt && !ui.list ? h("div", { class: "s ag-w" }, "As last seen " + fmtD(ui.listOldAt.slice(0, 10)) + " " + time(ui.listOldAt) + " (no signal)") : null,
      Qhere.slice().reverse().map(qItem),
      ui.list === null && !ui.listOld ? (Qhere.length ? null : h("div", { class: "s" }, online ? "Loading…" : "No signal: the receipts already sent show when it is back.")) :
        !L.length && !Qhere.length ? h("div", { class: "ag-empty" }, h("div", { class: "ag-eic", "aria-hidden": "true" }, "\uD83E\uDDFE"),
          h("b", {}, ui.date === today() ? "No collections yet today" : "No receipts on " + fmtD(ui.date)),
          h("div", { class: "s" }, ui.date === today() ? "Tap a customer under To collect today, or Choose the customer above, to enter the first receipt." : "Receipts you enter for this day show here.")) :
        L.slice().reverse().map(r => h("div", { class: "ag-it" },
          h("div", { class: "ag-l1" }, h("b", {}, r.customer), h("span", { class: "grow" }), h("b", {}, R(r.amount))),
          h("div", { class: "ag-l2 s" }, time(r.entered_at) + " · " + loanShort(r) + " · " + modeName(r.pay_mode) + (r.narration ? " · " + r.narration : ""),
            h("span", { class: "grow" }), h("span", { class: "ag-st " + ST[stK(r)][1] }, ST[stK(r)][0])),
          r.status === "REJECTED" && r.reason ? h("div", { class: "ag-no s" }, "Reason: " + r.reason + (r.decided_by ? " (" + r.decided_by + ")" : "")) : null,
          r.posted ? h("div", { class: "s" }, "Posted on the Collections sheet") : r.status === "APPROVED" ? h("div", { class: "s" }, "Approved" + (r.decided_by ? " by " + r.decided_by : "") + " · to be posted") : null,
          r.status === "WAITING" && !r.posted && r.mine && ui.list ? h("div", { class: "ag-acts" }, h("button", { class: "mini", onclick: () => edit(r) }, "✎ Change"), h("button", { class: "mini danger", onclick: () => del(r) }, "Delete")) : null)));

    // PROFESSIONAL AGENT SCREEN (owner, 30/12/2026: "Agent login screen not at all professional (if there is no collection
    // for him). Redesign it professionally"): a greeting card with the day's figures (collected, receipts, waiting,
    // approved, on the phone), the entry form, "To collect today" (the running loans with dues on or before today, not yet
    // receipted today: due today first, then the most behind; a tap starts the receipt), then My receipts with a proper
    // empty state. The same data as before (agent_coll_pack / the receipts list): no extra reads.
    const hr = new Date().getHours(), who = (state.me && (state.me.name || state.me.login_name)) || "";
    const allAmt = L.filter(r => r.status !== "REJECTED").reduce((x, r) => x + Number(r.amount), 0) + qTot, nRec = L.filter(r => r.status !== "REJECTED").length + Qhere.length;
    const hero = h("div", { class: "ag-hero" },
      h("div", { class: "ag-hi" }, (hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening") + (who ? ", " + who : "")),
      h("div", { class: "ag-hd s" }, (ui.date === today() ? "Today · " : "") + fmtD(ui.date) + " · " + co.name),
      h("div", { class: "ag-hamt" }, "₹" + R(allAmt)),
      h("div", { class: "ag-hsub" }, nRec ? nRec + (nRec === 1 ? " receipt" : " receipts") + " collected" : "Nothing collected yet"),
      h("div", { class: "ag-hst" },
        h("span", {}, h("b", {}, "₹" + R(tot("WAITING"))), "Collected"), h("span", {}, h("b", {}, "₹" + R(tot("APPROVED"))), "Approved"), h("span", {}, h("b", {}, "₹" + R(tot("POSTED"))), "Posted"),
        Qhere.length ? h("span", {}, h("b", {}, "₹" + R(qTot)), "On phone") : null));
    const doneL = new Set(L.filter(r => r.status !== "REJECTED").map(r => r.loan_id).concat(Qhere.map(x => x.loan_id)));
    const todo = ui.date === today() && ui.loans && ui.st ? ui.loans.filter(l => { const x = ui.st[l.id]; return x && Number(x.overdue) > 0 && !doneL.has(l.id); })
      .map(l => ({ l, x: ui.st[l.id], tdy: (ui.st[l.id] || {}).due_date === ui.date }))
      .sort((a, b) => (b.tdy - a.tdy) || (Number(b.x.overdue) - Number(a.x.overdue))) : null;
    ui.todoN = ui.todoN || 8;
    const startOn = l => { const p = l.parties || {}; Object.assign(f, { party: l.party_id, partyName: p.name || "?", loan: null, chk: null, amt: "", amtTyped: false }); chooseLoan(l);
      setTimeout(() => { const i = document.getElementById("ag-amt"); if (i) { i.scrollIntoView({ block: "center" }); i.focus({ preventScroll: true }); } }, 300); };
    const todoBox = todo && todo.length && !f.party ? h("div", { class: "card ag-todo" },
      h("div", { class: "ag-lh" }, h("b", {}, "To collect today · " + todo.length), h("span", { class: "s" }, R(todo.reduce((x, t) => x + Number(t.x.overdue), 0)))),
      todo.slice(0, ui.todoN).map(({ l, x, tdy }) => { const p = l.parties || {};
        return h("button", { class: "ag-td", onclick: () => startOn(l) },
          h("span", { class: "ag-av", "aria-hidden": "true" }, initials(p.name)),
          h("span", { class: "ag-tdn" }, h("b", {}, p.name || "?"), h("span", { class: "s" }, [p.line, p.area].filter(Boolean).join(" · ") || loanShort(l))),
          h("span", { class: "ag-tda" }, h("b", {}, R(x.overdue)), h("span", { class: tdy ? "ag-tdy" : "ag-tdl" }, tdy ? "due today" : "late"))); }),
      todo.length > ui.todoN ? h("button", { class: "btn sec ag-more", onclick: () => { ui.todoN += 20; render(); } }, "Show more (" + (todo.length - ui.todoN) + " left)") : null) : null;
    return h("div", { class: "ag-page" },
      hero,
      h("div", { class: "row ag-top" }, h("h2", {}, "New collection"),
        dateBox(h, { key: "ag-date", value: ui.date, onChange: v => { if (v && v !== ui.date) { ui.date = v; ui.list = null; ui.listWait = false; ui.listOld = null; ui.listOldAt = null; if (f.loan) check(); render(); } } }),
        h("span", { class: "grow" })),
      strip,
      form, todoBox, list,
      h("details", { class: "ag-help s" }, h("summary", {}, "ⓘ How receipts work"), "Each receipt waits for the manager's approval, then goes to that day's Collections. A waiting receipt can be changed or deleted; an approved one cannot. With no signal, receipts are kept on this phone and sent by themselves later."));
  }
  // the running loans and their due figures; saved on the phone for use with no signal
  async function loadLoans(ui, co) {
    ui.loadingL = true;
    const [a, b] = await Promise.all([
      sb.from("loans").select("id,party_id,loan_date,loan_amount,frequency,every_days,n_dues,parties(name,name_ta,line,area,phone)")
        .eq("company_id", co.id).is("parent_id", null).eq("status", "ACTIVE").order("loan_date").order("id"),
      sb.rpc("agent_coll_pack", { p_company: co.id, p_date: today() })]);
    ui.loadingL = false;
    if (a.error) {
      const pk = lsGet(packKey(co.id), null);
      if (netErr(a.error) && pk) { ui.loans = pk.loans || []; ui.st = pk.st || {}; ui.off = true; }
      else if (netErr(a.error)) ui.noPack = true;
      else toast(niceError(a.error));
      render(); return;
    }
    const st = b.error ? {} : b.data || {}, at = new Date().toISOString();   // loan id -> due_no / due_date / due / overdue / balance (migration 101)
    ui.loans = a.data || []; ui.st = st; ui.off = false; ui.noPack = false;
    const old = lsGet(packKey(co.id), {}) || {};
    lsSet(packKey(co.id), { at, loans: ui.loans, st, lists: old.lists || {} });
    render();
  }
  async function loadList(ui) {
    ui.loadingList = true;
    const co = state.company.id, d = ui.date;
    const { data, error } = await timed(sb.rpc("agent_coll_list", { p_company: co, p_from: d, p_to: d, p_status: null, p_all: false }), 12000);
    ui.loadingList = false;
    const pk = lsGet(packKey(co), null);
    if (error) {
      if (netErr(error)) { const o = pk && pk.lists && pk.lists[d]; ui.listOld = o ? o.rows : null; ui.listOldAt = o ? o.at : null; ui.list = null; ui.listWait = true; }
      else { toast(niceError(error)); ui.list = []; }
    } else { ui.list = data || []; ui.listOld = null; ui.listOldAt = null; ui.listWait = false;
      if (pk) { pk.lists = { [d]: { at: new Date().toISOString(), rows: ui.list } }; lsSet(packKey(co), pk); } }
    render();
  }

  // ---------------- Approve collections ----------------
  function approvePage() {
    const co = state.company;
    const ui = (state.ui.agentapp ||= { list: null, sel: [], show: "waiting", coId: null, done: null });
    if (ui.coId !== co.id) Object.assign(ui, { coId: co.id, list: null, sel: [], done: null });
    if (ui.list === null && !ui.loading) load(ui);
    const L = ui.list || [];
    const sel = new Set(ui.sel);
    const tick = (id, on) => { ui.sel = on ? [...ui.sel.filter(x => x !== id), id] : ui.sel.filter(x => x !== id); render(); };   // the order ticked = the approving order
    const allOn = L.length && L.every(r => sel.has(r.id));
    const approve = async ids => {
      if (!ids.length) return toast("Tick the receipts to approve");
      if (!confirm("Approve " + ids.length + " receipt(s)? They are marked Approved (checked). Post them from Collections > Load > 2. Phone entries.")) return;
      ui.busy = true; render();
      const { data, error } = await sb.rpc("agent_coll_approve", { p_ids: ids });
      ui.busy = false;
      if (error) { toast(niceError(error)); render(); return; }
      toast("Approved: " + data + " receipt(s). Post them from Collections > Load > Phone entries"); ui.sel = []; ui.list = null; ui.done = null; env.refreshPending && env.refreshPending(); render();
    };
    const reject = async ids => {
      if (!ids.length) return toast("Tick the receipts to reject");
      const why = prompt("Reason for rejecting " + ids.length + " receipt(s) (the agent sees it):", "");
      if (why === null) return; if (!why.trim()) return toast("Give a reason");
      const { data, error } = await sb.rpc("agent_coll_reject", { p_ids: ids, p_reason: why });
      if (error) return toast(niceError(error));
      toast("Rejected: " + data + " receipt(s)"); ui.sel = []; ui.list = null; ui.done = null; env.refreshPending && env.refreshPending(); render();
    };
    const others = (state.agentPending || []).filter(p => p.company_id !== co.id);
    const tot = L.reduce((s, r) => s + Number(r.amount), 0), tsel = L.filter(r => sel.has(r.id)).reduce((s, r) => s + Number(r.amount), 0);
    const row = r => h("tr", { class: sel.has(r.id) ? "on" : null, onclick: e => { if (e.target.tagName !== "INPUT") tick(r.id, !sel.has(r.id)); } },
      h("td", {}, h("input", { type: "checkbox", checked: sel.has(r.id), onchange: e => tick(r.id, e.target.checked) })),
      h("td", { class: "n" }, sel.has(r.id) ? String(ui.sel.indexOf(r.id) + 1) : ""),
      h("td", {}, fmtD(r.coll_date)), h("td", {}, time(r.entered_at)), h("td", {}, "📱 " + (r.by || "")),
      h("td", {}, r.customer), h("td", {}, loanShort(r)), h("td", { class: "n" }, h("b", {}, R(r.amount))), h("td", {}, modeName(r.pay_mode)),
      h("td", {}, r.narration || ""), h("td", {}, Number(r.same) > 0 ? h("span", { class: "ag-warn-t", title: "This loan already has " + r.same + " other receipt(s) on this day" }, "⚠ " + (Number(r.same) + 1) + " today") : ""));
    const D = ui.done || [];
    if (ui.show === "done" && ui.done === null && !ui.loadingDone) loadDone(ui);
    // PHONE: CARDS, NOT THE 11-COLUMN GRID (owner, 30/12/2026, phone review step 3: "Still there are places where full data
    // grid is showing - replace with small grid with cards"; "a link to show Loan Details with back option - No Pop up"):
    // one card per receipt (tick + order number, customer, the amount big, date · time · agent, loan · mode · note, ⚠ the
    // same-day warning, 📄 Loan details); a tap on the card ticks it; Tick all on top; the approve buttons stay at the top
    const ph = window.innerWidth < 761;
    const card = r => h("div", { class: "ag-ac" + (sel.has(r.id) ? " on" : ""), onclick: e => { if (!e.target.closest("input,button")) tick(r.id, !sel.has(r.id)); } },
      h("div", { class: "ag-ac1" }, h("input", { type: "checkbox", checked: sel.has(r.id), "aria-label": "Tick " + r.customer, onchange: e => tick(r.id, e.target.checked) }),
        sel.has(r.id) ? h("span", { class: "ag-ord", title: "Approving order" }, String(ui.sel.indexOf(r.id) + 1)) : null,
        h("b", { class: "grow" }, r.customer), h("b", { class: "ag-acamt" }, "₹" + R(r.amount))),
      h("div", { class: "s ag-ac2" }, fmtD(r.coll_date) + " · " + time(r.entered_at) + " · 📱 " + (r.by || "")),
      h("div", { class: "s ag-ac2" }, loanShort(r) + " · " + modeName(r.pay_mode) + (r.narration ? " · " + r.narration : "")),
      Number(r.same) > 0 ? h("div", { class: "ag-warn-t" }, "⚠ " + (Number(r.same) + 1) + " receipts today for this loan: check it is not entered twice") : null,
      h("div", { class: "ag-ac3" }, h("button", { class: "mini ag-ld", onclick: () => openLoanDetail(r, r.customer) }, "📄 Loan details ›")));
    const doneCard = r => h("div", { class: "ag-ac" },
      h("div", { class: "ag-ac1" }, h("b", { class: "grow" }, r.customer), h("b", { class: "ag-acamt" }, "₹" + R(r.amount))),
      h("div", { class: "s ag-ac2" }, fmtD(r.coll_date) + " · 📱 " + (r.by || "") + " · " + loanShort(r) + " · " + modeName(r.pay_mode)),
      h("div", { class: "ag-ac2" }, h("span", { class: "ag-st " + ST[stK(r)][1] }, ST[stK(r)][0]), h("span", { class: "s" }, " " + (r.decided_by ? "by " + r.decided_by : "") + (r.decided_at ? " · " + fmtD(r.decided_at.slice(0, 10)) + " " + time(r.decided_at) : ""))),
      r.reason ? h("div", { class: "s ag-no" }, "Reason: " + r.reason) : null,
      h("div", { class: "ag-ac3" }, h("button", { class: "mini ag-ld", onclick: () => openLoanDetail(r, r.customer) }, "📄 Loan details ›")));
    if (ph) return h("div", { class: "ag-page ag-app" },
      h("div", { class: "row ag-top" }, h("h2", {}, "Approve collections"),
        h("div", { class: "seg" }, [["waiting", "To approve" + (L.length ? " (" + L.length + ")" : "")], ["done", "Last 7 days"]].map(([k, t]) =>
          h("button", { class: ui.show === k ? "on" : "", onclick: () => { ui.show = k; render(); } }, t)))),
      others.length ? h("div", { class: "ag-others s" }, "Also waiting: ", others.map(p => h("button", { class: "chip", onclick: () => { const c = (state.companies || []).find(x => x.id === p.company_id);
        if (c && env.switchCompany) { env.switchCompany(c); state.page = "agentapprove"; render(); } } }, p.code + " · " + p.n + " ›"))) : null,
      ui.show === "waiting" ? (ui.list === null ? h("div", { class: "card s" }, "Loading…") : !L.length ? h("div", { class: "card ag-empty" }, h("div", { class: "ag-eic", "aria-hidden": "true" }, "✓"), h("b", {}, "Nothing waiting for approval"), h("div", { class: "s" }, "Receipts the agents enter show here.")) : [
        h("div", { class: "card ag-acbar" },
          h("div", { class: "ag-ac1" }, h("label", { class: "ag-all" }, h("input", { type: "checkbox", checked: !!allOn, onchange: e => { ui.sel = e.target.checked ? L.map(r => r.id) : []; render(); } }), " Tick all"),
            h("span", { class: "grow" }), h("span", { class: "s" }, ui.sel.length ? ui.sel.length + " ticked · ₹" + R(tsel) : L.length + " waiting · ₹" + R(tot))),
          h("div", { class: "ag-acbtn" },
            h("button", { class: "btn", disabled: ui.busy || !ui.sel.length, onclick: () => approve(ui.sel) }, ui.busy ? "Approving…" : "Approve ticked (" + ui.sel.length + ")"),
            h("button", { class: "btn sec", disabled: ui.busy, onclick: () => approve(L.map(r => r.id)) }, "Approve all (" + L.length + ")"),
            h("button", { class: "btn sec", disabled: ui.busy || !ui.sel.length, onclick: () => reject(ui.sel) }, "Reject ticked…"))),
        L.map(card),
        h("div", { class: "s cp-note" }, "Approving is optional: it marks a receipt checked (Collected → Approved). Posting is done on the Collections sheet: Load (F7) > 2. Phone entries.")]
      ) : (ui.done === null ? h("div", { class: "card s" }, "Loading…") : !D.length ? h("div", { class: "card s" }, "Nothing approved or rejected in the last 7 days.") : D.map(doneCard)));
    return h("div", { class: "ag-page ag-app" },
      h("div", { class: "row ag-top" }, h("h2", {}, "Approve collections - " + co.code),
        h("div", { class: "seg" }, [["waiting", "To approve" + (L.length ? " (" + L.length + ")" : "")], ["done", "Last 7 days"]].map(([k, t]) =>
          h("button", { class: ui.show === k ? "on" : "", onclick: () => { ui.show = k; render(); } }, t))),
        h("span", { class: "grow" }),
        ui.show === "waiting" && L.length ? [h("button", { class: "btn sec", disabled: ui.busy || !ui.sel.length, onclick: () => reject(ui.sel) }, "Reject ticked…"),
          h("button", { class: "btn sec", disabled: ui.busy, onclick: () => approve(L.map(r => r.id)) }, "Approve all (" + L.length + ")"),
          h("button", { class: "btn", disabled: ui.busy || !ui.sel.length, onclick: () => approve(ui.sel) }, ui.busy ? "Approving…" : "Approve ticked (" + ui.sel.length + ")")] : null),
      others.length ? h("div", { class: "ag-others s" }, "Also waiting: ", others.map(p => h("button", { class: "chip", onclick: () => { const c = (state.companies || []).find(x => x.id === p.company_id);
        if (c && env.switchCompany) { env.switchCompany(c); state.page = "agentapprove"; render(); } } }, p.code + " · " + p.n + " ›"))) : null,
      ui.show === "waiting" ? (ui.list === null ? h("div", { class: "card s" }, "Loading…") : !L.length ? h("div", { class: "card s" }, "Nothing waiting for approval.") :
        h("div", { class: "card ag-tw" }, h("table", { class: "cp-t ag-t" },
          h("thead", {}, h("tr", {}, h("th", {}, h("input", { type: "checkbox", checked: !!allOn, title: "Tick all", onchange: e => { ui.sel = e.target.checked ? L.map(r => r.id) : []; render(); } })),
            ["Order", "Date", "Time", "Agent", "Customer", "Loan", "Amount", "Mode", "Note", ""].map((t, i) => h("th", { class: [0, 6].includes(i) ? "n" : null }, t)))),
          h("tbody", {}, L.map(row)),
          h("tfoot", {}, h("tr", {}, h("td", { colspan: 7 }, ui.sel.length ? ui.sel.length + " ticked · " + R(tsel) : L.length + " waiting"), h("td", { class: "n" }, h("b", {}, R(tot))), h("td", { colspan: 3 }, "")))),
          h("div", { class: "s cp-note" }, "Approving is optional: it marks a receipt checked (Collected → Approved). Posting is done on the Collections sheet: Load (F7) > 2. Phone entries. ⚠ = the loan already has another receipt that day (allowed: check it is not entered twice).")))
      : (ui.done === null ? h("div", { class: "card s" }, "Loading…") : !D.length ? h("div", { class: "card s" }, "Nothing approved or rejected in the last 7 days.") :
        h("div", { class: "card ag-tw" }, h("table", { class: "cp-t ag-t" },
          h("thead", {}, h("tr", {}, ["Date", "Agent", "Customer", "Loan", "Amount", "Mode", "Status", "By", "When", "Reason"].map((t, i) => h("th", { class: i === 4 ? "n" : null }, t)))),
          h("tbody", {}, D.map(r => h("tr", {}, h("td", {}, fmtD(r.coll_date)), h("td", {}, "📱 " + (r.by || "")), h("td", {}, r.customer), h("td", {}, loanShort(r)),
            h("td", { class: "n" }, R(r.amount)), h("td", {}, modeName(r.pay_mode)), h("td", {}, h("span", { class: "ag-st " + ST[stK(r)][1] }, ST[stK(r)][0])),
            h("td", {}, r.decided_by || ""), h("td", {}, r.decided_at ? fmtD(r.decided_at.slice(0, 10)) + " " + time(r.decided_at) : ""), h("td", {}, r.reason || ""))))))));
  }
  async function load(ui) {
    ui.loading = true;
    const { data, error } = await sb.rpc("agent_coll_list", { p_company: state.company.id, p_from: null, p_to: null, p_status: "waiting", p_all: true });
    ui.loading = false;
    if (error) { toast(niceError(error)); ui.list = []; } else ui.list = data || [];
    const ids = new Set(ui.list.map(r => r.id)); ui.sel = ui.sel.filter(x => ids.has(x));
    render();
  }
  async function loadDone(ui) {
    ui.loadingDone = true;
    const from = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
    const [a, r] = await Promise.all(["approved", "rejected"].map(s => sb.rpc("agent_coll_list", { p_company: state.company.id, p_from: from, p_to: null, p_status: s, p_all: true })));
    ui.loadingDone = false;
    ui.done = [...(a.data || []), ...(r.data || [])].sort((x, y) => String(y.decided_at).localeCompare(String(x.decided_at)));
    render();
  }
  // ---------------- AGENT SCREEN on the phone (owner, 29/12/2026: "For Phone: Regular and Agent. Agent: keep Aa. My
  // collections Report (to see his historic collections), My Collections Entry (Customer give link to Loan details), Loan
  // Details (Remove Sensitive Information). Agent means default Agent screen. If for Manager/Admin, let them choose") --------
  // the Loan detail pop-up from a pack / list row; the agent screen hides interest / documents (body.agent-mode .agsens)
  function openLoanDetail(l, name) {
    const r = { loan_id: l.loan_id || l.id, customer: name || (l.parties || {}).name || l.customer || "", loan_date: l.loan_date, loan_amount: l.loan_amount,
      frequency: l.frequency, every_days: l.every_days, n_dues: l.n_dues };
    if (!r.loan_id) return;
    loanPop({ h, sb, niceError }, "detail", r, today(), state.company.id);
  }
  const addD = (s, n) => { const [y, m, d] = s.split("-").map(Number); const x = new Date(Date.UTC(y, m - 1, d + n)); return x.toISOString().slice(0, 10); };
  // MY COLLECTIONS REPORT: the person's own receipts of a period (agent_coll_list, their own entries), newest day first
  function histPage() {
    const co = state.company;
    const ui = (state.ui.aghist ||= { per: "7", rows: null, key: "" });
    const t = today();
    const PER = [["0", "Today"], ["7", "Last 7 days"], ["m", "This month"], ["lm", "Last month"]];
    const range = () => ui.per === "0" ? [t, t] : ui.per === "7" ? [addD(t, -6), t] : ui.per === "m" ? [t.slice(0, 8) + "01", t]
      : (() => { const f = addD(t.slice(0, 8) + "01", -1).slice(0, 8) + "01"; return [f, addD(t.slice(0, 8) + "01", -1)]; })();
    const [from, to] = range(), key = co.id + from + to;
    if (ui.key !== key) { ui.key = key; ui.rows = null; ui.err = "";
      sb.rpc("agent_coll_list", { p_company: co.id, p_from: from, p_to: to, p_status: null, p_all: false }).then(({ data, error }) => {
        if (ui.key !== key) return; ui.rows = error ? [] : (data || []).filter(r => r.mine !== false); ui.err = error ? niceError(error) : ""; render(); }); }
    const rows = ui.rows || [];
    const tot = k => rows.filter(r => !k || stK(r) === k).reduce((a, r) => a + Number(r.amount || 0), 0);
    const days = [...new Set(rows.map(r => r.coll_date))].sort().reverse();
    return h("div", { class: "ag-page agh" },
      h("h2", {}, "My collections"),
      h("div", { class: "ag-chips agh-per" }, PER.map(([k, l]) => h("button", { class: "chip" + (ui.per === k ? " on" : ""), "aria-pressed": String(ui.per === k), onclick: () => { ui.per = k; render(); } }, l))),
      h("div", { class: "s" }, fmtD(from) + (from !== to ? " – " + fmtD(to) : "")),
      ui.err && h("div", { class: "err" }, ui.err),
      !ui.rows ? h("div", { class: "card s" }, "Loading…") : [
        h("div", { class: "card agh-sum" },
          h("div", {}, h("span", { class: "s" }, "Collected"), h("b", {}, "₹" + R(tot()))),
          h("div", {}, h("span", { class: "s" }, "Receipts"), h("b", {}, String(rows.length))),
          h("div", {}, h("span", { class: "s ag-ok" }, "Posted"), h("b", {}, R(tot("POSTED")))),
          h("div", {}, h("span", { class: "s ag-ok" }, "Approved"), h("b", {}, R(tot("APPROVED")))),
          h("div", {}, h("span", { class: "s ag-w" }, "Collected"), h("b", {}, R(tot("WAITING")))),
          tot("REJECTED") ? h("div", {}, h("span", { class: "s ag-no" }, "Rejected"), h("b", {}, R(tot("REJECTED")))) : null),
        !rows.length ? h("div", { class: "card s" }, "No receipts entered in this period.") :
        days.map(d => { const rs = rows.filter(r => r.coll_date === d);
          return h("div", { class: "agh-day" },
            h("div", { class: "agh-dh" }, h("b", {}, new Date(d + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" })),
              h("span", {}, rs.length + (rs.length === 1 ? " receipt · ₹" : " receipts · ₹") + R(rs.reduce((a, r) => a + Number(r.amount || 0), 0)))),
            h("div", { class: "card agh-list" }, rs.map(r => { const [st, cls] = ST[stK(r)] || [r.status, ""];
              return h("div", { class: "agh-r" },
                h("button", { class: "agh-cn", onclick: () => openLoanDetail(r, r.customer), "aria-label": "Loan details of " + r.customer },
                  h("b", {}, r.customer), h("span", { class: "s" }, loanShort(r) + " · " + modeName(r.pay_mode) + " · " + time(r.entered_at) + (r.status === "REJECTED" && r.reason ? " · " + r.reason : ""))),
                h("span", { class: "agh-amt" }, h("b", {}, R(r.amount)), h("span", { class: "ag-st " + cls }, st))); }))); })]);
  }
  // LOAN DETAILS: pick a customer (the phone's customer list) and a loan; the Loan detail pop-up (interest / documents left out)
  function loanPage() {
    const co = state.company;
    const ui = (state.ui.agentcoll ||= { date: today(), list: null, loans: null, st: null, f: null, coId: null });
    if (ui.coId !== co.id) Object.assign(ui, { coId: co.id, list: null, loans: null, st: null, f: null, off: false, listOld: null });
    if (!ui.loans && !ui.loadingL && !ui.noPack) loadLoans(ui, co);
    const lp = (state.ui.agloan ||= { party: null, name: "" });
    const custs = () => { const m = new Map(); for (const l of ui.loans || []) { const p = l.parties || {};
        if (!m.has(l.party_id)) m.set(l.party_id, { id: l.party_id, name: p.name || "?", code: "", n: 0, find: [p.name_ta, p.phone, p.area].filter(Boolean).join(" "), line: p.line || "", area: p.area || "" });
        m.get(l.party_id).n++; }
      return [...m.values()].sort((a, b) => a.name.localeCompare(b.name)).map(c => ({ ...c, sub: [c.n > 1 ? c.n + " loans" : "", c.line, c.area].filter(Boolean).join(" · ") })); };
    const ls = lp.party ? (ui.loans || []).filter(l => l.party_id === lp.party) : [];
    const pick = () => picker.openPicker({ title: "Customer", items: custs(), value: lp.party, onPick: id => { if (!id) return;
      const it = custs().find(c => c.id === id); lp.party = id; lp.name = it ? it.name : ""; const mine = (ui.loans || []).filter(l => l.party_id === id);
      render(); if (mine.length === 1) openLoanDetail(mine[0], lp.name); } });
    return h("div", { class: "ag-page" },
      h("h2", {}, "Loan details"),
      h("button", { class: "card ag-cust" + (lp.party ? "" : " empty"), onclick: pick, disabled: !ui.loans },
        h("span", { class: "ag-av", "aria-hidden": "true" }, lp.party ? String(lp.name || "?").split(/\s+/).slice(0, 2).map(w => w[0]).join("").toUpperCase() : "🔍"),
        h("span", { class: "ag-cn" }, h("b", {}, lp.party ? lp.name : ui.loans ? "Choose the customer" : "Loading…"), h("span", { class: "s" }, lp.party ? ls.length + (ls.length === 1 ? " running loan" : " running loans") : "Name, phone or area")),
        h("span", { class: "ag-chg" }, lp.party ? "Change" : "›")),
      ls.length ? h("div", { class: "card agh-list" }, ls.map(l => h("div", { class: "agh-r" },
        h("button", { class: "agh-cn", onclick: () => openLoanDetail(l, lp.name) }, h("b", {}, "Loan of " + fmtD(l.loan_date)), h("span", { class: "s" }, loanShort(l) + " · " + R(l.loan_amount))),
        h("button", { class: "mini ag-ld", onclick: () => openLoanDetail(l, lp.name) }, "Open ›")))) : null,
      h("div", { class: "s pg-desc" }, "Running loans of your companies. The detail shows the dues and the receipts."));
  }
  return { myPage, approvePage, sync, queue, histPage, loanPage };
}
