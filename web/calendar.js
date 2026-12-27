// Dashboard calendar: one month; each day shows its number of vouchers and / or the closing balance of one account
// (Aa setting calday: count / balance / both; calacc = the account, empty = the Cash head).
// Tap a number -> the books of that day (type of book, number of vouchers) -> the book's voucher (a day) or its days (the month)
// -> the voucher. The path at the top of the Dashboard goes back to any earlier step.
// Launch pad: tap a day to pick it (raised box; today is picked at first), then the one "+ Add entry" button above the calendar
// (or "Add an entry" under a day's books) -> choose the book -> the Vouchers screen on that date.
// Figures: rpt_voucher_days (migration 021), rpt_day_balances (migration 023); the voucher itself is shown by the Dashboard (rpt_entry).
import { getDisplay, dcWords, bookWords, nf, nfu, nfLoan, unitNote } from "./display.js";
import { dateBox, weekStartOf, weekDayNo, weekDayNames } from "./datebox.js";

export function makeCalendar(env) {
  const { h, sb, render, niceError } = env;
  const canAdd = () => !!(env.canAdd && env.canAdd() && env.openVoucher);
  const pad = n => String(n).padStart(2, "0");
  const r2 = n => Math.round(Number(n || 0) * 100) / 100;
  const fig = n => nf(Math.abs(r2(n)), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // the period totals in the header follow Settings > Figures > Show in (lakhs etc.); a day's figures stay in rupees
  const figU = n => nfu(Math.abs(r2(n)), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = n => (Number(n) ? fig(n) : "");
  // CLOSING BALANCES WITHOUT .00 (owner: "Calendar Dashboard -> remove .00 for the Cash closing balance"): a whole amount
  // shows no paise; real paise still show (2,76,425.50)
  const balFig = n => { const v = Math.abs(r2(n)); return nf(v, Number.isInteger(v) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  // loans / collections are loan money: whole rupees with "Accounts only" (Settings > Figures > Paise)
  const lfig = n => nfLoan(Math.abs(r2(n)));
  const lfigU = n => (unitNote() ? figU(n) : lfig(n));
  const fmtD = d => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "");
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const DAYS0 = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];   // the week follows the company (weekDayNames)
  const monthName = m => MONTHS[Number(m.slice(5, 7)) - 1] + " " + m.slice(0, 4);
  const lastDay = m => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
  const shift = (m, n) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1); };
  // Month or Week view (remembered on this device): the week is Monday to Sunday around the picked day
  const addDays = (iso, n) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  const weekStart = iso => weekStartOf(iso);
  // THREE VIEWS (owner: "Calendar -> options like activities only, so that it shows only items with activities; one client
  // always enters only on Mondays, 4 days a month"; chose "a third view"): "month", "week", "active" = Active days (the month's
  // days that have something: book entries, loans / collections, standing entries due; each a big card like a Week day).
  // Which one opens: App setting `calopen` (Settings > Calendar > Opens on): "last" (default) = the one last used on this
  // device (localStorage "calview"), or always Month / Week / Active days; the switch then changes it until the page reloads.
  const VIEWS = ["month", "week", "active"];
  let sessView = null;
  const viewMode = () => { if (sessView) return sessView; const o = getDisplay().calopen;
    if (VIEWS.includes(o)) return o;
    try { const v = localStorage.getItem("calview"); return VIEWS.includes(v) ? v : "month"; } catch (e) { return "month"; } };
  const setView = v => { sessView = v; try { localStorage.setItem("calview", v); } catch (e) {} };
  const isWeek = () => viewMode() === "week";
  const isActive = () => viewMode() === "active";
  const perBook = () => isWeek() || isActive();     // the views that show each book's balance at the end of the day
  const localToday = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  const ensureSel = ui => { if (!ui.calSel || ui.calSel.slice(0, 7) !== ui.calMonth) { const t = localToday(); ui.calSel = t.slice(0, 7) === ui.calMonth ? t : ui.calMonth + "-01"; } };
  const range = ui => { if (isWeek()) { ensureSel(ui); const f = weekStart(ui.calSel); return [f, addDays(f, 6)]; }
    const m = ui.calMonth; return [m + "-01", m + "-" + pad(lastDay(m))]; };
  const dm = iso => Number(iso.slice(8)) + " " + MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3);
  const weekText = ui => { const [f, t] = range(ui); return (f.slice(5, 7) === t.slice(5, 7) ? Number(f.slice(8)) : dm(f)) + " – " + dm(t) + " " + t.slice(0, 4); };
  const periodName = ui => (isWeek() ? "Week " + weekText(ui) : monthName(ui.calMonth) + (isActive() ? " · active days" : ""));
  const weekday = iso => new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short" });
  const isBank = r => r.book_kind === "Bank";
  const bookType = r => (isBank(r) ? "Bank book" : "Cash book");
  const count = rows => rows.reduce((a, r) => a + Number(r.lines), 0);
  const plural = n => n + (n === 1 ? " entry" : " entries");
  const showCount = () => getDisplay().calday !== "balance";
  const showBal = () => getDisplay().calday !== "count";
  // a balance: figure + Dr / Cr; short form for the small phone cells (1.25L, 45.3K)
  const drcr = n => (r2(n) === 0 ? "0" : balFig(n) + (n > 0 ? " " + dcWords().dr : " " + dcWords().cr));
  const short = n => { const a = Math.abs(r2(n));
    return a >= 1e7 ? (a / 1e7).toFixed(2) + "Cr" : a >= 1e5 ? (a / 1e5).toFixed(2) + "L" : a >= 1e3 ? (a / 1e3).toFixed(1) + "K" : String(Math.round(a)); };

  // ----- data: one month (or week) at a time -----
  // Everything the period needs (book days, loans / collections, standing entries due, the day balances and, in the Week
  // view, each book's balance) is fetched TOGETHER and put on the screen in ONE draw, so the calendar does not flicker.
  // While a refresh runs the old figures stay on screen; ‹ › (navTo) fetch the next period first, then switch to it.
  const rangeKey = (ui, coId) => { const [from, to] = range(ui), d = getDisplay();
    return JSON.stringify([coId, from, to, !!ui.branches, viewMode(), showBal() ? d.calacc || "cash" : ""]); };
  // the books whose balance the Week view shows: books with entries, and books moved only by loans / collections
  const bookIds = (cal, lc) => [...new Set(cal.concat(lc || []).map(r => r.book_id))].sort();
  async function fetchAll(ui, coId, key) {
    const [from, to] = range(ui), br = !!ui.branches, d = getDisplay();
    const args = { p_company: coId, p_from: from, p_to: to, p_branches: br };
    let cashHead = ui.cashHead;
    const headP = showBal() && !d.calacc && !(cashHead && cashHead.id !== undefined)
      ? sb.from("account_heads").select("ledger_id").eq("head_key", "cash").then(async ({ data }) => {
          const id = data && data[0] && data[0].ledger_id; if (!id) return { id: "", name: "" };
          const l = await sb.from("ledger_accounts").select("id,name").eq("id", id);
          return { id, name: (l.data && l.data[0] && l.data[0].name) || "Cash" }; })
      : Promise.resolve(cashHead);
    const [v, o, du, ln, ch] = await Promise.all([sb.rpc("rpt_voucher_days", args), sb.rpc("rpt_book_other_days", args),
      sb.rpc("standing_due", { p_company: coId, p_from: shift(from.slice(0, 7), -1) + "-01", p_to: to }),
      sb.rpc("rpt_loan_days", args), headP]);
    // owner (migration 056): book lines that come from LOANS / COLLECTIONS are not shown in the calendar (they have their
    // own Loans / Coll. marks); only the book's balance (இருப்பு) still counts them, so their books are kept in ui.lcBooks
    const oRows = o.error ? [] : (o.data || []);
    const other = oRows.filter(r => !r.loancoll).map(r => ({ ...r, voucher_id: null, other: true }));
    const lcBooks = oRows.filter(r => r.loancoll);
    const cal = (v.data || []).concat(other).sort((a, b) => a.vdate < b.vdate ? -1 : a.vdate > b.vdate ? 1 : 0);
    const p = { calKey: key, calCo: coId, cal, lcBooks, calErr: v.error ? niceError(v.error) : "", due: du.error ? [] : (du.data || []),
      lns: ln.error ? {} : Object.fromEntries((ln.data || []).map(r => [String(r.day).slice(0, 10), r])), bal: null, balErr: "" };
    if (ch !== undefined) p.cashHead = ch;
    const acc = showBal() ? d.calacc || (ch && ch.id) : null;
    const ids = perBook() && !br ? bookIds(cal, lcBooks) : [];
    const [bl, ...bks] = await Promise.all([acc ? sb.rpc("rpt_day_balances", { ...args, p_ledger: acc }) : null,
      ...ids.map(id => sb.rpc("rpt_day_balances", { ...args, p_ledger: id, p_branches: false }))]);
    if (bl) { p.balErr = bl.error ? niceError(bl.error) : ""; p.bal = Object.fromEntries((bl.data || []).map(r => [String(r.day).slice(0, 10), Number(r.closing)])); }
    if (perBook() && !br) { p.bkKey = JSON.stringify([key, ids]);
      p.bkBal = Object.fromEntries(ids.map((id, i) => [id, Object.fromEntries((bks[i].data || []).map(r => [String(r.day).slice(0, 10), Number(r.closing)]))])); }
    return p;
  }
  function load(ui, coId) {
    const key = rangeKey(ui, coId);
    if (ui.calKey === key || ui.calWant === key) return;
    ui.calWant = key;
    if (ui.calCo !== coId) Object.assign(ui, { cal: null, due: null, lns: null, bal: null, bkBal: {}, calErr: "" });   // another company: no old figures
    fetchAll(ui, coId, key).then(p => { if (ui.calWant !== key) return; ui.calWant = ""; Object.assign(ui, p); render(); },
      e => { if (ui.calWant !== key) return; ui.calWant = ""; ui.calKey = key; ui.calErr = niceError(e); render(); });
  }
  // ‹ › : fetch the next period first, then show it in one draw (quick clicks add up: the next click starts from the target)
  function navTo(ui, change) {
    const t = Object.assign({}, ui, ui.navTo || {}); change(t); range(t);
    const tgt = { calSel: t.calSel, calMonth: t.calMonth }, key = rangeKey(t, ui.coId);
    ui.navTo = tgt; ui.calWant = key;
    document.body.classList.add("cal-busy");
    fetchAll(t, ui.coId, key).then(p => { if (ui.calWant !== key) return;
      document.body.classList.remove("cal-busy"); ui.calWant = ""; ui.navTo = null; Object.assign(ui, tgt, p); render(); },
      e => { if (ui.calWant !== key) return; document.body.classList.remove("cal-busy"); ui.calWant = ""; ui.navTo = null; Object.assign(ui, tgt); render(); });
  }
  const accName = ui => getDisplay().calacc ? (getDisplay().calaccName || "the chosen account") : (ui.cashHead && ui.cashHead.name) || "Cash";
  // rows of one scope: a day ("2026-12-05") or the whole month (null)
  const inScope = (ui, day) => (ui.cal || []).filter(r => !day || r.vdate === day);
  const scopeText = (ui, day) => (day ? fmtD(day) + " " + weekday(day) : periodName(ui));

  // ----- drilling (pushes onto the Dashboard's path) -----
  // the Cash / Bank book screen itself (own company only, so not with "Include branches"); viewers see it read-only
  const canOpenBook = ui => !ui.branches && !!(env.canOpen && env.canOpen() && env.openVoucher);
  const openBookScreen = (r, day) => env.openVoucher(day, isBank(r) ? "BANK" : "CASH", isBank(r) ? r.book_id : null);
  function openBooks(ui, day) {
    if (!inScope(ui, day).length) return;
    // a day with entries in ONE book (always so with "Cash book only"): straight into that book on that date
    if (day && canOpenBook(ui)) { const ids = [...new Set(inScope(ui, day).map(r => r.book_id))];
      if (ids.length === 1) return openBookScreen(inScope(ui, day)[0], day); }
    ui.stack = [{ t: "books", day, label: day ? scopeText(ui, day) : periodName(ui) }];
    window.scrollTo(0, 0); render();
  }
  function openBook(ui, b, day, openEntry) {
    if (day && canOpenBook(ui)) return openBookScreen(b, day);   // a day's book: open it to see / change its entries
    const vs = inScope(ui, day).filter(x => x.book_id === b.book_id && x.company_code === b.company_code && x.voucher_id);
    if (!vs.length) return;                                    // only loan / collection postings: nothing to drill into here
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
  function addVoucher(ui, iso, askDate) {
    loadBanks(ui);
    if (getDisplay().books === "cash" && !askDate) return env.openVoucher(iso, "CASH", null);   // Cash book only: no choice to make
    ui.addDay = iso; ui.addAsk = !!askDate; render();
  }
  function addSheet(ui) {
    if (!ui.addDay) return null;
    const iso = ui.addDay, close = () => { ui.addDay = null; ui.addAsk = false; render(); };
    const go = (mode, id) => { const d = ui.addDay; ui.addDay = null; ui.addAsk = false; env.openVoucher(d, mode, id); render(); };
    const cashOnly = getDisplay().books === "cash";
    return h("div", { class: "modal", onclick: e => { if (e.target === e.currentTarget) close(); } },
      h("div", { class: "sheet cal-addsheet" },
        h("h2", {}, "Add an entry"),
        ui.addAsk ? h("div", { class: "row cal-adddate", style: "align-items:center;gap:8px;margin-bottom:6px" }, h("span", { class: "s" }, "Date"),
            dateBox(h, { key: "caladd", value: iso, onChange: v => { if (v) { ui.addDay = v; render(); } } }), h("span", { class: "s" }, weekday(iso) + " · choose the book"))
          : h("div", { class: "s" }, fmtD(iso) + " " + weekday(iso) + " · choose the book"),
        h("button", { class: "pick", onclick: () => go("CASH", null) }, h("span", { class: "cal-type cash" }, "Cash book"), h("span", { class: "grow t" }, "Cash")),
        cashOnly ? null : !ui.calBanks ? h("div", { class: "s", style: "padding:8px" }, "Loading the bank books…")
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

  // ----- loans and collections (Loans / Collections screens; the calendar only shows how many and how much) -----
  // phone day box: a very short amount (20K, 1.5L, 2.1Cr)
  const tiny = n => { const a = Math.abs(r2(n)); return a >= 1e7 ? (a / 1e7).toFixed(1) + "Cr" : a >= 1e5 ? (a / 1e5).toFixed(1) + "L" : a >= 1e3 ? Math.round(a / 1e3) + "K" : String(Math.round(a)); };
  const lnOn = (ui, iso) => (ui.lns && ui.lns[iso]) || null;
  const lnSum = ui => Object.values(ui.lns || {}).reduce((a, r) => ({ n: a.n + Number(r.loans), a: a.a + Number(r.loan_amount), c: a.c + Number(r.receipts), k: a.k + Number(r.collected) }), { n: 0, a: 0, c: 0, k: 0 });
  // kind "ln" (loans given) / "co" (collections): can this person open that screen here (own company, not with Include branches)?
  const lnCan = (ui, kind) => !ui.branches && !!(env.canPage && env.canPage(kind === "ln" ? "loans" : "collections"));
  const lnOpen = (ui, kind, iso) => { ui.calSel = iso; if (kind === "ln") env.openLoans(iso); else env.openCollections(iso); };
  const lnItems = r => [Number(r.loans) > 0 && { kind: "ln", label: "Loans", n: Number(r.loans), amt: Number(r.loan_amount), what: r.loans == 1 ? " loan given" : " loans given" },
    (Number(r.receipts) > 0 || Number(r.collected) > 0) && { kind: "co", label: "Collections", n: Number(r.receipts), amt: Number(r.collected), what: r.receipts == 1 ? " receipt" : " receipts" }].filter(Boolean);
  // Month view: one small mark per kind ("Loans 1 · 1,00,000"; phone "L 1.00L")
  const lnMarks = (ui, iso) => { const r = lnOn(ui, iso); if (!r) return [];
    return lnItems(r).map(x => { const can = lnCan(ui, x.kind), tip = x.n + x.what + " on " + fmtD(iso) + ": " + lfig(x.amt) + (can ? ". Tap to open " + x.label + "." : "");
      return h(can ? "button" : "span", { class: "cal-lnc " + x.kind, title: tip, onclick: can ? e => { e.stopPropagation(); lnOpen(ui, x.kind, iso); } : null },
        h("span", { class: "w" }, x.kind === "ln" ? "Loans " : "Coll. "), h("span", { class: "l1" }, x.kind === "ln" ? "L " : "C "), h("span", { class: "cnt" }, h("b", {}, x.n), " · "),
        h("span", { class: "full" }, lfig(x.amt)), h("span", { class: "short" }, tiny(x.amt))); }); };
  // Week view: a card under the day's books, like a book's card
  const lnCards = (ui, iso) => { const r = lnOn(ui, iso); if (!r) return [];
    return lnItems(r).map(x => { const can = lnCan(ui, x.kind);
      return h(can ? "button" : "div", { class: "cal-wk-bk " + x.kind, title: can ? "Open " + x.label + " on " + fmtD(iso) : null, onclick: can ? e => { e.stopPropagation(); lnOpen(ui, x.kind, iso); } : null },
        h("span", { class: "nm" }, x.label), h("span", { class: "s" }, x.n + x.what), h("span", { class: "am" }, h("b", {}, lfig(x.amt)))); }); };

  // ----- what the tile shows -----
  function tile(ui) {
    if (!ui.cal) return { main: "…", sub: periodName(ui) };
    return { main: plural(count(ui.cal)), sub: periodName(ui) };
  }

  // a day's marks: number of entries (tap: that day's book or books), standing entries due, the account's balance
  // wk (Week view): only "N due" - each book's card shows its entries and its own balance (இருப்பு)
  function marks(ui, iso, rows, today, wk) {
    const c = count(rows), sc = showCount() && !wk, sbal = showBal() && !wk, bal = sbal && ui.bal ? ui.bal[iso] : undefined;
    return h("div", { class: "cal-marks" },
      sc && ui.cal && c ? h("button", { class: "cal-chip", title: plural(c) + " on " + fmtD(iso) + ". Tap to open the book.", onclick: e => { e.stopPropagation(); ui.calSel = iso; openBooks(ui, iso); } },
        h("span", { class: "sym", "aria-hidden": "true" }), h("b", {}, c), h("span", { class: "w" }, c === 1 ? " entry" : " entries")) : null,
      (() => { const d = dueOn(ui, iso).filter(open); return d.length ? h("button", { class: "cal-due" + (iso < today ? " over" : ""),
          title: d.length + " standing " + (d.length === 1 ? "entry" : "entries") + " due" + (iso < today ? " (overdue)" : "") + ". Tap to post.",
          onclick: e => { e.stopPropagation(); ui.calSel = iso; ui.dueDay = iso; render(); } }, d.length + " due") : null; })(),
      wk ? null : lnMarks(ui, iso),
      bal !== undefined && iso <= today && (rows.length || lnOn(ui, iso)) ? h("span", { class: "cal-bal " + (r2(bal) > 0 ? "dr" : r2(bal) < 0 ? "cr" : ""), title: accName(ui) + " at the end of " + fmtD(iso) + ": " + drcr(bal) },
        h("span", { class: "full" }, drcr(bal)), h("span", { class: "short" }, r2(bal) ? short(bal) : "0")) : null);
  }

  // ----- the views -----
  // the top of the calendar (both views): ‹ period ›, Month / Week, the period's entries, + Add entry · <picked day>
  function headBar(ui, title, go, sel, unit, askDate) {
    const total = ui.cal ? count(ui.cal) : 0, vm = viewMode();
    const view = v => { if (v === vm) return; setView(v); if (v !== "week" && ui.calSel) ui.calMonth = ui.calSel.slice(0, 7); render(); };
    const vb = (v, t, tip) => h("button", { class: vm === v ? "on" : "", role: "radio", "aria-checked": vm === v ? "true" : "false", title: tip, onclick: () => view(v) }, t);
    return h("div", { class: "cal-head" },
      h("button", { class: "mini", "aria-label": "Previous " + unit, onclick: () => go(-1) }, "‹"),
      h("b", { class: "cal-m" }, title),
      h("button", { class: "mini", "aria-label": "Next " + unit, onclick: () => go(1) }, "›"),
      h("div", { class: "cal-view noprint", role: "radiogroup", "aria-label": "Calendar view" },
        vb("month", "Month", "The whole month"), vb("week", "Week", "Monday to Sunday, each day with its books"),
        vb("active", h("span", {}, h("span", { class: "full" }, "Active days"), h("span", { class: "short" }, "Active")), "Only the days of the month that have entries, loans, collections or standing entries due")),
      h("span", { class: "grow" }),
      !ui.cal ? h("span", { class: "s" }, "Loading...")
        : total ? h("button", { class: "cal-chip", title: "Tap to see the books of the " + unit, onclick: () => openBooks(ui, null) }, h("b", {}, total), h("span", {}, total === 1 ? " entry" : " entries")) : null,
      (() => { const t = lnSum(ui); return t.n || t.c || t.k ? h("span", { class: "cal-lnsum", title: "Loans given and collections in this " + unit + (unitNote() ? " (" + unitNote() + ")" : "") },
        t.n ? h("span", { class: "ln" }, "Loans: ", h("b", {}, t.n), " · " + lfigU(t.a)) : null,
        t.c || t.k ? h("span", { class: "co" }, "Collections: ", h("b", {}, t.c), " · " + lfigU(t.k)) : null, unitNote() && h("span", { class: "s" }, unitNote())) : null; })(),
      canAdd() && h("button", { class: "btn cal-addbtn noprint", title: askDate ? "Add an entry (choose the date)" : "Add an entry on " + fmtD(sel), onclick: () => addVoucher(ui, sel, askDate) },
        "+ Add entry", askDate ? null : h("span", { class: "cal-addd" }, " · " + dm(sel))));
  }
  const balLegend = ui => showBal() && h("div", { class: "s cal-legend" }, ui.balErr ? h("span", { class: "neg" }, ui.balErr)
    : "Balance at the end of each day with entries: " + accName(ui) + " (green " + dcWords().dr + ", red " + dcWords().cr + "). Change it in Settings.");
  const dayCls = (ui, iso, rows, today) => { const c = count(rows);
    return "cal-d" + (iso === today ? " today" : "") + (rows.length ? " has lv" + (c >= 10 ? 3 : c >= 4 ? 2 : 1) : lnOn(ui, iso) ? " has lv1" : "") + (iso === ui.calSel ? " sel" : ""); };
  const pickAttrs = (ui, iso) => { const pick = () => { if (ui.calSel !== iso) { ui.calSel = iso; render(); } };
    return { role: "button", tabindex: "0", "aria-pressed": iso === ui.calSel ? "true" : "false", title: "Pick " + fmtD(iso),
      onclick: pick, onkeydown: e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } } }; };

  function monthView(ui, openEntry, today) {
    if (ui.calErr) return h("div", { class: "err" }, ui.calErr);
    if (isWeek()) return weekView(ui, openEntry, today);
    if (isActive()) return activeView(ui, openEntry, today);
    const m = ui.calMonth, n = lastDay(m);
    if (!ui.calSel || ui.calSel.slice(0, 7) !== m) ui.calSel = today.slice(0, 7) === m ? today : m + "-01";   // the picked day
    const sel = ui.calSel;
    const first = (new Date(m + "-01T12:00:00").getDay() - weekDayNo() + 7) % 7;      // the company's first week day = 0
    const cells = [];
    for (let i = 0; i < first; i++) cells.push(h("div", { class: "cal-d out" }));
    for (let d = 1; d <= n; d++) {
      const iso = m + "-" + pad(d), rows = inScope(ui, iso);
      cells.push(h("div", { class: dayCls(ui, iso, rows, today), ...pickAttrs(ui, iso) },
        h("div", { class: "cal-top" }, h("span", { class: "cal-n" }, d), iso === today ? h("span", { class: "cal-tdy" }, "Today") : null),
        marks(ui, iso, rows, today)));
    }
    while (cells.length % 7) cells.push(h("div", { class: "cal-d out" }));   // the last week complete (the Ledger look rules every box)
    const go = k => navTo(ui, t => { t.calMonth = shift(t.calMonth, k); t.calSel = null; });
    return h("div", { class: "card cal" },
      headBar(ui, monthName(m), go, sel, "month"),
      balLegend(ui),
      canAdd() && h("div", { class: "s cal-legend cal-hint noprint" }, "Tap a day to pick it, then + Add entry. Tap a number to see that day's entries."),
      (() => { const prev = shift(m, -1), late = (ui.due || []).filter(r => open(r) && r.due_date.slice(0, 7) === prev && r.due_date < today).length;
        return late ? h("div", { class: "warn cal-legend" }, late + (late === 1 ? " standing entry" : " standing entries") + " not posted in " + monthName(prev) + ". Tap ‹ to see " + (late === 1 ? "it." : "them.")) : null; })(),
      addSheet(ui), dueSheet(ui, today),
      h("div", { class: "cal-grid cal-s-" + getDisplay().calstyle, style: "--weeks:" + Math.ceil(cells.length / 7) + (wide() && fitH.cal && fitH.weeks === Math.ceil(cells.length / 7) ? ";--cal-h:" + fitH.cal : ""), title: canAdd() ? "Tap a day to pick it, then + Add entry. Tap a number to see that day's entries." : null },
        weekDayNames().map(d => h("div", { class: "cal-wd" }, d)), cells, (setTimeout(fitCal, 0), null)),
      ui.cal && !ui.cal.length && !Object.keys(ui.lns || {}).length ? h("div", { class: "s", style: "margin-top:8px" }, "No entries in " + monthName(m) + ".") : null);
  }

  // one big day (Week view and Active days): the date, "N due", each book of the day with its balance, Loans / Collections
  function dayCard(ui, iso, openEntry, today, sel) {
      const rows = inScope(ui, iso), books = [];
      for (const r of rows) { const k = r.book_id + "|" + r.company_code; let b = books.find(x => x.k === k);
        if (!b) books.push(b = { k, r, lines: 0, inn: 0, out: 0 }); b.lines += Number(r.lines); b.inn += Number(r.received); b.out += Number(r.paid); }
      books.sort((a, b) => isBank(a.r) - isBank(b.r) || a.r.book_name.localeCompare(b.r.book_name));
      return h("div", { class: dayCls(ui, iso, rows, today) + " cal-wk-d" + (sel && iso.slice(0, 7) !== sel.slice(0, 7) ? " other" : ""), ...pickAttrs(ui, iso) },
        h("div", { class: "cal-wk-top" },
          h("span", { class: "cal-wk-wd" }, DAYS0[new Date(iso + "T12:00:00").getDay()]), h("span", { class: "cal-n" }, Number(iso.slice(8))),
          h("span", { class: "cal-wk-mo" }, MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)), iso === today ? h("span", { class: "cal-tdy" }, "Today") : null),
        h("div", { class: "cal-wk-body" },
          marks(ui, iso, rows, today, true),
          books.length > 0 && h("div", { class: "cal-wk-books" }, books.map(b => h("button", { class: "cal-wk-bk " + (isBank(b.r) ? "bank" : "cash"), title: "Open " + bookType(b.r) + " " + b.r.book_name + " on " + fmtD(iso),
              onclick: e => { e.stopPropagation(); ui.calSel = iso; openBook(ui, b.r, iso, openEntry); } },
            h("span", { class: "nm" }, b.r.book_name, ui.branches ? " · " + b.r.company_code : ""),
            h("span", { class: "s" }, plural(b.lines)),
            h("span", { class: "am" }, b.inn ? h("span", { class: "dr" }, dcWords().dr + " " + fig(b.inn)) : null, b.out ? h("span", { class: "cr" }, dcWords().cr + " " + fig(b.out)) : null),
            iruppu(ui, b.r.book_id, iso)))),
          // a book moved only by loans / collections that day: no entries, just its இருப்பு (owner)
          (() => { const seen = new Set(books.map(b => b.r.book_id)), lc = [];
            for (const r of ui.lcBooks || []) if (String(r.vdate).slice(0, 10) === iso && !seen.has(r.book_id) && !(ui.branches)) { seen.add(r.book_id); lc.push(r); }
            return lc.length ? h("div", { class: "cal-wk-books" }, lc.map(r => { const bal = iruppu(ui, r.book_id, iso);
              return bal && h("div", { class: "cal-wk-bk balonly " + (isBank(r) ? "bank" : "cash"), title: bookType(r) + " " + r.book_name + ": balance at the end of " + fmtD(iso) + " (loans / collections only)" },
                h("span", { class: "nm" }, r.book_name), bal); })) : null; })(),
          lnOn(ui, iso) && h("div", { class: "cal-wk-books" }, lnCards(ui, iso)),
          !rows.length && !lnOn(ui, iso) && h("div", { class: "s cal-wk-none" }, "No entries")));
  }

  // ACTIVE DAYS: only the days of the month with something on them, as big cards (few days = a few wide cards that fill
  // the screen; a busy month = many smaller cards that wrap). + Add entry asks for the date (any day, not only these).
  const activeDays = (ui, m) => { const set = new Set();
    for (const r of ui.cal || []) if (String(r.vdate).slice(0, 7) === m) set.add(String(r.vdate).slice(0, 10));
    for (const k of Object.keys(ui.lns || {})) if (k.slice(0, 7) === m) set.add(k);
    for (const r of ui.due || []) if (open(r) && r.due_date.slice(0, 7) === m) set.add(r.due_date);
    return [...set].sort(); };
  function activeView(ui, openEntry, today) {
    const m = ui.calMonth;
    if (!ui.calSel || ui.calSel.slice(0, 7) !== m) ui.calSel = today.slice(0, 7) === m ? today : m + "-01";
    const sel = ui.calSel, days = activeDays(ui, m);
    const go = k => navTo(ui, t => { t.calMonth = shift(t.calMonth, k); t.calSel = null; });
    return h("div", { class: "card cal" },
      headBar(ui, monthName(m), go, sel, "month", true),
      canAdd() && h("div", { class: "s cal-legend cal-hint noprint" }, "Only the days with something on them. Tap a book to open it on that day; + Add entry for any date."),
      addSheet(ui), dueSheet(ui, today),
      (loadBookBals(ui, m + "-01", m + "-" + pad(lastDay(m))), null),
      !ui.cal ? h("div", { class: "s", style: "padding:10px 0" }, "Loading…")
        : !days.length ? h("div", { class: "s cal-act-none" }, "No entries in " + monthName(m) + ".")
        : h("div", { class: "cal-wk cal-act cal-s-" + getDisplay().calstyle + (days.length <= 7 ? " few" : ""), style: (days.length <= 7 ? "grid-template-columns:repeat(" + Math.max(days.length, 3) + ",minmax(0,1fr));" : "") + (wide() && fitH.act ? "--wk-h:" + fitH.act : "") },
            days.map(iso => dayCard(ui, iso, openEntry, today, null)), (setTimeout(fitAct, 0), null)));
  }

  // Week: Monday to Sunday, big days with room for each book of the day (tap a book to open it on that day)
  function weekView(ui, openEntry, today) {
    ensureSel(ui);
    const sel = ui.calSel, [f] = range(ui), days = Array.from({ length: 7 }, (_, i) => addDays(f, i));
    const go = k => navTo(ui, t => { t.calSel = addDays(t.calSel, 7 * k); t.calMonth = t.calSel.slice(0, 7); });
    const cells = days.map(iso => dayCard(ui, iso, openEntry, today, sel));
    loadBookBals(ui, days[0], days[6]);
    return h("div", { class: "card cal" },
      headBar(ui, weekText(ui), go, sel, "week"),
      canAdd() && h("div", { class: "s cal-legend cal-hint noprint" }, "Tap a day to pick it, then + Add entry. Tap a book to open it on that day."),
      addSheet(ui), dueSheet(ui, today),
      h("div", { class: "cal-wk cal-s-" + getDisplay().calstyle, style: wide() && fitH.wk ? "--wk-h:" + fitH.wk : null }, cells, (setTimeout(fitWeek, 0), null)));
  }
  // Week view: each book's balance at the end of each day (rpt_day_balances, one call per book of the week);
  // not with "Include branches" (a book of several companies)
  function loadBookBals(ui, from, to) {
    if (!ui.cal || ui.branches) return;
    const ids = bookIds(ui.cal, ui.lcBooks), key = JSON.stringify([ui.calKey, ids]);
    if (ui.bkKey === key) return;
    ui.bkKey = key; ui.bkBal = {};
    const co = ui.coId;
    Promise.all(ids.map(id => sb.rpc("rpt_day_balances", { p_company: co, p_ledger: id, p_from: from, p_to: to, p_branches: false })
      .then(({ data }) => [id, Object.fromEntries((data || []).map(r => [String(r.day).slice(0, 10), Number(r.closing)]))])))
      .then(list => { if (ui.bkKey !== key) return; ui.bkBal = Object.fromEntries(list); render(); });
  }
  // இருப்பு (balance in hand) of a book at the end of the day; below zero in red with the Cr word
  const iruppu = (ui, id, iso) => { const v = ui.bkBal && ui.bkBal[id] ? ui.bkBal[id][iso] : undefined;
    if (v === undefined) return null;
    return h("span", { class: "cal-wk-bal" + (r2(v) < 0 ? " neg" : ""), title: "Balance at the end of " + fmtD(iso) },
      (getDisplay().words === "ta" ? "இருப்பு" : "Balance") + " ", h("b", {}, balFig(v) + (r2(v) < 0 ? " " + dcWords().cr : ""))); };
  // the last fitted heights: a redrawn grid starts with them, so it does not jump while fitWeek / fitCal measure again
  const fitH = {};
  const wide = () => window.innerWidth >= 761;
  // laptop / tablet: the week fills the height left in the window
  function fitWeek() {
    const g = document.querySelector(".cal-wk"); if (!g) return;
    if (window.innerWidth < 761) { g.style.removeProperty("--wk-h"); return; }
    const z = window.appZoom || 1;
    fitH.wk = Math.max(Math.floor((window.innerHeight - g.getBoundingClientRect().top) / z) - 38, 160) + "px";
    g.style.setProperty("--wk-h", fitH.wk);
  }

  // Active days, laptop / tablet: one or two rows of cards fill the height left in the window; more rows keep their own height
  function fitAct() {
    const g = document.querySelector(".cal-act"); if (!g) return;
    if (window.innerWidth < 761) { g.style.removeProperty("--wk-h"); return; }
    const z = window.appZoom || 1, cols = getComputedStyle(g).gridTemplateColumns.split(" ").filter(Boolean).length || 1;
    const rows = Math.ceil(g.children.length / cols), left = Math.floor((window.innerHeight - g.getBoundingClientRect().top) / z) - 36;
    fitH.act = (rows <= 2 ? Math.max(Math.floor(left / rows) - 6, 180) : 180) + "px";
    g.style.setProperty("--wk-h", fitH.act);
    // a card is never cut: the row grows to the busiest card
    let more = 0; for (const d of g.children) more = Math.max(more, d.scrollHeight - d.clientHeight);
    if (more > 0) { fitH.act = Math.ceil(parseFloat(fitH.act) + more + 2) + "px"; g.style.setProperty("--wk-h", fitH.act); }
  }

  // laptop / tablet: the month fills the height left in the window (no scrolling); phone: fixed small days
  function fitCal() {
    const g = document.querySelector(".cal-grid"); if (!g) return;
    if (window.innerWidth < 761) { g.style.removeProperty("--cal-h"); return; }
    const z = window.appZoom || 1, wd = g.querySelector(".cal-wd"), weeks = Number(getComputedStyle(g).getPropertyValue("--weeks")) || 6;
    const left = window.innerHeight - g.getBoundingClientRect().top - (wd ? wd.getBoundingClientRect().height : 0) - 30 * z;
    let ch = Math.max(Math.floor(left / weeks / z) - 4, 56);
    g.style.setProperty("--cal-h", ch + "px"); fitH.cal = ch + "px"; fitH.weeks = weeks;
    // anything still below the window (a note under the month): take it off the days
    const mn = g.closest(".main"), over = mn ? mn.scrollHeight - mn.clientHeight : 0;
    if (over > 0 && ch > 56) { fitH.cal = Math.max(ch - Math.ceil(over / z / weeks) - 1, 56) + "px"; g.style.setProperty("--cal-h", fitH.cal); }
    // owner: a busy day (entries, Loans, Coll., balance) was cut off and looked scrambled: never cut a day's marks;
    // the days grow to the busiest day and the month scrolls a little instead
    const cur = parseFloat(fitH.cal) || ch;
    let more = 0;
    for (const d of g.querySelectorAll(".cal-d:not(.out)")) more = Math.max(more, d.scrollHeight - d.clientHeight);
    if (more > 0) { fitH.cal = Math.ceil(cur + more + 2) + "px"; g.style.setProperty("--cal-h", fitH.cal); }
  }
  if (!window.__calFit) { window.__calFit = true; window.addEventListener("resize", () => { fitCal(); fitWeek(); fitAct(); }); }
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
    // one row per date: the book's own entries and the loan / collection postings of that day together
    const vs = [];
    for (const x of inScope(ui, top.day).filter(x => x.book_id === top.book && x.company_code === top.co)) {
      const d = vs.find(y => y.vdate === x.vdate);
      if (!d) vs.push({ ...x }); else { d.lines = Number(d.lines) + Number(x.lines); d.received = Number(d.received) + Number(x.received);
        d.paid = Number(d.paid) + Number(x.paid); d.voucher_id = d.voucher_id || x.voucher_id; }
    }
    let n = 0, i = 0, o = 0;
    const rows = vs.map(v => { n += Number(v.lines); i += Number(v.received); o += Number(v.paid);
      return h("div", { class: "cal-row click", role: "button", onclick: () => canOpenBook(ui) ? openBookScreen(v, v.vdate) : v.voucher_id && openEntry(ui, "voucher", v.voucher_id, entryLabel(ui, v)) },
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

  return { load, tile, monthView, booksView, vlistView, rootLabel: ui => "Calendar · " + periodName(ui) };
}
