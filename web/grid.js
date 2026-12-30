import { textHas } from "./popup.js";   // search ignoring spaces / dots ("VM" finds "V M Builders")
// THE STANDARD REPORT GRID (owner: "standardize reports format: a) filters, normal ones on the main screen, some in an
// advanced '…'; b) a grid with freezing columns, go to the last / first line, easy search in a column, PgDn / PgUp;
// c) drill down or pop-up based on the selected cell, to mimic the old Clipper TBrowse"). First used by Loan reports >
// Loan status; every new report should use it on laptop / tablet (the phone keeps its own list).
//
//   grid(h, st, {
//     key,                      a name for the grid (data-k, so the cursor comes back after a redraw)
//     cols: [{ t, k, v(row, n), txt(row), val(row), num, cls(row) | cls, drill(row) -> fn | null, dt, w }],
//                               v = the cell content, txt = its plain text (column search / find), val = a number
//                               (">5000" in a column search), drill = what Enter / a second click on that cell opens,
//                               dt = its words for the status line ("Dues", "Receipts", "Loan detail")
//     rows,                     the data rows (objects)
//     rowKey(row),              keeps the cursor on the same row when the filters change
//     freeze: 2,                the first N columns stay in place when the grid scrolls sideways
//     group(row), groupText(key, rows), sub(rows, key) -> row | null, total(rows) -> row   (headings, subtotals, grand total)
//     onRow(row),               Enter on a cell without its own drill
//     rowCls(row),
//     (a column's sens: true = a private figure, left off the paper by print.js)
//     help                      the keys and what Enter opens (shown by the bar's "⌨ Keys" button)
//     title                     the report's title, shown at the start of the grid's bar
//     layout(data, filtered)    instead of group: the screen's own headings / subtotals [{grp, text} | {tot, r} | {r}]
//     total(data, filtered)     may return several total rows (an array)
//     wcls                      a class for the grid's outer box
//     tcls                      the screen's own table class too (Loan reports: "lr-t", so its cell styles apply)
//   })
// st = an object kept by the screen between redraws (cursor r / c, column searches, the find text).
// KEYS (like TBrowse): ↑ ↓ ← → move · PgUp / PgDn a page · Home / End first / last column · Ctrl+Home / Ctrl+PgUp first
// line · Ctrl+End / Ctrl+PgDn last line · Enter = drill down / pop-up of the cell · typing letters = the bar's Find box
// (goes to the first line from the cursor whose cell in this column starts with them; Enter = next) · Ctrl+F = a search
// box under each heading (keeps only the lines that match). The bar: the title, small icons ⤒ ⇞ ⇟ ⤓, the Find box,
// ⌨ Keys and where the cursor is.
// The grid fills the page down to the window bottom; a wide grid is drawn smaller first (92% .. 75%) so the sideways
// scroll is rarely needed; the heads stay on top, the totals at the bottom, the frozen columns on the left.
// the "Branch: X   A/C: Y" line: parts = [[label, value], ...] (empty values left out)
export function ctxLine(h, parts) {
  return h("span", { class: "gd-ctxl" }, parts.filter(p => p && p[1]).map(([l, v]) => h("span", { class: "gd-ctxp" }, l ? [h("span", { class: "gd-ctxk" }, l + ":"), " "] : null, h("b", {}, v))));
}
// the company part: "Branch" / "Common" / "Company", then the code · name; more = further [label, value] parts (A/C ...)
export function coCtx(co, ...more) {
  if (!co) return more;
  // just the company's name, no "Common:" / "Branch:" / "Company:" in front (owner: "why Common: XXX?")
  return [["", co.name || co.code || ""], ...more];   // owner: "Branch Name: (no need for the branch code)"
}
// the phone cards' "📄 Loan details ›" (app.js gives the opener: setCardLoan); a card of a loan (row.loan_id) gets it
let cardLoan = null;
export function setCardLoan(fn) { cardLoan = fn; }
export function grid(h, st, o) {
  const o0 = o;   // the screen's own options (a redraw starts from them again)
  // SL.NO AND LINE IN EVERY LIST (owner, 30/12/2026: "All the list add line in the last. Also check all the lists - add
  // Slno. (Make these two without impacting the visibility)"): a small "#" column first (the line's place in what is
  // shown; not when the list has one: #, No, Sl.No or a numbered "Line"; o.sl === false = none, for the statements),
  // and on a CUSTOMER list (a column of class "nm" or headed Customer) whose rows carry the line, a small "Line" last
  const slLike = c => /^(#|no\.?|sl\.?\s*no\.?|s\.?\s*no\.?)$/i.test(String(c.t || "").trim()) || (c.num && /^line$/i.test(String(c.t || "")));
  const lineOf = r => r && !r._k ? (r.line_name != null ? r.line_name : typeof r.line === "string" ? r.line : "") || "" : "";
  const custList = o.cols.some(c => c.cls === "nm" || /^Customer/.test(String(c.t || "")));
  const addLn = custList && !o.cols.some(c => /^line/i.test(String(c.t || ""))) && (o.rows || []).some(r => r && (r.line_name !== undefined || typeof r.line === "string"));
  const addSl = o.sl !== false && !o.cols.some(slLike);
  const cols = (addSl ? [{ t: "#", v: (r, n) => typeof n === "number" ? String(n) : "", k: false, cls: "gd-sl", txt: () => "" }] : [])
    .concat(o.cols, addLn ? [{ t: "Line", v: lineOf, txt: lineOf, cls: "gd-line" }] : []);
  if (addSl) { o = Object.assign({}, o, { freeze: (o.freeze || 0) + 1 }); if (st.c == null) st.c = 2; }
  st.flt ||= {}; st.clk = null;
  if (st.c == null || st.c >= cols.length) st.c = cols.length > 1 ? 1 : 0;   // start on the second column (the name)
  const lo = s => String(s == null ? "" : s).toLowerCase();
  // a cell's plain text (find / column search): the column's txt, else the text of what it draws
  const flat = v => v == null || v === false ? "" : typeof v === "string" || typeof v === "number" ? String(v) : Array.isArray(v) ? v.map(flat).join(" ") : v.textContent || "";
  const txtOf = (c, r) => c.txt ? c.txt(r) : flat(c.v(r, 0));
  const numOf = (c, r) => c.val ? Number(c.val(r)) || 0 : Number(String(txtOf(c, r)).replace(/[^0-9.\-]/g, "")) || 0;
  // a column search: text = contains; a number column also takes > < >= <= = (">5000")
  const passes = (c, r, q) => {
    const m = /^\s*(>=|<=|>|<|=)\s*([0-9.,]+)\s*$/.exec(q);
    if (m && (c.num || c.val)) { const a = numOf(c, r), b = Number(m[2].replace(/,/g, ""));
      return m[1] === ">" ? a > b : m[1] === "<" ? a < b : m[1] === ">=" ? a >= b : m[1] === "<=" ? a <= b : a === b; }
    return textHas(txtOf(c, r), q);
  };
  const fl = Object.entries(st.flt).filter(([, q]) => q && q.trim());
  const data = fl.length ? o.rows.filter(r => fl.every(([i, q]) => passes(cols[i], r, q))) : o.rows;

  // what is drawn: group headings, data rows, subtotals (data rows carry their place in `data`)
  const items = [];
  // LAYOUT GIVEN BY THE SCREEN (o.layout(data, filtered): [{grp, text} | {tot, r} | {r}]), for reports that already
  // build their own headings and subtotals (Loan reports' table()); a column search gets the found lines only
  if (o.layout) { let n = 0; for (const x of o.layout(data, data !== o.rows)) items.push(x.r && !x.tot ? { r: x.r, n: ++n } : x); }
  else if (o.group) {
    const keys = [], by = new Map();
    for (const r of data) { const g = o.group(r); if (!by.has(g)) { by.set(g, []); keys.push(g); } by.get(g).push(r); }
    let n = 0;
    for (const g of keys) { const rs = by.get(g);
      items.push({ grp: true, text: o.groupText ? o.groupText(g, rs) : g });
      for (const r of rs) items.push({ r, n: ++n });
      // ONE group only: its subtotal would repeat the grand total (owner: "if I select 1 line, ensure the same totals do not repeat")
      const s = o.sub && !(keys.length === 1 && o.total) && o.sub(rs, g); if (s) items.push({ tot: true, r: s }); }
  } else data.forEach((r, i) => items.push({ r, n: i + 1 }));
  const dataItems = items.filter(x => x.n);
  // the cursor stays on the same row when the list changes
  if (o.rowKey && st.id != null) { const i = dataItems.findIndex(x => o.rowKey(x.r) === st.id); if (i >= 0) st.r = i; }
  st.r = Math.max(0, Math.min(st.r || 0, dataItems.length - 1));

  // PHONE: CARDS (owner, 30/12/2026, phone review step 3: "Still there are places where full data grid is showing - replace
  // with small grid with cards"): on a phone every grid (not the statements, o.sl === false; not o.phoneTable) is drawn as
  // cards: the name column (class nm / headed Customer, else the first column after #) as the title, the other columns
  // as small label / value pairs (empty ones left out), "Open ›" = what Enter opened (o.onRow); group headings = section
  // titles, totals = a summary card; 40 at a time, "Show more" adds 40. Column search / keys are for the laptop.
  if (window.innerWidth / (window.appZoom || 1) < 761 && o.sl !== false && !o.phoneTable) {
    const nmI = Math.max(0, cols.findIndex(c => c.cls === "nm" || /^Customer/.test(String(c.t || ""))) >= 0 ? cols.findIndex(c => c.cls === "nm" || /^Customer/.test(String(c.t || ""))) : cols.findIndex(c => c.cls !== "gd-sl"));
    const isE = v => v == null || v === "" || v === false || (Array.isArray(v) && v.every(isE));
    const tiny = c => String(c.t || "").length <= 2 && !c.num;   // a tick / mark column (✓): beside the name, not a pair
    const pairs = (r, n) => cols.map((c, i) => { if (i === nmI || c.cls === "gd-sl" || !c.t || slLike(c) || tiny(c)) return null; const v = c.v(r, n); if (isE(v)) return null;
      return h("div", { class: "lc-p" + (c.num ? " n" : "") + (c.sens ? " sens" : "") }, h("span", { class: "lc-k" }, c.t), h("span", { class: "lc-v " + (typeof c.cls === "function" ? c.cls(r) || "" : c.cls || "") }, v)); }).filter(Boolean);
    const extra = r => cols.filter(c => !c.t && c.v).map(c => c.v(r, 0)).filter(v => !isE(v));   // the untitled action column (masters' buttons)
    const shown = st.cardN || 40, out = []; let k = 0;
    for (const x of items) {
      if (x.grp) { if (k < shown) out.push(h("div", { class: "lc-grp" }, x.text)); continue; }
      if (x.tot) { if (k < shown) out.push(h("div", { class: "card lc-card lc-tot" }, h("div", { class: "lc-ps" }, pairs(x.r, "")))); continue; }
      if (k++ >= shown) continue;
      const r = x.r, nm = cols[nmI] ? cols[nmI].v(r, x.n) : "";
      out.push(h("div", { class: "card lc-card" + (o.rowCls ? " " + (o.rowCls(r) || "") : "") },
        h("div", { class: "lc-hd" }, cols.filter(c => tiny(c) && !slLike(c) && c.t).map(c => c.v(r, x.n)), h("span", { class: "lc-sl s" }, String(x.n) + "."), h("div", { class: "lc-nm" }, nm),
          o.onRow ? h("button", { class: "lc-open", onclick: () => o.onRow(r) }, "Open \u203A") : null),
        h("div", { class: "lc-ps" }, pairs(r, x.n)), extra(r).length ? h("div", { class: "lc-x" }, extra(r)) : null,
        cardLoan && r && r.loan_id && !r._k && !r._tot && !o.noLoanLink ? h("div", { class: "lc-x" }, cardLoan(r)) : null));
    }
    const tot0p = o.total && data.length ? o.total(data, data !== o.rows) : null, totp = Array.isArray(tot0p) ? tot0p : tot0p ? [tot0p] : [];
    return h("div", { class: "lc-list gd-cards" + (o.wcls ? " " + o.wcls : "") },
      o.title ? h("div", { class: "s lc-cnt" }, o.title, " · " + dataItems.length) : h("div", { class: "s lc-cnt" }, dataItems.length + (dataItems.length === 1 ? " line" : " lines")),
      out, !dataItems.length ? h("div", { class: "s" }, "Nothing to show.") : null,
      k > shown ? h("button", { class: "btn sec lc-more", onclick: e => { st.cardN = shown + 40; const n = grid(h, st, o0); e.currentTarget.closest(".gd-cards").replaceWith(n); } }, "Show " + Math.min(40, k - shown) + " more · " + (k - shown) + " left") : null,
      totp.map(t => h("div", { class: "card lc-card lc-tot" }, h("div", { class: "lc-ttl" }, "Total"), h("div", { class: "lc-ps" }, pairs(t, "")))));
  }
  const fz = o.freeze || 0;
  const cellCls = (c, i, r) => [c.num ? "n" : "", i < fz ? "gd-fz" : "", c.sens ? "sens" : "", typeof c.cls === "function" ? c.cls(r) || "" : c.cls || ""].join(" ").trim() || null;
  const lead = Math.max(1, cols.findIndex(c => c.num) < 0 ? cols.length : cols.findIndex(c => c.num));   // heading width
  const rowEls = [], trs = [], rowAt = [];   // rowEls: data rows; trs: every body row in order; rowAt[k] = rowEls[k]'s place in trs
  const box = h("div", { class: "gd-box", tabindex: "0", "data-k": "grid-" + o.key, role: "grid", "aria-rowcount": String(dataItems.length) });
  const tbody = h("tbody", {}, items.map(x => {
    // a heading covers only the name columns before the first figure column; each figure column keeps its own (empty)
    // cell, so the up-and-down column lines run unbroken past the headings (owner: "the lines are cut like this")
    if (x.grp) return trs[trs.push(h("tr", { class: "grp" }, h("td", { colspan: lead }, h("span", { class: "gd-gt" }, x.text)),
      cols.slice(lead).map((c, j) => h("td", { class: [c.num ? "n" : "", lead + j < fz ? "gd-fz" : "", c.sens ? "sens" : ""].join(" ").trim() || null })))) - 1];
    if (x.tot) return trs[trs.push(h("tr", { class: "tot" }, cols.map((c, i) => h("td", { class: cellCls(c, i, x.r) }, c.v(x.r, ""))))) - 1];
    const k = rowEls.length;
    const tr = h("tr", { class: "gd-r" + (o.rowCls ? " " + (o.rowCls(x.r) || "") : "") },
      cols.map((c, i) => h("td", { class: cellCls(c, i, x.r), "data-c": String(i), onclick: () => click(k, i) }, c.v(x.r, x.n))));
    rowEls.push(tr); rowAt.push(trs.length); trs.push(tr); return tr;
  }));
  const fRow = st.find && h("tr", { class: "gd-find" }, cols.map((c, i) => h("th", { class: i < fz ? "gd-fz" : null },
    c.k === false ? null : h("input", { value: st.flt[i] || "", "data-k": "gridf-" + o.key + "-" + i, placeholder: c.num ? "> 1000" : "🔍",
      title: c.num ? "Type a figure, or > < >= <= = with a figure (> 5000)" : "Type words found in this column",
      oninput: e => { st.flt[i] = e.target.value; clearTimeout(st.t); st.t = setTimeout(() => redraw(e.target), 250); },
      onkeydown: e => { if (e.key === "Enter" || e.key === "ArrowDown") { e.preventDefault(); box.focus(); }
        // Esc empties the search; an empty one = the screen's Esc (one step back)
        if (e.key === "Escape" && st.flt[i]) { e.preventDefault(); e.stopPropagation(); st.flt[i] = ""; redraw(); } } }))));
  const tot0 = o.total && data.length ? o.total(data, data !== o.rows) : null;
  const tot = Array.isArray(tot0) ? (tot0.length ? tot0 : null) : tot0 ? [tot0] : null;   // one or more total rows
  // the column-heading row (the lines o.ctx / o.cap above it span the whole table)
  const headRow = () => [...table.tHead.rows].find(r => !r.classList.contains("gd-cap")) || table.tHead.rows[0];
  const table = h("table", { class: "gd-t" + (o.tcls ? " " + o.tcls : "") },
    // o.cap / o.capFoot (Loan ledger, owner: "heading 2 lines, footer also two lines within the frame"): lines across the
    // whole table, above the column headings and under the totals, inside the grid's frame
    // o.ctx (owner: "give the heading about the branch explicitly; in every report one line like Branch: ... A/C: ..."):
    // ONE line on top of every report grid saying whose figures these are: [[label, value], ...] (ctxLine / coCtx)
    // NO SEPARATE LINE WHEN THERE IS A HEADING (owner: "heading lines: just add the company name; a separate heading is not
    // required; if there is no heading, simply the company name"): with o.cap the company (o.ctx) goes at the start of its
    // first line, "COMPANY · <heading>"; without, the o.ctx line stays on its own (just the name)
    h("thead", {}, o.ctx && !(o.cap && o.cap.length) ? h("tr", { class: "gd-cap gd-ctx" }, h("th", { colspan: cols.length }, ctxLine(h, o.ctx))) : null,
      (o.cap || []).map((x, k) => h("tr", { class: "gd-cap" }, h("th", { colspan: cols.length }, k === 0 && o.ctx ? h("div", { class: "gd-capco" }, ctxLine(h, o.ctx), h("span", { class: "s" }, "·"), x) : x))), h("tr", {}, cols.map((c, i) => h("th", { class: [c.num ? "n" : "", i < fz ? "gd-fz" : "", c.drill ? "gd-dr" : "", c.sens ? "sens" : "", c.hcls || ""].join(" ").trim() || null,
      title: [c.tip, c.drill ? "Enter: " + (c.dt || "details") : null].filter(Boolean).join(" · ") || null, style: c.w ? "min-width:" + c.w : null }, c.t))), fRow),
    tbody,
    (tot || o.capFoot) && h("tfoot", {}, (tot || []).map(t => h("tr", { class: "tot" }, cols.map((c, i) => h("td", { class: cellCls(c, i, t) }, c.v(t, ""))))),
      (o.capFoot || []).map(x => h("tr", { class: "gd-capf" }, h("td", { colspan: cols.length }, x)))));
  box.append(table);
  if (!dataItems.length) box.append(h("div", { class: "s gd-none" }, fl.length ? "No line matches the column search." : "Nothing to show."));

  const where = h("span", { class: "gd-where" });
  // FIND IN THE CURRENT COLUMN (owner: "no search button; search should be interactive in the current column: if I type
  // it should go to that record"): a box in the bar; each letter moves the cursor to the first line (from the cursor)
  // whose cell in the cursor's column starts with what is typed (else contains it); Enter = the next such line;
  // ↑ ↓ / Esc go back to the grid (Esc also empties it). Typing a letter in the grid starts typing here.
  const findBox = h("input", { class: "gd-q", "data-k": "gdq-" + o.key, value: st.q || "", autocomplete: "off", spellcheck: "false",
    title: "Type to go to the line · Enter = next · Esc = back to the grid",
    oninput: e => { st.q = e.target.value; find(0); },
    onkeydown: e => { const k = e.key;
      if (k === "Enter") { e.preventDefault(); find(1); }
      else if (k === "Escape" && findBox.value) { e.preventDefault(); e.stopPropagation(); st.q = ""; findBox.value = ""; paint(false); box.focus({ preventScroll: true }); }
      else if (k === "ArrowDown" || k === "ArrowUp") { e.preventDefault(); box.focus({ preventScroll: true }); go(st.r + (k === "ArrowDown" ? 1 : -1)); }
      else if (k === "Tab") { e.preventDefault(); box.focus({ preventScroll: true }); } } });
  const btn = (t, tip, f) => h("button", { class: "mini gd-nav", title: tip, onclick: () => { f(); box.focus(); } }, t);
  // the bar: the report's title (o.title) on the left, then small buttons (their tips name them and their keys).
  // GRID BAR setting (owner: "make this line / symbols optional, the user knows how to navigate"; App setting `tbbar`,
  // styles.css GRID BAR): full = all of it; slim = title, Find box and ✕ Clear; off = no line, the Find box floats in
  // the grid's corner only while typing (typing a letter in the grid still starts it)
  const bar = h("div", { class: "gd-bar noprint" },
    o.title ? h("span", { class: "gd-title" }, o.title) : null,
    btn("⤒", "First line (Ctrl+Home)", () => go(0)), btn("⇞", "A page up (PgUp)", () => go(st.r - page())),
    btn("⇟", "A page down (PgDn)", () => go(st.r + page())), btn("⤓", "Last line (Ctrl+End)", () => go(dataItems.length - 1)),
    findBox,
    fl.length ? h("button", { class: "mini", title: "Clear every column search", onclick: () => { st.flt = {}; redraw(); } }, "✕ Clear") : null,
    o.help ? h("button", { class: "mini gd-kb" + (st.help ? " on" : ""), title: "Keys and what Enter opens", onclick: () => { st.help = !st.help; redraw(); } }, "⌨ Keys") : null,
    where);
  const help = o.help && st.help ? h("div", { class: "s gd-help noprint" }, o.help) : null;
  const wrap = h("div", { class: "gd" + (o.wcls ? " " + o.wcls : "") }, bar, help, box);

  // ----- cursor -----
  const curCell = () => rowEls[st.r] && rowEls[st.r].children[st.c];
  let onTr = null, onTd = null;
  function paint(scroll) {
    if (scroll) show(rowAt[st.r]);   // a long list: the cursor's line is drawn before it is measured
    const tr = rowEls[st.r], td0 = tr && tr.children[st.c];
    if (onTr !== tr) { if (onTr) onTr.classList.remove("gd-cur"); if (tr) tr.classList.add("gd-cur"); onTr = tr; }
    if (onTd !== td0) { if (onTd) onTd.classList.remove("gd-cc"); if (td0) td0.classList.add("gd-cc"); onTd = td0; }
    box.dataset.cc = String(st.c);   // the cursor's column (the statements mark only that side: styles.css ONE SIDE AT A TIME)
    const x = dataItems[st.r]; if (x && o.rowKey) st.id = o.rowKey(x.r);
    const c = cols[st.c], d = x && c.drill && c.drill(x.r);
    findBox.placeholder = "🔍 Find in " + c.t;
    findBox.classList.toggle("miss", !!(st.q && st.miss));
    where.textContent = (dataItems.length ? "Line " + (st.r + 1) + " of " + dataItems.length : "No lines") + " · " + c.t +
      (x && (d || o.onRow) ? " · Enter = " + (d ? c.dt || "details" : o.rowDt || "details") : "");
    if (scroll && tr) {   // keep the cursor in view (not under the frozen heads / totals / columns)
      const td = tr.children[st.c], hd = table.tHead ? table.tHead.offsetHeight : 0, ft = table.tFoot ? table.tFoot.offsetHeight : 0;
      const Z = box.scrollHeight / Math.max(1, table.offsetHeight) || 1;   // the grid may be drawn smaller (rf classes)
      const top = tr.offsetTop * Z, bot = top + tr.offsetHeight * Z;
      if (top - hd * Z < box.scrollTop) box.scrollTop = top - hd * Z;
      else if (bot > box.scrollTop + box.clientHeight - ft * Z) box.scrollTop = bot - box.clientHeight + ft * Z;
      if (td && st.c >= fz) { let fw = 0; for (let i = 0; i < fz; i++) fw += tr.children[i].offsetWidth * Z;
        const l = td.offsetLeft * Z, r = l + td.offsetWidth * Z;
        if (l - fw < box.scrollLeft) box.scrollLeft = l - fw; else if (r > box.scrollLeft + box.clientWidth) box.scrollLeft = r - box.clientWidth; }
    }
  }
  const page = () => { const tr = rowEls.find(t => t.isConnected); const Z = box.scrollHeight / Math.max(1, table.offsetHeight) || 1;
    return Math.max(1, Math.floor(box.clientHeight / Math.max(18, (tr ? tr.offsetHeight : 28) * Z)) - 3); };
  // o.cellOk(row, col) (the statements): a line with nothing in that column is skipped; the cursor stops at the side's last line
  const go = (r, c) => { if (!dataItems.length) return; const was = st.r; st.r = Math.max(0, Math.min(r, dataItems.length - 1)); if (c != null) st.c = Math.max(0, Math.min(c, cols.length - 1));
    if (o.cellOk && !o.cellOk(dataItems[st.r].r, st.c)) { let k = st.r; const d = st.r >= was ? -1 : 1;
      while (k >= 0 && k < dataItems.length && !o.cellOk(dataItems[k].r, st.c)) k += d;
      if (k < 0 || k >= dataItems.length) { k = st.r; while (k >= 0 && k < dataItems.length && !o.cellOk(dataItems[k].r, st.c)) k -= d; }
      if (k >= 0 && k < dataItems.length) st.r = k; }
    paint(true); };
  const drill = () => { const x = dataItems[st.r]; if (!x) return; const c = cols[st.c], d = c.drill && c.drill(x.r);
    if (d) d(); else if (o.onRow) o.onRow(x.r); };
  // a click marks the cell; a second click on the same cell (or Enter) opens it
  function click(k, i) { const again = st.clk === k + ":" + i; go(k, i); st.clk = k + ":" + i; box.focus({ preventScroll: true }); if (again) { st.clk = null; drill(); } }
  function toggleFind() { st.find = !st.find; redraw(null, st.find ? "gridf-" + o.key + "-" + st.c : null); }
  // the grid draws itself again (a column search changed) without redrawing the whole screen
  function redraw(fromInput, focusK) {
    const k = focusK || (fromInput && fromInput.dataset.k), pos = fromInput ? fromInput.selectionStart : null;
    const n = grid(h, st, o0); wrap.replaceWith(n);
    const f = k && n.querySelector('[data-k="' + k + '"]');
    if (f) { f.focus(); if (pos != null) f.setSelectionRange(pos, pos); } else n.querySelector(".gd-box").focus();
  }
  // the first line from the cursor (step 0 = the cursor's own line counts, 1 = the next one) whose cell starts with
  // the typed text, else contains it
  function find(step) {
    const q = lo(st.q || "").trim(), n = dataItems.length; st.miss = false;
    if (!q || !n) return paint(false);
    const c = cols[st.c];
    const hit = test => { for (let j = step; j < n + step; j++) { const i = (st.r + j) % n; if (test(lo(txtOf(c, dataItems[i].r)))) return i; } return -1; };
    const sq = x => x.replace(/[\s.\-_,/&'()]+/g, "");
    let i = hit(t => t.startsWith(q)); if (i < 0) i = hit(t => sq(t).startsWith(sq(q))); if (i < 0) i = hit(t => textHas(t, q));
    if (i >= 0) go(i); else { st.miss = true; paint(false); }
  }
  box.addEventListener("keydown", e => {
    if (e.target !== box) return;
    st.clk = null;
    const k = e.key, ctl = e.ctrlKey || e.metaKey;
    let done = true;
    if (k === "ArrowDown") go(st.r + 1);
    else if (k === "ArrowUp") go(st.r - 1);
    else if (k === "ArrowRight") go(st.r, st.c + 1);
    else if (k === "ArrowLeft") go(st.r, st.c - 1);
    else if (k === "PageDown") go(ctl ? dataItems.length - 1 : st.r + page());
    else if (k === "PageUp") go(ctl ? 0 : st.r - page());
    else if (k === "Home") ctl ? go(0) : go(st.r, 0);
    else if (k === "End") ctl ? go(dataItems.length - 1) : go(st.r, cols.length - 1);
    else if (k === "Enter") drill();
    else if (ctl && (k === "f" || k === "F")) toggleFind();
    else if (k.length === 1 && !ctl && !e.altKey && k !== " ") { st.q = k; findBox.value = k; findBox.focus({ preventScroll: true }); find(0); }
    else done = false;
    if (done) { e.preventDefault(); e.stopPropagation(); }
  });

  // after it is on screen: freeze the first columns, fit the width (smaller steps), fill the height to the window bottom
  const fit = () => {
    if (!box.isConnected) return;
    full();   // measure with every line in place
    box.classList.remove("rf1", "rf2", "rf3", "rf4");
    for (const c of ["rf1", "rf2", "rf3", "rf4"]) { if (box.scrollWidth <= box.clientWidth + 1) break; box.classList.remove("rf1", "rf2", "rf3", "rf4"); box.classList.add(c); }
    // frozen columns: each one's left edge = the widths of the frozen columns before it
    const hr = headRow(); let left = 0;
    for (let i = 0; i < fz; i++) { const w = hr.children[i].offsetWidth;
      table.querySelectorAll("tr > :nth-child(" + (i + 1) + ").gd-fz").forEach(td => { td.style.left = left + "px"; });
      left += w; }
    if (table.tHead.rows[1]) for (const th of table.tHead.rows[1].children) th.style.top = hr.offsetHeight + "px";
    // several total rows: each sticks above the ones under it
    if (table.tFoot) { let b = 0; for (const tr of [...table.tFoot.rows].reverse()) { for (const td of tr.children) td.style.bottom = b + "px"; b += tr.offsetHeight; } }
    // height: down to the bottom of the page area (measured, so the text size / zoom is taken into account)
    const main = box.closest(".main");
    // o.natural (Loan detail's side-by-side grids): every line shows, the page scrolls instead (no inner scroll bar)
    if (o.natural) box.style.maxHeight = "none";
    else if (main && window.innerWidth > 760 && getComputedStyle(main).overflowY !== "visible") {
      const want = main.getBoundingClientRect().bottom - box.getBoundingClientRect().top - 10;
      const ratio = (box.getBoundingClientRect().height / Math.max(1, box.offsetHeight)) || 1;   // screen px per CSS px (text size)
      box.style.maxHeight = Math.max(200, want / ratio) + "px";
    }
    virt();
    paint(true);
    // a natural grid beside another (Loan detail) may be measured before its neighbour has its width: once more next frame
    if (o.natural && !st.refit && box.scrollWidth > box.clientWidth + 1) { st.refit = 1; requestAnimationFrame(() => { fit(); st.refit = 0; }); }
    // the cursor starts in the grid when nothing else has it (laptop), like the old TBrowse screen
    const a = document.activeElement; if (window.innerWidth > 760 && (!a || a === document.body)) box.focus({ preventScroll: true });
  };
  // LONG LISTS DRAW ONLY WHAT IS IN VIEW (owner, a company with many loans: "check scrolling, it is taking long time; no
  // backend process on scrolling required"; like the old TBrowse, which drew only the screen's lines): every line is
  // built and drawn once to measure the column widths and each line's height; then the widths are fixed (colgroup +
  // table-layout fixed) and only about 100 lines around the view stay in the table, between two spacer rows of the
  // measured height. Scrolling, the arrows and Find swap lines in and out (no data is fetched). Print puts every line
  // back. Short lists (VMIN lines or fewer) stay as they are.
  table._allRows = trs;   // Export to Excel (excel.js) takes every row, also the ones not drawn
  const VMIN = 150, PAD = 50;
  let V = null;   // { tops, hts, s, e }: each body row's top and height (CSS px of the table), the drawn range s..e
  const spacer = hgt => h("tr", { class: "gd-sp", "aria-hidden": "true" }, h("td", { colspan: cols.length, style: "height:" + hgt + "px;padding:0;border:0;background:none" }));
  function full() {
    if (!V) return; V = null;
    table.style.tableLayout = ""; table.style.width = ""; const cg = table.querySelector("colgroup"); if (cg) cg.remove();
    tbody.replaceChildren(...trs);
  }
  function virt() {
    if (trs.length <= VMIN || !window.matchMedia || window.matchMedia("print").matches) return;
    const tops = trs.map(t => t.offsetTop), hts = trs.map(t => t.offsetHeight);
    const ws = [...headRow().children].map(th => th.getBoundingClientRect().width / ((table.getBoundingClientRect().width / Math.max(1, table.offsetWidth)) || 1));
    table.prepend(h("colgroup", {}, ws.map(w => h("col", { style: "width:" + w + "px" }))));
    table.style.width = table.offsetWidth + "px"; table.style.tableLayout = "fixed";
    V = { tops, hts, s: -1, e: -1 };
    draw(0, Math.min(trs.length - 1, 2 * PAD));
  }
  // draw body rows a..b (spacers above and below; the stripes keep their odd / even place)
  function draw(a, b) {
    if (!V) return; a = Math.max(0, a); b = Math.min(trs.length - 1, b);
    if (a === V.s && b === V.e) return;
    const end = V.tops[trs.length - 1] + V.hts[trs.length - 1], top = V.tops[a] - V.tops[0], bot = end - (V.tops[b] + V.hts[b]);
    const lead = a % 2 === 0 ? [spacer(top), spacer(0)] : [spacer(top)];
    tbody.replaceChildren(...lead, ...trs.slice(a, b + 1), spacer(bot));
    V.s = a; V.e = b;
  }
  // body row j drawn (with PAD lines either side)
  function show(j) { if (!V || j == null) return; if (j < V.s + 5 || j > V.e - 5) draw(j - PAD, j + PAD); }
  // scrolling: draw the lines that came into view
  let sq = 0;
  box.addEventListener("scroll", () => { if (!V || sq) return; sq = requestAnimationFrame(() => { sq = 0; if (!V) return;
    const Z = box.scrollHeight / Math.max(1, table.offsetHeight) || 1, y = box.scrollTop / Z, y2 = y + box.clientHeight / Z;
    let lo = 0, hi = trs.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (V.tops[m] + V.hts[m] < y) lo = m + 1; else hi = m; }
    let last = lo; while (last < trs.length - 1 && V.tops[last] < y2) last++;
    if (lo < V.s + 5 && V.s > 0 || last > V.e - 5 && V.e < trs.length - 1) draw(lo - PAD, last + PAD); }); }, { passive: true });
  // print: every line on paper, then back to the view
  const onPrint = () => { if (!box.isConnected) { window.removeEventListener("beforeprint", onPrint); return; } full(); };
  const afterPrint = () => { if (!box.isConnected) { window.removeEventListener("afterprint", afterPrint); return; } requestAnimationFrame(fit); };
  if (trs.length > VMIN) { window.addEventListener("beforeprint", onPrint); window.addEventListener("afterprint", afterPrint); }
  requestAnimationFrame(fit);
  const onResize = () => { if (!box.isConnected) { window.removeEventListener("resize", onResize); return; } clearTimeout(st.rt); st.rt = setTimeout(fit, 150); };
  window.addEventListener("resize", onResize);
  return wrap;
}

// THE STANDARD FILTER BAR: the everyday filters in one row; the rarely used ones behind "⋯ More" (says how many are
// not at their usual value); Print at the end. main / more: filter elements (label + box).
export function filterBar(h, { main, more, open, onToggle, moreSet, extra }) {
  const hasMore = more && more.filter(Boolean).length;
  return h("div", { class: "card noprint rp-ctl gd-fb" },
    h("div", { class: "row lr-ctl" }, main,
      hasMore ? h("button", { class: "mini gd-more-btn" + (open ? " on" : ""), title: "More filters", onclick: onToggle },
        "⋯ More" + (moreSet ? " · " + moreSet + " set" : "")) : null,
      h("span", { class: "grow" }), extra),
    hasMore && open ? h("div", { class: "row lr-ctl gd-more" }, more) : null);
}
