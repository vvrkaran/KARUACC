// Financial years of a company: list, stages (Open -> Closing -> Finalized), add next year, opening balance transfer.
import { dateField } from "./datebox.js";
export function makeYears(env) {
  const { h, sb, state, toast, niceError, reload } = env;
  const fmtD = d => (d ? d.split("-").reverse().join("/") : "");
  const STATUS = { OPEN: "Open", CLOSING: "Closing", FINALIZED: "Finalized" };
  const pad = n => String(n).padStart(2, "0");
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const isoAdd = (iso, days, years) => {
    const [y, m, d] = iso.split("-").map(Number);
    const t = new Date(Date.UTC(y + (years || 0), m - 1, d + (days || 0)));
    return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
  };

  const yearsOf = id => state.years.filter(y => y.company_id === id).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const yearFor = (id, date) => state.years.find(y => y.company_id === id && date >= y.start_date && date <= y.end_date);
  const currentYear = id => yearFor(id, todayISO()) || yearsOf(id).slice(-1)[0] || null;
  const yearText = c => { const y = currentYear(c.id); return y ? "Year " + y.label + (y.status !== "OPEN" ? " (" + STATUS[y.status].toLowerCase() + ")" : "") : "No financial year yet"; };

  // can an entry be posted on this date? (same rules the database enforces)
  function check(co, date) {
    const y = yearFor(co.id, date);
    if (!y) return { msg: `No financial year of ${co.name} covers ${fmtD(date)}. Add the year under Companies > Financial years.` };
    if (y.status === "FINALIZED") return { y, msg: `Financial year ${y.label} is finalized - entries dated in it cannot be added or changed.` };
    if (y.status === "CLOSING" && !["admin", "manager"].includes(state.me.role)) return { y, msg: `Financial year ${y.label} is being closed - only the administrator or a manager can post into it.` };
    return { y };
  }

  async function openYears(c) {
    const parent = c.company_type === "BRANCH" ? state.companies.find(x => x.id === c.parent_id) : null;
    const can = ["admin", "manager"].includes(state.me.role) && !parent;
    const isAdmin = state.me.role === "admin";
    const box = h("div", { class: "modal" });
    const body = h("div", { class: "sheet" });
    box.append(body);
    const close = () => { box.remove(); };
    let msg = "", info = {}, busy = false;
    const startInp = dateField(h, { key: "fy-start", label: "Year begins", empty: true }), endInp = dateField(h, { key: "fy-end", label: "Year ends", empty: true });

    const act = async (fn, okText) => {
      if (busy) return;
      busy = true;
      const { error } = await fn();
      busy = false;
      if (error) { msg = niceError(error); draw(); return; }
      msg = ""; if (okText) toast(okText);
      await load();
    };
    const openingText = (y, prev) => {
      const st = info[y.id];
      if (!st) return "Checking opening balances...";
      const prov = prev.status === "FINALIZED" ? "" : " (provisional until " + prev.label + " is finalized)";
      if (st.state === "not_done") return `Opening balances from ${prev.label} have not been transferred yet.`;
      if (st.state === "current") return `Opening balances from ${prev.label} are up to date${prov}.`;
      if (st.state === "stale") return `Out of date: ${st.changes} balance(s) changed in ${prev.label} since the last transfer. Transfer again.`;
      return "";
    };

    function draw() {
      const ys = yearsOf(c.id);
      const last = ys[ys.length - 1];
      if (!startInp.value) startInp.value = last ? isoAdd(last.end_date, 1) : (c.begin_date || todayISO());
      if (!endInp.value) endInp.value = isoAdd(startInp.value, -1, 1);
      body.replaceChildren(...[
        h("h2", {}, "Financial years - " + c.name),
        parent && h("div", { class: "warn" }, "The years of a branch follow its common company (" + parent.name + "). Change them there."),
        !parent && h("div", { class: "s", style: "margin:-6px 0 10px;font-size:13px;color:var(--muted)" }, c.company_type === "COMMON" ? "Changes here apply to the common company and all its branches together." : "Open: normal work. Closing: the next year is in use and only the administrator or a manager can post into this year. Finalized: locked."),
        ys.length === 0 && h("div", { class: "s" }, "No financial year yet."),
        ys.map((y, i) => {
          const prev = ys[i - 1], next = ys[i + 1], st = info[y.id];
          const canTransfer = can && prev && y.status !== "FINALIZED" && prev.status !== "FINALIZED";
          return h("div", { class: "card", style: "margin:0 0 10px" },
            h("div", { class: "row" },
              h("div", { class: "grow" }, h("div", { class: "t", style: "font-weight:700" }, y.label), h("div", { class: "s" }, fmtD(y.start_date) + " to " + fmtD(y.end_date))),
              h("span", { class: "tag " + (y.status === "OPEN" ? "" : y.status === "CLOSING" ? "head" : "off") }, STATUS[y.status])),
            y.status === "CLOSING" && h("div", { class: "s" }, "Only the administrator and managers can post into this year."),
            y.status === "FINALIZED" && h("div", { class: "s" }, "Locked. Opening balances of the next year are frozen."),
            prev && h("div", { class: "s", style: st && st.state === "stale" ? "color:var(--warn)" : "" }, openingText(y, prev)),
            can && h("div", { class: "row", style: "margin-top:8px;flex-wrap:wrap" },
              canTransfer && h("button", { class: st && st.state === "current" ? "btn sec" : "btn", style: "height:38px",
                onclick: () => act(() => sb.rpc("transfer_opening", { p_new_year: y.id }), "Opening balances transferred") },
                st && st.state === "not_done" ? "Transfer opening balances" : "Transfer again"),
              y.status === "OPEN" && h("button", { class: "btn sec", style: "height:38px", disabled: !next, title: next ? "" : "Add the next year first",
                onclick: () => act(() => sb.rpc("set_year_status", { p_year: y.id, p_status: "CLOSING" }), "Closing started") }, "Start closing"),
              y.status === "CLOSING" && h("button", { class: "btn sec", style: "height:38px", onclick: () => act(() => sb.rpc("set_year_status", { p_year: y.id, p_status: "OPEN" })) }, "Back to Open"),
              y.status === "CLOSING" && isAdmin && h("button", { class: "btn", style: "height:38px", onclick: () => {
                if (confirm(`Finalize ${y.label}? Nobody can post or change entries in it afterwards, and the opening balances of the next year are frozen.`))
                  act(() => sb.rpc("set_year_status", { p_year: y.id, p_status: "FINALIZED" }), "Year finalized"); } }, "Finalize"),
              y.status === "FINALIZED" && isAdmin && h("button", { class: "btn sec", style: "height:38px", onclick: () => {
                if (confirm(`Reopen ${y.label} for adjustments?`)) act(() => sb.rpc("set_year_status", { p_year: y.id, p_status: "CLOSING" })); } }, "Reopen"),
              y.status === "OPEN" && h("button", { class: "btn sec", style: "height:38px;color:var(--bad)", onclick: () => {
                if (confirm(`Delete year ${y.label}? This works only when it has no entries.`)) act(() => sb.rpc("delete_financial_year", { p_year: y.id }), "Year deleted"); } }, "Delete")));
        }),
        can && h("div", { class: "card", style: "margin:0 0 10px" },
          h("div", { class: "t", style: "margin-bottom:6px" }, "Add a year"),
          h("div", { class: "row", style: "flex-wrap:wrap" }, h("div", { class: "grow" }, h("label", {}, "Begins"), startInp), h("div", { class: "grow" }, h("label", {}, "Ends"), endInp)),
          h("button", { class: "btn", style: "margin-top:10px", onclick: () => act(() => sb.rpc("add_financial_year", { p_company: c.id, p_start: startInp.value, p_end: endInp.value }), "Year added") }, "Add year")),
        msg && h("div", { class: "err" }, msg),
        h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { class: "btn sec", onclick: close }, "Close"))].flat(Infinity).filter(x => x != null && x !== false));
    }
    async function load() {
      await reload();
      const ys = yearsOf(c.id);
      draw();
      for (let i = 1; i < ys.length; i++) {
        const { data } = await sb.rpc("opening_state", { p_year: ys[i].id });
        info[ys[i].id] = data || { state: "na" };
      }
      draw();
    }
    box.addEventListener("click", e => { if (e.target === box) close(); });
    document.body.append(box);
    draw();
    load();
  }

  return { yearsOf, yearFor, currentYear, yearText, check, openYears, STATUS };
}
