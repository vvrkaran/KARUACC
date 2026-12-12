// Loans: list of the company's loans, and the loan form (party, amounts, dues, payment, branch shares).
// Interest and document charges are deducted at payout; the borrower repays the loan amount in dues.
// All checks are repeated in the database (save_loan); the screen only helps to fill the form.
export function makeLoansPage(env) {
  const { h, sb, state, render, toast, niceError, years } = env;

  // ---------- helpers ----------
  const pad = n => String(n).padStart(2, "0");
  const iso = d => d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate());
  const parse = s => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const todayISO = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  const addMonths = (s, n) => { const [y, m, d] = s.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1));
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); t.setUTCDate(Math.min(d, last)); return iso(t); };
  const isSunday = s => parse(s).getUTCDay() === 0;
  const fmtD = s => (s ? s.split("-").reverse().join("/") : "");
  const rs = n => "₹" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const int = v => { const x = parseInt(String(v || "").replace(/[, ]/g, ""), 10); return isFinite(x) && x > 0 ? x : 0; };
  const canPost = () => state.me && ["admin", "manager", "agent"].includes(state.me.role);
  const canDelete = () => state.me && ["admin", "manager"].includes(state.me.role);
  const PERIOD = { DAILY: "Daily", WEEKLY: "Weekly", MONTHLY: "Monthly" };
  const branchesOf = co => state.companies.filter(c => c.parent_id === co.id && c.company_type === "BRANCH" && c.active)
    .sort((a, b) => (a.order_no - b.order_no) || a.name.localeCompare(b.name));

  // the dues: equal whole-rupee amounts, the last one takes what is left over
  function makeDues(f) {
    const n = int(f.n), amt = int(f.amount);
    if (!n || !amt || !f.first) return [];
    const base = Math.floor(amt / n), out = [];
    let d = f.first;
    for (let i = 0; i < n; i++) {
      if (f.period === "DAILY" && f.skipSun) while (isSunday(d)) d = addDays(d, 1);
      out.push({ date: d, amt: String(i === n - 1 ? amt - base * (n - 1) : base) });
      d = f.period === "DAILY" ? addDays(d, 1) : f.period === "WEEKLY" ? addDays(d, 7) : addMonths(f.first, i + 1);
    }
    return out;
  }
  const firstDueFor = (date, period) => period === "MONTHLY" ? addMonths(date, 1) : addDays(date, period === "WEEKLY" ? 7 : 1);

  // effective yearly rate (IRR): the amount paid out today against the dues received later
  function irr(net, date, dues) {
    if (!net || !dues.length) return null;
    const t0 = parse(date).getTime(), flows = dues.map(d => [(parse(d.date).getTime() - t0) / 864e5 / 365, int(d.amt)]);
    const npv = r => flows.reduce((s, [t, a]) => s + a / Math.pow(1 + r, t), 0) - net;
    let lo = -0.99, hi = 1000;
    if (npv(lo) * npv(hi) > 0) return null;
    for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (npv(mid) > 0) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }

  // whole rupees by percentage; the rupees left over go to the largest fractions so the total is exact
  function split(total, pcts) {
    const sumP = pcts.reduce((s, p) => s + p, 0);
    if (!total || !sumP) return pcts.map(() => 0);
    const exact = pcts.map(p => total * p / sumP), out = exact.map(Math.floor);
    let left = total - out.reduce((s, x) => s + x, 0);
    exact.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0 && pcts[i] > 0) { out[i]++; left--; } });
    return out;
  }

  // ---------- loading ----------
  async function loadStatic(ui) {
    if (ui.staticStarted) return;
    ui.staticStarted = true;
    const co = state.company;
    const [p, l, hd] = await Promise.all([
      sb.from("parties").select("id,name,code,phone,area,line").eq("company_id", co.id).eq("active", true).order("name"),
      sb.from("ledger_accounts").select("id,name,code,kind").eq("active", true).order("name"),
      sb.from("account_heads").select("head_key,ledger_id"),
    ]);
    const er = p.error || l.error || hd.error; if (er) ui.error = niceError(er);
    ui.parties = p.data || [];
    ui.ledgers = l.data || [];
    ui.heads = Object.fromEntries((hd.data || []).map(x => [x.head_key, x.ledger_id]));
    ui.staticDone = true;
    render();
  }
  async function loadList(ui) {
    ui.listStarted = true;
    const { data, error } = await sb.from("loans").select("id,loan_no,loan_date,loan_amount,interest,documents,frequency,n_dues,status,parties(name,code,area)")
      .eq("company_id", state.company.id).is("parent_id", null).order("loan_date", { ascending: false }).order("loan_no", { ascending: false }).limit(500);
    if (error) ui.error = niceError(error);
    ui.rows = data || [];
    render();
  }

  // ---------- list ----------
  function listView(ui) {
    const co = state.company;
    if (!ui.listStarted) loadList(ui);
    const q = (ui.q || "").toLowerCase().split(/\s+/).filter(Boolean);
    const rows = (ui.rows || []).filter(r => { const t = [r.loan_no, r.parties && r.parties.name, r.parties && r.parties.code, r.parties && r.parties.area].join(" ").toLowerCase(); return q.every(w => t.includes(w)); });
    const search = h("input", { placeholder: "Search", value: ui.q || "", "aria-label": "Search loans", oninput: e => { ui.q = e.target.value; render(); } });
    return h("div", {},
      h("h2", {}, "Loans - " + co.code),
      ui.error && h("div", { class: "err" }, ui.error),
      h("div", { class: "row", style: "margin-bottom:12px" },
        h("div", { class: "grow", style: "min-width:200px" }, search),
        canPost() && h("button", { class: "btn", onclick: () => openForm(ui, null) }, "+ New loan")),
      h("div", { class: "card" },
        !ui.rows ? "Loading..." : rows.length === 0 ? h("div", { class: "s" }, ui.rows.length ? "No loan matches the search." : "No loans yet.") :
        rows.map(r => h("button", { class: "item ln-item", onclick: () => openForm(ui, r.id) },
          h("span", { class: "ln-no" }, "#" + r.loan_no),
          h("span", { class: "grow" }, h("span", { class: "t" }, r.parties ? r.parties.name : "?"),
            h("span", { class: "s", style: "display:block" }, fmtD(r.loan_date) + " · " + r.n_dues + " " + PERIOD[r.frequency].toLowerCase() + " dues" + (r.parties && r.parties.area ? " · " + r.parties.area : ""))),
          h("b", { class: "am" }, rs(r.loan_amount))))));
  }

  async function openForm(ui, id) {
    ui.error = "";
    if (!id) { ui.form = blankForm(); ui.mode = "form"; ui.formEl = null; render(); return; }
    ui.mode = "form"; ui.form = null; ui.formEl = null; render();
    const { data, error } = await sb.rpc("get_loan", { p_id: id });
    if (error) { ui.mode = "list"; ui.error = niceError(error); render(); return; }
    ui.form = fromSaved(data); render();
  }
  const blankForm = () => {
    const date = todayISO(), period = "DAILY";
    return { id: null, version: 0, loanNo: null, party: "", date, amount: "", interest: "", documents: "", period, n: "", first: firstDueFor(date, period),
      skipSun: false, dues: [], duesEdited: false, pays: null, shares: null, narration: "" };
  };
  const fromSaved = l => ({ id: l.id, version: l.version, loanNo: l.loan_no, party: l.party_id, date: l.loan_date,
    amount: String(Math.round(l.loan_amount)), interest: String(Math.round(l.interest)), documents: String(Math.round(l.documents)),
    period: l.frequency, n: String(l.n_dues), first: l.first_due, skipSun: false,
    dues: l.dues.map(d => ({ date: d.due_date, amt: String(Math.round(d.amount)) })), duesEdited: false,
    pays: l.payouts.map(p => ({ ledger: p.ledger_id, amt: String(Math.round(p.amount)) })),
    shares: l.shares.length ? l.shares.map(s => ({ co: s.company_id, loanNo: s.loan_no, pct: String(Number(s.pct)), amount: String(Math.round(s.loan_amount)),
      interest: String(Math.round(s.interest)), documents: String(Math.round(s.documents)) })) : null,
    narration: l.narration || "" });

  // ---------- the form (built once, then updated in place so typing is never interrupted) ----------
  function formView(ui) {
    if (ui.formEl) return ui.formEl;
    const co = state.company, f = ui.form, post = canPost();
    const branches = branchesOf(co);
    const cashId = ui.heads.cash;
    const nameOf = id => (ui.ledgers.find(l => l.id === id) || {}).name || "";
    const payItems = [cashId && { id: cashId, name: nameOf(cashId) || "Cash", code: "", sub: "Cash" },
      ...env.picker.ledgerItems(ui.ledgers.filter(l => l.kind === "Bank")).map(b => ({ ...b, sub: "Bank" }))].filter(Boolean);
    if (!f.pays) f.pays = [{ ledger: cashId || "", amt: "" }];
    if (branches.length) {   // every active branch has a row (a branch added later starts empty)
      f.shares = f.shares || [];
      for (const b of branches) if (!f.shares.some(s => s.co === b.id)) f.shares.push({ co: b.id, pct: "", amount: "", interest: "", documents: "" });
    }
    const net = () => int(f.amount) - int(f.interest) - int(f.documents);
    const el = {};
    const msg = h("div");
    const field = (label, input, hint) => h("div", { class: "ln-f" }, h("label", {}, label), input, hint);
    const numInp = (val, on, attrs) => h("input", { inputmode: "numeric", value: val, disabled: !post, oninput: e => { on(e.target.value); }, ...(attrs || {}) });

    // ----- 1. party and date -----
    const partyItems = ui.parties.map(p => ({ id: p.id, name: p.name, code: p.code || "", sub: [p.area, p.line, p.phone].filter(Boolean).join(" · ") }));
    const partyF = env.picker.pickerField({ items: partyItems, value: f.party, placeholder: "Choose the party", title: "Party", disabled: !post, onPick: id => { f.party = id; upd(); } });
    const dateI = h("input", { type: "date", value: f.date, disabled: !post, onchange: e => {
      const old = f.date; f.date = e.target.value;
      if (!f.duesEdited || f.first === firstDueFor(old, f.period)) { f.first = firstDueFor(f.date, f.period); firstI.value = f.first; remake(); }
      upd(); } });
    el.yearMsg = h("div");

    // ----- 2. amounts -----
    const amtI = numInp(f.amount, v => { f.amount = v; remake(); fillShares(); autoPay(); upd(); }, { placeholder: "0" });
    const intI = numInp(f.interest, v => { f.interest = v; fillShares(); autoPay(); upd(); }, { placeholder: "0" });
    const docI = numInp(f.documents, v => { f.documents = v; fillShares(); autoPay(); upd(); }, { placeholder: "0" });
    el.net = h("b", { class: "am ln-big" });
    el.rates = h("div", { class: "s ln-rates" });

    // ----- 3. dues -----
    const segs = {};
    const seg = p => (segs[p] = h("button", { class: "seg", disabled: !post, onclick: () => {
      if (f.period === p) return;
      const wasDefault = f.first === firstDueFor(f.date, f.period);
      f.period = p; if (wasDefault) { f.first = firstDueFor(f.date, p); firstI.value = f.first; }
      remake(); upd(); } }, PERIOD[p]));
    const nI = numInp(f.n, v => { f.n = v; remake(); upd(); }, { placeholder: "e.g. 100", style: "width:120px" });
    const firstI = h("input", { type: "date", value: f.first, disabled: !post, onchange: e => { f.first = e.target.value; remake(); upd(); } });
    const sunI = h("input", { type: "checkbox", checked: f.skipSun, disabled: !post, onchange: e => { f.skipSun = e.target.checked; remake(); upd(); } });
    el.sun = h("label", { class: "chk" }, sunI, "Skip Sundays");
    el.duesSum = h("div", { class: "ln-dsum" });
    el.duesBox = h("div", { class: "ln-dues" });
    el.duesBtn = h("button", { class: "btn sec", style: "height:38px", onclick: () => { ui.showDues = !ui.showDues; drawDues(); } });
    el.remakeBtn = h("button", { class: "btn sec", style: "height:38px", disabled: !post, onclick: () => { f.duesEdited = false; remake(true); upd(); } }, "Make the dues again");
    function remake(force) {
      if (f.duesEdited && !force) { upd(); return; }
      f.dues = makeDues({ n: f.n, amount: f.amount, first: f.first, period: f.period, skipSun: f.skipSun });
      f.duesEdited = false;
      drawDues();
    }
    function drawDues() {
      el.duesBtn.textContent = ui.showDues ? "Hide the dues" : "Show / change the dues";
      if (!ui.showDues) { el.duesBox.replaceChildren(); return; }
      el.duesBox.replaceChildren(h("table", { class: "ln-tbl" },
        h("thead", {}, h("tr", {}, h("th", {}, "No"), h("th", {}, "Due date"), h("th", { class: "r" }, "Amount"))),
        h("tbody", {}, f.dues.map((d, i) => h("tr", {},
          h("td", { class: "s" }, String(i + 1)),
          h("td", {}, h("input", { type: "date", value: d.date, disabled: !post, onchange: e => { d.date = e.target.value; f.duesEdited = true; upd(); } })),
          h("td", {}, h("input", { class: "r", inputmode: "numeric", value: d.amt, disabled: !post, oninput: e => { d.amt = e.target.value; f.duesEdited = true; upd(); } })))))));
    }

    // ----- 4. payment (cash / bank) -----
    el.pays = h("div");
    el.payTot = h("div", { class: "ln-check" });
    function autoPay() {   // one payment line simply follows the amount to pay
      if (f.pays.length === 1) { f.pays[0].amt = net() > 0 ? String(net()) : ""; const i = el.pays.querySelector("input"); if (i) i.value = f.pays[0].amt; }
    }
    function drawPays() {
      el.pays.replaceChildren(...f.pays.map((p, i) => h("div", { class: "row ln-pay" },
        h("div", { class: "grow", style: "min-width:160px" }, env.picker.pickerField({ items: payItems, value: p.ledger, placeholder: "Cash or Bank", title: "Paid from", disabled: !post, onPick: id => { p.ledger = id; upd(); } })),
        h("input", { inputmode: "numeric", class: "r", style: "width:130px", value: p.amt, disabled: !post, "aria-label": "Amount", oninput: e => { p.amt = e.target.value; upd(); } }),
        f.pays.length > 1 && post && h("button", { class: "btn sec sq", "aria-label": "Remove payment line", onclick: () => { f.pays.splice(i, 1); autoPay(); drawPays(); upd(); } }, "×"))),
        post && payItems.length > 1 && h("button", { class: "btn sec", style: "height:38px;margin-top:4px", onclick: () => {
          const used = f.pays.map(p => p.ledger), next = payItems.find(it => !used.includes(it.id));
          const paid = f.pays.reduce((s, p) => s + int(p.amt), 0);
          f.pays.push({ ledger: next ? next.id : "", amt: net() > paid ? String(net() - paid) : "" }); drawPays(); upd(); } }, "+ Split: pay part from another account"));
    }

    // ----- 5. branch shares -----
    el.shares = h("div");
    el.shareTot = h("tr", { class: "ln-tot" });
    function fillShares() {   // amounts follow the percentages (whole rupees); the user may change them afterwards
      if (!f.shares) return;
      const pcts = f.shares.map(s => Number(s.pct) || 0);
      const a = split(int(f.amount), pcts), i = split(int(f.interest), pcts), d = split(int(f.documents), pcts);
      f.shares.forEach((s, k) => { s.amount = pcts[k] ? String(a[k]) : ""; s.interest = pcts[k] ? String(i[k]) : ""; s.documents = pcts[k] ? String(d[k]) : ""; });
      drawShares();
    }
    function drawShares() {
      if (!f.shares) return;
      const nm = id => (state.companies.find(c => c.id === id) || {}).name || "?";
      const cell = (s, k) => h("td", {}, h("input", { inputmode: "numeric", class: "r", value: s[k], disabled: !post, oninput: e => { s[k] = e.target.value; upd(); } }));
      el.shares.replaceChildren(h("div", { class: "ln-scroll" }, h("table", { class: "ln-tbl ln-sh" },
        h("thead", {}, h("tr", {}, h("th", {}, "Branch"), h("th", { class: "r" }, "%"), h("th", { class: "r" }, "Loan"), h("th", { class: "r" }, "Interest"), h("th", { class: "r" }, "Documents"), h("th", { class: "r" }, "Pays"))),
        h("tbody", {}, f.shares.map(s => {
          const pays = h("td", { class: "r am" });
          const tr = h("tr", {}, h("td", {}, nm(s.co), s.loanNo && h("span", { class: "s" }, " #" + s.loanNo)),
            h("td", {}, h("input", { inputmode: "decimal", class: "r", value: s.pct, disabled: !post, "aria-label": "Percentage", oninput: e => { s.pct = e.target.value; fillShares(); upd(); } })),
            cell(s, "amount"), cell(s, "interest"), cell(s, "documents"), pays);
          tr.paysCell = pays; s.tr = tr; return tr;
        }), el.shareTot))));
    }

    // ----- checks and live numbers -----
    let saveBtn;
    function problems() {
      const p = [];
      if (!f.party) p.push("Choose the party.");
      if (!f.date) p.push("Enter the loan date.");
      if (!int(f.amount)) p.push("Enter the loan amount.");
      else if (net() <= 0) p.push("Interest and document charges must be less than the loan amount.");
      if (!f.dues.length) p.push("Enter the number of dues and the first due date.");
      const dsum = f.dues.reduce((s, d) => s + int(d.amt), 0);
      if (f.dues.length && dsum !== int(f.amount)) p.push(`The dues add up to ${rs(dsum)}, but the loan is ${rs(int(f.amount))}.`);
      if (f.dues.some(d => !d.date || !int(d.amt))) p.push("Every due needs a date and an amount.");
      else if (f.dues.some((d, i) => (i && d.date <= f.dues[i - 1].date) || d.date < f.date)) p.push("Due dates must be after the loan date and in order.");
      const paid = f.pays.reduce((s, x) => s + int(x.amt), 0);
      if (f.pays.some(x => !x.ledger || !int(x.amt))) p.push("Every payment line needs Cash or a Bank and an amount.");
      else if (net() > 0 && paid !== net()) p.push(`The payment lines add up to ${rs(paid)}, but the amount to pay is ${rs(net())}.`);
      if (f.shares) {
        const t = k => f.shares.reduce((s, x) => s + (k === "pct" ? Number(x.pct) || 0 : int(x[k])), 0);
        if (Math.round(t("pct") * 100) !== 10000) p.push("The branch percentages must total 100.");
        else if (t("amount") !== int(f.amount) || t("interest") !== int(f.interest) || t("documents") !== int(f.documents)) p.push("The branch amounts do not match the loan totals.");
      }
      const yc = years.check(co, f.date);
      if (yc.msg) p.push(yc.msg);
      return p;
    }
    function upd() {
      const n = net(), amt = int(f.amount);
      el.net.textContent = n > 0 ? rs(n) : "-";
      const r = irr(n, f.date, f.dues);
      el.rates.textContent = amt && n > 0 ? `Interest ${(int(f.interest) / amt * 100).toFixed(1)}% of the loan` + (r != null ? ` · effective rate (IRR) about ${((Math.pow(1 + r, 1 / 12) - 1) * 100).toFixed(1)}% a month` : "") : "";
      Object.entries(segs).forEach(([p, b]) => b.classList.toggle("on", f.period === p));
      el.sun.style.display = f.period === "DAILY" ? "" : "none";
      const dsum = f.dues.reduce((s, d) => s + int(d.amt), 0);
      const amts = [...new Set(f.dues.map(d => int(d.amt)))];
      el.duesSum.replaceChildren(!f.dues.length ? h("span", { class: "s" }, "Enter the number of dues to make them.") :
        h("span", {}, h("b", {}, f.dues.length + " dues"), amts.length === 1 ? " of " + rs(amts[0]) : amts.length === 2 ? ` (${rs(int(f.dues[0].amt))}, last ${rs(int(f.dues[f.dues.length - 1].amt))})` : " (amounts vary)",
          " · " + fmtD(f.dues[0].date) + " to " + fmtD(f.dues[f.dues.length - 1].date),
          dsum !== amt && h("span", { class: "ln-bad" }, ` · total ${rs(dsum)} ≠ loan ${rs(amt)}`),
          f.duesEdited && h("span", { class: "s" }, " · changed by hand")));
      el.remakeBtn.style.display = f.duesEdited && post ? "" : "none";
      const paid = f.pays.reduce((s, x) => s + int(x.amt), 0);
      el.payTot.replaceChildren(f.pays.length > 1 || paid !== n ? h("span", { class: paid === n ? "ln-ok" : "ln-bad" }, `Paid ${rs(paid)} of ${rs(Math.max(n, 0))}` + (paid === n ? " ✓" : ` · difference ${rs(Math.abs(n - paid))}`)) : "");
      if (f.shares) {
        const t = k => f.shares.reduce((s, x) => s + (k === "pct" ? Number(x.pct) || 0 : int(x[k])), 0);
        const ok = (a, b) => h("td", { class: "r am " + (a === b ? "ln-ok" : "ln-bad") }, k(a));
        const k = v => typeof v === "number" ? v.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : v;
        el.shareTot.replaceChildren(h("td", {}, h("b", {}, "Total")), ok(Math.round(t("pct") * 100) / 100, 100), ok(t("amount"), int(f.amount)), ok(t("interest"), int(f.interest)), ok(t("documents"), int(f.documents)),
          h("td", { class: "r am" }, k(t("amount") - t("interest") - t("documents"))));
        f.shares.forEach(s => { if (s.tr) s.tr.paysCell.textContent = k(int(s.amount) - int(s.interest) - int(s.documents)); });
      }
      const yc = years.check(co, f.date);
      el.yearMsg.replaceChildren(yc.msg ? h("div", { class: "err" }, yc.msg) : f.date > todayISO() ? h("div", { class: "warn" }, "The loan date is in the future.") : "");
      const p = problems();
      if (saveBtn) saveBtn.disabled = p.length > 0;
      el.todo.replaceChildren(...(p.length && f.party ? [h("div", { class: "s ln-todo" }, "Still to do: " + p.join(" "))] : []));
    }
    el.todo = h("div");

    // ----- save / delete -----
    async function save() {
      saveBtn.disabled = true; msg.replaceChildren();
      const body = { party_id: f.party, loan_date: f.date, frequency: f.period, n_dues: f.dues.length, first_due: f.dues[0].date,
        loan_amount: int(f.amount), interest: int(f.interest), documents: int(f.documents), narration: f.narration,
        dues: f.dues.map(d => ({ due_date: d.date, amount: int(d.amt) })),
        payouts: f.pays.map(p => ({ ledger_id: p.ledger, amount: int(p.amt) })),
        shares: (f.shares || []).filter(s => Number(s.pct) > 0).map(s => ({ company_id: s.co, pct: Number(s.pct), loan_amount: int(s.amount), interest: int(s.interest), documents: int(s.documents) })) };
      const { data, error } = await sb.rpc("save_loan", { p_company: co.id, p_id: f.id, p_loan: body, p_version: f.version });
      if (error) { msg.replaceChildren(h("div", { class: "err" }, niceError(error))); upd(); return; }
      toast("Loan #" + data.loan_no + " saved");
      ui.mode = "list"; ui.form = null; ui.formEl = null; ui.listStarted = false; ui.rows = null; render();
    }
    async function del() {
      if (!confirm("Delete loan #" + f.loanNo + "? Its accounts entries are removed too.")) return;
      const { error } = await sb.rpc("delete_loan", { p_id: f.id, p_version: f.version });
      if (error) { msg.replaceChildren(h("div", { class: "err" }, niceError(error))); return; }
      toast("Loan #" + f.loanNo + " deleted");
      ui.mode = "list"; ui.form = null; ui.formEl = null; ui.listStarted = false; ui.rows = null; render();
    }
    const back = () => { if (post && ui.dirty && !confirm("Leave without saving?")) return; ui.mode = "list"; ui.form = null; ui.formEl = null; render(); };
    saveBtn = h("button", { class: "btn", onclick: save }, f.id ? "Save changes" : "Save loan");

    const page = h("div", { class: "ln" },
      h("div", { class: "row", style: "margin-bottom:8px" },
        h("button", { class: "btn sec", style: "height:38px", onclick: back }, "‹ Loans"),
        h("h2", { class: "grow", style: "margin:0" }, f.id ? "Loan #" + f.loanNo : "New loan - " + co.code)),
      h("div", { class: "card" },
        h("div", { class: "ln-grid" }, field("Party", partyF), field("Loan date", dateI)),
        el.yearMsg),
      h("div", { class: "card" },
        h("div", { class: "ln-grid3" }, field("Loan amount", amtI), field("Interest (deducted)", intI), field("Document charges (deducted)", docI)),
        h("div", { class: "row ln-netrow" }, h("span", { class: "grow" }, "Amount to pay the party"), el.net),
        el.rates),
      h("div", { class: "card" },
        h("div", { class: "ln-h" }, "Dues (repayment of the loan amount)"),
        h("div", { class: "row" }, seg("DAILY"), seg("WEEKLY"), seg("MONTHLY")),
        h("div", { class: "ln-grid3" }, field("Number of dues", nI), field("First due date", firstI), h("div", { class: "ln-f ln-sunf" }, el.sun)),
        el.duesSum,
        h("div", { class: "row", style: "margin-top:8px" }, el.duesBtn, el.remakeBtn),
        el.duesBox),
      h("div", { class: "card" },
        h("div", { class: "ln-h" }, "Paid from"),
        el.pays, el.payTot),
      f.shares && h("div", { class: "card" },
        h("div", { class: "ln-h" }, "Branch shares"),
        h("div", { class: "s", style: "margin:-4px 0 8px;font-size:13px" }, "Type each branch's %. The amounts are filled in whole rupees; change them if needed. Totals must match the loan. Each branch pays its share from the same accounts."),
        el.shares),
      h("div", { class: "card" },
        field("Narration (optional)", h("input", { value: f.narration, maxlength: 200, disabled: !post, oninput: e => { f.narration = e.target.value; ui.dirty = true; } })),
        msg, el.todo,
        h("div", { class: "row", style: "margin-top:12px;justify-content:flex-end" },
          f.id && canDelete() && h("button", { class: "btn sec", style: "color:#B42318", onclick: del }, "Delete loan"),
          h("span", { class: "grow" }),
          h("button", { class: "btn sec", onclick: back }, "Cancel"),
          post && saveBtn),
        !post && h("div", { class: "s", style: "margin-top:8px" }, "You can view loans but not change them (view-only access).")));

    page.addEventListener("input", () => { ui.dirty = true; });
    page.addEventListener("click", e => { if (e.target.closest(".seg")) ui.dirty = true; });
    ui.dirty = false;
    if (!f.dues.length) remake(true); else drawDues();
    drawPays(); drawShares(); upd();
    ui.formEl = page;
    return page;
  }

  // ---------- the page ----------
  return function loansPage() {
    const ui = (state.ui.loans ||= { mode: "list", rows: null, q: "", error: "" });
    if (ui.coId !== state.company.id) { Object.assign(ui, { coId: state.company.id, mode: "list", rows: null, listStarted: false, staticStarted: false, staticDone: false, form: null, formEl: null, q: "" }); }
    loadStatic(ui);
    if (ui.mode === "form") {
      if (!ui.staticDone || !ui.form) return h("div", {}, h("h2", {}, "Loan"), h("div", { class: "card" }, ui.error ? h("div", { class: "err" }, ui.error) : "Loading..."));
      return formView(ui);
    }
    return listView(ui);
  };
}
