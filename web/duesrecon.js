// LOAN DUES RECONCILIATION (owner: "I need a screen Loan Dues reconciliation - custom filter like Live Loans with future 3 months
// dues fall - list down all loans -> click it, open the Dues grid -> we can change dates, fill Desc, Pr.Name -> Save";
// migration 130, Work > Dues reconciliation, admin / manager / agent, loan companies (not branches)).
// LIST: the LIVE loans (not NPA) with unpaid dues in the next 1 / 2 / 3 months (DEFAULT 3; dues_recon_list), Line, Show all /
// Desc missing / Pr.Name missing; laptop / tablet the standard grid (Enter or a second click opens the loan), phone cards.
// LOAN: every due of the loan, the ones in the period shaded: the due date (dateBox), Desc and Pr.Name (suggestions from
// due_pr_names) can be changed; the amounts are read only. Save = save_loan_dues_info (dates / texts only: nothing is posted).
import { nfLoan, markEl } from "./display.js";
import { grid } from "./grid.js";
import { ldLink, loanBtn, loanPop } from "./loanpop.js";   // step 4: the standard Loan details link
import { dateBox } from "./datebox.js";
import { openChequeFill, fillDown, hintFor, descKeys, nextChq } from "./chqfill.js";   // cheque numbers into Desc (Fill cheques, Ctrl+D)

export function makeDuesReconPage(env) {
  const { h, sb, state, render, niceError, toast } = env;
  const phone = () => window.innerWidth / (window.appZoom || 1) < 761;
  const iso = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const today = () => iso(new Date());
  const addMonths = (s, n) => { const [y, m, d] = s.split("-").map(Number), x = new Date(y, m - 1 + n, 1), last = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate();
    return iso(new Date(x.getFullYear(), x.getMonth(), Math.min(d, last))); };
  const fD = s => s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "";
  const fDs = s => s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(2, 4) : "";
  const dayName = s => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(s + "T00:00:00Z").getUTCDay()];
  const rep6 = r => (r.loan_date ? r.loan_date.slice(8, 10) + r.loan_date.slice(5, 7) + r.loan_date.slice(2, 4) : "") + " " + (r.frequency === "MONTHLY" ? "MLY" : (d => d === 14 ? "2WK" : d + "D")(r.every_days || 1));
  const M = n => nfLoan(Number(n) || 0);
  const U = () => (state.ui.duesrec ||= { months: 3, line: "", show: "all", data: null, key: "", loan: null, gst: {} });

  let prNames = null;
  const loadPr = () => { if (prNames) return; prNames = []; sb.rpc("due_pr_names").then(({ data }) => { prNames = data || []; const dl = document.getElementById("dr-prnames"); if (dl) dl.replaceChildren(...prNames.map(n => h("option", { value: n }))); }); };

  function load(ui, co) {
    const to = addMonths(today(), ui.months), key = co.id + ":" + today() + ":" + to;
    if (ui.key === key && ui.data) return;
    ui.key = key; ui.data = null; ui.err = "";
    sb.rpc("dues_recon_list", { p_company: co.id, p_ason: today(), p_to: to }).then(({ data, error }) => {
      if (ui.key !== key) return; ui.data = data || []; if (error) ui.err = niceError(error); if (state.view === "duesrec") render(); });
  }
  function openLoan(ui, r) {
    ui.loan = { row: r, loading: true, y: (document.querySelector(".main") || {}).scrollTop || 0 };
    render();
    sb.rpc("get_loan", { p_id: r.loan_id }).then(({ data, error }) => {
      if (!ui.loan || ui.loan.row !== r) return;
      if (error) { ui.loan = { row: r, err: niceError(error) }; render(); return; }
      ui.loan = { row: r, version: data.version, loanDate: data.loan_date, dues: (data.dues || []).map((d, i) => ({ no: i + 1, date: d.due_date, amt: Number(d.amount), desc: d.descr || "", pr: d.pr_name || "",
        o: { date: d.due_date, desc: d.descr || "", pr: d.pr_name || "" } })) };
      render();
      setTimeout(() => { const x = document.querySelector(".dr-t tr.inp .dtb-in, .dr-t .dtb-in"); if (x) x.focus(); }, 30);
    });
  }
  const changed = L => (L.dues || []).filter(d => d.date !== d.o.date || d.desc.trim() !== d.o.desc || d.pr.trim() !== d.o.pr);
  const badOf = L => { const ds = L.dues || []; for (let i = 0; i < ds.length; i++) {
    if (!ds[i].date) return "Due " + ds[i].no + " has no date";
    if (ds[i].date < L.loanDate) return "Due " + ds[i].no + " is before the loan date";
    if (i && ds[i].date < ds[i - 1].date) return "Due " + ds[i].no + " is before due " + ds[i - 1].no; } return ""; };
  async function save(ui, co, back) {
    const L = ui.loan, ch = changed(L), bad = badOf(L);
    if (bad || L.saving) return;
    if (!ch.length) { if (back) close(ui); return; }
    L.saving = true; render();
    const { data, error } = await sb.rpc("save_loan_dues_info", { p_company: co.id, p_loan: L.row.loan_id, p_version: L.version,
      p_dues: ch.map(d => ({ due_no: d.no, due_date: d.date, descr: d.desc, pr_name: d.pr })) });
    L.saving = false;
    if (error) { L.err = niceError(error); render(); return; }
    L.version = data.version; L.err = ""; L.dues.forEach(d => { d.desc = d.desc.trim(); d.pr = d.pr.trim(); d.o = { date: d.date, desc: d.desc, pr: d.pr }; });
    ui.key = ""; prNames = null;   // the list's figures and the Pr.Name suggestions read again
    if (toast) toast("Saved: " + ch.length + (ch.length === 1 ? " due" : " dues") + " changed");
    if (back) close(ui); else render();
  }
  const close = ui => { const y = ui.loan && ui.loan.y; ui.loan = null; render(); const m = document.querySelector(".main"); if (m) m.scrollTop = y || 0; };
  const closeAsk = ui => { if (ui.loan && changed(ui.loan).length && !confirm("Changes not saved. Close without saving?")) return; close(ui); };

  // ---------- the loan's dues ----------
  function loanView(ui, co) {
    const L = ui.loan, r = L.row, from = today(), to = addMonths(today(), ui.months);
    const can = ["admin", "manager", "agent"].includes(state.me && state.me.role);
    const head = h("div", { class: "dr-hd gd-slim" },
      h("button", { class: "mini back-btn", onclick: () => closeAsk(ui) }, "‹ Back to Dues reconciliation"),
      h("div", { class: "dr-who" }, h("b", {}, r.customer), h("span", { class: "s" }, " · Loan of " + fD(r.loan_date) + " · " + M(r.loan_amount) + " · " + rep6(r).split(" ")[1] + " · " + r.n_dues + " dues")),
      h("span", { class: "grow" }),
      L.dues && can && h("button", { class: "btn sec", title: "Fill cheque numbers into the dues' Desc, one per due (Alt+Q)", onclick: () => fillChq(ui) }, "Fill cheques"),
      L.dues && can && [h("button", { class: "btn sec", onclick: () => closeAsk(ui) }, "Close"),
        h("button", { class: "btn sec", disabled: !!badOf(L) || L.saving, onclick: () => save(ui, co, true) }, "Save & close"),
        h("button", { class: "btn", disabled: !!badOf(L) || L.saving || !changed(L).length, onclick: () => save(ui, co, false) }, L.saving ? "Saving…" : "Save")]);
    if (L.loading) return h("div", {}, head, h("div", { class: "card s" }, "Loading…"));
    if (L.err && !L.dues) return h("div", {}, head, h("div", { class: "err" }, L.err));
    loadPr();
    const ds = L.dues, bad = badOf(L);
    const sameAs = i => ds.map((x, j) => j !== i && x.date && x.date === ds[i].date ? j + 1 : 0).filter(Boolean);
    const inPer = d => d.date > from && d.date <= to;
    const note = () => { const n = changed(L).length; return bad || (n ? n + (n === 1 ? " due changed – not saved yet" : " dues changed – not saved yet") : "Dates, Desc and Pr.Name can be changed; amounts stay. Nothing is posted to the accounts."); };
    const noteEl = h("div", { class: "s dr-note" + (bad ? " bad" : "") }, note());
    const refresh = () => { noteEl.textContent = note(); noteEl.className = "s dr-note" + (badOf(L) ? " bad" : "");
      document.querySelectorAll(".dr-hd button.btn").forEach(b => { if (/^Save/.test(b.textContent)) b.disabled = !!badOf(L) || (b.textContent === "Save" && !changed(L).length); }); };
    // Enter: date → Desc → Pr.Name → the next due's date
    const next = e => { if (e.key !== "Enter") return; e.preventDefault(); const all = [...document.querySelectorAll(".dr-t .dr-in")], k = all.indexOf(e.target); if (all[k + 1]) { all[k + 1].focus(); all[k + 1].select && all[k + 1].select(); } };
    const rows = ds.map((d, i) => {
      const sa = sameAs(i);
      const db = dateBox(h, { key: "dr-d" + i, value: d.date, self: true, disabled: !can, onChange: v => { d.date = v; refresh(); },
        onEnter: () => { const x = document.querySelector('.dr-t [data-dx="' + i + '"]'); if (x) x.focus(); } });
      const inp = db.querySelector && db.querySelector(".dtb-in"); if (inp) inp.classList.add("dr-in");
      return h("tr", { class: (inPer(d) ? "per" : "") + (d.date !== d.o.date || d.desc !== d.o.desc || d.pr !== d.o.pr ? " chg" : "") },
        h("td", { class: "mk" }, sa.length ? markEl(h, "mkdate", sa.length + 1, "Same date as due " + sa.join(", ")) : null),
        h("td", { class: "n" }, String(d.no)), h("td", { class: "s" }, d.date ? dayName(d.date) : ""),
        h("td", {}, db), h("td", { class: "n" }, M(d.amt)),
        h("td", {}, h("input", { class: "dr-in dr-dx", "data-dx": String(i), value: d.desc, maxlength: 100, disabled: !can, placeholder: "Desc",
          // the grey hint = the next cheque number after the Desc above; Enter / Tab takes it; Ctrl+D fills the empty ones below
          onfocus: e => { e.target.placeholder = (!d.desc.trim() && hintFor(ds, i)) || "Desc"; },
          oninput: e => { d.desc = e.target.value; refresh(); },
          onkeydown: e => { const r = descKeys(e, { hint: !d.desc.trim() && hintFor(ds, i), take: v => { d.desc = v; refresh(); }, down: v => { d.desc = v; downFrom(ui, i); } });
            if (r === "down") return;
            if (r && e.key === "Tab") { e.preventDefault(); const p = document.querySelector('.dr-t [data-dp="' + i + '"]'); if (p) p.focus(); return; }
            next(e); } })),
        h("td", {}, h("input", { class: "dr-in dr-dp", "data-dp": String(i), value: d.pr, maxlength: 60, disabled: !can, placeholder: "Pr.Name", list: "dr-prnames",
          oninput: e => { d.pr = e.target.value; refresh(); }, onkeydown: next })));
    });
    return h("div", { class: "dr-page" }, head, L.err && h("div", { class: "err" }, L.err), noteEl,
      h("datalist", { id: "dr-prnames" }, (prNames || []).map(n => h("option", { value: n }))),
      h("div", { class: "dr-wrap" }, h("table", { class: "dr-t cp-t" },
        h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", { class: "n" }, "No"), h("th", {}, "Day"), h("th", {}, "Due date"), h("th", { class: "n" }, "Amount"), h("th", {}, "Desc"), h("th", {}, "Pr.Name"))),
        h("tbody", {}, rows))),
      h("div", { class: "s dr-note" }, "Shaded: dues in the next " + ui.months + (ui.months === 1 ? " month" : " months") + " (" + fDs(addMonths(today(), 0)) + " – " + fDs(to) + "). Enter moves Date → Desc → Pr.Name → the next due. Cheques: Fill cheques (Alt+Q), Ctrl+D in a Desc fills the empty ones below, Enter on a grey number takes it."));
  }

  // ---------- cheque numbers (chqfill.js) ----------
  const fillChq = ui => { const L = ui.loan; if (!L || !L.dues || document.querySelector(".modal")) return;
    openChequeFill(h, { dues: L.dues.map(d => ({ no: d.no, date: fDs(d.date), desc: d.desc.trim() })), prList: "dr-prnames",
      onFill: list => { list.forEach(x => { const d = L.dues[x.i]; d.desc = x.desc; if (x.pr) d.pr = x.pr; }); render();
        if (toast) toast("Filled " + list.length + (list.length === 1 ? " due" : " dues") + ": " + list[0].desc + (list.length > 1 ? " – " + list[list.length - 1].desc : "") + " · not saved yet"); } }); };
  function downFrom(ui, i) {
    const L = ui.loan, list = fillDown(L.dues, i);
    if (!list.length) { if (toast) toast(nextChq(L.dues[i].desc) ? "No empty Desc below to fill" : "Type a cheque number (with digits) first"); return; }
    list.forEach(x => { L.dues[x.i].desc = x.desc; }); render();
    setTimeout(() => { const x = document.querySelector('.dr-t [data-dx="' + i + '"]'); if (x) x.focus(); }, 0);
    if (toast) toast("Filled " + list.length + (list.length === 1 ? " due" : " dues") + " below: " + list[0].desc + (list.length > 1 ? " – " + list[list.length - 1].desc : "") + " · not saved yet");
  }
  document.addEventListener("keydown", e => {
    const ui = state.ui.duesrec;
    if (state.view !== "duesrec" || !ui || !ui.loan || document.querySelector(".modal")) return;
    if (e.altKey && (e.key === "q" || e.key === "Q") && ["admin", "manager", "agent"].includes(state.me && state.me.role)) { e.preventDefault(); fillChq(ui); }
  });

  // ---------- the list ----------
  function page() {
    const co = state.company, ui = U();
    if (!co) return h("div", { class: "card" }, "Choose a company first.");
    if (ui.loan) return loanView(ui, co);
    load(ui, co);
    const all = ui.data || [], lines = [...new Set(all.map(r => r.line_name || "(no line)"))].sort();
    const rs = all.filter(r => (!ui.line || (r.line_name || "(no line)") === ui.line) && (ui.show === "all" || (ui.show === "nodesc" ? r.no_desc > 0 : r.no_pr > 0)))
      .sort((a, b) => String(a.first_date).localeCompare(String(b.first_date)) || String(a.customer).localeCompare(String(b.customer)));
    const seg = (v, list, set) => h("span", { class: "seg-g" }, list.map(([k, t]) => h("button", { class: "seg" + (v === k ? " on" : ""), onclick: () => set(k) }, t)));
    const bar = h("div", { class: "card gd-fb dr-bar" }, h("div", { class: "fb-row" },
      h("h2", {}, "Dues reconciliation"),
      h("label", { class: "s" }, "Next"), seg(ui.months, [[1, "1 month"], [2, "2 months"], [3, "3 months"]], k => { ui.months = k; render(); }),
      h("label", { class: "s" }, "Line"), h("select", { onchange: e => { ui.line = e.target.value; render(); } }, h("option", { value: "" }, "All lines"), lines.map(l => h("option", { value: l, selected: ui.line === l }, l))),
      h("label", { class: "s" }, "Show"), h("select", { onchange: e => { ui.show = e.target.value; render(); } },
        [["all", "All loans"], ["nodesc", "Desc missing"], ["nopr", "Pr.Name missing"]].map(([k, t]) => h("option", { value: k, selected: ui.show === k }, t)))),
      h("div", { class: "fb-note" }, "Live loans with dues from " + fDs(addMonths(today(), 0)) + " to " + fDs(addMonths(today(), ui.months))));
    if (ui.err) return h("div", { class: "gd-page" }, bar, h("div", { class: "err" }, ui.err));
    if (!ui.data) return h("div", { class: "gd-page" }, bar, h("div", { class: "card s" }, "Loading…"));
    if (!rs.length) return h("div", { class: "gd-page" }, bar, h("div", { class: "card s" }, "No live loan has dues in this period."));
    const tdy = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
    const ld = r => ldLink(h, { h, sb, niceError }, r, tdy(), state.company.id);
    if (phone()) return h("div", {}, bar, rs.map(r => h("div", { class: "card dr-card", role: "button", tabindex: "0", onclick: () => openLoan(ui, r), onkeydown: e => { if (e.key === "Enter") openLoan(ui, r); } },
      h("b", {}, r.customer), h("div", { class: "s" }, rep6(r) + " · " + M(r.loan_amount) + " · " + (r.line_name || "no line")),
      h("div", { class: "s" }, r.dues + " dues · " + fDs(r.first_date) + (r.last_date !== r.first_date ? " – " + fDs(r.last_date) : "") + " · " + M(r.amount) + (r.no_desc ? " · " + r.no_desc + " without Desc" : "")),
      h("div", { class: "dr-ld" }, ld(r)))));
    const cols = [{ t: "#", v: (r, n) => n === "" ? "" : String(n), k: false },
      { t: "Customer", v: r => r._tot ? r.customer : h("span", {}, r.customer, loanBtn(h, () => loanPop({ h, sb, niceError }, "detail", r, tdy(), state.company.id), r.customer)), txt: r => r.customer || "", cls: "nm" }, { t: "Line", v: r => r.line_name || "" }, { t: "Loan", v: r => r._tot ? "" : rep6(r) },
      { t: "Loan amt", num: true, v: r => r._tot ? "" : M(r.loan_amount), val: r => r.loan_amount },
      { t: "Dues", num: true, v: r => String(r.dues), val: r => r.dues },
      { t: "First due", v: r => fDs(r.first_date) }, { t: "Last due", v: r => fDs(r.last_date) },
      { t: "To collect", num: true, v: r => M(r.amount), val: r => r.amount },
      { t: "No Desc", num: true, v: r => r.no_desc ? String(r.no_desc) : "", val: r => r.no_desc },
      { t: "No Pr.Name", num: true, v: r => r.no_pr ? String(r.no_pr) : "", val: r => r.no_pr },
      { t: "Balance", num: true, v: r => M(r.balance), val: r => r.balance }];
    return h("div", { class: "gd-page" }, bar, grid(h, ui.gst, { key: "duesrec", cols, rows: rs, rowKey: r => r.loan_id, freeze: 2,
      title: "Dues reconciliation", onRow: r => openLoan(ui, r), rowDt: "its dues",
      total: dd => [{ customer: dd.length + (dd.length === 1 ? " loan" : " loans"), dues: dd.reduce((a, r) => a + r.dues, 0), amount: dd.reduce((a, r) => a + Number(r.amount), 0),
        no_desc: dd.reduce((a, r) => a + r.no_desc, 0), no_pr: dd.reduce((a, r) => a + r.no_pr, 0), balance: dd.reduce((a, r) => a + Number(r.balance), 0), _tot: true }],
      help: "↑ ↓ choose · type to find in the column · Enter (or a second click) = the loan's dues to change dates, Desc, Pr.Name" }));
  }
  page.refresh = () => { const ui = U(); ui.key = ""; };
  return page;
}
