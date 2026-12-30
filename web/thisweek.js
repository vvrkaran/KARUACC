// THIS WEEK (owner, 28/12/2026: "it should be more intuitive and in the client's language, simple; the steps should be easy,
// there are a lot of reports"; "Build This week page"; migration 172 week_summary).
// FACTS ONLY, NO GRACE DAYS (owner, 29/12/2026: "It is confusing. Frame other reliable questions"; "Reliable questions and
// table without depending on grace period. Additionally we can over reach (beyond as on) available data till current date
// to show status: 20/12 monthly, he paid 22/12, we check on 21/12: this customer we can leave as we have future receipts";
// migration 177 week_facts). ONE PAGE, FOUR QUESTIONS for the loan companies this person may open:
//   1 How much came in?                 the week's dues and how much of them was paid ("92 out of every ₹100"); By customer
//   2 Whose dues are still unpaid?      dues on or before the week's last day not paid by then, LESS what came in after the
//                                       week up to TODAY: a customer who has paid since is left out of the call list
//   3 Who has not paid for a while?     no receipt for 15 / 30 / 60 days (up to today)
//   4 Where is our money?               with customers now vs the week before, new loans, paid off, collected, next week
// then the table "Unpaid at the week end, by how old" (Due this week / up to 15 days / 16-30 / 31-90 / over 90): unpaid
// then, paid since (to today), still unpaid; tap a row for its customers.
// THE WEEK IS CHOSEN BY THE OWNER (owner: "they take the as-on date on their own: they select 14 Dec instead of 21 Dec as
// they know it is pending; they don't want an alert or a finish-up-to option"): Monday - Sunday, the last full week by
// default, ‹ › a week or "Week of" any date. Administrator / manager only.
// LOAD: per company week_summary + week_facts together (each about 1 s on 12,000 made-up loans), at most 3 companies at a
// time, only when this page is opened or the week changes (kept while the page stays open).
import { nfLoan } from "./display.js";
import { popup } from "./popup.js";
import { dateBox } from "./datebox.js";
import { loanPop, loanBtn } from "./loanpop.js";   // the Loan detail pop-up and its 📄 Loan button
import { repShort, amtShort, loanNote } from "./loannote.js";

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
      Promise.all([sb.rpc("week_summary", { p_company: r.co.id, p_from: from, p_to: ui.end }), sb.rpc("week_facts", { p_company: r.co.id, p_from: from, p_to: ui.end })])
        .then(([s, f]) => { if (ui.key !== key) return; const e = s.error || f.error;
          r.s = e ? null : s.data; r.f = e ? null : f.data; r.err = e ? niceError(e) : "";
          r.wait = false; if (state.view === "thisweek") render(); next(); },
          () => { r.wait = false; r.err = "Could not read"; if (state.view === "thisweek") render(); next(); }); };
    for (let k = 0; k < 3; k++) next();   // at most 3 companies at a time
  }

  const cardParts = (big, line, btn) => [h("div", { class: "tw-big" }, big), line && h("div", { class: "tw-line" }, line),
    btn && h("button", { class: "btn sec tw-go", onclick: btn[1] }, btn[0] + " ›")];
  const card = (q, big, line, btn, cls) => h("div", { class: "tw-card " + (cls || "") },
    h("div", { class: "tw-q" }, q), h("div", { class: "tw-big" }, big), line && h("div", { class: "tw-line" }, line),
    btn && h("button", { class: "btn sec tw-go", onclick: btn[1] }, btn[0] + " ›"));

  // a list of customers (owner: "Remove Company. Move line to last. Try without scroll bar"): Customer (📄 Loan detail AS ON
  // TODAY, so receipts after the week show) · Phone · Loan · the list's own figures · Balance · Last paid · Line
  // 181 the loan as in Loan status (owner: "use the loan details (finalized as per Loan status report)"): the short note
  const loanTxt = x => loanNote(h, x);
  // SINCE LAST PAID / LAST PAID · DUE (owner: "since last payment days, due vs paid details, e.g. '149 days (03/08)',
  // '(1.5L)2.5L'"; migration 179 last_amt / due_amt): days from the last receipt to today, and the last receipt day's
  // amount in brackets before the due amount (the oldest due still unpaid)
  const daysTo = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  const sinceTxt = x => x.last_paid ? daysTo(x.last_paid, U().today || today()) + " days (" + fDs(x.last_paid) + ")" : "never";
  const paidDue = x => x.due_amt == null ? "" : [h("span", { class: "s" }, x.last_amt != null ? "(" + amtShort(x.last_amt) + ") " : "(–) "), amtShort(x.due_amt)];
  function listPop(title, sub, list, figs, footFigs) {
    const el = popup(h, { title, sub, wide: true, cls: "tw-pop", onClose: () => el.remove(),
      cols: [{ t: "Customer" }, { t: "Phone" }, { t: "Loan" }].concat(figs.map(f => ({ t: f[0], n: f[2] !== false }))).concat([{ t: "Balance", n: true }, { t: "Since last paid" }, { t: "(Last paid) Due", n: true }]),
      rows: list.map(x => ({ line: x.line_name || "", cells: [h("span", {}, x.customer, x.npa ? h("small", { class: "tw-npa" }, " NPA") : null, loanBtn(h, () => loanPop(env, "detail", x, U().today || today(), x.co_id), x.customer)),
        x.phone ? h("a", { href: "tel:" + x.phone }, x.phone) : "", loanTxt(x)].concat(figs.map(f => f[1](x))).concat([nfLoan(N(x.balance)), sinceTxt(x), paidDue(x)]) })),
      empty: "No one.",
      foot: list.length ? ["Total " + list.length, "", ""].concat(figs.map((f, i) => footFigs && footFigs[i] != null ? footFigs[i] : "")).concat([nfLoan(list.reduce((a, x) => a + N(x.balance), 0)), "", ""]) : null });
    document.body.append(el);
  }
  const sumOf = (l, k) => l.reduce((a, x) => a + N(x[k]), 0);
  const AGE = [["w", "Due this week"], ["d15", "Up to 15 days late"], ["d30", "16 – 30 days late"], ["d90", "31 – 90 days late"], ["old", "Over 90 days late"]];
  const ageOf = x => x.in_week ? "w" : N(x.days) <= 15 ? "d15" : N(x.days) <= 30 ? "d30" : N(x.days) <= 90 ? "d90" : "old";
  const openFigs = [["Oldest due", x => fDs(x.oldest) + (x.in_week ? "" : " · " + x.days + "d"), false], ["Unpaid at week end", x => nfLoan(N(x.unpaid_wk))],
    ["Paid since", x => N(x.paid_after) ? nfLoan(N(x.paid_after)) : ""], ["Still unpaid", x => h("b", { class: "tw-late" }, nfLoan(N(x.unpaid_now)))]];
  const openFoot = l => [null, nfLoan(sumOf(l, "unpaid_wk")), nfLoan(sumOf(l, "paid_after")), nfLoan(sumOf(l, "unpaid_now"))];
  function view() {
    const ui = U(); load(ui);
    const rows = ui.rows || [], from = add(ui.end, -6);
    const done = rows.filter(r => !r.wait && r.s);
    const loading = rows.filter(r => r.wait).length, errs = rows.filter(r => !r.wait && r.err);
    const sum = k => done.reduce((a, r) => a + N(r.s[k]), 0);
    // card 1 with receipts TO TODAY, live loans only (owner: "Count receipts to today"; NPA "we are not monitoring"; migration 178)
    const fs0 = k => done.reduce((a, r) => a + N((r.f || {})[k]), 0);
    const due = fs0("due_wk"), paid = fs0("paid_now"), per = due > 0 ? Math.floor(paid / due * 100) : null;
    const tag = (r, l) => ((r.f || {})[l] || []).map(x => Object.assign({ co_id: r.co.id }, x));
    if (done.length) ui.today = (done[0].f || {}).today || today();
    // card 2 and the table: tabs Live / NPA (owner: "For second question give 2 tabs: NPA and Live"); Live first
    const c2 = ui.c2 || "live", openAll = [].concat(...done.map(r => tag(r, "open")));
    // 181 THREE TABS Live / Arrears / NPA (owner: "all filters should be based on this category only"): by the closing date
    // (week_facts 'closing') as on today; Arrears = past the closing date, not NPA
    const stw = x => x.npa ? "npa" : x.closing && x.closing < (ui.today || today()) ? "arr" : "live";
    const open = openAll.filter(x => stw(x) === c2), nOf = w => openAll.filter(x => stw(x) === w && N(x.unpaid_now) > 0).length;
    const C2W = { live: "Live loans", arr: "Arrears", npa: "NPA loans" };
    const still = open.filter(x => N(x.unpaid_now) > 0).sort((a, b) => (a.oldest || "").localeCompare(b.oldest || "") || N(b.unpaid_now) - N(a.unpaid_now));
    const settled = open.filter(x => N(x.unpaid_now) <= 0);
    const qd = ui.qd || 30, quiet = [].concat(...done.map(r => tag(r, "quiet"))).filter(x => N(x.days) >= qd).sort((a, b) => N(b.days) - N(a.days) || N(b.balance) - N(a.balance));
    const fsum = k => done.reduce((a, r) => a + N((r.f || {})[k]), 0);
    const tdTxt = fDs(ui.today || today());
    const isLast = ui.end >= add(monday(today()), -1);
    const go = d => { ui.end = add(ui.end, d); render(); };
    // BY CUSTOMER (owner, on the By company pop-up: "I need not company, I need customers here"): every loan with dues in the
    // week, what fell due and how much of it was paid, the biggest shortfall first; read only when opened (week_due_customers
    // per company, about 1 - 2 s on 12,000 made-up loans), kept while the week stays
    const perCust = () => { const k = ui.key; let el = null, gone = false;
      const draw = (body) => { if (gone) return; const n = popup(h, { title: "How much came in · by customer", sub: "Week " + fD(from) + " – " + fD(ui.end) + " · biggest shortfall first", wide: true, cls: "tw-pop",
          onClose: () => { gone = true; if (el) el.remove(); }, ...body }); if (el) el.replaceWith(n); else document.body.append(n); el = n; };
      const show = list => { const tD = list.reduce((a, x) => a + N(x.due), 0), tP = list.reduce((a, x) => a + N(x.paid), 0), short = list.filter(x => N(x.due) > N(x.paid));
        draw({ chips: [["Customers", String(list.length)], ["Due", nfLoan(tD)], ["Paid", nfLoan(tP)], ["Not paid", nfLoan(tD - tP) + " (" + short.length + ")", tD > tP ? "neg" : null]],
          cols: [{ t: "Customer" }, { t: "Phone" }, { t: "Loan" }, { t: "Due in the week", n: true }, { t: "Paid of it", n: true }, { t: "Not paid", n: true }, { t: "Balance", n: true }, { t: "Since last paid" }],
          rows: list.map(x => ({ line: x.line_name || "", cls: N(x.paid) >= N(x.due) ? "done" : "late",
            cells: [h("span", {}, x.customer, loanBtn(h, () => loanPop(env, "detail", x, ui.end, x.co_id), x.customer))].concat(
              [x.phone ? h("a", { href: "tel:" + x.phone }, x.phone) : "", loanTxt(x),
              nfLoan(N(x.due)), N(x.paid) ? nfLoan(N(x.paid)) : "", N(x.due) > N(x.paid) ? h("span", {}, nfLoan(N(x.due) - N(x.paid))) : "✓", nfLoan(N(x.balance)), sinceTxt(x)]) })),
          foot: ["Total " + list.length, "", "", nfLoan(tD), nfLoan(tP), nfLoan(tD - tP), nfLoan(list.reduce((a, x) => a + N(x.balance), 0)), ""],
          empty: "No dues this week." }); };
      if (ui.cust && ui.cust.key === k) return show(ui.cust.list);
      draw({ body: h("div", { class: "s" }, "Reading the customers...") });
      Promise.all(done.map(r => sb.rpc("week_due_customers", { p_company: r.co.id, p_from: from, p_to: ui.end })
          .then(({ data, error }) => { if (error) throw error; return (data || []).map(x => Object.assign({ code: r.co.code, co_id: r.co.id }, x)); })))
        .then(ls => { const list = [].concat(...ls).sort((a, b) => (N(b.due) - N(b.paid)) - (N(a.due) - N(a.paid)) || String(a.customer).localeCompare(String(b.customer)));
          ui.cust = { key: k, list }; show(list); }, e => draw({ body: h("div", { class: "err" }, niceError(e)) })); };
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
          due > 0 ? "Due " + M(due) + " · paid " + M(paid) + " (receipts to " + tdTxt + ") · all receipts in the week " + M(sum("collected")) + " (" + sum("receipts") + ")" : "All receipts in the week " + M(sum("collected")),
          done.length ? ["By customer", perCust] : null, per == null ? "" : per >= 95 ? "good" : per >= 85 ? "mid" : "bad"),
        // 2 unpaid, less what came in after the week up to today (owner: "he paid 22/12, we check on 21/12: we can leave him")
        h("div", { class: "tw-card" + (still.length ? " bad" : " good") },
          h("div", { class: "tw-q tw-q2" }, "2. Whose dues are still unpaid?", h("span", { class: "tw-qd" }, [["live", "Live"], ["arr", "Arrears"], ["npa", "NPA"]].map(([k, t]) =>
            h("button", { class: "seg" + (c2 === k ? " on" : ""), title: k === "npa" ? "NPA loans: marked NPA, or closing date more than the NPA days ago" : k === "arr" ? "Arrears: past the closing date (last due), not yet NPA" : "Live: closing date today or later", onclick: () => { ui.c2 = k; render(); } }, t + " " + nOf(k))))),
          ...cardParts(still.length + " customer" + (still.length === 1 ? "" : "s") + (still.length ? " · " + M(sumOf(still, "unpaid_now")) : ""),
          open.length ? "At the week end " + open.length + " owed " + M(sumOf(open, "unpaid_wk")) + " · paid since (to " + tdTxt + ") " + M(sumOf(open, "paid_after")) + (settled.length ? " · " + settled.length + " fully settled" : "")
            : "Every due up to the week end was paid",
          still.length ? ["Call list", () => listPop("Still unpaid · " + (c2 === "live" ? "call list" : C2W[c2]), "Dues up to " + fD(ui.end) + " not paid then · receipts to " + fD(ui.today) + " counted · oldest due first", still, openFigs, openFoot(still))] : null,
          still.length ? "bad" : "good")),
        // 3 no receipt for a while (up to today)
        h("div", { class: "tw-card" + (quiet.length ? " bad" : " good") },
          h("div", { class: "tw-q" }, "3. Who has not paid for a while?"),
          h("div", { class: "tw-big" }, quiet.length + " customer" + (quiet.length === 1 ? "" : "s") + (quiet.length ? " · " + M(sumOf(quiet, "balance")) : "")),
          h("div", { class: "tw-line" }, h("span", {}, "No receipt for "), h("span", { class: "tw-qd" }, [15, 30, 60].map(d => h("button", { class: "seg" + (qd === d ? " on" : ""), onclick: () => { ui.qd = d; render(); } }, d + " days"))),
            h("span", {}, " (to " + tdTxt + ")")),
          quiet.length ? h("button", { class: "btn sec tw-go", onclick: () => listPop("No receipt for " + qd + " days or more", "Up to " + fD(ui.today) + " · longest first",
            quiet, [["Unpaid today", x => h("b", { class: "tw-late" }, nfLoan(N(x.unpaid_now)) + " (" + x.dues_now + ")")]], [nfLoan(sumOf(quiet, "unpaid_now"))]) }, "See them ›") : null),
        // 4 money
        card("4. Where is our money?", M(fsum("bal_now")) + " with customers",
          "Live loans · week before " + M(fsum("bal_prev")) + " · new loans " + M(sum("lent")) + " (" + sum("lent_n") + ") · paid off " + M(fsum("closed_amt")) + " (" + fsum("closed_n") + ") · collected " + M(sum("collected")) + " · expected next week " + M(sum("next_due")) + (fsum("npa_n") ? " · NPA (not counted) " + M(fsum("npa_bal")) + " (" + fsum("npa_n") + ")" : ""), null, "")),
      // unpaid at the week end, by age (no grace days)
      h("div", { class: "tw-card tw-wide tw-tab" },
        h("div", { class: "tw-q" }, C2W[c2] + " · unpaid at the week end, by how old (receipts to " + tdTxt + " counted)"),
        h("table", { class: "cp-t" },
          h("thead", {}, h("tr", {}, h("th", {}, "Oldest unpaid due"), h("th", { class: "n" }, "Customers"), h("th", { class: "n" }, "Unpaid at week end"), h("th", { class: "n" }, "Paid since"),
            h("th", { class: "n" }, "Still unpaid"), h("th", { class: "n" }, "Customers still unpaid"))),
          h("tbody", {}, AGE.map(([k, l]) => { const g = open.filter(x => ageOf(x) === k), gs = g.filter(x => N(x.unpaid_now) > 0);
            return h("tr", { class: (gs.length ? (k === "w" ? "" : "late") : "done") + (gs.length ? " tw-go-r" : ""), title: gs.length ? "Tap to see them" : null,
                onclick: gs.length ? () => listPop(l + " · still unpaid" + (c2 === "live" ? "" : " · " + C2W[c2]), "Week " + fD(from) + " – " + fD(ui.end) + " · receipts to " + fD(ui.today) + " counted", gs, openFigs, openFoot(gs)) : null },
              h("td", {}, l), h("td", { class: "n" }, nfLoan(g.length)), h("td", { class: "n" }, nfLoan(sumOf(g, "unpaid_wk"))), h("td", { class: "n" }, nfLoan(sumOf(g, "paid_after"))),
              h("td", { class: "n" }, h("b", {}, nfLoan(sumOf(gs, "unpaid_now")))), h("td", { class: "n" }, nfLoan(gs.length) + (gs.length ? " ›" : ""))); })),
          h("tfoot", {}, h("tr", {}, h("td", {}, "Total"), h("td", { class: "n" }, nfLoan(open.length)), h("td", { class: "n" }, nfLoan(sumOf(open, "unpaid_wk"))),
            h("td", { class: "n" }, nfLoan(sumOf(open, "paid_after"))), h("td", { class: "n" }, nfLoan(sumOf(still, "unpaid_now"))), h("td", { class: "n" }, nfLoan(still.length))))),
        h("div", { class: "s" }, "Dues on or before " + fD(ui.end) + " that were not paid by then (oldest dues are paid first). Paid since = receipts after the week up to " + fD(ui.today) + "; a customer who has paid them all is left out of the lists. How old = days from the oldest unpaid due to " + fD(ui.end) + ". No grace days are used. Question 2: Live = closing date (last due) today or later, Arrears = past it, NPA = more than the NPA days past it or marked NPA (on its own tab only); questions 1, 3 and 4 leave NPA loans out.")));
  }
  view.refresh = () => { const ui = U(); ui.key = ""; };
  return view;
}
