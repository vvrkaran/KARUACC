// RECENT ENTRIES (owner: "display the Dashboard recent transactions based on the logged user's last activities, with a link
// to the loan or collection or cash book"; migration 080 rpt_my_recent): the signed-in person's OWN latest money entries
// (loans, collections, Cash / Bank book days, journals), newest first, one row per loan / day (its latest action), from the
// activity log for the chosen period (an administrator: everyone's, or Me only, migration 089) (Today / Last week (default) / Last month / Last 3 months), only what the person
// entered THERE (a book day changed by a loan or collection save is not listed, migration 086). A tap opens it: a loan = the loan form, a collection line or day = the Collections sheet
// of that day, a book day = that Cash / Bank book on that day, a journal = Journals. An entry of another company switches
// the working company first. A deleted item shows without a link. A Dashboard tab (Menu & Dashboard) or Work > Recent entries.
import { nf, nfAcc, nfLoan, paidInOk } from "./display.js";

import { ldLink } from "./loanpop.js";
export function makeRecentPage(env) {
  const { h, sb, state, render, niceError } = env;
  const pad = n => String(n).padStart(2, "0");
  const phone = () => window.innerWidth / (window.appZoom || 1) < 761;
  const when = t => { const d = new Date(t), now = new Date(), same = d.toDateString() === now.toDateString();
    return (same ? "Today" : pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()); };
  const DID = { add: "Added", change: "Changed", delete: "Deleted" };
  // PERIOD (owner: "Day / last week / last month etc. Default is last week"): the database gets the start time
  const PERIODS = [["day", "Today"], ["week", "Last week"], ["month", "Last month"], ["q", "Last 3 months"]];
  const since = p => { const d = new Date(); if (p === "day") d.setHours(0, 0, 0, 0); else d.setDate(d.getDate() - (p === "month" ? 30 : p === "q" ? 91 : 7)); return d.toISOString(); };
  const KINDS = [["all", "All"], ["loan", "Loans"], ["coll", "Collections"], ["book", "Cash / Bank book"], ["jv", "Journals"]];
  const kindOf = r => r.area === "Loans" ? "loan" : r.area === "Collections" || r.area === "Collection lines" ? "coll"
    : r.area === "Journals" ? "jv" : "book";
  const money = n => nfLoan(Number(n) || 0);      // loans / collections: whole rupees with "Accounts only"
  const acc = n => nfAcc(Number(n) || 0);          // Cash / Bank book and journals: account money, .00 with "Accounts only"
  function details(r) {
    const d = r.detail; if (!d || typeof d !== "object") return "";
    if (r.area === "Cash book" || r.area === "Bank book") return (d.entries ?? 0) + " entries · In " + acc(d.in) + " · Out " + acc(d.out);
    if (r.area === "Collections") return (d.receipts ?? 0) + " receipts · " + money(d.total);
    if (r.area === "Journals") return (d.lines ?? 0) + " lines · " + acc(d.total);
    if (r.area === "Collection lines") return Object.entries(d).filter(([k]) => k !== "date" && paidInOk(k)).map(([k, x]) => {
      const f = v => k === "amount" ? money(v) : v == null || v === "" ? "–" : String(v);
      return Array.isArray(x) ? k + ": " + f(x[0]) + " → " + f(x[1]) : k + " " + f(x); }).join(" · ");
    if (r.area === "Loans") return Object.keys(d).filter(k => !["saved", "more"].includes(k)).slice(0, 4).map(k => k.replace(/_/g, " ")).join(", ");
    return "";
  }
  // where a tap goes; null = nothing to open (deleted)
  const target = r => r.link === "loan" && r.area === "Collection lines" && r.link_date ? "Collections " + r.link_date.split("-").reverse().join("/")
    : r.link === "loan" ? "Loan" : r.link === "coll" ? "Collections" : r.link === "book" ? (r.link_mode === "BANK" ? "Bank book" : "Cash book")
    : r.link === "journal" ? "Journals" : null;
  function open(r) {
    if (!target(r)) return;
    const go = () => {
      if (r.area === "Collection lines" && r.link_date) env.openCollections(r.link_date);
      else if (r.link === "loan") env.openLoan(r.link_id);
      else if (r.link === "coll") env.openCollections(r.link_date);
      else if (r.link === "book") env.openVoucher(r.link_date, r.link_mode || "CASH", r.link_id, null, "Recent entries");
      else if (r.link === "journal") env.openPage("journals");
    };
    if (state.company && r.company_id !== state.company.id) {
      const c = (state.companies || []).find(x => x.id === r.company_id && x.active !== false);
      if (!c) return;
      env.switchCompany(c);
    }
    go();
  }

  async function load(ui) {
    const n = (ui.n = (ui.n || 0) + 1);
    ui.loading = true; ui.error = "";   // no render here: load() is called while the page is being drawn
    const { data, error } = await sb.rpc("rpt_my_recent", { p_limit: 300, p_since: since(ui.per || "week"), p_all: isAdmin() && ui.who !== "me" });
    if (n !== ui.n) return;
    ui.loading = false;
    if (error) ui.error = niceError(error); else ui.rows = data || [];
    render();
  }

  // WHO (owner: "if admin, show all the users' activity; we can filter me only"; migration 089): the administrator starts on
  // Everyone (a By column says who did it), "Me only" = their own; everyone else always sees their own entries
  const isAdmin = () => state.me && state.me.role === "admin";
  function page() {
    const ui = (state.ui.recent ||= { rows: null, kind: "all", per: "week" });
    ui.per ||= "week";
    if (!ui.started) { ui.started = true; load(ui); }
    const all = ui.rows || [], list = all.filter(r => ui.kind === "all" || kindOf(r) === ui.kind);
    const many = new Set(all.map(r => r.company_id)).size > 1;
    const chips = h("div", { class: "rc-kinds" }, KINDS.map(([k, t]) => h("button", { class: "seg" + (ui.kind === k ? " on" : ""), onclick: () => { ui.kind = k; render(); } }, t)));
    const everyone = isAdmin() && ui.who !== "me";
    const whoChips = isAdmin() && h("div", { class: "rc-kinds rc-who" }, [["all", "Everyone"], ["me", "Me only"]].map(([k, t]) =>
      h("button", { class: "seg" + ((ui.who || "all") === k ? " on" : ""), onclick: () => { if ((ui.who || "all") === k) return; ui.who = k; load(ui); render(); } }, t)));
    const pers = h("div", { class: "rc-kinds rc-per" }, PERIODS.map(([k, t]) => h("button", { class: "seg" + (ui.per === k ? " on" : ""), onclick: () => { if (ui.per === k) return; ui.per = k; load(ui); render(); } }, t)));
    const head = h("div", { class: "row rc-top" }, h("h2", {}, "Recent entries"), chips, whoChips, pers,
      h("span", { class: "s" }, ui.loading && !ui.rows ? "Loading…" : (everyone ? "Everyone's entries" : "Your own entries") + ", newest first · tap one to open it"),
      h("button", { class: "btn sec mini", onclick: () => { load(ui); render(); }, title: "Fetch again" }, "⟳"));
    if (ui.error) return h("div", { class: "rc-page" }, head, h("div", { class: "err" }, ui.error));
    if (!ui.rows) return h("div", { class: "rc-page" }, head, h("div", { class: "card s" }, "Loading…"));
    if (!list.length) return h("div", { class: "rc-page" }, head, h("div", { class: "card s" }, all.length ? "Nothing of this kind." : (everyone ? "No entries in this period (" : "No entries by you in this period (") + PERIODS.find(x => x[0] === ui.per)[1].toLowerCase() + ")."));
    const tag = r => h("span", { class: "rc-did " + r.kind }, DID[r.kind] || r.kind);
    // step 4 (owner, 30/12/2026: a Loan details link in every list with customers): a loan's entry also gets "📄 Loan details ›"
    const tdy = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
    const ld = r => r.link === "loan" && r.link_id && target(r) ? ldLink(h, { h, sb, niceError }, { loan_id: r.link_id, customer: r.title || "" }, tdy(), r.company_id) : null;
    if (phone()) return h("div", { class: "rc-page" }, head, h("div", { class: "rc-cards" }, list.map(r => {
      const t = target(r);
      return h("div", { class: "card rc-card" + (t ? "" : " gone"), role: t ? "button" : null, tabindex: t ? "0" : null, onclick: t ? () => open(r) : null,
          onkeydown: t ? e => { if (e.key === "Enter") open(r); } : null },
        h("div", { class: "row" }, h("b", { class: "grow" }, r.title || r.area), tag(r)),
        h("div", { class: "s" }, when(r.at) + (everyone ? " · " + (r.mine ? "you" : r.person || "") : "") + (many ? " · " + (r.company || "") : "") + (details(r) ? " · " + details(r) : "")),
        t ? h("div", { class: "rc-go" }, "Open " + t + " ›", ld(r) ? [" ", ld(r)] : null) : null);
    })));
    return h("div", { class: "rc-page" }, head, h("div", { class: "card rc-wrap" }, h("table", { class: "rc-tbl" },
      h("thead", {}, h("tr", {}, h("th", {}, "When"), everyone ? h("th", {}, "By") : null, h("th", {}, "Did"), h("th", {}, "Entry"), h("th", {}, "Details"), many ? h("th", {}, "Company") : null, h("th", {}, ""))),
      h("tbody", {}, list.map(r => { const t = target(r);
        return h("tr", { class: t ? "go" : "gone", onclick: t ? () => open(r) : null, title: t ? "Open " + t : "Deleted: nothing to open" },
          h("td", { class: "s rc-when" }, when(r.at)), everyone ? h("td", { class: "s rc-by" }, r.mine ? "You" : r.person || "") : null, h("td", {}, tag(r)), h("td", {}, h("b", {}, r.title || r.area)),
          h("td", { class: "s" }, details(r)), many ? h("td", { class: "s" }, r.company || "") : null,
          h("td", { class: "rc-go" }, t ? "Open " + t + " ›" : "", ld(r) ? [" ", ld(r)] : null)); })))));
  }
  page.refresh = () => { const ui = state.ui.recent; if (ui) ui.started = false; };
  return page;
}
