// NPA & WRITE-OFF (owner, 28/12/2026: "the client agreed to manually mark NPA, so NPA will be a permanent flag for queries.
// Provide an option to mark NPA and Write off in one screen: select all, then Mark NPA; there itself write off by
// multiselect. Write-off condition: it should first be marked NPA"; migration 168, Loan reports / Entries > NPA & Write-off).
// LIST (npa_wo_list, one read): the company's loans not fully paid, marked NPA or written off, with the closing date (last
// due), last paid, balance, the NPA mark and the write-off. Views: Suggested (active, not NPA, closing date or last payment
// more than the NPA days ago: a hint), NPA, Written off, All active; Line; Find.
// TICKS: a tick per loan (Shift+click = a range), the header tick = all shown. ACTIONS on the ticked loans:
//   Mark NPA (administrator / manager; one note; set_loan_npa_many: each loan on its own, refused ones listed)
//   Back to Live (administrator / manager; not a written-off loan)
//   Write off (administrator only; ONLY loans marked NPA; one date and reason; loan_writeoff one by one with a count)
import { nfLoan } from "./display.js";
import { grid } from "./grid.js";
import { dateBox } from "./datebox.js";
import { popup } from "./popup.js";
import { loanPop, loanBtn } from "./loanpop.js";   // the loan ledger / detail pop-up (as the Dues list) and the 📄 Loan button

export function makeNpaWoPage(env) {
  const { h, sb, state, render, niceError, toast } = env;
  const iso = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const today = () => iso(new Date());
  const fD = s => s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "";
  const fDs = s => s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(2, 4) : "";
  const N = v => Number(v) || 0, M = n => nfLoan(N(n));
  const typ = r => r.frequency === "MONTHLY" ? "MLY" : (d => d === 14 ? "2WK" : d + "D")(r.every_days || 1);
  const role = () => state.me && state.me.role;
  const canMark = () => ["admin", "manager"].includes(role()) && state.company && state.company.company_type !== "BRANCH";
  const canWo = () => role() === "admin" && state.company && state.company.company_type !== "BRANCH";
  const U = () => (state.ui.npawo ||= { view: "npa", line: "", data: null, key: "", gst: {}, tk: new Set(), a: null });
  // 180 (owner: "NPA: auto by 150 days + marked by user"): npa_mode AUTO = NPA by itself (closing date more than the NPA
  // days ago), NPA = marked by hand; both are NPA and can be written off; Back to Live only takes a hand mark off
  const isWo = r => !!r.wo_date, isAuto = r => r.npa_mode === "AUTO" && !isWo(r), isMark = r => r.npa_mode === "NPA" && !isWo(r), isNpa = r => isMark(r) || isAuto(r);
  const VIEWS = [["npa", "NPA", isNpa, "NPA (not written off): marked by hand, or closing date (last due) more than the NPA days ago. These can be written off"],
    ["wo", "Written off", isWo, "Written off (Loan reports > Written off has the recoveries)"],
    ["all", "All active", r => !isWo(r), "Every loan not fully paid, NPA or not"]];

  function load(ui, co, force) {
    const key = co.id + ":" + today();
    if (!force && ui.key === key && ui.data) return;
    ui.key = key; if (!force) ui.data = null; ui.err = "";
    sb.rpc("npa_wo_list", { p_company: co.id, p_ason: today() }).then(({ data, error }) => {
      if (ui.key !== key) return; ui.data = data || []; if (error) ui.err = niceError(error); if (state.view === "npawo") render(); });
  }

  // one dialog for the three actions: a note (and the date for a write-off); refused loans stay ticked with the reason
  function act(ui, co, kind, rows) {
    const back = document.activeElement; let el = null, busy = false, dt = today();
    const last = rows.reduce((a, r) => (r.last_paid || "") > a ? r.last_paid : a, "");
    if (kind === "wo" && last > dt) dt = last;
    const close = () => { if (el) el.remove(); el = null; if (back && back.isConnected) back.focus({ preventScroll: true }); };
    const tot = rows.reduce((a, r) => a + N(r.balance), 0);
    const W = { npa: ["Mark NPA", "Reason (needed): e.g. term over, not paying, legal notice sent"], live: ["Back to Live", "Reason (needed): e.g. paying again, marked by mistake"],
      wo: ["Write off", "Reason (needed): e.g. customer not traceable, settled (OTS)"] }[kind];
    const ta = h("textarea", { class: "fu-note", rows: 2, placeholder: W[1] }), err = h("div", { class: "err-s" });
    const btn = h("button", { class: "btn" }, W[0] + " " + rows.length + (rows.length === 1 ? " loan" : " loans") + (kind === "wo" ? " · " + M(tot) : ""));
    const done = (ok, bad, word) => {
      ui.key = ""; load(ui, co); if (ok && toast) toast(word + ": " + ok + (ok === 1 ? " loan" : " loans"));
      if (bad.length) { err.textContent = (ok ? ok + " done. " : "") + "Not done: " + bad.join(" · "); btn.textContent = "Close"; btn.disabled = false; btn.onclick = close; } else close();
      render(); };
    btn.onclick = async () => { if (busy) return; const nt = ta.value.trim(); if (!nt) { err.textContent = "Type the reason."; ta.focus(); return; }
      busy = true; btn.disabled = true; err.textContent = "";
      const name = new Map(rows.map(r => [r.loan_id, r.customer]));
      if (kind !== "wo") {
        btn.textContent = "Saving " + rows.length + "…";
        const { data, error } = await sb.rpc("set_loan_npa_many", { p_loans: rows.map(r => r.loan_id), p_mode: kind === "npa" ? "NPA" : null, p_note: nt });
        busy = false;
        if (error) { err.textContent = niceError(error); btn.disabled = false; btn.textContent = W[0]; return; }
        const failed = (data && data.failed) || [], fid = new Set(failed.map(x => x.loan_id));
        rows.forEach(r => { if (!fid.has(r.loan_id)) ui.tk.delete(r.loan_id); });
        return done((data && data.ok) || 0, failed.map(x => (name.get(x.loan_id) || "Loan") + ": " + x.error), kind === "npa" ? "Marked NPA" : "Back to Live");
      }
      const bad = []; let ok = 0;
      for (const r of rows) { btn.textContent = "Writing off " + (ok + bad.length + 1) + " of " + rows.length + "…";
        const { error } = await sb.rpc("loan_writeoff", { p_loan: r.loan_id, p_date: dt, p_reason: nt });
        if (error) bad.push(r.customer + ": " + niceError(error)); else { ok++; ui.tk.delete(r.loan_id); } }
      busy = false; done(ok, bad, "Written off"); };
    const body = h("div", { class: "fu-clr" },
      h("div", { class: "s dl-blist" }, rows.slice(0, 8).map(r => r.customer + " " + M(r.balance)).join(", ") + (rows.length > 8 ? " and " + (rows.length - 8) + " more" : "")),
      kind === "wo" && h("div", { class: "dl-frow" }, h("label", { class: "s" }, "Write-off date"), dateBox(h, { key: "nw-wodt", value: dt, onChange: v => { dt = v; } })),
      kind === "wo" && h("div", { class: "s lr-assume" }, "Each balance leaves the books: Loan write-off Dr / Loan A/C Cr. The customer still owes it: the loan stays in Loan reports > Written off, and anything collected later goes to Bad debts recovered (income). Undo: Loan reports > Loan detail (while nothing was recovered)."),
      kind === "npa" && h("div", { class: "s lr-assume" }, "NPA is a lasting mark: the loan stays NPA until it is put Back to Live here. Each loan's NPA history and the Activity log keep the reason."),
      ta, err, h("div", { class: "row fu-acts" }, h("button", { class: "btn sec", onclick: close }, "Cancel"), btn));
    el = popup(h, { title: W[0] + " · " + (rows.length === 1 ? rows[0].customer : rows.length + " loans"), chips: [["Balance", M(tot), kind === "wo" ? "neg" : null]], body, cls: "dl-big", onClose: close });
    document.body.append(el); setTimeout(() => ta.focus(), 0);
  }

  const status = r => isWo(r) ? h("span", { class: "lr-tag npa", title: "Written off " + fD(r.wo_date) + " · " + M(r.wo_amount) }, "Written off " + fDs(r.wo_date))
    : isAuto(r) ? h("span", { class: "lr-tag npa", title: (r.npa_note || "") + " (NPA by itself, until the balance is paid)" }, "NPA · closing " + fDs(r.closing))
    : isNpa(r) ? h("span", { class: "lr-tag npa", title: (r.npa_note || "") + (r.npa_by ? " · by " + r.npa_by : "") }, "NPA " + fDs((r.npa_at || "").slice(0, 10)))
    : h("span", { class: "s" }, "Live");

  const ledger = r => { if (state.company) loanPop(env, "ledger", r, today(), state.company.id); };
  function page() {
    const co = state.company; if (!co) return h("div", { class: "card" }, "Choose a company.");
    const ui = U(); load(ui, co);
    const all = ui.data || [];
    const lines = [...new Set(all.map(r => r.line_name || "(no line)"))].sort();
    const inLine = r => !ui.line || (r.line_name || "(no line)") === ui.line;
    const V = VIEWS.find(v => v[0] === ui.view) || VIEWS[0];
    const rs = all.filter(r => inLine(r) && V[2](r));
    const shown = new Set(rs.map(r => r.loan_id)); [...ui.tk].forEach(id => { if (!shown.has(id)) ui.tk.delete(id); });
    const ticked = rs.filter(r => ui.tk.has(r.loan_id));
    const tNpa = ticked.filter(r => !isWo(r) && !isNpa(r)), tLive = ticked.filter(isMark), tWo = ticked.filter(isNpa);
    const tick = (r, on) => { if (on) ui.tk.add(r.loan_id); else ui.tk.delete(r.loan_id); };
    const tickRange = r => { const a = rs.findIndex(x => x.loan_id === ui.a), b = rs.indexOf(r);
      if (a < 0 || b < 0) tick(r, !ui.tk.has(r.loan_id)); else for (let i = Math.min(a, b); i <= Math.max(a, b); i++) tick(rs[i], true); ui.a = r.loan_id; };
    const bar = h("div", { class: "card dl-bar" },
      h("div", { class: "fb-row" }, h("h2", {}, "NPA & Write-off"),
        h("span", { class: "seg-g" }, VIEWS.map(([k, t, f, tip]) => h("button", { class: "seg" + (ui.view === k ? " on" : ""), title: tip,
          onclick: () => { ui.view = k; ui.tk.clear(); render(); } }, t + (ui.data ? " (" + all.filter(r => inLine(r) && f(r)).length + ")" : "")))),
        h("select", { onchange: e => { ui.line = e.target.value; ui.tk.clear(); render(); } }, h("option", { value: "" }, "All lines"),
          lines.map(l => h("option", { value: l, selected: ui.line === l }, l))),
        canMark() && ui.data && rs.length > 0 && h("button", { class: "mini", onclick: () => { const on = ticked.length !== rs.length; rs.forEach(r => tick(r, on)); render(); } },
          ticked.length === rs.length ? "Untick all" : "Tick all " + rs.length),
        h("button", { class: "mini", title: "Read the list again", onclick: () => { ui.key = ""; load(ui, co); render(); } }, "↻")),
      h("div", { class: "fb-note" }, ui.data ? rs.length + (rs.length === 1 ? " loan" : " loans") + " · balance " + M(rs.reduce((a, r) => a + N(r.balance), 0)) + " · " + V[3] : "Loading..."),
      ticked.length > 0 && h("div", { class: "dl-bulk" }, h("b", {}, ticked.length + (ticked.length === 1 ? " loan ticked" : " loans ticked")),
        h("span", { class: "s" }, " · balance " + M(ticked.reduce((a, r) => a + N(r.balance), 0))),
        canMark() && h("button", { class: "btn", disabled: !tNpa.length, title: tNpa.length ? "Mark the ticked live loans NPA (one reason for all)" : "The ticked loans are already NPA / written off",
          onclick: () => act(ui, co, "npa", tNpa) }, "Mark NPA" + (tNpa.length && tNpa.length !== ticked.length ? " (" + tNpa.length + ")" : "")),
        canMark() && tLive.length > 0 && h("button", { class: "btn sec", title: "Take the NPA mark off the ticked NPA loans", onclick: () => act(ui, co, "live", tLive) }, "Back to Live" + (tLive.length !== ticked.length ? " (" + tLive.length + ")" : "")),
        canWo() && h("button", { class: "btn sec", disabled: !tWo.length, title: tWo.length ? "Write off the ticked NPA loans (one date and reason)" : "Only NPA loans can be written off: Mark NPA first",
          onclick: () => act(ui, co, "wo", tWo) }, "Write off" + (tWo.length && tWo.length !== ticked.length ? " (" + tWo.length + " NPA)" : "")),
        h("button", { class: "mini", onclick: () => { ui.tk.clear(); render(); } }, "Untick")));
    if (ui.err) return h("div", { class: "gd-page" }, bar, h("div", { class: "card err" }, ui.err));
    if (!ui.data) return h("div", { class: "gd-page" }, bar);
    if (!rs.length) return h("div", { class: "gd-page" }, bar, h("div", { class: "card s" }, ui.view === "npa" ? "No NPA loan: none is marked, none is past its closing date by more than the NPA days." : "No loans here."));
    const canTick = canMark();
    const cols = [{ t: "#", v: (r, n) => n === "" ? "" : String(n), k: false },
      canTick && { t: "✓", v: r => r._tot ? "" :
        h("input", { type: "checkbox", class: "dl-tk", checked: ui.tk.has(r.loan_id), title: "Tick · Shift+click = every loan from the last tick",
          onclick: e => { e.stopPropagation(); if (e.shiftKey) tickRange(r); else { tick(r, e.target.checked); ui.a = r.loan_id; } render(); } }), k: false, cls: "dl-tkc", hcls: "dl-tkc" },
      // 📄 LOAN (owner: "I need Loan details instead of Ledger" next to the name; first "give me ledger link"): the Loan detail
      // pop-up; a second click on Last paid / Balance still opens the loan ledger
      { t: "Customer", v: r => r._tot ? r.customer : h("span", {}, r.customer, loanBtn(h, () => { if (state.company) loanPop(env, "detail", r, today(), state.company.id); }, r.customer)), val: r => r.customer, cls: "nm" },
      { t: "Line", v: r => r._tot ? "" : r.line_name || "", val: r => r.line_name || "" },
      { t: "Loan date", v: r => r._tot ? "" : h("span", {}, fDs(r.loan_date), h("small", { class: "dl-tag" }, " " + typ(r))), val: r => r.loan_date },
      { t: "Loan amt", num: true, v: r => r._tot ? "" : M(r.loan_amount), val: r => N(r.loan_amount) },
      { t: "Closing", tip: "The loan's last due date", v: r => r._tot ? "" : fDs(r.closing), val: r => r.closing || "" },
      { t: "Last paid", v: r => r._tot ? "" : r.last_paid ? fDs(r.last_paid) : h("span", { class: "s" }, "never"), val: r => r.last_paid || "", drill: r => r._tot ? null : () => ledger(r), dt: "the loan ledger" },
      { t: "Balance", num: true, v: r => M(r.balance), val: r => N(r.balance), drill: r => r._tot ? null : () => ledger(r), dt: "the loan ledger" },
      { t: "Status", v: r => r._tot ? "" : status(r), val: r => isWo(r) ? 3 : isMark(r) ? 2 : isAuto(r) ? 1 : 0 },
      { t: "Note", v: r => r._tot ? "" : h("small", { class: "s" }, isWo(r) ? "" : r.npa_note || ""), val: r => r.npa_note || "" }].filter(Boolean);
    return h("div", { class: "gd-page" }, bar, grid(h, ui.gst, { key: "npawo", cols, rows: rs, rowKey: r => r.loan_id, freeze: 3, title: "NPA & Write-off",
      onRow: r => { if (canTick) { tick(r, !ui.tk.has(r.loan_id)); ui.a = r.loan_id; render(); } }, rowDt: "tick it",
      rowCls: r => ui.tk.has(r.loan_id) ? "nw-pk" : "",
      total: dd => [{ customer: dd.length + (dd.length === 1 ? " loan" : " loans"), balance: dd.reduce((a, r) => a + N(r.balance), 0), _tot: true }],
      help: "Tick loans (Space / Enter, Shift+click = a range, the header tick = all shown) · Mark NPA · Back to Live · Write off (NPA loans only, administrator)" }));
  }
  page.refresh = () => { const ui = U(); ui.key = ""; };
  return page;
}
