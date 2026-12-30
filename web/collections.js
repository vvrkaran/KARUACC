// Collections: one day's receipts for the company you are working in, laid out like the cash book (same keys).
// Each line: Customer -> Loan -> (Due, worked out) -> Amount -> Mode (Bank / Col Ac, a label for the totals) -> Narration.
// Paid in (Cash, or a bank book) only with Settings > Collections > Paid in "Multiple selection" (migration 081); else every line goes to Cash.
// Dues are paid oldest first; the Due column shows the due this money goes to, what is overdue and the balance left.
// Laptop and tablet: No / Customer / Loan / Due / Amount / Paid in / Narration / …
// Phone: No / Customer (loan and due under it) / Amount / … (Paid in and narration in the … menu).
// Saving replaces the whole day (save_collections_day -> save_collections, migrations 034, 057: an imported day of the current
// financial year may be changed too; its old book lines are removed first): Cash / bank Dr and Collections Cr, the day's totals.
import { dateBox, keysButton, dateTyping, weekStartOf, weekDay } from "./datebox.js";
import { nf, getDisplay, markEl, odW } from "./display.js";   // figures: Settings > Figures
import { popup } from "./popup.js";
import { dueMarks, loanBtn, loanPop } from "./loanpop.js";
import { loadGroups, getGroups, groupTag } from "./loangroups.js";   // the Load pop-up's Group column (A / B / C, as Loan health)   // 182 the dues look of every loan pop-up
import { staleCustCounts } from "./loancounts.js";   // the customer pop-ups' loan counts              // the standard pop-up (Dues · customer is its model)
import { askLeave, footButtons, WORDS, nav as leaveNav, gate, blocked } from "./leave.js";
// the "⌨ Keys" list of this screen ([keys, what]; a row with one item is a heading)
const COLL_KEYS = [["Moving"], ["← → ↑ ↓", "Move between cells"], ["Tab", "Next cell"],
  ["Alt+D", "To the date: type 5 · 5/11 · 05112026 · t = today, then Enter (↑ ↓ a day, PgUp PgDn a month)"], ["Alt+← / Alt+→", "Day before / after"],
  ["Entering a line"], ["A–Z", "On Customer: a letter opens the list with it; ↓ and Enter choose (one open loan is taken at once, else Enter picks the loan)"],
  ["Enter", "Amount: keeps the amount due and goes to the line's Mode (or type another amount, then Enter); Enter on Mode goes to the next line's Customer"], ["F2", "Change the amount without clearing it"],
  ["→", "From Amount to Mode and Narration (and Paid in with Multiple selection)"], ["B / C / R or 1 / 2 / 3", "On Mode: Bank / Col Ac / ReLoan (Alt+↓ or a click opens the list; → goes on to Narration)"], ["Alt+1 / 2 / 3", "From any cell of the line (also while typing the amount): Bank / Col Ac / ReLoan"], ["Esc", "Undo what was typed in the cell"],
  ["Look up"], ["F3", "Dues of the line's loan (or tap Due)"], ["F4", "All receipts of the line's loan (or tap Balance)"], ["F6", "Totals per Line or per Mode (or tap the totals at the bottom)"], ["F7", "Dues this week: put a due on the sheet (Enter), all of them (Alt+A)"], ["Esc", "Close the list"],
  ["Lines"], ["Click the line No.", "Select the line; then Delete removes it (Undo shows)"], ["Alt+I", "A blank line below"], ["Alt+R", "Delete the line (Undo shows)"], ["↓", "On the last line: adds a blank line"],
  ["Save"], ["Ctrl+S or F10", "Save and go on (stay on the day)"], ["Shift+F10", "Save & close"], ["Alt+N", "New…: loan, cash / bank entry, collection, customer"], ["Alt+H", "Home: close everything"], ["F9", "Calculator (from an amount: Enter twice puts the answer there)"]];
export function makeCollectionsPage(env) {
  const { h, sb, state, render, toast, niceError } = env;

  const pad = n => String(n).padStart(2, "0");
  const todayISO = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  const addDays = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  const weekday = iso => new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long" });
  const fmtD = iso => iso ? iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) : "";
  // the loan date as 6 digits like the old DOS screen (160226) and its repeat: MLY / 7D / 14D ...
  const d6 = iso => iso ? iso.slice(8, 10) + iso.slice(5, 7) + iso.slice(2, 4) : "";
  const freq = lo => !lo.frequency ? "" : lo.frequency === "MONTHLY" ? "MLY" : (d => d === 14 ? "2WK" : d + "D")(lo.every_days || 1);
  const loanD = lo => (d6(lo.loan_date) + " " + freq(lo)).trim();
  const shortD = iso => iso ? iso.slice(8, 10) + "/" + iso.slice(5, 7) : "";
  const fD = iso => iso ? String(iso).slice(8, 10) + "/" + String(iso).slice(5, 7) + "/" + String(iso).slice(0, 4) : "";   // 07/12/2026 (the marks pop-up)
  const num = v => { const x = Number(String(v || "").replace(/,/g, "")); return isFinite(x) && x > 0 ? x : 0; };
  const fig = n => nf(Number(n || 0), { maximumFractionDigits: 2 });
  const canPost = () => state.me && ["admin", "manager", "agent"].includes(state.me.role);
  const newLine = mode => ({ party: "", loan: "", amt: "", mode: mode || "", pm: "CHEQUE", nar: "" });
  // the MODE of a line (owner: "a flag Cash / RTGS / Bank / GPay, simple"): a label for the totals only, no posting change
  // ONLY TWO (owner: "in the mode, default is Bank; remove all other options; I need only Bank, Col Ac"; migration 131 turned old
  // RTGS / GPay lines into Bank): Bank (code CHEQUE, the default) and Col Ac (= the Cash mode, code CASH)
  // + RELOAN (owner, 30/12/2026, migration 190): "ReLoan" = a re-loan taken without paying in full (the second loan's payout
  // is less); a FLAG only: it saves and posts as any line; Loan health > Collections by week shows it apart from Collected
  const PMODES = [["CHEQUE", "Bank", "b"], ["CASH", "Col Ac", "c"], ["RELOAN", "ReLoan", "r"]];
  const PM_OLD = { RTGS: "RTGS", GPAY: "GPay" };
  const pmName = v => (PMODES.find(m => m[0] === v) || [0, PM_OLD[v] || "Col Ac"])[1];
  const isBlank = l => !l.party && !l.loan && !String(l.amt || "").trim() && !l.nar.trim();
  const WIDE = 740;
  const isWide = () => window.innerWidth >= 760 && window.innerWidth / (window.appZoom || 1) >= WIDE;
  let wasWide = isWide();
  window.addEventListener("resize", () => { const w = isWide(); if (w !== wasWide) { wasWide = w; if (state.view === "collections") render(); } });

  // ---------- loading ----------
  function loadStatic(ui) {
    if (ui.staticStarted) return;
    ui.staticStarted = true;
    Promise.all([
      sb.from("ledger_accounts").select("id,name,code,kind,nature,account_groups(name)").eq("active", true).eq("kind", "Bank").order("name"),
      sb.from("account_heads").select("head_key,ledger_id").in("head_key", ["cash", "collections"]),
      sb.from("parties").select("id,name,name_ta,code,phone,address,area,old_id,old_code,line,line_id").eq("company_id", state.company.id).eq("active", true).order("name").order("id"),
      sb.from("lines").select("id,name,code").eq("active", true).order("name"),
    ]).then(([b, hd, p, ln]) => {
      const er = b.error || hd.error || p.error || ln.error; if (er) ui.error = niceError(er);
      ui.banks = b.data || [];
      const head = k => ((hd.data || []).find(x => x.head_key === k) || {}).ledger_id || null;
      ui.cashId = head("cash"); ui.collId = head("collections");
      ui.parties = p.data || []; ui.lineList = ln.data || []; ui.idx = null;
      ui.staticDone = true; render();
    });
  }
  // the day's sheet, its loans and the dues of the loans on its lines come in ONE call (migration 050) and go on screen
  // in ONE draw; the sheet shown before stays (dimmed) until then, so changing the day does not flicker (owner)
  async function loadDay(ui, key) {
    ui.loading = true; ui.error = "";
    // the NPA loans of the day (migration 059) come in at the same time: only a small "NPA" mark on their lines
    const [{ data, error }, np, wo] = await Promise.all([sb.rpc("collection_context", { p_company: state.company.id, p_date: ui.date }),
      sb.rpc("loan_npa_ids", { p_company: state.company.id, p_ason: ui.date }),   // only the ids (migration 122: light)
      sb.rpc("loan_wo_ids", { p_company: state.company.id })]).then(x => x, () => [{}, {}, {}]);   // written-off loans (migration 153)
    if (ui.key !== key) return;
    ui.npa = new Set(((np && np.data) || []).map(x => x.loan_id));
    // WRITTEN OFF (migration 153): a receipt dated after the write-off is a RECOVERY (posted to Bad debts recovered)
    ui.wo = new Map(((wo && wo.data) || []).map(x => [x.loan_id, x.wo_date]));
    if (error) { ui.loading = false; ui.error = niceError(error); ui.ctx = null; ui.lines = []; ui.shownKey = key; render(); return; }
    if (data.dues) addDues(ui, data.dues, (data.lines || []).map(l => l.loan_id));
    else await loadDues(ui, (data.lines || []).map(l => l.loan_id));   // an older database without dues in the answer
    if (ui.key !== key) return;
    ui.loading = false; ui.shownKey = key;
    applyCtx(ui, data);
    render();
  }
  function addDues(ui, rows, ids) {
    ui.dues ||= {};
    for (const id of ids) if (id) ui.dues[id] = [];
    for (const d of rows) (ui.dues[d.loan_id] ||= []).push(d);
    for (const id of ids) if (id) ui.dues[id].sort((a, b) => a.due_no - b.due_no);
  }
  function applyCtx(ui, ctx) {
    ui.ctx = ctx; ui.idx = null;
    ui.loans = ctx.loans || [];
    ui.lines = (ctx.lines || []).map(l => ({ co: l.collected_on || "", saved: true, party: l.party_id, loan: l.loan_id, amt: String(Number(l.amount)), mode: l.ledger_id, pm: l.pay_mode || "CASH", nar: l.narration || "", agent: l.agent || null, dp: l.due_pay_id || null }));   // agent: approved from the phone (migration 100)
    ui.dirty = false;
  }
  // the dues of the loans in use (loaded once per loan; dues are paid oldest first)
  async function loadDues(ui, ids) {
    ui.dues ||= {};
    const need = [...new Set(ids.filter(id => id && !ui.dues[id]))];
    if (!need.length) return;
    const { data, error } = await sb.from("loan_dues").select("loan_id,due_no,due_date,amount").in("loan_id", need).order("due_no");
    if (error) { ui.error = niceError(error); return; }
    addDues(ui, data || [], need);
  }

  let keyHook = null, fitHook = null, popClose = null, dlKeyH = null;
  document.addEventListener("keydown", e => {
    // the Dues / Receipts list is open: Esc, F3 or F4 close it (the page keys wait)
    if (popClose && state.view === "collections" && document.querySelector(".cpop")) { if (["Escape", "F3", "F4", "F6", "F7"].includes(e.key)) { e.preventDefault(); popClose(); } return; }
    if (keyHook && state.view === "collections" && !document.querySelector(".modal")) keyHook(e); });
  window.addEventListener("resize", () => { if (fitHook && state.view === "collections") fitHook(); });
  // the Dues this week pop-up takes its keys FIRST (capture), so Enter never reaches the sheet cell behind it
  document.addEventListener("keydown", e => { if (dlKeyH && state.view === "collections" && document.querySelector(".cpop") && !document.querySelector(".mp-sheet") && dlKeyH(e)) { e.stopPropagation(); } }, true);

  return function collectionsPage() {
    wasWide = isWide();
    const ui = (state.ui.collections ||= { date: todayISO(), lines: [], ctx: null, key: "", loading: false, error: "", menu: null, dirty: false, saving: false, lineF: "" });
    if (state.collDate) { ui.date = state.collDate; state.collDate = null; }   // opened from a calendar day
    const co = state.company;
    loadStatic(ui);
    const key = co.id + "|" + ui.date;
    if (ui.key !== key) { ui.key = key; loadDay(ui, key); }
    const ready = !!(ui.staticDone && ui.ctx && !ui.loading && ui.shownKey === key);
    // another day of the same company is on screen while this one loads: keep it, dimmed and locked (no flicker)
    const stale = !ready && ui.staticDone && ui.ctx && ui.shownKey && ui.shownKey.split("|")[0] === co.id;
    const post = canPost() && !stale;
    if (post && ready && ui.lines.length === 0) ui.lines.push(newLine(ui.cashId));
    if (isWide() && ready && ui.focusKey !== key && ui.lines.length) { ui.focusKey = key; ui.refocus ||= { i: ui.lines.length - 1, c: "cu" }; }
    const refs = {};
    // Settings > Collections > Paid in: "cash" (default) = no Paid in column, every line to Cash; "multi" = Cash or a bank book per line.
    // A day saved earlier with a bank line still shows the column, so nothing is hidden.
    const multi = getDisplay().collpay === "multi";
    const showMd = multi;
    // COLLECTED ON (owner: plan step 2; migration 132): Settings > Collections > Collected on = up to N days AFTER the posting
    // date (this sheet's date). N > 0: a "Coll. on" column (laptop) / a choice in the … menu (phone); every new line takes the
    // line above's date (the first: today when it is in the range, else the posting date); + / - a day, T today, a digit
    // types the day; never before the posting date. N = 0: no column, each line is collected on the sheet date.
    const gap = Number(getDisplay().collgap) || 0, showCo = gap > 0;
    const coMax = addDays(ui.date, gap), coIn = v => v >= ui.date && v <= coMax;
    const coFirst = () => { const t = todayISO(); return coIn(t) ? t : ui.date; };
    { let prev = ""; for (const l of ui.lines || []) { if (!l.co || (!showCo && !l.saved)) l.co = showCo ? (prev || coFirst()) : ui.date; prev = l.co; } }
    const coText = v => v ? weekday(v).slice(0, 3) + " " + v.slice(8, 10) + "/" + v.slice(5, 7) : "";
    // ALWAYS CASH MEANS CASH (owner: "it shouldn't show Paid in; all imported are CASH A/C only; the setting is correct"):
    // with Settings > Collections > Paid in = Always Cash, lines saved earlier into a bank book (e.g. by the import) show
    // and save as Cash, once per loaded day (the Cash head and the day load separately: done when both are in);
    // ui.wasBank counts them for the note next to Save (nothing is changed in the database until Save)
    if (!multi && ui.cashId && ui.ctx && ui.cashFixed !== ui.ctx) { ui.cashFixed = ui.ctx; ui.wasBank = 0;
      for (const l of ui.lines) if (!l.mode || l.mode !== ui.cashId) { if (l.mode) ui.wasBank++; l.mode = ui.cashId; } }

    // ----- lookups -----
    // lookups through maps, built once per loaded day: with 1,500 loans and 60 lines a list search per cell took seconds
    const ix = (ui.idx && ui.idx.loans === ui.loans && ui.idx.parties === ui.parties) ? ui.idx : (ui.idx = (() => {
      const lm = new Map(), pm = new Map(), byP = new Map();
      for (const x of ui.loans || []) { lm.set(x.id, x); (byP.get(x.party_id) || byP.set(x.party_id, []).get(x.party_id)).push(x); }
      for (const x of ui.parties || []) pm.set(x.id, x);
      return { loans: ui.loans, parties: ui.parties, lm, pm, byP };
    })());
    const loanOf = id => ix.lm.get(id);
    const partyOf = id => ix.pm.get(id);
    const modeName = id => id === ui.cashId ? "Cash" : ((ui.banks || []).find(b => b.id === id) || {}).name || "";
    // money already paid on a loan before line i (other days + the lines above on this sheet)
    const paidBefore = (i, loanId) => { const lo = loanOf(loanId); let p = lo ? Number(lo.paid) : 0;
      ui.lines.forEach((x, j) => { if (j < i && x.loan === loanId) p += num(x.amt); }); return p; };
    // the due this line pays into, what is overdue on the day, and the balance after this line
    const dueInfo = i => {
      const l = ui.lines[i], lo = loanOf(l.loan); if (!lo) return null;
      const dues = (ui.dues || {})[l.loan]; const paid = paidBefore(i, l.loan);
      const bal = Number(lo.loan_amount) - paid;
      if (!dues) return { bal, after: bal - num(l.amt), loading: true };
      let cum = 0, next = null, upto = 0;
      // SMALL SHORT (migration 144): a due short within the Settings tolerance counts as paid, so the next due is shown
      const sp = Number(getDisplay().shortpct) || 0, cap = Number(getDisplay().shortcap) || 500;
      const tol = d => sp > 0 && d !== dues[dues.length - 1] ? Math.round(Math.min(Number(d.amount) * sp / 100, cap) * 100) / 100 : 0;
      for (const d of dues) { cum += Number(d.amount); if (!next && cum - paid > tol(d)) next = { ...d, pending: cum - paid }; if (d.due_date <= ui.date) upto = cum; }
      return { bal, after: bal - num(l.amt), next, n: dues.length, overdue: Math.max(0, upto - paid) };
    };
    const lineBad = (l, i) => {
      if (isBlank(l)) return false;
      if (!l.party || !l.loan || !(num(l.amt) > 0) || !l.mode) return true;
      // more than the loan's balance is ALLOWED (owner, migration 076: reconciliation; fix later): the Balance shows the
      // minus in red and a note says so next to Save (overNote), but the line does not block Save
      return !!(num(l.amt) % 1) || !!(l.co && !coIn(l.co));
    };
    const yc = env.years.check(co, ui.date);
    const outsideYear = !!yc.msg;
    const real = () => ui.lines.filter(l => !isBlank(l));
    const valid = () => !outsideYear && ui.lines.every((l, i) => !lineBad(l, i));
    // WHY SAVE IS OFF (owner: "I changed a collection amount but Save is not enabled"): the first reason, in red next to Save
    const lineWhy = (l, i) => {
      if (isBlank(l)) return "";
      if (!l.party) return "choose the customer"; if (!l.loan) return "choose the loan";
      if (!(num(l.amt) > 0)) return "type the amount"; if (num(l.amt) % 1) return "whole rupees only"; if (!l.mode) return multi ? "choose Paid in" : "set the Cash head (Posting Accounts Assignment)";
      if (l.co && !coIn(l.co)) return "collected on " + fD(l.co) + " – it must be " + (gap ? "from " + fD(ui.date) + " to " + fD(coMax) : "the posting date " + fD(ui.date));
      return "";
    };
    const overNote = () => { const o = []; ui.lines.forEach((l, i) => { if (isBlank(l)) return; const d = dueInfo(i); if (d && !d.loading && d.after < 0) o.push(i + 1); });
      if (!o.length) return ""; const d = dueInfo(o[0] - 1);
      return o.length === 1 ? "Line " + o[0] + ": " + fig(-d.after) + " over the loan balance – allowed, check later" : "Lines " + o.join(", ") + ": over the loan balance – allowed, check later"; };
    // THE SAME LOAN TWICE ON THE DAY (owner: "when I add loans twice (same loan) it is not showing any indicator"): allowed
    // (two receipts can be real), but each such line gets a "2×" mark and an orange note names the lines
    const dupOf = i => { const lo = ui.lines[i] && ui.lines[i].loan; if (!lo) return []; const o = []; ui.lines.forEach((x, j) => { if (j !== i && x.loan === lo) o.push(j + 1); }); return o; };
    // more than is due on the day (the overdue, at least the next due's pending part) or over the loan balance
    const overOf = i => { const l = ui.lines[i], a = num(l.amt); if (!l.loan || !(a > 0)) return null; const d = dueInfo(i); if (!d || d.loading) return null;
      const due = Math.max(d.overdue || 0, d.next ? Number(d.next.pending) : 0), extra = a - due;
      if (d.after < 0) return { overBal: true, a, d, due, extra };
      return extra > 0 ? { overBal: false, a, d, due, extra } : null; };
    // the details pop-up of a line's marks (standard popup.js look)
    const markPop = i => {
      const l = ui.lines[i], lo = loanOf(l.loan) || {}, d = dueInfo(i) || {}, dp = dupOf(i), ov = overOf(i), back = document.activeElement;
      const p = partyOf(l.party) || {}; let el = null;
      const close = () => { if (el) el.remove(); if (back && back.isConnected) back.focus({ preventScroll: true }); };
      const rows = [];
      if (dp.length) [i + 1, ...dp].sort((x, y) => x - y).forEach(n => { const x = ui.lines[n - 1];
        rows.push({ cls: n === i + 1 ? "today" : null, cells: ["Line " + n, "Same loan", fig(num(x.amt)), n === i + 1 ? "this line" : ""] }); });
      if (ov) rows.push({ cls: "late", cells: ["Line " + (i + 1), ov.overBal ? "Over the balance" : "More than due", fig(ov.a),
        ov.overBal ? "balance " + fig(d.bal) + " → " + fig(d.after) : "due now " + fig(ov.due) + " · " + fig(ov.extra) + " in advance"] });
      const notes = [dp.length && "The same loan is on " + (dp.length + 1) + " lines of this day (total " + fig([i + 1, ...dp].reduce((t, n) => t + num(ui.lines[n - 1].amt), 0)) + "). Two receipts can be right; check it was not entered twice.",
        ov && (ov.overBal ? "This line takes the loan " + fig(-d.after) + " over its balance. It is allowed (to be fixed later); the loan becomes closed."
          : "Due on " + fD(ui.date) + ": " + fig(ov.due) + (d.overdue ? " (" + odW(1) + " " + fig(d.overdue) + ")" : d.next ? " (due " + d.next.due_no + "/" + d.n + ")" : "") + ". This line pays " + fig(ov.extra) + " more: it goes to the next dues, oldest first.")].filter(Boolean).join(" ");
      el = popup(h, { title: "Check line " + (i + 1) + " · " + (p.name || "?"), sub: "Loan Date: " + fD(lo.loan_date) + " · " + fig(lo.loan_amount) + " · balance before this line " + fig(d.bal),
        chips: [["Amount", fig(num(l.amt))], ["Due now", fig(ov ? ov.due : Math.max(d.overdue || 0, d.next ? Number(d.next.pending) : 0))], ["Balance after", fig(d.after), d.after < 0 ? "neg" : null]],
        cols: [{ t: "Line" }, { t: "What" }, { t: "Amount", n: true }, { t: "" }], rows, note: notes, onClose: close });
      document.body.append(el); const x = el.querySelector(".cp-hd button"); if (x) x.focus({ preventScroll: true });
    };
    // put the marks on a line (also while the amount is typed: the line is updated in place, without a redraw)
    const setMarks = (row, i) => { const dp = dupOf(i), ov = overOf(i), nc = row.querySelector(".c.no"); if (!nc) return;
      row.classList.toggle("dup", dp.length > 0);
      const old = nc.querySelector(".ln-marks"); if (old) old.remove();
      // the symbols follow Settings > Marks on entry lines (owner: "Same collection 2, Over collection !"): mkdup / mkover
      const mk = [dp.length && markIc("dup-ic", markEl(h, "mkdup", dp.length + 1, null, "bad"), "The same loan is also on line " + dp.join(", ") + " – click for details", i),
        ov && markIc("ovr-ic" + (ov.overBal ? " bad" : ""), markEl(h, "mkover", 1, null, ov.overBal ? "bad" : ""), (ov.overBal ? "Over the loan balance" : "Paid more than is due") + " – click for details", i)].filter(x => x && x.firstChild);
      if (mk.length) nc.prepend(h("span", { class: "ln-marks" }, ...mk)); };
    const markIc = (cls, el, tip, i) => h("span", { class: "ln-mark " + cls, title: tip, role: "button", tabindex: "-1", "aria-label": tip,
      onmousedown: e => { e.preventDefault(); e.stopPropagation(); }, onclick: e => { e.preventDefault(); e.stopPropagation(); markPop(i); } }, el);
    const dupNote = () => { for (let i = 0; i < ui.lines.length; i++) { const o = dupOf(i); if (o.length) return "Same loan on lines " + [i + 1, ...o].join(", ") + " – entered twice?"; } return ""; };
    // SMALL SHORT AT ENTRY (owner: a receipt of 35,900 left a due 100 short; B "catch it at entry"): after the LAST line of a
    // loan on the sheet, the loan's money ends just short of a due (at most 2% of it and ₹1,000): an orange note, never blocks
    const shortOf = i => { const l = ui.lines[i]; if (!l.loan || !(num(l.amt) > 0)) return null;
      if (ui.lines.some((x, j) => j > i && x.loan === l.loan && num(x.amt) > 0)) return null;      // a later line of the loan decides
      const dues = (ui.dues || {})[l.loan]; if (!dues) return null;
      const tot = paidBefore(i, l.loan) + num(l.amt); let cum = 0;
      for (const d of dues) { const a = Number(d.amount); cum += a;
        if (cum > tot) { const left = cum - tot; return left < num(l.amt) && left <= Math.min(a * 0.02, 1000) ? { no: d.due_no, left } : null; } }
      return null; };
    const shortNote = () => { for (let i = 0; i < ui.lines.length; i++) { const x = shortOf(i);
        if (x) return "Line " + (i + 1) + ": leaves " + fig(x.left) + " short on due " + x.no + " – typed right?"; } return ""; };
    const whyNot = () => { if (outsideYear) return ""; for (let i = 0; i < ui.lines.length; i++) { const w = lineWhy(ui.lines[i], i); if (w) return "Line " + (i + 1) + ": " + w; } return ""; };
    const bankNote = () => ui.wasBank ? ui.wasBank + (ui.wasBank === 1 ? " line was" : " lines were") + " saved in a bank book; shown as Cash (Settings: Paid in Always Cash), stored as Cash when this day is next saved" : "";
    const setWhy = el => { const w = whyNot(), o = w ? "" : dupNote() || shortNote() || overNote() || bankNote(); el.textContent = w || o; el.className = "cwhy" + (o ? " over" : ""); return el; };
    const whyEl = () => (refs.why = setWhy(h("span", { class: "cwhy", role: "status" })));
    const canSave = () => post && ready && !ui.saving && valid() && (real().length > 0 || ui.ctx.version > 0) && ui.dirty;
    // why Save cannot save now, in words (leave.js gate; the cursor goes to the place)
    const whyCol = t => /customer/.test(t) ? "cu" : /loan/.test(t) ? "ln" : /Paid in|Cash head/.test(t) ? "pm" : /collected on/.test(t) ? "co" : "amt";
    const why = () => { const w = []; if (!post) return w;
      if (!ready) return [{ t: "Still loading the day, a moment", soft: true }];
      if (outsideYear) w.push({ t: yc.msg, go: () => { const d = document.querySelector(".main input.dtb-in"); if (d) { d.focus(); if (d.select) d.select(); } } });
      ui.lines.forEach((l, i) => { const t = lineWhy(l, i); if (t) w.push({ t: "Line " + (i + 1) + ": " + t, go: () => focusCell(i, whyCol(t)) }); });
      if (!w.length && !(real().length > 0 || ui.ctx.version > 0)) w.push({ t: "Nothing to save yet: type a collection first", soft: true, go: () => focusCell(0, "cu") });
      if (!w.length && !ui.dirty) w.push({ t: "Nothing changed since the last save", soft: true });
      return w; };
    const totals = () => { let c = 0, b = 0, n = 0; for (const l of real()) { const a = num(l.amt); n++; if (l.mode === ui.cashId) c += a; else b += a; } return { c, b, t: c + b, n }; };

    // totals per Line (owner: check each collector's cash; the posting stays the day total): in the total row,
    // as many as fit, "+N ›" for the rest; a tap (or F6) opens the full list
    const lineTotals = () => {
      const m = new Map(), name = new Map((ui.lineList || []).map((x, k) => [x.id, { n: x.name, k }]));
      for (const l of real()) { const lid = (partyOf(l.party) || {}).line_id || "", a = num(l.amt);
        const r = m.get(lid) || m.set(lid, { id: lid, name: lid && name.has(lid) ? name.get(lid).n : "No line", k: lid && name.has(lid) ? name.get(lid).k : 1e9, n: 0, c: 0, b: 0 }).get(lid);
        r.n++; if (l.mode === ui.cashId) r.c += a; else r.b += a; }
      return [...m.values()].sort((x, y) => x.k - y.k || x.name.localeCompare(y.name));
    };
    // totals per MODE (Settings > Collections > Totals at the bottom: Mode totals): Cash / RTGS / Bank / GPay, those used
    const modeTotals = () => {
      const m = new Map();
      for (const l of real()) { const k = l.pm || "CASH", a = num(l.amt);
        const r = m.get(k) || m.set(k, { id: k, name: pmName(k), k: PMODES.findIndex(x => x[0] === k), n: 0, c: 0, b: 0 }).get(k);
        r.n++; if (l.mode === ui.cashId) r.c += a; else r.b += a; }
      return [...m.values()].sort((x, y) => x.k - y.k);
    };
    const byMode = getDisplay().colltot === "mode";
    const groupTotals = () => byMode ? modeTotals() : lineTotals();
    const showLT = () => byMode ? true : wasWide && (ui.lineList || []).length > 0;
    const fitLT = () => {
      const box = refs.lt; if (!box || !box.isConnected) return;
      const chips = [...box.querySelectorAll(".clt-i")], more = box.querySelector(".clt-more");
      chips.forEach(c => { c.hidden = false; c.classList.remove("shr"); }); more.hidden = true;
      if (box.scrollWidth <= box.clientWidth) return;
      more.hidden = false; let k = chips.length;
      while (k > 1 && box.scrollWidth > box.clientWidth) { chips[--k].hidden = true; more.textContent = "+" + (chips.length - k) + " ›"; }
      if (box.scrollWidth > box.clientWidth && chips[0]) chips[0].classList.add("shr");   // one long Line name: cut with …
    };
    const fillLT = () => {
      const box = refs.lt; if (!box) return;
      const ls = groupTotals();
      box.replaceChildren(...(ls.length ? ls.map(r => h("span", { class: "clt-i" }, h("span", { class: "clt-n" }, r.name), " " + r.n + " · ", h("b", {}, fig(r.c + r.b))))
        : [h("span", { class: "s" }, byMode ? "Modes" : "Lines")]), h("span", { class: "clt-more", hidden: true }, "›"));
      setTimeout(fitLT, 0);
    };
    const openLT = () => { if (!showLT()) return; ui.linePop = { back: document.activeElement && document.activeElement.closest && document.activeElement.closest(".vbook .vb-r[data-i]") ? ui.cur : null }; render(); };
    const ltSheet = () => {
      const lp = ui.linePop; if (!lp) return null;
      const close = popClose = () => { ui.linePop = null; popClose = null; if (lp.back) ui.refocus = { i: lp.back.i, c: lp.back.c || "amt" }; render(); };
      const ls = groupTotals(), t = totals(), bank = t.b > 0, what = byMode ? "Mode" : "Line", showC = !byMode || bank;   // per Mode: the Cash / Bank (book) columns only when a bank book is used
      return h("div", { class: "modal", onclick: e => { if (e.target === e.currentTarget) close(); } },
        h("div", { class: "sheet cpop" },
          h("div", { class: "cp-hd" }, h("b", {}, "Totals per " + what), h("span", { class: "grow" }), h("button", { class: "mini", onclick: close, title: "Close (Esc)" }, "✕")),
          h("div", { class: "s cp-sub" }, "Collections of " + fmtD(ui.date) + (ui.dirty ? " · as typed, not saved yet" : "") + ". The accounts get the day total."),
          ls.length ? h("table", { class: "cp-t" },
            h("thead", {}, h("tr", {}, h("th", {}, what), h("th", { class: "n" }, "Receipts"), showC && h("th", { class: "n" }, "Cash"), bank && h("th", { class: "n" }, "Bank"), h("th", { class: "n" }, "Total"))),
            h("tbody", {}, ls.map(r => h("tr", {}, h("td", {}, r.name), h("td", { class: "n" }, String(r.n)), showC && h("td", { class: "n" }, fig(r.c)), bank && h("td", { class: "n" }, r.b ? fig(r.b) : ""), h("td", { class: "n" }, h("b", {}, fig(r.c + r.b)))))),
            h("tfoot", {}, h("tr", {}, h("td", {}, "Day total"), h("td", { class: "n" }, String(t.n)), showC && h("td", { class: "n" }, fig(t.c)), bank && h("td", { class: "n" }, fig(t.b)), h("td", { class: "n" }, fig(t.t)))))
            : h("div", { class: "s" }, "No collections entered yet.")));
    };

    const refresh = () => {
      const t = totals(); fillLT();
      if (refs.tot) { refs.tot.textContent = fig(t.t); refs.split.textContent = t.n + (t.n === 1 ? " receipt" : " receipts") + " · Cash " + fig(t.c) + (t.b ? " · Bank " + fig(t.b) : ""); }
      if (refs.why) setWhy(refs.why);
      gate(refs.saveClose, why, { busy: ui.saving });
      if (refs.save) { gate(refs.save, why, { busy: ui.saving, chip: refs.chip }); refs.save.textContent = real().length === 0 && ui.ctx && ui.ctx.version > 0 ? "Delete this day's collections" : "Save"; }
      ui.lines.forEach((l, i) => { const r = refs.rows && refs.rows[i]; if (!r) return; r.classList.toggle("bad", lineBad(l, i)); if (r.dueEl) r.dueEl.replaceChildren(...dueText(i));
        if (r.balEl) { r.balEl.textContent = balText(i); r.balEl.classList.toggle("neg", balBad(i)); } setMarks(r, i); });
    };
    const touch = () => { ui.dirty = true; ui.error = ""; refresh(); };
    const guard = fn => { if (ui.dirty && !window.confirm("Discard the changes you have not saved?")) return; fn(); };
    const setDate = v => guard(() => { if (v) { ui.date = v; ui.menu = null; render(); } });

    // ----- choosing customer / loan / paid in -----
    const openLoans = pid => (ix.byP.get(pid) || []).filter(x => x.status === "ACTIVE" || ui.lines.some(l => l.loan === x.id));
    const fillAmount = (l, i) => { if (String(l.amt || "").trim()) return; const d = dueInfo(i);
      if (d && d.next) l.amt = String(Math.min(d.next.pending, d.bal)); };
    const openPop = async (kind, l, i, c) => {
      const ason = ui.date > todayISO() ? ui.date : todayISO(), key = l.loan + "|" + ason + "|" + (ui.ctx && ui.ctx.version);
      const pp = ui.pop = { kind, loan: l.loan, i, c, ason, data: ui.popCache && ui.popCache.key === key ? ui.popCache.data : null };
      render();
      if (pp.data) return;
      const { data, error } = await sb.rpc("rpt_loan_detail", { p_loan: l.loan, p_ason: ason, p_company: state.company.id });
      if (ui.pop !== pp) return;
      if (error) pp.err = niceError(error); else { pp.data = data; ui.popCache = { key, data }; }
      render();
    };
    const pickLoan = async (l, id) => {
      const lo = loanOf(id); if (!lo) return;
      if (l.loan !== id) l.dp = null;   // a line loaded from the Dues list belongs to its loan (migration 142)
      l.loan = id; l.party = lo.party_id; if (!l.mode) l.mode = ui.cashId;
      await loadDues(ui, [id]);
      const i = ui.lines.indexOf(l); fillAmount(l, i); ui.dirty = true; ui.refocus = { i, c: "amt" }; render();
    };
    const pickParty = (l, id) => {
      if (l.party === id) { const i = ui.lines.indexOf(l); setTimeout(() => focusCell(i, l.loan ? "amt" : "ln"), 0); return; }
      l.party = id; l.loan = ""; l.amt = ""; l.dp = null; if (!l.mode) l.mode = ui.cashId;
      const ls = openLoans(id), i = ui.lines.indexOf(l);
      if (ls.length === 1) { pickLoan(l, ls[0].id); return; }
      ui.dirty = true; ui.refocus = { i, c: "ln", open: ls.length > 1 }; render();
    };
    const partyItem = p => { const ls = openLoans(p.id), n = ls.length;
      return { id: p.id, name: p.name, code: "", find: p.code || "", sub: [p.line, p.area, n ? n + (n === 1 ? " loan" : " loans") : "no open loan"].filter(Boolean).join(" · "),
        row: { ...p, open: n, loan_amount: ls.reduce((t, x) => t + Number(x.loan_amount), 0), balance: ls.reduce((t, x) => t + Number(x.loan_amount) - Number(x.paid), 0) } }; };
    const kinded = (a, k) => { a.kind = k; return a; };   // laptop / tablet: the pick pop-up table with the owner's columns
    // customers with an open loan, of the chosen line if a line is picked: ONE list per draw shared by every line
    let custList = null;
    const custItems = () => custList ||= kinded((ui.parties || []).filter(p => (!ui.lineF || p.line_id === ui.lineF) && openLoans(p.id).length).map(partyItem), "coll");
    const partyField = l => {
      // (the customer already on the line is in it even when not open any more)
      let items = custItems();
      if (l.party && !items.some(x => x.id === l.party) && partyOf(l.party)) items = kinded([partyItem(partyOf(l.party))].concat(items), "coll");
      const b = env.picker.pickerField({ items, value: l.party, placeholder: "Customer", title: "Customer",
        disabled: !post, onPick: id => pickParty(l, id) });
      b.dataset.c = "cu"; return b;
    };
    const loanItem = lo => { const p = partyOf(lo.party_id) || {}, bal = Number(lo.loan_amount) - Number(lo.paid);
      return { id: lo.id, name: loanD(lo), code: "", find: [p.name, lo.loan_no, lo.old_no].filter(Boolean).join(" "),   // no loan number on screen (owner); typing it still finds the loan
       
        sub: [p.name, "Loan " + fig(lo.loan_amount), "balance " + fig(bal)].filter(Boolean).join(" · "),
        row: { ...lo, customer: p.name || "", collected: lo.paid, balance: bal, running: true } }; };
    let allLoanList = null;
    const allLoanItems = () => allLoanList ||= kinded((ui.loans || []).filter(x => x.status === "ACTIVE" && (!ui.lineF || (partyOf(x.party_id) || {}).line_id === ui.lineF)).map(loanItem), "loan");
    const loanField = l => {
      // with a customer: that customer's open loans; without one: every open loan (type the loan number), which also sets the customer
      const list = l.party ? openLoans(l.party) : null;
      const lo = loanOf(l.loan);
      const items = list ? kinded(list.map(loanItem), "loan") : allLoanItems();
      const b = env.picker.pickerField({ items, value: l.loan, placeholder: list && !list.length ? "No open loan" : "Loan", title: "Loan: choose the loan",
        disabled: !post, onPick: id => pickLoan(l, id) });
      b.dataset.c = "ln";
      // the LOAN DATE as 6 digits and its repeat, like the old DOS screen (160226 14D); NO loan number anywhere (owner)
      if (lo) b.title = "Loan Date: " + fmtD(lo.loan_date);
      if (lo) b.replaceChildren(h("span", {}, loanD(lo)), h("span", { class: "chev", "aria-hidden": "true" }, "▾"));
      return b;
    };
    const modeItems = () => [{ id: ui.cashId, name: "Cash", code: "", sub: "Cash in hand" }].concat((ui.banks || []).map(b => ({ id: b.id, name: b.name, code: "", find: b.code || "", sub: "Bank book" })));
    const modeField = l => {
      const b = env.picker.pickerField({ items: modeItems(), value: l.mode, placeholder: "Paid in", title: "Paid in: Cash or a bank book",
        disabled: !post, onPick: id => { l.mode = id || ui.cashId; touch(); const i = ui.lines.indexOf(l); ui.refocus = { i, c: "md" }; render(); } });
      b.dataset.c = "md"; return b;
    };
    // the MODE cell: a click (or Space / Enter) moves to the next mode, C / R / Q / G set one
    // the MODE cell (owner: "jolting when we click; make a simple list"): a small drop-down list; choosing changes the line
    // IN PLACE (no redraw of the sheet), C / R / Q / G pick one from the keyboard, Enter goes on to the Narration
    const setPm = (l, v, back) => { if (l.pm === v) return; l.pm = v; touch(); if (!back) render(); };
    const pmField = l => {
      const s = h("select", { class: "cpm pm-" + (l.pm || "CASH").toLowerCase(), "data-c": "pm", disabled: !post, "aria-label": "Mode",
        title: "Mode (a label for the totals): B Bank · C Col Ac, or open the list" },
        PMODES.map(([v, n]) => h("option", { value: v, selected: (l.pm || "CASH") === v }, n)));
      const put = v => { s.value = v; s.className = "cpm pm-" + v.toLowerCase(); setPm(l, v, true); };
      s.addEventListener("change", () => put(s.value));
      s.addEventListener("keydown", e => { if (e.ctrlKey || e.altKey || e.metaKey) return;
        const kk = (e.key || "").toLowerCase(), m = PMODES.find(x => x[2] === (kk === "q" ? "b" : kk)) || PMODES[Number(e.key) - 1];   // Q (the old Cheque key) also = Bank
        if (m && e.key !== " ") { e.preventDefault(); e.stopPropagation(); put(m[0]); }
        // Enter (owner: "Enter from the amount goes to the mode, then the next line"): on to the next line's Customer
        else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); const i = ui.lines.indexOf(l);
          if (i + 1 < ui.lines.length) focusCell(i + 1, "cu"); else addBlankAt("cu"); } });
      return s;
    };
    // the Due column, kept clean (owner): "Due 3/10 · 15/08" (due 3 of 10 and its date), under it in red only what is overdue;
    // laptop / tablet show the balance after this line in its own Balance column, the phone under the due
    const dueText = i => {
      const d = dueInfo(i); if (!d) return [];
      if (d.loading) return [h("span", { class: "s" }, "…")];
      const bal = d.after < 0 ? "Over the balance " + fig(d.bal) : "Bal " + fig(d.after);
      const wo = ui.wo && ui.wo.get(ui.lines[i].loan);
      const due = [wo ? h("span", { class: "ctag-npa ctag-wo", title: "Written off on " + shortD(wo) + (ui.date > wo ? ": this receipt is a RECOVERY (Bad debts recovered)" : "") }, "W/O")
        : ui.npa && ui.npa.has(ui.lines[i].loan) && h("span", { class: "ctag-npa", title: "NPA loan: collect whatever comes in" }, "NPA"),
        ui.lines[i].agent && h("span", { class: "ctag-ag", title: "Entered on the phone by " + ui.lines[i].agent + " and approved (My collections)" }, "\uD83D\uDCF1"),
        d.next ? d.next.due_no + "/" + d.n + " · " + shortD(d.next.due_date) : "All paid"];
      // laptop / tablet: "7/20 · 03/08", the overdue under it in red (the balance is in its own column)
      // Settings > Screen > Overdue in Collections (workspace): Show (default) / Hide (owner: optional)
      const showOd = d.overdue > 0 && getDisplay().collod !== "hide", odc = " neg";
      if (wasWide) return [h("span", { class: "cd1" }, due), showOd ? h("span", { class: "cd2" + odc }, odW() + " " + fig(d.overdue)) : null].filter(Boolean);
      // phone (narrow): "7/20 · 03/08" or, when behind, "Overdue 1,500" in red (unless hidden in Settings); under it the balance
      return [showOd ? h("span", { class: "cd1" + odc }, odW() + " " + fig(d.overdue)) : h("span", { class: "cd1" }, due),
        h("span", { class: "cd2" + (d.after < 0 ? " neg" : "") }, bal)];
    };
    const balText = i => { const d = dueInfo(i); return !d || d.loading ? "" : fig(d.after); };
    const balBad = i => { const d = dueInfo(i); return !!(d && !d.loading && d.after < 0); };

    // ----- row menu -----
    const rowMenu = i => h("div", { class: "menuwrap" },
      h("button", { class: "dots", "aria-label": "Line actions", disabled: !post, onclick: () => { ui.menu = i; render(); } }, "…"),
      ui.menu === i && [
        h("div", { class: "backdrop", onclick: () => { ui.menu = null; render(); } }),
        h("div", { class: "menu" },
          h("button", { onclick: () => { ui.menu = null; ui.lines.splice(i + 1, 0, newLine(ui.cashId)); ui.dirty = true; render(); } }, "Add row below"),
          false && h("div", { class: "cpm-row" }, h("span", { class: "s" }, "Mode"), PMODES.map(([v, n]) => h("button", { class: "cpm-o" + ((ui.lines[i].pm || "CASH") === v ? " on" : ""),
            onclick: () => { ui.menu = null; setPm(ui.lines[i], v); render(); } }, n))),
          !wasWide && showCo && h("div", { class: "cpm-row cco-row" }, h("span", { class: "s" }, "Collected"),
            Array.from({ length: gap + 1 }, (_, k) => addDays(ui.date, k)).map(v => h("button", { class: "cpm-o" + (ui.lines[i].co === v ? " on" : ""),
              onclick: () => { ui.menu = null; ui.lines[i].co = v; ui.dirty = true; render(); } }, coText(v)))),
          !wasWide && showMd && h("button", { onclick: () => { ui.menu = null; render(); modeField(ui.lines[i]).click(); } }, "Paid in: " + (modeName(ui.lines[i].mode) || "Cash")),
          !wasWide && h("button", { onclick: () => { ui.menu = null; ui.narEdit = { i, text: ui.lines[i].nar }; render(); } }, ui.lines[i].nar.trim() ? "Narration: " + (ui.lines[i].nar.length > 18 ? ui.lines[i].nar.slice(0, 18) + "…" : ui.lines[i].nar) : "Add narration"),
          h("button", { class: "danger", onclick: () => { const snap = ui.lines.map(x => ({ ...x }));
            ui.menu = null; ui.lines.splice(i, 1); ui.dirty = true;
            toast("Line deleted", () => { ui.lines = snap; ui.dirty = true; state.toast = null; render(); }); } }, "Delete"))]);

    // ----- keyboard: the same keys as the cash book -----
    const COLS = wasWide ? [...(showCo ? ["co"] : []), "cu", "ln", "amt", ...(showMd ? ["md"] : []), "pm", "na"] : ["cu", "ln", "amt"];
    const cellEl = (i, c) => document.querySelector('.vbook .vb-r[data-i="' + i + '"] [data-c="' + c + '"]');
    // a line's mode from a short key: in place when the Mode list is on screen (no redraw), else a redraw
    const pickPm = (i, v) => { const l = ui.lines[i], sel = cellEl(i, "pm");
      if (sel) { sel.value = v; sel.className = "cpm pm-" + v.toLowerCase(); setPm(l, v, true); } else setPm(l, v); };
    const focusCell = (i, c) => {
      if (i < 0 || i >= ui.lines.length) return;
      const el = cellEl(i, c); if (!el || el.disabled) return;
      el.focus(); el.scrollIntoView({ block: "nearest" }); ui.cur = { i, c };
    };
    const addBlankAt = c => {
      const last = ui.lines[ui.lines.length - 1];
      if (last && isBlank(last)) { focusCell(ui.lines.length - 1, c); return; }
      ui.lines.push(newLine(ui.cashId)); ui.refocus = { i: ui.lines.length - 1, c }; render();
    };
    // the LINE NUMBER selects the line (owner: "like Cash book / Bank book, click selection at sl. no. so the user can delete the line"):
    // the row is marked, then Delete / Alt+R deletes it (Undo), Alt+I inserts below, Up / Down move the selection, Right goes to Customer
    // the COLL. ON cell (laptop): a drop-down of the allowed days, changed IN PLACE (no redraw, like the Mode cell);
    // + / - a day later / earlier, T today, digits = the day (the list's own type-ahead: "24"), Enter / → = Customer
    const coField = l => {
      const days = Array.from({ length: gap + 1 }, (_, k) => addDays(ui.date, k));
      if (l.co && !days.includes(l.co)) days.unshift(l.co);   // a date outside the range (the setting was lowered): shown, in red
      const s = h("select", { class: "cco-s" + (coIn(l.co) ? "" : " bad"), "data-c": "co", disabled: !post, "aria-label": "Collected on",
        title: "Collected on (the day the money came): " + fD(ui.date) + " to " + fD(coMax) + " · + / - a day · T today · type the day" },
        days.map(v => h("option", { value: v, selected: l.co === v }, v.slice(8, 10) + "/" + v.slice(5, 7) + " " + weekday(v).slice(0, 3))));
      const put = v => { if (!coIn(v)) return; s.value = v; l.co = v; s.classList.remove("bad"); const r = s.closest(".vb-r"); touch(); if (r) r.classList.toggle("bad", lineBad(l, Number(r.dataset.i))); };
      s.addEventListener("change", () => put(s.value));
      s.addEventListener("keydown", e => { if (e.ctrlKey || e.altKey || e.metaKey) return;
        const k = e.key, cur = l.co || ui.date;
        if (k === "+" || k === "=" || k === "-") { e.preventDefault(); e.stopPropagation(); put(addDays(cur, k === "-" ? -1 : 1)); }
        else if (k === "t" || k === "T") { e.preventDefault(); e.stopPropagation(); put(todayISO()); }
        else if (k === "Enter") { e.preventDefault(); e.stopPropagation(); const r = s.closest(".vb-r[data-i]"); if (r) focusCell(Number(r.dataset.i), "cu"); }
        else if (k === " ") { e.stopPropagation(); } });
      return s;
    };
    const noBtn = i => !post || !wasWide ? String(i + 1) : h("button", { class: "vno", "data-c": "no", type: "button",
      title: "Select line " + (i + 1) + ": then Delete or Alt+R deletes it, Alt+I inserts a line below", "aria-label": "Select line " + (i + 1),
      onmousedown: e => { e.preventDefault(); e.currentTarget.focus(); ui.cur = { i, c: "no" }; },
      onfocus: e => { const r = e.currentTarget.closest(".vb-r"); if (r) r.classList.add("sel"); },
      onblur: e => { const r = e.currentTarget.closest(".vb-r"); if (r) r.classList.remove("sel"); } }, String(i + 1));
    const delLine = at => {
      const snap = ui.lines.map(x => ({ ...x }));
      ui.lines.splice(at.i, 1); ui.dirty = true;
      if (!ui.lines.length) ui.lines.push(newLine(ui.cashId));
      ui.refocus = { i: Math.min(at.i, ui.lines.length - 1), c: at.c };
      toast("Line deleted", () => { ui.lines = snap; ui.dirty = true; state.toast = null; ui.refocus = { i: at.i, c: at.c }; render(); });
    };
    const startEdit = (inp, clear) => { inp.dataset.edit = "1"; inp.dataset.orig = inp.value; inp.classList.add("editing");
      if (clear) inp.value = ""; else { const n = inp.value.length; inp.setSelectionRange(n, n); } };
    const stopEdit = inp => { delete inp.dataset.edit; inp.classList.remove("editing"); };
    const onCellKey = e => {
      const t = e.target, c = t.dataset && t.dataset.c; if (!c || !post) return;
      const row = t.closest(".vb-r[data-i]"); if (!row) return;
      const i = Number(row.dataset.i), k = COLS.indexOf(c);
      const go = (ni, nc) => { e.preventDefault(); focusCell(ni, nc); };
      // Enter after the amount: the next line's customer (most receipts are cash); after the narration the same
      const next = () => { if (i + 1 < ui.lines.length) focusCell(i + 1, "cu"); else addBlankAt("cu"); };
      // Enter after the amount goes to the line's Mode first (laptop); Enter there goes to the next line
      const afterAmt = () => { if (c === "amt" && COLS.includes("pm") && cellEl(i, "pm")) focusCell(i, "pm"); else next(); };
      // Alt+1 / 2 / 3 on any cell of a line (also while typing the amount): Bank / Col Ac / ReLoan
      const dg = e.altKey && !e.ctrlKey && !e.metaKey && /^Digit[1-3]$/.test(e.code || "") ? Number(e.code.slice(5)) : 0;
      if (dg && ui.lines[i]) { e.preventDefault(); e.stopPropagation(); pickPm(i, PMODES[dg - 1][0]); return; }
      if (t.tagName === "INPUT" && t.dataset.edit) {
        if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); stopEdit(t);
          if (e.key === "Tab" && e.shiftKey) focusCell(i, COLS[Math.max(0, k - 1)]); else if (e.key === "Tab") focusCell(i, COLS[Math.min(k + 1, COLS.length - 1)]); else afterAmt(); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); t.value = t.dataset.orig || ""; t.dispatchEvent(new Event("input")); stopEdit(t); }
        return;
      }
      const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
      if (c === "no") {   // the selected line: Delete deletes it, Right / Enter go to its Customer, Up / Down move the selection
        if (plain && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); delLine({ i, c: "no" }); }
        else if (e.key === "ArrowRight" || e.key === "Tab" || e.key === "Enter") go(i, "cu");
        else if (e.key === "ArrowUp" && plain) { e.preventDefault(); if (i > 0) focusCell(i - 1, "no"); }
        else if (e.key === "ArrowDown" && plain) { e.preventDefault(); if (i + 1 < ui.lines.length) focusCell(i + 1, "no"); }
        return;
      }
      if (e.key === "ArrowLeft" && k === 0 && plain && cellEl(i, "no")) { go(i, "no"); return; }
      if (e.key === "ArrowLeft" || (e.key === "Tab" && e.shiftKey)) { if (k > 0) go(i, COLS[k - 1]); else if (e.key === "Tab" && i > 0) go(i - 1, COLS[COLS.length - 1]); else e.preventDefault(); }
      else if (e.key === "ArrowRight" || e.key === "Tab") { if (k < COLS.length - 1) go(i, COLS[k + 1]); else if (e.key === "Tab" && i + 1 < ui.lines.length) go(i + 1, COLS[0]); else e.preventDefault(); }
      else if (e.key === "ArrowUp" && plain) { if (i > 0) go(i - 1, c); else e.preventDefault(); }
      else if (e.key === "ArrowDown" && plain) { e.preventDefault(); if (i + 1 < ui.lines.length) focusCell(i + 1, c); else addBlankAt(c); }
      else if (e.key === "Home" && plain) go(i, COLS[0]);
      else if (e.key === "End" && plain) go(i, COLS[COLS.length - 1]);
      else if (t.tagName === "BUTTON" && e.key === "Enter") { e.preventDefault(); t.click(); }
      else if (t.tagName === "BUTTON" && plain && e.key.length === 1 && e.key !== " ") { e.preventDefault(); if (t.openSearch) t.openSearch(e.key); }
      else if (t.tagName === "INPUT") {
        // Enter on a filled amount accepts it and goes to the next line (owner: "Enter accepts the amount due"); F2 changes it
        if (e.key === "Enter" && c === "amt" && String(t.value).trim()) { e.preventDefault(); afterAmt(); }
        else if (e.key === "Enter" || e.key === "F2") { e.preventDefault(); startEdit(t, false); }
        else if (plain && e.key.length === 1) startEdit(t, true);
        else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); t.value = ""; t.dispatchEvent(new Event("input")); }
        // Esc on a cell not being typed in = one step back (app.js, the strict Esc rule)
      }
    };
    keyHook = e => {
      const k = (e.key || "").toLowerCase();
      if (e.key === "F10" && e.shiftKey) { e.preventDefault(); if (!blocked(refs.saveClose, why)) save(true); return; }
      if (((e.ctrlKey || e.metaKey) && k === "s") || e.key === "F10") { e.preventDefault(); if (!blocked(refs.save, why)) save(); return; }
      if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); setDate(addDays(ui.date, e.key === "ArrowLeft" ? -1 : 1)); return; }   // also while a day loads
      if (e.key === "F6") { e.preventDefault(); openLT(); return; }
      if (e.key === "F7") { e.preventDefault(); openDL(); return; }
      if (e.key === "F3" || e.key === "F4") {
        e.preventDefault();
        const r0 = document.activeElement && document.activeElement.closest && document.activeElement.closest(".vbook .vb-r[data-i]");
        const i = r0 ? Number(r0.dataset.i) : ui.cur ? ui.cur.i : -1, l = ui.lines[i];
        if (l && l.loan) openPop(e.key === "F3" ? "dues" : "recs", l, i, r0 && document.activeElement.dataset.c);
        else toast("Choose a line with a loan first");
        return;
      }
      if (!post) return;
      const at = (() => { const r = document.activeElement && document.activeElement.closest && document.activeElement.closest(".vbook .vb-r[data-i]");
        return r ? { i: Number(r.dataset.i), c: document.activeElement.dataset.c || "cu" } : ui.cur && ui.cur.i < ui.lines.length ? ui.cur : null; })();
      if (e.altKey && (k === "r" || e.code === "KeyR") && at) {
        e.preventDefault(); delLine(at);
      } else if (e.altKey && (k === "i" || e.code === "KeyI")) {
        e.preventDefault();
        const i = at ? at.i : ui.lines.length - 1;
        if (ui.lines[i] && isBlank(ui.lines[i])) { ui.refocus = { i, c: "cu" }; render(); return; }
        const b = ui.lines.findIndex(isBlank);
        const line = b >= 0 ? ui.lines.splice(b, 1)[0] : newLine(ui.cashId);
        const j = b >= 0 && b < i ? i : i + 1;
        ui.lines.splice(j, 0, line); ui.refocus = { i: j, c: "cu" }; render();
      }
    };
    fitHook = () => {
      fitLT();
      const box = document.querySelector(".vbook .vb-lines"), card = box && box.closest(".vbook-card"); if (!box) return;
      const gutter = () => box.closest(".vbook").style.setProperty("--sbw", Math.max(box.offsetWidth - box.clientWidth, 0) + "px");
      if (!isWide()) { box.style.maxHeight = ""; gutter(); return; }
      const z = window.appZoom || 1;
      box.style.maxHeight = "none";
      const r = box.getBoundingClientRect(), below = card.getBoundingClientRect().bottom - r.bottom;
      const after = Math.max((() => { const mn = card.closest(".main"), cb = card.getBoundingClientRect().bottom;   // what is under the card on the page (warnings, keys, Save, page padding)
        return mn && getComputedStyle(mn).overflowY === "auto" ? mn.scrollHeight - (cb - mn.getBoundingClientRect().top + mn.scrollTop)
          : document.documentElement.scrollHeight - (cb + window.scrollY); })(), 0);
      box.style.maxHeight = ui.fitH = Math.max(window.innerHeight - (r.top + window.scrollY) - below - after, 220) / z + "px";
      gutter();
    };

    // ----- one line -----
    const C = (cls, ...k) => h("div", { class: "c " + cls }, ...k);
    // shaded columns are FILLED IN BY THE APP (owner: "differentiate user entry fields / populated fields"); the white ones are typed
    const ro = el => { el.title = "Filled in by the app"; return el; };
    const lay = wasWide ? "colap" + (showMd ? " cmd" : "") + (showCo ? " cco" : "") : "conar";
    // DUES / RECEIPTS of a line's loan (owner: tap Due = the dues, tap Balance = every receipt; F3 / F4): rpt_loan_detail, as on
    // today or the sheet day if later; the receipts of other days are all in, this sheet's lines only once saved
    const tapC = (el, kind, l, i) => { el.classList.add("ctap"); el.title = kind === "dues" ? "Dues of this loan (F3)" : "All receipts of this loan (F4)";
      el.addEventListener("click", () => { if (l.loan) openPop(kind, l, i); }); return el; };
    const lineRow = (l, i) => {
      const amtI = h("input", { class: "amt", "data-c": "amt", inputmode: "numeric", disabled: !post, value: l.amt, "aria-label": "Amount" });
      amtI.addEventListener("input", e => { l.amt = e.target.value; touch(); });
      amtI.addEventListener("mousedown", () => { if (!amtI.dataset.edit) startEdit(amtI, false); });
      amtI.addEventListener("blur", () => stopEdit(amtI));
      const dueEl = h("div", { class: "cdue" }, ...dueText(i));
      // phone: the due line opens the dues, the "Bal" line the receipts
      if (!wasWide) dueEl.addEventListener("click", e => { if (l.loan) openPop(e.target.closest(".cd2") && !e.target.closest(".neg.cd1") ? "recs" : "dues", l, i); });
      let row, row_bal = null;
      if (wasWide) {
        const narI = h("input", { class: "nar", "data-c": "na", placeholder: "Narration", value: l.nar, disabled: !post, maxlength: 120,
          oninput: e => { l.nar = e.target.value; touch(); }, onblur: e => stopEdit(e.target),
          onmousedown: e => { if (!e.target.dataset.edit) startEdit(e.target, false); } });
        row = h("div", { class: "vb-r " + lay, "data-i": String(i) },
          C("no", noBtn(i)), showCo && C("co", coField(l)), C("pt", partyField(l)), C("lnc", loanField(l)), C("lam", l.loan && loanOf(l.loan) ? fig(loanOf(l.loan).loan_amount) : ""),
          tapC(C("due", dueEl), "dues", l, i), (row_bal = tapC(C("bal" + (balBad(i) ? " neg" : ""), balText(i)), "recs", l, i)), C("dr", amtI), showMd && C("md", modeField(l)), C("pm", pmField(l)), C("na", narI), C("mn", rowMenu(i)));
      } else {
        const bank = l.mode && l.mode !== ui.cashId, pmk = l.pm && l.pm !== "CASH" ? ((PMODES.find(m => m[0] === l.pm) || [])[2] || l.pm.slice(0, 1)).toUpperCase() : "";
        // PHONE CARD (owner, 29/12/2026: "Posting phone look"): line 1 No / Customer / Amount / …; line 2 the loan and its due
        // in full (tap = dues / receipts); line 3 the Mode as two buttons Bank / Col Ac (was hidden in the … menu), Paid in
        // when multiple, and the narration ("+ Narration")
        const narT = l.nar.trim(), cur = l.pm || "CASH";
        const modeRow = h("div", { class: "cc-mode" },
          h("div", { class: "cc-seg", role: "group", "aria-label": "Mode" }, PMODES.map(([v, n]) => h("button", { type: "button", class: cur === v ? "on" : "", "aria-pressed": String(cur === v), disabled: !post,
            onclick: () => { if ((l.pm || "CASH") !== v) { setPm(l, v); render(); } } }, n)),
            !PMODES.some(m => m[0] === cur) && h("button", { type: "button", class: "on", disabled: true }, pmName(cur))),
          showMd && h("button", { type: "button", class: "cc-nar", disabled: !post, onclick: () => modeField(l).click() }, bank ? modeName(l.mode) : "Cash"),
          (post || narT) && h("button", { type: "button", class: "cc-nar" + (narT ? "" : " empty"), disabled: !post && !narT,
            onclick: () => { ui.menu = null; ui.narEdit = { i, text: l.nar }; render(); } }, narT || "+ Narration"));
        row = h("div", { class: "vb-r " + lay + " ccard", "data-i": String(i) },
          C("no", String(i + 1)), C("pt", partyField(l)), C("dr", amtI), C("mn", rowMenu(i)),
          C("cl2", loanField(l), dueEl), C("cl3", modeRow));
        void pmk;
      }
      row.dueEl = dueEl; row.balEl = row_bal;
      // MARKS IN THE NO CELL (owner: "duplicate: a small warning icon in the Sl.No area; the (2×) went unnoticed"; "if the due
      // is overpaid, another symbol; clicking the symbol should give elaborate information"): ⚠ = the same loan on another
      // line (the line tinted red), ₹↑ = more than is due (paid in advance) or over the loan balance; a click opens the details
      setMarks(row, i);
      row.classList.toggle("bad", lineBad(l, i));
      (refs.rows ||= [])[i] = row;
      return row;
    };

    const popSheet = () => {
      const pp = ui.pop; if (!pp) return null;
      const close = popClose = () => { ui.pop = null; popClose = null; ui.refocus = { i: pp.i, c: pp.c || "amt" }; render(); };
      const lo = loanOf(pp.loan) || {}, pa = partyOf(lo.party_id) || {}, d = pp.data;
      const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
      const title = (pp.kind === "dues" ? "Dues" : "Receipts") + " · " + (pa.name || "");
      let body;
      if (pp.err) body = h("div", { class: "err" }, pp.err);
      else if (!d) body = h("div", { class: "s" }, "Loading...");
      else if (pp.kind === "dues") {
        const ds = d.dues || [], ok = x => +x.paid + +(x.short || 0) >= +x.amount, paidN = ds.filter(ok).length, od = ds.filter(x => x.due_date <= pp.ason && !ok(x));   // small short counts as paid (migration 144)
        const pwS = weekStartOf(pp.ason), pwE = addDays(pwS, 6);
        const DMk = dueMarks(ds, pp.ason);   // 182 the as-on line and coloured due numbers, as every loan pop-up (loanpop.js)
        const odAmt = od.reduce((a, x) => a + (+x.amount - +x.paid), 0), tot = ds.reduce((a, x) => a + +x.amount, 0), pd = ds.reduce((a, x) => a + +x.paid, 0);
        const st = x => {
          if (ok(x)) { const late = x.paid_on ? days(x.due_date, x.paid_on) : 0; return [h("span", { class: "cp-ok" }, "✓ " + shortD(x.paid_on)), late > 0 ? h("span", { class: "s" }, " +" + late + "d") : null,
            +x.short > 0 ? h("span", { class: "s" }, " · short " + fig(+x.short)) : null]; }
          // current / past due (owner, 28/12/2026), as the Loan detail pop-up
          if (x.due_date < pwS) return [h("span", { class: "neg" }, (+x.paid ? "Part · " : "") + days(x.due_date, pp.ason) + "d late")];
          if (x.due_date <= pwE) return [+x.paid ? h("span", { class: "s" }, "Part paid") : null];
          return h("span", { class: "s" }, +x.paid ? "Part paid" : "–"); };
        body = [h("div", { class: "cp-chips" }, h("span", {}, "Paid ", h("b", {}, paidN + "/" + ds.length)),
            odAmt > 0 && h("span", { class: "neg" }, odW() + " ", h("b", {}, fig(odAmt)), " (" + od.length + ")"), h("span", {}, "Balance ", h("b", {}, fig(tot - pd)))),
          h("table", { class: "cp-t" }, h("thead", {}, h("tr", {}, h("th", {}, "No"), h("th", {}, "Date"), h("th", { class: "n" }, "Due"), h("th", { class: "n" }, "Paid"), h("th", {}, ""))),
            h("tbody", {}, ds.map(x => h("tr", { class: (ok(x) ? "done" : x.due_date < pwS ? "late" : x.due_date <= pwE ? "lp-currow" + (x.due_date <= pp.ason ? " late" : "") : "") + " " + DMk.row(x) },
              h("td", {}, DMk.no(h, x)), h("td", {}, shortD(x.due_date) + "/" + String(x.due_date).slice(2, 4)), h("td", { class: "n" }, fig(+x.amount)),
              h("td", { class: "n" }, +x.paid ? fig(+x.paid) : ""), h("td", {}, st(x))))),
            h("tfoot", {}, h("tr", {}, h("td", {}, ""), h("td", {}, "Total"), h("td", { class: "n" }, fig(tot)), h("td", { class: "n" }, fig(pd)), h("td", {}, ""))))];
      } else {
        const cs = d.collections || [], tot = cs.reduce((a, x) => a + +x.amount, 0);
        body = [h("div", { class: "cp-chips" }, h("span", {}, "Receipts ", h("b", {}, String(cs.length))), h("span", {}, "Collected ", h("b", {}, fig(tot))),
            h("span", {}, "Balance ", h("b", {}, fig(+lo.loan_amount - tot)))),
          cs.length ? h("table", { class: "cp-t" }, h("thead", {}, h("tr", {}, h("th", { title: "Collected on: the day the money came" }, "Collected Dt"), h("th", { title: "The Collections sheet's date (into the accounts)" }, "Posted"), h("th", { class: "cp-sl" }, "Sl.No"), h("th", { class: "n" }, "Amount"), h("th", {}, "Mode"), multi && h("th", {}, "Paid in"), wasWide && h("th", {}, "Narration"))),
            h("tbody", {}, cs.map(x => h("tr", { class: (x.posted_on || x.coll_date) === ui.date ? "today" : "" }, h("td", {}, fmtD(x.coll_date)), h("td", {}, x.posted_on ? fmtD(x.posted_on) : ""), h("td", { class: "cp-sl" }, x.line_no == null ? "" : String(x.line_no)), h("td", { class: "n" }, fig(+x.amount)),
              h("td", {}, pmName(x.mode || "CASH")), multi && h("td", {}, x.book || ""), wasWide && h("td", { class: "cp-na" }, x.narration || "")))),
            h("tfoot", {}, h("tr", {}, h("td", {}, cs.length + (cs.length === 1 ? " receipt" : " receipts")), h("td", {}, ""), h("td", {}, ""), h("td", { class: "n" }, fig(tot)), h("td", {}, ""), multi && h("td", {}, ""), wasWide && h("td", {}, ""))))
            : h("div", { class: "s" }, "No receipts yet.")];
      }
      return popup(h, { title, onClose: close, esc: false,   // Esc / F3 / F4: this screen's own keys
        sub: "Loan Date: " + fmtD(lo.loan_date) + " · " + fig(+lo.loan_amount || 0) + " · " + freq(lo) + " · as on " + fmtD(pp.ason),
        body, note: ui.dirty && "This sheet's unsaved lines are not included." });
    };
    const narSheet = () => {
      const ne = ui.narEdit; if (!ne || !ui.lines[ne.i]) return null;
      const close = () => { ui.narEdit = null; render(); };
      const ta = h("textarea", { rows: 3, maxlength: 120, placeholder: "Narration", disabled: !post, oninput: e => { ne.text = e.target.value; } });
      ta.value = ne.text; setTimeout(() => { if (post) ta.focus(); }, 0);
      return h("div", { class: "modal", onclick: e => { if (e.target === e.currentTarget) close(); } },
        h("div", { class: "sheet" }, h("h2", {}, "Narration · line " + (ne.i + 1)), ta,
          h("div", { class: "row", style: "justify-content:flex-end;margin-top:12px" },
            h("button", { class: "btn sec", onclick: close }, post ? "Cancel" : "Close"),
            post && h("button", { class: "btn", onclick: () => { const l = ui.lines[ne.i]; if (l.nar !== ne.text) { l.nar = ne.text; ui.dirty = true; } close(); } }, "Done"))));
    };

    // ----- save -----
    // Close / Save & close (web/leave.js): to the Dashboard; the sheet starts fresh next time
    const closeScreen = () => { delete state.ui.collections; state.page = "dashboard"; render(); };
    const closeAsk = async () => {
      if (post && ui.dirty) {
        const a = await askLeave({ text: "The collections of " + ui.date.split("-").reverse().join("/") + " have changes that are not saved.", canSave: canSave() });
        if (a === "stay") return;
        if (a === "save") return save(true);
      }
      closeScreen();
    };
    // SAVE CHECK (owner: "while saving collections give a summary for the indicators -> after confirmation -> Save; make it a
    // sleek alert"): when lines carry a mark (the same loan twice, more than due / over the balance) Save first shows ONE small
    // sheet listing them (the marks as set in Settings); "Save anyway" (Enter) saves, "Go back" (Esc) returns to the line
    const checkList = () => { const out = []; real().forEach(l => { const i = ui.lines.indexOf(l), dp = dupOf(i), ov = overOf(i), p = partyOf(l.party) || {};
      if (dp.length) out.push({ i, kind: "dup", p, l, txt: "Same loan as line " + dp.join(", ") });
      if (ov) out.push({ i, kind: ov.overBal ? "bal" : "over", p, l, txt: ov.overBal ? "Over the loan balance by " + fig(-ov.d.after) : "More than due: due " + fig(ov.due) + ", " + fig(ov.extra) + " extra" }); });
      return out; };
    const confirmSave = list => new Promise(res => {
      const back = document.activeElement; let el = null;
      const done = v => { if (el) el.remove(); document.removeEventListener("keydown", key, true); if (!v && back && back.isConnected) back.focus({ preventScroll: true }); res(v); };
      const key = e => { if (!el || !el.isConnected) return; if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); done(true); } };
      const n = k => list.filter(x => k.includes(x.kind)).length;
      const mk = x => markEl(h, x.kind === "dup" ? "mkdup" : "mkover", x.kind === "dup" ? dupOf(x.i).length + 1 : 1, null, x.kind !== "over" ? "bad" : "") || "";
      el = popup(h, { title: "Check before saving · " + fD(ui.date),
        sub: list.length + (list.length === 1 ? " line needs a look" : " lines need a look") + ". They are allowed; save only if they are right.",
        chips: [n(["dup"]) && ["Same loan twice", String(n(["dup"])), "neg"], n(["over"]) && ["More than due", String(n(["over"]))], n(["bal"]) && ["Over the balance", String(n(["bal"])), "neg"]].filter(Boolean),
        cols: [{ t: "" }, { t: "Line", n: true }, { t: "Customer" }, { t: "Amount", n: true }, { t: "Check" }],
        rows: list.map(x => ({ cls: x.kind === "over" ? null : "late", cells: [h("span", { class: "cs-mk" }, mk(x)), String(x.i + 1), x.p.name || "?", fig(num(x.l.amt)), x.txt] })),
        note: h("div", { class: "cs-btns" }, h("button", { class: "btn sec", onclick: () => done(false) }, "Go back (Esc)"), h("button", { class: "btn", onclick: () => done(true) }, "Save anyway (Enter)")),
        onClose: () => done(false) });
      document.body.append(el); setTimeout(() => { document.addEventListener("keydown", key, true); const b = el.querySelector(".cs-btns .btn:not(.sec)"); if (b) b.focus(); }, 0);
    });
    const save = async andClose => {
      if (!canSave()) return;
      const issues = checkList();
      if (issues.length && !(await confirmSave(issues))) return;
      ui.saving = true; ui.error = ""; refresh();
      const lines = real().map(l => ({ loan_id: l.loan, party_id: l.party, amount: num(l.amt), ledger_id: l.mode, pay_mode: l.pm || "CASH", narration: l.nar.trim() || null, collected_on: l.co || null, due_pay_id: l.dp || null, agent_entry: l.ae || null }));   // collected on (migration 132): kept as it came
      // migration 191: a line put from a phone entry (l.ae) posts that entry (no Approve step); same checks as before
      const { data, error } = await sb.rpc("save_collections_ae", { p_company: co.id, p_date: ui.date, p_lines: lines, p_version: ui.ctx.version });
      ui.saving = false;
      if (error) { ui.error = niceError(error); render(); return; }
      applyCtx(ui, data);
      if (state.ui.dash) Object.assign(state.ui.dash, { calKey: "", balKey: "" });
      if (state.ui.voucher) state.ui.voucher.key = "";      // the cash book shows the new "Other entries"
      if (isWide() && ui.lines.length) { ui.lines.push(newLine(ui.cashId)); ui.refocus = { i: ui.lines.length - 1, c: "cu" }; }
      if (andClose === true) closeScreen(); else render();
      toast(lines.length ? "Collections saved" : "Collections of the day deleted");
      if (window.refreshDuesAlert) window.refreshDuesAlert(true);   // the 🔔 dues to act
      staleCustCounts(sb, co);   // a loan may have closed: the customer pop-ups' counts are read again in the background
    };

    // ----- DUES THIS WEEK (step 3b; owner: the "Dues List Master to be collected" in the Collections entry) -----
    // the Dues list (dues_list, migrations 134 / 136) of the sheet's posting date .. + 6 days, fetched AFTER the sheet is on
    // screen and again after a save (the version); the strip is filled in place (no redraw, typing is never held up).
    // A row goes to the sheet as a line: its loan, the amount = what is left on the due, Collected on = the expected date
    // (kept inside the posting-date gap), a cheque marked on the Dues list = its number in the narration; nothing is saved
    // until Save. Not collected / Reschedule / + Add old dues stay on the Dues list screen ("Open the Dues list ›").
    const dlKey = co.id + "|" + ui.date + "|" + (ui.ctx ? ui.ctx.version : "");
    const DL_DONE = { COLLECTED: 1, ADJUSTED: 1, PHONE: 1, NOT_COLLECTED: 1 };
    const dlExp = r => r.expect_on || r.due_date;
    // DUES LIST PAYMENTS (migration 142): a due's Cleared / received payments not posted yet are loaded one line each
    // (the line keeps the payment, l.dp); a due without them loads one line with what is left, as before. On the sheet =
    // every such payment is on a line (or, without them, a line of the loan not loaded from a payment)
    const rp = r => (r.pays || []).filter(p => p.status === "CLEARED" && !p.posted_on);
    const dlOnSheet = r => { const ps = rp(r);
      if (ps.length) return ps.every(p => ui.lines.some(l => l.dp === p.id)) ? ui.lines.findIndex(l => ps.some(p => p.id === l.dp)) : -1;
      return ui.lines.findIndex(l => l.loan === r.loan_id && !l.dp); };
    const dlLine = r => { if (!ui.lineF) return true; const ln = (ui.lineList || []).find(x => x.id === ui.lineF); return !ln || r.line_name === ln.name; };
    // WEEKLY MONITORING ONLY (owner, 28/12/2026: "For collection, load only from weekly monitoring list and any pending to
    // be posted (other list)"; migration 167): the Dues list's own order: moved to Weekly monitoring by hand > Old arrears
    // by the rule (r.oa; unless moved to Past dues) > a due in the week (a row not "together"); any due with a payment
    // collected / realised not posted yet stays, whatever its list
    // BOTH WEEKLY MONITORING TABS (owner, 28/12/2026: "Collections would load both tabs; give options 'Due this week' -
    // 'Arrears' while loading"; migration 170): Due this week = a due falls in the week; Arrears = the Rest tab (🔄 paying
    // recently, ✋ moved here by hand). The pop-up's choice Both (standard) / Due this week / Arrears (ui.dlKind)
    const dlWeekly = rows => { const wk = new Set(rows.filter(r => !r.together).map(r => r.loan_id));
      return r => r.wlist !== "NPA" && (wk.has(r.loan_id) || r.wlist === "WEEKLY" || (r.oa && r.wlist !== "PAST")); };
    const dlRowsAll = () => { if (!ui.dlw) return []; const rs = ui.dlw.rows || [];
      if (ui.dlw.wkf !== rs) { ui.dlw.wkf = rs; const ok = dlWeekly(rs); ui.dlw.wkRows = rs.filter(r => ok(r) || rp(r).length > 0);
        ui.dlw.wkIds = new Set(rs.filter(r => !r.together).map(r => r.loan_id)); }
      return ui.dlw.wkRows.filter(dlLine); };
    const dlKindOk = (r, k) => !k || k === "both" || (k === "week") === ui.dlw.wkIds.has(r.loan_id);
    const dlRows = k => dlRowsAll().filter(r => dlKindOk(r, k === undefined ? ui.dlKind : k));
    const dlToGet = r => rp(r).length > 0 || (!DL_DONE[r.state] && r.state !== "POSTPONED");
    const dlText = () => { if (!ui.dlw || !ui.dlw.rows) return "Dues this week …";
      // counted per LOAN, as the pop-up (one row per loan)
      const rs = dlRows("both"), wantR = rs.filter(dlToGet), ids = new Set(wantR.map(r => r.loan_id)), onIds = new Set(wantR.filter(r => dlOnSheet(r) >= 0).map(r => r.loan_id));
      const want = [...ids], on = want.filter(id => onIds.has(id) && !wantR.some(r => r.loan_id === id && dlOnSheet(r) < 0)).length, done = new Set(rs.filter(r => r.state === "COLLECTED" || r.state === "ADJUSTED").map(r => r.loan_id)).size;
      const pw = phWait().length;
      return "Dues this week: " + (want.length - on) + " to collect" + (on ? " · " + on + " on the sheet" : "") + " · " + done + " posted" + (pw ? " · 📱 " + pw + " phone " + (pw === 1 ? "entry" : "entries") + " to post" : "") + " ›"; };
    if (ready && (!ui.dlw || ui.dlw.key !== dlKey)) {
      const w = ui.dlw = { key: dlKey, rows: null, err: "" };   // the dues of the company week holding the sheet day (Companies > Week start day)
      sb.rpc("dues_list", { p_company: co.id, p_from: weekStartOf(ui.date), p_to: addDays(weekStartOf(ui.date), 6) }).then(({ data, error }) => {
        if (ui.dlw !== w) return;
        w.rows = error ? [] : data || []; w.err = error ? niceError(error) : "";
        if (ui.dlOpen && state.view === "collections") render(); else if (ui.dlEl && ui.dlEl.isConnected) ui.dlEl.textContent = dlText();
      });
    }
    // PHONE ENTRIES (owner, 30/12/2026: "2. Collected using temporary collection screen"; "approval not required instead can
    // select from here to post ... if it is posted, then mark it as posted : even direct entry to be checked"; migration
    // 191): the phone entries of the sheet's week (and older ones still waiting): posted (date · line), on this sheet, the
    // same as a direct line (same loan and amount, not linked: "Mark posted" links it), or waiting (tick / → Sheet)
    const phKey = co.id + "|" + weekStartOf(ui.date) + "|" + (ui.ctx ? ui.ctx.version : "");
    if (ready && (!ui.phw || ui.phw.key !== phKey)) {
      const w = ui.phw = { key: phKey, rows: null, err: "" };
      sb.rpc("phone_entries_for_sheet", { p_company: co.id, p_from: addDays(weekStartOf(ui.date), -31), p_to: addDays(weekStartOf(ui.date), 6) }).then(({ data, error }) => {
        if (ui.phw !== w) return;
        w.rows = (error ? [] : data || []).filter(r => !r.posted_date || r.coll_date >= weekStartOf(ui.date)); w.err = error ? niceError(error) : "";
        if (ui.dlOpen && state.view === "collections") render(); else if (ui.dlEl && ui.dlEl.isConnected) ui.dlEl.textContent = dlText();
      });
    }
    const phOnSheet = r => ui.lines.findIndex(l => l.ae === r.id);
    const phSame = r => ui.lines.findIndex(l => !l.ae && !l.agent && l.loan === r.loan_id && Math.round(num(l.amt)) === Math.round(Number(r.amount)));
    // COLLECTED (WAITING) or APPROVED (optional step) and not on a sheet line yet = to post
    const phWait = () => ((ui.phw && ui.phw.rows) || []).filter(r => !r.posted_date && phOnSheet(r) < 0 && phSame(r) < 0);
    const phToSheet = async rs => {
      const add = [];
      for (const r of rs) {
        if (phOnSheet(r) >= 0 || r.posted_date) continue;
        let c = r.coll_date; if (!showCo || c < ui.date) c = ui.date; if (c > coMax) c = coMax;
        const l = Object.assign(newLine(ui.cashId), { co: showCo ? c : "", party: r.party_id, loan: r.loan_id, amt: String(Math.round(Number(r.amount))), pm: r.pay_mode === "CASH" ? "CASH" : "CHEQUE", ae: r.id,
          nar: [r.narration, "📱 " + (r.entered_by || "phone")].filter(Boolean).join(" · ") });
        const b = ui.lines.findIndex(isBlank); if (b >= 0) ui.lines.splice(b, 1, l); else ui.lines.push(l);
        add.push(r.loan_id);
      }
      if (!add.length) return 0;
      ui.dirty = true; await loadDues(ui, [...new Set(add)]);
      if (isWide() && !ui.lines.some(isBlank)) ui.lines.push(newLine(ui.cashId));
      render(); return add.length;
    };
    const phMark = r => { const i = phSame(r); if (i < 0) return; ui.lines[i].ae = r.id; ui.dirty = true; toast("Line " + (i + 1) + " = this phone entry: it is posted when you Save"); render(); };
    const openDL = () => { if (!ready) return; ui.dlOpen = true; ui.dlI = 0; ui.refocus = null; if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); render(); };
    const toSheet = async (rs, quiet) => {
      const add = [];
      // SEVERAL DUES OF ONE LOAN (ticked together, or Put all): one line with what is left on all of them (a loan has one
      // line on the sheet), collected on the first one's expected date
      const leftOf = r => Number(r.left_now == null ? r.to_pay : r.left_now) || 0, byLoan = new Map();
      for (const r of rs) if (!rp(r).length) byLoan.set(r.loan_id, (byLoan.get(r.loan_id) || 0) + leftOf(r));
      for (const r of rs) {
        const lo = loanOf(r.loan_id);
        if (!lo) { if (!quiet) toast("This loan is not open for collections"); continue; }
        const on = dlOnSheet(r); if (on >= 0) { if (!quiet && !add.includes(r.loan_id)) toast("Already on the sheet: line " + (on + 1)); continue; }   // (the loan's other dues: on its one line)
        const clampCo = d => { let c = d || ui.date; if (!showCo || c < ui.date) c = ui.date; if (c > coMax) c = coMax; return c; };
        const ps = rp(r).filter(p => !ui.lines.some(l => l.dp === p.id));
        if (ps.length) { for (const p of ps) {
            // Paid in: the bank book it was presented into, only with Settings > Collections > Paid in = Multiple selection
            const bk = getDisplay().collpay === "multi" && p.ledger_id && (ui.banks || []).some(b => b.id === p.ledger_id) ? p.ledger_id : ui.cashId;
            const l = Object.assign(newLine(bk), { co: clampCo(p.status_on), party: lo.party_id, loan: r.loan_id, amt: String(Math.round(Number(p.amount) || 0)), dp: p.id,
              pm: p.mode === "CASH" ? "CASH" : "CHEQUE", nar: (p.cheque_no ? "Chq " + p.cheque_no + (p.bank ? " " + p.bank : "") : p.mode === "RTGS" ? "RTGS" : "") + (p.by ? (p.cheque_no || p.mode === "RTGS" ? " · " : "") + "by " + p.by : "") });
            const b = ui.lines.findIndex(isBlank); if (b >= 0) ui.lines.splice(b, 1, l); else ui.lines.push(l); }
          add.push(r.loan_id); continue; }
        const c = clampCo(dlExp(r));
        const l = Object.assign(newLine(ui.cashId), { co: c, party: lo.party_id, loan: r.loan_id, amt: String(Math.round(byLoan.get(r.loan_id) || leftOf(r))),   // a part posted due: the rest; several dues: their sum
          nar: r.state === "CHEQUE" && r.cheque_no ? "Chq " + r.cheque_no + (r.cheque_bank ? " " + r.cheque_bank : "") : "" });
        const b = ui.lines.findIndex(isBlank); if (b >= 0) ui.lines.splice(b, 1, l); else ui.lines.push(l);
        add.push(r.loan_id);
      }
      if (!add.length) return 0;
      ui.dirty = true; await loadDues(ui, add);
      if (isWide() && !ui.lines.some(isBlank)) ui.lines.push(newLine(ui.cashId));
      render(); return add.length;
    };
    // the small filter in the Customer heading: typing filters at once; the box keeps the cursor across the redraw
    const cfBox = () => { const el = h("input", { class: "cdl-cf", type: "text", placeholder: "filter", "aria-label": "Filter by customer", value: ui.dlQ || "", autocomplete: "off", spellcheck: "false",
        onclick: e => e.stopPropagation(), onkeydown: e => { if (e.key === "Escape" && el.value) { e.preventDefault(); e.stopPropagation(); ui.dlQ = ""; ui.dlQf = true; render(); } else e.stopPropagation(); },
        // the rows follow at once (hidden / shown, no redraw: no key is lost); the full redraw (counts, ticks) after a pause
        oninput: e => { ui.dlQ = e.target.value; const q = ui.dlQ.trim().toLowerCase();
          document.querySelectorAll(".cdl-pop .cdl-t tbody tr[data-cq]").forEach(tr => { tr.style.display = !q || tr.dataset.cq.includes(q) ? "" : "none"; });
          clearTimeout(ui.dlQt); ui.dlQt = setTimeout(() => { if (!ui.dlOpen) return; ui.dlQf = document.activeElement === el; ui.dlI = 0; render(); }, 600); } });
      if (ui.dlQf) setTimeout(() => { const b = document.querySelector(".cdl-pop .cdl-cf"); if (b) { b.focus(); const n = b.value.length; b.setSelectionRange(n, n); } ui.dlQf = false; }, 0);
      return el; };
    const dlTabs = () => h("div", { class: "seg-g cdl-kind" }, [["week", "1. Due date falling loans", new Set(dlRows("week").map(r => r.loan_id)).size],
        ["phone", "2. Phone entries", phWait().length]].map(([k, t, n]) =>
      h("button", { class: "seg" + (ui.dlKind === k ? " on" : ""), title: k === "week" ? "Loans with a due dated in this week" : "Receipts entered on the phone (temporary collection screen): put them on the sheet; Save posts them (no Approve step)",
        onclick: () => { ui.dlKind = k; ui.dlI = 0; render(); } }, t + " (" + n + ")")));
    function phSheet(close) {
      const w = ui.phw || {}, rs = w.rows || [], sel = (ui.phSel ||= new Set());
      const stOf = r => { const i = phOnSheet(r); if (i >= 0) return ["on", i]; if (r.posted_date) return ["posted"]; const j = phSame(r); if (j >= 0) return ["same", j]; return ["wait"]; };
      const free = rs.filter(r => stOf(r)[0] === "wait");
      for (const k of [...sel]) if (!free.some(r => r.id === k)) sel.delete(k);
      const picked = free.filter(r => sel.has(r.id));
      const order = r => ({ wait: 0, same: 1, on: 2, posted: 3 })[stOf(r)[0]];
      const cq = (ui.dlQ || "").trim().toLowerCase();
      const rows = [...rs].filter(r => !cq || String(r.customer || "").toLowerCase().includes(cq)).sort((a, b) => order(a) - order(b) || (a.coll_date < b.coll_date ? -1 : a.coll_date > b.coll_date ? 1 : 0));
      const put = async list => { const n = await phToSheet(list); list.forEach(r => sel.delete(r.id)); toast(n ? n + (n === 1 ? " line" : " lines") + " put on the sheet: Save posts " + (n === 1 ? "it" : "them") : "Nothing put on the sheet"); if (n) close(); };
      dlKeyH = e => { if (e.altKey && (e.key || "").toLowerCase() === "s") { e.preventDefault(); put(picked); return true; } return false; };
      const MN = { CASH: "Col Ac", CHEQUE: "Bank", RTGS: "Bank", GPAY: "Bank" };
      const body = w.err ? h("div", { class: "err" }, w.err) : !w.rows ? h("div", { class: "s" }, "Loading...") : [dlTabs(),
        h("div", { class: "cp-chips" }, h("span", {}, "To post ", h("b", {}, free.length + " · " + fig(free.reduce((a, r) => a + Number(r.amount), 0)))),
          h("span", {}, "Same as a typed line ", h("b", {}, String(rows.filter(r => stOf(r)[0] === "same").length))),
          h("span", {}, "On the sheet ", h("b", {}, String(rows.filter(r => stOf(r)[0] === "on").length))), h("span", {}, "Posted ", h("b", {}, String(rows.filter(r => stOf(r)[0] === "posted").length))),
          post && picked.length > 0 && h("button", { class: "btn cdl-put", title: "Alt+S", onclick: () => put(picked) }, "Put " + picked.length + " ticked · " + fig(picked.reduce((a, r) => a + Number(r.amount), 0)))),
        rows.length || cq ? h("div", { class: "cdl-wrap" }, h("table", { class: "cp-t cdl-t" },
          h("thead", {}, h("tr", {}, post && h("th", { class: "cdl-ck" }, free.length > 0 && h("input", { type: "checkbox", title: "Tick all to post", checked: picked.length === free.length,
              onclick: e => { e.stopPropagation(); const on = picked.length !== free.length; free.forEach(r => on ? sel.add(r.id) : sel.delete(r.id)); render(); } })),
            h("th", {}, "Collected"), h("th", { class: "cdl-cth" }, "Customer ", cfBox()), h("th", { class: "n" }, "Amount"), h("th", {}, "Mode"), h("th", {}, "By"), h("th", {}, "Note"), h("th", {}, "State"))),
          h("tbody", {}, rows.map(r => { const [st, i] = stOf(r);
            return h("tr", { "data-cq": String(r.customer || "").toLowerCase(), class: [st === "on" || st === "posted" ? "done" : "", sel.has(r.id) ? "pk" : ""].join(" ").trim() || null },
              post && h("td", { class: "cdl-ck" }, st === "wait" && [h("input", { type: "checkbox", checked: sel.has(r.id), onclick: e => { e.stopPropagation(); sel.has(r.id) ? sel.delete(r.id) : sel.add(r.id); render(); } }),
                h("button", { class: "mini cdl-go", title: "One line for this receipt; Save posts it", onclick: e => { e.stopPropagation(); put([r]); } }, "→ Sheet")]),
              h("td", {}, shortD(r.coll_date)), h("td", {}, r.customer || "", loanBtn(h, () => loanPop({ h, sb, niceError }, "detail", r, ui.date, co.id), r.customer)), h("td", { class: "n" }, h("b", {}, fig(r.amount))), h("td", {}, MN[r.pay_mode] || r.pay_mode),
              h("td", {}, r.entered_by || ""), h("td", {}, r.narration || ""),
              h("td", {}, st === "posted" ? h("span", { class: "cp-ok" }, "Posted · " + shortD(r.posted_date) + " line " + r.posted_line)
                : st === "on" ? h("span", { class: "cp-ok" }, "On the sheet · line " + (i + 1) + " (Save posts it)")
                : st === "same" ? h("span", {}, h("span", { class: "neg" }, "Same as typed line " + (i + 1) + " "), post && h("button", { class: "mini", title: "That line is this receipt: link them (no second line); Save marks the phone entry posted", onclick: e => { e.stopPropagation(); phMark(r); } }, "Mark posted"))
                : r.status === "APPROVED" ? h("span", { class: "cp-ok" }, "Approved · to post") : h("span", { class: "s" }, "Collected · to post"))); })))) : h("div", { class: "s" }, "No phone entries for this week.")];
      return popup(h, { title: "Load · " + fD(weekStartOf(ui.date)) + " – " + fD(addDays(weekStartOf(ui.date), 6)), wide: true, cls: "cdl-pop", esc: false, onClose: close,
        sub: null,
        body: body });
    }
    const dlSheet = () => {
      if (!ui.dlOpen) { dlKeyH = null; return null; }
      const close = popClose = () => { ui.dlOpen = false; popClose = null; dlKeyH = null; ui.dlSel = null; ui.dlA = ui.dlDayA = null; ui.dlQ = ""; ui.dlDayF = null; const b = ui.lines.findIndex(isBlank); ui.refocus = { i: b >= 0 ? b : Math.max(0, ui.lines.length - 1), c: "cu" }; render(); };
      // TWO TABS (owner, 30/12/2026): 1. Due date falling loans = the loans with a due dated in the sheet's week (no Weekly
      // monitoring / Arrears tabs of the Dues list any more: arrears are followed in Loan health A / B / C); 2. Phone entries
      if (ui.dlKind !== "phone") ui.dlKind = "week";
      if (ui.dlKind === "phone") return phSheet(close);
      // GROUP + LOAN DETAILS (owner, 30/12/2026: "Add A/B/C and also Loan details" -> "Loan details Badge"): each loan's
      // Loan health group as on the sheet date (read once per date, kept) and the 📄 badge beside the customer
      const gmap = getGroups(co.id, ui.date);
      if (!gmap && ui.dlGrpAsk !== co.id + ui.date) { ui.dlGrpAsk = co.id + ui.date; loadGroups(sb, co.id, ui.date).then(() => { if (ui.dlOpen) render(); }); }
      const w = ui.dlw || {}, all = dlRows();
      // ONE ROW PER LOAN (owner, 28/12/2026: "make it a bit easy · old dues also coming, while collection is always meant
      // for the loan only · can it be smart"): the loan's dues of the list are ONE row: its due in the week (else its
      // latest), This week = what is left on the week's dues, Past = on its older dues (⏪), To collect = both; → Sheet
      // puts ONE line for the loan with that total (a payment collected / realised to post keeps its own line, as before).
      // The day chips are the week's days (by the loan's due in the week) and "Earlier" (only older dues).
      const rank = r => rp(r).length ? (dlOnSheet(r) >= 0 ? 1 : 0) : DL_DONE[r.state] || r.state === "POSTPONED" ? 2 : dlOnSheet(r) >= 0 ? 1 : 0;
      const rowLeft = r => rp(r).length ? rp(r).reduce((a, p) => a + (Number(p.amount) || 0), 0) : Number(r.left_now == null ? r.to_pay : r.left_now) || 0;
      const wS = weekStartOf(ui.date), byL = new Map();
      all.forEach(r => { if (!byL.has(r.loan_id)) byL.set(r.loan_id, []); byL.get(r.loan_id).push(r); });
      const items = [...byL.values()].map(rs => {
        const inWk = r => !r.together && dlExp(r) >= wS;
        const wk = rs.filter(inWk).sort((a, b) => dlExp(a) < dlExp(b) ? -1 : dlExp(a) > dlExp(b) ? 1 : 0), nt = rs.filter(r => !r.together);
        const main = wk[0] || nt[nt.length - 1] || rs[rs.length - 1], fr = rs.filter(r => rank(r) === 0);
        const frWk = fr.filter(inWk), frPast = fr.filter(r => !inWk(r));
        // DEFAULT = THE DUE AMOUNT (owner, 28/12/2026: "if it is not collected, always default is the due amount"): the
        // line takes what is left on the week's dues (else on its main due), never the older dues; a payment collected /
        // realised to post keeps its own line and amount
        const pend = fr.filter(r => rp(r).length > 0), open = fr.filter(r => !rp(r).length);
        const due = open.filter(inWk).length ? open.filter(inWk) : open.includes(main) ? [main] : open.slice(-1);
        const send = [...pend, ...due];
        return { id: rs[0].loan_id, rs, main, fr, send, sheet: send.reduce((a, r) => a + rowLeft(r), 0), rk: fr.length ? 0 : rs.some(r => rank(r) === 1) ? 1 : 2,
          day: dlExp(main) >= wS ? dlExp(main) : "", wk: frWk.reduce((a, r) => a + rowLeft(r), 0), past: frPast.reduce((a, r) => a + rowLeft(r), 0), nPast: frPast.length,
          total: fr.reduce((a, r) => a + rowLeft(r), 0), pend: rs.some(r => rp(r).length > 0) }; });
      let rows = items.map((x, k) => [x, k]).sort((a, b) => a[0].rk - b[0].rk || (dlExp(a[0].main) < dlExp(b[0].main) ? -1 : dlExp(a[0].main) > dlExp(b[0].main) ? 1 : a[1] - b[1])).map(x => x[0]);
      if (ui.dlDayF != null && !items.some(x => x.rk === 0 && x.day === ui.dlDayF)) ui.dlDayF = null;
      const allFree = rows.filter(x => x.rk === 0);
      if (ui.dlDayF != null) rows = rows.filter(x => x.day === ui.dlDayF);
      // CUSTOMER FILTER IN THE HEADING (owner, 30/12/2026: "In the heading give simple customer text filter (not search box)")
      const cq = (ui.dlQ || "").trim().toLowerCase();
      if (cq) rows = rows.filter(x => String(x.main.customer || "").toLowerCase().includes(cq));
      const free = rows.filter(x => x.rk === 0);
      if (ui.dlI >= rows.length) ui.dlI = Math.max(0, rows.length - 1);
      const lft = x => x.rs ? x.sheet : rowLeft(x);
      const putAll = async () => { const n = await toSheet(free.flatMap(x => x.send), true); toast(n ? n + (n === 1 ? " line" : " lines") + " put on the sheet (not saved yet)" : "Nothing left to put on the sheet"); if (n) close(); };
      // CHOOSE WHICH LOANS GO TO THE SHEET: a tick on each (Space, Shift+click = a range), the header tick = all, a chip per
      // day of the week (Shift+click a second chip = every day between); "Put N ticked on the sheet" (Alt+S)
      const dk = x => x.id, sel = (ui.dlSel ||= new Set());
      for (const k of [...sel]) if (!allFree.some(x => dk(x) === k)) sel.delete(k);   // on the sheet / gone: not ticked any more
      const picked = allFree.filter(x => sel.has(dk(x)));
      const tick = (x, on) => { if (on === undefined ? !sel.has(dk(x)) : on) sel.add(dk(x)); else sel.delete(dk(x)); };
      const tickRange = x => { const a = free.findIndex(y => dk(y) === ui.dlA), b = free.indexOf(x);
        if (a < 0 || b < 0) tick(x); else for (let i = Math.min(a, b); i <= Math.max(a, b); i++) tick(free[i], true); ui.dlA = dk(x); };
      const putSel = async () => { if (!picked.length) { toast("Tick the loans to put on the sheet (Space, or the day chips)"); return; }
        const n = await toSheet(picked.flatMap(x => x.send), true); picked.forEach(x => sel.delete(dk(x)));
        toast(n ? n + (n === 1 ? " line" : " lines") + " put on the sheet (not saved yet)" : "Nothing put on the sheet");
        if (n) close(); else render(); };   // (owner, 28/12/2026: "Put ticked into Sheet and Close") back to the sheet
      const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], wd = d => WD[new Date(d + "T00:00:00Z").getUTCDay()];
      const days = [...new Set(allFree.map(x => x.day))].sort();
      const dayRows = d => allFree.filter(x => x.day === d);
      // A DAY = A FILTER (owner, 30/12/2026: "date click should filter those lines only - Now all ticks happening down
      // invisibly"): a day button shows only that day's loans (again = all); ticking is by the tick boxes / the header tick
      // (= every row shown)
      const pickDay = d => { ui.dlDayF = ui.dlDayF === d ? null : d; ui.dlI = 0; render(); };
      dlKeyH = e => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); ui.dlI = Math.max(0, Math.min(rows.length - 1, (ui.dlI || 0) + (e.key === "ArrowDown" ? 1 : -1))); render(); return true; }
        if (e.key === "Enter") { e.preventDefault(); const x = rows[ui.dlI || 0]; if (x && x.rk === 0) toSheet(x.send); else if (x) toast(x.rk === 1 ? "Already on the sheet" : "This loan's dues are " + (ST_DL[x.main.state] || x.main.state).toLowerCase()); return true; }
        if (e.altKey && (e.key || "").toLowerCase() === "a") { e.preventDefault(); putAll(); return true; }
        if (e.altKey && (e.key || "").toLowerCase() === "s") { e.preventDefault(); putSel(); return true; }
        if (e.key === " " && !e.altKey && !e.ctrlKey) { e.preventDefault(); const x = rows[ui.dlI || 0];
          if (x && x.rk === 0) { tick(x); ui.dlA = dk(x); ui.dlI = Math.min(rows.length - 1, (ui.dlI || 0) + 1); render(); } return true; }
        return false;
      };
      const ST_DL = { OPEN: "Open", PART: "Part posted", COLLECTED: "Posted", ADJUSTED: "Adjusted", PART_ADJ: "Part adjusted", PHONE: "Collected · phone", CHEQUE: "Collected", NOT_COLLECTED: "Marked NC", POSTPONED: "Postponed" };   // the Dues list's words
      const toPay = allFree.reduce((a, x) => a + x.sheet, 0);
      const lnName = ui.lineF && ((ui.lineList || []).find(x => x.id === ui.lineF) || {}).name;
      const st = x => { const on = x.rs.map(dlOnSheet).find(i => i >= 0);
        if (on != null && x.rk === 1) return h("span", { class: "cp-ok" }, "On the sheet · line " + (on + 1));
        const np = x.rs.reduce((a, r) => a + rp(r).length, 0);
        if (np) return h("span", { class: "cp-ok" }, np + (np === 1 ? " payment" : " payments") + " collected / realised, to post");
        const r = x.fr[0] || x.main;
        return h("span", { class: r.state === "NOT_COLLECTED" ? "neg" : DL_DONE[r.state] ? "cp-ok" : "s" }, ST_DL[r.state] || r.state); };
      const body = w.err ? h("div", { class: "err" }, w.err) : !w.rows ? h("div", { class: "s" }, "Loading...") : [
        dlTabs(),
        false && h("div", { class: "seg-g cdl-kind" }, [["both", "Both"], ["week", "Due this week"], ["arr", "Arrears"]].map(([k, t]) => {
          const n = new Set(dlRows(k).map(r => r.loan_id)).size;
          return h("button", { class: "seg" + ((ui.dlKind || "both") === k ? " on" : ""), title: k === "week" ? "Loans with a due in this week (Dues list > Due this week)" : k === "arr" ? "Loans with no due this week: 🔄 paying recently, ✋ moved to Weekly monitoring by hand (Dues list > Rest)" : "Both tabs of Weekly monitoring",
            onclick: () => { ui.dlKind = k; ui.dlI = 0; render(); } }, t + " (" + n + ")"); })),
        // ONE LINE (owner, 30/12/2026: "Give more space for grid ... date filter make it small (28/12 Mon) ... Down buttons
        // remove"): the figures, the day filter (date + day only; the count and amount are the tip) and, when loans are
        // ticked, "Put N ticked" (Alt+S); no buttons at the bottom
        h("div", { class: "cp-chips cdl-bar" }, h("span", {}, "To collect ", h("b", {}, allFree.length + (allFree.length === 1 ? " loan" : " loans"))), h("span", {}, "To pay ", h("b", {}, fig(toPay))),
          h("span", {}, "On the sheet ", h("b", {}, String(items.filter(x => x.rk === 1).length))),
          days.length > 1 && h("span", { class: "cdl-days", title: "Show only a day's loans (by their due in the week); again = all" },
            h("button", { class: "mini cdl-day" + (ui.dlDayF == null ? " on" : ""), onclick: () => { ui.dlDayF = null; render(); } }, "All"),
            days.map(d => { const rs = dayRows(d), on = ui.dlDayF === d, some = rs.some(x => sel.has(dk(x)));
              return h("button", { class: "mini cdl-day" + (on ? " on" : some ? " some" : ""), "aria-pressed": String(on),
                title: (d ? "" : "Loans with only older dues · ") + rs.length + (rs.length === 1 ? " loan · " : " loans · ") + fig(rs.reduce((a, x) => a + x.sheet, 0)) + (some ? " · " + rs.filter(x => sel.has(dk(x))).length + " ticked" : ""),
                onclick: () => pickDay(d) }, d ? shortD(d) + " " + wd(d) : "Earlier"); })),
          post && picked.length > 0 && h("button", { class: "btn cdl-put", title: "Alt+S", onclick: putSel }, "Put " + picked.length + " ticked · " + fig(picked.reduce((a, x) => a + x.sheet, 0))),
          sel.size > 0 && h("button", { class: "mini", onclick: () => { sel.clear(); render(); } }, "Clear ticks")),
        rows.length || cq ? h("div", { class: "cdl-wrap" }, h("table", { class: "cp-t cdl-t" },
          h("thead", {}, h("tr", {}, post && h("th", { class: "cdl-ck" }, free.length > 0 && h("input", { type: "checkbox", title: "Tick every row shown", checked: free.every(x => sel.has(dk(x))),
              onclick: e => { e.stopPropagation(); const on = !free.every(x => sel.has(dk(x))); free.forEach(x => tick(x, on)); render(); } })), h("th", {}, "Expected"), h("th", { title: "The loan's group in Loan health as on " + fD(ui.date) }, "Group"), h("th", { class: "cdl-cth" }, "Customer ", cfBox()), wasWide && h("th", { class: "n" }, "Loan amount"), wasWide && h("th", {}, "Loan"), h("th", {}, "Due"),
            h("th", { class: "n" }, "This week"), h("th", { class: "n", title: "What is left on its older dues (⏪)" }, "Past"), h("th", { class: "n", title: "What goes on the sheet line: the due amount (and any payment to post); the older dues are not added" }, "To sheet"), h("th", {}, "State"))),
          h("tbody", {}, rows.map((x, k) => { const r = x.main;
            return h("tr", { "data-cq": String(r.customer || "").toLowerCase(), class: [k === ui.dlI ? "sel" : "", x.rk ? "done" : "", sel.has(dk(x)) ? "pk" : ""].join(" ").trim() || null,
              onclick: e => { ui.dlI = k; if (e.shiftKey && x.rk === 0 && post) { tickRange(x); if (document.getSelection) document.getSelection().removeAllRanges(); } render(); } },
            // FIRST COLUMN: the tick and → Sheet (owner: "Sheet button go into hiding. Give that first column")
            post && h("td", { class: "cdl-ck" }, x.rk === 0 && [h("input", { type: "checkbox", checked: sel.has(dk(x)), title: "Tick (Space) · Shift+click a row = every row from the last tick",
              onclick: e => { e.stopPropagation(); if (e.shiftKey) tickRange(x); else { tick(x); ui.dlA = dk(x); } ui.dlI = k; render(); } }),
              h("button", { class: "mini cdl-go", title: "One line for the loan with the due amount (Enter); the older dues (Past) are not added", onclick: e => { e.stopPropagation(); toSheet(x.send); } }, "→ Sheet")]),
            h("td", {}, shortD(dlExp(r)) + (r.expect_on && r.expect_on !== r.due_date ? " ↻" : r.carried ? " ⟲" : "")),
            h("td", { class: "cdl-grp" }, gmap ? groupTag(h, gmap.get(r.loan_id)) : "…"),
            h("td", {}, r.customer || "", loanBtn(h, () => loanPop({ h, sb, niceError }, "detail", r, ui.date, co.id), r.customer)),
            wasWide && h("td", { class: "n" }, r.loan_amount != null ? fig(r.loan_amount) : ""), wasWide && h("td", {}, d6(r.loan_date) + " " + (r.frequency === "MONTHLY" ? "MLY" : (d => d === 14 ? "2WK" : d + "D")(r.every_days || 1))),
            h("td", {}, r.due_no + "/" + (r.n_dues || "?")), h("td", { class: "n" }, x.wk ? fig(x.wk) : ""),
            h("td", { class: "n" }, x.past ? h("span", { class: "neg", title: x.nPast + (x.nPast === 1 ? " older due" : " older dues") }, "⏪ " + x.nPast + " · " + fig(x.past)) : ""),
            h("td", { class: "n" }, h("b", {}, fig(x.sheet))), h("td", {}, st(x), r.note ? h("small", { class: "s", title: r.note }, " 📝") : null)); })))) : h("div", { class: "s" }, "No dues this week" + (lnName ? " on " + lnName : "") + ".")];
      return popup(h, { title: "Load · " + fD(weekStartOf(ui.date)) + " – " + fD(addDays(weekStartOf(ui.date), 6)), wide: true, cls: "cdl-pop", esc: false, onClose: close,
        // no explanation line (owner, 30/12/2026: "Remove this line"); the line filter, when set, stays
        sub: lnName ? "Line " + lnName : null,
        body: body });
    };

    // ----- the page -----
    const missing = ui.staticDone && (!ui.cashId || !ui.collId);
    const t0 = totals();
    const ab = txt => h("span", {}, txt);
    // laptop layout chosen in Settings > Collections > Screen (display.js colllay)
    const lay2 = getDisplay().colllay, slim = wasWide && lay2 !== "std", compact = wasWide && (lay2 === "compact" || lay2 === "focus"), focus = wasWide && lay2 === "focus";
    state.collFocus = focus;
    const page = h("div", {},
      !slim && h("div", { class: "row vb-hdrow" }, h("h2", {}, "Collections - " + co.code), h("span", { class: "grow" }), keysButton(h, ui, render, "Collections - keys", COLL_KEYS)),
      ui.error && h("div", { class: "err" }, ui.error),
      h("div", { class: "card" + (slim ? " cbar" : "") },
        h("div", { class: "row" },
          // laptop (owner: "use this area for collection entry, 50+ entries"): ONE slim bar. FOCUS: the side menu and the top bar
          // are hidden on this screen (app.js body.focus-entry); ☰ Menu brings them back (state.showMenu), ⌂ Home, the company name
          // NO ICONS IN THE BAR (owner: "no need for every screen - icons"): the top bar stays (small in focus) and holds
          // ☰ / ⤢, ⌂, the company, 🧮, Aa, ⚙
          slim && h("b", { class: "cbar-t" }, "Collections"),
          h("button", { class: "btn sec sq", "aria-label": "Previous day", onclick: () => setDate(addDays(ui.date, -1)) }, "‹"),
          dateBox(h, { key: "cdate", value: ui.date, label: "Collection date", onChange: setDate,
            onEnter: () => { ui.toLines = true; const b = ui.lines.findIndex(isBlank); focusCell(b >= 0 ? b : 0, "cu"); } }),   // Enter: on to the entry line (also once the day has loaded)
          h("button", { class: "btn sec sq", "aria-label": "Next day", onclick: () => setDate(addDays(ui.date, 1)) }, "›"),
          h("span", { class: "s" + (slim ? " cbar-wd" : " grow"), style: "font-size:14px" }, slim ? weekday(ui.date).slice(0, 3) : weekday(ui.date)),
          // WEEK START DAY (owner: "Collection posting date (an alert line is enough)"): a sheet on another day than the
          // company's Week start day gets a small warning beside the day name; it is still allowed
          weekday(ui.date) !== weekDay() && h("span", { class: "c-wkwarn", title: "Companies > Week start day is " + weekDay() + ". Posting on another day is allowed." },
            "\u26A0 Week starts " + weekDay().slice(0, 3)),
          (ui.lineList || []).length > 0 && h("select", { class: "cline", "aria-label": "Line", title: "Show the customers of one line in the pick lists",
            onchange: e => { ui.lineF = e.target.value; render(); } },
            h("option", { value: "" }, "All lines"), ui.lineList.map(x => h("option", { value: x.id, selected: ui.lineF === x.id }, x.name))),
          // PHONE: temporary entries waiting for approval (approved ones come into their day's sheet by themselves)
          !wasWide && env.waiting && env.waiting() > 0 && h("button", { class: "card cc-wait", onclick: () => env.openApprove() },
            h("b", {}, env.waiting() + " temporary " + (env.waiting() === 1 ? "entry" : "entries") + " waiting"), h("span", {}, "Approve \u203A")),
          ready && h("button", { class: "mini cdl-strip", title: "Dues of the week " + fD(weekStartOf(ui.date)) + " – " + fD(addDays(weekStartOf(ui.date), 6)) + " (F7)", onclick: openDL }, (ui.dlEl = h("span", {}, dlText()))),
          slim && [h("span", { class: "grow" }), keysButton(h, ui, render, "Collections - keys", COLL_KEYS),
            post ? footButtons(h, { canSave: canSave(), why, saving: ui.saving, refs, onSave: () => save(), onSaveClose: () => save(true), onClose: closeAsk,
              saveText: real().length === 0 && ui.ctx && ui.ctx.version > 0 ? "Delete this day's collections" : WORDS.save })
              : h("button", { class: "btn sec", onclick: closeAsk }, WORDS.close)]),
        // SAVE NEVER MOVES (owner: "always the Save button to be fixed, it is moving here and there"): the bar is ONE row that
        // never wraps (the Dues strip and the Line box shrink first); why Save is off goes on a small line under the bar
        slim && post && h("div", { class: "cbar-why" }, whyEl()),
        outsideYear && h("div", { class: "err" }, yc.msg),
        !outsideYear && yc.y && yc.y.status !== "OPEN" && h("div", { class: "warn" }, "Financial year " + yc.y.label + " is being closed. Entries here are adjustments."),
        !outsideYear && ui.date > todayISO() && h("div", { class: "warn" }, "Post-dated collection (the date is in the future)."),
        missing && h("div", { class: "warn" }, "The Cash and Collections accounts must be set first: Settings > Posting Accounts Assignment.")),
      !missing && h("div", { class: "card vbook-card" + (stale ? " cstale" : ""), "aria-busy": stale ? "true" : null },
        !ready && !stale ? "Loading..." : [
          h("div", { class: "vbook cbook" + (compact ? " ccompact" : ""), onkeydown: onCellKey },
            h("div", { class: "vb-r hd " + lay }, C("no", "No"), wasWide && showCo && h("div", { class: "c co", title: "Collected on: the day the money came (posting date " + fD(ui.date) + " to " + fD(coMax) + ")" }, "Coll. on"), C("pt", "Customer"), wasWide && [C("lnc", "Loan date"), ro(C("lam", "Loan amt")), ro(C("due", "Due")), ro(C("bal", "Balance"))], C("dr", "Amount"),
              wasWide && [showMd && C("md", "Paid in"), C("pm", "Mode"), C("na", "Narration")], C("mn", "")),
            // NO FLICKER (owner: "flickering when I select customer / loan, then move to amount"): the redrawn box starts at the
            // height last fitted (fitHook comes a moment later), so the screen does not jump for a frame
            h("div", { class: "vb-lines", style: isWide() && ui.fitH ? "max-height:" + ui.fitH : null }, ui.lines.map(lineRow),
              post && h("div", { class: "vb-add" }, h("button", { class: "btn sec", title: "Or press ↓ on the last line",
                onclick: () => { const b = ui.lines.findIndex(isBlank); if (b >= 0) { ui.refocus = { i: b, c: "cu" }; render(); } else addBlankAt("cu"); } }, "+ Add line"))),
            h("div", { class: "vb-r fx tot " + lay }, C("no", ""), wasWide && showCo && C("co", ""), C("pt", (refs.split = ab(t0.n + (t0.n === 1 ? " receipt" : " receipts") + " · Cash " + fig(t0.c) + (t0.b ? " · Bank " + fig(t0.b) : ""))),
              !wasWide && byMode && h("button", { class: "mini cpm-tot", title: "Totals per Mode", onclick: openLT }, "Modes ›")),
              wasWide && [showLT() ? h("button", { class: "c clt", title: "Totals per " + (byMode ? "Mode" : "Line") + " (F6)", onclick: openLT }, (refs.lt = h("span", { class: "clt-box" })))
                : [C("lnc", ""), C("lam", ""), C("due", "")], C("bal", "Total")], C("dr", (refs.tot = ab(fig(t0.t)))), wasWide && [showMd && C("md", ""), C("pm", ""), C("na", "")], C("mn", ""))),
          post && !slim && h("div", { class: "row vb-foot", style: "margin-top:12px;justify-content:flex-end" },
            whyEl(), footButtons(h, { canSave: canSave(), why, saving: ui.saving, refs, onSave: () => save(), onSaveClose: () => save(true), onClose: closeAsk,
              saveText: real().length === 0 && ui.ctx.version > 0 ? "Delete this day's collections" : WORDS.save })),
          !post && !slim && h("div", { class: "row vb-foot", style: "margin-top:12px;justify-content:flex-end" }, h("button", { class: "btn sec", onclick: closeAsk }, WORDS.close))]),
      narSheet(), popSheet(), ltSheet(), dlSheet());
    fillLT();
    setTimeout(() => {
      if (fitHook) fitHook();
      // never take the cursor away from a box the person is typing in outside the grid (the date, the Line choice):
      // the day loads in the background, and the typed date went into the customer search (owner)
      const a = document.activeElement, typingElsewhere = a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && !a.closest(".vb-r") && !(a.classList.contains("dtb-in") && ui.toLines && !dateTyping());
      if (ui.refocus && typingElsewhere) ui.refocus = null;
      if (ui.refocus && !document.querySelector(".modal")) { const rf = ui.refocus; ui.refocus = null; ui.toLines = false; focusCell(rf.i, rf.c);
        if (rf.open) { const el = cellEl(rf.i, rf.c); if (el) el.click(); } }
    }, 0);
    return page;
  };
}
