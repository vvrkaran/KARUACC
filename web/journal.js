import { gate } from "./leave.js";
import { dcWords, nf } from "./display.js";
import { dateField } from "./datebox.js";
// Journal: an entry between any accounts (year-end closing of profit and loss, corrections). Admin and manager only.
export function makeJournalPage(env) {
  const { h, sb, state, render, toast, niceError, years } = env;
  const money = n => nf(Number(n || 0), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtD = d => (d ? d.split("-").reverse().join("/") : "");
  const num = v => { const n = parseFloat(String(v).replace(/,/g, "")); return isFinite(n) ? n : 0; };
  const todayISO = () => { const d = new Date(), p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

  function openEditor(ui, j) {
    const co = state.company;
    const lines = j ? j.journal_lines.slice().sort((a, b) => a.line_no - b.line_no).map(l => ({ dir: l.direction, ledger: l.ledger_id, amt: String(l.amount) }))
                    : [{ dir: "DR", ledger: "", amt: "" }, { dir: "CR", ledger: "", amt: "" }];
    const dflt = (years.currentYear(co.id) || {}).start_date;
    const date = dateField(h, { key: "jv-date", label: "Journal date", value: j ? j.jdate : (todayISO() >= (dflt || "") ? todayISO() : dflt) });
    const narr = h("input", { placeholder: "Narration (optional)", value: j ? (j.narration || "") : "" });
    const box = h("div", { class: "modal" }), close = () => box.remove();
    const body = h("div", { class: "sheet" });
    const msg = h("div"), tot = h("div", { class: "s", style: "margin:8px 0;font-size:15px" });
    const list = h("div");
    let saveBtn, saving = false;
    const upd = () => {
      let dr = 0, cr = 0;
      for (const l of lines) { if (l.dir === "DR") dr += num(l.amt); else cr += num(l.amt); }
      const diff = Math.round((dr - cr) * 100) / 100;
      tot.textContent = `${dcWords().dr} ${money(dr)} · ${dcWords().cr} ${money(cr)} · ` + (diff === 0 ? "balanced" : "difference " + money(Math.abs(diff)));
      tot.style.color = diff === 0 && dr > 0 ? "var(--good)" : "var(--warn)";
      // Save stays active and says why it cannot save (leave.js gate)
      if (saveBtn) gate(saveBtn, () => { const w = [], rows = [...list.children];
        const go = (i, sel) => () => { const x = rows[i] && rows[i].querySelector(sel); if (x) { x.focus(); if (x.select) x.select(); } };
        lines.forEach((l, i) => { if (!l.ledger) w.push({ t: "Line " + (i + 1) + ": choose the account", go: go(i, ".pickfld, button") });
          else if (!(num(l.amt) > 0)) w.push({ t: "Line " + (i + 1) + ": type the amount", go: go(i, "input[data-money]") }); });
        if (lines.length < 2) w.push({ t: "A journal needs at least two lines" });
        if (diff !== 0) w.push({ t: dcWords().dr + " and " + dcWords().cr + " differ by " + money(Math.abs(diff)) + ": they must be equal" });
        else if (!(dr > 0) && !w.length) w.push({ t: "Type the amounts first" });
        return w; }, { busy: saving });
    };
    const drawLines = () => {
      list.replaceChildren(...lines.map((l, i) => {
        const dir = h("select", { style: "width:78px", onchange: e => { l.dir = e.target.value; upd(); } }, h("option", { value: "DR" }, dcWords().dr), h("option", { value: "CR" }, dcWords().cr));
        dir.value = l.dir;
        const led = h("div", { class: "grow", style: "min-width:150px" }, env.picker.pickerField({ items: env.picker.ledgerItems(ui.ledgers), value: l.ledger, placeholder: "Account...", title: "Choose the account",
          onPick: id => { l.ledger = id; upd(); } }));
        const amt = h("input", { inputmode: "decimal", "data-money": "1", placeholder: "Amount", style: "width:120px", value: l.amt, oninput: e => { l.amt = e.target.value; upd(); } });
        return h("div", { class: "row", style: "margin-bottom:6px;flex-wrap:wrap" }, dir, led, amt,
          lines.length > 2 && h("button", { class: "btn sec sq", "aria-label": "Remove line", onclick: () => { lines.splice(i, 1); drawLines(); } }, "×"));
      }));
      upd();
    };
    saveBtn = h("button", { class: "btn", onclick: async () => {
      saving = true; saveBtn.disabled = true;
      const { error } = await sb.rpc("save_journal", { p_company: co.id, p_id: j ? j.id : null, p_date: date.value, p_narration: narr.value,
        p_lines: lines.map(l => ({ direction: l.dir, ledger_id: l.ledger, amount: num(l.amt) })), p_version: j ? j.version : 0 });
      saving = false;
      if (error) { msg.replaceChildren(h("div", { class: "err" }, niceError(error))); upd(); return; }
      close(); ui.rows = null; ui.started = false; toast("Journal saved"); render();
    } }, "Save journal");
    body.append(h("h2", {}, j ? "Journal " + j.jno : "New journal"),
      h("div", { class: "row", style: "flex-wrap:wrap" }, h("div", {}, h("label", {}, "Date"), date), h("div", { class: "grow" }, h("label", {}, "Narration"), narr)),
      h("div", { style: "height:10px" }), list,
      h("button", { class: "btn sec", style: "height:38px", onclick: () => { lines.push({ dir: "DR", ledger: "", amt: "" }); drawLines(); } }, "+ Add line"),
      tot, msg,
      h("div", { class: "row", style: "margin-top:12px;justify-content:flex-end;flex-wrap:wrap" },
        j && h("button", { class: "btn sec", style: "color:var(--bad)", onclick: async () => {
          if (!confirm("Delete this journal?")) return;
          const { error } = await sb.rpc("delete_journal", { p_id: j.id });
          if (error) { msg.replaceChildren(h("div", { class: "err" }, niceError(error))); return; }
          close(); ui.rows = null; ui.started = false; toast("Journal deleted"); render(); } }, "Delete"),
        h("button", { class: "btn sec", onclick: close }, "Cancel"), saveBtn));
    box.append(body);
    box.addEventListener("click", e => { if (e.target === box) close(); });
    document.body.append(box);
    drawLines();
  }

  return function journalPage() {
    const co = state.company;
    const ui = (state.ui.journal ||= { year: null, rows: null, ledgers: null, error: "" });
    const ys = years.yearsOf(co.id);
    if (!ui.year || !ys.some(y => y.id === ui.year)) ui.year = (years.currentYear(co.id) || {}).id || null;
    const yr = ys.find(y => y.id === ui.year);
    if (!ui.started) {
      ui.started = true;
      Promise.all([
        yr ? sb.from("journals").select("*, journal_lines(*)").eq("company_id", co.id).gte("jdate", yr.start_date).lte("jdate", yr.end_date).order("jdate", { ascending: false }) : Promise.resolve({ data: [] }),
        ui.ledgers ? Promise.resolve({ data: ui.ledgers }) : sb.from("ledger_accounts").select("id,name,code,nature,account_groups(name)").eq("active", true).order("name")]).then(([j, l]) => {
        const er = j.error || l.error; ui.error = er ? niceError(er) : "";
        ui.rows = j.data || []; ui.ledgers = l.data || []; render(); });
    }
    const total = j => j.journal_lines.filter(l => l.direction === "DR").reduce((a, l) => a + Number(l.amount), 0);
    const nameOf = id => ((ui.ledgers || []).find(x => x.id === id) || {}).name || "";
    return h("div", {}, h("h2", {}, "Journals - " + co.code),
      h("div", { class: "s pg-desc" }, "An entry between any accounts, for example the year-end entry that closes profit and loss into Capital. The " + dcWords().dr + " total must equal the " + dcWords().cr + " total."),
      h("div", { class: "card" }, h("div", { class: "row" },
        h("div", { class: "grow" }, ys.length === 0 ? "No financial year yet" : (() => {
          const s = h("select", { onchange: e => { ui.year = e.target.value; ui.rows = null; ui.started = false; render(); } }, ys.map(y => h("option", { value: y.id }, "Year " + y.label)));
          s.value = ui.year; return s; })()),
        h("button", { class: "btn", disabled: !ui.ledgers, onclick: () => openEditor(ui, null) }, "+ New journal"))),
      ui.error && h("div", { class: "err" }, ui.error),
      h("div", { class: "card" }, !ui.rows ? "Loading..." : ui.rows.length === 0 ? h("div", { class: "s" }, "No journals in this year.") :
        ui.rows.map(j => h("button", { class: "pick", onclick: () => openEditor(ui, j) },
          h("span", { class: "grow" }, h("span", { class: "t" }, "Journal " + j.jno + " · " + fmtD(j.jdate)),
            h("span", { class: "s", style: "display:block" }, (j.narration ? j.narration + " · " : "") + j.journal_lines.map(l => (l.direction === "DR" ? dcWords().dr + " " : dcWords().cr + " ") + nameOf(l.ledger_id)).join(", "))),
          h("span", { class: "code" }, money(total(j)))))));
  };
}
