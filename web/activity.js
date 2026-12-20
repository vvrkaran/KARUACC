// ACTIVITY LOG (owner: "Is there any way to see the logs (Loans / Collections / Cash book): who accessed, who updated?
// It is required to show. Similarly Master screens too."; migration 070). Settings > Activity log, administrator and
// manager (a manager sees the companies they may open and the workspace-wide masters; rpt_activity decides).
// From - To (with the quick periods), Person, What (entries / masters / sign-ins and screens / one area), Company, a search;
// one row per action: When · Person · Did · Area · Item · Details (a change shows "field: old → new"; a saved day its
// summary). Newest first, at most 5,000 rows per period.
import { periodQuick } from "./datebox.js";
import { nf } from "./display.js";

export function makeActivityPage(env) {
  const { h, sb, state, render, niceError } = env;
  const pad = n => String(n).padStart(2, "0");
  const iso = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const today = () => iso(new Date());
  const phone = () => window.innerWidth / (window.appZoom || 1) < 761;
  const ENTRY = ["Loans", "Collections", "Cash book", "Bank book", "Journals"];
  const ACCESS = ["Sign-in", "Screen", "Import"];
  const DID = { add: "Added", change: "Changed", delete: "Deleted", signin: "Signed in", open: "Opened", import: "Imported" };
  const when = t => { const d = new Date(t); return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear() + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()); };
  const FIELD = { group_id: "group", line_id: "line", party_id: "customer", ledger_id: "account", header_ledger_id: "book", bank_id: "bank",
    chart_line_id: "chart line", company_id: "company", loan_amount: "loan amount", n_dues: "dues", every_days: "every (days)",
    loan_date: "loan date", first_due: "first due", mediator_name: "mediator", mediator_amount: "mediator amount", login_name: "user name" };
  const fieldName = k => FIELD[k] || k.replace(/_id$/, "").replace(/_/g, " ");
  const val = v => v == null || v === "" ? "–" : typeof v === "object" ? JSON.stringify(v) : String(v) === "true" ? "yes" : String(v) === "false" ? "no" : String(v);
  const money = n => nf(Number(n) || 0);

  // the details column: a change = "field: old → new"; a saved day = its summary
  function details(r) {
    const d = r.detail; if (!d || typeof d !== "object") return "";
    if (d.more != null && !r.ref) return "";
    if (r.area === "Cash book" || r.area === "Bank book") return (d.entries ?? 0) + " entries · In " + money(d.in) + " · Out " + money(d.out);
    if (r.area === "Collections") return (d.receipts ?? 0) + " receipts · " + money(d.total);
    if (r.area === "Journals") return (d.lines ?? 0) + " lines · " + money(d.total);
    return Object.entries(d).filter(([k]) => k !== "saved").map(([k, x]) => Array.isArray(x) ? fieldName(k) + ": " + val(x[0]) + " → " + val(x[1]) : fieldName(k) + ": " + val(x)).join(" · ");
  }

  async function load(ui) {
    const key = ui.from + "|" + ui.to, n = (ui.n = (ui.n || 0) + 1);
    ui.key = key; ui.loading = true; ui.error = "";
    const { data, error } = await sb.rpc("rpt_activity", { p_from: ui.from, p_to: ui.to });
    if (ui.n !== n) return;
    ui.loading = false; ui.error = error ? niceError(error) : ""; ui.rows = error ? [] : (data || []); render();
  }

  function page() {
    const ui = (state.ui.activity ||= (() => { const t = new Date(); const f = new Date(t.getFullYear(), t.getMonth(), t.getDate() - 6);
      return { from: iso(f), to: today(), who: "", what: "", co: "", q: "" }; })());
    if (ui.key !== ui.from + "|" + ui.to) load(ui);
    const rows = ui.rows || [];
    const people = [...new Map(rows.map(r => [r.user_id || "", r.person])).entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])));
    const areas = [...new Set(rows.map(r => r.area))].sort();
    const cos = [...new Map(rows.filter(r => r.company_id).map(r => [r.company_id, r.company])).entries()];
    const q = ui.q.trim().toLowerCase();
    const okWhat = r => !ui.what || (ui.what === "@entries" ? ENTRY.includes(r.area) : ui.what === "@access" ? ACCESS.includes(r.area)
      : ui.what === "@masters" ? !ENTRY.includes(r.area) && !ACCESS.includes(r.area) : r.area === ui.what);
    const list = rows.filter(r => (!ui.who || (r.user_id || "") === ui.who) && okWhat(r) && (!ui.co || r.company_id === ui.co) &&
      (!q || [r.person, r.title, r.area, r.company, details(r)].some(x => String(x || "").toLowerCase().includes(q))));
    const set = (k, v) => { ui[k] = v; render(); };
    const dateIn = (k) => h("input", { type: "date", class: "dateinp", value: ui[k], onchange: e => { if (!e.target.value) return; ui[k] = e.target.value;
      if (ui.from > ui.to) { if (k === "from") ui.to = ui.from; else ui.from = ui.to; } render(); } });
    const sel = (v, opts, on) => { const s = h("select", { class: "mini", onchange: e => on(e.target.value) }, opts.map(([id, t]) => h("option", { value: id }, t))); s.value = v; return s; };
    const lab = (t, el) => h("div", { class: "act-f" }, h("label", {}, t), el);
    const tbl = h("table", { class: "act-t" },
      h("thead", {}, h("tr", {}, ["When", "Person", "Did", "Area", "Item", "Details", phone() ? null : "Company"].filter(x => x != null).map(t => h("th", {}, t)))),
      h("tbody", {}, list.map(r => h("tr", { class: "k-" + r.kind },
        h("td", { class: "act-when" }, when(r.at)), h("td", {}, r.person),
        h("td", {}, h("span", { class: "act-did " + r.kind }, DID[r.kind] || r.kind)), h("td", {}, r.area),
        h("td", { class: "act-item" }, r.title || ""), h("td", { class: "act-det" }, details(r)),
        phone() ? null : h("td", { class: "s" }, r.company || "")))));
    return h("div", { class: "act-page" },
      h("div", { class: "row act-top" }, h("h2", {}, "Activity log"),
        h("span", { class: "s" }, ui.loading ? "Loading…" : list.length + (list.length === 1 ? " action" : " actions") + (rows.length >= 5000 ? " (the newest 5,000: choose a shorter period)" : ""))),
      h("div", { class: "card act-ctl row" },
        lab("From", dateIn("from")), lab("To", dateIn("to")),
        h("div", { class: "pq-w" }, periodQuick(h, ui.from, ui.to, (f, t) => { ui.from = f; ui.to = t; render(); })),
        lab("Person", sel(ui.who, [["", "Everyone"], ...people], v => set("who", v))),
        lab("What", sel(ui.what, [["", "Everything"], ["@entries", "Entries (loans, collections, books)"], ["@masters", "Masters and settings"],
          ["@access", "Sign-ins and screens"], ...areas.map(a => [a, a])], v => set("what", v))),
        cos.length > 1 ? lab("Company", sel(ui.co, [["", "All companies"], ...cos], v => set("co", v))) : null,
        lab("Search", h("input", { type: "search", class: "act-q", placeholder: "Name, customer, account…", value: ui.q, "data-k": "act-q",
          oninput: e => { ui.q = e.target.value; clearTimeout(ui.t); ui.t = setTimeout(render, 250); } }))),
      ui.error ? h("div", { class: "err" }, ui.error) : null,
      !ui.loading && !list.length && !ui.error ? h("div", { class: "card s" }, rows.length ? "Nothing matches these choices." : "No activity in this period.") : null,
      list.length ? h("div", { class: "card act-wrap" }, tbl) : null,
      h("div", { class: "s pg-desc" }, "Who did what: entries, masters and settings changed, sign-ins and screens opened (the same screen at most once in 10 minutes). Changes show old → new. Kept by the database; nobody can change it."));
  }
  page.refresh = () => { const ui = state.ui.activity; if (ui && !ui.loading) ui.key = ""; };
  return page;
}
