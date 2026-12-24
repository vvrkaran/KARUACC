import { textHas } from "./popup.js";   // search ignoring spaces / dots
import { dcWords, nf } from "./display.js";
import { grid, coCtx } from "./grid.js";
import { acctFigs } from "./loancounts.js";   // Entries / Closing balance per account (migration 108)
// Opening balances of any financial year of a company, whatever its status (admin / manager).
// First year: the figures typed. Later years: previous year's closing, with any correction shown as an adjustment.
// Used by the "Opening balances" page and by the Ledger accounts form (one account at a time).
export function makeOpening(env) {
  const { h, sb, state, render, toast, niceError, picker } = env;
  const money = n => nf(Math.abs(Number(n || 0)), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = v => { const n = parseFloat(String(v).replace(/,/g, "")); return isFinite(n) ? n : 0; };
  const canEnter = () => !!state.me && ["admin", "manager"].includes(state.me.role);
  const fmtD = d => (d ? d.split("-").reverse().join("/") : "");

  // { year:{id,label,start_date,status}|null, rows:[{ledger_id,amount}] }
  async function load(co, yearId) {
    const { data, error } = await sb.rpc("opening_info", { p_company: co.id, p_year: yearId });
    if (error) throw error;
    return data;
  }
  const yearsOf = co => state.years.filter(y => y.company_id === co.id).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const pickYear = co => { const t = new Date(), p = n => String(n).padStart(2, "0"), today = `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
    const ys = yearsOf(co); return ys.find(y => today >= y.start_date && today <= y.end_date) || ys[ys.length - 1] || null; };
  const sideText = n => money(n) + (Number(n) > 0 ? " " + dcWords().dr : Number(n) < 0 ? " " + dcWords().cr : "");
  const plus = n => (Number(n) > 0 ? "+" : "-") + money(n);

  // side + amount control used by the page and by the ledger form
  function amountControl(signed) {
    const side = h("select", { style: "width:90px" }, h("option", { value: "DR" }, dcWords().dr), h("option", { value: "CR" }, dcWords().cr));
    side.value = signed < 0 ? "CR" : "DR";
    const amt = h("input", { inputmode: "decimal", "data-money": "1", placeholder: "Amount", value: signed ? String(Math.abs(signed)) : "", style: "text-align:right" });
    return { side, amt, el: h("div", { class: "row" }, side, h("div", { class: "grow" }, amt)), value: () => { const a = num(amt.value); return Math.round((side.value === "CR" ? -a : a) * 100) / 100; } };
  }

  // modal: add or change one account's opening balance
  function openLine(ctx, ledgerId) {
    const co = state.company, ui = ctx;
    const cur = ledgerId ? ui.info.rows.find(r => r.ledger_id === ledgerId) : null;
    const later = !ui.info.first;
    let led = ledgerId || "";
    const ctl = amountControl(cur ? Number(cur.opening) : 0);
    // ENTER / ESC (owner: "Opening balances: Enter key / Esc key check; if Enter, then Esc should be back to the list"): the
    // amount box has the cursor; Enter = Save, Esc = Cancel; closing puts the cursor back on the list's line
    const msg = h("div"), box = h("div", { class: "modal" }), close = () => { box.remove();
      setTimeout(() => { const g = document.querySelector('[data-k="grid-opening"]'); if (g) g.focus({ preventScroll: true }); }, 0); };
    const pickBtn = ledgerId ? h("div", { class: "t", style: "padding:6px 0" }, (ui.ledgers.find(l => l.id === ledgerId) || {}).name)
      : picker.pickerField({ items: picker.ledgerItems(ui.ledgers), value: "", placeholder: "Choose the account...", title: "Choose the account", onPick: id => { led = id; } });
    const doSave = async next => {
      if (!led) { msg.replaceChildren(h("div", { class: "err" }, "Choose the account.")); return; }
      const v = ctl.value();
      if (!v && !cur) { msg.replaceChildren(h("div", { class: "err" }, "Enter the amount.")); return; }
      const { error } = await sb.rpc("set_opening_line", { p_company: co.id, p_year: ui.info.year.id, p_ledger: led, p_amount: v });
      if (error) { msg.replaceChildren(h("div", { class: "err" }, niceError(error))); return; }
      close(); ui.loaded = false; toast(v ? "Opening balance saved" : "Opening balance removed");
      await ui.reload(); if (next) openLine(ctx, null); else render();
    };
    box.append(h("div", { class: "sheet" }, h("h2", {}, cur ? "Opening balance" : "Add opening balance"),
      h("label", {}, "Account"), pickBtn, h("label", {}, "Opening balance (" + dcWords().dr + " for assets, " + dcWords().cr + " for liabilities and capital)"), ctl.el,
      later && cur && h("div", { class: "s", style: "margin-top:6px" }, "Previous year (" + ui.info.prev_label + ") closed at " + (Number(cur.carried) ? sideText(cur.carried) : "nil") + ". Only the difference is stored here; the previous year is not changed.",
        Number(cur.adj) ? h("button", { class: "btn sec", style: "height:34px;margin-top:6px", onclick: () => { ctl.side.value = Number(cur.carried) < 0 ? "CR" : "DR"; ctl.amt.value = Number(cur.carried) ? String(Math.abs(Number(cur.carried))) : ""; } }, "Use the previous year's closing") : null),
      msg,
      h("div", { class: "row", style: "margin-top:14px;justify-content:flex-end;flex-wrap:wrap" },
        cur && h("button", { class: "btn sec", style: "color:var(--bad)", onclick: async () => {
          const { error } = await sb.rpc("set_opening_line", { p_company: co.id, p_year: ui.info.year.id, p_ledger: led, p_amount: 0 });
          if (error) { msg.replaceChildren(h("div", { class: "err" }, niceError(error))); return; }
          close(); await ui.reload(); toast("Opening balance removed"); render(); } }, later ? "Set to nil" : "Remove"),
        h("button", { class: "btn sec", onclick: close }, "Cancel"),
        !cur && h("button", { class: "btn sec", onclick: () => doSave(true) }, "Save and add next"),
        h("button", { class: "btn", onclick: () => doSave(false) }, "Save"))));
    box.addEventListener("click", e => { if (e.target === box) close(); });
    box.addEventListener("keydown", e => {
      if (e.key === "Escape") { if (document.querySelector(".mpick")) return; e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === "Enter" && e.target === ctl.amt) { e.preventDefault(); e.stopPropagation(); doSave(false); } });
    document.body.append(box);
    setTimeout(() => { if (ledgerId) { ctl.amt.focus(); ctl.amt.select(); } else { const b = box.querySelector("button, input, select"); if (b) b.focus(); } }, 0);
  }

  function page() {
    const co = state.company;
    const ui = (state.ui.opening ||= { info: null, ledgers: null, error: "", started: false, year: null });
    if (ui.coId !== co.id) { Object.assign(ui, { coId: co.id, info: null, error: "", started: false, year: null }); }
    const ys = yearsOf(co);
    if (!ui.year || !ys.some(y => y.id === ui.year)) ui.year = (pickYear(co) || {}).id || null;
    ui.reload = async () => {
      if (!ui.year) { ui.info = { year: null, rows: [] }; render(); return; }
      const want = ui.year;
      try { const d = await load(co, want); if (ui.year === want) { ui.info = d; ui.error = ""; } } catch (e) { ui.error = niceError(e); }
      render();
    };
    if (!ui.started) {
      ui.started = true;
      Promise.all([ui.reload(), ui.ledgers ? 0 : sb.from("ledger_accounts").select("id,name,code,nature,account_groups(name)").eq("active", true).order("name").then(({ data }) => { ui.ledgers = data || []; render(); })]);
    }
    const info = ui.info, later = !!(info && info.year && !info.first);
    const nameOf = id => ui.ledgers && ui.ledgers.find(l => l.id === id);
    const rows = info ? info.rows.slice().sort((a, b) => ((nameOf(a.ledger_id) || {}).name || "").localeCompare((nameOf(b.ledger_id) || {}).name || "")) : [];
    const dr = rows.filter(r => Number(r.opening) > 0).reduce((a, r) => a + Number(r.opening), 0), cr = rows.filter(r => Number(r.opening) < 0).reduce((a, r) => a - Number(r.opening), 0);
    const diff = Math.round((dr - cr) * 100) / 100;
    const adjusted = rows.filter(r => Number(r.adj) !== 0 && later);
    const can = canEnter() && !!(info && info.year);
    ui.q ||= "";
    const shown = rows.filter(r => { const l = nameOf(r.ledger_id) || {}; return textHas(l.name + " " + (l.code || ""), ui.q); });
    const yearSel = ys.length === 0 ? null : (() => {
      const s = h("select", { onchange: e => { ui.year = e.target.value; ui.info = null; ui.q = ""; ui.reload(); render(); } },
        ys.map(y => h("option", { value: y.id }, "Year " + y.label + (y.status === "OPEN" ? "" : y.status === "CLOSING" ? " (closing)" : " (finalized)"))));
      s.value = ui.year; return s; })();
    // THE STANDARD GRID ON LAPTOP / TABLET (owner, showing this screen: "use the same table format"): accounts under their
    // groups, Dr / Cr columns, a later year also its previous closing and the change; Enter / a second click = change it
    if (window.innerWidth / (window.appZoom || 1) >= 761) {
      const t0 = new Date(), p2 = n => String(n).padStart(2, "0"), today = t0.getFullYear() + "-" + p2(t0.getMonth() + 1) + "-" + p2(t0.getDate());
      const yr = ys.find(y => y.id === ui.year), asOn = yr && today > yr.end_date ? yr.end_date : yr && today < yr.start_date ? yr.start_date : today;
      const FM = acctFigs(sb, co, asOn, render), fig = id => (FM && FM.get(id)) || { entries: 0, closing: 0 };
      const W = dcWords(), gname = r => { const l = nameOf(r.ledger_id) || {}; return (l.account_groups && l.account_groups.name) || l.nature || "Other"; };
      const lines = rows.map(r => { const l = nameOf(r.ledger_id) || { name: "(account)" }, a = Number(r.opening);
        return { id: r.ledger_id, name: l.name, code: l.code || "", grp: gname(r), dr: a > 0 ? a : 0, cr: a < 0 ? -a : 0, carried: Number(r.carried || 0), adj: later ? Number(r.adj || 0) : 0, en: fig(r.ledger_id).entries, cl: Number(fig(r.ledger_id).closing) }; })
        .sort((a, b) => a.grp.localeCompare(b.grp) || a.name.localeCompare(b.name));
      const sum = (rs, k) => rs.reduce((t, r) => t + (r[k] || 0), 0);
      const amt = k => r => (r[k] ? money(r[k]) : "");
      const cols = [
        { t: "A/C head", k: "nm", v: r => r.tot ? r.name : [r.name, r.adj ? h("span", { class: "tag warnt", style: "margin-left:8px" }, "Adjusted") : null], txt: r => r.name + " " + r.code, drill: r => !r.tot && can ? () => openLine(ui, r.id) : null, dt: "change the balance" },
        { t: W.dr, k: "dr", num: true, v: amt("dr"), val: r => r.dr },
        { t: W.cr, k: "cr", num: true, v: amt("cr"), val: r => r.cr },
        // LIKE THE OTHER REPORTS (owner: "add Entries / Closing balance"): entries of the year up to the date and the closing
        // balance on it (today, or the year's last day for an earlier year), the same figures as the A/C head pop-ups
        { t: "Entries", k: "en", num: true, v: r => r.tot ? (FM ? String(r.en || 0) : "") : !FM ? "…" : r.en ? String(r.en) : "–", val: r => r.en },
        { t: "Closing " + fmtD(asOn), k: "cl", num: true, v: r => r.tot ? "" : !FM ? "…" : r.cl ? sideText(r.cl) : "–", val: r => r.cl },
        ...(later ? [
          { t: info.prev_label + " closing", k: "pc", num: true, v: r => r.tot ? "" : r.carried ? sideText(r.carried) : "nil", val: r => r.carried },
          { t: "Changed by", k: "ch", num: true, v: r => (r.adj ? plus(r.adj) : ""), val: r => r.adj, cls: r => (r.adj ? "note-bad" : null) }] : [])];
      if (yearSel) yearSel.style.cssText = "width:auto;min-width:150px;flex:none";
      const bar = h("div", { class: "card noprint rp-ctl gd-fb" }, h("div", { class: "row lr-ctl", style: "flex-wrap:nowrap" },
        h("b", { class: "op-title" }, "Opening balances · " + co.code), yearSel || h("span", {}, "No financial year yet"),
        info && info.year && h("span", { class: "s" }, W.dr + " " + money(dr) + " · " + W.cr + " " + money(cr) + " · "),
        info && info.year && (diff === 0 ? h("span", { class: "s", style: "color:var(--good)" }, rows.length ? "Balanced" : "Nothing entered yet")
          : h("span", { class: "s", style: "color:var(--warn)" }, "Difference " + money(diff) + (diff > 0 ? " (" + W.dr + " more)" : " (" + W.cr + " more)") + ": shown on its own line in the Balance Sheet")),
        h("span", { class: "grow" }), can && h("button", { class: "btn mini", disabled: !ui.ledgers, onclick: () => openLine(ui, null) }, "+ Add account")));
      return h("div", { class: "gd-page" },
        bar, ui.error && h("div", { class: "err" }, ui.error),
        !info ? h("div", { class: "card" }, "Loading...") : !info.year ? h("div", { class: "warn" }, "This company has no financial year yet. Add one under Companies > Financial years.") : [
          info.year.status === "FINALIZED" && h("div", { class: "warn" }, "Year " + info.year.label + " is finalized. You can still correct its opening balances, but its reports will change."),
          !canEnter() && h("div", { class: "warn" }, "Only the administrator or a manager can change opening balances."),
          later && adjusted.length > 0 && h("div", { class: "warn" }, adjusted.length + " account" + (adjusted.length > 1 ? "s differ" : " differs") + " from the closing balance of " + info.prev_label + " (Changed by). The previous year itself is unchanged."),
          !rows.length ? h("div", { class: "card s" }, "No opening balances entered." + (can ? " Use + Add account." : ""))
            : grid(h, (ui.gst ||= { c: 0 }), { key: "opening", ctx: coCtx(state.company), title: "Opening balances · Year " + info.year.label, cols, rows: lines, rowKey: r => r.id, freeze: 1,
                group: r => r.grp, groupText: (g, rs) => g + " · " + rs.length,
                sub: (rs, g) => ({ tot: true, name: g + " total", dr: sum(rs, "dr"), cr: sum(rs, "cr"), adj: sum(rs, "adj"), en: sum(rs, "en") }),
                total: rs => ({ tot: true, name: "Total · " + rs.length + " accounts", dr: sum(rs, "dr"), cr: sum(rs, "cr"), adj: sum(rs, "adj"), en: sum(rs, "en") }),
                onRow: r => { if (!r.tot && can) openLine(ui, r.id); }, rowDt: can ? "change the balance" : "",
                help: "↑ ↓ move · type letters to find an account · Enter or a second click = change its opening balance" + (can ? "" : " (administrator / manager only)") }),
          h("div", { class: "s lr-note" }, "Balances on the first day of a financial year. The first year is typed in. Every later year starts from the previous year's closing balances; if you change a figure here, only the difference is stored and the previous year stays as it is. Each company, and each branch, has its own. Enter or a second click on an account changes it.")]);
    }
    return h("div", {}, h("h2", {}, "Opening balances - " + co.code),
      h("div", { class: "s pg-desc" },
        "Balances on the first day of a financial year. The first year is typed in. Every later year starts from the previous year's closing balances; if you change a figure here, only the difference is stored and the previous year stays as it is. Each company, and each branch, has its own."),
      h("div", { class: "card" }, h("div", { class: "row" }, h("div", { class: "grow" }, yearSel || "No financial year yet"),
        can && h("button", { class: "btn", disabled: !ui.ledgers, onclick: () => openLine(ui, null) }, "+ Add account"))),
      ui.error && h("div", { class: "err" }, ui.error),
      !info ? h("div", { class: "card" }, "Loading...") : !info.year ? h("div", { class: "warn" }, "This company has no financial year yet. Add one under Companies > Financial years.") : [
        info.year.status === "FINALIZED" && h("div", { class: "warn" }, "Year " + info.year.label + " is finalized. You can still correct its opening balances, but its reports will change."),
        info.year.status === "CLOSING" && h("div", { class: "s", style: "margin:4px 2px" }, "Year " + info.year.label + " is being closed."),
        !canEnter() && h("div", { class: "warn" }, "Only the administrator or a manager can change opening balances."),
        later && adjusted.length > 0 && h("div", { class: "warn" }, adjusted.length + " account" + (adjusted.length > 1 ? "s differ" : " differs") + " from the closing balance of " + info.prev_label + " (marked Adjusted below). The previous year itself is unchanged."),
        later && adjusted.length === 0 && h("div", { class: "s", style: "margin:4px 2px" }, "Same as the closing balances of " + info.prev_label + "."),
        h("div", { class: "card" }, h("div", { class: "t" }, dcWords().dr + " " + money(dr) + " · " + dcWords().cr + " " + money(cr)),
          diff === 0 ? h("div", { class: "s", style: "color:var(--good)" }, rows.length ? "Balanced" : "Nothing entered yet")
            : h("div", { class: "s", style: "color:var(--warn)" }, "Difference " + money(diff) + (diff > 0 ? " (debit is more)" : " (credit is more)") + ". The Balance Sheet shows any difference on its own line.")),
        rows.length > 8 && h("div", { class: "card" }, h("input", { placeholder: "Search the list", value: ui.q, oninput: e => { ui.q = e.target.value; const p = e.target.selectionStart; render(); const i = document.querySelector('input[placeholder="Search the list"]'); if (i) { i.focus(); i.setSelectionRange(p, p); } } })),
        h("div", { class: "card" }, shown.length === 0 ? h("div", { class: "s" }, rows.length ? "No match." : "No opening balances entered.") :
          shown.map(r => { const l = nameOf(r.ledger_id) || { name: "(account)" }; const a = Number(r.opening), adj = Number(r.adj);
            return h("button", { class: "pick" + (later && adj ? " adjd" : ""), disabled: !can, onclick: () => openLine(ui, r.ledger_id) },
              h("span", { class: "grow" }, h("span", { class: "t" }, l.name, later && adj ? h("span", { class: "tag warnt", style: "margin-left:8px" }, "Adjusted") : null),
                h("span", { class: "s", style: "display:block" }, ((l.account_groups && l.account_groups.name) || l.nature || "") + (later && adj ? " · " + info.prev_label + " closed at " + (Number(r.carried) ? sideText(r.carried) : "nil") + ", changed by " + plus(adj) : ""))),
              h("span", { class: "code" }, a ? sideText(a) : "nil")); }))]);
  }

  // used by the Ledger accounts form: this account's opening balance in the company's current financial year
  async function forLedger(ledgerId) {
    const co = state.company;
    if (!co || !canEnter()) return null;
    const y = pickYear(co);
    if (!y) return null;
    try {
      const info = await load(co, y.id);
      const r = ledgerId ? info.rows.find(x => x.ledger_id === ledgerId) : null;
      return { year: info.year, first: info.first, prevLabel: info.prev_label, amount: r ? Number(r.opening) : 0, carried: r ? Number(r.carried) : 0 };
    } catch (e) { return null; }
  }
  const setOne = (yearId, ledgerId, amount) => sb.rpc("set_opening_line", { p_company: state.company.id, p_year: yearId, p_ledger: ledgerId, p_amount: amount });

  return { page, forLedger, setOne, amountControl, canEnter };
}
