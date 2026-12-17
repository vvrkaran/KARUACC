// Ledger lines (migration 037, Work > Ledger lines): load ONE account's ledger for a period and, on the same screen, change
// the head (the line's account) and / or the narration of single Cash / Bank book lines. Used to tidy imported lines while
// reconciling (bank statement next to it). Save sends the changed lines, one call per book day (edit_voucher_lines ->
// save_voucher, so every Cash / Bank book rule applies: role, access, period lock, financial year). The rest of that day
// stays as it is. Journals, loans, collections and openings are shown read-only (change them on their own screens).
import { dcWords } from "./display.js";

export function makeLedgerEditPage(env) {
  const { h, sb, state, render, toast, niceError, picker, years } = env;

  const pad = n => String(n).padStart(2, "0");
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const r2 = x => Math.round(x * 100) / 100;
  const money = n => { const v = r2(n); return v === 0 ? "" : Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  const moneyZ = n => Math.abs(r2(n)).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtD = iso => (iso ? iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) : "");
  const phone = () => window.innerWidth / (window.appZoom || 1) < 760;
  const canEdit = () => state.me && ["admin", "manager", "agent"].includes(state.me.role);
  const keyOf = r => r.voucher_id + ":" + r.line_no;
  const bal = (v, w) => (r2(v) === 0 ? "0.00" : moneyZ(v) + " " + (v > 0 ? w.dr : w.cr));

  // what is changed on a line compared with the database (null = nothing)
  const changeOf = (ui, r) => {
    const e = ui.edits[keyOf(r)]; if (!e) return null;
    const c = {};
    if (e.head && e.head !== r.head_id) c.ledger_id = e.head;
    if (e.nar != null && e.nar !== (r.narration || "")) c.narration = e.nar;
    return Object.keys(c).length ? c : null;
  };
  const changed = ui => (ui.rows || []).filter(r => r.kind === "voucher" && changeOf(ui, r));

  function load(ui) {
    if (!ui.ledger) return;
    const k = [state.company.id, ui.ledger, ui.from, ui.to].join("|");
    if (ui.key === k) return;
    ui.key = k; ui.loading = true; ui.error = "";
    sb.rpc("ledger_edit_lines", { p_company: state.company.id, p_ledger: ui.ledger, p_from: ui.from, p_to: ui.to }).then(({ data, error }) => {
      if (ui.key !== k) return;
      ui.loading = false;
      if (error) { ui.error = niceError(error); ui.rows = null; }
      else { ui.rows = data.rows || []; ui.opening = Number(data.opening || 0); ui.edits = {}; }
      render();
    });
  }
  function loadLedgers(ui) {
    if (ui.ledgers || ui.ledgersStarted) return;
    ui.ledgersStarted = true;
    sb.from("ledger_accounts").select("id,name,code,nature,kind,account_groups(name)").eq("active", true).order("name")
      .then(({ data, error }) => { if (error) ui.error = niceError(error); ui.ledgers = data || []; render(); });
  }
  // leaving unsaved changes behind (another account / period) is asked first
  const okToLeave = ui => !changed(ui).length || confirm(changed(ui).length + " changed line(s) are not saved. Leave them?");

  async function save(ui) {
    const list = changed(ui);
    if (!list.length || ui.saving) return;
    ui.saving = true; ui.error = ""; render();
    const byV = new Map();
    for (const r of list) { if (!byV.has(r.voucher_id)) byV.set(r.voucher_id, { version: r.version, date: r.date, book: r.book, ch: [] });
      byV.get(r.voucher_id).ch.push({ line_no: r.line_no, ...changeOf(ui, r) }); }
    const errs = []; let ok = 0;
    for (const [id, v] of byV) {
      const { error } = await sb.rpc("edit_voucher_lines", { p_voucher: id, p_version: v.version, p_changes: v.ch });
      if (error) errs.push(fmtD(v.date) + " " + v.book + ": " + niceError(error)); else ok += v.ch.length;
    }
    ui.saving = false;
    // reload: saved lines show their new head / narration (a line moved to another account leaves this ledger)
    const keep = ui.edits; ui.key = ""; load(ui);
    if (errs.length) { ui.error = errs.join(" · "); ui.keepAfterLoad = keep; }
    if (ok) toast(ok + " line(s) saved");
    render();
  }

  // keys in the narration boxes: Up / Down / Enter move between lines, Esc puts the old text back
  function narKeys(e, ui, r) {
    const all = [...document.querySelectorAll(".le-nar")];
    const i = all.indexOf(e.target);
    if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); const n = all[i + 1]; if (n) { n.focus(); n.select(); } }
    else if (e.key === "ArrowUp") { e.preventDefault(); const n = all[i - 1]; if (n) { n.focus(); n.select(); } }
    else if (e.key === "Escape") { e.preventDefault(); e.target.value = r.narration || ""; e.target.dispatchEvent(new Event("input")); }
  }

  // opening the screen again: fresh lines and accounts, unless there are unsaved changes
  view.refresh = ui => { if (!changed(ui).length) Object.assign(ui, { key: "", ledgers: null, ledgersStarted: false }); };
  return view;

  function view() {
    const co = state.company;
    const ui = (state.ui.ledgeredit ||= { ledger: null, rows: null, edits: {}, q: "", key: "", error: "" });
    if (ui.coId !== co.id) Object.assign(ui, { coId: co.id, from: null, to: null, rows: null, edits: {}, key: "", error: "" });
    if (!ui.from) {
      const cy = years.currentYear(co.id), t = todayISO(), s = cy ? cy.start_date : t.slice(0, 4) + "-04-01", e = cy ? cy.end_date : t;
      ui.from = s; ui.to = t < s ? s : (t > e ? e : t);
    }
    loadLedgers(ui); load(ui);
    if (ui.keepAfterLoad && ui.rows && !ui.loading) {     // a day that failed to save keeps its typed changes
      const k = ui.keepAfterLoad; ui.keepAfterLoad = null;
      for (const r of ui.rows) if (r.kind === "voucher" && k[keyOf(r)]) ui.edits[keyOf(r)] = k[keyOf(r)];
    }
    const w = dcWords(), edit = canEdit();
    const items = picker.ledgerItems(ui.ledgers || []);

    const acc = picker.pickerField({ items, value: ui.ledger, placeholder: "Choose the account", title: "Account",
      onPick: id => { if (id === ui.ledger || !okToLeave(ui)) return; ui.ledger = id; ui.rows = null; ui.edits = {}; render(); } });
    const date = k => h("input", { type: "date", value: ui[k], "aria-label": k === "from" ? "From" : "To",
      onchange: e => { if (!e.target.value) return; if (!okToLeave(ui)) { e.target.value = ui[k]; return; } ui[k] = e.target.value; render(); } });
    const search = h("input", { type: "search", class: "le-q", placeholder: "Find in narration, head, amount", value: ui.q,
      oninput: e => { ui.q = e.target.value; clearTimeout(ui.qt); ui.qt = setTimeout(() => { render(); const s = document.querySelector(".le-q"); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } }, 250); } });
    const top = h("div", { class: "le-top" },
      h("h2", {}, "Ledger lines"),
      h("div", { class: "le-acc" }, acc),
      h("label", { class: "le-d" }, "From", date("from")), h("label", { class: "le-d" }, "To", date("to")),
      search);

    const foot = h("div", { class: "le-foot" });
    const paintFoot = () => {
      const n = changed(ui).length;
      foot.replaceChildren(...[
        h("span", { class: "grow s" }, ui.error ? h("span", { class: "err" }, ui.error)
          : n ? n + " line(s) changed, not saved yet. Ctrl+S saves." : phone() ? "" : "Change a line's Head or Narration, then Save. Only that line changes; journals, loans and collections are read-only here."),
        n > 0 && h("button", { class: "btn sec", disabled: !!ui.saving, onclick: () => { ui.edits = {}; render(); } }, "Undo changes"),
        h("button", { class: "btn", disabled: !n || !!ui.saving || !edit, onclick: () => save(ui) }, ui.saving ? "Saving…" : "Save " + (n || ""))].filter(Boolean));
    };
    paintFoot();
    const root = h("div", { class: "le", onkeydown: e => { if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S")) { e.preventDefault(); save(ui); } } }, top);

    if (!ui.ledger) { root.append(h("div", { class: "card s" }, "Choose an account to see its lines.")); root.append(foot); return root; }
    if (ui.loading && !ui.rows) { root.append(h("div", { class: "card s" }, "Loading…")); root.append(foot); return root; }
    if (!ui.rows) { root.append(foot); return root; }

    // running balance over ALL lines; the search only hides lines
    let run = ui.opening, tdr = 0, tcr = 0;
    const words = ui.q.toLowerCase().split(/\s+/).filter(Boolean);
    const lines = [];
    for (const r of ui.rows) {
      run = r2(run + Number(r.dr || 0) - Number(r.cr || 0)); tdr += Number(r.dr || 0); tcr += Number(r.cr || 0);
      const e = ui.edits[keyOf(r)] || {};
      const headName = r.kind === "voucher" && e.head ? ((ui.ledgers || []).find(l => l.id === e.head) || {}).name : r.head;
      const t = [r.narration, e.nar, headName, r.book, money(r.dr), money(r.cr), fmtD(r.date)].join(" ").toLowerCase();
      if (words.length && !words.every(x => t.includes(x))) continue;
      lines.push({ r, run });
    }

    const lineEl = ({ r, run }) => {
      const vo = r.kind === "voucher", k = vo ? keyOf(r) : null, e = vo ? (ui.edits[k] ||= {}) : {};
      const mark = el => el.classList.toggle("chg", !!changeOf(ui, r));
      let rowEl;
      const head = vo && edit
        ? picker.pickerField({ items: picker.ledgerItems(ui.ledgers || [], null), value: e.head || r.head_id, title: "Head for: " + (e.nar ?? r.narration ?? money(r.dr || r.cr)),
            onPick: id => { if (!id) return; e.head = id; mark(rowEl); paintFoot(); } })
        : h("span", { class: "le-ro" }, r.head || "");
      const nar = vo && edit
        ? h("input", { class: "le-nar", value: e.nar ?? r.narration ?? "", "aria-label": "Narration",
            oninput: ev => { e.nar = ev.target.value; mark(rowEl); paintFoot(); }, onkeydown: ev => narKeys(ev, ui, r) })
        : h("span", { class: "le-ro" }, r.narration || "");
      const book = vo ? (r.vtype + " · " + r.book) : r.book;
      if (phone()) {
        rowEl = h("div", { class: "le-card" + (vo ? "" : " ro") },
          h("div", { class: "row" }, h("b", {}, fmtD(r.date)), h("span", { class: "s grow" }, book),
            h("b", { class: "am " + (Number(r.dr) ? "dr" : "cr") }, Number(r.dr) ? w.dr + " " + moneyZ(r.dr) : w.cr + " " + moneyZ(r.cr))),
          h("div", { class: "le-pk" }, head), nar, h("div", { class: "s" }, "Bal " + bal(run, w)));
      } else {
        rowEl = h("tr", { class: vo ? "" : "ro" }, h("td", { class: "nw" }, fmtD(r.date)), h("td", { class: "le-bk" }, book), h("td", { class: "le-hd" }, head),
          h("td", { class: "am dr" }, money(r.dr)), h("td", { class: "am cr" }, money(r.cr)), h("td", { class: "am nw s" }, bal(run, w)), h("td", { class: "le-nc" }, nar));
      }
      mark(rowEl);
      return rowEl;
    };
    const L = ui.ledgers && (ui.ledgers.find(l => l.id === ui.ledger) || {}).name;
    const sum = h("div", { class: "le-sum s" }, (L || "") + " · Opening " + bal(ui.opening, w) + " · " + w.dr + " " + moneyZ(tdr) + " · " + w.cr + " " + moneyZ(tcr) +
      " · Closing " + bal(ui.opening + tdr - tcr, w) + (words.length ? " · showing " + lines.length + " of " + ui.rows.length + " lines" : " · " + ui.rows.length + " lines"));
    const list = phone() ? h("div", { class: "le-list" }, lines.map(lineEl))
      : h("div", { class: "le-list card" }, h("table", { class: "bi-tbl le-tbl" },
          h("thead", {}, h("tr", {}, h("th", {}, "Date"), h("th", {}, "Book"), h("th", {}, "Head"), h("th", { class: "am" }, w.dr), h("th", { class: "am" }, w.cr), h("th", { class: "am" }, "Balance"), h("th", {}, "Narration"))),
          h("tbody", {}, lines.map(lineEl))));
    root.append(sum, lines.length ? list : h("div", { class: "card s" }, ui.rows.length ? "No line matches the search." : "No entries in this period."), foot);
    return root;
  }
}
