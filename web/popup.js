// THE STANDARD POP-UP / DRILL-DOWN (owner: "keep this screen / style in the project; in any report I will ask you to pop up
// like this or drill down"): the Collections "Dues · <customer>" sheet is the model. A small sheet over the screen (the
// screen stays visible around it), in this order:
//   title  "<What> · <whose>"                 bold, the ✕ close button on the right (Esc closes, a tap outside closes)
//   sub    one quiet line of context          "Loan Date: 27/07/2026 · 10,00,000 · 14D · as on 22/12/2026"
//   chips  the key figures in one line        "Paid 8/10 · Overdue 2,00,000 (2) · Balance 2,00,000" (bad in red)
//   table  compact rows, figures right-aligned, a Total row in bold; row classes: done (muted), late (red), today (shaded)
//   note   an optional small line under it
// popup(h, { title, sub, chips: [[label, value, "neg"?]], cols: [{ t, n?, cls? }], rows: [{ cls?, cells: [...] }],
//            foot: [...cells] , empty, note, body, onClose, esc = true, wide, cls (extra sheet class) })
// `body` replaces chips / table when the content is something else (loading text, an error).
// SEARCH THAT IGNORES SPACES AND DOTS (owner: "in every search: V M Builders - VM not searching"): every word typed must
// be in the text, either as typed or with the spaces / dots / dashes of both left out ("vm" finds "V M Builders",
// "v.m" and "vmb" too). Used by every search box: pick lists, pop-ups, the grid's find and column search, masters, companies.
const squash = s => String(s == null ? "" : s).toLowerCase().replace(/[\s.\-_,/&'()]+/g, "");
export function textHas(text, q) {
  const t = String(text == null ? "" : text).toLowerCase(), ql = String(q == null ? "" : q).toLowerCase().trim();
  if (!ql) return true;
  if (t.includes(ql)) return true;
  const ts = squash(t);
  if (ts.includes(squash(ql))) return true;
  return ql.split(/\s+/).every(w => t.includes(w) || ts.includes(squash(w)));
}
export function popup(h, o) {
  const close = () => o.onClose && o.onClose();
  const th = c => h("th", { class: [c.n ? "n" : "", c.cls || ""].join(" ").trim() || null }, c.t);
  const td = (c, v) => h("td", { class: [c && c.n ? "n" : "", c && c.cls || ""].join(" ").trim() || null }, v == null ? "" : v);
  // SL.NO AND LINE IN EVERY LIST (owner, 30/12/2026: "All the list add line in the last. Also check all the lists - add
  // Slno. (Make these two without impacting the visibility)"): a list of 2 or more rows gets a small "#" column first
  // (not when it already has one: #, No, Sl.No or a line-number column; o.sl === false = none); rows that carry `line`
  // (the customer's line) get a small muted "Line" column last. Both narrow and quiet (.cp-sl / .cp-line).
  const slLike = c => /^(#|no\.?|sl\.?\s*no\.?|s\.?\s*no\.?)$/i.test(String(c.t || "").trim()) || (c.n && /^line$/i.test(String(c.t || "")));
  const addSl = !!(o.rows && o.rows.length > 1 && o.sl !== false && !(o.cols || []).some(slLike));
  const addLn = !!(o.rows && o.rows.some(r => r.line !== undefined) && !(o.cols || []).some(c => /^line/i.test(String(c.t || ""))));
  const cols = (addSl ? [{ t: "#", cls: "cp-sl" }] : []).concat(o.cols || [], addLn ? [{ t: "Line", cls: "cp-line" }] : []);
  const cellsOf = (r, i) => (addSl ? [String(i + 1)] : []).concat(r.cells, addLn ? [r.line || ""] : []);
  const footOf = f => (addSl ? [""] : []).concat(f, addLn ? [""] : []);
  const table = o.rows && (o.rows.length ? h("table", { class: "cp-t" },
      h("thead", {}, h("tr", {}, cols.map(th))),
      h("tbody", {}, o.rows.map((r, k) => h("tr", { class: r.cls || null }, cellsOf(r, k).map((v, i) => td(cols[i], v))))),
      o.foot && h("tfoot", {}, h("tr", {}, footOf(o.foot).map((v, i) => td(cols[i], v)))))
    : h("div", { class: "s" }, o.empty || "Nothing to show."));
  const chips = o.chips && o.chips.length && h("div", { class: "cp-chips" },
    o.chips.filter(Boolean).map(([l, v, cls]) => h("span", { class: cls || null }, l + " ", h("b", {}, v))));
  const el = h("div", { class: "modal", onclick: e => { if (e.target === e.currentTarget) close(); } },
    h("div", { class: "sheet cpop" + (o.wide ? " wide" : "") + (o.cls ? " " + o.cls : "") },
      h("div", { class: "cp-hd" }, h("b", {}, o.title), h("span", { class: "grow" }), h("button", { class: "mini", onclick: close, title: "Close (Esc)" }, "✕")),
      o.sub && h("div", { class: "s cp-sub" }, o.sub),
      o.body ? (o.keepChips ? [chips, o.body] : o.body) : [chips, table],
      o.note && h("div", { class: "s cp-note" }, o.note)));
  if (o.esc !== false) {   // Esc closes; the listener goes when the sheet leaves the screen
    const key = e => { if (!el.isConnected) { document.removeEventListener("keydown", key, true); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); document.removeEventListener("keydown", key, true); close(); } };
    setTimeout(() => document.addEventListener("keydown", key, true), 0);
  }
  return el;
}

// PICK POP-UP (owner: "customer selection like this pop-up; no navigation buttons, full lines scrolling; once Enter or a click,
// close the pop-up and load the details into the entry form; the same for all edits (masters, loans ...)"):
// the same look as popup(); a search box (the cursor in it), every row in one table that scrolls by itself (the heads stay),
// ↑ ↓ PgUp PgDn Ctrl+Home Ctrl+End move, Enter / a tap = onPick(row) AFTER the pop-up has closed, Esc / ✕ / a tap outside close.
// Drawn outside the screen's render, so typing never redraws the screen.
// pickPop(h, { title, cols: [{ t, n?, v(row) }], rows, find(row) -> text, onPick, onClose, rowCls(row), extra (header element),
//              act(row) -> element (last cell), placeholder, back: [label, fn] (a "‹ ..." button), what: [one, many] })
export function pickPop(h, o) {
  document.querySelectorAll(".mpick").forEach(x => x._close && x._close(true));
  // o.query: start with this text in the search box (a letter typed on the field that opened it); o.start(row): the row
  // the cursor starts on (the value chosen now); o.extra: an element, or a function (close) -> element for a header button
  let q = o.query || "", cur = 0, list = [], rows = o.rows || [];
  const tbody = h("tbody"), count = h("span", { class: "s" });
  const search = h("input", { class: "mp-q", placeholder: o.placeholder || "Search · ↑ ↓ choose · Enter = open", value: q, oninput: () => { q = search.value; cur = 0; draw();
    // o.best(row, text): the row the cursor goes to while searching (e.g. the company itself, not the one shown with it)
    if (o.best && q.trim()) { const k = list.findIndex(r => o.best(r, q.trim().toLowerCase())); if (k >= 0) { cur = k; mark(true); } } } });
  const wrap = h("div", { class: "mp-wrap" }, h("table", { class: "cp-t mp-t" },
    h("thead", {}, h("tr", {}, o.cols.map(c => h("th", { class: c.n ? "n" : null }, c.t)), o.act && h("th", {}, ""))), tbody));
  const mark = scroll => { [...tbody.children].forEach((tr, i) => tr.classList.toggle("on", i === cur));
    if (scroll) { const tr = tbody.children[cur]; if (tr) tr.scrollIntoView({ block: "nearest" }); } };
  // o.skip(row): a row shown but not chosen (a heading); ↑ ↓ step over it, a tap does nothing
  const skip = r => !!(o.skip && r && o.skip(r));
  const choose = r => { if (skip(r)) return; close(true); o.onPick && o.onPick(r); };
  function draw() {
    const ql = q.trim().toLowerCase();
    list = rows.filter(r => !ql || textHas(o.find ? o.find(r) : o.cols.map(c => c.v(r)).join(" "), ql));
    if (cur >= list.length) cur = Math.max(0, list.length - 1);
    if (skip(list[cur])) { const k = list.findIndex((r, i) => i > cur && !skip(r)); if (k >= 0) cur = k; }
    tbody.replaceChildren(...(list.length ? list.map((r, i) => h("tr", { class: (o.rowCls && o.rowCls(r)) || null, onclick: () => { cur = i; choose(r); } },
        o.cols.map(c => { const v = c.v(r); return h("td", { class: c.n ? "n" : null }, v == null ? "" : v); }),
        o.act && h("td", { class: "n", onclick: e => e.stopPropagation() }, o.act(r, draw))))
      : [h("tr", {}, h("td", { colspan: o.cols.length + 1, class: "s" }, q ? "Nothing matches the search." : "Nothing here yet."))]));
    const [one, many] = o.what || ["line", "lines"];
    const nn = list.filter(r => !skip(r)).length;
    count.textContent = nn + " " + (nn === 1 ? one : many);
    mark(true);
  }
  const keys = e => {
    if (!el.isConnected) { document.removeEventListener("keydown", keys, true); return; }
    if ([...document.querySelectorAll(".modal")].pop() !== el) return;   // something is open on top
    const page = Math.max(1, Math.floor(wrap.clientHeight / 34) - 1);
    const mv = n => { e.preventDefault(); e.stopPropagation(); const d = n < cur ? -1 : 1; n = Math.max(0, Math.min(list.length - 1, n));
      while (skip(list[n]) && n + d >= 0 && n + d < list.length) n += d;
      if (skip(list[n])) { while (skip(list[n]) && n - d >= 0 && n - d < list.length) n -= d; }
      cur = n; mark(true); };
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "ArrowDown") mv(cur + 1); else if (e.key === "ArrowUp") mv(cur - 1);
    else if (e.key === "PageDown") mv(cur + page); else if (e.key === "PageUp") mv(cur - page);
    else if (e.key === "Home" && e.ctrlKey) mv(0); else if (e.key === "End" && e.ctrlKey) mv(list.length - 1);
    else if (e.key === "Enter" && list[cur]) { e.preventDefault(); e.stopPropagation(); choose(list[cur]); }
  };
  function close(picked) { el.remove(); document.removeEventListener("keydown", keys, true); if (!picked && o.onClose) o.onClose(); }
  const el = h("div", { class: "modal mpick", onclick: e => { if (e.target === e.currentTarget) close(); } },
    h("div", { class: "sheet cpop mp-sheet" },
      h("div", { class: "cp-hd" }, h("b", {}, o.title), h("span", { class: "grow" }),
        o.back && h("button", { class: "back-btn", onclick: () => { close(true); o.back[1](); } }, o.back[0]),
        (typeof o.extra === "function" ? o.extra(() => close(true)) : o.extra) || null, h("button", { class: "mini", onclick: () => close(), title: "Close (Esc)" }, "✕")),
      h("div", { class: "cp-sub mp-bar" }, search, count),
      wrap));
  el._close = close;
  document.body.append(el);
  document.addEventListener("keydown", keys, true);
  if (o.start) { const ql = q.trim().toLowerCase(), m = rows.filter(r => !ql || textHas(o.find ? o.find(r) : "", ql)); const k = m.findIndex(o.start); if (k > 0) cur = k; }
  // ONLY AS WIDE AS ITS COLUMNS (owner: "a sleek pop-up with no dragging columns, the needed width only"): the sheet is
  // measured once with every row in it, then keeps that width, so it does not jump while a search narrows the list
  const sheet = el.firstChild, q0 = q;
  // the width of ALL the rows, fixed so a search does not make it jump; measured again when figures that come later
  // (the customers' loan chips, the A/C heads' entries / balances) arrive, so the last column is never cut
  const fitW = () => { const q1 = q; q = ""; sheet.style.width = ""; draw();
    sheet.style.width = Math.ceil(sheet.getBoundingClientRect().width / ((parseFloat(getComputedStyle(document.body).zoom) || 1))) + "px"; q = q1; };
  fitW();
  q = q0; draw(); search.focus();
  // whole rows only: web/rows.js (every list box of the app)
  return { setRows: r => { rows = r || []; draw(); }, redraw: () => { if (sheet._rd) return; sheet._rd = requestAnimationFrame(() => { sheet._rd = 0; if (!sheet.isConnected) return; fitW(); draw(); }); }, close: () => close(true) };
}
