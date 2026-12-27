// EXPORT TO EXCEL, EVERY SCREEN (owner: "Export to excel (with single line heading of all filters / company / financial
// year data required) for all areas. Give provision. Make setting = Print / Excel allowed at user level").
// exportExcel(env) writes what is on the screen as a real .xlsx file (built here: no library, nothing sent anywhere):
//   row 1  ONE heading line: the screen / report · company (code) · FY · every filter shown (dates, line, show, tabs ...)
//          · exported on <date time> by <who>
//   then   each table of the screen (or of the open pop-up, which comes first) with its column heads (bold), its rows and
//          its totals (bold); figures stay numbers (1,00,000 -> 100000, (500) -> -500), codes and dates stay text.
// A long report grid draws only the rows in view (grid.js); its full row list (table._allRows) is used, so every row goes.
// Private figures (class "sens", e.g. loan rates) follow the Print tick "Leave out private details" (print.js).
// Allowed or not per login: Users > Print / Excel (migration 149); the buttons hide and Alt+X says so when it is off.
import { leaveOutPrivate, allow } from "./print.js";
let ENV = null;
// app.js gives the screen's context once: { co, fy, screen, who, toast }
export function setExcelEnv(env) { ENV = env; }
const NO_XL = "Excel export is turned off for your login. Ask your administrator (Settings > Users).";
// the "⬇ Excel" button (beside each Print, in the top bar and every screen's bar); none when not allowed
export function excelBtn(h, cls) {
  if (!allow.excel) return null;
  return h("button", { class: (cls || "mini") + " xl-btn", title: "Export what is on the screen (or the open pop-up) to Excel, with the company, year and filters in the heading (Alt+X)",
    "aria-label": "Export to Excel", onclick: () => runExport() }, cls && /tb-ic|disp-btn/.test(cls) ? "\u2B07" : "\u2B07 Excel");
}
export function runExport() {
  if (!ENV) return;
  if (!allow.excel) return ENV.toast(NO_XL);
  try { exportExcel(ENV); } catch (e) { console.error(e); ENV.toast("Could not make the Excel file: " + (e.message || e)); }
}
document.addEventListener("keydown", e => {
  if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyX") { e.preventDefault(); e.stopImmediatePropagation(); runExport(); } }, true);

// ---------- a small .xlsx writer (a zip of a few XML files, stored without compression) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zip(files) {   // files: [[name, Uint8Array]] -> Blob
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  const u16 = n => [n & 255, (n >>> 8) & 255], u32 = n => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
  for (const [name, data] of files) {
    const nm = enc.encode(name), crc = crc32(data), sz = data.length;
    const head = new Uint8Array([0x50, 0x4B, 3, 4, ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(sz), ...u32(sz), ...u16(nm.length), ...u16(0)]);
    parts.push(head, nm, data);
    central.push(new Uint8Array([0x50, 0x4B, 1, 2, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(sz), ...u32(sz),
      ...u16(nm.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), nm);
    off += head.length + nm.length + sz;
  }
  const cs = central.reduce((a, x) => a + x.length, 0);
  const end = new Uint8Array([0x50, 0x4B, 5, 6, ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cs), ...u32(off), ...u16(0)]);
  return new Blob([...parts, ...central, end], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
const colName = i => { let s = ""; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
// rows: [{ cells: [{ v, num, dec }], style: "title" | "head" | "total" | "" }]; merge: the title across the columns
export function xlsxBlob(rows, sheetName) {
  const nCol = Math.max(1, ...rows.map(r => r.cells.length));
  // styles: 0 normal · 1 head (bold, shaded) · 2 whole number · 3 2 decimals · 4 title (bold) · 5 total text (bold)
  // · 6 total whole number (bold) · 7 total 2 decimals (bold)
  const sOf = (r, c) => { const t = r.style === "total", h = r.style === "head";
    if (r.style === "title") return 4; if (h) return 1;
    if (c.num) return c.dec ? (t ? 7 : 3) : (t ? 6 : 2); return t ? 5 : 0; };
  const width = Array(nCol).fill(8);
  rows.forEach(r => { if (r.style === "title") return; r.cells.forEach((c, i) => { width[i] = Math.min(60, Math.max(width[i], String(c.v == null ? "" : c.v).length + 2)); }); });
  const xml = rows.map((r, ri) => "<row r=\"" + (ri + 1) + "\">" + r.cells.map((c, ci) => {
      const ref = colName(ci) + (ri + 1), s = sOf(r, c);
      if (c.v == null || c.v === "") return s ? "<c r=\"" + ref + "\" s=\"" + s + "\"/>" : "";
      if (c.num) return "<c r=\"" + ref + "\" s=\"" + s + "\"><v>" + c.v + "</v></c>";
      return "<c r=\"" + ref + "\" s=\"" + s + "\" t=\"inlineStr\"><is><t xml:space=\"preserve\">" + esc(c.v) + "</t></is></c>"; }).join("") + "</row>").join("");
  const merge = rows[0] && rows[0].style === "title" && nCol > 1 ? "<mergeCells count=\"1\"><mergeCell ref=\"A1:" + colName(nCol - 1) + "1\"/></mergeCells>" : "";
  const sheet = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">"
    + "<sheetViews><sheetView workbookViewId=\"0\"><pane ySplit=\"" + Math.max(1, rows.findIndex(r => r.style === "head") + 1) + "\" topLeftCell=\"A" + Math.max(2, rows.findIndex(r => r.style === "head") + 2) + "\" activePane=\"bottomLeft\" state=\"frozen\"/></sheetView></sheetViews>"
    + "<cols>" + width.map((w, i) => "<col min=\"" + (i + 1) + "\" max=\"" + (i + 1) + "\" width=\"" + w + "\" customWidth=\"1\"/>").join("") + "</cols>"
    + "<sheetData>" + xml + "</sheetData>" + merge + "</worksheet>";
  const styles = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">"
    + "<fonts count=\"3\"><font><sz val=\"11\"/><name val=\"Calibri\"/></font><font><b/><sz val=\"11\"/><name val=\"Calibri\"/></font><font><b/><sz val=\"12\"/><name val=\"Calibri\"/></font></fonts>"
    + "<fills count=\"3\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill><fill><patternFill patternType=\"solid\"><fgColor rgb=\"FFE8EEF5\"/><bgColor indexed=\"64\"/></patternFill></fill></fills>"
    + "<borders count=\"1\"><border><left/><right/><top/><bottom/><diagonal/></border></borders>"
    + "<cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs>"
    + "<cellXfs count=\"8\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/>"
    + "<xf numFmtId=\"0\" fontId=\"1\" fillId=\"2\" borderId=\"0\" xfId=\"0\" applyFont=\"1\" applyFill=\"1\"/>"
    + "<xf numFmtId=\"3\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\"/>"
    + "<xf numFmtId=\"4\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\"/>"
    + "<xf numFmtId=\"0\" fontId=\"2\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyFont=\"1\"/>"
    + "<xf numFmtId=\"0\" fontId=\"1\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyFont=\"1\"/>"
    + "<xf numFmtId=\"3\" fontId=\"1\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyFont=\"1\" applyNumberFormat=\"1\"/>"
    + "<xf numFmtId=\"4\" fontId=\"1\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyFont=\"1\" applyNumberFormat=\"1\"/></cellXfs>"
    + "<cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles></styleSheet>";
  const name = esc(String(sheetName || "Sheet1").replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet1");
  const enc = new TextEncoder();
  return zip([
    ["[Content_Types].xml", enc.encode("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/><Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/></Types>")],
    ["_rels/.rels", enc.encode("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>")],
    ["xl/workbook.xml", enc.encode("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets><sheet name=\"" + name + "\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>")],
    ["xl/_rels/workbook.xml.rels", enc.encode("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/></Relationships>")],
    ["xl/worksheets/sheet1.xml", enc.encode(sheet)],
    ["xl/styles.xml", enc.encode(styles)]]);
}

// ---------- reading the screen ----------
const vis = el => !!(el && (el.offsetParent || el.getClientRects().length)) && getComputedStyle(el).visibility !== "hidden";
const txt = el => (el.innerText != null ? el.innerText : el.textContent || "").replace(/\s+/g, " ").trim();
// a table cell: its text parts with a space between them ("Chitra Mohan" + tag "NPA" = "Chitra Mohan NPA"); private
// parts (.sens) left out when the Print tick says so; also works for grid rows not drawn on the screen
const cellText = (td, priv) => { const out = [], w = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) { const p = n.parentElement;
    if (p && p !== td && (p.closest("button.noexcel, .noprint, .gd-tip") || (priv && p.closest(".sens")))) continue;
    if (p && p.isConnected && p !== td && p.getClientRects && !p.getClientRects().length && td.getClientRects().length) continue;
    out.push(n.nodeValue); }
  return out.join(" ").replace(/\s+/g, " ").replace(/\s+([,.)])/g, "$1").trim(); };
// a cell's text as Excel wants it: a figure -> a number (Indian or international commas, (500) or -500, ₹ dropped);
// a code with leading zeros, a date, a "12/30" count stay text
export function cellOf(t) {
  const s = String(t == null ? "" : t).replace(/\u00A0/g, " ").trim();
  const m = s.replace(/[₹\s]/g, "").match(/^(\()?(-|−)?(\d{1,3}(?:,\d{2,3})*|\d+)(\.\d+)?(\))?$/);
  if (m && !/^0\d/.test(m[3]) && (!m[1] === !m[5])) {
    const n = Number((m[3] + (m[4] || "")).replace(/,/g, "")) * (m[1] || m[2] ? -1 : 1);
    if (isFinite(n)) return { v: n, num: true, dec: !!m[4] };
  }
  return { v: s };
}
const hidePriv = () => { try { return leaveOutPrivate(); } catch { return true; } };
// one table -> rows (heads, body, totals); colspans become empty cells after the text
function tableRows(table, out, capText) {
  const priv = hidePriv();
  const rowCells = tr => { const cells = [];
    for (const td of tr.children) { if (td.tagName !== "TD" && td.tagName !== "TH") continue;
      if (priv && td.classList.contains("sens")) continue;
      // a hidden column is left out; a long grid's rows that are not drawn just now (not in the page, grid.js) are all taken
      // (owner: "only one line subheading exporting in Loan status; total 180 but I have only 51")
      if (td.isConnected && !vis(td)) continue;
      const span = Math.max(1, Number(td.getAttribute("colspan")) || 1);
      const inp = td.querySelector("input:not([type=checkbox]):not([type=radio]), select");
      const t = inp ? (inp.tagName === "SELECT" ? (inp.selectedOptions[0] ? txt(inp.selectedOptions[0]) : "") : inp.value) : cellText(td, priv);
      cells.push(cellOf(t)); for (let k = 1; k < span; k++) cells.push({ v: "" }); }
    return cells; };
  const heads = table.tHead ? [...table.tHead.rows] : [];
  for (const tr of heads) { if (tr.classList.contains("gd-cap")) { const t = txt(tr); if (t) capText.push(t); continue; }
    const c = rowCells(tr).map(x => ({ v: String(x.v).replace(/\s*[▸▶▾▲▼]\s*$/, "") })); if (c.some(x => x.v !== "")) out.push({ cells: c, style: "head" }); }
  const body = table._allRows || [...table.tBodies].flatMap(b => [...b.rows]);
  for (const tr of body) { if (!tr.cells || !tr.cells.length || tr.classList.contains("gd-sp")) continue;
    const c = rowCells(tr); if (!c.some(x => x.v !== "")) continue;
    const tot = /\b(tot|total|gd-tot|gd-sub|sub)\b/.test(tr.className || "");
    out.push({ cells: c, style: tot ? "total" : "" }); }
  if (table.tFoot) for (const tr of table.tFoot.rows) { const c = rowCells(tr); if (c.some(x => x.v !== "")) out.push({ cells: c, style: "total" }); }
}
// the filters shown above the first table: "Label: value" (dates, lists, ticked boxes, the chosen tab / switch)
function filtersOf(root, first, co) {
  const before = el => !first || (el.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING);
  const seen = new Set(), out = [];
  const labelOf = el => { const lb = el.closest("label");
      if (lb) { const t = txt(lb).replace(txt(el), "").replace(/[:·]+$/, "").trim(); if (t && t.length < 30) return t; }
      for (let x = el, up = 0; x && up < 3; x = x.parentElement, up++) { const p = x.previousElementSibling;
        if (p && /^(SPAN|LABEL|B|SMALL|DIV)$/.test(p.tagName) && !p.querySelector("input,select,button")) { const t = txt(p); if (t && t.length < 30) return t.replace(/[:·]+$/, "").trim(); }
        if (p) break; }
      return (el.getAttribute("aria-label") || "").replace(/\s*\(dd\/mm\/yyyy\)/, ""); };
  const add = (l, v) => { v = String(v || "").trim(); if (!v || v === "—" || v === "-") return; const k = (l + ":" + v).toLowerCase(); if (seen.has(k)) return; seen.add(k); out.push(l ? l + ": " + v : v); };
  for (const el of root.querySelectorAll("select, input, button.on, .seg.on")) {
    if (!vis(el) || el.closest("table, .cp-hd, .tm-bar, .noexcel, .rp-paise, .gd-bar, .fbar") || !before(el)) continue;
    if (el.type === "date" || el.classList.contains("rp-paise")) continue;
    if (el.tagName === "SELECT" && co && el.selectedOptions[0] && txt(el.selectedOptions[0]) === co.name) continue;   // the company: already in the heading
    if (el.tagName === "SELECT") add(labelOf(el), el.selectedOptions[0] ? txt(el.selectedOptions[0]) : "");
    else if (el.tagName === "INPUT") { const ty = (el.type || "text").toLowerCase();
      if (ty === "checkbox" || ty === "radio") { if (el.checked) add("", labelOf(el) || (el.closest("label") ? txt(el.closest("label")) : "")); }
      else if (ty !== "button" && ty !== "submit" && ty !== "file" && ty !== "password" && el.value) add(labelOf(el) || (el.placeholder && /find|search/i.test(el.placeholder) ? "Find" : ""), el.value); }
    else add("", txt(el));
  }
  return out;
}
const pad = n => String(n).padStart(2, "0");
const nowText = () => { const d = new Date(); return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear() + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()); };

// env: { co() -> {name, code}, fy() -> "2026-27" | "", screen() -> its name, who() -> login, toast }
export function exportExcel(env) {
  const pops = [...document.querySelectorAll(".modal .sheet, .mpick")].filter(vis);
  const root = pops.length ? pops[pops.length - 1] : document.querySelector(".main");
  if (!root) return env.toast("Nothing to export here");
  const tables = [...root.querySelectorAll("table")].filter(t => (vis(t) || t._allRows) && !t.parentElement.closest("table") && !t.closest(".noexcel, .noprint .tm-bar"));
  if (!tables.length) return env.toast("This screen has no table to export (open a report or a list)");
  const capText = [], data = [];
  tables.forEach((t, i) => {
    if (i) { data.push({ cells: [] });
      const p = t.closest(".cdl-wrap, .cp-two > div, .lr-wrap, .card") || t; const hd = p.querySelector(".cp-h, h3, h4, .gd-ttl");
      const ht = hd && !t.contains(hd) ? txt(hd) : ""; if (ht && ht.length < 80) data.push({ cells: [{ v: ht }], style: "total" }); }
    tableRows(t, data, capText); });
  // the title: the pop-up's, else the report's (grid bar title, the chosen report tab, the page heading)
  const first = sel => { for (const el of root.querySelectorAll(sel)) { const t = txt(el); if (t && vis(el)) return t; } return ""; };
  const title = pops.length ? first(".cp-hd b, .mp-hd b, b")
    : (() => { const g = root.querySelector(".gd-title"); return g ? txt(g) || g.textContent.trim() : ""; })() || first(".rep-title, .rp-ttl") || [first("h2"), first(".seg button.on, .seg .on")].filter(Boolean).join(" · ") || env.screen();
  const co = env.co(), fy = env.fy();
  const sub = pops.length ? txt(root.querySelector(".cp-sub") || { innerText: "" }) : "";
  const parts = [title || env.screen(), co ? "Company: " + co.name + (co.code ? " (" + co.code + ")" : "") : "", fy ? "FY " + fy : "",
    sub, ...capText, ...filtersOf(root, tables[0], co), "Exported " + nowText() + (env.who() ? " by " + env.who() : "")].filter(Boolean);
  // the company's name alone (a grid's context line, the title's first part) is already in "Company: ..."
  const noCo = t => co ? t.split(" · ").filter(x => x.trim() !== co.name).join(" · ") : t;
  const head = [...new Set(parts.map((t, i) => i && t.startsWith("Company: ") ? t : noCo(t)).filter(Boolean))].join("  ·  ");
  const rows = [{ cells: [{ v: head }], style: "title" }, { cells: [] }, ...data];
  const short = noCo(title) || env.screen() || "Export";
  const blob = xlsxBlob(rows, short.split(" · ")[0]);
  const fname = [short.replace(/ · as on .*/, ""), co && (co.code || co.name), new Date().toISOString().slice(0, 10)].filter(Boolean).join(" ").replace(/[\\/:*?"<>|·]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100) + ".xlsx";
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = fname; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  env.toast("Excel file ready: " + fname + " (" + (data.filter(r => r.cells.length && r.style !== "head").length) + " rows)");
  return { fname, rows };
}
