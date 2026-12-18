// Reading a bank statement file IN THE BROWSER (CSV / Excel / PDF, OCR for scanned PDFs) into statement lines.
// Shared by Bank import (web/bankimport.js) and the Statement Analyser (web/stmtanalyser.js). Nothing here talks to the database.
import { nf } from "./display.js";   // figures: Settings > Figures
const r2 = x => Math.round(x * 100) / 100;
const fmt = n => nf(Number(n || 0), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtD = iso => (iso ? iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) : "");
export const COLS = i => (i < 26 ? "" : String.fromCharCode(64 + Math.floor(i / 26))) + String.fromCharCode(65 + (i % 26));
export function parseCsv(text) {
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
// progress(text): OCR / reading progress for the screen
export async function readStatementFile(file, progress) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) {                            // web/pdfstatement.js: lines and columns rebuilt from the PDF (OCR for pictures)
    const { readPdfStatement } = await import("./pdfstatement.js");
    const rows = await readPdfStatement(file, { progress: t => progress && progress(t),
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
export function parseDate(v) {                               // statements in India are day first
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
export function parseAmt(v) {                                 // "1,23,456.50 Cr" -> 123456.5 ; "(500)" / "-500" -> -500 ; "Dr" -> negative
  if (typeof v === "number") return v;
  let s = String(v || "").trim(); if (!s) return null;
  let neg = /^\(.*\)$/.test(s) || /^-/.test(s) || /\bDR\.?$/i.test(s);
  s = s.replace(/(CR|DR)\.?$/i, "").replace(/[^0-9.]/g, "");
  if (!s || isNaN(Number(s))) return null;
  return neg ? -Number(s) : Number(s);
}
export const text = v => (v instanceof Date ? "" : String(v == null ? "" : v)).replace(/\s+/g, " ").trim();

// the header row and a first guess of which column is which
const isHeadRow = r => r.some(c => /date/i.test(text(c))) && r.some(c => /narration|description|particular|details|remark|transaction/i.test(text(c)));
export function findHeader(rows) { const i = rows.slice(0, 60).findIndex(isHeadRow); return i < 0 ? 0 : i; }
export function guess(rows, hr) {
  const hd = (rows[hr] || []).map(c => text(c).toLowerCase());
  const find = (re, not) => hd.findIndex(x => re.test(x) && !(not && not.test(x)));
  const m = { date: find(/date/, /value/), nar: [], ref: find(/ref|chq|cheque/), out: find(/withdraw|debit|\bdr\b|paid out/, /balance|\/|type/),
    in: find(/deposit|credit|\bcr\b|paid in/, /balance|\/|type/), amt: -1, type: find(/dr ?\/ ?cr|cr ?\/ ?dr|type|debit ?\/ ?credit/), bal: find(/balance/) };
  if (m.date < 0) m.date = find(/date/);
  const n = find(/narration|description|particular|details|remark/); if (n >= 0) m.nar = [n];
  if (m.out < 0 || m.in < 0 || m.out === m.in) {
    m.out = -1; m.in = -1;
    // several "Amount" columns (e.g. "Amount" in the card's currency, often empty, and "Amount(AED)"): take the one with the most figures
    const amts = hd.map((x, i) => (/amount/.test(x) && !/balance/.test(x) ? i : -1)).filter(i => i >= 0);
    const filled = i => rows.slice(hr + 1, hr + 200).filter(r => parseDate((r || [])[m.date]) && parseAmt((r || [])[i])).length;
    m.amt = amts.length ? amts.reduce((b, i) => (filled(i) > filled(b) ? i : b), amts[0]) : -1;
  }
  if (m.type === m.amt) m.type = -1;
  markGuess(rows, hr, m, rows.pdf);
  return m;
}

// One amount column and some amounts say "CR" while none say "DR": a CREDIT CARD statement. Two kinds:
//  - spends plain, payments "CR" (most card PDFs): an amount with no mark is money OUT (m.plain "OUT");
//  - spends "Cr", payments plain (some card CSVs): an amount marked Cr is money OUT (m.plain "CR").
// Which one: the lines that say PAYMENT / RECEIVED / THANK YOU are the card payments (money in); else the more common kind is the spends
// (a PDF with no such words stays "no mark = money out", as before).
const PAYWORDS = /PAYMENT|RECD|RECEIVED|THANK ?YOU|REFUND|REVERSAL|CASHBACK/i;
export function markGuess(rows, hr, m, pdf) {
  if (m.amt < 0 || m.type >= 0) return;
  const lines = rows.slice(hr + 1).filter(r => parseDate((r || [])[m.date]) && parseAmt((r || [])[m.amt]))
    .map(r => ({ a: text(r[m.amt]), n: m.nar.map(c => text(r[c])).join(" ") }));
  const cr = lines.filter(l => /CR\.?$/i.test(l.a)), plain = lines.filter(l => !/^\s*[-(]|(CR|DR)\.?\s*$|-\s*$/i.test(l.a));
  if (!cr.length || lines.some(l => /DR\.?$/i.test(l.a)) || !plain.length) return;
  const pay = ls => ls.filter(l => PAYWORDS.test(l.n)).length / ls.length;
  m.plain = pay(plain) > pay(cr) ? "CR" : pay(cr) > pay(plain) ? "OUT" : !pdf && cr.length > plain.length ? "CR" : "OUT";
}

// a PDF statement: the posting date (the card's own balance follows it); amounts with no mark are money OUT
// when some lines say "CR" and none say "DR" (credit cards: spends plain, payments "CR")
export function pdfGuess(rows, hr, m) {
  const hd = (rows[hr] || []).map(c => text(c).toLowerCase());
  const p = hd.findIndex(x => /post/.test(x) && /date/.test(x)); if (p >= 0) m.date = p;
  if (m.amt < 0) return;
  const col = rows.slice(hr + 1).map(r => text(r[m.amt])).filter(Boolean);
  if (col.some(x => /CR\.?$/i.test(x)) && !col.some(x => /DR\.?$/i.test(x))) { m.plain = "OUT"; markGuess(rows, hr, m, true); }
}

// statement rows -> lines {date, dir, amt, nar, ref, bal}
export function buildLines(rows, hr, m) {
  const out = [];
  for (let r = hr + 1; r < rows.length; r++) {
    const row = rows[r] || [], date = parseDate(row[m.date]); if (!date) continue;
    let dir = "", amt = 0;
    if (m.amt >= 0) {
      const a = parseAmt(row[m.amt]); if (!a) continue;
      const t = m.type >= 0 ? text(row[m.type]).toUpperCase() : "";
      const marked = typeof row[m.amt] === "number" ? a < 0 : /^\s*[-(]|(CR|DR)\.?\s*$|-\s*$/i.test(text(row[m.amt]));   // has a minus / brackets / Cr / Dr
      dir = t ? (/^(D|W)|DEBIT|WITHDRAW/.test(t) ? "OUT" : "IN") : m.plain === "CR" ? (/CR\.?\s*$/i.test(text(row[m.amt])) || a < 0 ? "OUT" : "IN")
        : !marked && m.plain === "OUT" ? "OUT" : (a < 0 ? "OUT" : "IN"); amt = Math.abs(a);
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
// "Which column is which?" card: env { h, render }; onUse() when the layout is accepted
export function mapCard(env, ui, onUse, useLabel) {
  const { h, render } = env;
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
                 h("button", { class: "seg" + (ui.map.plain !== "OUT" && ui.map.plain !== "CR" ? " on" : ""), onclick: () => { ui.map.plain = "IN"; render(); } }, "Money in"),
                 h("button", { class: "seg" + (ui.map.plain === "OUT" ? " on" : ""), onclick: () => { ui.map.plain = "OUT"; render(); } }, "Money out (card spends)"),
                 h("button", { class: "seg" + (ui.map.plain === "CR" ? " on" : ""), onclick: () => { ui.map.plain = "CR"; render(); } }, "Money in, and Cr = card spends")))],
      field("Balance", "bal", "None")),
    h("h3", { style: "margin-top:12px" }, "First lines read this way"),
    sample.length ? h("div", { class: "bi-sample" }, sample.map(l => h("div", {}, h("span", {}, fmtD(l.date)), h("span", { class: "grow" }, l.nar || "—"),
      h("span", { class: "am " + (l.dir === "IN" ? "dr" : "cr") }, (l.dir === "IN" ? "In " : "Out ") + fmt(l.amt)))))
      : h("div", { class: "err" }, "No line has a date and an amount with these columns."),
    h("div", { class: "row", style: "margin-top:12px" }, h("button", { class: "btn", disabled: !sample.length || !!ui.busy, onclick: () => onUse() }, useLabel || "Use this layout")));
}
