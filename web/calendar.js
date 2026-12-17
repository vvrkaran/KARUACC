// Dashboard calendar: one month; each day shows its number of vouchers and / or the closing balance of one account
// (Aa setting calday: count / balance / both; calacc = the account, empty = the Cash head).
// Tap a number -> the books of that day (type of book, number of vouchers) -> the book's voucher (a day) or its days (the month)
// -> the voucher. The path at the top of the Dashboard goes back to any earlier step.
// Launch pad: tap a day to pick it (raised box; today is picked at first), then the one "+ Add entry" button above the calendar
// (or "Add an entry" under a day's books) -> choose the book -> the Vouchers screen on that date.
// Figures: rpt_voucher_days (migration 021), rpt_day_balances (migration 023); the voucher itself is shown by the Dashboard (rpt_entry).
import { getDisplay, dcWords, bookWords } from "./display.js";

export function makeCalendar(env) {
  const { h, sb, render, niceError } = env;
  const canAdd = () => !!(env.canAdd && env.canAdd() && env.openVoucher);
  const pad = n => String(n).padStart(2, "0");
  const r2 = n => Math.round(Number(n || 0) * 100) / 100;
  const fig = n => Math.abs(r2(n)).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = n => (Number(n) ? fig(n) : "");
  const fmtD = d => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "");
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const monthName = m => MONTHS[Number(m.slice(5, 7)) - 1] + " " + m.slice(0, 4);
  const lastDay = m => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
  const shift = (m, n) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1); };
  const weekday = iso => new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short" });
  const isBank = r => r.book_kind === "Bank";
  const bookType = r => (isBank(r) ? "Bank book" : "Cash book");
  const count = rows => rows.reduce((a, r) => a + Number(r.lines), 0);
  const plural = n => n + (n === 1 ? " entry" : " entries");
  const showCount = () => getDisplay().calday !== "balance";
  const showBal = () => getDisplay().calday !== "count";
  // a balance: figure + Dr / Cr; short form for the small phone cells (1.25L, 45.3K)
  const drcr = n => (r2(n) === 0 ? "0.00" : fig(n) + (n > 0 ? " " + dcWords().dr : " " + dcWords().cr));
  const short = n => { const a = Math.abs(r2(n));
    return a >= 1e7 ? (a / 1e7).toFixed(2) + "Cr" : a >= 1e5 ? (a / 1e5).toFixed(2) + "L" : a >= 1e3 ? (a / 1e3).toFixed(1) + "K" : String(Math.round(a)); };

  // ----- data: one month at a time -----
  function load(ui, coId) {
    const m = ui.calMonth, from = m + "-01", to = m + "-" + pad(lastDay(m)), key = JSON.stringify([coId, m, ui.branches]);
    if (ui.calKey !== key) {
      ui.calKey = key; ui.cal = null; ui.calErr = "";
      sb.rpc("rpt_voucher_days", { p_company: coId, p_from: from, p_to: to, p_branches: ui.branches })
        .then(({ data, error }) => { if (ui.calKey !== key) return; ui.calErr = error ? niceError(error) : ""; ui.cal = data || []; render(); });
    }
    // standing entries due: this month and the month before (so an entry not posted last month still shows)
    const dkey = JSON.stringify([coId, m]);
    if (ui.dueKey !== dkey) {
      ui.dueKey = dkey; ui.due = null;
      sb.rpc("standing_due", { p_company: coId, p_from: shift(m, -1) + "-01", p_to: to })
        .then(({ data, error }) => { if (ui.dueKey !== dkey) return; ui.due = error ? [] : (data || []); render(); });
    }
    if (!showBal()) return;
    const d = getDisplay();
    if (!d.calacc && ui.cashHead === undefined) {               // no account chosen: the Cash head
      ui.cashHead = null;
      sb.from("account_heads").select("ledger_id").eq("head_key", "cash").then(async ({ data }) => {
        const id = data && data[0] && data[0].ledger_id;
        if (!id) { ui.cashHead = { id: "", name: "" }; render(); return; }
        const l = await sb.from("ledger_accounts").select("id,name").eq("id", id);
        ui.cashHead = { id, name: (l.data && l.data[0] && l.data[0].name) || "Cash" }; render();
      });
    }
    const acc = d.calacc || (ui.cashHead && ui.cashHead.id);
    if (!acc) return;
    const bkey = JSON.stringify([coId, m, ui.branches, acc]);
    if (ui.balKey === bkey) return;
    ui.balKey = bkey; ui.bal = null; ui.balErr = "";
    sb.rpc("rpt_day_balances", { p_company: coId, p_ledger: acc, p_from: from, p_to: to, p_branches: ui.branches })
      .then(({ data, error }) => { if (ui.balKey !== bkey) return; ui.balErr = error ? niceError(error) : "";
        ui.bal = Object.fromEntries((data || []).map(r => [String(r.day).slice(0, 10), Number(r.closing)])); render(); });
  }
  const accName = ui => getDisplay().calacc ? (getDisplay().calaccName || "the chosen account") : (ui.cashHead && ui.cashHead.name) || "Cash";
  // rows of one scope: a day ("2026-12-05") or the whole month (null)
  const inScope = (ui, day) => (ui.cal || []).filter(r => !day || r.vdate === day);
  const scopeText = (ui, day) => (day ? fmtD(day) + " " + weekday(day) : monthName(ui.calMonth));

  // ----- drilling (pushes onto the Dashboard's path) -----
  // the Cash / Bank book screen itself (own company only, so not with "Include branches"); viewers see it read-only
  const canOpenBook = ui => !ui.branches && !!(env.canOpen && env.canOpen() && env.openVoucher);
  const openBookScreen = (r, day) => env.openVoucher(day, isBank(r) ? "BANK" : "CASH", isBank(r) ? r.book_id : null);
  function openBooks(ui, day) {
    if (!inScope(ui, day).length) return;
    // a day with entries in ONE book (always so with "Cash book only"): straight into that book on that date
    if (day && canOpenBook(ui)) { const ids = [...new Set(inScope(ui, day).map(r => r.book_id))];
      if (ids.length === 1) return openBookScreen(inScope(ui, day)[0], day); }
    ui.stack = [{ t: "books", day, label: day ? scopeText(ui, day) : "Whole month" }];
    window.scrollTo(0, 0); render();
  }
  function openBook(ui, b, day, openEntry) {
    if (day && canOpenBook(ui)) return openBookScreen(b, day);   // a day's book: open it to see / change its entries
    const vs = inScope(ui, day).filter(x => x.book_id === b.book_id && x.company_code === b.company_code);
    if (vs.length === 1) return openEntry(ui, "voucher", vs[0].voucher_id, entryLabel(ui, vs[0]));
    ui.stack = ui.stack.concat([{ t: "vlist", book: b.book_id, co: b.company_code, day, label: b.book_name + (ui.branches ? " · " + b.company_code : "") }]);
    window.scrollTo(0, 0); render();
  }
  const entryLabel = (ui, r) => r.book_name + (ui.branches ? " · " + r.company_code : "") + " · " + fmtD(r.vdate);

  // ----- launch pad: add a voucher on a day (opens the Vouchers screen on that date and book) -----
  function loadBanks(ui) {
    if (ui.calBanks || ui.calBanksStarted) return; ui.calBanksStarted = true;
    sb.from("ledger_accounts").select("id,name,kind").eq("active", true).eq("kind", "Bank").order("name")
      .then(({ data }) => { ui.calBanks = (data || []).filter(l => l.kind === "Bank"); render(); });
  }
  function addVoucher(ui, iso) {
    loadBanks(ui);
    if (getDisplay().books === "cash") return env.openVoucher(iso, "CASH", null);   // Cash book only: no choice to make
    ui.addDay = iso; render();
  }
  function addSheet(ui) {
    if (!ui.addDay) return null;
    const iso = ui.addDay, close = () => { ui.addDay = null; render(); };
    const go = (mode, id) => { ui.addDay = null; env.openVoucher(iso, mode, id); render(); };
    return h("div", { class: "modal", onclick: e => { if (e.target === e.currentTarget) close(); } },
      h("div", { class: "sheet cal-addsheet" },
        h("h2", {}, "Add an entry"), h("div", { class: "s" }, fmtD(iso) + " " + weekday(iso) + " · choose the book"),
        h("button", { class: "pick", onclick: () => go("CASH", null) }, h("span", { class: "cal-type cash" }, "Cash book"), h("span", { class: "grow t" }, "Cash")),
        !ui.calBanks ? h("div", { class: "s", style: "padding:8px" }, "Loading the bank books…")
          : ui.calBanks.map(b => h("button", { class: "pick", onclick: () => go("BANK", b.id) }, h("span", { class: "cal-type bank" }, "Bank book"), h("span", { class: "grow t" }, b.name))),
        h("div", { class: "row", style: "justify-content:flex-end;margin-top:10px" }, h("button", { class: "btn sec", onclick: close }, "Cancel"))));
  }

  // ----- standing entries due (rent, EMI ...): a "due" tag on the day -> this list -> the book with the entries filled in -----
  const open = r => !r.status;
  const dueOn = (ui, iso) => (ui.due || []).filter(r => r.due_date === iso);
  function markDue(ui, items, status) {
    sb.rpc("standing_mark", { p_company: ui.coId, p_items: items.map(r => ({ id: r.standing_id, date: r.due_date })), p_status: status })
      .then(({ error }) => { if (error) { ui.dueErr = niceError(error); render(); return; }
        for (const r of items) r.status = status || null; ui.dueErr = ""; render(); });
  }
  function dueSheet(ui, today) {
    if (!ui.dueDay) return null;
    const iso = ui.dueDay, rows = dueOn(ui, iso), close = () => { ui.dueDay = null; ui.dueErr = ""; render(); };
    loadBanks(ui);
    const bankName = id => ((ui.calBanks || []).find(b => b.id === id) || {}).name || "Bank";
    const groups = [];
    for (const r of rows) { const k = r.mode + "|" + (r.bank_id || ""); let g = groups.find(x => x.k === k);
      if (!g) groups.push(g = { k, mode: r.mode, bank: r.bank_id, rows: [] }); g.rows.push(r); }
    const amt = r => (r.direction === "IN" ? bookWords().rcpt + " " : bookWords().pay + " ") + fig(r.amount);
    const post = g => { const items = g.rows.filter(open); ui.dueDay = null;
      env.openVoucher(iso, g.mode, g.bank, { lines: items.map(r => ({ dir: r.direction, ledger: r.ledger_id, amt: Number(r.amount), nar: r.narration })),
        standing: items.map(r => ({ id: r.standing_id, date: r.due_date })) });
      render(); };
    return h("div", { class: "modal", onclick: e => { if (e.target === e.currentTarget) close(); } },
      h("div", { class: "sheet cal-duesheet" },
        h("h2", {}, "Standing entries due"), h("div", { class: "s" }, fmtD(iso) + " " + weekday(iso) + (iso < today ? " · overdue" : "")),
        ui.dueErr && h("div", { class: "err" }, ui.dueErr),
        groups.map(g => { const n = g.rows.filter(open).length;
          return h("div", { class: "cal-dueg" },
            h("div", { class: "cal-dueh" }, h("span", { class: "cal-type " + (g.mode === "BANK" ? "bank" : "cash") }, g.mode === "BANK" ? "Bank book" : "Cash book"),
              g.mode === "BANK" && h("b", {}, " " + bankName(g.bank))),
            g.rows.map(r => h("div", { class: "cal-duer" + (open(r) ? "" : " done") },
              h("span", { class: "grow" }, h("b", {}, r.name), h("span", { class: "s", style: "display:block" }, r.narration)),
              h("span", { class: "am" }, amt(r)),
              open(r) ? (canAdd() && h("button", { class: "mini", title: "Do not post it this time", onclick: () => markDue(ui, [r], "SKIPPED") }, "Skip"))
                : h("span", { class: "cal-dues" }, r.status === "POSTED" ? "Posted ✓" : "Skipped",
                    canAdd() && h("button", { class: "mini", title: "Show it as due again", onclick: () => markDue(ui, [r], "") }, "Undo")))),
            n > 0 && canAdd() && h("div", { class: "row", style: "justify-content:flex-end;margin-top:6px" },
              h("button", { class: "btn", onclick: () => post(g) }, "Put " + n + (n === 1 ? " entry" : " entries") + " in the " + (g.mode === "BANK" ? "Bank book" : "Cash book"))));
        }),
        canAdd() && groups.some(g => g.rows.some(open)) && h("div", { class: "s", style: "margin-top:8px" }, "The book opens with the entries filled in. Check them and Save; they are then marked posted."),
        h("div", { class: "row", style: "justify-content:flex-end;margin-top:10px" }, h("button", { class: "btn sec", onclick: close }, "Close"))));
  }

  // ----- what the tile shows -----
  function tile(ui) {
    if (!ui.cal) return { main: "…", sub: monthName(ui.calMonth) };
    return { main: plural(count(ui.cal)), sub: monthName(ui.calMonth) };
  }

  // ----- the views -----
  function monthView(ui, openEntry, today) {
    if (ui.calErr) return h("div", { class: "err" }, ui.calErr);
    const m = ui.calMonth, n = lastDay(m), sc = showCount(), sbal = showBal();
    if (!ui.calSel || ui.calSel.slice(0, 7) !== m) ui.calSel = today.slice(0, 7) === m ? today : m + "-01";   // the picked day
    const sel = ui.calSel, pick = iso => { if (ui.calSel !== iso) { ui.calSel = iso; render(); } };
    const first = (new Date(m + "-01T12:00:00").getDay() + 6) % 7;      // Monday = 0
    const cells = [];
    for (let i = 0; i < first; i++) cells.push(h("div", { class: "cal-d out" }));
    for (let d = 1; d <= n; d++) {
      const iso = m + "-" + pad(d), rows = inScope(ui, iso), c = count(rows);
      const bal = sbal && ui.bal ? ui.bal[iso] : undefined;
      cells.push(h("div", { class: "cal-d" + (iso === today ? " today" : "") + (rows.length ? " has lv" + (c >= 10 ? 3 : c >= 4 ? 2 : 1) : "") + (iso === sel ? " sel" : ""),
          role: "button", tabindex: "0", "aria-pressed": iso === sel ? "true" : "false", title: "Pick " + fmtD(iso),
          onclick: () => pick(iso), onkeydown: e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(iso); } } },
        h("div", { class: "cal-top" }, h("span", { class: "cal-n" }, d), iso === today ? h("span", { class: "cal-tdy" }, "Today") : null),
        h("div", { class: "cal-marks" },
          sc && ui.cal && c ? h("button", { class: "cal-chip", title: plural(c) + " on " + fmtD(iso) + ". Tap to open the book.", onclick: e => { e.stopPropagation(); ui.calSel = iso; openBooks(ui, iso); } },
            h("span", { class: "sym", "aria-hidden": "true" }), h("b", {}, c), h("span", { class: "w" }, c === 1 ? " entry" : " entries")) : null,
          (() => { const d = dueOn(ui, iso).filter(open); return d.length ? h("button", { class: "cal-due" + (iso < today ? " over" : ""),
              title: d.length + " standing " + (d.length === 1 ? "entry" : "entries") + " due" + (iso < today ? " (overdue)" : "") + ". Tap to post.",
              onclick: e => { e.stopPropagation(); ui.calSel = iso; ui.dueDay = iso; render(); } }, d.length + " due") : null; })(),
          bal !== undefined && iso <= today && rows.length ? h("span", { class: "cal-bal " + (r2(bal) > 0 ? "dr" : r2(bal) < 0 ? "cr" : ""), title: accName(ui) + " at the end of " + fmtD(iso) + ": " + drcr(bal) },
            h("span", { class: "full" }, drcr(bal)), h("span", { class: "short" }, r2(bal) ? short(bal) : "0")) : null)));
    }
    while (cells.length % 7) cells.push(h("div", { class: "cal-d out" }));   // the last week complete (the Ledger look rules every box)
    const go = k => { ui.calMonth = shift(m, k); render(); };
    const total = ui.cal ? count(ui.cal) : 0;
    return h("div", { class: "card cal" },
      h("div", { class: "cal-head" },
        h("button", { class: "mini", "aria-label": "Previous month", onclick: () => go(-1) }, "‹"),
        h("b", { class: "cal-m" }, monthName(m)),
        h("button", { class: "mini", "aria-label": "Next month", onclick: () => go(1) }, "›"),
        h("span", { class: "grow" }),
        !ui.cal ? h("span", { class: "s" }, "Loading...")
          : total ? h("button", { class: "cal-chip", title: "Tap to see the books of the month", onclick: () => openBooks(ui, null) }, h("b", {}, total), h("span", {}, total === 1 ? " entry" : " entries")) : null,
        canAdd() && h("button", { class: "btn cal-addbtn noprint", title: "Add an entry on " + fmtD(sel), onclick: () => addVoucher(ui, sel) },
          "+ Add entry", h("span", { class: "cal-addd" }, " · " + Number(sel.slice(8)) + " " + MONTHS[Number(sel.slice(5, 7)) - 1].slice(0, 3)))),
      sbal && h("div", { class: "s cal-legend" }, ui.balErr ? h("span", { class: "neg" }, ui.balErr)
        : "Balance at the end of each day with entries: " + accName(ui) + " (green " + dcWords().dr + ", red " + dcWords().cr + "). Change it in Settings."),
      canAdd() && h("div", { class: "s cal-legend cal-hint noprint" }, "Tap a day to pick it, then + Add entry. Tap a number to see that day's entries."),
      (() => { const prev = shift(m, -1), late = (ui.due || []).filter(r => open(r) && r.due_date.slice(0, 7) === prev && r.due_date < today).length;
        return late ? h("div", { class: "warn cal-legend" }, late + (late === 1 ? " standing entry" : " standing entries") + " not posted in " + monthName(prev) + ". Tap ‹ to see " + (late === 1 ? "it." : "them.")) : null; })(),
      addSheet(ui), dueSheet(ui, today),
      h("div", { class: "cal-grid cal-s-" + getDisplay().calstyle, style: "--weeks:" + Math.ceil(cells.length / 7), title: canAdd() ? "Tap a day to pick it, then + Add entry. Tap a number to see that day's entries." : null },
        DAYS.map(d => h("div", { class: "cal-wd" }, d)), cells, (setTimeout(fitCal, 0), null)),
      ui.cal && !ui.cal.length ? h("div", { class: "s", style: "margin-top:8px" }, "No entries in " + monthName(m) + ".") : null);
  }

  // laptop / tablet: the month fills the height left in the window (no scrolling); phone: fixed small days
  function fitCal() {
    const g = document.querySelector(".cal-grid"); if (!g) return;
    if (window.innerWidth < 761) { g.style.removeProperty("--cal-h"); return; }
    const z = window.appZoom || 1, wd = g.querySelector(".cal-wd"), weeks = Number(getComputedStyle(g).getPropertyValue("--weeks")) || 6;
    const left = window.innerHeight - g.getBoundingClientRect().top - (wd ? wd.getBoundingClientRect().height : 0) - 30 * z;
    let ch = Math.max(Math.floor(left / weeks / z) - 4, 56);
    g.style.setProperty("--cal-h", ch + "px");
    // anything still below the window (a note under the month): take it off the days
    const mn = g.closest(".main"), over = mn ? mn.scrollHeight - mn.clientHeight : 0;
    if (over > 0 && ch > 56) g.style.setProperty("--cal-h", Math.max(ch - Math.ceil(over / z / weeks) - 1, 56) + "px");
  }
  if (!window.__calFit) { window.__calFit = true; window.addEventListener("resize", () => fitCal()); }
  // the books of a day (or the month): type of book, book, number of vouchers, received, paid
  function booksView(ui, top, openEntry) {
    const books = [];
    for (const r of inScope(ui, top.day)) { const k = r.book_id + "|" + r.company_code; let b = books.find(x => x.k === k);
      if (!b) books.push(b = { k, r, lines: 0, inn: 0, out: 0 }); b.lines += Number(r.lines); b.inn += Number(r.received); b.out += Number(r.paid); }
    books.sort((a, b) => isBank(a.r) - isBank(b.r) || a.r.book_name.localeCompare(b.r.book_name));
    const t = books.reduce((a, b) => ({ n: a.n + b.lines, i: a.i + b.inn, o: a.o + b.out }), { n: 0, i: 0, o: 0 });
    return h("div", { class: "card" },
      h("div", { class: "cal-sub" }, h("b", {}, scopeText(ui, top.day)), h("span", { class: "s" }, " · " + plural(t.n) + " in " + books.length + (books.length === 1 ? " book" : " books"))),
      h("div", { class: "cal-row bk head" }, h("span", {}, "Type"), h("span", { class: "nm" }, "Book"), h("span", { class: "ct" }, h("span", { class: "full" }, "Entries"), h("span", { class: "short" }, "No.")), h("span", { class: "am" }, dcWords().dr + " (received)"), h("span", { class: "am" }, dcWords().cr + " (paid)")),
      books.map(b => h("div", { class: "cal-row bk click", role: "button", onclick: () => openBook(ui, b.r, top.day, openEntry) },
        h("span", {}, h("span", { class: "cal-type " + (isBank(b.r) ? "bank" : "cash") }, bookType(b.r))),
        h("span", { class: "nm" }, h("span", { class: "lnk" }, b.r.book_name), ui.branches ? h("span", { class: "s" }, " · " + b.r.company_code) : null),
        h("span", { class: "ct" }, b.lines), h("span", { class: "am" }, money(b.inn)), h("span", { class: "am" }, money(b.out)))),
      books.length > 1 && h("div", { class: "cal-row bk tot" }, h("span", {}), h("span", { class: "nm" }, "Total"), h("span", { class: "ct" }, t.n), h("span", { class: "am" }, fig(t.i)), h("span", { class: "am" }, fig(t.o))),
      h("div", { class: "s noprint", style: "margin-top:8px" }, top.day ? (canOpenBook(ui) ? "Tap a book to open it on this date." : "Tap a book to see its entries.") : "Tap a book to see its days."),
      top.day && canAdd() && h("div", { class: "row noprint", style: "margin-top:10px" }, h("button", { class: "btn sec", onclick: () => addVoucher(ui, top.day) }, "+ Add an entry on " + fmtD(top.day))),
      addSheet(ui));
  }

  // one book in the month: its days
  function vlistView(ui, top, openEntry) {
    const vs = inScope(ui, top.day).filter(x => x.book_id === top.book && x.company_code === top.co);
    let n = 0, i = 0, o = 0;
    const rows = vs.map(v => { n += Number(v.lines); i += Number(v.received); o += Number(v.paid);
      return h("div", { class: "cal-row click", role: "button", onclick: () => canOpenBook(ui) ? openBookScreen(v, v.vdate) : openEntry(ui, "voucher", v.voucher_id, entryLabel(ui, v)) },
        h("span", { class: "nm" }, h("span", { class: "lnk" }, fmtD(v.vdate)), h("span", { class: "s" }, " " + weekday(v.vdate))),
        h("span", { class: "ct" }, v.lines), h("span", { class: "am" }, money(v.received)), h("span", { class: "am" }, money(v.paid))); });
    return h("div", { class: "card" },
      vs[0] && h("div", { class: "cal-sub" }, h("span", { class: "cal-type " + (isBank(vs[0]) ? "bank" : "cash") }, bookType(vs[0])), " ", h("b", {}, top.label),
        h("span", { class: "s" }, " · " + scopeText(ui, top.day) + " · " + plural(n))),
      h("div", { class: "cal-row head" }, h("span", { class: "nm" }, "Date"), h("span", { class: "ct" }, h("span", { class: "full" }, "Entries"), h("span", { class: "short" }, "No.")), h("span", { class: "am" }, dcWords().dr + " (received)"), h("span", { class: "am" }, dcWords().cr + " (paid)")),
      rows.length ? rows : h("div", { class: "s", style: "padding:8px 0" }, "No entries."),
      rows.length > 1 && h("div", { class: "cal-row tot" }, h("span", { class: "nm" }, "Total"), h("span", { class: "ct" }, n), h("span", { class: "am" }, fig(i)), h("span", { class: "am" }, fig(o))),
      h("div", { class: "s noprint", style: "margin-top:8px" }, canOpenBook(ui) ? "Tap a date to open the book on that date." : "Tap a date to see the entries."));
  }

  return { load, tile, monthView, booksView, vlistView, rootLabel: ui => "Calendar · " + monthName(ui.calMonth) };
}
