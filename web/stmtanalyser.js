// Statement Analyser (migration 040, Work > Statement Analyser): a loan applicant's bank statement (CSV / Excel / PDF)
// is read and analysed HERE in the browser (web/stmtread.js reads, web/stmtanalyse.js works it out): money in per month
// (turnover), regular dues already being paid (EMIs, card dues, chits ...), bounces / penalties / overdrawn days and a
// suggested risk. Only the analysis (report) is saved in `statement_analyses`, never the statement lines.
// Screens: the list of saved analyses -> "+ New analysis" (applicant, file) -> the report (tick what counts) -> Save / Print.
import { excelBtn } from "./excel.js";
import { printAsk } from "./print.js";   // ⬇ Excel beside Print (Alt+X)
import { readStatementFile, text, findHeader, guess, pdfGuess, buildLines, mapCard } from "./stmtread.js";
import { analyse } from "./stmtanalyse.js";
import { nf } from "./display.js";   // figures: Settings > Figures

export function makeStmtAnalyserPage(env) {
  const { h, sb, state, render, toast, niceError, picker } = env;

  const pad = n => String(n).padStart(2, "0");
  const fmt0 = n => (n == null ? "—" : nf(Math.round(Number(n))));
  const fmtD = iso => (iso ? iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) : "");
  const fmtM = ym => { const M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]; return M[+ym.slice(5, 7) - 1] + " " + ym.slice(0, 4); };
  const fmtTs = ts => { const d = new Date(ts); return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear(); };
  const pct = x => Math.round((x || 0) * 100) + "%";
  const phone = () => window.innerWidth / (window.appZoom || 1) < 760;
  const role = () => (state.ws && state.ws.acting ? "admin" : state.me && state.me.role);
  const canWrite = () => ["admin", "manager", "agent"].includes(role());
  const canDelete = () => ["admin", "manager"].includes(role());
  const RISKS = [["LOW", "Low"], ["MEDIUM", "Medium"], ["HIGH", "High"]];
  const riskChip = r => h("span", { class: "sa-risk " + (r || "MEDIUM").toLowerCase() }, (RISKS.find(x => x[0] === r) || RISKS[1])[1] + " risk");
  const toTop = () => setTimeout(() => { const m = document.querySelector(".main"); if (m) m.scrollTop = 0; window.scrollTo(0, 0); }, 0);
  const blank = () => ({ applicant: "", party: "", bank: "", account: "" });

  // ---------- list ----------
  function loadList(ui) {
    const k = state.company.id;
    if (ui.listKey === k) return;
    ui.listKey = k; ui.listBusy = true;
    sb.from("statement_analyses").select("id,created_at,applicant,party_id,bank,account,file_name,period_from,period_to,risk,summary,notes,parties(code,name)")
      .eq("company_id", k).order("created_at", { ascending: false }).limit(500).then(({ data, error }) => {
        if (ui.listKey !== k) return;
        ui.listBusy = false; ui.list = data || []; ui.error = error ? niceError(error) : ""; render();
      });
  }
  function loadParties(ui) {
    if (ui.partiesKey === state.company.id) return;
    ui.partiesKey = state.company.id; ui.parties = [];
    sb.from("parties").select("id,name,code,phone,area,old_id,old_code,line").eq("company_id", state.company.id).eq("active", true).order("name")
      .then(({ data }) => { ui.parties = data || []; render(); });
  }
  async function del(ui, row) {
    if (!confirm(`Delete the analysis of ${row.applicant}? This cannot be undone.`)) return;
    const { error } = await sb.from("statement_analyses").delete().eq("id", row.id);
    if (error) { toast(niceError(error)); return; }
    toast("Deleted"); ui.listKey = ""; if (ui.mode === "view") ui.mode = "list"; render();
  }
  function listView(ui) {
    loadList(ui);
    const q = (ui.q || "").trim().toLowerCase();
    const rows = (ui.list || []).filter(r => !q || [r.applicant, r.bank, r.account, r.parties && r.parties.name, r.parties && r.parties.code].join(" ").toLowerCase().includes(q));
    const open = r => { Object.assign(ui, { mode: "view", saved: r, risk: r.risk, notes: r.notes || "", full: null, error: "" }); loadFull(ui, r.id); render(); toTop(); };
    const search = h("input", { class: "sa-q", type: "search", placeholder: "Search name, customer, bank", value: ui.q || "",
      oninput: e => { ui.q = e.target.value; render(); const s = document.querySelector(".sa-q"); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } } });
    const del1 = r => canDelete() && h("button", { class: "linkbtn", onclick: e => { e.stopPropagation(); del(ui, r); } }, "Delete");
    let body;
    if (ui.listBusy && !ui.list) body = h("div", { class: "s" }, "Loading…");
    else if (!rows.length) body = h("div", { class: "s" }, ui.list && ui.list.length ? "Nothing matches the search." : "No analysis saved yet. Tap “+ New analysis” and choose the applicant's bank statement.");
    else if (phone()) body = h("div", {}, rows.map(r => h("div", { class: "sa-card", onclick: () => open(r) },
      h("div", { class: "row" }, h("b", { class: "grow" }, r.applicant), riskChip(r.risk)),
      h("div", { class: "s" }, [fmtD(r.period_from) + " – " + fmtD(r.period_to), r.bank].filter(Boolean).join(" · ")),
      h("div", { class: "s" }, "Income ", h("b", {}, fmt0(r.summary.avgIn)), " /month · Dues ", h("b", {}, fmt0(r.summary.emi))),
      h("div", { class: "row s" }, h("span", { class: "grow" }, "Saved " + fmtTs(r.created_at) + (r.parties ? " · " + r.parties.name : "")), del1(r)))));
    else body = h("div", { class: "sa-scroll" }, h("table", { class: "bi-tbl sa-tbl" },
      h("thead", {}, h("tr", {}, ["Saved", "Applicant", "Customer", "Bank", "Period", "Income / month", "Dues / month", "Bounces", "Risk", ""].map((t, i) =>
        h("th", { class: i >= 5 && i <= 7 ? "num" : "" }, t)))),
      h("tbody", {}, rows.map(r => h("tr", { class: "sa-click", onclick: () => open(r) },
        h("td", { class: "nw" }, fmtTs(r.created_at)), h("td", {}, h("b", {}, r.applicant)),
        h("td", {}, r.parties ? r.parties.name : ""),
        h("td", {}, [r.bank, r.account && "…" + r.account].filter(Boolean).join(" ")),
        h("td", { class: "nw" }, fmtD(r.period_from) + " – " + fmtD(r.period_to)),
        h("td", { class: "num" }, fmt0(r.summary.avgIn)), h("td", { class: "num" }, fmt0(r.summary.emi)),
        h("td", { class: "num" }, String(r.summary.bounces || 0)), h("td", {}, riskChip(r.risk)), h("td", { class: "nw" }, del1(r)))))));
    return h("div", { class: "sa" },
      h("div", { class: "sa-head" }, h("h2", {}, "Statement Analyser"), search,
        canWrite() && h("button", { class: "btn", onclick: () => { Object.assign(ui, { mode: "new", form: blank(), rows: null, lines: null, res: null, choices: {}, fileName: "", step: "", error: "", notes: "", risk: "" }); render(); } }, "+ New analysis")),
      ui.error && h("div", { class: "err" }, ui.error),
      h("div", { class: "card" }, body),
      h("div", { class: "pg-desc" }, "Reads a loan applicant's bank statement on this device and shows the income per month, the dues already being paid (EMIs, card dues, chits), bounces and a suggested risk. Only the analysis is saved, not the statement."));
  }
  function loadFull(ui, id) {
    sb.from("statement_analyses").select("report").eq("id", id).single().then(({ data, error }) => {
      if (!ui.saved || ui.saved.id !== id) return;
      if (error) ui.error = niceError(error); else ui.full = data.report || {};
      render();
    });
  }

  // ---------- new analysis: the file ----------
  async function onFile(ui, file) {
    if (!file) return;
    ui.error = ""; ui.busy = "Reading " + file.name + "…"; render();
    try {
      const rows = await readStatementFile(file, t => { ui.busy = t; render(); });
      if (!rows.some(r => r.some(c => text(c) !== "" || c instanceof Date))) throw new Error("The file is empty.");
      Object.assign(ui, { fileName: file.name, rows, lines: null, res: null, choices: {}, ocr: !!rows.ocr });
      ui.hr = findHeader(rows); ui.map = guess(rows, ui.hr);
      if (rows.pdf) pdfGuess(rows, ui.hr, ui.map);
      const ok = ui.map.date >= 0 && (ui.map.amt >= 0 || (ui.map.in >= 0 && ui.map.out >= 0));
      const lines = ok ? buildLines(rows, ui.hr, ui.map) : [];
      if (lines.length >= 5) useLines(ui, lines); else ui.step = "map";
    } catch (e) { ui.error = e.message || String(e); }
    ui.busy = ""; render();
  }
  function useLines(ui, lines) {
    ui.lines = lines; ui.choices = { recurringOn: {}, creditsOff: {} };
    ui.res = analyse(ui.lines, ui.choices);
    if (!ui.res) { ui.error = "No line with a date and an amount was found."; ui.step = "map"; return; }
    ui.risk = ui.res.summary.autoRisk; ui.step = "report";
  }
  const again = ui => { const auto = ui.risk === ui.res.summary.autoRisk; ui.res = analyse(ui.lines, ui.choices); if (auto) ui.risk = ui.res.summary.autoRisk; render(); };

  function newCard(ui) {
    loadParties(ui);
    const f = ui.form;
    const inp = (key, ph, extra) => h("input", { class: "sa-in", value: f[key], placeholder: ph, ...extra, oninput: e => { f[key] = e.target.value; } });
    const party = picker.pickerField({ items: picker.partyItems(ui.parties), value: f.party, placeholder: "Not a customer yet", title: "Customer", clearLabel: "None",
      onPick: id => { f.party = id || ""; const p = (ui.parties || []).find(x => x.id === id); if (p && !f.applicant.trim()) f.applicant = p.name; render(); } });
    const fileIn = h("input", { type: "file", accept: ".csv,.xls,.xlsx,.txt,.tsv,.pdf", style: "display:none", onchange: e => onFile(ui, e.target.files[0]) });
    return h("div", { class: "card noprint" },
      h("div", { class: "sa-form" },
        h("div", { class: "bi-map" }, h("label", {}, "Applicant name *"), inp("applicant", "Name on the loan application", { maxlength: "120" })),
        h("div", { class: "bi-map" }, h("label", {}, "Customer (if already one)"), party),
        h("div", { class: "bi-map" }, h("label", {}, "Bank"), inp("bank", "e.g. State Bank, Anna Nagar")),
        h("div", { class: "bi-map" }, h("label", {}, "Account (last 4 digits)"), inp("account", "1234", { maxlength: "20", inputmode: "numeric" }))),
      h("div", { class: "bi-row", style: "margin-top:10px" }, fileIn,
        h("button", { class: "btn", disabled: !!ui.busy, onclick: () => fileIn.click() }, ui.fileName ? "Choose another file" : "Choose the statement"),
        ui.fileName && h("span", { class: "s" }, ui.fileName),
        ui.rows && ui.step === "report" && h("button", { class: "linkbtn", onclick: () => { ui.step = "map"; render(); } }, "Columns read wrongly?")),
      h("div", { class: "s" }, "Excel, CSV or PDF statement from net banking, 3 to 12 months is best. It is read on this device; the statement is not saved."));
  }

  // ---------- the report (new: editable ticks; saved: as it was saved) ----------
  function report(ui, data, live) {
    const s = data.summary, r = data.report || {};
    const tile = (label, val, sub, cls) => h("div", { class: "sa-tile" + (cls ? " sa-t-" + cls : "") }, h("div", { class: "l" }, label), h("div", { class: "v" }, val), sub && h("div", { class: "s" }, sub));
    const burdenCls = s.burden > 0.6 ? "bad" : s.burden > 0.4 ? "warn" : "";
    const tiles = h("div", { class: "sa-tiles" },
      tile("Income / month", fmt0(s.avgIn), "average of " + (s.fullMonths >= 2 ? s.fullMonths + " full months" : s.months + " months")),
      tile("Money out / month", fmt0(s.avgOut)),
      tile("Dues already paid / month", fmt0(s.emi), "EMIs and other ticked dues"),
      tile("Dues vs income", pct(s.burden), null, burdenCls),
      tile("Left after dues", fmt0(s.leftAfterEmi), "per month", s.leftAfterEmi < 0 ? "bad" : ""),
      tile("Bounces / returns", String(s.bounces || 0), s.charges ? s.charges + " penalty / charge lines" : null, s.bounces ? "bad" : ""),
      s.avgBal != null && tile("Balance", fmt0(s.avgBal), "month-end average · lowest " + fmt0(s.minBal), s.minBal < 0 ? "warn" : ""),
      tile("Cash deposits", pct(s.cashInShare), "of money in" + (s.salaryShare ? " · salary " + pct(s.salaryShare) : "")));
    const riskSel = live || canWrite()
      ? (() => { const sel = h("select", { class: "sa-sel noprint", onchange: e => { ui.risk = e.target.value; render(); } }, RISKS.map(([v, t]) => h("option", { value: v }, t + " risk"))); sel.value = ui.risk; return sel; })()
      : riskChip(ui.risk);
    const riskCard = h("div", { class: "card sa-riskcard" },
      h("div", { class: "row" }, h("h3", { class: "grow" }, "Risk"), riskSel, h("span", { class: "sa-printonly" }, riskChip(ui.risk))),
      h("div", { class: "s" }, "Suggested: ", h("b", {}, (RISKS.find(x => x[0] === s.autoRisk) || RISKS[1])[1]),
        s.why && s.why.length ? " · " + s.why.join(" · ") : " · nothing worrying seen"),
      h("textarea", { class: "sa-notes noprint", rows: "2", placeholder: "Notes (e.g. what the applicant said about the returns)", value: ui.notes || "", disabled: !live && !canWrite(),
        oninput: e => { ui.notes = e.target.value; } }),
      ui.notes && h("div", { class: "sa-printnotes" }, ui.notes),
      h("div", { class: "s" }, "A guide only: check the lines that matter with the applicant."));

    const months = r.months || [];
    const hasBal = r.hasBal;
    const mTbl = h("div", { class: "card" }, h("h3", {}, "Month by month"), h("div", { class: "sa-scroll" }, h("table", { class: "bi-tbl sa-tbl" },
      h("thead", {}, h("tr", {}, h("th", {}, "Month"), h("th", { class: "num" }, phone() ? "In" : "Money in"), h("th", { class: "num" }, phone() ? "Income" : "Counted as income"), h("th", { class: "num" }, phone() ? "Out" : "Money out"),
        !phone() && h("th", { class: "num" }, "Cash in"), !phone() && h("th", { class: "num" }, "Cash out"), h("th", { class: "num" }, phone() ? "Rtn" : "Bounces"), hasBal && !phone() && h("th", { class: "num" }, "Month-end bal."))),
      h("tbody", {}, months.map(m => h("tr", {},
        h("td", { class: "nw" }, fmtM(m.m), m.partial && h("span", { class: "s" }, " (part)")),
        h("td", { class: "num" }, fmt0(m.in)), h("td", { class: "num" }, fmt0(m.inc)), h("td", { class: "num" }, fmt0(m.out)),
        !phone() && h("td", { class: "num" }, fmt0(m.cashIn)), !phone() && h("td", { class: "num" }, fmt0(m.cashOut)),
        h("td", { class: "num" + (m.bounces ? " sa-bad" : "") }, String(m.bounces || "")), hasBal && !phone() && h("td", { class: "num" }, fmt0(m.endBal))))))));

    // phone: one line per item instead of a wide table
    const pl = items => h("div", { class: "sa-pl" }, items.map(x => h("div", { class: "sa-pli" + (x.off ? " sa-off" : "") }, x.tick || null,
      h("div", { class: "grow" }, h("div", {}, x.title), h("div", { class: "s sa-nar" }, x.sub)), h("div", { class: "sa-pla" }, x.amt))));
    const rec = r.recurring || [];
    const shownRec = live ? rec : rec.filter(x => x.on);
    const recTbl = h("div", { class: "card" }, h("h3", {}, live ? "Regular payments found" : "Dues already being paid"),
      live && h("div", { class: "s noprint" }, "Ticked = counted as a due the applicant already pays. EMIs still running are ticked; tick rent, chits or others if they must be paid."),
      shownRec.length && phone() ? pl(shownRec.map(x => ({ off: !x.on, title: h("b", {}, x.name),
        tick: live && h("input", { type: "checkbox", class: "noprint", checked: x.on, onchange: e => { ui.choices.recurringOn[x.id] = e.target.checked; again(ui); } }),
        sub: x.kind + " · " + fmt0(x.amount) + " × " + x.count + " · " + fmtD(x.first) + " – " + fmtD(x.last) + (x.running ? "" : " · stopped?"), amt: fmt0(x.perMonth) + "/m" })))
      : shownRec.length ? h("div", { class: "sa-scroll" }, h("table", { class: "bi-tbl sa-tbl" },
        h("thead", {}, h("tr", {}, live && h("th", { class: "noprint" }, ""), h("th", {}, "Paid to"), h("th", {}, "Kind"), h("th", { class: "num" }, "Amount"),
          h("th", { class: "num" }, "Times"), h("th", {}, "First – last"), h("th", { class: "num" }, "Per month"))),
        h("tbody", {}, shownRec.map(x => h("tr", { class: x.on ? "" : "sa-off" + (live ? "" : "") },
          live && h("td", { class: "noprint" }, h("input", { type: "checkbox", checked: x.on, onchange: e => { ui.choices.recurringOn[x.id] = e.target.checked; again(ui); } })),
          h("td", {}, h("b", {}, x.name), h("div", { class: "s sa-nar" }, x.sample)), h("td", {}, x.kind, !x.running && h("div", { class: "s" }, "stopped?")),
          h("td", { class: "num" }, fmt0(x.amount)), h("td", { class: "num" }, String(x.count)),
          h("td", { class: "nw" }, fmtD(x.first) + " – " + fmtD(x.last)), h("td", { class: "num" }, fmt0(x.perMonth)))))))
        : h("div", { class: "s" }, "No regular payments found."));

    const warn = r.warnings || [];
    const wTbl = h("div", { class: "card" }, h("h3", {}, "Warning signs"),
      warn.length && phone() ? pl(warn.map(w => ({ title: h("span", { class: "sa-bad" }, w.why + (w.date ? " · " + fmtD(w.date) : "")), sub: w.nar,
        amt: w.amt ? fmt0(w.amt) + (w.dir === "IN" ? " in" : " out") : "" })))
      : warn.length ? h("div", { class: "sa-scroll" }, h("table", { class: "bi-tbl sa-tbl" },
        h("thead", {}, h("tr", {}, h("th", {}, "Date"), h("th", {}, "What"), h("th", {}, "Narration"), h("th", { class: "num" }, "Amount"))),
        h("tbody", {}, warn.map(w => h("tr", {}, h("td", { class: "nw" }, fmtD(w.date)), h("td", { class: "nw sa-bad" }, w.why),
          h("td", { class: "sa-nar" }, w.nar), h("td", { class: "num" }, w.amt ? fmt0(w.amt) + (w.dir === "IN" ? " in" : " out") : ""))))))
        : h("div", { class: "s" }, "No bounces, penalties or overdrawn days seen."));

    const cr = r.credits || [];
    const cTbl = h("div", { class: "card" }, h("h3", {}, "Largest money in"),
      live && h("div", { class: "s noprint" }, "Untick what is not income (own transfers, a loan received, a returned cheque): the income figures change."),
      cr.length && phone() ? pl(cr.map(c => ({ off: !c.on, title: h("span", {}, fmtD(c.date), c.why && h("span", { class: "sa-tag" }, c.why), !live && !c.on && h("span", { class: "s" }, " · not income")),
        tick: live && h("input", { type: "checkbox", checked: c.on, onchange: e => { ui.choices.creditsOff[c.fp] = !e.target.checked; again(ui); } }), sub: c.nar, amt: fmt0(c.amt) })))
      : cr.length ? h("div", { class: "sa-scroll" }, h("table", { class: "bi-tbl sa-tbl" },
        h("thead", {}, h("tr", {}, h("th", { class: live ? "" : "noprint" }, live ? "Income" : "Income?"), h("th", {}, "Date"), h("th", {}, "Narration"), h("th", { class: "num" }, "Amount"))),
        h("tbody", {}, cr.map(c => h("tr", { class: c.on ? "" : "sa-off" },
          h("td", {}, live ? h("input", { type: "checkbox", checked: c.on, onchange: e => { ui.choices.creditsOff[c.fp] = !e.target.checked; again(ui); } }) : (c.on ? "Yes" : "No")),
          h("td", { class: "nw" }, fmtD(c.date)), h("td", { class: "sa-nar" }, c.nar, c.why && h("span", { class: "sa-tag" }, c.why)), h("td", { class: "num" }, fmt0(c.amt)))))))
        : h("div", { class: "s" }, "—"));

    return [tiles, riskCard, mTbl, recTbl, wTbl, cTbl];
  }

  // header of the printed / shown report
  function head(ui, meta) {
    const co = state.company;
    return h("div", { class: "card sa-meta" },
      h("div", { class: "sa-printonly s" }, (co ? co.name : "") + " · Statement analysis"),
      h("div", { class: "row" }, h("h2", { class: "grow" }, meta.applicant || "—"), riskChip(ui.risk)),
      h("div", { class: "s" }, [meta.customer && "Customer " + meta.customer, meta.bank, meta.account && "A/c …" + meta.account,
        "Statement " + fmtD(meta.from) + " – " + fmtD(meta.to) + " (" + meta.months + (meta.months === 1 ? " month, " : " months, ") + meta.lines + " lines)",
        meta.file && "File " + meta.file].filter(Boolean).join(" · ")),
      h("div", { class: "s" }, meta.saved ? "Saved " + fmtTs(meta.saved) : "Not saved yet", " · printed " + fmtD(new Date().toISOString().slice(0, 10))),
      ui.ocr && h("div", { class: "err noprint" }, "This PDF was read by OCR (a picture): check the large amounts against the statement."));
  }

  async function save(ui) {
    const f = ui.form, s = ui.res.summary;
    if (!f.applicant.trim()) { ui.error = "Type the applicant's name first (at the top)."; render(); return; }
    ui.saving = true; render();
    const rep = { ...ui.res.report, warnings: ui.res.report.warnings.slice(0, 200) };
    const row = { company_id: state.company.id, party_id: f.party || null, applicant: f.applicant.trim(), bank: f.bank.trim() || null, account: f.account.trim() || null,
      file_name: ui.fileName || null, period_from: s.from, period_to: s.to, risk: ui.risk, summary: s, report: rep, notes: (ui.notes || "").trim() || null };
    const { data, error } = await sb.from("statement_analyses").insert(row).select("id,created_at,applicant,party_id,bank,account,file_name,period_from,period_to,risk,summary,notes,parties(code,name)").single();
    ui.saving = false;
    if (error) { ui.error = niceError(error); render(); return; }
    toast("Analysis saved");
    Object.assign(ui, { mode: "view", saved: data, full: rep, listKey: "", lines: null, rows: null, error: "" });
    render(); toTop();
  }
  async function saveChanges(ui) {
    const { data, error } = await sb.from("statement_analyses").update({ risk: ui.risk, notes: (ui.notes || "").trim() || null }).eq("id", ui.saved.id)
      .select("id,created_at,applicant,party_id,bank,account,file_name,period_from,period_to,risk,summary,notes,parties(code,name)").single();
    if (error) { toast(niceError(error)); return; }
    ui.saved = data; ui.listKey = ""; toast("Saved"); render();
  }

  const back = ui => h("button", { class: "linkbtn noprint", onclick: () => { ui.mode = "list"; ui.error = ""; render(); toTop(); } }, "‹ All analyses");

  function newView(ui) {
    const parts = [h("div", { class: "sa-head noprint" }, back(ui), h("h2", { class: "grow" }, "New statement analysis")), newCard(ui),
      ui.busy && h("div", { class: "card s" }, ui.busy), ui.error && h("div", { class: "err" }, ui.error)];
    if (ui.step === "map" && ui.rows) parts.push(h("div", { class: "noprint" }, mapCard({ h, render }, ui, () => {
      const lines = buildLines(ui.rows, ui.hr, ui.map); useLines(ui, lines); render(); }, "Analyse")));
    if (ui.step === "report" && ui.res) {
      const s = ui.res.summary, p = (ui.parties || []).find(x => x.id === ui.form.party);
      parts.push(head(ui, { applicant: ui.form.applicant, customer: p && p.name, bank: ui.form.bank, account: ui.form.account, from: s.from, to: s.to, months: s.months, lines: s.lines, file: ui.fileName }));
      parts.push(...report(ui, ui.res, true));
      parts.push(h("div", { class: "sa-foot noprint" },
        h("span", { class: "s grow" }, "Saving keeps this report (not the statement lines)."),
        excelBtn(h, "btn sec"), h("button", { class: "btn sec rp-print", onclick: () => printAsk(h) }, "Print / PDF"),
        canWrite() && h("button", { class: "btn", disabled: !!ui.saving, onclick: () => save(ui) }, ui.saving ? "Saving…" : "Save analysis")));
    }
    return h("div", { class: "sa" }, parts);
  }
  function savedView(ui) {
    const r = ui.saved, s = r.summary || {};
    const changed = ui.risk !== r.risk || (ui.notes || "").trim() !== (r.notes || "");
    return h("div", { class: "sa" },
      h("div", { class: "sa-head noprint" }, back(ui), h("span", { class: "grow" }),
        canDelete() && h("button", { class: "btn sec", onclick: () => del(ui, r) }, "Delete"),
        excelBtn(h, "btn sec"), h("button", { class: "btn sec rp-print", onclick: () => printAsk(h) }, "Print / PDF"),
        canWrite() && h("button", { class: "btn", disabled: !changed, onclick: () => saveChanges(ui) }, "Save changes")),
      ui.error && h("div", { class: "err" }, ui.error),
      head(ui, { applicant: r.applicant, customer: r.parties && r.parties.name, bank: r.bank, account: r.account,
        from: r.period_from, to: r.period_to, months: s.months, lines: s.lines, file: r.file_name, saved: r.created_at }),
      ui.full ? report(ui, { summary: s, report: ui.full }, false) : h("div", { class: "card s" }, "Loading…"));
  }

  const page = function view() {
    const ui = (state.ui.stmtan ||= { mode: "list", q: "", list: null, listKey: "", error: "", busy: "" });
    if (ui.company !== state.company.id) Object.assign(ui, { company: state.company.id, mode: "list", list: null, listKey: "", saved: null, rows: null, lines: null, res: null });
    if (ui.mode === "new") return newView(ui);
    if (ui.mode === "view" && ui.saved) return savedView(ui);
    return listView(ui);
  };
  page.refresh = ui => { ui.listKey = ""; };
  return page;
}
