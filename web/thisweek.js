// THIS WEEK (owner, 28/12/2026: "it should be more intuitive and in the client's language, simple; the steps should be easy,
// there are a lot of reports"; "Build This week page"; migration 172 week_summary).
// ONE PAGE, FOUR PLAIN QUESTIONS for the owner's weekly check, for ALL the loan companies this person may open:
//   1 How much came in?        the week's dues and how much of them was paid: "92 out of every ₹100"
//   2 Who is slipping?         customers who reached 2 missed dues this week: the call list
//   3 Who came back?           customers with missed dues who paid this week
//   4 Where is our money?      lent, collected, expected next week, money with customers
// then "How customers are paying": on time / missed 1 / 2 / 3 or more / NPA, with last week's count.
// THE WEEK IS CHOSEN BY THE OWNER (owner: "they take the as-on date on their own: they select 14 Dec instead of 21 Dec as
// they know it is pending; they don't want an alert or a finish-up-to option"): Monday - Sunday, the last full week by
// default, ‹ › a week or "Week of" any date. Administrator / manager only.
// LOAD: per company one week_summary (about 1 - 1.5 s on 12,000 made-up loans), at most 3 companies at a time, only when
// this page is opened or the week changes (kept while the page stays open).
import { nfLoan } from "./display.js";
import { popup } from "./popup.js";
import { dateBox } from "./datebox.js";
import { loanPop } from "./loanpop.js";   // the loan ledger pop-up (as the Dues list / NPA & Write-off)

export function makeThisWeekPage(env) {
  const { h, sb, state, render, niceError } = env;
  const iso = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const add = (s, n) => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  const today = () => iso(new Date());
  const monday = s => { const [y, m, d] = s.split("-").map(Number), x = new Date(Date.UTC(y, m - 1, d)); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
  const fD = s => s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "";
  const fDs = s => s ? s.slice(8, 10) + "/" + s.slice(5, 7) : "";
  const N = v => Number(v) || 0, M = n => "₹" + nfLoan(N(n));
  const U = () => (state.ui.thisweek ||= { end: add(monday(today()), -1), key: "", rows: null, busy: false });
  const loanCos = () => (state.companies || []).filter(c => c.active !== false && c.company_type !== "BRANCH" && !(c.company_type === "INDIVIDUAL" && c.business === "ACCOUNTS"));

  function load(ui) {
    const cos = loanCos(), key = ui.end + "|" + cos.map(c => c.id).join(",");
    if (ui.key === key && ui.rows) return;
    ui.key = key; ui.rows = cos.map(c => ({ co: c, s: null, err: "", wait: true }));
    const from = add(ui.end, -6), rows = ui.rows;
    let i = 0;
    const next = () => { if (ui.key !== key || i >= rows.length) return; const r = rows[i++];
      sb.rpc("week_summary", { p_company: r.co.id, p_from: from, p_to: ui.end })
        .then(s => { if (ui.key !== key) return;
          r.s = s.error ? null : s.data; r.err = s.error ? niceError(s.error) : "";
          r.wait = false; if (state.view === "thisweek") render(); next(); },
          () => { r.wait = false; r.err = "Could not read"; if (state.view === "thisweek") render(); next(); }); };
    for (let k = 0; k < 3; k++) next();   // at most 3 companies at a time
  }

  const card = (q, big, line, btn, cls) => h("div", { class: "tw-card " + (cls || "") },
    h("div", { class: "tw-q" }, q), h("div", { class: "tw-big" }, big), line && h("div", { class: "tw-line" }, line),
    btn && h("button", { class: "btn sec tw-go", onclick: btn[1] }, btn[0] + " ›"));

  function listPop(title, sub, list, extra) {
    const el = popup(h, { title, sub, wide: true, onClose: () => el.remove(),
      cols: [{ t: "Customer" }, { t: "Company" }, { t: "Line" }, { t: "Phone" }, { t: "Loan" }, { t: extra ? extra[0] : "Missed", n: true }, { t: "Balance", n: true }, { t: "Last paid" }],
      // 📒 LEDGER (owner: "add a Ledger icon so we can see the detail"): the loan's ledger as on today, in its own company
      rows: list.map(x => ({ cells: [h("span", {}, x.customer, h("button", { class: "dl-ld", title: "Loan ledger (as on today)",
          onclick: () => loanPop(env, "ledger", x, today(), x.co_id) }, "📒 Ledger")), x.code, x.line || "", x.phone ? h("a", { href: "tel:" + x.phone }, x.phone) : "",
        fDs(x.loan_date) + " · " + nfLoan(N(x.loan_amount)), extra ? extra[1](x) : String(x.missed), nfLoan(N(x.balance)), x.last_paid ? fD(x.last_paid) : "never"] })),
      empty: "No one this week.",
      foot: list.length ? ["Total " + list.length, "", "", "", "", "", nfLoan(list.reduce((a, x) => a + N(x.balance), 0)), ""] : null });
    document.body.append(el);
  }

  function view() {
    const ui = U(); load(ui);
    const rows = ui.rows || [], from = add(ui.end, -6);
    const done = rows.filter(r => !r.wait && r.s);
    const loading = rows.filter(r => r.wait).length, errs = rows.filter(r => !r.wait && r.err);
    const sum = k => done.reduce((a, r) => a + N(r.s[k]), 0);
    const due = sum("due"), paid = sum("paid_due"), per = due > 0 ? Math.floor(paid / due * 100) : null;
    const tag = (r, l) => (r.s[l] || []).map(x => Object.assign({ code: r.co.code, co_id: r.co.id }, x));
    const slip = [].concat(...done.map(r => tag(r, "slipping"))).sort((a, b) => N(b.balance) - N(a.balance));
    const back = [].concat(...done.map(r => tag(r, "back"))).sort((a, b) => N(b.paid) - N(a.paid));
    const B = [["b0", "Paying on time"], ["b1", "Missed 1 due"], ["b2", "Missed 2 dues"], ["b3", "Missed 3 or more"], ["npa", "NPA"]];
    const bk = k => done.reduce((a, r) => { const x = (r.s.buckets || {})[k] || {}; a.n += N(x.n); a.bal += N(x.bal);
      a.prev += N(x.prev) + N((r.s.buckets_prev_only || {})[k]); return a; }, { n: 0, bal: 0, prev: 0 });
    const isLast = ui.end >= add(monday(today()), -1);
    const go = d => { ui.end = add(ui.end, d); render(); };
    const perCo = () => { const el = popup(h, { title: "How much came in · by company", sub: "Week " + fD(from) + " – " + fD(ui.end) + "", wide: true, onClose: () => el.remove(),
        cols: [{ t: "Company" }, { t: "Due in the week", n: true }, { t: "Paid of it", n: true }, { t: "Out of ₹100", n: true }, { t: "All receipts", n: true }, { t: "Lent", n: true }],
        rows: done.map(r => ({ cells: [r.co.name, nfLoan(N(r.s.due)), nfLoan(N(r.s.paid_due)), N(r.s.due) > 0 ? String(Math.floor(N(r.s.paid_due) / N(r.s.due) * 100)) : "–",
          nfLoan(N(r.s.collected)), nfLoan(N(r.s.lent))] })),
        foot: ["Total", nfLoan(due), nfLoan(paid), per == null ? "–" : String(per), nfLoan(sum("collected")), nfLoan(sum("lent"))] }); document.body.append(el); };
    const pick = v => { if (!v) return; let e = add(monday(v), 6); const last = add(monday(today()), -1); if (e > last) e = last; ui.end = e; render(); };

    return h("div", { class: "tw-page" },
      h("div", { class: "row tw-hd" }, h("h2", {}, "This week"),
        h("button", { class: "btn sec sq", "aria-label": "Week before", onclick: () => go(-7) }, "‹"),
        h("b", { class: "tw-wk" }, "Mon " + fDs(from) + " – Sun " + fD(ui.end)),
        // THE WEEK IS CHOSEN BY THE OWNER (owner, 28/12/2026: "they take the as-on date on their own: they will select say
        // 14 Dec to see the statuses instead of 21 Dec, as they know it is pending; they don't want an alert or finish-up-to")
        h("label", { class: "row tw-pick", title: "Any day of the week to see; a week whose collections are still pending can be skipped by picking an earlier one" },
          h("span", { class: "s" }, "Week of"), dateBox(h, { key: "twdate", value: from, label: "Week of (Monday)",   // the START day (owner: "always go with the start day, Monday; users are used to it")
             onChange: pick, onEnter: pick })),
        h("button", { class: "btn sec sq", "aria-label": "Next week", disabled: isLast, onclick: () => go(7) }, "›"),
        h("span", { class: "s" }, isLast ? "last full week" : ""), h("span", { class: "grow" }),
        h("button", { class: "mini", title: "Read the figures again", onclick: () => { ui.key = ""; render(); } }, "⟳")),
      loading > 0 && h("div", { class: "s" }, "Reading " + loading + " compan" + (loading === 1 ? "y" : "ies") + "..."),
      errs.length > 0 && h("div", { class: "note-bad" }, "Not included: " + errs.map(r => r.co.code + " (" + r.err + ")").join(", ")),
      h("div", { class: "tw-grid" },
        // 2 how much came in
        card("1. How much came in?", per == null ? "No dues this week" : per + " out of every ₹100",
          due > 0 ? "Due " + M(due) + " · paid " + M(paid) + " · all receipts " + M(sum("collected")) + " (" + sum("receipts") + ")" : "All receipts " + M(sum("collected")),
          done.length ? ["By company", perCo] : null, per == null ? "" : per >= 95 ? "good" : per >= 85 ? "mid" : "bad"),
        // 3 slipping
        card("2. Who is slipping?", slip.length + " customer" + (slip.length === 1 ? "" : "s"), slip.length ? "Now 2 dues missed (this week): call them this week" : "No one reached 2 missed dues",
          slip.length ? ["Call list", () => listPop("Call list · missed 2 dues", "Week " + fD(from) + " – " + fD(ui.end) + " · biggest balance first", slip)] : null, slip.length ? "bad" : "good"),
        // 4 came back
        card("3. Who came back?", back.length + " customer" + (back.length === 1 ? "" : "s"), back.length ? "Had missed dues and paid this week " + M(back.reduce((a, x) => a + N(x.paid), 0)) : "No one with missed dues paid this week",
          back.length ? ["See them", () => listPop("Started paying again", "Week " + fD(from) + " – " + fD(ui.end), back, ["Paid this week", x => nfLoan(N(x.paid)) + " (missed " + x.was + " → " + x.missed + ")"])] : null, back.length ? "good" : ""),
        // 5 money
        card("4. Where is our money?", M(sum("balance")) + " with customers",
          "Lent " + M(sum("lent")) + " (" + sum("lent_n") + " loans) · collected " + M(sum("collected")) + " · expected next week " + M(sum("next_due")), null, "")),
      // how customers are paying
      h("div", { class: "tw-card tw-wide tw-tab" },
        h("div", { class: "tw-q" }, "How customers are paying (end of the week)"),
        h("table", { class: "cp-t" },
          h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", { class: "n" }, "Customers"), h("th", { class: "n" }, "Money"), h("th", { class: "n" }, "Last week"), h("th", {}, ""))),
          h("tbody", {}, B.map(([k, l]) => { const x = bk(k), d = x.n - x.prev;
            return h("tr", { class: k === "b0" ? "" : k === "b1" ? "tw-r1" : "late" }, h("td", {}, l), h("td", { class: "n" }, nfLoan(x.n)), h("td", { class: "n" }, nfLoan(x.bal)),
              h("td", { class: "n" }, nfLoan(x.prev)), h("td", { class: "s" }, d === 0 ? "same" : (d > 0 ? d + " more" : -d + " fewer"))); })),
          h("tfoot", {}, h("tr", {}, h("td", {}, "Running loans"), h("td", { class: "n" }, nfLoan(sum("running"))), h("td", { class: "n" }, nfLoan(sum("balance"))), h("td", {}, ""), h("td", {}, "")))),
        h("div", { class: "s" }, "A missed due = a due on or before the week's last day not paid by then (oldest dues are paid first). Last week counts the same loans at the end of the week before; new loans of this week are not in it.")));
  }
  view.refresh = () => { const ui = U(); ui.key = ""; };
  return view;
}
