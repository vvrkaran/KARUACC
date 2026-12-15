// Bank statement import (migration 022). The statement file (CSV / Excel / PDF, also credit card statements) is read HERE in the browser;
// only the chosen lines go to the database, as bank vouchers (one voucher per date per bank, through save_voucher).
// Steps: 1 choose the bank book and the file -> 2 tell which column is which (saved per bank, asked once)
//        -> 3 review: every line gets a head (rules suggest one), lines already in the books are left out -> post -> proof.
// Rules ("narration contains X -> head") are shared by all companies; the longest matching word wins.
export function makeBankImportPage(env) {
  const { h, sb, state, render, toast, niceError, picker } = env;

  const r2 = x => Math.round(x * 100) / 100;
  const fmt = n => Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtD = iso => (iso ? iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) : "");
  const phone = () => window.innerWidth / (window.appZoom || 1) < 760;
  const canPost = () => state.me && ["admin", "manager", "agent"].includes(state.me.role);
  const COLS = i => (i < 26 ? "" : String.fromCharCode(64 + Math.floor(i / 26))) + String.fromCharCode(65 + (i % 26));

  // ---------- reading the file ----------
  function parseCsv(text) {
    text = text.replace(/^﻿/, "");
    const first = text.split(/\r?\n/).slice(0, 30).join("\n");
    const count = c => (first.match(new RegExp("\\" + c, "g")) || []).length;
    const sep = [",", "\t", ";", "|"].sort((a, b) => count(b) - count(a))[0];
    const rows = []; let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === sep) { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  async function readFile(file, ui) {
    const name = file.name.toLowerCase();
    if (name.endsWith(".pdf")) {                            // web/pdfstatement.js: lines and columns rebuilt from the PDF (OCR for pictures)
      const { readPdfStatement } = await import("./pdfstatement.js");
      const rows = await readPdfStatement(file, { progress: t => { ui.busy = t; render(); },
        password: wrong => prompt(wrong ? "Wrong password. Type the PDF password again (it is not saved):" : "This PDF has a password (often given in the bank's e-mail). Type it (it is not saved):") });
      rows.pdf = true;
      return rows;
    }
    if (/\.(csv|txt|tsv)$/.test(name)) return parseCsv(await file.text());
    let XLSX;
    try { XLSX = await import("https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs"); }
    catch (e) { throw new Error("The Excel reader could not be loaded (no internet?). Save the statement as CSV and choose that file."); }
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" });
  }

  // ---------- understanding cells ----------
  const MON = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
  const iso = (y, m, d) => {
    if (y < 100) y += 2000;
    const t = new Date(Date.UTC(y, m - 1, d));
    if (!(y > 1990 && y < 2100) || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  };
  function parseDate(v) {                               // statements in India are day first
    if (v instanceof Date && !isNaN(v)) return iso(v.getFullYear(), v.getMonth() + 1, v.getDate());
    if (typeof v === "number") {                         // Excel serial day
      if (v < 30000 || v > 80000) return null;
      const t = new Date(Math.round((v - 25569) * 86400000)); return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
    }
    const s = String(v || "").trim().toUpperCase(); let m;
    if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/))) return iso(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})[-\/. ](\d{1,2})[-\/. ](\d{2,4})\b/))) return iso(+m[3], +m[2], +m[1]);
    if ((m = s.match(/^(\d{1,2})[-\/ ]?([A-Z]{3})[A-Z]*[-\/ ,]*(\d{2,4})\b/)) && MON[m[2]]) return iso(+m[3], MON[m[2]], +m[1]);
    return null;
  }
  function parseAmt(v) {                                 // "1,23,456.50 Cr" -> 123456.5 ; "(500)" / "-500" -> -500 ; "Dr" -> negative
    if (typeof v === "number") return v;
    let s = String(v || "").trim(); if (!s) return null;
    let neg = /^\(.*\)$/.test(s) || /^-/.test(s) || /\bDR\.?$/i.test(s);
    s = s.replace(/(CR|DR)\.?$/i, "").replace(/[^0-9.]/g, "");
    if (!s || isNaN(Number(s))) return null;
    return neg ? -Number(s) : Number(s);
  }
  const text = v => (v instanceof Date ? "" : String(v == null ? "" : v)).replace(/\s+/g, " ").trim();

  // the header row and a first guess of which column is which
  const isHeadRow = r => r.some(c => /date/i.test(text(c))) && r.some(c => /narration|description|particular|details|remark|transaction/i.test(text(c)));
  function findHeader(rows) { const i = rows.slice(0, 60).findIndex(isHeadRow); return i < 0 ? 0 : i; }
  function guess(rows, hr) {
    const hd = (rows[hr] || []).map(c => text(c).toLowerCase());
    const find = (re, not) => hd.findIndex(x => re.test(x) && !(not && not.test(x)));
    const m = { date: find(/date/, /value/), nar: [], ref: find(/ref|chq|cheque/), out: find(/withdraw|debit|\bdr\b|paid out/, /balance|\/|type/),
      in: find(/deposit|credit|\bcr\b|paid in/, /balance|\/|type/), amt: -1, type: find(/dr ?\/ ?cr|cr ?\/ ?dr|type|debit ?\/ ?credit/), bal: find(/balance/) };
    if (m.date < 0) m.date = find(/date/);
    const n = find(/narration|description|particular|details|remark/); if (n >= 0) m.nar = [n];
    if (m.out < 0 || m.in < 0 || m.out === m.in) { m.out = -1; m.in = -1; m.amt = find(/amount/, /balance/); }
    if (m.type === m.amt) m.type = -1;
    return m;
  }

  // a PDF statement: the posting date (the card's own balance follows it); amounts with no mark are money OUT
  // when some lines say "CR" and none say "DR" (credit cards: spends plain, payments "CR")
  function pdfGuess(rows, hr, m) {
    const hd = (rows[hr] || []).map(c => text(c).toLowerCase());
    const p = hd.findIndex(x => /post/.test(x) && /date/.test(x)); if (p >= 0) m.date = p;
    if (m.amt < 0) return;
    const col = rows.slice(hr + 1).map(r => text(r[m.amt])).filter(Boolean);
    if (col.some(x => /CR\.?$/i.test(x)) && !col.some(x => /DR\.?$/i.test(x))) m.plain = "OUT";
  }

  // statement rows -> lines {date, dir, amt, nar, ref, bal}
  function buildLines(rows, hr, m) {
    const out = [];
    for (let r = hr + 1; r < rows.length; r++) {
      const row = rows[r] || [], date = parseDate(row[m.date]); if (!date) continue;
      let dir = "", amt = 0;
      if (m.amt >= 0) {
        const a = parseAmt(row[m.amt]); if (!a) continue;
        const t = m.type >= 0 ? text(row[m.type]).toUpperCase() : "";
        const marked = typeof row[m.amt] === "number" ? a < 0 : /^\s*[-(]|(CR|DR)\.?\s*$|-\s*$/i.test(text(row[m.amt]));   // has a minus / brackets / Cr / Dr
        dir = t ? (/^(D|W)|DEBIT|WITHDRAW/.test(t) ? "OUT" : "IN") : !marked && m.plain === "OUT" ? "OUT" : (a < 0 ? "OUT" : "IN"); amt = Math.abs(a);
      } else {
        const o = Math.abs(parseAmt(row[m.out]) || 0), i = Math.abs(parseAmt(row[m.in]) || 0);
        if (o && !i) { dir = "OUT"; amt = o; } else if (i && !o) { dir = "IN"; amt = i; } else continue;
      }
      amt = r2(amt); if (!amt) continue;
      out.push({ date, dir, amt, nar: m.nar.map(c => text(row[c])).filter(Boolean).join(" "), ref: m.ref >= 0 ? text(row[m.ref]) : "",
        bal: m.bal >= 0 ? parseAmt(row[m.bal]) : null });
    }
    if (out.length > 1 && out[0].date > out[out.length - 1].date) out.reverse();   // newest first in the file -> oldest first
    const seen = {};
    out.forEach((l, i) => {
      const base = [l.date, l.dir, l.amt.toFixed(2), l.ref.toUpperCase(), l.nar.toUpperCase().slice(0, 120)].join("|");
      seen[base] = (seen[base] || 0) + 1;
      Object.assign(l, { i, fp: base + "#" + seen[base], head: "", src: "", on: false, status: "" });
    });
    return out;
  }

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

  function stepMap(ui) {
    const hd = ui.rows[ui.hr] || [], n = Math.max(...ui.rows.slice(ui.hr, ui.hr + 20).map(r => r.length), 0);
    const opts = (cur, none) => { const s = h("select", {}, h("option", { value: "-1" }, none || "—"),
      Array.from({ length: n }, (_, i) => h("option", { value: String(i) }, COLS(i) + (text(hd[i]) ? " · " + text(hd[i]) : "")))); s.value = String(cur); return s; };
    const field = (label, key, none) => { const s = opts(ui.map[key], none); s.onchange = () => { ui.map[key] = Number(s.value); render(); };
      return h("div", { class: "bi-map" }, h("label", {}, label), s); };
    const nar = ui.map.nar.length ? ui.map.nar : [-1];
    const narSel = nar.map((c, k) => { const s = opts(c); s.onchange = () => { const v = Number(s.value); const a = [...ui.map.nar];
      if (v < 0) a.splice(k, 1); else a[k] = v; ui.map.nar = a; render(); }; return s; });
    const two = ui.map.amt < 0;
    const hrSel = h("input", { type: "number", min: "1", max: String(ui.rows.length), value: String(ui.hr + 1), class: "bi-num",
      onchange: e => { const v = Math.max(1, Math.min(ui.rows.length, Number(e.target.value) || 1)) - 1; ui.hr = v; ui.map = guess(ui.rows, v); render(); } });
    const sample = buildLines(ui.rows, ui.hr, ui.map).slice(0, 5);
    return h("div", { class: "card" }, h("h3", {}, "Which column is which?"),
      h("div", { class: "s" }, "Asked once for this bank; the layout is remembered."),
      h("div", { class: "bi-maps" },
        h("div", { class: "bi-map" }, h("label", {}, "Column titles are on row"), hrSel),
        field("Date", "date"),
        h("div", { class: "bi-map" }, h("label", {}, "Narration"), narSel,
          ui.map.nar.length > 0 && h("button", { class: "linkbtn", onclick: () => { ui.map.nar = [...ui.map.nar, -1].filter((x, i, a) => x >= 0 || i === a.length - 1); render(); } }, "+ another column")),
        field("Ref / Cheque no.", "ref", "None"),
        h("div", { class: "bi-map" }, h("label", {}, "Amounts are in"),
          h("div", { class: "row" },
            h("button", { class: "seg" + (two ? " on" : ""), onclick: () => { ui.map.amt = -1; render(); } }, "Two columns"),
            h("button", { class: "seg" + (!two ? " on" : ""), onclick: () => { ui.map.out = -1; ui.map.in = -1; if (ui.map.amt < 0) ui.map.amt = 0; render(); } }, "One column"))),
        two ? [field("Withdrawal (money out)", "out"), field("Deposit (money in)", "in")]
            : [field("Amount", "amt"), field("Dr / Cr column", "type", "None: minus = money out"),
               ui.map.type < 0 && h("div", { class: "bi-map" }, h("label", {}, "An amount with no minus, Cr or Dr is"),
                 h("div", { class: "row" },
                   h("button", { class: "seg" + (ui.map.plain !== "OUT" ? " on" : ""), onclick: () => { ui.map.plain = "IN"; render(); } }, "Money in"),
                   h("button", { class: "seg" + (ui.map.plain === "OUT" ? " on" : ""), onclick: () => { ui.map.plain = "OUT"; render(); } }, "Money out (card spends)")))],
        field("Balance", "bal", "None")),
      h("h3", { style: "margin-top:12px" }, "First lines read this way"),
      sample.length ? h("div", { class: "bi-sample" }, sample.map(l => h("div", {}, h("span", {}, fmtD(l.date)), h("span", { class: "grow" }, l.nar || "—"),
        h("span", { class: "am " + (l.dir === "IN" ? "dr" : "cr") }, (l.dir === "IN" ? "In " : "Out ") + fmt(l.amt)))))
        : h("div", { class: "err" }, "No line has a date and an amount with these columns."),
      h("div", { class: "row", style: "margin-top:12px" }, h("button", { class: "btn", disabled: !sample.length || !!ui.busy, onclick: () => useLayout(ui) }, "Use this layout")));
  }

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
        h("span", { class: "grow" }),
        h("button", { class: "btn", disabled: !go.length || !!ui.busy || !canPost(), onclick: () => post(ui) }, "Post " + go.length + " line(s)")),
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
