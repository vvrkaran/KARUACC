// PDF bank / credit card statements, read IN THE BROWSER (the file never leaves the device).
// The PDF's text is placed back into lines and columns by its position on the page; a page that is only a picture of text
// (no text inside, e.g. letters drawn as shapes) is read with OCR (Tesseract, English). The result is a table:
// [column titles, ...one row per statement line] that the Bank import screen reads like an Excel sheet.
// A statement line = a line that starts with a date, has a description and ends with an amount ("1,234.50", "407.00 Dr", "8,521.25 CR").
const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/";
const TESS = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/";
const TCORE = "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1";
const TLANG = "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int";

export async function readPdfStatement(file, { progress = () => {}, password = () => null } = {}) {
  let pdfjs;
  try {
    pdfjs = await import(PDFJS + "pdf.min.mjs");
    if (!pdfjs.GlobalWorkerOptions.workerPort) {   // the worker comes from the CDN: start it through a small local module
      const src = URL.createObjectURL(new Blob([`import "${PDFJS}pdf.worker.min.mjs";`], { type: "text/javascript" }));
      pdfjs.GlobalWorkerOptions.workerPort = new Worker(src, { type: "module" });
    }
  } catch (e) { throw new Error("The PDF reader could not be loaded (no internet?). Try again, or download the statement as Excel / CSV."); }
  const data = new Uint8Array(await file.arrayBuffer());
  let doc, pw, wrong = false;
  for (;;) {
    try { doc = await pdfjs.getDocument({ data: data.slice(), password: pw, isEvalSupported: false }).promise; break; }
    catch (e) {
      if (e && e.name === "PasswordException") {
        pw = password(wrong); wrong = true;
        if (pw == null || pw === "") throw new Error("This PDF has a password. Choose the file again and type its password.");
        continue;
      }
      throw new Error("This PDF could not be read (" + (e && e.message || e) + ").");
    }
  }
  const pages = []; let ocr = null, ocrFound = false, ocrStop = false;
  const hasLines = items => pagesToRows([items]).length > 1;
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      progress(`Reading page ${n} of ${doc.numPages}…`);
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      let items = tc.items.filter(i => i.str && i.str.trim())
        .map(i => ({ x: i.transform[4], y: i.transform[5], w: i.width, h: Math.abs(i.transform[3]) || i.height || 8, s: i.str }));
      // no statement lines in the text: if the page is a scan (hardly any text) or its letters are drawn as shapes, read its picture.
      // Statement lines come on pages one after another, so after a page with lines, a page without them ends the OCR.
      if (!ocrStop && !hasLines(items)) {
        const chars = items.reduce((a, i) => a + i.s.trim().length, 0);
        let shapes = 0;
        if (chars >= 150) { const ol = await page.getOperatorList(); for (const f of ol.fnArray) if (f === pdfjs.OPS.constructPath) shapes++; }
        if (chars < 150 || shapes > 300) {
          progress(`Reading page ${n} of ${doc.numPages} from its picture (OCR) — this takes a little longer…`);
          ocr ||= await makeOcr();
          const seen = await ocrPage(page, ocr);
          if (hasLines(seen)) { items = seen; ocrFound = true; } else if (ocrFound) ocrStop = true;
        }
      }
      pages.push(items);
    }
  } finally {
    if (ocr) ocr.terminate().catch(() => {});
    doc.destroy();
  }
  const rows = pagesToRows(pages);
  rows.ocr = ocrFound;   // read from a picture: the screen asks to check the amounts
  if (rows.length < 2) throw new Error("No statement lines (a date, a description and an amount) were found in this PDF.");
  return rows;
}

async function makeOcr() {
  let T;
  try { T = await import(TESS + "tesseract.esm.min.js"); }
  catch (e) { throw new Error("The OCR reader could not be loaded (no internet?)."); }
  const createWorker = T.createWorker || (T.default && T.default.createWorker);
  const w = await createWorker("eng", 1, { workerPath: TESS + "worker.min.js", corePath: TCORE, langPath: TLANG });
  await w.setParameters({ tessedit_pageseg_mode: "6" });   // one block of text: table rows come out whole
  return w;
}

async function ocrPage(page, worker) {
  const S = 3, vp = page.getViewport({ scale: S });
  const c = document.createElement("canvas"); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
  const g = c.getContext("2d"); g.fillStyle = "white"; g.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: g, viewport: vp }).promise;
    const { data } = await worker.recognize(c, {}, { blocks: true });
  const out = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    const y = (c.height - l.bbox.y1) / S, h = Math.max((l.bbox.y1 - l.bbox.y0) / S * 0.8, 4);
    for (const w of l.words || []) {
      const t = (w.text || "").trim(); if (!t) continue;
      out.push({ x: w.bbox.x0 / S, y, w: (w.bbox.x1 - w.bbox.x0) / S, h, s: t });
    }
  }
  c.width = c.height = 0;
  return out;
}

// ---------- text pieces -> lines -> statement rows (pure; no browser needed) ----------
const DATE1 = /^(\d{1,2}[-\/.](\d{1,2}|[A-Za-z]{3})[-\/.](\d{4}|\d{2})|\d{4}-\d{2}-\d{2})$/;
const MON = /^(\d{1,2})$/, MON2 = /^[A-Za-z]{3}[a-z]*,?$/, YR = /^\d{2,4}$/;
const AMT = /^[-(]?-?(\d{1,3}(,\d{2,3})*|\d+)?\.\d{2}\)?-?$/;
const AMTSIDE = /^[-(]?-?(\d{1,3}(,\d{2,3})*|\d+)?\.\d{2}\)?-?(CR|DR)\.?$/i;
const SIDE = /^(CR|DR)\.?$/i;
const CARD = /(?:X{2,}|\*{2,})[X*\s]*(\d{4})\b/i;
const TITLE = /\b(date|txn|tran|transaction|posting|value|narration|description|details|particulars|remarks|ref|reference|chq|cheque|no\.?|amount|amt|withdrawal|deposit|debit|credit|dr|cr|balance|closing|opening|type|currency|aed|inr)\b/i;
const ARABIC = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/g;

function toLines(items) {
  const lines = [];
  for (const it of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const tol = Math.max(2, it.h * 0.45);
    let l = lines.find(z => Math.abs(z.y - it.y) <= tol);
    if (!l) { l = { y: it.y, h: it.h, items: [] }; lines.push(l); }
    l.items.push(it); l.h = Math.max(l.h, it.h);
  }
  lines.sort((a, b) => b.y - a.y);
  for (const l of lines) l.cells = toCells(l.items);
  return lines.filter(l => l.cells.length);
}
function toCells(items) {
  const cells = [];
  for (const it of [...items].sort((a, b) => a.x - b.x)) {
    const c = cells[cells.length - 1], fs = it.h || 8, gap = c ? it.x - c.x1 : Infinity;
    if (c && gap < fs * 0.9) { c.s += (gap > fs * 0.15 || /\s$/.test(c.s) ? " " : "") + it.s; c.x1 = Math.max(c.x1, it.x + it.w); }
    else cells.push({ x0: it.x, x1: it.x + it.w, s: it.s });
  }
  for (const c of cells) c.s = c.s.replace(/\s+/g, " ").trim();
  return cells.filter(c => c.s);
}
// words with their place on the line (a cell's width shared out by characters)
function words(cells) {
  const out = [];
  for (const c of cells) {
    const n = c.s.length || 1; let k = 0;
    for (const w of c.s.split(" ")) {
      out.push({ s: w, x0: c.x0 + (c.x1 - c.x0) * k / n, x1: c.x0 + (c.x1 - c.x0) * (k + w.length) / n, cell: c });
      k += w.length + 1;
    }
  }
  return out;
}
function takeDate(ws, i) {
  if (!ws[i]) return 0;
  if (DATE1.test(ws[i].s)) return 1;
  if (ws[i + 2] && MON.test(ws[i].s) && MON2.test(ws[i + 1].s) && YR.test(ws[i + 2].s)) return 3;   // 12 Nov 2026
  return 0;
}
// a line -> {dates, ref, desc, amts} or null
function parseLine(l) {
  const ws = words(l.cells); let i = 0; const dates = [];
  for (let n; dates.length < 3 && (n = takeDate(ws, i)); i += n) dates.push({ s: ws.slice(i, i + n).map(w => w.s).join(" "), x0: ws[i].x0, x1: ws[i + n - 1].x1 });
  let j = ws.length; const amts = [];
  while (j > i && amts.length < 4) {
    const w = ws[j - 1], p = ws[j - 2];
    if (SIDE.test(w.s) && p && j - 1 > i && AMT.test(p.s)) { amts.unshift({ s: p.s + " " + w.s.toUpperCase().replace(".", ""), x0: p.x0, x1: w.x1 }); j -= 2; }
    else if (AMTSIDE.test(w.s)) { amts.unshift({ s: w.s.replace(/(CR|DR)\.?$/i, m => " " + m.toUpperCase().replace(".", "")), x0: w.x0, x1: w.x1 }); j -= 1; }
    else if (AMT.test(w.s)) { amts.unshift({ s: w.s, x0: w.x0, x1: w.x1 }); j -= 1; }
    else break;
  }
  let ref = null;
  if (dates.length && i < j && /\d{4,}/.test(ws[i].s) && /^[A-Z0-9][A-Z0-9\-\/.]*$/i.test(ws[i].s) && ws[i].s.length >= 6) {
    ref = { s: ws[i].s, x0: ws[i].x0, x1: ws[i].x1 }; i++;
    while (i < j - 1 && ws[i].cell === ws[i - 1].cell && /^[A-Z0-9\-\/.]*\d{4,}[A-Z0-9\-\/.]*$/i.test(ws[i].s)) { ref.s += " " + ws[i].s; ref.x1 = ws[i].x1; i++; }   // a long number split by a space
  }
  const mid = ws.slice(i, j);
  const desc = mid.length ? { s: mid.map(w => w.s).join(" "), x0: mid[0].x0, x1: mid[mid.length - 1].x1 } : null;
  return { dates, ref, desc, amts };
}

export function pagesToRows(pages) {
  const recs = []; let header = null, card = "";
  for (const items of pages) {
    const lines = toLines(items);
    const parsed = lines.map(parseLine), absorbed = new Set();
    // a dated line with no description, set halfway between two description lines (a 2-line row): it takes them
    parsed.forEach((p, k) => {
      if (!p.dates.length || !p.amts.length || (p.desc && /[A-Za-z]{2,}/.test(p.desc.s))) return;
      const l = lines[k], edge = Math.max(...p.dates.map(z => z.x1));
      const dated = parsed.map((q, i) => i).filter(i => i !== k && parsed[i].dates.length);
      const near = j => {   // close to this line, and closer to it than to any other dated line
        if (j < 0 || j >= lines.length || absorbed.has(j) || parsed[j].dates.length || lines[j].cells[0].x0 < edge - 2) return false;
        const dy = Math.abs(lines[j].y - l.y);
        return dy <= l.h * 1.1 && dated.every(i => Math.abs(lines[i].y - lines[j].y) > dy);
      };
      const parts = [], xs = [];
      if (near(k - 1)) { parts.push(lines[k - 1].cells.map(c => c.s).join(" ")); xs.push(lines[k - 1].cells[0].x0); absorbed.add(k - 1); }
      if (p.desc) { parts.push(p.desc.s); xs.push(p.desc.x0); }
      if (near(k + 1)) { parts.push(lines[k + 1].cells.map(c => c.s).join(" ")); xs.push(lines[k + 1].cells[0].x0); absorbed.add(k + 1); }
      if (parts.length) p.desc = { s: parts.join(" "), x0: Math.min(...xs), x1: p.desc ? p.desc.x1 : xs[0] };
    });
    const isRec = k => { const p = parsed[k]; return p.dates.length > 0 && p.desc && /[A-Za-z]{2,}/.test(p.desc.s); };
    const recIdx = parsed.map((p, k) => k).filter(isRec);
    const gaps = recIdx.slice(1).map((k, n) => lines[recIdx[n]].y - lines[k].y).filter(g => g > 0).sort((a, b) => a - b);
    const rowGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 14;
    let cur = null, lastY = 0, cont = 0;
    lines.forEach((l, k) => {
      if (absorbed.has(k)) return;
      const p = parsed[k], txt = l.cells.map(c => c.s).join(" ");
      if (isRec(k)) {
        if (!header) header = findHeader(lines, k);
        cur = { ...p, card, amts: p.amts.slice() }; recs.push(cur); lastY = l.y; cont = 0; return;
      }
      const m = !p.dates.length && txt.match(CARD); if (m) { card = m[1]; cur = null; return; }
      if (!cur || cont >= 3 || lastY - l.y > Math.max(rowGap * 1.2, l.h * 2.2) || /end of statement|^[-–=_\s.]{5,}$/i.test(txt)) { cur = null; return; }
      if (p.dates.length || l.cells[0].x0 < cur.desc.x0 - l.h * 2) { cur = null; return; }
      if (p.desc) cur.desc = { ...cur.desc, s: cur.desc.s + " " + p.desc.s };   // the description runs onto the next line
      if (!cur.amts.length && p.amts.length) cur.amts = p.amts;
      lastY = l.y; cont++;
    });
  }
  const done = recs.filter(r => r.amts.length);
  if (!done.length) return [[]];
  // columns: dates by order, amounts by where they end on the line
  const nd = Math.min(Math.max(...done.map(r => r.dates.length)), 2), hasRef = done.some(r => r.ref);
  const ends = done.flatMap(r => r.amts.map(a => a.x1)).sort((a, b) => a - b), cols = [];
  for (const x of ends) { const c = cols[cols.length - 1]; if (c && x - c.max <= 18) { c.max = x; c.n++; } else cols.push({ min: x, max: x, n: 1 }); }
  const amtCol = a => cols.reduce((best, c, k) => Math.abs(a.x1 - (c.min + c.max) / 2) < Math.abs(a.x1 - (cols[best].min + cols[best].max) / 2) ? k : best, 0);
  const cards = new Set(done.map(r => r.card).filter(Boolean));
  const span = list => list.length ? { x0: Math.min(...list.map(z => z.x0)), x1: Math.max(...list.map(z => z.x1)) } : null;
  const spec = [];
  for (let k = 0; k < nd; k++) spec.push({ name: k ? "Date " + (k + 1) : "Date", span: span(done.map(r => r.dates[k]).filter(Boolean)), get: r => r.dates[k] ? r.dates[k].s : "" });
  if (hasRef) spec.push({ name: "Reference", span: span(done.map(r => r.ref).filter(Boolean)), get: r => r.ref ? r.ref.s : "" });
  spec.push({ name: "Description", span: span(done.map(r => r.desc)), get: r => r.desc.s + (cards.size > 1 && r.card ? " · Card " + r.card : "") });
  cols.forEach((c, k) => spec.push({ name: k ? "Amount " + (k + 1) : "Amount", span: { x0: c.min - 40, x1: c.max }, amt: k }));
  // column titles from the statement's own heading line, when there is one above the lines
  if (header) {
    const used = new Set();
    for (const sp of spec) {
      if (!sp.span) continue;
      let best = null, bo = -6;
      for (const c of header) { const o = Math.min(c.x1, sp.span.x1) - Math.max(c.x0, sp.span.x0); if (o > bo && !used.has(c)) { bo = o; best = c; } }
      const t = best && best.s.replace(ARABIC, "").replace(/\((?![A-Za-z]{2,})[^)]*\)/g, "").replace(/[^\w .()\/-]/g, "").replace(/\s+/g, " ").trim();
      if (t && /[A-Za-z]{2,}/.test(t)) { sp.name = t; used.add(best); }
    }
  }
  const names = spec.map(s => s.name), seen = {};
  names.forEach((n, k) => { seen[n] = (seen[n] || 0) + 1; if (seen[n] > 1) names[k] = n + " " + seen[n]; });
  const rows = [names];
  for (const r of done) {
    const amts = Array(cols.length).fill("");
    for (const a of r.amts) amts[amtCol(a)] = a.s;
    rows.push(spec.map(s => s.amt != null ? amts[s.amt] : s.get(r)));
  }
  return rows;
}
// the heading: the nearest line above the first statement line that names a date column, with the heading lines
// right above / below it ("Withdrawal" over "Amt" = one title "Withdrawal Amt")
function findHeader(lines, k) {
  for (let i = k - 1; i >= 0 && lines[i].y - lines[k].y < 160; i--) {
    if (!lines[i].cells.some(c => /date/i.test(c.s))) continue;
    const band = lines[i].h * 1.6, titles = [];
    for (let j = 0; j < k; j++) {
      if (Math.abs(lines[j].y - lines[i].y) > band) continue;
      const cs = lines[j].cells.filter(c => c.s.replace(ARABIC, "").trim());
      if (j !== i && cs.filter(c => TITLE.test(c.s)).length * 2 < cs.length) continue;   // not a heading line (or OCR noise)
      for (const c of lines[j].cells) {
        const s = c.s.replace(ARABIC, "").trim(); if (!s) continue;
        const t = titles.find(z => Math.min(z.x1, c.x1) - Math.max(z.x0, c.x0) > -2);
        if (t) { t.s += " " + s; t.x0 = Math.min(t.x0, c.x0); t.x1 = Math.max(t.x1, c.x1); } else titles.push({ x0: c.x0, x1: c.x1, s });
      }
    }
    return titles;
  }
  return null;
}
