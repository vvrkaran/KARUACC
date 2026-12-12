// TEST DESIGN: the voucher screen laid out like the old DOS "VOUCHER ENTRY" screen (one boxed table).
// It reads and saves the SAME vouchers as the normal Vouchers screen (voucher.js), which stays unchanged.
// Keys: Enter = next field, Insert = add line, F10 = save. Receipts = money in, Payments = money out.
export function makeVoucherDosPage(env) {
  const { h, sb, state, render, toast, niceError } = env;

  // ---------- small helpers ----------
  const pad = n => String(n).padStart(2, "0");
  const todayISO = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  const addDays = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  const dayShort = iso => new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short" });
  const fmt = n => (n < 0 ? "-" : "") + Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = v => { const x = Number(String(v || "").replace(/,/g, "")); return isFinite(x) && x > 0 ? Math.round(x * 100) / 100 : 0; };
  const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  const canPost = () => state.me && ["admin", "manager", "agent"].includes(state.me.role);
  const newLine = dir => ({ dir: dir || "OUT", ledger: "", amt: "", nar: "" });
  const narrow = () => window.innerWidth < 760;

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
      if (!ui.head) ui.head = ui.cashId || "";
      ui.staticDone = true;
      render();
    });
  }
  async function loadDay(ui, key) {
    ui.loading = true; ui.error = "";
    const { data, error } = await sb.rpc("voucher_context", { p_company: state.company.id, p_date: ui.date, p_header: ui.head });
    if (ui.key !== key) return;                       // user already moved on
    ui.loading = false;
    if (error) { ui.error = niceError(error); ui.ctx = null; ui.lines = []; render(); return; }
    applyCtx(ui, data);
    render();
  }
  function applyCtx(ui, ctx) {
    ui.ctx = ctx;
    ui.lines = (ctx.lines || []).map(l => ({ dir: l.direction, ledger: l.ledger_id, amt: Number(l.amount).toFixed(2), nar: l.narration || "" }));
    ui.cur = 0;
    ui.dirty = false;
  }

  // ---------- the page ----------
  return function voucherDosPage() {
    const ui = (state.ui.voucherDos ||= { date: todayISO(), head: "", lines: [], ctx: null, key: "", loading: false, error: "",
      ledgers: null, cashId: null, dirty: false, saving: false, cur: 0, focus: null, light: lsGet("vdos_light") === "1" });
    const co = state.company;
    loadStatic(ui);
    const post = canPost();
    const ledgers = ui.ledgers || [];
    const banks = ledgers.filter(l => l.kind === "Bank");
    const mode = ui.head && ui.head === ui.cashId ? "CASH" : "BANK";
    const nameOf = id => (ledgers.find(l => l.id === id) || {}).name || "";
    const key = [co.id, ui.date, ui.head].join("|");
    if (ui.staticDone && ui.head && ui.key !== key) { ui.key = key; loadDay(ui, key); }
    if (ui.cur >= ui.lines.length) ui.cur = Math.max(0, ui.lines.length - 1);

    // ----- numbers -----
    const sums = () => {
      let rec = 0, pay = 0;
      for (const l of ui.lines) { const a = num(l.amt); if (l.dir === "IN") rec += a; else pay += a; }
      const opening = ui.ctx ? Number(ui.ctx.opening) : 0, other = ui.ctx ? Number(ui.ctx.other) : 0;
      return { rec, pay, opening, other, inSide: opening + other + rec, close: opening + other + rec - pay };
    };
    const lineBad = l => (num(l.amt) > 0) !== !!l.ledger;
    const yc = env.years.check(co, ui.date);
    const outsideYear = !!yc.msg;
    const valid = () => !outsideYear && ui.lines.every(l => num(l.amt) > 0 && l.ledger);
    const canSave = () => post && !ui.loading && !ui.saving && !!ui.ctx && valid() && (ui.lines.length > 0 || !!ui.ctx.voucher_id) && ui.dirty;
    const saveLabel = () => ui.lines.length === 0 && ui.ctx && ui.ctx.voucher_id ? "Delete voucher" : "Save  [F10]";

    // ----- live updates without rebuilding the page (keeps typing safe) -----
    const refs = { rows: [] };
    const refresh = () => {
      const s = sums();
      refs.pay.textContent = fmt(s.pay);
      refs.inSide.textContent = fmt(s.inSide);
      refs.close.textContent = fmt(s.close);
      refs.close.classList.toggle("neg", s.close < 0);
      if (refs.save) { refs.save.disabled = !canSave(); refs.save.textContent = saveLabel(); }
      ui.lines.forEach((l, i) => { const r = refs.rows[i]; if (r) { r.classList.toggle("bad", lineBad(l)); r.classList.toggle("cur", i === ui.cur); } });
    };
    const touch = () => { ui.dirty = true; ui.error = ""; refresh(); };
    const guard = fn => { if (ui.dirty && !window.confirm("Discard the changes you have not saved?")) return; fn(); };
    const setDate = v => guard(() => { if (v) { ui.date = v; render(); } });
    const selectRow = i => {
      if (i === ui.cur && refs.nar.dataset.row === String(i)) return;
      ui.cur = i;
      const l = ui.lines[i];
      refs.nar.value = l ? l.nar : ""; refs.nar.disabled = !post || !l; refs.nar.dataset.row = String(i);
      refs.narNo.textContent = l ? "Line " + (i + 1) : "";
      refresh();
    };

    // ----- keyboard: Enter moves on like the DOS program -----
    const order = l => ["type", "head", l.dir === "IN" ? "rec" : "pay", "nar"];
    const focusField = (row, field) => {
      const el = field === "nar" ? refs.nar : document.querySelector(`.vd [data-row="${row}"][data-f="${field}"]`);
      if (el) { el.focus(); if (el.select && el.tagName === "INPUT") el.select(); }
    };
    const next = (row, field) => {
      const l = ui.lines[row]; if (!l) return;
      const o = order(l), k = o.indexOf(field === "pay" || field === "rec" ? o[2] : field);
      if (k < o.length - 1) { if (o[k + 1] === "nar") selectRow(row); focusField(row, o[k + 1]); return; }
      if (row < ui.lines.length - 1) { selectRow(row + 1); focusField(row + 1, "type"); return; }
      if (post && l.ledger && num(l.amt)) addLine(row + 1, l.dir);
      else if (refs.save && !refs.save.disabled) refs.save.focus();
    };
    const addLine = (at, dir) => { ui.lines.splice(at, 0, newLine(dir)); ui.cur = at; ui.dirty = true; ui.focus = { row: at, f: "type" }; render(); };
    const delLine = i => {
      const snap = ui.lines.map(x => ({ ...x }));
      ui.lines.splice(i, 1); ui.dirty = true;
      toast("Line " + (i + 1) + " deleted", () => { ui.lines = snap; ui.dirty = true; state.toast = null; render(); });
    };
    const onKey = (e, row, field) => {
      if (e.key === "Enter" && !e.ctrlKey && field !== "head") { e.preventDefault(); next(row, field); }
    };

    // ----- one table row -----
    const lineRow = (l, i) => {
      const pay = h("input", { class: "vd-amt", inputmode: "decimal", disabled: !post, value: l.dir === "OUT" ? l.amt : "", "data-row": i, "data-f": "pay", "aria-label": "Payment amount" });
      const rec = h("input", { class: "vd-amt", inputmode: "decimal", disabled: !post, value: l.dir === "IN" ? l.amt : "", "data-row": i, "data-f": "rec", "aria-label": "Receipt amount" });
      const typeBtn = h("button", { class: "vd-type", disabled: !post, "data-row": i, "data-f": "type", title: "Click, or press P / R, to change" }, "");
      const paintType = () => { typeBtn.textContent = narrow() ? (l.dir === "IN" ? "R" : "P") : (l.dir === "IN" ? "Rcpts" : "Pymts"); typeBtn.classList.toggle("in", l.dir === "IN"); };
      const setDir = d => {
        if (l.dir === d) return;
        l.dir = d; paintType();
        const a = l.amt; pay.value = d === "OUT" ? a : ""; rec.value = d === "IN" ? a : "";
        touch();
      };
      typeBtn.addEventListener("click", () => setDir(l.dir === "IN" ? "OUT" : "IN"));
      typeBtn.addEventListener("keydown", e => {
        const k = e.key.toLowerCase();
        if (k === "p") { e.preventDefault(); setDir("OUT"); } else if (k === "r") { e.preventDefault(); setDir("IN"); }
        else if (e.key === " ") { e.preventDefault(); setDir(l.dir === "IN" ? "OUT" : "IN"); }
        else onKey(e, i, "type");
      });
      pay.addEventListener("input", e => { l.amt = e.target.value; rec.value = ""; if (l.dir !== "OUT") { l.dir = "OUT"; paintType(); } touch(); });
      rec.addEventListener("input", e => { l.amt = e.target.value; pay.value = ""; if (l.dir !== "IN") { l.dir = "IN"; paintType(); } touch(); });
      pay.addEventListener("keydown", e => onKey(e, i, "pay"));
      rec.addEventListener("keydown", e => onKey(e, i, "rec"));
      paintType();
      const headBtn = env.picker.pickerField({ items: env.picker.ledgerItems(ledgers, ui.head), value: l.ledger, placeholder: "", title: "A/C Head - choose the account",
        disabled: !post, cls: "vd-pick", onPick: id => { l.ledger = id; touch(); if (id) setTimeout(() => focusField(i, l.dir === "IN" ? "rec" : "pay"), 0); } });
      headBtn.dataset.row = i; headBtn.dataset.f = "head";
      // Enter keeps a chosen account and moves on; typing a letter opens the list already searching for it
      headBtn.addEventListener("keydown", e => {
        if (e.key === "Enter" && l.ledger) { e.preventDefault(); next(i, "head"); }
        else if (e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.altKey && !e.metaKey && post) {
          e.preventDefault(); headBtn.click();
          const q = document.querySelector(".modal input"); if (q) { q.value = e.key; q.dispatchEvent(new Event("input")); }
        }
      });
      const tr = h("tr", { class: "vd-line" + (i === ui.cur ? " cur" : "") + (lineBad(l) ? " bad" : "") },
        h("td", { class: "vd-no" }, String(i + 1)), h("td", {}, typeBtn), h("td", {}, headBtn), h("td", {}, pay), h("td", {}, rec),
        h("td", { class: "vd-x" }, post && h("button", { class: "vd-del", title: "Delete this line", "aria-label": "Delete line " + (i + 1), onclick: () => delLine(i) }, "×")));
      tr.addEventListener("focusin", () => selectRow(i));
      tr.addEventListener("click", () => selectRow(i));
      refs.rows[i] = tr;
      return tr;
    };

    // ----- save -----
    const save = async () => {
      if (!canSave()) return;
      ui.saving = true; ui.error = ""; refresh();
      const lines = ui.lines.map(l => ({ direction: l.dir, ledger_id: l.ledger, amount: num(l.amt), narration: l.nar.trim() || null }));
      const { data, error } = await sb.rpc("save_voucher", { p_company: co.id, p_date: ui.date, p_header: ui.head, p_mode: mode, p_lines: lines, p_version: ui.ctx.version });
      ui.saving = false;
      if (error) { ui.error = niceError(error); render(); return; }
      applyCtx(ui, data);
      toast(lines.length ? "Voucher saved" : "Voucher deleted");
    };

    // ----- page-level keys (Insert, F10); removed again when the page is left -----
    if (env.vdKeys) document.removeEventListener("keydown", env.vdKeys);
    env.vdKeys = e => {
      if (state.page !== "vouchers_dos" || document.querySelector(".modal")) return;
      if (e.key === "F10") { e.preventDefault(); save(); }
      else if (e.key === "Insert" && post && ui.ctx) { e.preventDefault(); addLine(ui.lines.length ? ui.cur + 1 : 0, (ui.lines[ui.cur] || {}).dir); }
    };
    document.addEventListener("keydown", env.vdKeys);

    // ----- build -----
    const s0 = sums();
    const headItems = [ui.cashId && { id: ui.cashId, name: nameOf(ui.cashId) || "Cash", code: "", sub: "Cash book" },
      ...env.picker.ledgerItems(banks).map(b => ({ ...b, sub: "Bank book" }))].filter(Boolean);
    const noHeads = ui.staticDone && headItems.length === 0;
    const cl = ui.lines[ui.cur];
    refs.nar = h("input", { class: "vd-nar", maxlength: 120, placeholder: cl ? "" : "(no line)", value: cl ? cl.nar : "", disabled: !post || !cl, "data-row": String(ui.cur), "aria-label": "Narration" });
    refs.nar.addEventListener("input", e => { const l = ui.lines[ui.cur]; if (l) { l.nar = e.target.value; touch(); } });
    refs.nar.addEventListener("keydown", e => onKey(e, ui.cur, "nar"));
    refs.narNo = h("span", { class: "vd-narno" }, cl ? "Line " + (ui.cur + 1) : "");

    const blanks = Math.max(0, (narrow() ? 4 : 8) - ui.lines.length);
    const page = h("div", { class: "vd" + (ui.light ? " light" : "") },
      h("div", { class: "vd-bar noprint" },
        h("span", { class: "grow" }, "Vouchers - " + co.code + " · test design"),
        h("button", { class: "vd-btn", onclick: () => { ui.light = !ui.light; lsSet("vdos_light", ui.light ? "1" : "0"); render(); } }, ui.light ? "Classic colours" : "Light colours")),
      ui.error && h("div", { class: "err" }, ui.error),
      h("div", { class: "vd-box" },
        h("div", { class: "vd-title" }, h("span", {}, "VOUCHER ENTRY")),
        h("div", { class: "vd-top" },
          h("span", { class: "vd-lbl" }, "Date :"),
          h("input", { type: "date", class: "vd-date", value: ui.date, onchange: e => setDate(e.target.value) }),
          h("span", { class: "vd-day" },
            h("button", { class: "vd-arr", "aria-label": "Previous day", onclick: () => setDate(addDays(ui.date, -1)) }, "◀"),
            h("span", {}, dayShort(ui.date)),
            h("button", { class: "vd-arr", "aria-label": "Next day", onclick: () => setDate(addDays(ui.date, 1)) }, "▶")),
          h("span", { class: "vd-lbl" }, "Ledger Head :"),
          h("span", { class: "vd-headf" }, env.picker.pickerField({ items: headItems, value: ui.head, placeholder: "Choose Cash or a Bank", title: "Ledger Head - Cash or a Bank account", cls: "vd-pick",
            onPick: id => guard(() => { ui.head = id; render(); }) }))),
        outsideYear && h("div", { class: "err vd-msg" }, yc.msg),
        !outsideYear && yc.y && yc.y.status !== "OPEN" && h("div", { class: "warn vd-msg" }, "Financial year " + yc.y.label + " is being closed. Entries here are adjustments."),
        !outsideYear && ui.date > todayISO() && h("div", { class: "warn vd-msg" }, "Post-dated voucher (the date is in the future)."),
        noHeads && h("div", { class: "warn vd-msg" }, "Set the Cash account in Account heads, or add a Bank account in Ledger accounts, first."),

        h("div", { class: "vd-open" },
          h("span", {}, "Opening Balance"), h("b", {}, ui.ctx ? fmt(s0.opening) : "..."),
          h("span", {}, "Other Entries on that Date"), h("b", {}, ui.ctx ? fmt(s0.other) : "...")),

        h("table", { class: "vd-tbl" },
          h("colgroup", {}, h("col", { class: "c-no" }), h("col", { class: "c-type" }), h("col", {}), h("col", { class: "c-amt" }), h("col", { class: "c-amt" }), h("col", { class: "c-x" })),
          h("thead", {}, h("tr", {}, h("th", { class: "vd-no" }, "No"), h("th", {}, narrow() ? "T" : "Type"), h("th", {}, "A/C Head"),
            h("th", { class: "r" }, narrow() ? "Payments" : "Payments Rs."), h("th", { class: "r" }, narrow() ? "Receipts" : "Receipts Rs."), h("th", { class: "vd-x" }))),
          h("tbody", {},
            ui.loading || !ui.staticDone ? h("tr", {}, h("td", { colspan: 6, class: "vd-info" }, "Loading...")) : [
              ui.lines.map(lineRow),
              ui.lines.length === 0 && h("tr", {}, h("td", { colspan: 6, class: "vd-info" }, ui.head ? "No entries for this day." + (post ? " Press Insert or + Add line." : "") : "Choose the Ledger Head.")),
              Array.from({ length: blanks }, () => h("tr", { class: "vd-blank" }, h("td", { class: "vd-no" }), h("td", {}), h("td", {}), h("td", {}), h("td", {}), h("td", { class: "vd-x" })))]),
          h("tfoot", {},
            h("tr", {},
              h("td", { colspan: 3, rowspan: 2, class: "vd-narcell" },
                h("div", { class: "vd-narlbl" }, h("span", {}, "[Narration]"), refs.narNo), refs.nar),
              h("td", { class: "r" }, h("div", { class: "vd-sm" }, "Payments"), (refs.pay = h("b", {}, fmt(s0.pay)))),
              h("td", { class: "r" }, h("div", { class: "vd-sm" }, "Opening + Receipts"), (refs.inSide = h("b", {}, fmt(s0.inSide)))),
              h("td", { class: "vd-x" })),
            h("tr", {},
              h("td", { class: "r vd-sm" }, "Closing Balance"),
              h("td", { class: "r" }, (refs.close = h("b", { class: s0.close < 0 ? "neg" : "" }, fmt(s0.close)))),
              h("td", { class: "vd-x" })))),

        h("div", { class: "vd-keys noprint" },
          post && h("button", { class: "vd-btn", disabled: !ui.ctx || ui.loading, onclick: () => addLine(ui.lines.length, (ui.lines[ui.lines.length - 1] || {}).dir) }, "+ Add line  [Ins]"),
          h("span", { class: "grow vd-hint" }, post ? "Enter = next field · P / R = type · F10 = save" : "View only - you cannot change vouchers."),
          post && (refs.save = h("button", { class: "vd-btn vd-save", disabled: !canSave(), onclick: save }, saveLabel())))),
      mode === "CASH" && s0.close < 0 && ui.ctx && h("div", { class: "warn" }, "Cash is below zero at the end of this day. Check the entries."));

    if (ui.focus) { const f = ui.focus; ui.focus = null; setTimeout(() => focusField(f.row, f.f), 0); }
    return page;
  };
}
