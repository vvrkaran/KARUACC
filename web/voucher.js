// Voucher screen: one day's cash book or bank book for the company you are working in, laid out like a
// traditional cash / bank book. Dr = received into cash/bank, Cr = paid out.
// Laptop (1100px and wider): No / Particulars / Narration / Dr / Cr / Bill.
// Phone and tablet: No / Particulars / narration icon / Dr / Cr (the narration opens under the line; bill in the line menu).
// Each line may carry one bill (photo or PDF) kept in the private storage bucket "bills" as "<company id>/<file>".
export function makeVoucherPage(env) {
  const { h, sb, state, render, toast, niceError } = env;

  // ---------- small helpers ----------
  const pad = n => String(n).padStart(2, "0");
  const todayISO = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  const addDays = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  const weekday = iso => new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long" });
  const money = n => "₹" + Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: Math.abs(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
  const num = v => { const x = Number(String(v || "").replace(/,/g, "")); return isFinite(x) && x > 0 ? Math.round(x * 100) / 100 : 0; };
  const canPost = () => state.me && ["admin", "manager", "agent"].includes(state.me.role);
  const newLine = () => ({ dir: "IN", ledger: "", amt: "", nar: "", bill: "", showNar: false, up: false });
  const LAPTOP = 1100;

  let wasWide = window.innerWidth >= LAPTOP;
  window.addEventListener("resize", () => {
    const w = window.innerWidth >= LAPTOP;
    if (w !== wasWide) { wasWide = w; if (state.page === "vouchers") render(); }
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
    render();
  }
  function applyCtx(ui, ctx) {
    ui.ctx = ctx;
    ui.lines = (ctx.lines || []).map(l => ({ ...newLine(), dir: l.direction, ledger: l.ledger_id, amt: String(l.amount), nar: l.narration || "", bill: l.bill_path || "" }));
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
      toast("Bill attached. Save the voucher to keep it.");
    });
    document.body.append(inp); inp.click();
  }
  async function viewBill(path) {
    const w = window.open("", "_blank");               // opened at once, so the browser does not block it
    const { data, error } = await sb.storage.from("bills").createSignedUrl(path, 300);
    if (error || !data) { if (w) w.close(); toast("The bill could not be opened"); return; }
    if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
  }

  // ---------- the page ----------
  return function voucherPage() {
    const ui = (state.ui.voucher ||= { date: todayISO(), mode: "CASH", bank: "", lines: [], ctx: null, key: "", loading: false, error: "",
      ledgers: null, cashId: null, menu: null, dirty: false, saving: false });
    const co = state.company;
    loadStatic(ui);
    const refs = { sent: [] };
    const post = canPost();
    const banks = (ui.ledgers || []).filter(l => l.kind === "Bank");
    if (ui.mode === "BANK" && !ui.bank && banks.length) ui.bank = banks[0].id;
    const headerId = ui.mode === "CASH" ? ui.cashId : ui.bank;
    const nameOf = id => ((ui.ledgers || []).find(l => l.id === id) || {}).name || "";
    const hdrName = nameOf(headerId) || (ui.mode === "CASH" ? "Cash" : "Bank");
    const key = [co.id, ui.date, ui.mode, headerId].join("|");
    if (ui.staticDone && headerId && ui.key !== key) { ui.key = key; loadDay(ui, headerId, key); }

    // ----- numbers -----
    const sums = () => {
      let i = 0, o = 0;
      for (const l of ui.lines) { const a = num(l.amt); if (l.dir === "IN") i += a; else o += a; }
      const opening = ui.ctx ? Number(ui.ctx.opening) : 0, other = ui.ctx ? Number(ui.ctx.other) : 0;
      return { i, o, opening, other, close: opening + other + i - o };
    };
    const bal = n => money(n) + (n >= 0 ? " Dr" : " Cr");
    const sentence = l => {
      const a = num(l.amt), nm = nameOf(l.ledger);
      if (!a || !nm) return "";
      return l.dir === "IN" ? `${hdrName} Dr ${money(a)} · ${nm} Cr` : `${nm} Dr ${money(a)} · ${hdrName} Cr`;
    };
    const lineBad = l => (num(l.amt) > 0) !== !!l.ledger;     // amount without account, or account without amount
    const yc = env.years.check(co, ui.date);
    const outsideYear = !!yc.msg;
    const valid = () => !outsideYear && ui.lines.every(l => num(l.amt) > 0 && l.ledger);
    const canSave = () => post && !ui.loading && !ui.saving && !ui.lines.some(l => l.up) && !!ui.ctx && valid() && (ui.lines.length > 0 || !!ui.ctx.voucher_id) && (ui.dirty || false);

    // ----- updating numbers without rebuilding the page (keeps typing and clicks safe) -----
    const refresh = () => {
      const s = sums();
      if (refs.inTot) refs.inTot.textContent = money(s.i);
      if (refs.outTot) refs.outTot.textContent = money(s.o);
      if (refs.close) refs.close.textContent = bal(s.close);
      if (refs.neg) refs.neg.style.display = (ui.mode === "CASH" && s.close < 0) ? "" : "none";
      if (refs.save) { refs.save.disabled = !canSave(); refs.save.textContent = ui.lines.length === 0 && ui.ctx && ui.ctx.voucher_id ? "Delete voucher" : "Save voucher"; }
      ui.lines.forEach((l, i) => {
        if (refs.sent[i]) refs.sent[i].textContent = sentence(l);
        if (refs.rows && refs.rows[i]) {
          const r = refs.rows[i], has = num(l.amt) > 0;
          r.classList.toggle("bad", lineBad(l)); r.classList.toggle("in", has && l.dir === "IN"); r.classList.toggle("out", has && l.dir === "OUT");
        }
      });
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
          h("button", { onclick: () => { ui.menu = null; ui.lines.splice(i + 1, 0, newLine()); ui.dirty = true; render(); } }, "Add row below"),
          h("button", { onclick: () => attachBill(ui, ui.lines[i]) }, ui.lines[i].bill ? "Replace bill" : "Attach bill"),
          ui.lines[i].bill && h("button", { onclick: () => { ui.menu = null; viewBill(ui.lines[i].bill); render(); } }, "View bill"),
          ui.lines[i].bill && h("button", { onclick: () => { const l = ui.lines[i], old = l.bill; ui.menu = null; l.bill = ""; ui.dirty = true;
            toast("Bill removed", () => { l.bill = old; ui.dirty = true; state.toast = null; render(); }); } }, "Remove bill"),
          h("button", { class: "danger", onclick: () => {
            const snap = ui.lines.map(x => ({ ...x }));
            ui.menu = null; ui.lines.splice(i, 1); ui.dirty = true;
            toast("Line deleted", () => { ui.lines = snap; ui.dirty = true; state.toast = null; render(); });
          } }, "Delete"))]);

    // ----- one line -----
    const ledgerSel = l => env.picker.pickerField({ items: env.picker.ledgerItems(ui.ledgers, headerId), value: l.ledger, placeholder: "Particulars", title: "Particulars: choose the account",
      disabled: !post, onPick: id => { l.ledger = id; touch(); } });
    const narInp = l => h("input", { class: "nar", placeholder: "Narration", value: l.nar, disabled: !post, maxlength: 120, oninput: e => { l.nar = e.target.value; touch(); } });
    const billBtn = l => l.up ? h("span", { class: "s vbill" }, "Uploading...")
      : l.bill ? h("button", { class: "vbill has", title: "View the bill", onclick: () => viewBill(l.bill) }, "📎 View")
      : h("button", { class: "vbill", disabled: !post, title: "Attach a bill (photo or PDF)", onclick: () => attachBill(ui, l) }, "📎 Attach");

    const lineRow = (l, i) => {
      const sent = h("span", { class: "txt" }, sentence(l)); refs.sent[i] = sent;
      const drI = h("input", { class: "amt", inputmode: "decimal", disabled: !post, value: l.dir === "IN" ? l.amt : "", placeholder: wasWide ? "" : "Dr", "aria-label": "Dr amount" });
      const crI = h("input", { class: "amt", inputmode: "decimal", disabled: !post, value: l.dir === "OUT" ? l.amt : "", placeholder: wasWide ? "" : "Cr", "aria-label": "Cr amount" });
      let row;
      drI.addEventListener("input", e => { l.dir = "IN"; l.amt = e.target.value; crI.value = ""; touch(); });
      crI.addEventListener("input", e => { l.dir = "OUT"; l.amt = e.target.value; drI.value = ""; touch(); });
      if (wasWide) {
        row = h("div", { class: "vl wide" },
          h("span", { class: "no" }, String(i + 1)), ledgerSel(l), narInp(l), drI, crI, billBtn(l), rowMenu(i),
          h("div", { class: "sent" }, sent));
      } else {
        const narBtn = h("button", { class: "vnar" + (l.nar.trim() ? " has" : "") + (l.showNar ? " open" : ""), "aria-label": "Narration", title: l.nar || "Narration",
          onclick: () => { l.showNar = !l.showNar; render(); } }, "✎");
        row = h("div", { class: "vl narrow" },
          h("span", { class: "no" }, String(i + 1)), ledgerSel(l), narBtn, drI, crI, rowMenu(i),
          l.showNar && h("div", { class: "vfull" }, narInp(l)),
          h("div", { class: "sent" }, sent, l.up ? h("span", { class: "s" }, " · Uploading bill...") : l.bill && h("button", { class: "vbill has", onclick: () => viewBill(l.bill) }, "📎 Bill")));
      }
      const has = num(l.amt) > 0;
      row.classList.toggle("in", has && l.dir === "IN"); row.classList.toggle("out", has && l.dir === "OUT");
      row.classList.toggle("bad", lineBad(l));
      (refs.rows ||= [])[i] = row;
      return row;
    };

    // ----- save -----
    const save = async () => {
      if (!canSave()) return;
      ui.saving = true; ui.error = ""; refresh();
      const lines = ui.lines.map(l => ({ direction: l.dir, ledger_id: l.ledger, amount: num(l.amt), narration: l.nar.trim() || null, bill_path: l.bill || null }));
      const { data, error } = await sb.rpc("save_voucher", { p_company: co.id, p_date: ui.date, p_header: headerId, p_mode: ui.mode, p_lines: lines, p_version: ui.ctx.version });
      ui.saving = false;
      if (error) { ui.error = niceError(error); render(); return; }
      applyCtx(ui, data);
      toast(lines.length ? "Voucher saved" : "Voucher deleted");
    };

    // ----- the page -----
    const s0 = sums();
    const seg = (on, label, fn) => h("button", { class: "seg wide-seg " + (on ? "on" : ""), onclick: fn }, label);
    const missingHead = ui.staticDone && ui.mode === "CASH" && !ui.cashId;
    const noBank = ui.staticDone && ui.mode === "BANK" && banks.length === 0;

    const page = h("div", {},
      h("h2", {}, "Vouchers - " + co.code),
      ui.error && h("div", { class: "err" }, ui.error),
      h("div", { class: "card" },
        h("div", { class: "row" },
          h("button", { class: "btn sec sq", "aria-label": "Previous day", onclick: () => setDate(addDays(ui.date, -1)) }, "‹"),
          h("input", { type: "date", class: "dateinp", value: ui.date, onchange: e => setDate(e.target.value) }),
          h("button", { class: "btn sec sq", "aria-label": "Next day", onclick: () => setDate(addDays(ui.date, 1)) }, "›"),
          h("span", { class: "s grow", style: "font-size:14px" }, weekday(ui.date))),
        h("div", { class: "row", style: "margin-top:10px" },
          seg(ui.mode === "CASH", "Cash", () => guard(() => { ui.mode = "CASH"; render(); })),
          seg(ui.mode === "BANK", "Bank", () => guard(() => { ui.mode = "BANK"; render(); })),
          ui.mode === "BANK" && banks.length > 0 && (() => {
            return h("div", { class: "grow", style: "min-width:160px" }, env.picker.pickerField({ items: env.picker.ledgerItems(banks), value: ui.bank, placeholder: "Bank account", title: "Choose the bank account",
              onPick: id => guard(() => { ui.bank = id; render(); }) })); })()),
        outsideYear && h("div", { class: "err" }, yc.msg),
        !outsideYear && yc.y && yc.y.status !== "OPEN" && h("div", { class: "warn" }, "Financial year " + yc.y.label + " is being closed. Entries here are adjustments."),
        !outsideYear && ui.date > todayISO() && h("div", { class: "warn" }, "Post-dated voucher (the date is in the future)."),
        missingHead && h("div", { class: "warn" }, "The Cash account is not set yet. Open Account heads and choose it first."),
        noBank && h("div", { class: "warn" }, "No Bank accounts yet. In Ledger accounts, add an account with Voucher list = Bank.")),

      !(missingHead || noBank) && [
        h("div", { class: "card" },
          h("div", { class: "row", style: "justify-content:space-between" }, h("span", {}, "Opening balance"), h("b", {}, ui.ctx ? bal(s0.opening) : "...")),
          ui.ctx && s0.other !== 0 && h("div", { class: "row", style: "justify-content:space-between;margin-top:6px" },
            h("span", { class: "s" }, "Other entries on this date (loans, collections)"), h("span", { class: "s" }, bal(s0.other)))),

        h("div", { class: "card" },
          ui.loading ? "Loading..." : [
            wasWide ? h("div", { class: "vl wide vh" }, h("span", { class: "no" }, "No"), h("span", {}, "Particulars"), h("span", {}, "Narration"), h("span", { class: "r" }, "Dr"), h("span", { class: "r" }, "Cr"), h("span", {}, "Bill"), h("span", {}))
              : ui.lines.length > 0 && h("div", { class: "vl narrow vh" }, h("span", { class: "no" }, "No"), h("span", {}, "Particulars"), h("span", {}), h("span", { class: "r" }, "Dr"), h("span", { class: "r" }, "Cr"), h("span", {})),
            ui.lines.length === 0 && h("div", { class: "s", style: "padding:6px 0" }, "No entries for this day yet."),
            ui.lines.map(lineRow),
            post && h("button", { class: "btn sec", style: "margin-top:10px", onclick: () => { ui.lines.push(newLine()); ui.dirty = true; render(); } }, "+ Add line")]),

        h("div", { class: "card" },
          h("div", { class: "row", style: "justify-content:space-between" }, h("span", {}, "Total Dr (received)"), (refs.inTot = h("b", {}, money(s0.i)))),
          h("div", { class: "row", style: "justify-content:space-between;margin-top:6px" }, h("span", {}, "Total Cr (paid)"), (refs.outTot = h("b", {}, money(s0.o)))),
          h("div", { class: "row", style: "justify-content:space-between;margin-top:6px;font-size:18px" }, h("span", {}, "Closing balance"), (refs.close = h("b", {}, bal(s0.close)))),
          (refs.neg = h("div", { class: "warn", style: ui.mode === "CASH" && s0.close < 0 ? "" : "display:none" }, "Cash is below zero at the end of this day. Check the entries.")),
          post && h("div", { class: "row", style: "margin-top:12px;justify-content:flex-end" },
            (refs.save = h("button", { class: "btn", disabled: !canSave(), onclick: save }, ui.lines.length === 0 && ui.ctx && ui.ctx.voucher_id ? "Delete voucher" : "Save voucher"))),
          !post && h("div", { class: "s", style: "margin-top:8px" }, "You can view vouchers but not change them (view-only access)."))],
    );
    return page;
  };
}
