import { gate } from "./leave.js";   // Post says why it cannot post
// Bank statement import (migration 022). The statement file (CSV / Excel / PDF, also credit card statements) is read HERE in the browser;
// only the chosen lines go to the database, as bank vouchers (one voucher per date per bank, through save_voucher).
// Steps: 1 choose the bank book and the file -> 2 tell which column is which (saved per bank, asked once)
//        -> 3 review: every line gets a head (rules suggest one), lines already in the books are left out -> post -> proof.
// Rules ("narration contains X -> head") are shared by all companies; the longest matching word wins.
import { readStatementFile, parseDate, parseAmt, text, findHeader, guess, pdfGuess, buildLines, COLS, mapCard } from "./stmtread.js";
import { nf } from "./display.js";   // figures: Settings > Figures

export function makeBankImportPage(env) {
  const { h, sb, state, render, toast, niceError, picker } = env;

  const r2 = x => Math.round(x * 100) / 100;
  const fmt = n => nf(Number(n || 0), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtD = iso => (iso ? iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) : "");
  const phone = () => window.innerWidth / (window.appZoom || 1) < 760;
  const canPost = () => state.me && ["admin", "manager", "agent"].includes(state.me.role);

  const readFile = (file, ui) => readStatementFile(file, t => { ui.busy = t; render(); });


  // ---------- rules ----------
  function ruleFor(ui, l) {
    const n = l.nar.toUpperCase() + " " + l.ref.toUpperCase();
    let best = null;
    for (const r of ui.rules) {
      if (r.direction && r.direction !== l.dir) continue;
      if (!n.includes(r.pattern)) continue;
      if (!best || r.pattern.length > best.pattern.length || (r.pattern.length === best.pattern.length && r.direction && !best.direction)) best = r;
    }
    return best;
  }
  function applyRules(ui) {
    for (const l of ui.lines) {
      if (l.src === "hand") continue;
      const r = ruleFor(ui, l);
      l.head = r ? r.ledger_id : ""; l.src = r ? "rule" : "";
      if (l.status === "new") l.on = !!l.head;
    }
  }
  const STOP = new Set(["NEFT", "RTGS", "IMPS", "UPI", "TO", "BY", "FROM", "TRANSFER", "TRF", "PAYMENT", "CHQ", "CHEQUE", "INB", "MOB", "ACH", "THE", "AND", "FOR", "PVT", "LTD", "BANK", "CR", "DR", "REF", "NO"]);
  const keyword = nar => (nar.toUpperCase().match(/[A-Z][A-Z&.]{2,}/g) || []).filter(w => !STOP.has(w)).sort((a, b) => b.length - a.length)[0] || "";
  async function saveRule(ui, l) {
    const head = ui.ledgers.find(x => x.id === l.head); if (!head) return;
    const w = prompt(`Always use "${head.name}" for money ${l.dir === "IN" ? "IN" : "OUT"} when the narration contains:`, keyword(l.nar));
    if (w == null) return;
    const { error } = await sb.rpc("bank_save_rule", { p_pattern: w, p_direction: l.dir, p_ledger: l.head });
    if (error) { toast(niceError(error)); return; }
    await loadRules(ui); applyRules(ui);
    toast(`Rule saved: "${w.trim().toUpperCase()}" → ${head.name}`); render();
  }
  async function loadRules(ui) {
    const { data, error } = await sb.from("bank_rules").select("id,pattern,direction,ledger_id").order("pattern");
    if (error) ui.error = niceError(error);
    ui.rules = (data || []).map(r => ({ ...r, pattern: r.pattern.toUpperCase() }));
  }

  // ---------- loading ----------
  function loadStatic(ui) {
    if (ui.started) return; ui.started = true;
    Promise.all([sb.from("ledger_accounts").select("id,name,code,kind,nature,account_groups(name)").eq("active", true).order("name"),
                 sb.from("bank_formats").select("ledger_id,settings"), loadRules(ui)]).then(([l, f]) => {
      const er = l.error || f.error; if (er) ui.error = niceError(er);
      ui.ledgers = l.data || []; ui.formats = Object.fromEntries((f.data || []).map(x => [x.ledger_id, x.settings]));
      if (!ui.bank) { const b = ui.ledgers.filter(x => x.kind === "Bank"); if (b.length === 1) ui.bank = b[0].id; }
      ui.ready = true; render();
    });
  }
  async function onFile(ui, file) {
    if (!file) return;
    ui.error = ""; ui.busy = "Reading " + file.name + "…"; render();
    try {
      const rows = await readFile(file, ui);     // empty rows kept, so row numbers match the file
      if (!rows.some(r => r.some(c => text(c) !== "" || c instanceof Date))) throw new Error("The file is empty.");
      Object.assign(ui, { fileName: file.name, rows, lines: null, result: null, proof: null, ocr: !!rows.ocr });
      const saved = ui.formats[ui.bank];
      const hr = saved && saved.header ? rows.findIndex(r => r.map(text).join("|").toUpperCase() === saved.header) : -1;
      if (saved && hr >= 0) { ui.hr = hr; ui.map = { ...saved.map }; ui.usedSaved = true; ui.busy = ""; await toReview(ui); return; }
      ui.hr = findHeader(rows); ui.map = guess(rows, ui.hr); ui.usedSaved = false; ui.step = "map";
      if (rows.pdf) pdfGuess(rows, ui.hr, ui.map);
    } catch (e) { ui.error = e.message || String(e); }
    ui.busy = ""; render();
  }
  async function toReview(ui) {
    ui.lines = buildLines(ui.rows, ui.hr, ui.map);
    if (!ui.lines.length) { ui.error = "No statement lines with a date and an amount were found. Check the columns."; ui.step = "map"; render(); return; }
    ui.step = "review"; ui.filter = "all"; ui.busy = "Checking which lines are already in the books…"; render();
    await check(ui);
    ui.busy = ""; render();
  }
  async function check(ui) {
    const { data, error } = await sb.rpc("bank_import_check", { p_company: state.company.id, p_ledger: ui.bank,
      p_lines: ui.lines.map(l => ({ i: l.i, date: l.date, direction: l.dir, amount: l.amt, fingerprint: l.fp })) });
    if (error) { ui.error = niceError(error); return; }
    for (const s of data || []) { const l = ui.lines[s.i]; if (l) l.status = s.status; }
    for (const l of ui.lines) if (l.status !== "new") l.on = false;
    applyRules(ui);
  }
  async function useLayout(ui) {
    const m = ui.map;
    if (m.date < 0 || (m.amt < 0 && (m.out < 0 || m.in < 0))) { ui.error = "Choose the Date column, and either Withdrawal + Deposit or one Amount column."; render(); return; }
    ui.error = "";
    const settings = { header: (ui.rows[ui.hr] || []).map(text).join("|").toUpperCase(), map: m };
    const { error } = await sb.rpc("bank_save_format", { p_ledger: ui.bank, p_settings: settings });
    if (error) { ui.error = niceError(error); render(); return; }
    ui.formats[ui.bank] = settings;
    await toReview(ui);
  }
  async function post(ui) {
    const go = ui.lines.filter(l => l.on && l.head && l.status === "new");
    if (!go.length) return;
    const days = new Set(go.map(l => l.date)).size, bank = ui.ledgers.find(x => x.id === ui.bank);
    if (!confirm(`Post ${go.length} line(s) on ${days} date(s) to the ${bank ? bank.name : "bank"} book?`)) return;
    ui.busy = "Posting…"; ui.error = ""; render();
    const { data, error } = await sb.rpc("bank_import_post", { p_company: state.company.id, p_ledger: ui.bank,
      p_lines: go.map(l => ({ date: l.date, direction: l.dir, ledger_id: l.head, amount: l.amt, fingerprint: l.fp,
        narration: [l.nar, l.ref && !l.nar.includes(l.ref) ? "Ref " + l.ref : ""].filter(Boolean).join(" · ") })) });
    if (error) { ui.busy = ""; ui.error = "Nothing was posted. " + niceError(error); render(); return; }
    ui.result = data;
    await check(ui);
    await proof(ui);
    ui.busy = ""; render();
  }
  async function proof(ui) {
    const withBal = ui.lines.filter(l => l.bal != null);
    if (!withBal.length) { ui.proof = null; return; }
    const last = withBal[withBal.length - 1];
    const { data, error } = await sb.rpc("bank_book_balance", { p_company: state.company.id, p_ledger: ui.bank, p_date: last.date });
    if (error) { ui.proof = null; return; }
    ui.proof = { date: last.date, statement: r2(last.bal), book: r2(Number(data)) };
  }

  // ---------- screen ----------
  const STATUS = {
    rule: ["Suggested", "bi-st ok"], hand: ["Chosen", "bi-st ok"], none: ["Needs a head", "bi-st warn"],
    in_books: ["Already in books", "bi-st off"], imported: ["Imported before", "bi-st off"], transfer: ["Transfer", "bi-st tr"] };
  const statusOf = (ui, l) => {
    if (l.status === "in_books" || l.status === "imported") return l.status;
    if (!l.head) return "none";
    const hd = ui.ledgers.find(x => x.id === l.head);
    return hd && hd.kind === "Bank" ? "transfer" : l.src || "none";
  };

  function stepFile(ui) {
    const banks = ui.ledgers.filter(x => x.kind === "Bank");
    if (!banks.length) return h("div", { class: "card" }, "There is no bank book yet. Choose the groups that hold your bank accounts in Settings > Cash / Bank book > Bank book groups.");
    const bankFld = picker.pickerField({ items: picker.ledgerItems(banks, null, ui.ledgers, true), value: ui.bank, placeholder: "Choose the bank book", title: "Bank book",
      onPick: id => { ui.bank = id; ui.lines = null; ui.step = "file"; render(); } });
    const fileIn = h("input", { type: "file", accept: ".csv,.xls,.xlsx,.txt,.tsv,.pdf", style: "display:none",
      onchange: e => onFile(ui, e.target.files[0]) });
    return h("div", { class: "card" },
      h("div", { class: "bi-row" }, h("label", { class: "bi-lbl" }, "Bank book"), bankFld),
      h("div", { class: "bi-row" }, h("label", { class: "bi-lbl" }, "Statement"),
        fileIn, h("button", { class: "btn", disabled: !ui.bank || !!ui.busy, onclick: () => fileIn.click() }, ui.fileName ? "Choose another file" : "Choose the file"),
        ui.fileName && h("span", { class: "s" }, ui.fileName)),
      h("div", { class: "s", style: "margin-top:6px" }, "Excel, CSV or PDF statement from net banking (credit card statements too: keep the card as an account in a Bank book group). The file stays on this device; only the lines you post are saved."));
  }

  const stepMap = ui => mapCard({ h, render }, ui, () => useLayout(ui));

  function stepReview(ui) {
    const heads = picker.ledgerItems(ui.ledgers, ui.bank);
    const counts = { all: ui.lines.length, need: 0, sugg: 0, books: 0 };
    for (const l of ui.lines) { const s = statusOf(ui, l); if (s === "none") counts.need++; else if (s === "in_books" || s === "imported") counts.books++; else counts.sugg++; }
    const keep = l => { const s = statusOf(ui, l); return ui.filter === "all" || (ui.filter === "need" && s === "none") ||
      (ui.filter === "sugg" && !["none", "in_books", "imported"].includes(s)) || (ui.filter === "books" && (s === "in_books" || s === "imported")); };
    const go = ui.lines.filter(l => l.on && l.head && l.status === "new");
    const tin = r2(go.filter(l => l.dir === "IN").reduce((a, l) => a + l.amt, 0)), tout = r2(go.filter(l => l.dir === "OUT").reduce((a, l) => a + l.amt, 0));
    const chip = (k, label) => h("button", { class: "bi-chip" + (ui.filter === k ? " on" : ""), onclick: () => { ui.filter = k; render(); } }, label + " " + counts[k]);
    const first = ui.lines[0].date, last = ui.lines[ui.lines.length - 1].date;
    const allIn = r2(ui.lines.filter(l => l.dir === "IN").reduce((a, l) => a + l.amt, 0)), allOut = r2(ui.lines.filter(l => l.dir === "OUT").reduce((a, l) => a + l.amt, 0));

    const lineEl = l => {
      const s = statusOf(ui, l), [sl, sc] = STATUS[s], done = l.status !== "new";
      const cb = h("input", { type: "checkbox", checked: l.on, disabled: done || !l.head, "aria-label": "Post this line",
        onchange: e => { l.on = e.target.checked; render(); } });
      const pk = done ? h("span", { class: "s" }, "—") : picker.pickerField({ items: heads, value: l.head, placeholder: "Choose the head", title: "Head for: " + (l.nar || fmt(l.amt)),
        onPick: id => { l.head = id; l.src = id ? "hand" : ""; l.on = !!id; render(); }, clearLabel: "No head" });
      const rl = !done && l.head ? ruleFor(ui, l) : null;
      const always = !done && l.head && l.src === "hand" && !(rl && rl.ledger_id === l.head) && h("button", { class: "linkbtn", onclick: () => saveRule(ui, l) }, "Always?");
      const amtIn = l.dir === "IN" ? fmt(l.amt) : "", amtOut = l.dir === "OUT" ? fmt(l.amt) : "";
      const nar = h("div", { class: "bi-nar" }, l.nar || "—", l.ref && h("span", { class: "s" }, " · Ref " + l.ref));
      if (phone()) return h("div", { class: "bi-card" + (done ? " done" : "") },
        h("div", { class: "row" }, cb, h("b", {}, fmtD(l.date)), h("span", { class: sc }, sl), h("span", { class: "grow" }),
          h("b", { class: "am " + (l.dir === "IN" ? "dr" : "cr") }, (l.dir === "IN" ? "In " : "Out ") + fmt(l.amt))),
        nar, h("div", { class: "row bi-pk" }, pk, always));
      return h("tr", { class: done ? "done" : "" }, h("td", {}, cb), h("td", { class: "nw" }, fmtD(l.date)), h("td", {}, nar),
        h("td", { class: "am dr" }, amtIn), h("td", { class: "am cr" }, amtOut), h("td", {}, h("div", { class: "bi-pk" }, pk, always)), h("td", {}, h("span", { class: sc }, sl)));
    };
    const shown = ui.lines.filter(keep);
    const list = phone() ? h("div", {}, shown.map(lineEl))
      : h("table", { class: "bi-tbl" }, h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "Date"), h("th", {}, "Narration"), h("th", { class: "am" }, "In"),
          h("th", { class: "am" }, "Out"), h("th", {}, "Head"), h("th", {}, "Status"))), h("tbody", {}, shown.map(lineEl)));
    const pr = ui.proof, diff = pr ? r2(pr.book - pr.statement) : 0;
    return [
      h("div", { class: "card" },
        h("div", { class: "row" }, h("b", {}, ui.fileName), h("span", { class: "s" }, fmtD(first) + " to " + fmtD(last) + " · " + ui.lines.length + " lines"),
          ui.usedSaved && h("span", { class: "s" }, "· saved layout"), h("button", { class: "linkbtn", onclick: () => { ui.step = "map"; render(); } }, "Change columns")),
        h("div", { class: "s" }, "Statement total: In " + fmt(allIn) + " · Out " + fmt(allOut)),
        ui.ocr && h("div", { class: "err" }, "This PDF is a picture, so it was read by OCR. Check the dates and amounts against the PDF before posting."),
        h("div", { class: "row bi-chips" }, chip("all", "All"), chip("need", "Needs a head"), chip("sugg", "Ready"), chip("books", "Already in books"))),
      ui.result && h("div", { class: "ok" }, `Posted ${ui.result.lines} line(s) in ${ui.result.days} bank voucher(s).`),
      pr && h("div", { class: diff ? "err" : "ok" }, `Balance on ${fmtD(pr.date)}: statement ${fmt(pr.statement)}, books ${fmt(pr.book)}` +
        (diff ? ` — difference ${fmt(Math.abs(diff))}. Lines left out or typed differently can cause this.` : " — they agree.")),
      h("div", { class: "card bi-list" }, shown.length ? list : h("div", { class: "s" }, "No lines here.")),
      h("div", { class: "card bi-foot" },
        h("span", { class: "s" }, go.length + " line(s) ready · In " + fmt(tin) + " · Out " + fmt(tout)),
        state.company.company_type === "COMMON" && h("span", { class: "s" }, " · ⑂ each line is split to the branches like the last line with its A/C head"),
        h("span", { class: "grow" }),
        canPost() ? (b => (gate(b, () => go.length ? [] : [{ t: "No line is ticked to post: tick the lines (a line needs its A/C head first)" }], { busy: !!ui.busy }), b))(h("button", { class: "btn", onclick: () => post(ui) }, "Post " + go.length + " line(s)"))
          : h("button", { class: "btn", disabled: true, title: "Your role can only view" }, "Post " + go.length + " line(s)")),
    ];
  }

  function rulesCard(ui) {
    const nm = id => { const l = ui.ledgers.find(x => x.id === id); return l ? l.name : "?"; };
    return h("div", { class: "card" },
      h("button", { class: "linkbtn", onclick: () => { ui.showRules = !ui.showRules; render(); } }, (ui.showRules ? "▾ " : "▸ ") + "Rules (" + ui.rules.length + ")"),
      ui.showRules && (ui.rules.length ? h("div", { class: "bi-rules" }, ui.rules.map(r => h("div", { class: "row" },
          h("span", { class: "grow" }, h("b", {}, r.pattern), h("span", { class: "s" }, r.direction ? " · money " + r.direction.toLowerCase() : " · in or out"), " → " + nm(r.ledger_id)),
          canPost() && h("button", { class: "linkbtn danger", "aria-label": "Delete rule", onclick: async () => {
            if (!confirm(`Delete the rule "${r.pattern}"?`)) return;
            const { error } = await sb.rpc("bank_delete_rule", { p_id: r.id }); if (error) { toast(niceError(error)); return; }
            await loadRules(ui); if (ui.lines) applyRules(ui); render(); } }, "Delete"))))
        : h("div", { class: "s" }, "No rules yet. After choosing a head on a line, tap \"Always?\" to make one.")));
  }

  return function view() {
    const ui = (state.ui.bankimport ||= { step: "file", rules: [], ledgers: [], formats: {}, error: "", busy: "" });
    if (ui.company !== state.company.id) Object.assign(ui, { company: state.company.id, step: "file", lines: null, fileName: "", result: null, proof: null });
    loadStatic(ui);
    if (!ui.ready) return h("div", { class: "card" }, "Loading…");
    return h("div", { class: "bi" },
      h("h2", {}, "Bank statement import"),
      stepFile(ui),
      ui.busy && h("div", { class: "card s" }, ui.busy),
      ui.error && h("div", { class: "err" }, ui.error),
      ui.step === "map" && ui.rows && stepMap(ui),
      ui.step === "review" && ui.lines && stepReview(ui),
      rulesCard(ui));
  };
}
