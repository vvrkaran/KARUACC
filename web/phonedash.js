// PHONE DASHBOARD (owner, 29/12/2026: "Phone Dashboard next", from the approved mobile sample screens): the Dashboard's
// "Today" tab, shown first on phones only (dashboard.js; app.js dashTabs adds it for loan companies on a phone).
// Everything comes from what the laptop already uses, nothing new in the database:
//   - rpt_loan_days (the calendar's Loans / Collections marks) for Monday .. Sunday of this week: today's posted
//     collections and receipts, and one bar per day
//   - rpt_loan_health (Loan health, migration 180/181) as on today: A Live / B Arrears / C NPA counts and balances, and
//     "Call today" = loans with dues pending (A2, A3, B), the most pending first; a name opens the Loan detail pop-up
//   - the 🔔 count of temporary entries waiting (app.js alertInfo)
//   - quick buttons that open the same screens as the laptop New… menu (env.quick)
// Both calls are read once per company and day (ui.key); "⟳" reads them again.
import { nfLoan } from "./display.js";
import { setGroups, groupLabel } from "./loangroups.js";
import { loanPop } from "./loanpop.js";
import { loanNote } from "./loannote.js";

export function makePhoneDash(env) {
  const { h, sb, state, render, niceError } = env;
  const pad = n => String(n).padStart(2, "0");
  const iso = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const today = () => iso(new Date());
  const addD = (s, n) => { const [y, m, d] = s.split("-").map(Number); return iso(new Date(y, m - 1, d + n)); };
  const monday = s => { const [y, m, d] = s.split("-").map(Number), x = new Date(y, m - 1, d); return addD(s, -((x.getDay() + 6) % 7)); };
  const N = v => Number(v) || 0;
  const R = n => "\u20B9" + nfLoan(Math.round(N(n)));
  // short money for the tiles: 1.43 Cr / 26.1 L / 45,000
  const S = n => { const v = Math.abs(N(n)); return "\u20B9" + (v >= 1e7 ? (v / 1e7).toFixed(2) + " Cr" : v >= 1e5 ? (v / 1e5).toFixed(1) + " L" : nfLoan(Math.round(v))); };
  const dayName = s => new Date(s + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" });

  function load(ui, co) {
    const t = today(), key = co.id + "|" + t + "|" + (ui.rev || 0);
    if (ui.key === key) return;
    ui.key = key; ui.days = null; ui.hl = null; ui.err = "";
    const from = monday(t), to = addD(from, 6);
    sb.rpc("rpt_loan_days", { p_company: co.id, p_from: from, p_to: to }).then(({ data, error }) => {
      if (ui.key !== key) return; if (error) ui.err = niceError(error);
      ui.days = { from, rows: data || [] }; render(); });
    sb.rpc("rpt_loan_health", { p_company: co.id, p_ason: t }).then(({ data, error }) => {
      if (ui.key !== key) return; if (error) ui.err = niceError(error);
      ui.hl = data || []; setGroups(co.id, t, ui.hl); render(); });   // the groups also serve the Loan detail pop-up
  }

  return function todayView() {
    const co = state.company;
    const ui = (state.ui.phdash ||= {});
    load(ui, co);
    const t = today();
    const wait = env.waiting ? env.waiting() : 0;

    // ---- hero: today's posted collections + the week's bars ----
    const D = ui.days, byDay = new Map(((D && D.rows) || []).map(r => [String(r.day).slice(0, 10), r]));
    const week = D ? [0, 1, 2, 3, 4, 5, 6].map(i => { const d = addD(D.from, i), r = byDay.get(d) || {}; return { d, amt: N(r.collected), n: N(r.receipts) }; }) : [];
    const tr = byDay.get(t) || {}, weekTot = week.reduce((s, x) => s + x.amt, 0), max = Math.max(1, ...week.map(x => x.amt));
    const hero = h("div", { class: "pd-hero" },
      h("div", { class: "pd-hl" }, h("span", {}, dayName(t) + " \u00B7 collections posted"),
        h("button", { class: "pd-re", "aria-label": "Read the figures again", onclick: () => { ui.rev = (ui.rev || 0) + 1; render(); } }, "\u27F3")),
      h("div", { class: "pd-big" }, D ? R(tr.collected) : "\u2026"),
      h("div", { class: "pd-sub" }, D ? N(tr.receipts) + " receipts today \u00B7 this week " + R(weekTot) : ""));
    const bars = h("div", { class: "card pd-week" },
      h("div", { class: "pd-wh" }, h("span", {}, "This week \u00B7 " + (D ? D.from.slice(8, 10) + "/" + D.from.slice(5, 7) + " \u2013 " + addD(D.from, 6).slice(8, 10) + "/" + addD(D.from, 6).slice(5, 7) : "")),
        h("span", {}, D ? R(weekTot) : "")),
      h("div", { class: "pd-bars", role: "img", "aria-label": week.map(x => dayName(x.d) + " " + R(x.amt)).join(", ") },
        week.map(x => h("div", { class: "pd-bar" + (x.d === t ? " now" : x.d > t ? " later" : ""), title: dayName(x.d) + " \u00B7 " + R(x.amt) + " \u00B7 " + x.n + " receipts" },
          h("span", { style: "height:" + Math.max(4, Math.round(x.amt / max * 100)) + "%" })))),
      h("div", { class: "pd-days" }, week.map(x => h("span", { class: x.d === t ? "now" : "" }, "MTWTFSS"[week.indexOf(x)]))));

    // ---- quick buttons (the same screens as the laptop New… menu) ----
    const Q = (env.quick ? env.quick() : []).slice(0, 4);
    const quick = Q.length ? h("div", { class: "pd-quick" }, Q.map(q => h("button", { class: "pd-q", onclick: q.go },
      h("span", { class: "pd-qi", "aria-hidden": "true" }, q.icon), h("span", {}, q.label), q.badge ? h("span", { class: "pd-qb" }, q.badge) : null))) : null;

    // ---- Loan health A / B / C ----
    const HL = ui.hl;
    const st = k => { const rs = (HL || []).filter(r => r.grp === k); return { n: rs.length, bal: rs.reduce((s, r) => s + N(r.balance), 0) }; };
    const A = st("A"), B = st("B"), C = st("C"), all = A.bal + B.bal + C.bal || 1;
    const openHealth = g => env.openHealth && env.openHealth(g);
    const tile = (k, word, x) => h("button", { class: "pd-st pd-" + k, onclick: () => openHealth(k), title: groupLabel(k) },
      h("span", { class: "pd-stk" }, k + " \u00B7 " + word), h("b", {}, HL ? String(x.n) : "\u2026"), h("span", { class: "s" }, HL ? S(x.bal) : ""));
    const health = h("div", { class: "card pd-hlth" },
      h("div", { class: "pd-wh" }, h("b", {}, "Loan health"), h("span", {}, HL ? (A.n + B.n + C.n) + " loans \u00B7 " + S(A.bal + B.bal + C.bal) : "Loading\u2026")),
      h("div", { class: "pd-mix", "aria-hidden": "true" }, [["A", A], ["B", B], ["C", C]].map(([k, x]) => x.bal > 0 ? h("span", { class: "pd-" + k, style: "flex:" + Math.round(x.bal / all * 1000) }) : null)),
      h("div", { class: "pd-sts" }, tile("A", "Live", A), tile("B", "Arrears", B), tile("C", "NPA", C)));

    // ---- Call today: dues pending, the most first (A2, A3, B) ----
    const calls = (HL || []).filter(r => (r.grp === "A" && r.sub !== "A1") || r.grp === "B").filter(r => N(r.pending) > 0)
      .sort((a, b) => N(b.pending) - N(a.pending)).slice(0, 6);
    const pop = r => loanPop({ h, sb, niceError }, "detail", r, t, co.id);
    const call = h("div", { class: "pd-calls" },
      h("div", { class: "pd-wh" }, h("b", {}, "Call today"), env.openFollow && h("button", { class: "pd-all", onclick: () => env.openFollow() }, "Follow-up \u203A")),
      h("div", { class: "card pd-list" }, !HL ? h("div", { class: "s pd-empty" }, "Loading\u2026") : !calls.length ? h("div", { class: "s pd-empty" }, "No dues pending.") :
        calls.map(r => h("div", { class: "pd-c" },
          h("span", { class: "pd-av pd-" + r.grp, "aria-hidden": "true" }, r.sub || r.grp),
          h("button", { class: "pd-cn", onclick: () => pop(r) }, h("b", {}, r.customer), h("span", { class: "s" }, N(r.pending_dues) + " due" + (N(r.pending_dues) === 1 ? "" : "s") + " pending" + (r.last_paid ? " \u00B7 last paid " + r.last_paid.slice(8, 10) + "/" + r.last_paid.slice(5, 7) : " \u00B7 nothing paid yet"))),
          h("span", { class: "pd-amt" }, R(r.pending)),
          r.phone ? h("a", { class: "pd-tel", href: "tel:" + String(r.phone).replace(/[^\d+]/g, ""), "aria-label": "Call " + r.customer }, "\u260E") : null))));

    return h("div", { class: "pd" }, ui.err && h("div", { class: "err" }, ui.err), hero, bars, quick,
      wait ? h("button", { class: "card pd-wait", onclick: () => env.openApprove && env.openApprove() }, h("b", {}, wait + " temporary " + (wait === 1 ? "entry" : "entries") + " waiting"), h("span", {}, "Approve \u203A")) : null,
      health, call);
  };
}
