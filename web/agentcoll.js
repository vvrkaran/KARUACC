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
import { nfLoan } from "./display.js";

const MODES = [["CASH", "Cash"], ["GPAY", "GPay"], ["CHEQUE", "Cheque"], ["RTGS", "RTGS"]];
const modeName = m => (MODES.find(x => x[0] === m) || [m, m])[1];
const today = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const fmtD = s => s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(2, 4) : "";
const time = s => { try { return new Date(s).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }); } catch (e) { return ""; } };
const loanShort = r => { const d = String(r.loan_date || ""); const t = r.frequency === "MONTHLY" ? "MLY" : (r.every_days || (r.frequency === "WEEKLY" ? 7 : 1)) + "D";
  return d.slice(8, 10) + d.slice(5, 7) + d.slice(2, 4) + " " + t; };
const R = n => nfLoan(Number(n || 0));
const ST = { WAITING: ["Waiting", "ag-w"], APPROVED: ["Approved", "ag-ok"], REJECTED: ["Rejected", "ag-no"] };

export function makeAgentColl(env) {
  const { h, sb, state, render, toast, niceError, picker } = env;

  // ---------------- My collections ----------------
  function myPage() {
    const co = state.company;
    const ui = (state.ui.agentcoll ||= { date: today(), list: null, loans: null, f: null, coId: null });
    if (ui.coId !== co.id) Object.assign(ui, { coId: co.id, list: null, loans: null, f: null });
    ui.f ||= { pm: "CASH" };
    const f = ui.f;
    if (!ui.loans && !ui.loadingL) { ui.loadingL = true;
      sb.from("loans").select("id,party_id,loan_date,loan_amount,frequency,every_days,n_dues,parties(name,name_ta,line,area,phone)")
        .eq("company_id", co.id).is("parent_id", null).eq("status", "ACTIVE").order("loan_date")
        .then(({ data, error }) => { ui.loadingL = false; if (error) { toast(niceError(error)); return; } ui.loans = data || []; render(); }); }
    if (!ui.list && !ui.loadingList) loadList(ui);
    const custs = () => { const m = new Map(); for (const l of ui.loans || []) { const p = l.parties || {};
        if (!m.has(l.party_id)) m.set(l.party_id, { id: l.party_id, name: p.name || "?", code: "", n: 0, find: [p.name_ta, p.phone, p.area].filter(Boolean).join(" "), line: p.line || "", area: p.area || "" });
        m.get(l.party_id).n++; }
      return [...m.values()].sort((a, b) => a.name.localeCompare(b.name)).map(c => ({ ...c, sub: [c.n > 1 ? c.n + " loans" : "", c.line, c.area].filter(Boolean).join(" · ") })); };
    const pickCust = () => picker.openPicker({ title: "Customer", items: custs(), value: f.party, onPick: id => {
      if (!id) return; const it = custs().find(c => c.id === id); Object.assign(f, { party: id, partyName: it ? it.name : "", loan: null, chk: null, amt: "" });
      const ls = (ui.loans || []).filter(l => l.party_id === id); if (ls.length === 1) chooseLoan(ls[0]); else render(); } });
    const chooseLoan = l => { f.loan = l.id; f.loanRow = l; f.chk = null; render(); check(); };
    const check = async () => {
      if (!f.loan) return;
      const { data, error } = await sb.rpc("agent_coll_check", { p_company: co.id, p_loan: f.loan, p_date: ui.date, p_except: f.id || null });
      if (error) { toast(niceError(error)); return; }
      f.chk = data;
      if (!f.amtTyped) { const due = Number(data.due || 0), bal = Number(data.balance || 0); f.amt = String(Math.max(0, Math.round(due > 0 ? Math.min(due, bal > 0 ? bal : due) : bal))); }
      render(); setTimeout(() => { const a = document.querySelector(".ag-amt"); if (a) { a.focus(); a.select(); } }, 0);
    };
    const save = async () => {
      if (!f.loan) return toast("Choose the customer and the loan");
      const amt = Number(String(f.amt || "").replace(/,/g, ""));
      if (!(amt > 0)) return toast("Enter the amount");
      ui.saving = true; render();
      const { error } = await sb.rpc("agent_coll_save", { p_id: f.id || null, p_company: co.id, p_loan: f.loan, p_date: ui.date, p_amount: amt, p_mode: f.pm, p_note: f.note || "" });
      ui.saving = false;
      if (error) { toast(niceError(error)); render(); return; }
      toast((f.id ? "Changed: " : "Saved: ") + f.partyName + " " + R(amt) + " · waiting for approval");
      ui.f = { pm: f.pm }; ui.list = null; render();
    };
    const edit = r => { ui.f = { id: r.id, party: r.party_id, partyName: r.customer, loan: r.loan_id, loanRow: (ui.loans || []).find(l => l.id === r.loan_id) || r,
      amt: String(Number(r.amount)), amtTyped: true, pm: r.pay_mode, note: r.narration || "" }; render(); check(); window.scrollTo(0, 0); };
    const del = async r => { if (!confirm("Delete this receipt: " + r.customer + " " + R(r.amount) + "?")) return;
      const { error } = await sb.rpc("agent_coll_delete", { p_id: r.id }); if (error) return toast(niceError(error)); ui.list = null; if (ui.f.id === r.id) ui.f = { pm: f.pm }; render(); };

    const loansOf = f.party ? (ui.loans || []).filter(l => l.party_id === f.party) : [];
    const c = f.chk;
    const same = c && (c.same || []);
    const form = h("div", { class: "card ag-form" },
      h("div", { class: "ag-row" }, h("label", {}, "Customer"),
        h("button", { class: "ag-pick" + (f.party ? "" : " empty"), onclick: pickCust }, f.party ? f.partyName : (ui.loans ? "Choose the customer ›" : "Loading…"))),
      f.party && loansOf.length > 1 && h("div", { class: "ag-row" }, h("label", {}, "Loan"),
        h("div", { class: "ag-chips" }, loansOf.map(l => h("button", { class: "chip" + (f.loan === l.id ? " on" : ""), onclick: () => chooseLoan(l) }, "Loan of " + fmtD(l.loan_date) + " · " + R(l.loan_amount))))),
      f.loan && h("div", { class: "s ag-info" }, c ? [c.due_no ? "Due " + c.due_no + "/" + c.n_dues + " · " + fmtD(c.due_date) + " · " + R(c.due) : "All dues paid",
          Number(c.overdue) > 0 ? h("span", { class: "neg" }, " · Overdue " + R(c.overdue)) : null, " · Balance " + R(c.balance)] : "…"),
      same && same.length ? h("div", { class: "ag-warn" }, "⚠ Already today for this loan: " + same.map(x => R(x.amount) + " (" + (x.src === "sheet" ? "on the sheet" : x.src) + (x.by ? ", " + x.by : "") + ", " + time(x.at) + ")").join(" · ") + ". Saving adds another receipt.") : null,
      f.loan && h("div", { class: "ag-row" }, h("label", {}, "Amount"),
        h("input", { class: "ag-amt", inputmode: "numeric", "data-money": "1", value: f.amt || "", oninput: e => { f.amt = e.target.value; f.amtTyped = true; },
          onkeydown: e => { if (e.key === "Enter") { e.preventDefault(); save(); } } })),
      f.loan && h("div", { class: "ag-row" }, h("label", {}, "Mode"),
        h("div", { class: "ag-chips" }, MODES.map(([k, t]) => h("button", { class: "chip" + (f.pm === k ? " on" : ""), onclick: () => { f.pm = k; render(); } }, t)))),
      f.loan && h("div", { class: "ag-row" }, h("label", {}, "Note"), h("input", { value: f.note || "", placeholder: "Optional", oninput: e => { f.note = e.target.value; } })),
      h("div", { class: "ag-btns" },
        (f.party || f.id) && h("button", { class: "btn sec", onclick: () => { ui.f = { pm: f.pm }; render(); } }, f.id ? "Cancel change" : "Clear"),
        h("button", { class: "btn", disabled: !f.loan || ui.saving, onclick: save }, ui.saving ? "Saving…" : f.id ? "Save change" : "Save")));

    const L = ui.list || [];
    const tot = st => L.filter(r => r.status === st).reduce((s, r) => s + Number(r.amount), 0);
    const list = h("div", { class: "card ag-list" },
      h("div", { class: "ag-lh" }, h("b", {}, "My receipts · " + fmtD(ui.date)),
        h("span", { class: "s" }, L.length ? [L.length + " · ", h("span", { class: "ag-w" }, "Waiting " + R(tot("WAITING"))), " · ", h("span", { class: "ag-ok" }, "Approved " + R(tot("APPROVED")))] : "")),
      ui.list === null ? h("div", { class: "s" }, "Loading…") : !L.length ? h("div", { class: "s" }, "No receipts on this day yet.") :
        L.slice().reverse().map(r => h("div", { class: "ag-it" },
          h("div", { class: "ag-l1" }, h("b", {}, r.customer), h("span", { class: "grow" }), h("b", {}, R(r.amount))),
          h("div", { class: "ag-l2 s" }, time(r.entered_at) + " · " + loanShort(r) + " · " + modeName(r.pay_mode) + (r.narration ? " · " + r.narration : ""),
            h("span", { class: "grow" }), h("span", { class: "ag-st " + ST[r.status][1] }, ST[r.status][0])),
          r.status === "REJECTED" && r.reason ? h("div", { class: "ag-no s" }, "Reason: " + r.reason + (r.decided_by ? " (" + r.decided_by + ")" : "")) : null,
          r.status === "APPROVED" ? h("div", { class: "s" }, "Approved" + (r.decided_by ? " by " + r.decided_by : "") + " · on the Collections sheet") : null,
          r.status === "WAITING" && r.mine ? h("div", { class: "ag-acts" }, h("button", { class: "mini", onclick: () => edit(r) }, "✎ Change"), h("button", { class: "mini danger", onclick: () => del(r) }, "Delete")) : null)));

    return h("div", { class: "ag-page" },
      h("div", { class: "row ag-top" }, h("h2", {}, "My collections - " + co.code),
        dateBox(h, { key: "ag-date", value: ui.date, onChange: v => { if (v && v !== ui.date) { ui.date = v; ui.list = null; if (f.loan) check(); render(); } } }),
        h("span", { class: "grow" })),
      h("div", { class: "s pg-desc" }, "Each receipt waits for the manager's approval, then goes to that day's Collections. A waiting receipt can be changed or deleted; an approved one cannot."),
      form, list);
  }
  async function loadList(ui) {
    ui.loadingList = true;
    const { data, error } = await sb.rpc("agent_coll_list", { p_company: state.company.id, p_from: ui.date, p_to: ui.date, p_status: null, p_all: false });
    ui.loadingList = false;
    if (error) { toast(niceError(error)); ui.list = []; } else ui.list = data || [];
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
      if (!confirm("Approve " + ids.length + " receipt(s)? They go to the end of each day's Collections sheet and are posted.")) return;
      ui.busy = true; render();
      const { data, error } = await sb.rpc("agent_coll_approve", { p_ids: ids });
      ui.busy = false;
      if (error) { toast(niceError(error)); render(); return; }
      toast("Approved: " + data + " receipt(s), added to Collections"); ui.sel = []; ui.list = null; ui.done = null; env.refreshPending && env.refreshPending(); render();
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
    return h("div", { class: "ag-page ag-app" },
      h("div", { class: "row ag-top" }, h("h2", {}, "Approve collections - " + co.code),
        h("div", { class: "seg" }, [["waiting", "Waiting" + (L.length ? " (" + L.length + ")" : "")], ["done", "Last 7 days"]].map(([k, t]) =>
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
          h("div", { class: "s cp-note" }, "Approved receipts go to the END of their day's Collections sheet in the order ticked (the Order column), marked 📱 with the agent's name. ⚠ = the loan already has another receipt that day (allowed: check it is not entered twice).")))
      : (ui.done === null ? h("div", { class: "card s" }, "Loading…") : !D.length ? h("div", { class: "card s" }, "Nothing approved or rejected in the last 7 days.") :
        h("div", { class: "card ag-tw" }, h("table", { class: "cp-t ag-t" },
          h("thead", {}, h("tr", {}, ["Date", "Agent", "Customer", "Loan", "Amount", "Mode", "Status", "By", "When", "Reason"].map((t, i) => h("th", { class: i === 4 ? "n" : null }, t)))),
          h("tbody", {}, D.map(r => h("tr", {}, h("td", {}, fmtD(r.coll_date)), h("td", {}, "📱 " + (r.by || "")), h("td", {}, r.customer), h("td", {}, loanShort(r)),
            h("td", { class: "n" }, R(r.amount)), h("td", {}, modeName(r.pay_mode)), h("td", {}, h("span", { class: "ag-st " + ST[r.status][1] }, ST[r.status][0])),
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
  return { myPage, approvePage };
}
