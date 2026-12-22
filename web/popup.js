// THE STANDARD POP-UP / DRILL-DOWN (owner: "keep this screen / style in the project; in any report I will ask you to pop up
// like this or drill down"): the Collections "Dues · <customer>" sheet is the model. A small sheet over the screen (the
// screen stays visible around it), in this order:
//   title  "<What> · <whose>"                 bold, the ✕ close button on the right (Esc closes, a tap outside closes)
//   sub    one quiet line of context          "Loan of 27/07/2026 · 10,00,000 · 14D · as on 22/12/2026"
//   chips  the key figures in one line        "Paid 8/10 · Overdue 2,00,000 (2) · Balance 2,00,000" (bad in red)
//   table  compact rows, figures right-aligned, a Total row in bold; row classes: done (muted), late (red), today (shaded)
//   note   an optional small line under it
// popup(h, { title, sub, chips: [[label, value, "neg"?]], cols: [{ t, n?, cls? }], rows: [{ cls?, cells: [...] }],
//            foot: [...cells] , empty, note, body, onClose, esc = true, wide })
// `body` replaces chips / table when the content is something else (loading text, an error).
export function popup(h, o) {
  const close = () => o.onClose && o.onClose();
  const th = c => h("th", { class: [c.n ? "n" : "", c.cls || ""].join(" ").trim() || null }, c.t);
  const td = (c, v) => h("td", { class: [c && c.n ? "n" : "", c && c.cls || ""].join(" ").trim() || null }, v == null ? "" : v);
  const cols = o.cols || [];
  const table = o.rows && (o.rows.length ? h("table", { class: "cp-t" },
      h("thead", {}, h("tr", {}, cols.map(th))),
      h("tbody", {}, o.rows.map(r => h("tr", { class: r.cls || null }, r.cells.map((v, i) => td(cols[i], v))))),
      o.foot && h("tfoot", {}, h("tr", {}, o.foot.map((v, i) => td(cols[i], v)))))
    : h("div", { class: "s" }, o.empty || "Nothing to show."));
  const chips = o.chips && o.chips.length && h("div", { class: "cp-chips" },
    o.chips.filter(Boolean).map(([l, v, cls]) => h("span", { class: cls || null }, l + " ", h("b", {}, v))));
  const el = h("div", { class: "modal", onclick: e => { if (e.target === e.currentTarget) close(); } },
    h("div", { class: "sheet cpop" + (o.wide ? " wide" : "") },
      h("div", { class: "cp-hd" }, h("b", {}, o.title), h("span", { class: "grow" }), h("button", { class: "mini", onclick: close, title: "Close (Esc)" }, "✕")),
      o.sub && h("div", { class: "s cp-sub" }, o.sub),
      o.body || [chips, table],
      o.note && h("div", { class: "s cp-note" }, o.note)));
  if (o.esc !== false) {   // Esc closes; the listener goes when the sheet leaves the screen
    const key = e => { if (!el.isConnected) { document.removeEventListener("keydown", key, true); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); document.removeEventListener("keydown", key, true); close(); } };
    setTimeout(() => document.addEventListener("keydown", key, true), 0);
  }
  return el;
}
