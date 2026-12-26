// DUES LIST MASTER (owner: "a Dues List Master to be collected, which helps the user prior to collections entry; it can be
// customised by adding some old dues too; reschedule the dates if the client opted to postpone (mutually agreed)";
// migration 134, docs/COLLECTED_ON_PLAN.md 1.4 / 1.4a; Entry / Edit > Dues list; admin / manager / agent).
// A WEEK (Mon - Sun by default, ‹ › a week): every due EXPECTED in it that was unpaid before it (its due date or the agreed
// date), the old dues added by hand (they stay until done: "carried") and the dues rescheduled away from it. The state of
// each row: Open / Part / Collected (saved Collections lines collected on in the week) / Phone (a phone receipt) /
// Cheque / Not collected / Rescheduled. A row (Enter, a second click, phone a tap) opens its actions: Cheque collected,
// Not collected, Reschedule (a new expected date: the loan's due dates and NPA do not change), Undo / Take off the list.
// "+ Add old dues" (Alt+A): a loan with overdue dues, tick the dues, the date expected. Nothing is posted to the accounts.
import { nfLoan } from "./display.js";
import { grid } from "./grid.js";
import { dateBox } from "./datebox.js";
import { popup, textHas } from "./popup.js";

export function makeDuesListPage(env) {
  const { h, sb, state, render, niceError, toast } = env;
  const phone = () => window.innerWidth / (window.appZoom || 1) < 761;
  const iso = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const today = () => iso(new Date());
  const addDays = (s, n) => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  const monday = s => { const [y, m, d] = s.split("-").map(Number), w = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; return addDays(s, -w); };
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
  const ST = { OPEN: ["Open", "dl-open"], PART: ["Part paid", "dl-part"], COLLECTED: ["Collected", "dl-done"], PHONE: ["Phone", "dl-done"],
    CHEQUE: ["Cheque", "dl-done"], NOT_COLLECTED: ["Not collected", "dl-nc"], POSTPONED: ["Rescheduled", "dl-pp"] };
  const isOpen = r => r.state === "OPEN" || r.state === "PART";
  // the date it is expected (a due rescheduled AWAY from the week shows on its own date, with "→ new date")
  const shown = r => r.state === "POSTPONED" ? r.due_date : r.expect_on || r.due_date;

  function load(ui, co, force) {
    const to = addDays(ui.from, 6), key = co.id + ":" + ui.from;
    if (!force && ui.key === key && ui.data) return;
    ui.key = key; if (!ui.data || force !== "quiet") ui.data = null; ui.err = "";
    sb.rpc("dues_list", { p_company: co.id, p_from: ui.from, p_to: to }).then(({ data, error }) => {
      if (ui.key !== key) return; ui.data = data || []; if (error) ui.err = niceError(error); if (state.view === "dueslist") render(); });
  }
  const setWeek = (ui, f) => { ui.from = f; ui.data = null; render(); };

  // ---------- one row's actions (standard pop-up) ----------
  let pop = null;
  const closePop = () => { if (pop) { pop.el.remove(); const b = pop.back; pop = null; if (b && b.isConnected) b.focus({ preventScroll: true }); } };
  async function act(ui, co, r, action, args, msg) {
    const { error } = await sb.rpc("dues_list_set", { p_company: co.id, p_loan: r.loan_id, p_due_no: r.due_no, p_action: action,
      p_date: args.date || null, p_cheque_no: args.chq || null, p_bank: args.bank || null, p_note: args.note || null });
    if (error) { if (pop && pop.errEl) pop.errEl.textContent = niceError(error); return false; }
    closePop(); if (toast) toast(msg); load(ui, co, "quiet"); return true;
  }
  function openRow(ui, co, r) {
    closePop();
    const back = document.activeElement, st = ST[r.state] || [r.state, ""];
    let mode = null;   // null = the action buttons; "chq" / "nc" / "pp" = its small form
    const v = { chq: r.cheque_no || "", bank: r.cheque_bank || "", note: "", date: r.expect_on && r.expect_on > shown(r) ? r.expect_on : addDays(shown(r) < ui.from ? ui.from : shown(r), 7) };
    const errEl = h("div", { class: "err-s" });
    const field = (label, el) => h("label", { class: "dl-f" }, h("span", { class: "s" }, label), el);
    const inp = (k, ph, max) => h("input", { value: v[k], placeholder: ph, maxlength: max, oninput: e => { v[k] = e.target.value; },
      onkeydown: e => { if (e.key === "Enter") { e.preventDefault(); go(); } } });
    const go = () => {
      if (mode === "chq") act(ui, co, r, "CHEQUE", v, "Cheque collected: " + r.customer);
      else if (mode === "nc") act(ui, co, r, "NOT_COLLECTED", v, "Not collected: " + r.customer);
      else if (mode === "pp") act(ui, co, r, "POSTPONE", v, "Rescheduled to " + fD(v.date) + ": " + r.customer);
    };
    const btn = (t, k, f, cls) => h("button", { class: "btn" + (cls ? " " + cls : ""), title: "Key " + k, onclick: f }, h("u", {}, t.slice(0, 1)), t.slice(1));
    const body = () => {
      if (!can()) return h("div", { class: "s" }, "You can see this list; your role cannot change it.");
      if (mode) {
        const form = mode === "chq" ? [field("Cheque no", inp("chq", "Cheque number", 30)), field("Bank", inp("bank", "Bank", 60)), field("Note", inp("note", "Note (optional)", 200))]
          : mode === "nc" ? [field("Note", inp("note", "Why (optional)", 200))]
          : [field("New date", dateBox(h, { key: "dl-pp", value: v.date, self: true, onChange: d => { v.date = d; }, onEnter: () => go() })), field("Note", inp("note", "Agreed with the customer (optional)", 200))];
        return h("div", { class: "dl-form" }, form, errEl, h("div", { class: "cs-btns" }, h("button", { class: "btn sec", onclick: () => { mode = null; draw(); } }, "Back"),
          h("button", { class: "btn", onclick: go }, mode === "chq" ? "Save cheque" : mode === "nc" ? "Mark not collected" : "Reschedule")));
      }
      const b = [];
      if (isOpen(r)) b.push(btn("Cheque collected", "C", () => { mode = "chq"; draw(); }), btn("Not collected", "N", () => { mode = "nc"; draw(); }, "sec"));
      if (isOpen(r) || r.state === "POSTPONED") b.push(btn("Reschedule", "R", () => { mode = "pp"; draw(); }, "sec"));
      if (r.state === "CHEQUE" || r.state === "NOT_COLLECTED") b.push(btn("Undo " + st[0].toLowerCase(), "U", () => act(ui, co, r, "UNDO", {}, "Undone: " + r.customer), "sec"));
      else if (r.added || r.expect_on) b.push(btn(r.added ? "Take off the list" : "Undo reschedule", "U", () => act(ui, co, r, "UNDO", {}, (r.added ? "Taken off: " : "Reschedule undone: ") + r.customer), "sec"));
      if (!b.length) return h("div", { class: "s" }, r.state === "PHONE" ? "A phone receipt of this loan is in this week: nothing to do." : "Collected in this week: nothing to do.");
      return h("div", {}, h("div", { class: "cs-btns dl-acts" }, b), errEl);
    };
    const note = [r.carried && "Carried from " + fD(shown(r)) + " (not done yet).", r.expect_on && r.expect_on !== r.due_date && "Due date " + fD(r.due_date) + "; expected " + fD(r.expect_on) + " (agreed).",
      r.cheque_no && "Cheque " + r.cheque_no + (r.cheque_bank ? " · " + r.cheque_bank : ""), r.note && "Note: " + r.note, r.by_name && "Last change by " + r.by_name].filter(Boolean).join(" ");
    const draw = () => {
      const el = popup(h, { title: "Due " + r.due_no + "/" + (r.n_dues || "?") + " · " + r.customer,
        sub: "Loan of " + fD(r.loan_date) + " · " + M(r.loan_amount) + " · " + rep6(r).split(" ")[1] + (r.line_name ? " · " + r.line_name : "") + (r.phone ? " · " + r.phone : ""),
        // the key figures in the standard chip line (popup.js draws o.chips only without a body)
        body: h("div", {}, h("div", { class: "cp-chips" }, [["Expected", fD(shown(r)) + " " + dayName(shown(r))], ["To pay", M(r.to_pay)], ["State", st[0], r.state === "NOT_COLLECTED" ? "neg" : null],
            r.paid_week > 0 && ["Received this week", M(r.paid_week)]].filter(Boolean).map(([l, x, c]) => h("span", { class: c || null }, l + " ", h("b", {}, x)))),
          body(), note && h("div", { class: "s dl-pnote" }, note)), onClose: closePop });
      if (pop) pop.el.replaceWith(el);
      pop = { el, back, errEl };
      if (!el.isConnected) document.body.append(el);
      el.addEventListener("keydown", e => { if (mode || e.ctrlKey || e.altKey || e.metaKey || !can()) return;
        const k = e.key.toLowerCase(), hit = [...el.querySelectorAll(".dl-acts button")].find(x => x.textContent.toLowerCase().startsWith(k === "u" ? "undo" : k) || (k === "u" && /^take/i.test(x.textContent)));
        if (hit && "cnru".includes(k)) { e.preventDefault(); hit.click(); } });
      setTimeout(() => { const f = el.querySelector(".dl-form input, .dl-acts button, .cp-hd button"); if (f) f.focus(); }, 20);
    };
    draw();
  }

  // ---------- + Add old dues: a loan with overdue dues, tick its dues, the date expected ----------
  async function addOld(ui, co) {
    closePop();
    const back = document.activeElement, before = addDays(ui.from, -1);
    const s = { q: "", list: null, loan: null, dues: null, pick: new Set(), date: today() >= ui.from && today() <= addDays(ui.from, 6) ? today() : ui.from, cur: 0 };
    const errEl = h("div", { class: "err-s" });
    const draw = () => {
      let body;
      if (!s.list) body = h("div", { class: "s" }, "Loading the loans with overdue dues…");
      else if (!s.loan) {
        const found = s.list.filter(x => textHas(x.customer + " " + (x.line_name || "") + " " + (x.area || ""), s.q)).slice(0, 60);
        s.cur = Math.min(s.cur, Math.max(found.length - 1, 0));
        const q = h("input", { class: "dl-q", value: s.q, placeholder: "🔍 Customer, line or area", oninput: e => { s.q = e.target.value; s.cur = 0; draw(); },
          onkeydown: e => { if (e.key === "ArrowDown") { e.preventDefault(); s.cur = Math.min(s.cur + 1, found.length - 1); draw(); }
            else if (e.key === "ArrowUp") { e.preventDefault(); s.cur = Math.max(s.cur - 1, 0); draw(); }
            else if (e.key === "Enter" && found[s.cur]) { e.preventDefault(); pickLoan(found[s.cur]); } } });
        body = h("div", {}, q, h("table", { class: "cp-t dl-pick" }, h("thead", {}, h("tr", {}, h("th", {}, "Customer"), h("th", {}, "Line"), h("th", {}, "Loan"), h("th", { class: "n" }, "Overdue"), h("th", { class: "n" }, "Dues"))),
          h("tbody", {}, found.map((x, i) => h("tr", { class: (i === s.cur ? "today " : "") + "dl-click", onclick: () => pickLoan(x) },
            h("td", {}, x.customer, x.npa ? h("small", { class: "neg" }, " NPA") : null), h("td", {}, x.line_name || ""), h("td", {}, rep6(x)), h("td", { class: "n" }, M(x.overdue)), h("td", { class: "n" }, String(x.dues || "")))))),
          !found.length && h("div", { class: "s" }, "No loan with overdue dues found."));
        setTimeout(() => { const x = document.querySelector(".dl-q"); if (x && document.activeElement !== x) { x.focus(); x.setSelectionRange(x.value.length, x.value.length); } }, 0);
      } else if (!s.dues) body = h("div", { class: "s" }, "Loading the dues…");
      else {
        const L = s.loan, tot = s.dues.filter(d => s.pick.has(d.due_no)).reduce((a, d) => a + Number(d.to_pay), 0);
        body = h("div", {}, h("div", { class: "s" }, h("button", { class: "mini back-btn", onclick: () => { s.loan = null; s.dues = null; draw(); } }, "‹ Another loan"), " " + L.customer + " · Loan of " + fD(L.loan_date)),
          h("table", { class: "cp-t" }, h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", { class: "n" }, "Due"), h("th", {}, "Date"), h("th", { class: "n" }, "To pay"), h("th", {}, "On the list"))),
            h("tbody", {}, s.dues.map(d => h("tr", { class: d.marked && d.status === "OPEN" && d.expect_on ? "done" : "" },
              h("td", {}, h("input", { type: "checkbox", checked: s.pick.has(d.due_no), onchange: e => { if (e.target.checked) s.pick.add(d.due_no); else s.pick.delete(d.due_no); draw(); } })),
              h("td", { class: "n" }, String(d.due_no)), h("td", {}, fDs(d.due_date)), h("td", { class: "n" }, M(d.to_pay)),
              h("td", { class: "s" }, d.marked ? (d.status !== "OPEN" ? ST[d.status][0] : d.expect_on ? "expected " + fDs(d.expect_on) : "") : ""))))),
          h("div", { class: "dl-form" }, h("label", { class: "dl-f" }, h("span", { class: "s" }, "Expected on"), dateBox(h, { key: "dl-add", value: s.date, self: true, onChange: v => { s.date = v; } }))),
          errEl, h("div", { class: "cs-btns" }, h("button", { class: "btn", disabled: !s.pick.size, onclick: save }, "Add " + s.pick.size + (s.pick.size === 1 ? " due" : " dues") + (tot ? " · " + M(tot) : ""))));
      }
      const el = popup(h, { title: "Add old dues · " + (s.loan ? s.loan.customer : "overdue before " + fD(ui.from)), wide: true,
        sub: s.loan ? "Tick the dues to collect; they stay on the list until collected, not collected or taken off." : "Live loans with dues unpaid before this week (NPA loans too).",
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
    // live overdue loans (the collection list as on the day before the week) and the NPA loans
    const [a, b] = await Promise.all([sb.rpc("rpt_loan_due_list", { p_company: co.id, p_ason: before, p_from: null, p_to: before }), sb.rpc("rpt_loan_npa", { p_company: co.id, p_ason: before })]);
    if (a.error || b.error) { s.list = []; errEl.textContent = niceError(a.error || b.error); draw(); return; }
    const live = (a.data || []).map(x => ({ ...x, overdue: x.amount }));
    const npaIds = new Set((b.data || []).filter(x => x.npa).map(x => x.loan_id));
    let npa = [];
    if (npaIds.size) { const r = await sb.rpc("rpt_loan_status", { p_company: co.id, p_ason: before });
      npa = (r.data || []).filter(x => npaIds.has(x.loan_id)).map(x => ({ loan_id: x.loan_id, customer: x.customer, line_name: x.line_name, area: "", loan_date: x.loan_date,
        frequency: x.frequency, every_days: x.every_days, overdue: x.pending, dues: x.pending_dues, npa: true })); }
    s.list = [...live, ...npa].sort((x, y) => String(x.customer).localeCompare(String(y.customer)));
    if (cur) draw();
  }

  // ---------- the list ----------
  function page() {
    const co = state.company, ui = U();
    if (!co) return h("div", { class: "card" }, "Choose a company first.");
    load(ui, co);
    const to = addDays(ui.from, 6), all = ui.data || [];
    const lines = [...new Set(all.map(r => r.line_name || "(no line)"))].sort();
    const rs = all.filter(r => (!ui.line || (r.line_name || "(no line)") === ui.line) && (ui.show === "all" || (ui.show === "open" ? isOpen(r) : !isOpen(r))));
    const open = all.filter(isOpen), done = all.length - open.length;
    const bar = h("div", { class: "card gd-fb dr-bar dl-bar" },
      h("h2", {}, "Dues list"),
      h("button", { class: "mini", title: "Week before", onclick: () => setWeek(ui, addDays(ui.from, -7)) }, "‹"),
      dateBox(h, { key: "dl-from", value: ui.from, onChange: v => setWeek(ui, v) }),
      h("span", { class: "s" }, "– " + fDs(to)),
      h("button", { class: "mini", title: "Week after", onclick: () => setWeek(ui, addDays(ui.from, 7)) }, "›"),
      monday(today()) !== ui.from && h("button", { class: "mini", onclick: () => setWeek(ui, monday(today())) }, "This week"),
      h("label", { class: "s" }, "Line"), h("select", { onchange: e => { ui.line = e.target.value; render(); } }, h("option", { value: "" }, "All lines"), lines.map(l => h("option", { value: l, selected: ui.line === l }, l))),
      h("label", { class: "s" }, "Show"), h("span", { class: "seg-g" }, [["all", "All"], ["open", "To collect"], ["done", "Done"]].map(([k, t]) =>
        h("button", { class: "seg" + (ui.show === k ? " on" : ""), onclick: () => { ui.show = k; render(); } }, t))),
      h("label", { class: "s" }, "Format"), h("span", { class: "seg-g" }, [["full", "Full"], ["short", "Short"]].map(([k, t]) =>
        h("button", { class: "seg" + (fmt() === k ? " on" : ""), onclick: () => { setFmt(k); render(); } }, t))),
      h("span", { class: "grow" }),
      ui.data && h("span", { class: "s dl-sum" }, open.length + " to collect · " + M(open.reduce((a, r) => a + Number(r.to_pay), 0)) + " · " + done + " done"),
      can() && h("button", { class: "btn sec", title: "Alt+A", onclick: () => addOld(ui, co) }, "+ Add old dues"));
    if (ui.err) return h("div", { class: "gd-page" }, bar, h("div", { class: "err" }, ui.err));
    if (!ui.data) return h("div", { class: "gd-page" }, bar, h("div", { class: "card s" }, "Loading…"));
    if (!rs.length) return h("div", { class: "gd-page" }, bar, h("div", { class: "card s" }, all.length ? "Nothing to show with this choice." : "No dues expected in this week."));
    const pill = r => { const s = ST[r.state] || [r.state, ""]; return h("span", { class: "dl-st " + s[1] }, s[0]); };
    const exp = r => h("span", {}, fDs(shown(r)) + " " + dayName(shown(r)),
      r.carried ? h("small", { class: "dl-tag" }, " carried") : r.state === "POSTPONED" ? h("small", { class: "dl-tag" }, " → " + fDs(r.expect_on)) : r.added ? h("small", { class: "dl-tag" }, " added") : r.expect_on ? h("small", { class: "dl-tag" }, " agreed") : null);
    if (phone()) return h("div", {}, bar, rs.map(r => h("button", { class: "card dr-card", onclick: () => openRow(ui, co, r) },
      h("div", { class: "row" }, h("b", {}, r.customer), h("span", { class: "grow" }), pill(r)),
      h("div", { class: "s" }, exp(r), " · due " + r.due_no + "/" + (r.n_dues || "?") + " · " + M(r.to_pay)),
      h("div", { class: "s" }, "Loan " + M(r.loan_amount) + " of " + fDs(r.loan_date) + " · Bal " + M(r.balance) + (fmt() === "full" && N(r.overdue) > 0 ? " · Overdue " + M(r.overdue) : "")),
      (r.descr || r.pr_name) && h("div", { class: "s" }, [r.descr, r.pr_name].filter(Boolean).join(" · ")))));
    // FORMAT (owner): Full = Expected, Customer, Loan amt, Loan date, Due, Overdue, Closing, Balance, Desc, Pr.Name, To pay;
    // Short = Expected, Customer, Loan amt, Loan date, Balance, Desc, Pr.Name, To pay; both end with the State (the
    // actions go by it); overdue / balance are as before the week (migration 136)
    const full = fmt() === "full", typ = r => r.frequency === "MONTHLY" ? "MLY" : (r.every_days || 1) + "D";
    const cols = [{ t: "#", v: (r, n) => n === "" ? "" : String(n), k: false },
      { t: "Expected", v: r => r._tot ? "" : exp(r), val: r => shown(r) }, { t: "Customer", v: r => r.customer, cls: "nm" },
      { t: "Loan amt", num: true, v: r => r._tot ? "" : M(r.loan_amount), val: r => r.loan_amount },
      { t: "Loan date", v: r => r._tot ? "" : h("span", { title: "Loan of " + fD(r.loan_date) }, fDs(r.loan_date), h("small", { class: "dl-tag" }, " " + typ(r))), val: r => r.loan_date },
      full && { t: "Due", v: r => r._tot ? "" : r.due_no + "/" + (r.n_dues || "?") + " · " + fDs(r.due_date) },
      full && { t: "Overdue", num: true, v: r => r._tot ? M(r.overdue) : N(r.overdue) > 0 ? h("span", { class: "neg" }, M(r.overdue)) : "", val: r => r.overdue },
      full && { t: "Closing", v: r => r._tot ? "" : fDs(r.last_due), val: r => r.last_due },
      { t: "Balance", num: true, v: r => M(r.balance), val: r => r.balance },
      { t: "Desc", v: r => r._tot ? "" : r.descr || "" }, { t: "Pr.Name", v: r => r._tot ? "" : r.pr_name || "" },
      { t: "To pay", num: true, v: r => M(r.to_pay), val: r => r.to_pay }, { t: "State", v: r => r._tot ? "" : pill(r), val: r => (ST[r.state] || [r.state])[0] }].filter(Boolean);
    return h("div", { class: "gd-page" }, bar, grid(h, ui.gst, { cols, rows: rs, rowKey: r => r.loan_id + ":" + r.due_no, freeze: 3, key: "dueslist-" + fmt(),
      title: "Dues " + fDs(ui.from) + " – " + fDs(to), onRow: r => openRow(ui, co, r), rowDt: "its actions",
      // a loan with several dues on the list counts its overdue / balance once in the total
      total: dd => { const once = new Map(dd.map(r => [r.loan_id, r]));
        return [{ customer: dd.length + (dd.length === 1 ? " due" : " dues"), to_pay: dd.reduce((a, r) => a + Number(r.to_pay), 0),
          overdue: [...once.values()].reduce((a, r) => a + N(r.overdue), 0), balance: [...once.values()].reduce((a, r) => a + N(r.balance), 0), _tot: true }]; },
      help: "↑ ↓ choose · Enter (or a second click) = Cheque collected (C) / Not collected (N) / Reschedule (R) / Undo (U) · Alt+A add old dues" }));
  }
  page.refresh = () => { const ui = U(); ui.key = ""; };
  // Alt+A = + Add old dues (only while this screen shows and no pop-up is open)
  document.addEventListener("keydown", e => { if (state.view !== "dueslist" || !can() || document.querySelector(".modal")) return;
    if (e.altKey && !e.ctrlKey && (e.code === "KeyA" || (e.key || "").toLowerCase() === "a")) { e.preventDefault(); const co = state.company; if (co) addOld(U(), co); } });
  return page;
}
