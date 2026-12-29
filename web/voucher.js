// Voucher screen: one day's cash book or bank book for the company you are working in, laid out like a
// traditional cash / bank book. Dr = received into cash/bank, Cr = paid out.
// Ruled like a paper cash book: Opening balance b/d, the day's lines, Dr total / Cr total, then the Closing balance at the bottom.
// Every line has a Pymt / Rcpt switch: Rcpt puts its amount in the Dr column (money received), Pymt in the Cr column (paid out).
// Only the switch changes the side; the other amount column of a line cannot be typed in or tapped.
// Laptop and tablet (760px and wider): No / Pymt-Rcpt / Particulars / Dr / Cr / Narration / Bill / ….
// Phone: No / P-R / Particulars / Dr / Cr / … ; the … column holds the narration and the bill (small ✎ / 📎 marks show they exist).
// Each line may carry one bill (photo or PDF) kept in the private storage bucket "bills" as "<company id>/<file>".
// COMMON VOUCHER (migration 058, like the old DOS "Common Vouchers"): in a COMMON company's Cash and Bank books every line is split to
// the branches (laptop: its own Split column after the amounts, a key stop; phone: ⑂ mark next to the A/C head; Enter on the amount, Enter on
// the Split cell or a tap on ⑂ opens the split: branch, the branch's A/C head (a new row / the rows below follow the head above),
// amount; the split must add up to the line). Save writes each split as a line in that branch's same book (Cash or that bank); there those lines
// show read only ("From the Common company"). Imported loan / collection lines (old_link) need no split.
import { getDisplay, bookWords, payFirst, nf, markEl } from "./display.js";
import { dateBox, keysButton } from "./datebox.js";
import { askLeave, footButtons, WORDS, gate, blocked } from "./leave.js";
export function makeVoucherPage(env) {
  const { h, sb, state, render, toast, niceError } = env;

  // ---------- small helpers ----------
  const pad = n => String(n).padStart(2, "0");
  const todayISO = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  const addDays = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  const weekday = iso => new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long" });
  const num = v => { const x = Number(String(v || "").replace(/,/g, "")); return isFinite(x) && x > 0 ? Math.round(x * 100) / 100 : 0; };
  const canPost = () => state.me && ["admin", "manager", "agent"].includes(state.me.role);
  // a new line takes the type of the line above it (a run of payments, a run of receipts); the first line is a payment
  const newLine = dir => ({ dir: dir || "OUT", ledger: "", amt: "", nar: "", bill: "", up: false, splits: null, link: null });
  const lastDir = lines => (lines.length ? lines[lines.length - 1].dir : "OUT");
  // a line with nothing in it (the keyboard keeps at most one at the end); blank lines are left out when saving
  const isBlank = l => !l.ledger && !(Number(l.amt) > 0) && !String(l.amt || "").trim() && !l.nar.trim() && !l.bill && !l.up;
  const WIDE = 740;
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];             // width left after the text size is applied: tablets and laptops get the full layout

  const isWide = () => window.innerWidth >= 760 && window.innerWidth / (window.appZoom || 1) >= WIDE;
  let wasWide = isWide();
  window.addEventListener("resize", () => {
    const w = isWide();
    if (w !== wasWide) { wasWide = w; if (state.view === "vouchers") render(); }
  });

  // ---------- loading ----------
  function loadStatic(ui) {
    if (ui.staticStarted) return;
    ui.staticStarted = true;
    Promise.all([
      sb.from("ledger_accounts").select("id,name,code,kind,nature,account_groups(name)").eq("active", true).order("name"),
      sb.from("account_heads").select("*").eq("head_key", "cash"),
    ]).then(([l, hd]) => {
      const er = l.error || hd.error; if (er) ui.error = niceError(er);
      ui.ledgers = l.data || [];
      ui.cashId = (hd.data && hd.data[0] && hd.data[0].ledger_id) || null;
      ui.staticDone = true;
      render();
    });
  }
  async function loadDay(ui, headerId, key) {
    ui.loading = true; ui.error = "";
    const { data, error } = await sb.rpc("voucher_context", { p_company: state.company.id, p_date: ui.date, p_header: headerId });
    if (ui.key !== key) return;                       // user already moved on
    ui.loading = false;
    if (error) { ui.error = niceError(error); ui.ctx = null; ui.lines = []; render(); return; }
    applyCtx(ui, data);
    // standing entries sent from the calendar: added below the day's lines, to be checked and saved
    if (ui.pendingAdd) { const pa = ui.pendingAdd; ui.pendingAdd = null;
      ui.lines.push(...(pa.lines || []).map(l => ({ ...newLine(l.dir), ledger: l.ledger, amt: String(l.amt), nar: l.nar || "" })));
      ui.standing = { key, items: pa.standing || [] }; ui.dirty = true; }
    render();
  }
  const isLinked = k => /^[LC]:/.test(k || "");
  function applyCtx(ui, ctx) {
    ui.ctx = ctx;
    ui.fromCommon = (ctx.lines || []).filter(l => l.common_voucher);   // a branch: lines written by the Common company's split (read only)
    // lines the old DOS import brought for a loan / a collection day (old_link L:... / C:..., migration 057) are not entries
    // of this book (owner): they go into "Other entries (loans, collections)", read only, and are sent back unchanged on Save
    ui.linked = (ctx.lines || []).filter(l => !l.common_voucher && isLinked(l.old_link));
    ui.lines = (ctx.lines || []).filter(l => !l.common_voucher && !isLinked(l.old_link)).map(l => ({ ...newLine(), dir: l.direction, ledger: l.ledger_id, amt: String(l.amount), nar: l.narration || "", bill: l.bill_path || "",
      splits: l.splits || null, link: l.old_link || null }));
    ui.dirty = false;
  }

  // ---------- bills ----------
  const MAXB = 5 * 1024 * 1024;
  // photos are made smaller (longest side 1600px, JPEG) before upload; PDFs go as they are
  const shrink = file => new Promise(res => {
    if (!file.type.startsWith("image/")) return res(file);
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      c.toBlob(b => res(b || file), "image/jpeg", 0.8);
    };
    img.onerror = () => { URL.revokeObjectURL(url); res(file); };
    img.src = url;
  });
  function attachBill(ui, l) {
    const inp = h("input", { type: "file", accept: "image/*,application/pdf", style: "display:none" });
    inp.addEventListener("change", async () => {
      const f = inp.files && inp.files[0]; inp.remove(); if (!f) return;
      if (!f.type.startsWith("image/") && f.type !== "application/pdf") { toast("Choose a photo or a PDF"); return; }
      l.up = true; ui.menu = null; render();
      const blob = await shrink(f);
      if (blob.size > MAXB) { l.up = false; render(); toast("The file is larger than 5 MB"); return; }
      const pdf = blob.type === "application/pdf", rnd = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);
      const path = state.company.id + "/" + ui.date + "-" + rnd + (pdf ? ".pdf" : ".jpg");
      const { error } = await sb.storage.from("bills").upload(path, blob, { contentType: pdf ? "application/pdf" : "image/jpeg" });
      l.up = false;
      if (error) { ui.error = "The bill could not be uploaded: " + niceError(error); render(); return; }
      l.bill = path; ui.dirty = true; ui.error = ""; render();
      toast("Bill attached. Save to keep it.");
    });
    document.body.append(inp); inp.click();
  }
  async function viewBill(path) {
    const w = window.open("", "_blank");               // opened at once, so the browser does not block it
    const { data, error } = await sb.storage.from("bills").createSignedUrl(path, 300);
    if (error || !data) { if (w) w.close(); toast("The bill could not be opened"); return; }
    if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
  }

  // the "⌨ Keys" list of this screen ([keys, what]; a row with one item is a heading)
  const BOOK_KEYS = [["Moving"], ["← → ↑ ↓", "Move between cells (↑ ↓ = same cell in the line above / below)"], ["Tab", "Next cell"],
    ["Alt+D", "To the date: type 5 · 5/11 · 05112026 · t = today, then Enter (↑ ↓ a day, PgUp PgDn a month)"], ["Alt+← / Alt+→", "Day before / after"],
    ["Alt+B", "Switch Cash book / Bank book"],
    ["Entering a line"], ["P / R", "On Type: Payment / Receipt (Enter or Space switches)"],
    ["A–Z", "On A/C Head: a letter opens the list with it; ↓ and Enter choose (the cursor moves to the amount)"],
    ["0-9", "Amount: type it, Enter (moves to Narration)"], ["Enter", "Narration: keeps it and goes to the next line (↓ ↑ pick a suggestion)"],
    ["Esc", "Undo what was typed in the cell"], ["Delete", "Clears the cell"],
    ["Lines"], ["Click No.", "Selects the line (then the keys below act on it)"], ["Alt+I", "A blank line below"], ["Alt+R or Delete", "Delete the line (Undo shows)"],
    ["↓", "On the last line: adds a blank line"],
    ["Save"], ["Ctrl+S or F10", "Save and go on (stay on the day)"], ["Shift+F10", "Save & close"], ["Alt+N", "New…: loan, cash / bank entry, collection, customer"], ["Alt+H", "Home: close everything"], ["F9", "Calculator (from an amount: Enter twice puts the answer there)"]];
  // the floating narration chips (laptop); closed whenever the page is drawn again
  let narPop = null;
  // keyboard (laptop / tablet): the page of the moment puts its shortcut handler here (Ctrl+S, Alt+R, Alt+I, Alt+arrows)
  let keyHook = null;
  document.addEventListener("keydown", e => { if (keyHook && state.view === "vouchers" && !document.querySelector(".modal")) keyHook(e); });
  let fitHook = null;
  window.addEventListener("resize", () => { if (fitHook && state.view === "vouchers") fitHook(); });
  const closeNarPop = () => { if (narPop) { narPop.chips.stop(); narPop.el.remove(); narPop = null; } };

  // ---------- the page ----------
  return function voucherPage() {
    closeNarPop();
    wasWide = isWide();
    const ui = (state.ui.voucher ||= { date: todayISO(), mode: "CASH", bank: "", lines: [], ctx: null, key: "", loading: false, error: "",
      ledgers: null, cashId: null, menu: null, dirty: false, saving: false });
    if (state.vmodeWant) { if (ui.mode !== state.vmodeWant) Object.assign(ui, { mode: state.vmodeWant, key: "" }); state.vmodeWant = null; }   // the menu: Vouchers / Bank Voucher
    if (state.pendingVoucher) { const pv = state.pendingVoucher; state.pendingVoucher = null;   // opened from the Dashboard
      Object.assign(ui, { date: pv.date, mode: pv.mode, bank: pv.mode === "BANK" ? pv.bookId : ui.bank, key: "", pendingAdd: pv.add || null, standing: null }); }
    const co = state.company;
    const bookWord = ui.mode === "BANK" ? "Bank Voucher" : "Vouchers";   // owner: Cash book = "Vouchers", Bank book = "Bank Voucher"
    const W = bookWords();                                  // Rcpt / Pymt, Dr / Cr or வரவு / பற்று (Settings "Dr / Cr words")
    loadStatic(ui);
    const refs = {};
    const post = canPost();
    const banks = (ui.ledgers || []).filter(l => l.kind === "Bank");
    if (ui.mode === "BANK" && !ui.bank && banks.length) ui.bank = banks[0].id;
    const headerId = ui.mode === "CASH" ? ui.cashId : ui.bank;
    const nameOf = id => ((ui.ledgers || []).find(l => l.id === id) || {}).name || "";
    const hdrName = nameOf(headerId) || (ui.mode === "CASH" ? "Cash" : "Bank");
    const key = [co.id, ui.date, ui.mode, headerId].join("|");
    if (ui.staticDone && headerId && ui.key !== key) { ui.key = key; loadDay(ui, headerId, key); }
    // a book with no lines shows one blank line to type in (it is not a change and is left out when saving)
    if (canPost() && ui.ctx && !ui.loading && ui.key === key && ui.lines.length === 0) ui.lines.push(newLine("OUT"));
    // a day just opened (laptop / tablet): the cursor starts on the last line's account
    // (keyboard entry: a day with entries gets a blank line at the end to type the next one; it is left out when saving)
    if (isWide() && ui.ctx && !ui.loading && ui.key === key && ui.focusKey !== key && ui.lines.length) { ui.focusKey = key;
      if (canPost() && !ui.lines.some(isBlank)) ui.lines.push(newLine(lastDir(ui.lines)));
      ui.refocus ||= { i: ui.lines.length - 1, c: "pt" }; }

    // ----- numbers -----
    const sums = () => {
      let i = 0, o = 0;
      for (const l of ui.lines) { const a = num(l.amt); if (l.dir === "IN") i += a; else o += a; }
      for (const l of ui.fromCommon || []) { const a = Number(l.amount); if (l.direction === "IN") i += a; else o += a; }
      let other = ui.ctx ? Number(ui.ctx.other) : 0;
      for (const l of ui.linked || []) other += (l.direction === "IN" ? 1 : -1) * Number(l.amount);
      const opening = ui.ctx ? Number(ui.ctx.opening) : 0;
      return { i, o, opening, other, close: opening + other + i - o };
    };
    // a Common company's Cash and Bank books: every line goes to the branches too (common voucher)
    const commonCash = co.company_type === "COMMON";   // Cash and Bank books alike
    const branches = commonCash ? (state.companies || []).filter(c => c.parent_id === co.id && c.company_type === "BRANCH" && c.active !== false) : [];
    const r2 = x => Math.round(x * 100) / 100;
    const splitTot = sp => r2((sp || []).reduce((t, x) => t + num(x.amount), 0));
    const splitOk = l => !commonCash || !!l.link || !!(l.splits && l.splits.length && l.splits.every(x => x.company_id && x.ledger_id && num(x.amount) > 0) && splitTot(l.splits) === num(l.amt));
    const lineBad = l => (num(l.amt) > 0) !== !!l.ledger      // amount without account, or account without amount
      || (num(l.amt) > 0 && !!l.ledger && !splitOk(l));
    const yc = env.years.check(co, ui.date);
    const outsideYear = !!yc.msg;
    const real = () => ui.lines.filter(l => !isBlank(l));
    const valid = () => !outsideYear && real().every(l => num(l.amt) > 0 && l.ledger && splitOk(l));
    const canSave = () => post && !ui.loading && !ui.saving && !ui.lines.some(l => l.up) && !!ui.ctx && valid() && (real().length > 0 || !!ui.ctx.voucher_id) && (ui.dirty || false);
    // why Save cannot save now, in words (leave.js gate: Save stays active and shows these when pressed)
    const why = () => { const w = []; if (!post) return w;
      if (ui.loading || !ui.ctx) return [{ t: "Still loading the day, a moment", soft: true }];
      if (outsideYear) w.push({ t: yc.msg, go: () => { const d = document.querySelector(".main input.dtb-in"); if (d) { d.focus(); if (d.select) d.select(); } } });
      if (ui.lines.some(l => l.up)) w.push({ t: "A bill is still uploading: wait a moment" });
      ui.lines.forEach((l, i) => { if (isBlank(l)) return; const n = "Line " + (i + 1) + ": ";
        if (!l.ledger) w.push({ t: n + "choose the account (Particulars)", go: () => focusCell(i, "pt") });
        else if (!(num(l.amt) > 0)) w.push({ t: n + "type the amount", go: () => focusCell(i, "amt") });
        else if (!splitOk(l)) w.push({ t: n + "split it to the branches (the split must add up to the line)", go: () => focusCell(i, "sp") }); });
      if (!w.length && !(real().length > 0 || ui.ctx.voucher_id)) w.push({ t: "Nothing to save yet: type a line first", soft: true, go: () => focusCell(0, "pt") });
      if (!w.length && !ui.dirty) w.push({ t: "Nothing changed since the last save", soft: true });
      return w; };

    // ----- updating numbers without rebuilding the page (keeps typing and clicks safe) -----
    // the book: totals of each column (opening included), then the closing balance = Dr total - Cr total
    const book = () => {
      const t = sums(), side = n => [n > 0 ? n : 0, n < 0 ? -n : 0];
      const [oDr, oCr] = side(t.opening), [xDr, xCr] = side(t.other), [cDr, cCr] = side(t.close);
      return { ...t, oDr, oCr, xDr, xCr, cDr, cCr, tDr: oDr + xDr + t.i, tCr: oCr + xCr + t.o };
    };
    const fig = n => nf(Math.abs(n), { minimumFractionDigits: Math.abs(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });   // book figures, no ₹
    const am = n => n ? fig(n) : "";
    const refresh = () => {
      const b = book();
      if (refs.cDr) { refs.cDr.textContent = am(b.cDr); refs.cCr.textContent = am(b.cCr); refs.tDr.textContent = fig(b.tDr); refs.tCr.textContent = fig(b.tCr); }
      if (refs.neg) refs.neg.style.display = (ui.mode === "CASH" && b.close < 0) ? "" : "none";
      gate(refs.saveClose, why, { busy: ui.saving });
      if (refs.save) { gate(refs.save, why, { busy: ui.saving, chip: refs.chip }); refs.save.textContent = real().length === 0 && ui.ctx && ui.ctx.voucher_id && !(ui.linked || []).length ? "Delete this day's entries" : "Save"; }
      ui.lines.forEach((l, i) => { if (refs.rows && refs.rows[i]) refs.rows[i].classList.toggle("bad", lineBad(l));
        const ch = refs.rows && refs.rows[i] && refs.rows[i].querySelector(".cv-chip"); if (ch) setChip(ch, l); });
    };
    const touch = () => { ui.dirty = true; ui.error = ""; refresh(); };
    const guard = fn => { if (ui.dirty && !window.confirm("Discard the changes you have not saved?")) return; fn(); };
    const setDate = v => guard(() => { if (v) { ui.date = v; ui.menu = null; render(); } });

    // ----- row menu and undo -----
    const rowMenu = i => h("div", { class: "menuwrap" },
      h("button", { class: "dots", "aria-label": "Line actions", disabled: !post, onclick: () => { ui.menu = i; render(); } }, "…"),
      ui.menu === i && [
        h("div", { class: "backdrop", onclick: () => { ui.menu = null; render(); } }),
        h("div", { class: "menu" },
          h("button", { onclick: () => { ui.menu = null; ui.lines.splice(i + 1, 0, newLine(ui.lines[i].dir)); ui.dirty = true; render(); } }, "Add row below"),
          !wasWide && h("button", { onclick: () => { ui.menu = null; ui.narEdit = { i, text: ui.lines[i].nar }; render(); } }, ui.lines[i].nar.trim() ? "Narration: " + (ui.lines[i].nar.length > 18 ? ui.lines[i].nar.slice(0, 18) + "…" : ui.lines[i].nar) : "Add narration"),
          h("button", { onclick: () => attachBill(ui, ui.lines[i]) }, ui.lines[i].bill ? "Replace bill" : "Attach bill"),
          ui.lines[i].bill && h("button", { onclick: () => { ui.menu = null; viewBill(ui.lines[i].bill); render(); } }, "View bill"),
          ui.lines[i].bill && h("button", { onclick: () => { const l = ui.lines[i], old = l.bill; ui.menu = null; l.bill = ""; ui.dirty = true;
            toast("Bill removed", () => { l.bill = old; ui.dirty = true; state.toast = null; render(); }); } }, "Remove bill"),
          h("button", { class: "danger", onclick: () => {
            const snap = ui.lines.map(x => ({ ...x }));
            ui.menu = null; ui.lines.splice(i, 1); ui.dirty = true;
            toast("Line deleted", () => { ui.lines = snap; ui.dirty = true; state.toast = null; render(); });
          } }, "Delete"))]);

    // ----- common voucher: the branch split of a line -----
    const setChip = (el, l) => { const ok = splitOk(l), n = (l.splits || []).length;
      if (el.classList.contains("cv-cell") && isBlank(l)) { el.textContent = ""; el.classList.remove("ok", "no"); return; }
      el.classList.toggle("ok", ok); el.classList.toggle("no", !ok);
      el.textContent = ok ? "⑂ " + n : "⑂ Split";
      el.title = ok ? "Split to " + n + (n === 1 ? " branch" : " branches") + ": " + (l.splits || []).map(x => ((state.companies || []).find(c => c.id === x.company_id) || {}).code + " " + fig(num(x.amount))).join(", ")
        : "Split this line to the branches (it must add up to the line)"; };
    const splitChip = (l, i) => { const b = h("button", { class: "cv-chip", type: "button", tabindex: "-1", disabled: !post, onclick: () => openSplit(i) }); setChip(b, l); return b; };
    // laptop: the split cell of a line (a key stop: arrows reach it, Enter opens the split)
    const splitCell = (l, i) => {
      if (l.link) return C("sp", h("span", { class: "s", title: "From a loan / collection: no split needed" }, "–"));
      const b = h("button", { class: "cv-chip cv-cell", type: "button", "data-c": "sp", disabled: !post, onclick: () => openSplit(i) }); setChip(b, l);
      if (isBlank(l)) { b.textContent = ""; b.classList.remove("no", "ok"); b.title = "Split to the branches (choose the A/C head and the amount first)"; }
      return C("sp", b);
    };
    // the start of a split: the line's own split; a line not split yet starts CLEAN (owner: "load with 0 amount, blank A/C heads;
    // give a button to load" the previous share): every branch, no A/C head, no amount, and the buttons "Load previous share"
    // (the last split used with this A/C head, amounts fitted to the line) and "Same A/C head for all"
    const openSplit = async i => {
      const l = ui.lines[i]; if (!l) return;
      if (!l.ledger || !(num(l.amt) > 0)) { toast("Choose the A/C head and type the amount first"); return; }
      const own = l.splits && l.splits.length ? l.splits.map(x => ({ ...x, amount: String(x.amount) })) : null;
      const { data } = await sb.rpc("common_last_split", { p_company: co.id, p_ledger: l.ledger });
      const last = Array.isArray(data) ? data.filter(x => branches.some(b => b.id === x.company_id)) : [];
      // A NEW SPLIT (owner: "auto assign the same parent account for the branches; don't load all the branches; make the grid
      // a branch selection; once the amount matches, focus moves to Save"): ONE row, no branch yet (chosen in the list), the
      // line's own A/C head, the whole amount; the cursor on the branch
      ui.split = { i, rows: own || [{ company_id: "", ledger_id: l.ledger, amount: String(num(l.amt)) }], last, focusBranch: own ? null : 0 }; render();
    };
    const lastRows = (last, amt) => { const t = splitTot(last); let left = amt;
      return last.map((x, k) => { const a = k === last.length - 1 ? r2(left) : t ? r2(Math.round(num(x.amount) * amt / t * 100) / 100) : 0; left -= a;
        return { company_id: x.company_id, ledger_id: x.ledger_id, amount: a ? String(a) : "" }; }); };
    const splitSheet = () => {
      const sp = ui.split, l = sp && ui.lines[sp.i]; if (!l) return null;
      const amt = num(l.amt), tot = () => splitTot(sp.rows);
      const close = () => { ui.split = null; if (cvCol) ui.refocus = { i: sp.i, c: "sp" }; render(); };
      // + Add a branch row (owner: "use the previous particulars by default"): the A/C head of the row above, the next branch not used yet,
      // what is still to split; the cursor goes to its amount
      // a new row: no branch yet (the cursor on its branch list), the A/C head of the row above (else the line's), what is left
      const addRow = () => { const prev = sp.rows[sp.rows.length - 1];
        sp.rows.push({ company_id: "", ledger_id: prev && prev.ledger_id ? prev.ledger_id : l.ledger, amount: String(Math.max(r2(amt - tot()), 0) || "") });
        sp.focusBranch = sp.rows.length - 1; render(); };
      // rows left at 0 / empty are dropped on OK (a branch that takes nothing of this line)
      const used = () => sp.rows.filter(x => num(x.amount) > 0);
      const okNow = () => used().length > 0 && used().every(x => x.company_id && x.ledger_id) && tot() === amt;
      const loadPrev = () => { if (!sp.last || !sp.last.length) return; sp.rows = lastRows(sp.last, amt); sp.focus = 0; render(); };
      const sameHead = () => { sp.rows.forEach(x => { if (!x.ledger_id) x.ledger_id = l.ledger; }); sp.focus = 0; render(); };
      const prevText = sp.last && sp.last.length ? sp.last.map(x => ((branches.find(b => b.id === x.company_id) || {}).code || "?") + " " + fig(num(x.amount))).join(" · ") : "";
      const foot = h("div", { class: "cv-tot" });
      const okBtn = h("button", { class: "btn", onclick: () => { if (!okNow()) return;
        l.splits = used().map(x => ({ company_id: x.company_id, ledger_id: x.ledger_id, amount: num(x.amount) }));
        ui.split = null; touch(); ui.refocus = { i: sp.i, c: wasWide ? "na" : "amt" }; render(); } }, "OK");
      const upd = () => { const d = r2(amt - tot());
        foot.textContent = "Split total " + fig(tot()) + " of " + fig(amt) + (d ? " · " + (d > 0 ? "still to split " : "too much by ") + fig(Math.abs(d)) : " ✓");
        foot.classList.toggle("bad", !!d); okBtn.disabled = !okNow(); };
      const rowEl = (x, k) => {
        // the branch list leaves out the branches of the other rows; a pick (or Enter) goes on to the amount
        const toAmt = () => setTimeout(() => { const a = document.querySelector('.cv-sheet input[data-cvk="' + k + '"]'); if (a) { a.focus(); a.select(); } }, 0);
        let kb = false;   // the branch was chosen with the keys (Enter then goes on)
        const taken = new Set(sp.rows.filter((y, j) => j !== k).map(y => y.company_id).filter(Boolean));
        const sel = h("select", { "data-cvb": String(k), onchange: e => { x.company_id = e.target.value; upd(); if (x.company_id && !kb) toAmt(); },   // a mouse pick goes on; ↑ ↓ only choose
            onkeydown: e => { kb = e.key !== "Enter"; if (e.key === "Enter" && x.company_id) { e.preventDefault(); toAmt(); } }, onmousedown: () => { kb = false; } },
          h("option", { value: "" }, "— choose the branch —"), branches.filter(b => !taken.has(b.id) || b.id === x.company_id).map(b => h("option", { value: b.id }, b.name + " (" + b.code + ")")));
        sel.value = x.company_id || "";
        const head = env.picker.pickerField({ items: Object.assign(env.picker.ledgerItems(ui.ledgers, headerId), { asOn: ui.date }), value: x.ledger_id, placeholder: "A/C head", title: "The branch's A/C head",
          onPick: id => { const old = x.ledger_id; x.ledger_id = id;   // the rows below with the same head follow (no need to pick it for every branch)
            sp.rows.slice(k + 1).forEach(y => { if (!y.ledger_id || y.ledger_id === old) y.ledger_id = id; }); sp.focus = k; render(); } });
        const inp = h("input", { class: "amt", inputmode: "decimal", value: x.amount, placeholder: "0", "data-cvk": String(k),
          oninput: e => { x.amount = e.target.value; upd(); },
          onkeydown: e => { if (e.key !== "Enter") return; e.preventDefault();
            // Enter: the next row's amount; on the last row OK when it tallies, else a new branch row for what is left
            // once it tallies the cursor goes to OK (Enter there saves the split); still short: a new row for what is left
            if (okNow()) { okBtn.focus(); return; }
            const nx = document.querySelector('.cv-sheet input[data-cvk="' + (k + 1) + '"]'); if (nx) { nx.focus(); nx.select(); }
            else if (tot() < amt && sp.rows.length < branches.length) addRow(); } });
        return h("div", { class: "cv-row" }, sel, h("div", { class: "cv-head", "data-cvh": String(k) }, head), inp,
          h("button", { class: "btn sec sq", title: "Remove this row", "aria-label": "Remove this row", onclick: () => { sp.rows.splice(k, 1); render(); } }, "✕"));
      };
      const sheet = h("div", { class: "modal", onclick: e => { if (e.target === e.currentTarget) close(); }, onkeydown: e => { if (e.key === "Escape") { e.stopPropagation(); close(); }
          else if (e.altKey && (e.key.toLowerCase() === "a" || e.code === "KeyA")) { e.preventDefault(); e.stopPropagation(); addRow(); }
          else if (e.altKey && e.code === "KeyP") { e.preventDefault(); e.stopPropagation(); loadPrev(); }
          else if (e.altKey && e.code === "KeyS") { e.preventDefault(); e.stopPropagation(); sameHead(); } } },
        h("div", { class: "sheet cv-sheet" },
          h("h2", {}, "Split to the branches · line " + (sp.i + 1)),
          h("div", { class: "s" }, nameOf(l.ledger) + " · " + (l.dir === "IN" ? W.rcptL : W.payL) + " " + fig(amt) + " · " + (nameOf(headerId) || "Cash") + " in every branch"),
          h("div", { class: "row cv-load" },
            h("button", { class: "btn sec", disabled: !prevText, title: prevText ? "The split used last time with this A/C head, fitted to this amount (Alt+P): " + prevText : "This A/C head has not been split before",
              onclick: loadPrev }, "↺ Load previous share"),
            h("button", { class: "btn sec", title: "Put this line's A/C head on every branch row without a head (Alt+S)", onclick: sameHead }, "Same A/C head for all"),
            prevText && h("span", { class: "s" }, "Last time: " + prevText)),
          h("div", { class: "cv-rows" }, h("div", { class: "cv-row cv-hd" }, h("span", {}, "Branch"), h("span", {}, "Branch A/C head"), h("span", {}, "Amount"), h("span", {})), sp.rows.map(rowEl)),
          h("button", { class: "btn sec", title: "Alt+A", onclick: addRow }, "+ Add a branch row"),
          foot,
          h("div", { class: "row", style: "justify-content:flex-end;margin-top:10px" }, h("button", { class: "btn sec", onclick: close }, "Cancel"), okBtn)));
      upd();
      if (sp.focusBranch != null) { const fb = sp.focusBranch; sp.focusBranch = null; setTimeout(() => { const b = document.querySelector('.cv-sheet select[data-cvb="' + fb + '"]'); if (b) b.focus(); }, 0); return sheet; }
      setTimeout(() => { const fk = sp.focus; sp.focus = null;
        const f = document.querySelector('.cv-sheet input[data-cvk="' + (fk != null ? fk : 0) + '"]'); if (f && (fk != null || !document.activeElement.closest(".cv-sheet"))) { f.focus(); f.select(); } }, 0);
      return sheet;
    };

    // ----- one line -----
    const ledgerSel = l => env.picker.pickerField({ items: Object.assign(env.picker.ledgerItems(ui.ledgers, headerId), { asOn: ui.date }), value: l.ledger, placeholder: "Particulars", title: "Particulars: choose the account",
      disabled: !post, onPick: id => { l.ledger = id; touch(); const i = ui.lines.indexOf(l); setTimeout(() => focusCell(i, "amt"), 0); } });
    // narration suggestions: the account's pinned narrations, then the last ones used with it (loaded when the box is opened)
    const monthText = MONTHS[Number(ui.date.slice(5, 7)) - 1] + " " + ui.date.slice(0, 4);
    const fillMonth = t => t.replace(/\{month\}/g, monthText);
    const loadNar = id => { ui.narCache ||= {};
      if (!ui.narCache[id]) { const c = ui.narCache[id] = { list: null, subs: [] };
        sb.rpc("narration_suggestions", { p_company: co.id, p_ledger: id }).then(({ data }) => { c.list = data || []; c.subs.forEach(f => f()); }); }
      return ui.narCache[id]; };
    const pin = async (id, text, on) => {
      const t = on ? text.split(monthText).join("{month}") : text;     // "Rent for December 2026" is kept as "Rent for {month}"
      const { error } = await sb.rpc("narration_pin", { p_ledger: id, p_text: t, p_pin: on });
      if (error) { toast(niceError(error)); return; }
      const c = loadNar(id); if (!c.list) return;
      c.list = c.list.filter(x => x.narration !== t);
      if (on) c.list.unshift({ narration: t, pinned: true }); else c.list.push({ narration: t, pinned: false });
      c.subs.forEach(f => f());
    };
    // the chips for one line: tap a chip to use it, ★ keeps it at the top for this account
    const narChips = (l, getText, setText) => {
      const box = h("div", { class: "nar-chips" });
      box.redraw = () => {}; box.stop = () => {};
      if (!l.ledger) { box.append(h("span", { class: "s" }, "Choose the account first to see its narrations.")); return box; }
      const c = loadNar(l.ledger);
      let typed = false;                       // filter by the box only after typing (a filled-in narration shows every chip)
      const draw = byTyping => {
        if (byTyping) typed = true;
        const q = typed ? getText().trim().toLowerCase() : "";
        if (!c.list) { box.replaceChildren(h("span", { class: "s" }, "Loading narrations…")); return; }
        const pinnedText = new Set(c.list.filter(x => x.pinned).map(x => fillMonth(x.narration)));
        const shown = c.list.filter(x => (x.pinned || !pinnedText.has(x.narration)) && (!q || fillMonth(x.narration).toLowerCase().includes(q) || x.narration.toLowerCase().includes(q)));
        const cur = getText().trim(), canKeep = post && cur && !c.list.some(x => x.pinned && fillMonth(x.narration) === cur);
        box.replaceChildren(...[
          ...shown.map(x => h("span", { class: "nar-chip" + (x.pinned ? " pinned" : "") },
            h("button", { class: "nar-use", onmousedown: e => e.preventDefault(), onclick: () => setText(fillMonth(x.narration)) }, fillMonth(x.narration)),
            post && h("button", { class: "nar-star", title: x.pinned ? "Stop keeping it at the top" : "Keep it at the top for this account", "aria-label": x.pinned ? "Unpin" : "Pin",
              onmousedown: e => e.preventDefault(), onclick: () => pin(l.ledger, x.narration, !x.pinned) }, x.pinned ? "★" : "☆"))),
          canKeep && h("button", { class: "nar-keep", title: "Keep it at the top for this account", onmousedown: e => e.preventDefault(), onclick: () => pin(l.ledger, cur, true) }, "☆ Keep \u201c" + (cur.length > 24 ? cur.slice(0, 24) + "…" : cur) + "\u201d"),
          !shown.length && !canKeep && h("span", { class: "s" }, q ? "No saved narration matches." : "No narrations used with this account yet.")].filter(Boolean));
      };
      c.subs.push(draw); draw();
      box.redraw = draw; box.stop = () => { c.subs = c.subs.filter(f => f !== draw); };
      return box;
    };
    // laptop: the chips float under the narration box while it has the focus
    const openNarPop = (inp, l) => {
      closeNarPop(); if (!post) return;
      const chips = narChips(l, () => inp.value, t => { inp.value = t; l.nar = t; touch(); closeNarPop(); });
      const r = inp.getBoundingClientRect(), z = window.appZoom || 1;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - 400)) + window.scrollX;
      const el = h("div", { class: "nar-pop", style: "left:" + left / z + "px;top:" + ((r.bottom + window.scrollY) / z + 4) + "px" }, chips);
      document.body.append(el); narPop = { el, chips };
    };
    const narInp = l => { const inp = h("input", { class: "nar", "data-c": "na", placeholder: "Narration", value: l.nar, disabled: !post, maxlength: 120,
        oninput: e => { l.nar = e.target.value; touch(); if (narPop) narPop.chips.redraw(true); },
        onfocus: e => openNarPop(e.target, l), onblur: e => { stopEdit(e.target); setTimeout(closeNarPop, 150); },
        onmousedown: e => { if (!e.target.dataset.edit) startEdit(e.target, false); },
        onkeydown: e => { if (e.key === "Escape" && !inp.dataset.edit) { e.preventDefault(); closeNarPop(); } } });
      return inp; };
    const billBtn = l => l.up ? h("span", { class: "s" }, "...")
      : l.bill ? h("button", { class: "vbill has", "data-c": "bl", title: "View the bill", "aria-label": "View the bill", onclick: () => viewBill(l.bill) }, "📎")
      : h("button", { class: "vbill", "data-c": "bl", disabled: !post, title: "Attach a bill (photo or PDF)", "aria-label": "Attach a bill", onclick: () => attachBill(ui, l) }, "📎");
    const C = (cls, ...k) => h("div", { class: "c " + cls }, ...k);
    const cvCol = commonCash && wasWide;
    const lay = (wasWide ? "lap" : "nar") + (payFirst() ? " dos" : "") + (cvCol ? " cvc" : "");


    // ----- keyboard (a cell has the frame; Enter opens it; typing starts in it) -----
    const cellPt = l => { const b = ledgerSel(l); b.dataset.c = "pt"; return b; };
    const ptCell = (l, i) => commonCash && !cvCol && !l.link && !isBlank(l) ? h("div", { class: "cv-pt" }, cellPt(l), splitChip(l, i)) : cellPt(l);
    const COLS = wasWide ? (cvCol ? ["ty", "pt", "amt", "sp", "na", "bl"] : ["ty", "pt", "amt", "na", "bl"]) : ["ty", "pt", "amt"];
    const cellEl = (i, c) => document.querySelector('.vbook .vb-r[data-i="' + i + '"] [data-c="' + c + '"]');
    const focusCell = (i, c) => {
      if (i < 0 || i >= ui.lines.length) return;
      let el = cellEl(i, c);
      if (!el) { const k = COLS.indexOf(c); for (let d = 1; d < COLS.length && !el; d++) el = cellEl(i, COLS[k - d]) || cellEl(i, COLS[k + d]); }   // e.g. no bill button
      if (!el || el.disabled) return;
      el.focus(); el.scrollIntoView({ block: "nearest" });
      ui.cur = { i, c: el.dataset.c };
    };
    // down on the last line: one blank line at most
    const addBlankAt = c => {
      const last = ui.lines[ui.lines.length - 1];
      if (last && isBlank(last)) { focusCell(ui.lines.length - 1, c); return; }
      ui.lines.push(newLine(lastDir(ui.lines))); ui.refocus = { i: ui.lines.length - 1, c }; render();
    };
    const startEdit = (inp, clear) => {
      inp.dataset.edit = "1"; inp.dataset.orig = inp.value; inp.classList.add("editing");
      if (clear) inp.value = ""; else { const n = inp.value.length; inp.setSelectionRange(n, n); }
    };
    const stopEdit = inp => { delete inp.dataset.edit; inp.classList.remove("editing"); };
    const chipKeys = (e) => {   // narration while typing: up / down walk the suggestion chips
      if (!narPop) return false;
      const chips = [...narPop.el.querySelectorAll(".nar-use")]; if (!chips.length) return false;
      let k = chips.findIndex(x => x.classList.contains("hi"));
      k = e.key === "ArrowDown" ? Math.min(k + 1, chips.length - 1) : k - 1;
      chips.forEach((x, j) => x.classList.toggle("hi", j === k));
      if (k >= 0) chips[k].scrollIntoView({ block: "nearest" });
      return true;
    };
    const onCellKey = e => {
      const t = e.target, c = t.dataset && t.dataset.c; if (!c || !post) return;
      const row = t.closest(".vb-r[data-i]"); if (!row) return;
      const i = Number(row.dataset.i), l = ui.lines[i], k = COLS.indexOf(c);
      const go = (ni, nc) => { e.preventDefault(); focusCell(ni, nc); };
      const next = () => {   // Enter / Tab after typing: amount -> narration -> the next line's account
        if (c === "amt" && commonCash && !l.link && !splitOk(l) && l.ledger && num(l.amt) > 0) { openSplit(i); return; }   // a Common line: its branch split first
        const nk = k + 1 < COLS.length && COLS[k + 1] !== "bl" ? COLS[k + 1] : null;
        if (nk) { focusCell(i, nk); const n = cellEl(i, nk); if (nk === "na" && n && document.activeElement === n) startEdit(n, false); return; }   // narration opens ready to type
        if (i + 1 < ui.lines.length) return focusCell(i + 1, "pt");
        addBlankAt("pt");
      };
      if (t.tagName === "INPUT" && t.dataset.edit) {       // typing in the cell
        if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          if (c === "na" && narPop) { const hi = narPop.el.querySelector(".nar-use.hi"); if (hi) hi.click(); }
          stopEdit(t);
          if (e.key === "Tab" && e.shiftKey) focusCell(i, COLS[Math.max(0, k - 1)]); else next();
        } else if (e.key === "Escape") {
          e.preventDefault(); e.stopPropagation();
          t.value = t.dataset.orig || ""; t.dispatchEvent(new Event("input")); stopEdit(t);
        } else if (c === "na" && (e.key === "ArrowDown" || e.key === "ArrowUp")) { if (chipKeys(e)) e.preventDefault(); }
        return;
      }
      const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
      if (e.key === "ArrowLeft" || (e.key === "Tab" && e.shiftKey)) { if (k === 0 && e.key === "ArrowLeft" && cellEl(i, "no")) go(i, "no"); else if (k > 0) go(i, COLS[k - 1]); else if (e.key === "Tab" && i > 0) go(i - 1, COLS[COLS.length - 1]); else e.preventDefault(); }
      else if (e.key === "ArrowRight" || e.key === "Tab") { if (k < COLS.length - 1) go(i, COLS[k + 1]); else if (e.key === "Tab" && i + 1 < ui.lines.length) go(i + 1, COLS[0]); else e.preventDefault(); }
      else if (e.key === "ArrowUp" && plain) { if (i > 0) go(i - 1, c); else e.preventDefault(); }
      else if (e.key === "ArrowDown" && plain) { e.preventDefault(); if (i + 1 < ui.lines.length) focusCell(i + 1, c); else addBlankAt(c); }
      else if (e.key === "Home" && plain) go(i, COLS[0]);
      else if (e.key === "End" && plain) go(i, COLS[COLS.length - 1]);
      else if (c === "ty" && plain && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); l.dir = l.dir === "IN" ? "OUT" : "IN"; touch(); ui.refocus = { i, c: "ty" }; render(); }
      else if (c === "ty" && plain && /^[prdc]$/i.test(e.key)) {   // P / R, or D / C (Dr = received, Cr = paid out)
        e.preventDefault(); const d = /[rd]/i.test(e.key) ? "IN" : "OUT";
        if (l.dir !== d) { l.dir = d; touch(); ui.refocus = { i, c: "ty" }; render(); }
      }
      else if (c === "no" && plain && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); delLine({ i, c: "no" }); }
      else if (c === "pt" && e.key === "Enter") { e.preventDefault(); t.click(); }
      else if (c === "pt" && plain && e.key.length === 1 && e.key !== " ") { e.preventDefault(); t.openSearch(e.key); }
      else if (c === "bl" && e.key === "Enter") { e.preventDefault(); t.click(); }
      else if (c === "sp" && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openSplit(i); }
      else if (t.tagName === "INPUT") {                     // amount / narration, not typing yet
        if (e.key === "Enter") { e.preventDefault(); startEdit(t, false); }
        else if (plain && e.key.length === 1) startEdit(t, true);   // the key goes into the emptied cell, like Excel
        else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); t.value = ""; t.dispatchEvent(new Event("input")); }
        // Esc on a cell not being typed in = one step back (app.js, the strict Esc rule)
      }
    };
    // delete a line (Alt+R, or Delete on a selected line number), with Undo
    const delLine = at => {
      const snap = ui.lines.map(x => ({ ...x }));
      ui.lines.splice(at.i, 1); ui.dirty = true;
      if (!ui.lines.length) ui.lines.push(newLine(snap[at.i].dir));
      ui.refocus = { i: Math.min(at.i, ui.lines.length - 1), c: at.c };
      toast("Line deleted", () => { ui.lines = snap; ui.dirty = true; state.toast = null; ui.refocus = { i: at.i, c: at.c }; render(); });
    };
    // page shortcuts: Ctrl+S save, Alt+I a blank line below, Alt+R delete the line (with Undo), Alt+arrows the day before / after
    keyHook = e => {
      const k = (e.key || "").toLowerCase();
      if (e.key === "F10" && e.shiftKey) { e.preventDefault(); if (!blocked(refs.saveClose, why)) save(true); return; }
      if (((e.ctrlKey || e.metaKey) && k === "s") || e.key === "F10") { e.preventDefault(); if (!blocked(refs.save, why)) save(); return; }
      if (e.altKey && (k === "b" || e.code === "KeyB") && (getDisplay().books !== "cash" || ui.mode === "BANK")) {   // Alt+B: Cash <-> Bank book
        e.preventDefault();
        guard(() => { ui.mode = ui.mode === "BANK" ? "CASH" : "BANK"; render();
          if (ui.mode === "BANK" && banks.length > 1) setTimeout(() => { const b = document.querySelector(".vb-books .pickfld"); if (b) b.click(); }, 0); });
        return;
      }
      if (!post) return;
      const at = (() => { const r = document.activeElement && document.activeElement.closest && document.activeElement.closest(".vbook .vb-r[data-i]");
        return r ? { i: Number(r.dataset.i), c: document.activeElement.dataset.c || "pt" } : ui.cur && ui.cur.i < ui.lines.length ? ui.cur : null; })();
      if (e.altKey && (k === "r" || e.code === "KeyR") && at) {
        e.preventDefault(); delLine(at);
      } else if (e.altKey && (k === "i" || e.code === "KeyI")) {   // Alt+I: a blank line below this one; never more than one blank line
        e.preventDefault();
        const i = at ? at.i : ui.lines.length - 1;
        if (ui.lines[i] && isBlank(ui.lines[i])) { ui.refocus = { i, c: "pt" }; render(); return; }
        const b = ui.lines.findIndex(isBlank);
        const line = b >= 0 ? ui.lines.splice(b, 1)[0] : newLine(ui.lines[i] ? ui.lines[i].dir : "OUT");   // the blank line moves here
        const j = b >= 0 && b < i ? i : i + 1;
        ui.lines.splice(j, 0, line);
        ui.refocus = { i: j, c: "pt" }; render();
      } else if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault(); setDate(addDays(ui.date, e.key === "ArrowLeft" ? -1 : 1));
      }
    };
    // the lines box takes the height that is left, so the heads, totals and Save stay on the screen
    fitHook = () => {
      const box = document.querySelector(".vbook .vb-lines"), card = box && box.closest(".vbook-card"); if (!box) return;
      // a scroll bar that takes room (Windows) narrows only the lines: the heads and totals keep the same room free
      // on the right (--sbw), so every column lines up
      const gutter = () => box.closest(".vbook").style.setProperty("--sbw", Math.max(box.offsetWidth - box.clientWidth, 0) + "px");
      if (!isWide()) { box.style.maxHeight = ""; gutter(); return; }   // phone: the page scrolls; the Save bar stays at the bottom
      const z = window.appZoom || 1;
      box.style.maxHeight = "none";
      const r = box.getBoundingClientRect(), below = card.getBoundingClientRect().bottom - r.bottom;
      const top = r.top + window.scrollY;
      const after = Math.max((() => { const mn = card.closest(".main"), cb = card.getBoundingClientRect().bottom;   // what is under the card on the page (warnings, keys, Save, page padding)
        return mn && getComputedStyle(mn).overflowY === "auto" ? mn.scrollHeight - (cb - mn.getBoundingClientRect().top + mn.scrollTop)
          : document.documentElement.scrollHeight - (cb + window.scrollY); })(), 0);
      const left = window.innerHeight - top - below - after;
      box.style.maxHeight = Math.max(left, 220) / z + "px";
      gutter();
    };
    // the two amount columns: Payments (Cr) first like the old DOS book, or Dr (receipts) first (Settings > Cash / Bank book > Columns)
    const pf = payFirst();
    // a Common company on laptop: the branch split has its OWN column after the amounts (owner: "a stop like a column to click and enter by keyboard")
    const amts = (drC, crC, spC) => [...(pf ? [crC, drC] : [drC, crC]), cvCol && (spC || C("sp", ""))];
    // the LINE NUMBER selects the line without doing anything else (owner: every other cell acts on a click):
    // the row is marked, then Alt+I inserts below, Alt+R or Delete deletes it, Up / Down move the selection
    const noBtn = i => !post ? String(i + 1) : h("button", { class: "vno", "data-c": "no", type: "button",
      title: "Select line " + (i + 1) + ": then Alt+I inserts a line below, Alt+R or Delete deletes it", "aria-label": "Select line " + (i + 1),
      onmousedown: e => { e.preventDefault(); e.currentTarget.focus(); ui.cur = { i, c: "no" }; },
      onfocus: e => { const r = e.currentTarget.closest(".vb-r"); if (r) r.classList.add("sel"); },
      onblur: e => { const r = e.currentTarget.closest(".vb-r"); if (r) r.classList.remove("sel"); } }, String(i + 1));
    const lineRow = (l, i) => {
      const inn = l.dir === "IN";
      const amtI = h("input", { class: "amt", "data-c": "amt", inputmode: "decimal", disabled: !post, value: l.amt, "aria-label": (inn ? "Receipt" : "Payment") + " amount" });
      amtI.addEventListener("input", e => { l.amt = e.target.value; touch(); });
      amtI.addEventListener("mousedown", () => { if (!amtI.dataset.edit) startEdit(amtI, false); });   // a click means typing
      amtI.addEventListener("blur", () => stopEdit(amtI));
      // Pymt <-> Rcpt: the amount moves to the other column
      const flip = () => { l.dir = inn ? "OUT" : "IN"; touch(); ui.refocus = { i, c: "amt" }; render(); };
      const tyB = h("button", { class: "vtype " + (inn ? "in" : "out"), "data-c": "ty", disabled: !post, onclick: flip,
        title: (inn ? W.rcptL + ": money received. Tap for " + W.payL + "." : W.payL + ": money paid out. Tap for " + W.rcptL + "."),
        "aria-label": (inn ? W.rcptL : W.payL) + ", tap to change" }, wasWide ? (inn ? W.rcpt : W.pay) : (inn ? W.rcptS : W.payS));
      // the other amount column: empty; tapping it switches the line to that side
      // the other amount column stays empty and closed: only the switch (column 2) moves a line between the columns
      // MARK COLUMN (owner: "in any grid give a column to show indicators"; Settings > Marks "mkbook"): a mark at the row's left edge when another line of
      // the day has the same A/C head, side and amount (a possible double entry; allowed, just look again)
      const dupMark = k => { const a = ui.lines[k]; if (!a.ledger || !(Number(a.amt) > 0)) return null;
        const o = ui.lines.map((x, j) => j !== k && x.ledger === a.ledger && x.dir === a.dir && Number(x.amt) === Number(a.amt) ? j + 1 : 0).filter(Boolean);
        return o.length ? markEl(h, "mkbook", o.length + 1, "Same A/C head and amount as line " + o.join(", ") + " – entered twice?") : null; };
      const empty = h("span", { class: "vother", "aria-hidden": "true" });
      const drC = C("dr", inn ? amtI : empty), crC = C("cr", inn ? empty : amtI);
      let row;
      if (wasWide) {
        row = h("div", { class: "vb-r " + lay, "data-i": String(i) },
          C("no", dupMark(i), noBtn(i)), C("ty", tyB), C("pt", ptCell(l, i)), amts(drC, crC, cvCol && splitCell(l, i)), C("na", narInp(l)), C("bl", billBtn(l)), C("mn", rowMenu(i)));
      } else {
        // phone: narration and bill live in the … column (marks show they are there)
        // PHONE CARD (owner, 29/12/2026: "Vouchers phone look"): each line is a two-line card: No / Pymt-Rcpt chip /
        // Particulars / amount / …, and under the account its narration (tap = the narration sheet; "+ Narration" when empty) and 📎
        const narT = l.nar.trim();
        const narB = post || narT ? h("button", { class: "vnar" + (narT ? "" : " empty"), disabled: !post && !narT,
          onclick: () => { ui.menu = null; ui.narEdit = { i, text: l.nar }; render(); } }, narT || (post ? "+ Narration" : ""), l.up ? " …" : l.bill ? " 📎" : "") : null;
        row = h("div", { class: "vb-r " + lay + " vcard " + (inn ? "in" : "out"), "data-i": String(i) },
          C("no", dupMark(i), String(i + 1)), C("ty", tyB), C("pt", ptCell(l, i)), amts(drC, crC),
          C("mn", rowMenu(i)), narB && C("nr", narB));
      }
      row.classList.toggle("bad", lineBad(l));
      (refs.rows ||= [])[i] = row;
      return row;
    };
    // a fixed line of the book (b/d, other entries, c/d, total)
    const fixedRow = (cls, label, dr, cr) => h("div", { class: "vb-r fx " + lay + " " + cls },
      C("no", ""), C("ty", ""), C("pt", label), amts(C("dr", dr), C("cr", cr)), wasWide && [C("na", ""), C("bl", "")], C("mn", ""));

    // phone / tablet: narration in a small sheet opened from the line
    const narSheet = () => {
      const ne = ui.narEdit; if (!ne || !ui.lines[ne.i]) return null;
      const close = () => { ui.narEdit = null; render(); };
      const ta = h("textarea", { rows: 3, maxlength: 120, placeholder: "Narration", disabled: !post, oninput: e => { ne.text = e.target.value; } });
      ta.value = ne.text;
      setTimeout(() => { if (post) ta.focus(); }, 0);
      return h("div", { class: "modal", onclick: e => { if (e.target === e.currentTarget) close(); } },
        h("div", { class: "sheet" }, h("h2", {}, "Narration · line " + (ne.i + 1)),
          h("div", { class: "s", style: "margin-bottom:8px" }, nameOf(ui.lines[ne.i].ledger) || ""),
          ta, (() => { const chips = narChips(ui.lines[ne.i], () => ta.value, t => { ta.value = t; ne.text = t; chips.redraw(); });
            ta.addEventListener("input", () => chips.redraw(true)); return post ? chips : null; })(),
          h("div", { class: "row", style: "justify-content:flex-end;margin-top:12px" },
            h("button", { class: "btn sec", onclick: close }, post ? "Cancel" : "Close"),
            post && h("button", { class: "btn", onclick: () => { const l = ui.lines[ne.i]; if (l.nar !== ne.text) { l.nar = ne.text; ui.dirty = true; } close(); } }, "Done"))));
    };

    // ----- save -----
    // Close / Save & close (web/leave.js): back to the Dashboard step it came from, else the Dashboard; this book's screen
    // starts fresh next time
    const closeScreen = () => { delete state.ui.voucher; state.bookBack = null; state.page = "dashboard"; render(); };
    const closeAsk = async () => {
      if (post && ui.dirty) {
        const a = await askLeave({ text: "The " + bookWord + " of " + ui.date.split("-").reverse().join("/") + " has changes that are not saved.", canSave: canSave() });
        if (a === "stay") return;
        if (a === "save") return save(true);
      }
      closeScreen();
    };
    const save = async andClose => {
      if (!canSave()) return;
      ui.saving = true; ui.error = ""; refresh();
      const lines = real().map(l => ({ direction: l.dir, ledger_id: l.ledger, amount: num(l.amt), narration: l.nar.trim() || null, bill_path: l.bill || null,
        splits: commonCash && l.splits && l.splits.length ? l.splits : undefined, old_link: l.link || undefined }))
        .concat((ui.linked || []).map(l => ({ direction: l.direction, ledger_id: l.ledger_id, amount: Number(l.amount), narration: l.narration || null,
          bill_path: l.bill_path || null, splits: l.splits || undefined, old_link: l.old_link })));   // the imported loan / collection lines stay
      const { data, error } = await sb.rpc("save_voucher", { p_company: co.id, p_date: ui.date, p_header: headerId, p_mode: ui.mode, p_lines: lines, p_version: ui.ctx.version });
      ui.saving = false;
      if (error) { ui.error = niceError(error); render(); return; }
      applyCtx(ui, data);
      ui.narCache = {};                                      // the narrations just saved become suggestions
      let marked = 0;
      if (ui.standing && ui.standing.key === key && ui.standing.items.length && lines.length) {
        const r = await sb.rpc("standing_mark", { p_company: co.id, p_items: ui.standing.items, p_status: "POSTED" });
        if (r.error) ui.error = "Saved, but the standing entries were not marked posted: " + niceError(r.error); else marked = ui.standing.items.length;
      }
      ui.standing = null;
      if (state.ui.dash) Object.assign(state.ui.dash, { calKey: "", balKey: "", dueKey: "" });   // the calendar shows the new figures
      if (isWide() && ui.lines.length) {   // laptop: a blank line ready, so the keys go on after Ctrl+S
        ui.lines.push(newLine(lastDir(ui.lines))); ui.refocus = { i: ui.lines.length - 1, c: "pt" };
      }
      if (andClose === true && !ui.error) { closeScreen(); } else render();
      toast((lines.length ? bookWord + " saved" : bookWord + " entries deleted") + (marked ? " · " + marked + (marked === 1 ? " standing entry" : " standing entries") + " marked posted" : ""));
    };

    // ----- the page -----
    const s0 = sums();
    const seg = (on, label, fn) => h("button", { class: "seg wide-seg " + (on ? "on" : ""), onclick: fn }, label);
    const missingHead = ui.staticDone && ui.mode === "CASH" && !ui.cashId;
    const noBank = ui.staticDone && ui.mode === "BANK" && banks.length === 0;

    // opened from the Dashboard (calendar / day card / an entry): a clear way back to that step
    const back = state.bookBack && h("button", { class: "btn sec vb-back noprint", onclick: () => {
      if (ui.dirty && !confirm("The " + bookWord + " has changes that are not saved. Leave them and go back?")) return;
      if (ui.dirty) Object.assign(ui, { dirty: false, key: "" });
      state.bookBack = null; state.page = "dashboard"; render(); } }, "‹ Back to " + state.bookBack.label);
    const page = h("div", {},
      // laptop / tablet: Close · Save & close · Save in the TITLE LINE (owner: "uniform like Collections"); phone: under the lines
      h("div", { class: "row vb-hdrow" }, back || null, h("h2", {}, bookWord + " - " + co.code), h("span", { class: "grow" }), keysButton(h, ui, render, bookWord + " - keys", BOOK_KEYS),
        wasWide && (post ? footButtons(h, { canSave: canSave(), why, saving: ui.saving, refs, onSave: () => save(), onSaveClose: () => save(true), onClose: closeAsk,
          saveText: real().length === 0 && ui.ctx && ui.ctx.voucher_id ? "Delete this day's entries" : WORDS.save }) : h("button", { class: "btn sec", onclick: closeAsk }, WORDS.close))),
      ui.error && h("div", { class: "err" }, ui.error),
      h("div", { class: "card" },
        h("div", { class: "row" },
          h("button", { class: "btn sec sq", "aria-label": "Previous day", onclick: () => setDate(addDays(ui.date, -1)) }, "‹"),
          dateBox(h, { key: "vdate", value: ui.date, label: "Book date", onChange: setDate,
            onEnter: () => { if (ui.loading) return;   // a new day: it opens with the cursor on its blank line
              const b = ui.lines.findIndex(isBlank); focusCell(b >= 0 ? b : 0, "pt"); } }),   // the same day: on to the blank line
          h("button", { class: "btn sec sq", "aria-label": "Next day", onclick: () => setDate(addDays(ui.date, 1)) }, "›"),
          h("span", { class: "s grow", style: "font-size:14px" }, weekday(ui.date)),
        // SEPARATE SCREENS (owner: "Bank book will be separated"): no Cash / Bank switch; Bank Voucher has its bank choice
        ui.mode === "BANK" && h("div", { class: "row vb-books" },
          ui.mode === "BANK" && banks.length > 0 && (() => {
            return h("div", { class: "grow", style: "min-width:160px" }, env.picker.pickerField({ items: Object.assign(env.picker.ledgerItems(banks, null, ui.ledgers, true), { asOn: ui.date }), value: ui.bank, placeholder: "Bank account", title: "Choose the bank account",
              onPick: id => guard(() => { ui.bank = id; ui.refocus = { i: 0, c: "pt" }; render(); }) })); })())),   // then on to the first line
        outsideYear && h("div", { class: "err" }, yc.msg),
        !outsideYear && yc.y && yc.y.status !== "OPEN" && h("div", { class: "warn" }, "Financial year " + yc.y.label + " is being closed. Entries here are adjustments."),
        !outsideYear && ui.date > todayISO() && h("div", { class: "warn" }, "Post-dated entry (the date is in the future)."),
        commonCash && h("div", { class: "s cv-note" }, "Common company: every line is split to its branches (" + (cvCol ? "Split column: ⑂ n done, ⑂ Split to do; Enter opens it" : "⑂; Enter on the amount opens it") + ")."),
        commonCash && !branches.length && h("div", { class: "warn" }, "This Common company has no branches yet, so its book lines cannot be split."),
        missingHead && h("div", { class: "warn" }, "The Cash account is not set yet. Open Settings > Posting Accounts Assignment and choose it first."),
        noBank && h("div", { class: "warn" }, "No bank books yet. Choose the groups that hold your bank accounts in Settings > Cash / Bank book > Bank book groups."),
        ui.standing && ui.standing.key === key && ui.standing.items.length > 0 && h("div", { class: "warn" },
          ui.standing.items.length + (ui.standing.items.length === 1 ? " standing entry was" : " standing entries were") + " added at the end. Check the amounts and Save; they are then marked posted.")),

      !(missingHead || noBank) && (() => {
        const b0 = book(), ab = t => h("span", {}, t);
        return h("div", { class: "card vbook-card" },
          ui.loading || !ui.ctx ? "Loading..." : [
            h("div", { class: "vbook", onkeydown: onCellKey },
              h("div", { class: "vb-r hd " + lay }, C("no", "No"), C("ty", wasWide ? W.ty : W.tyS), C("pt", W.pt),
                amts(C("dr", wasWide ? W.dr : W.drS), C("cr", wasWide ? W.cr : W.crS), C("sp", h("span", { title: "Split to the branches: ⑂ n = done, ⑂ Split = still to do. Enter opens it." }, "Split"))), wasWide && [C("na", "Narration"), C("bl", "Bill")], C("mn", "")),
              fixedRow("bd", "Opening balance b/d", am(b0.oDr), am(b0.oCr)),
              (b0.other !== 0 || (ui.linked || []).length > 0) && fixedRow("ot", "Other entries (loans, collections)", am(b0.xDr), am(b0.xCr)),
              (ui.fromCommon || []).map(l => h("div", { class: "vb-r fx cm " + lay, title: "From the Common company's book (its branch split). Change it there." },
                C("no", "⑂"), C("ty", l.direction === "IN" ? (wasWide ? W.rcpt : W.rcptS) : (wasWide ? W.pay : W.payS)),
                C("pt", nameOf(l.ledger_id) + (wasWide ? "" : " · from Common")), amts(C("dr", l.direction === "IN" ? fig(Number(l.amount)) : ""), C("cr", l.direction === "IN" ? "" : fig(Number(l.amount)))),
                wasWide && [C("na", (l.narration || "") + " · from Common"), C("bl", "")], C("mn", ""))),
              // only the lines scroll; the heads above and the totals and Save below stay in sight
              (refs.lines = h("div", { class: "vb-lines" },
                ui.lines.map(lineRow),
                post && h("div", { class: "vb-add" }, h("button", { class: "btn sec", title: "Or press \u2193 on the last line", onclick: () => { const b = ui.lines.findIndex(isBlank); if (b >= 0) { ui.refocus = { i: b, c: "pt" }; render(); } else addBlankAt("pt"); } }, "+ Add line")))),
              fixedRow("tot", "Total", (refs.tDr = ab(fig(b0.tDr))), (refs.tCr = ab(fig(b0.tCr)))),
              fixedRow("cl", "Closing balance", (refs.cDr = ab(am(b0.cDr))), (refs.cCr = ab(am(b0.cCr))))),
            (refs.neg = h("div", { class: "warn", style: ui.mode === "CASH" && b0.close < 0 ? "" : "display:none" }, "Cash is below zero at the end of this day. Check the entries.")),
            post && !wasWide && h("div", { class: "row vb-foot", style: "margin-top:12px;justify-content:flex-end" },
              wasWide && h("span", { class: "vb-keys" }),
              footButtons(h, { canSave: canSave(), why, saving: ui.saving, refs, onSave: () => save(), onSaveClose: () => save(true), onClose: closeAsk,
                saveText: real().length === 0 && ui.ctx && ui.ctx.voucher_id ? "Delete this day's entries" : WORDS.save })),
            !post && !wasWide && h("div", { class: "row vb-foot", style: "margin-top:12px;justify-content:flex-end" }, h("button", { class: "btn sec", onclick: closeAsk }, WORDS.close))]);
      })(),
      narSheet(),
      splitSheet(),
    );
    // after the page is on the screen: size the lines box, then put the cursor back where the keys left it
    setTimeout(() => {
      if (fitHook) fitHook();
      if (ui.refocus && !document.querySelector(".modal")) { const rf = ui.refocus; ui.refocus = null; focusCell(rf.i, rf.c); }
    }, 0);
    return page;
  };
}
