// Dashboard calendar: one month, each day marked with its cash (cv) and bank (bv) entries.
// Tap cv -> the cash vouchers; tap bv -> the bank books with their number of entries -> one book's vouchers -> the voucher.
// A mark on a day looks at that day; a mark at the top looks at the whole month. "Cash book only" shows one number per day.
// The figures come from rpt_voucher_days (migration 021); the voucher itself is shown by the Dashboard (rpt_entry).
import { getDisplay } from "./display.js";

export function makeCalendar(env) {
  const { h, sb, render, niceError } = env;
  const pad = n => String(n).padStart(2, "0");
  const fig = n => Math.abs(Math.round(Number(n || 0) * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = n => (Number(n) ? fig(n) : "");
  const fmtD = d => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "");
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const monthName = m => MONTHS[Number(m.slice(5, 7)) - 1] + " " + m.slice(0, 4);
  const lastDay = m => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
  const shift = (m, n) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1); };
  const weekday = iso => new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short" });
  const two = () => getDisplay().books !== "cash";
  const isBank = r => r.book_kind === "Bank";
  const count = rows => rows.reduce((a, r) => a + Number(r.lines), 0);

  // ----- data: one month at a time -----
  function load(ui, coId) {
    const m = ui.calMonth, key = JSON.stringify([coId, m, ui.branches]);
    if (ui.calKey === key) return;
    ui.calKey = key; ui.cal = null; ui.calErr = "";
    sb.rpc("rpt_voucher_days", { p_company: coId, p_from: m + "-01", p_to: m + "-" + pad(lastDay(m)), p_branches: ui.branches })
      .then(({ data, error }) => { if (ui.calKey !== key) return; ui.calErr = error ? niceError(error) : ""; ui.cal = data || []; render(); });
  }
  // rows of one scope: a day ("2026-12-05") or the whole month (null)
  const inScope = (ui, day) => (ui.cal || []).filter(r => !day || r.vdate === day);
  const scopeText = (ui, day) => (day ? fmtD(day) : monthName(ui.calMonth));

  // ----- drilling (pushes onto the Dashboard's path) -----
  // kind: "cv" cash books, "bv" bank books, "all" every book (cash book only)
  function pick(ui, kind, day, openEntry) {
    const rows = inScope(ui, day).filter(r => kind === "all" ? true : kind === "bv" ? isBank(r) : !isBank(r));
    const books = [...new Set(rows.map(r => r.book_id + "|" + r.company_code))];
    if (!books.length) return;
    const base = ui.stack.slice();
    if (books.length === 1) return openBook(ui, base, rows[0], day, openEntry);
    ui.stack = base.concat([{ t: "books", kind, day, label: (kind === "all" ? "Books" : kind) + " · " + scopeText(ui, day) }]);
    window.scrollTo(0, 0); render();
  }
  function openBook(ui, base, r, day, openEntry) {
    const vs = inScope(ui, day).filter(x => x.book_id === r.book_id && x.company_code === r.company_code);
    if (vs.length === 1) { ui.stack = base; return openEntry(ui, "voucher", vs[0].voucher_id, label(vs[0])); }
    ui.stack = base.concat([{ t: "vlist", book: r.book_id, co: r.company_code, day, label: r.book_name + (ui.branches ? " · " + r.company_code : "") }]);
    window.scrollTo(0, 0); render();
  }
  const label = r => (two() ? (isBank(r) ? "bv" : "cv") + " · " : "") + r.book_name + " · " + fmtD(r.vdate);

  // ----- what the tile shows -----
  function tile(ui) {
    if (!ui.cal) return { main: "…", sub: monthName(ui.calMonth) };
    const c = count(ui.cal.filter(r => !isBank(r))), b = count(ui.cal.filter(isBank));
    return { main: two() ? "cv " + c + " · bv " + b : String(c + b), sub: monthName(ui.calMonth) + (two() ? "" : " · entries") };
  }

  // ----- the views -----
  function chip(text, cls, on) { return h("button", { class: "cal-chip " + cls, onclick: e => { e.stopPropagation(); on(); } }, text); }
  function marks(ui, rows, day, openEntry) {
    const c = count(rows.filter(r => !isBank(r))), b = count(rows.filter(isBank));
    if (!two()) return c + b ? [chip(String(c + b), "all", () => pick(ui, "all", day, openEntry))] : [];
    return [c ? chip("cv " + c, "cv", () => pick(ui, "cv", day, openEntry)) : null, b ? chip("bv " + b, "bv", () => pick(ui, "bv", day, openEntry)) : null];
  }

  function monthView(ui, openEntry, today) {
    if (ui.calErr) return h("div", { class: "err" }, ui.calErr);
    const m = ui.calMonth, n = lastDay(m);
    const first = (new Date(m + "-01T12:00:00").getDay() + 6) % 7;      // Monday = 0
    const cells = [];
    for (let i = 0; i < first; i++) cells.push(h("div", { class: "cal-d out" }));
    for (let d = 1; d <= n; d++) {
      const iso = m + "-" + pad(d), rows = inScope(ui, iso);
      cells.push(h("div", { class: "cal-d" + (iso === today ? " today" : "") + (rows.length ? " has" : "") },
        h("span", { class: "cal-n" }, d), h("div", { class: "cal-marks" }, ui.cal ? marks(ui, rows, iso, openEntry) : null)));
    }
    const go = n => { ui.calMonth = shift(m, n); render(); };
    return h("div", { class: "card cal" },
      h("div", { class: "cal-head" },
        h("button", { class: "mini", "aria-label": "Previous month", onclick: () => go(-1) }, "‹"),
        h("b", { class: "cal-m" }, monthName(m)),
        h("button", { class: "mini", "aria-label": "Next month", onclick: () => go(1) }, "›"),
        h("span", { class: "grow" }),
        ui.cal ? h("span", { class: "cal-tot" }, h("span", { class: "s" }, "Month: "), marks(ui, ui.cal, null, openEntry)) : h("span", { class: "s" }, "Loading...")),
      h("div", { class: "cal-grid" }, DAYS.map(d => h("div", { class: "cal-wd" }, d)), cells),
      ui.cal && !ui.cal.length ? h("div", { class: "s", style: "margin-top:8px" }, "No vouchers in " + monthName(m) + ".") : null);
  }

  function booksView(ui, top, openEntry) {
    const rows = inScope(ui, top.day).filter(r => top.kind === "all" ? true : top.kind === "bv" ? isBank(r) : !isBank(r));
    const books = [];
    for (const r of rows) { const k = r.book_id + "|" + r.company_code; let b = books.find(x => x.k === k);
      if (!b) books.push(b = { k, r, lines: 0, inn: 0, out: 0 }); b.lines += Number(r.lines); b.inn += Number(r.received); b.out += Number(r.paid); }
    return h("div", { class: "card" },
      h("div", { class: "cal-row head" }, h("span", { class: "nm" }, "Book"), h("span", { class: "ct" }, "Entries"), h("span", { class: "am" }, "Dr (received)"), h("span", { class: "am" }, "Cr (paid)")),
      books.map(b => h("div", { class: "cal-row click", role: "button", onclick: () => openBook(ui, ui.stack.slice(), b.r, top.day, openEntry) },
        h("span", { class: "nm" }, b.r.book_name, ui.branches ? h("span", { class: "s" }, " · " + b.r.company_code) : null),
        h("span", { class: "ct" }, b.lines), h("span", { class: "am" }, money(b.inn)), h("span", { class: "am" }, money(b.out)))));
  }

  function vlistView(ui, top, openEntry) {
    const vs = inScope(ui, top.day).filter(x => x.book_id === top.book && x.company_code === top.co);
    let n = 0, i = 0, o = 0;
    const rows = vs.map(v => { n += Number(v.lines); i += Number(v.received); o += Number(v.paid);
      return h("div", { class: "cal-row click", role: "button", onclick: () => openEntry(ui, "voucher", v.voucher_id, label(v)) },
        h("span", { class: "nm" }, fmtD(v.vdate), h("span", { class: "s" }, " " + weekday(v.vdate))),
        h("span", { class: "ct" }, v.lines), h("span", { class: "am" }, money(v.received)), h("span", { class: "am" }, money(v.paid))); });
    return h("div", { class: "card" },
      h("div", { class: "cal-row head" }, h("span", { class: "nm" }, "Date"), h("span", { class: "ct" }, "Entries"), h("span", { class: "am" }, "Dr (received)"), h("span", { class: "am" }, "Cr (paid)")),
      rows.length ? rows : h("div", { class: "s", style: "padding:8px 0" }, "No vouchers."),
      rows.length > 1 && h("div", { class: "cal-row tot" }, h("span", { class: "nm" }, "Total"), h("span", { class: "ct" }, n), h("span", { class: "am" }, fig(i)), h("span", { class: "am" }, fig(o))),
      h("div", { class: "s noprint", style: "margin-top:8px" }, "Tap a date to see the voucher."));
  }

  return { load, tile, monthView, booksView, vlistView };
}
