// ACTIVITY LOG (owner: "Is there any way to see the logs (Loans / Collections / Cash book): who accessed, who updated?
// It is required to show. Similarly Master screens too."; migration 070). Settings > Activity log, administrator and
// manager (a manager sees the companies they may open and the workspace-wide masters; rpt_activity decides).
// From - To (with the quick periods), Person, What (entries / masters / sign-ins and screens / one area), Company, a search;
// one row per action: When · Person · Did · Area · Item · Details (a change shows "field: old → new"; a saved day its
// summary). Newest first, at most 5,000 rows per period.
// DOWNLOAD AND CLEAR (owner: "to save space, we can download & purge the log"; migration 071): "⬇ Download" saves the list on
// screen (with its filters) as a CSV for Excel; the ADMINISTRATOR has "Clear old records": only records older than 12 months,
// the whole workspace; step 1 downloads them (rpt_activity_before), step 2 type CLEAR (purge_activity); the clearing itself
// is a row in the log. TWO KINDS (owner, migration 080): money entries (loans, collections, Cash / Bank book, journals) are
// NEVER cleared (purge leaves them and a trigger refuses deleting them); only the activity records go.
import { periodQuick, dateBox } from "./datebox.js";
import { nf, nfAcc, nfLoan, paidInOk } from "./display.js";

export function makeActivityPage(env) {
  const { h, sb, state, render, niceError, toast } = env;
  const pad = n => String(n).padStart(2, "0");
  const iso = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const today = () => iso(new Date());
  const phone = () => window.innerWidth / (window.appZoom || 1) < 761;
  const ENTRY = ["Loans", "Collections", "Collection lines", "Cash book", "Bank book", "Journals"];
  const ACCESS = ["Sign-in", "Screen", "Import"];
  const DID = { add: "Added", change: "Changed", delete: "Deleted", signin: "Signed in", open: "Opened", import: "Imported", purge: "Cleared" };
  const when = t => { const d = new Date(t); return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear() + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()); };
  const FIELD = { group_id: "group", line_id: "line", party_id: "customer", ledger_id: "account", header_ledger_id: "book", bank_id: "bank",
    chart_line_id: "chart line", company_id: "company", loan_amount: "loan amount", n_dues: "dues", every_days: "every (days)",
    loan_date: "loan date", first_due: "first due", mediator_name: "mediator", mediator_amount: "mediator amount", login_name: "user name" };
  const fieldName = k => FIELD[k] || k.replace(/_id$/, "").replace(/_/g, " ");
  const val = v => v == null || v === "" ? "–" : typeof v === "object" ? JSON.stringify(v) : String(v) === "true" ? "yes" : String(v) === "false" ? "no" : String(v);
  const money = n => nfLoan(Number(n) || 0);      // loans / collections: whole rupees with "Accounts only"
  const acc = n => nfAcc(Number(n) || 0);          // Cash / Bank book and journals: account money, .00 with "Accounts only"

  // the details column: a change = "field: old → new"; a saved day = its summary
  function details(r) {
    const d = r.detail; if (!d || typeof d !== "object") return "";
    if (d.more != null && !r.ref) return "";
    if (r.area === "Cash book" || r.area === "Bank book") return (d.entries ?? 0) + " entries · In " + acc(d.in) + " · Out " + acc(d.out);
    if (r.area === "Collections") return (d.receipts ?? 0) + " receipts · " + money(d.total);
    // one collection line (migration 077): amount / paid in / narration, a change as old → new (the date is in the Item)
    if (r.area === "Collection lines") return Object.entries(d).filter(([k]) => k !== "date" && paidInOk(k)).map(([k, x]) => {
      const f = v => k === "amount" ? money(v) : val(v); return Array.isArray(x) ? k + ": " + f(x[0]) + " → " + f(x[1]) : k + " " + f(x); }).join(" · ");
    if (r.kind === "purge") return nf(d.records || 0, { count: true }) + (d.records === 1 ? " record" : " records") + " removed";
    if (r.area === "Journals") return (d.lines ?? 0) + " lines · " + acc(d.total);
    return Object.entries(d).filter(([k]) => k !== "saved").map(([k, x]) => Array.isArray(x) ? fieldName(k) + ": " + val(x[0]) + " → " + val(x[1]) : fieldName(k) + ": " + val(x)).join(" · ");
  }

  // CSV for Excel (a BOM so Excel reads ₹ / Tamil correctly)
  const csvCell = v => { const t = String(v ?? ""); return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  function downloadCsv(rows, name) {
    const head = ["When", "Person", "Did", "Area", "Item", "Details", "Company"];
    const lines = [head, ...rows.map(r => [when(r.at), r.person, DID[r.kind] || r.kind, r.area, r.title || "", details(r), r.company || ""])]
      .map(a => a.map(csvCell).join(","));
    const url = URL.createObjectURL(new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  const dmy = s => s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4);
  // the latest "before" date allowed: 12 months back from today (the database checks it too)
  const purgeLimit = () => { const t = new Date(); return iso(new Date(t.getFullYear(), t.getMonth() - 12, t.getDate())); };

  async function purgeDownload(ui) {
    const p = ui.purge; p.busy = true; p.err = ""; render();
    const { data, error } = await sb.rpc("rpt_activity_before", { p_before: p.before });
    p.busy = false;
    if (error) { p.err = niceError(error); render(); return; }
    p.n = (data || []).length; p.got = p.before;
    if (p.n) downloadCsv(data, "activity-log-before-" + p.before + ".csv");
    render();
  }
  async function purgeRun(ui) {
    const p = ui.purge; p.busy = true; p.err = ""; render();
    const { data, error } = await sb.rpc("purge_activity", { p_before: p.got, p_confirm: p.confirm });
    p.busy = false;
    if (error) { p.err = niceError(error); render(); return; }
    ui.purge = null; ui.key = "";
    if (toast) toast((data || 0) + " old records cleared"); render();
  }
  function purgeCard(ui) {
    const p = ui.purge, lim = purgeLimit();
    const ready = p.got === p.before && p.n > 0;
    return h("div", { class: "card act-purge" },
      h("div", { class: "row" }, h("b", {}, "Clear old records"),
        h("span", { class: "s" }, "Only ACTIVITY records (sign-ins, screens opened, imports, masters and settings) older than 12 months, for the whole workspace. Money entries (loans, collections, Cash / Bank book, journals) are never cleared. Download them first; the clearing itself stays in the log."),
        h("button", { class: "btn sec mini act-x", onclick: () => { ui.purge = null; render(); } }, "Cancel")),
      h("div", { class: "row" },
        h("label", { class: "s" }, "Records before"),
        dateBox(h, { key: "act-before", value: p.before, label: "Records before", onChange: v => {
          p.before = v > lim ? lim : v; p.got = null; p.n = null; p.confirm = ""; render(); } }),
        h("button", { class: "btn sec", disabled: p.busy, onclick: () => purgeDownload(ui) }, "1. ⬇ Download them"),
        p.got === p.before && p.n === 0 ? h("span", { class: "s" }, "Nothing before " + dmy(p.before) + ".") : null,
        p.got === p.before && p.n > 0 ? h("span", { class: "ok" }, nf(p.n, { count: true }) + " records downloaded") : null),
      ready ? h("div", { class: "row" },
        h("label", { class: "s" }, "2. Type CLEAR"),
        h("input", { class: "act-clr", value: p.confirm || "", "data-k": "act-clr", oninput: e => { const ok = c => (c || "").trim().toUpperCase() === "CLEAR", was = ok(p.confirm); p.confirm = e.target.value; if (was !== ok(p.confirm)) render(); } }),
        h("button", { class: "btn danger-btn", disabled: p.busy || (p.confirm || "").trim().toUpperCase() !== "CLEAR", onclick: () => purgeRun(ui) },
          "Clear " + nf(p.n, { count: true }) + " records before " + dmy(p.before))) : null,
      p.err ? h("div", { class: "err" }, p.err) : null);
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
    const dateIn = (k) => dateBox(h, { key: "act-" + k, value: ui[k], label: k === "from" ? "From" : "To", onChange: v => { ui[k] = v;
      if (ui.from > ui.to) { if (k === "from") ui.to = ui.from; else ui.from = ui.to; } render(); } });
    const sel = (v, opts, on) => { const s = h("select", { class: "mini", onchange: e => on(e.target.value) }, opts.map(([id, t]) => h("option", { value: id }, t))); s.value = v; return s; };
    const lab = (t, el) => h("div", { class: "act-f" }, h("label", {}, t), el);
    // PHONE: CARDS (owner, 30/12/2026, phone review step 3: "full data grid ... replace with small grid with cards"): one small
    // card per action (who · did · when on top, the item and details under it), 50 at a time ("Show more")
    ui.phN ||= 50;
    const tbl = phone() ? h("div", { class: "act-cards" }, list.slice(0, ui.phN).map(r => h("div", { class: "act-c k-" + r.kind },
        h("div", { class: "act-c1" }, h("b", {}, r.person), h("span", { class: "act-did " + r.kind }, DID[r.kind] || r.kind), h("span", { class: "grow" }), h("span", { class: "s" }, when(r.at))),
        h("div", { class: "act-c2" }, h("span", { class: "s" }, r.area + (r.company ? " · " + r.company : "") + " · "), r.title || ""),
        details(r) ? h("div", { class: "s act-c2" }, details(r)) : null)),
      list.length > ui.phN ? h("button", { class: "btn sec act-more", onclick: () => { ui.phN += 100; render(); } }, "Show more (" + (list.length - ui.phN) + " left)") : null)
    : h("table", { class: "act-t" },
      h("thead", {}, h("tr", {}, ["When", "Person", "Did", "Area", "Item", "Details", phone() ? null : "Company"].filter(x => x != null).map(t => h("th", {}, t)))),
      h("tbody", {}, list.map(r => h("tr", { class: "k-" + r.kind },
        h("td", { class: "act-when" }, when(r.at)), h("td", {}, r.person),
        h("td", {}, h("span", { class: "act-did " + r.kind }, DID[r.kind] || r.kind)), h("td", {}, r.area),
        h("td", { class: "act-item" }, r.title || ""), h("td", { class: "act-det" }, details(r)),
        phone() ? null : h("td", { class: "s" }, r.company || "")))));
    return h("div", { class: "act-page" },
      h("div", { class: "row act-top" }, h("h2", {}, "Activity log"),
        h("span", { class: "s" }, ui.loading ? "Loading…" : list.length + (list.length === 1 ? " action" : " actions") + (rows.length >= 5000 ? " (the newest 5,000: choose a shorter period)" : "")),
        h("span", { class: "act-acts" },
          h("button", { class: "btn sec mini xl-btn", disabled: !list.length, title: "Save this list (with its filters) as a spreadsheet",
            onclick: () => downloadCsv(list, "activity-log-" + ui.from + "-to-" + ui.to + ".csv") }, "⬇ Download"),
          state.me && state.me.role === "admin" && !ui.purge ? h("button", { class: "btn sec mini", title: "Download and remove activity records older than 12 months (money entries are kept for ever)",
            onclick: () => { ui.purge = { before: purgeLimit(), confirm: "" }; render(); } }, "Clear old records…") : null)),
      ui.purge ? purgeCard(ui) : null,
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
