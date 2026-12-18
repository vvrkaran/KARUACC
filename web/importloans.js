// Import of the old DOS LOANS side (Settings > Import (old DOS) > Loans & collections; admin only; migration 049).
// The .DBF files are read here in the browser; only what is needed is sent to the import_loans_* functions.
// NOTHING IS POSTED: the old Common site's books (accounts import) already hold these loans and collections.
// Old layout (from the DOS program):
//   LINE    CODE, NAME, DESC                                  -> Line master
//   LNMAS   CODE, NAME, ID, AREA, CPHONE, ADD1-4, LINE, SITE   -> customers (CU0001 ...; old CODE / ID kept for searching)
//   LOAN    NO, DATE, PARTY, LTYPE (1 = every DAYS days, 2 = monthly), LAMOUNT, INTEREST, DAMT (documents), NODUES, FDATE (last due),
//           CAMOUNT (collected), OVER (x = closed), HEADLNO (the Common loan a branch share belongs to; = NO on the Common loan),
//           COMP (site), MEDNAME / MEDAMT, REMARKS / LNREMARKS, PAIDAMT (paid out), EFFDATE
//   LNDUES  NO, SNO, DATE, DUE                                -> dues of each loan (the Common loan's are imported)
//   LNPAY   NO, AMOUNT, ACCODE                                 -> payout lines (else the whole payout from Cash)
//   LRECP   DATE, SLNO, PMODE (2 cash, 3 bank), LOANNO, AMOUNT, SITE, TAILNO (branch share receipts), DESC
// Only the Common / own loans' receipts are imported; the branches' share receipts are compared, not imported (the app
// works out each branch's share from its share loan).
import { nf } from "./display.js";   // figures: Settings > Figures
export function makeLoansImport(env) {
  const { h, sb, state, render, niceError, readDbf, scaleFiles, mult } = env;
  const NEED = [["LINE", "lines (collection routes)"], ["LNMAS", "customers"], ["LOAN", "loans and branch share loans"], ["LNDUES", "dues of each loan"],
    ["LRECP", "collections (receipts)"]];
  const OPT = [["LNPAY", "payout lines (optional)"]];
  const s = v => String(v == null ? "" : v).trim();
  const N = v => Number(v) || 0;
  const M = n => nf(Math.round(N(n)));
  const M2 = n => nf(N(n), { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const fD = iso => (iso ? iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) : "");
  const r2 = x => Math.round(x * 100) / 100;

  // ---------- understand the files ----------
  function analyse(F, siteMap) {
    const miss = NEED.map(x => x[0]).filter(k => !F[k]);
    if (miss.length) return { error: "Choose these files too: " + miss.map(m => m + ".DBF").join(", ") };
    const cos = state.companies || [];
    const coOf = site => siteMap[site] ? cos.find(c => c.id === siteMap[site]) : null;
    const block = [], warn = [];                     // [{ t: title, items: [text] }]
    const add = (list, t, item) => { let g = list.find(x => x.t === t); if (!g) list.push(g = { t, items: [] }); if (item != null) g.items.push(item); };

    const lines = F.LINE.map(l => ({ code: s(l.CODE), name: s(l.NAME), desc: s(l.DESC) })).filter(l => l.code && l.name);
    const lineCodes = new Set(lines.map(l => l.code));
    const custs = F.LNMAS.map(m => ({ old_code: s(m.CODE), name: s(m.NAME), old_id: s(m.ID), area: s(m.AREA), phone: s(m.CPHONE),
      address: [m.ADD1, m.ADD2, m.ADD3, m.ADD4].map(s).filter(Boolean).join(", "), line: s(m.LINE), site: s(m.SITE) })).filter(c => c.old_code && c.name);
    const cust = Object.fromEntries(custs.map(c => [c.old_code, c]));
    custs.forEach(c => { if (c.line && !lineCodes.has(c.line)) add(warn, "Customers whose line is not in LINE.DBF (imported without a line)", c.name + " · line " + c.line); });

    const loans = F.LOAN.map(r => ({ no: s(r.NO), date: r.DATE, eff: r.EFFDATE, party: s(r.PARTY), ltype: N(r.LTYPE), days: N(r.DAYS), amt: N(r.LAMOUNT), int: N(r.INTEREST),
      doc: N(r.DAMT), ndues: N(r.NODUES), fdate: r.FDATE, camt: N(r.CAMOUNT), over: s(r.OVER).toLowerCase() === "x", head: s(r.HEADLNO) || s(r.NO), site: s(r.COMP),
      med: s(r.MEDNAME), medamt: N(r.MEDAMT), nar: [r.REMARKS, r.LNREMARKS].map(s).filter(Boolean).join(" · "), paid: N(r.PAIDAMT) })).filter(l => l.no);
    const byNo = Object.fromEntries(loans.map(l => [l.no, l]));
    const heads = loans.filter(l => l.head === l.no), kids = loans.filter(l => l.head !== l.no);
    const dues = {};
    for (const d of F.LNDUES) { const no = s(d.NO); (dues[no] ||= []).push({ sno: N(d.SNO), date: d.DATE, amt: N(d.DUE) }); }
    Object.values(dues).forEach(v => v.sort((a, b) => a.sno - b.sno));
    const pays = {};
    for (const p of F.LNPAY || []) { const no = s(p.NO); (pays[no] ||= []).push({ ledger_code: s(p.ACCODE).replace(/^0+(?=\d)/, ""), amount: N(p.AMOUNT) }); }
    const rc = F.LRECP.map((r, i) => ({ i, date: r.DATE, slno: N(r.SLNO), pmode: s(r.PMODE), loan: s(r.LOANNO), amt: N(r.AMOUNT), site: s(r.SITE), nar: s(r.DESC) }));

    // sites -> companies
    const sites = {};
    const st = site => (sites[site] ||= { site, heads: 0, kids: 0, amt: 0, coll: 0, rc: 0 });
    heads.forEach(l => { const x = st(l.site); x.heads++; x.amt += l.amt; });
    kids.forEach(l => { st(l.site).kids++; });
    custs.forEach(c => st(c.site));
    for (const x of Object.values(sites)) {
      const c = coOf(x.site); x.co = c;
      if (!c) add(block, "Old sites with no company in the app (choose one below)", "Site " + x.site);
      else if (x.heads && (c.company_type === "BRANCH" || c.business === "ACCOUNTS")) add(block, "Sites with loans whose company does not give loans", "Site " + x.site + " → " + c.name);
    }

    // loans
    const out = [];
    let nRc = 0, collTot = 0;
    const rcBy = {};
    for (const r of rc) (rcBy[r.loan] ||= []).push(r);
    for (const l of heads) {
      const c = coOf(l.site), p = cust[l.party], ds = dues[l.no] || [];
      const who = "Loan " + l.no + (p ? " · " + p.name : "");
      if (!p) add(block, "Loans whose customer is not in LNMAS.DBF", who + " · customer " + l.party);
      else if (siteMap[p.site] !== siteMap[l.site]) add(block, "Loans whose customer belongs to another company", who + " · customer site " + p.site + ", loan site " + l.site);
      if (!ds.length) add(block, "Loans with no dues in LNDUES.DBF", who);
      const dsum = r2(ds.reduce((a, d) => a + d.amt, 0));
      if (ds.length && Math.abs(dsum - l.amt) > 0.005) add(block, "Loans whose dues do not add up to the loan amount", who + " · loan " + M2(l.amt) + ", dues " + M2(dsum));
      if (ds.length && ds.length !== l.ndues) add(warn, "Loans whose number of dues differs from NODUES (the dues in LNDUES are used)", who + " · NODUES " + l.ndues + ", dues " + ds.length);
      if (ds.some(d => d.amt !== Math.round(d.amt))) add(warn, "Loans with dues in paise (kept as they are)", who);
      if (ds.some(d => d.date < l.date)) add(block, "Loans with a due before the loan date", who);
      if (l.eff && l.eff !== l.date) add(warn, "Loans whose effective date differs from the loan date (the loan date is used)", who + " · " + fD(l.date) + " / effective " + fD(l.eff));
      if (l.amt !== Math.round(l.amt)) add(block, "Loans with paise in the loan amount", who);
      const freq = l.ltype === 2 ? "MONTHLY" : "DAYS";
      if (freq === "DAYS" && !(l.days >= 1 && l.days <= 365)) add(block, "Loans with no number of days between dues", who + " · DAYS " + l.days);
      // branch share loans
      const ks = kids.filter(k => k.head === l.no);
      const shares = [];
      for (const k of ks) {
        const kc = coOf(k.site);
        if (!kc || kc.company_type !== "BRANCH" || !c || kc.parent_id !== c.id) add(block, "Branch share loans whose site is not a branch of the loan's company", who + " · share loan " + k.no + " site " + k.site);
        shares.push({ company_id: kc ? kc.id : null, old_no: k.no, loan_amount: k.amt, interest: k.int, documents: k.doc });
      }
      if (ks.length) {
        const sa = r2(ks.reduce((a, k) => a + k.amt, 0)), si = r2(ks.reduce((a, k) => a + k.int, 0));
        if (Math.abs(sa - l.amt) > 0.005) add(block, "Loans whose branch shares do not add up to the loan amount", who + " · loan " + M2(l.amt) + ", shares " + M2(sa));
        if (Math.abs(si - l.int) > 0.005) add(warn, "Loans whose branch interest does not add up to the loan's interest", who + " · " + M2(l.int) + " / " + M2(si));
      } else if (c && c.company_type === "COMMON") add(warn, "Common company loans with no branch shares (kept in the Common company only)", who);
      // receipts of this loan
      const rs = (rcBy[l.no] || []).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || a.pmode.localeCompare(b.pmode) || a.slno - b.slno);
      const coll = r2(rs.reduce((a, r) => a + r.amt, 0));
      rs.forEach(r => { if (r.date < l.date) add(block, "Collections dated before their loan", who + " · " + fD(r.date)); if (!(r.amt > 0)) add(block, "Collections with no amount", who + " · " + fD(r.date)); });
      if (Math.abs(coll - l.camt) > 0.005) add(warn, "Loans whose collected amount (CAMOUNT) differs from the receipts (the receipts are used)", who + " · CAMOUNT " + M2(l.camt) + ", receipts " + M2(coll));
      if (coll > l.amt + 0.005) add(warn, "Loans collected more than the loan amount", who + " · " + M2(coll - l.amt) + " more");
      if (l.over !== (coll >= l.amt - 0.005)) add(warn, "Loans whose closed mark (OVER) does not match what was collected (worked out again)", who + " · OVER " + (l.over ? "x" : "blank") + ", collected " + M2(coll) + " of " + M2(l.amt));
      // the branches' own share receipts: compared only
      if (ks.length) { const kr = r2(ks.reduce((a, k) => a + (rcBy[k.no] || []).reduce((b, r) => b + r.amt, 0), 0));
        if (Math.abs(kr - coll) > 0.5) add(warn, "Loans whose branch share receipts differ from the loan's receipts (branch receipts are not imported; the app shares each collection by the branch's share)", who + " · loan " + M2(coll) + ", branches " + M2(kr)); }
      nRc += rs.length; collTot += coll;
      const x = st(l.site); x.coll += coll; x.rc += rs.length;
      out.push({ old_no: l.no, l, c, p, freq, ds, shares, rs, coll, dsum,
        payouts: pays[l.no] && pays[l.no].length ? pays[l.no] : [{ ledger_code: null, amount: r2(l.amt - l.int - l.doc) }] });
    }
    const orphan = rc.filter(r => !byNo[r.loan]);
    if (orphan.length) { const g = {}; orphan.forEach(r => { (g[r.loan] ||= { n: 0, a: 0, site: r.site }); g[r.loan].n++; g[r.loan].a += r.amt; });
      Object.entries(g).forEach(([no, v]) => add(warn, "Receipts for loans that are not in LOAN.DBF (left out)", "Loan " + no + " · site " + v.site + " · " + v.n + " receipts · " + M2(v.a))); }
    const kidNo = new Set(kids.map(k => k.no));
    const unknownHead = kids.filter(k => !byNo[k.head]);
    unknownHead.forEach(k => add(block, "Branch share loans whose Common loan is not in LOAN.DBF", "Share loan " + k.no + " · Common loan " + k.head));
    const bankRc = out.reduce((n, x) => n + x.rs.filter(r => r.pmode !== "2").length, 0);
    const otherPm = out.reduce((n, x) => n + x.rs.filter(r => r.pmode !== "2" && r.pmode !== "3").length, 0);
    if (otherPm) add(warn, "Receipts paid in neither Cash (2) nor Bank (3): taken as Bank", otherPm + " receipts");
    const custSites = new Set(heads.map(l => l.site));
    const custIn = custs.filter(c => custSites.has(c.site) || (coOf(c.site) && coOf(c.site).business !== "ACCOUNTS" && coOf(c.site).company_type !== "BRANCH"));
    const custOut = custs.filter(c => !custIn.includes(c));
    if (custOut.length) add(warn, "Customers of a company that does not give loans (left out)", custOut.length + " customers (site " + [...new Set(custOut.map(c => c.site))].join(", ") + ")");
    return { lines, custs: custIn, loans: out, kids: kids.length, kidNo, rcAll: rc.length, nRc, collTot, bankRc, orphan: orphan.length,
      sites: Object.values(sites).sort((a, b) => a.site.localeCompare(b.site, undefined, { numeric: true })), block, warn };
  }

  // ---------- compare the app with the files ----------
  function compare(a, rows) {
    const by = Object.fromEntries(rows.map(r => [r.old_no, r]));
    const list = a.loans.map(x => {
      const n = by[x.old_no], l = x.l, diff = [];
      const ck = (name, o, v, money) => { if (money ? Math.abs(N(o) - N(v)) > 0.005 : String(o) !== String(v)) diff.push(name); };
      if (!n) diff.push("not in the app");
      else {
        ck("loan amount", l.amt, n.loan_amount, 1); ck("interest", l.int, n.interest, 1); ck("loan date", l.date, n.loan_date);
        ck("dues", x.ds.length, n.n_dues); ck("dues total", x.dsum, n.dues_total, 1);
        ck("first due", x.ds[0] && x.ds[0].date, n.first_due); ck("last due", x.ds.length && x.ds[x.ds.length - 1].date, n.last_due);
        ck("collected", x.coll, n.collected, 1); ck("receipts", x.rs.length, n.receipts);
        ck("branch shares", x.shares.length, n.shares); ck("shares total", r2(x.shares.reduce((s2, k) => s2 + k.loan_amount, 0)), n.shares_total, 1);
        ck("closed", l.over ? "CLOSED" : "ACTIVE", n.status);
      }
      return { x, n, diff };
    });
    return { list, ok: list.filter(r => !r.diff.length).length, extra: rows.filter(r => !a.loans.some(x => x.old_no === r.old_no)) };
  }
  function csv(a, cmp) {
    const q = v => { const t = String(v == null ? "" : v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
    const head = ["Old loan no", "App loan no", "Customer", "Old customer code", "Site", "Loan date", "Loan amount (old)", "Loan amount (app)", "Interest (old)", "Interest (app)",
      "Dues (old)", "Dues (app)", "Dues total (old)", "Dues total (app)", "First due", "Last due", "Collected (old)", "Collected (app)", "Receipts (old)", "Receipts (app)",
      "Balance (old)", "Balance (app)", "Closed (old)", "Status (app)", "Branch shares", "Match", "Differences"];
    const rows = cmp.list.map(({ x, n, diff }) => [x.old_no, n && n.loan_no, x.p && x.p.name, x.l.party, x.l.site, x.l.date, x.l.amt, n && n.loan_amount, x.l.int, n && n.interest,
      x.ds.length, n && n.n_dues, x.dsum, n && n.dues_total, n && n.first_due, n && n.last_due, x.coll, n && n.collected, x.rs.length, n && n.receipts,
      r2(x.l.amt - x.coll), n && r2(N(n.loan_amount) - N(n.collected)), x.l.over ? "x" : "", n && n.status, x.shares.length, diff.length ? "NO" : "yes", diff.join("; ")]);
    const blob = new Blob(["\ufeff" + [head, ...rows].map(r => r.map(q).join(",")).join("\r\n")], { type: "text/csv" });
    const u = URL.createObjectURL(blob), el = h("a", { href: u, download: "loans-import-check.csv" });
    document.body.appendChild(el); el.click(); el.remove(); setTimeout(() => URL.revokeObjectURL(u), 2000);
  }

  // ---------- run ----------
  async function run(ui) {
    const a = ui.a; ui.busy = true; ui.err = ""; ui.log = []; ui.cmp = null;
    const log = t => { ui.log.push(t); render(); };
    try {
      const companies = [...new Set(a.loans.map(x => x.c.id).concat(a.custs.map(c => ui.siteMap[c.site]).filter(Boolean)))];
      log("Removing an earlier loans import, adding lines and customers...");
      const { data: st, error: e1 } = await sb.rpc("import_loans_start", { p: { confirm: ui.confirm.trim(), companies,
        lines: a.lines, parties: a.custs.filter(c => ui.siteMap[c.site]).map(c => ({ ...c, company_id: ui.siteMap[c.site] })) } });
      if (e1) throw e1;
      log(`Lines: ${st.lines_new} new. Customers: ${st.parties_new} new, ${st.parties_updated} updated.`);
      const ids = {};
      for (let i = 0; i < a.loans.length; i += 40) {
        const part = a.loans.slice(i, i + 40).map(x => ({ old_no: x.old_no, company_id: x.c.id, party_id: st.parties[x.l.party], loan_date: x.l.date,
          frequency: x.freq, every_days: x.freq === "DAYS" ? x.l.days : null, loan_amount: x.l.amt, interest: x.l.int, documents: x.l.doc,
          mediator_name: x.l.med, mediator_amount: x.l.medamt, narration: x.l.nar, dues: x.ds.map(d => [d.date, d.amt]), payouts: x.payouts, shares: x.shares }));
        const { data, error } = await sb.rpc("import_loans_batch", { p_loans: part });
        if (error) throw error;
        Object.assign(ids, data);
        log(`Loans: ${Math.min(i + 40, a.loans.length)} of ${a.loans.length} saved`);
      }
      const { data: hd, error: eh } = await sb.rpc("get_heads", { p_keys: ["cash"] });
      if (eh) throw eh;
      const byCo = {};
      for (const x of a.loans) for (const r of x.rs) (byCo[x.c.id] ||= []).push({ loan_id: ids[x.old_no], date: r.date, amount: r.amt,
        ledger_id: r.pmode === "2" || ui.bank === "cash" ? hd.cash : ui.bank, narration: r.nar || null, _k: r.date + "|" + r.pmode + "|" + String(r.slno).padStart(5, "0") });
      let done = 0;
      for (const [cid, rows] of Object.entries(byCo)) {
        rows.sort((p, q) => (p._k < q._k ? -1 : p._k > q._k ? 1 : 0)).forEach(r => delete r._k);
        for (let i = 0; i < rows.length; i += 400) {
          const { error } = await sb.rpc("import_loans_collections", { p_company: cid, p_rows: rows.slice(i, i + 400) });
          if (error) throw error;
          done += Math.min(400, rows.length - i); log(`Collections: ${done} of ${a.nRc} saved`);
        }
      }
      const { error: ef } = await sb.rpc("import_loans_finish"); if (ef) throw ef;
      log("Checking every loan against the files...");
      await check(ui);
      log("Finished.");
      ui.confirm = "";
    } catch (e) { ui.err = niceError(e); }
    ui.busy = false; render();
  }
  async function check(ui) {
    const { data, error } = await sb.rpc("import_loans_verify");
    if (error) { ui.err = niceError(error); render(); return; }
    ui.cmp = compare(ui.a, data || []); render();
  }

  // ---------- page ----------
  return function loansImportPage(ui) {
    ui.files ||= {}; ui.names ||= []; ui.siteMap ||= null; ui.log ||= [];
    const cos = state.companies || [];
    if (!ui.banks) { ui.banks = []; sb.from("ledger_accounts").select("id,name").eq("kind", "Bank").eq("active", true).order("name").then(({ data }) => { ui.banks = data || []; render(); }); }
    const reanalyse = () => {
      if (!ui.siteMap) { ui.siteMap = {}; }
      const F = scaleFiles(ui.files); ui.aMult = mult();
      const pre = analyse(F, ui.siteMap);
      if (!pre.error) for (const x of pre.sites) if (!(x.site in ui.siteMap)) { const c = cos.find(c => String(c.old_code || "") === x.site); ui.siteMap[x.site] = c ? c.id : ""; }
      ui.a = analyse(F, ui.siteMap); ui.cmp = null;
    };
    if (ui.a && ui.aMult !== mult()) reanalyse();
    const pick = h("input", { type: "file", multiple: true, accept: ".dbf,.DBF", onchange: async e => {
      ui.err = ""; ui.log = [];
      for (const f of e.target.files) {
        if (/\(\d+\)\.DBF$/i.test(f.name) || /\s/.test(f.name.trim())) continue;
        const k = f.name.toUpperCase().replace(/\.DBF$/, "");
        if (![...NEED, ...OPT].some(x => x[0] === k)) continue;
        try { ui.files[k] = readDbf(await f.arrayBuffer()); if (!ui.names.includes(f.name)) ui.names.push(f.name); } catch (er) { ui.err = f.name + " could not be read"; }
      }
      reanalyse(); render();
    } });
    const a = ui.a && !ui.a.error ? ui.a : null;
    const needBank = a && a.bankRc > 0;
    const canRun = a && !ui.busy && !a.block.length && (!needBank || ui.bank) && ui.confirm === "IMPORT LOANS";
    const group = (g, bad) => h("details", { class: "imp-iss" + (bad ? " bad" : "") }, h("summary", {}, (bad ? "✕ " : "• ") + g.t + " — " + g.items.length),
      h("div", { class: "imp-items" }, g.items.slice(0, 200).map(t => h("div", {}, t)), g.items.length > 200 && h("div", { class: "s" }, "... and " + (g.items.length - 200) + " more")));

    return h("div", {},
      h("div", { class: "card" },
        h("div", {}, "Choose these files from the SAME folder you imported the accounts from (all at once):"),
        h("div", { class: "imp-kv", style: "margin:6px 0" }, [...NEED, ...OPT].map(([k, t]) => [h("b", { style: ui.files[k] ? "color:var(--good)" : "" }, (ui.files[k] ? "✓ " : "") + k + ".DBF"), h("span", { class: "s" }, t)])),
        h("div", { class: "s", style: "margin:6px 0 10px" }, "Import the accounts first (the companies come from there). The files are read on this computer only; nothing is imported until you press the button at the end. Nothing is posted to the books: the imported accounts already hold these loans and collections."),
        pick,
        ui.names.length > 0 && h("div", { class: "s", style: "margin-top:8px" }, "Read: " + ui.names.join(", ")),
        ui.a && ui.a.error && h("div", { class: "warn" }, ui.a.error),
        h("div", { class: "row", style: "margin-top:8px" }, h("button", { class: "btn sec", onclick: () => { if (!ui.a || ui.a.error) { ui.err = "Choose the files first, so the app can compare."; render(); return; } check(ui); } }, "Check the app against the files"))),
      ui.err && h("div", { class: "err" }, ui.err),

      a && [
        h("div", { class: "card" }, h("h3", {}, "What was found"),
          h("div", { class: "imp-kv" },
            h("span", {}, "Lines"), h("b", {}, String(a.lines.length)),
            h("span", {}, "Customers"), h("b", {}, String(a.custs.length)),
            h("span", {}, "Loans"), h("b", {}, a.loans.length + " (+ " + a.kids + " branch share loans) · " + M(a.loans.reduce((t, x) => t + x.l.amt, 0))),
            h("span", {}, "Closed / running"), h("b", {}, a.loans.filter(x => x.coll >= x.l.amt - 0.005).length + " closed · " + a.loans.filter(x => x.coll < x.l.amt - 0.005).length + " running · balance " + M(a.loans.reduce((t, x) => t + x.l.amt - x.coll, 0))),
            h("span", {}, "Collections"), h("b", {}, a.nRc + " receipts · " + M(a.collTot) + " (" + (a.nRc - a.bankRc) + " cash, " + a.bankRc + " bank); " + (a.rcAll - a.nRc) + " branch share / other receipts not imported"))),

        h("div", { class: "card" }, h("h3", {}, "1. Companies"),
          h("div", { class: "s" }, "Each old site goes to the company the accounts import made for it (matched by the old site code)."),
          h("table", { class: "lr-t imp-sites" }, h("thead", {}, h("tr", {}, ["Site", "Company in the app", "Loans", "Share loans", "Loan amount", "Collected", "Receipts"].map(t => h("th", {}, t)))),
            h("tbody", {}, a.sites.map(x => { const sel = h("select", { onchange: e => { ui.siteMap[x.site] = e.target.value; reanalyse(); render(); } },
                h("option", { value: "" }, "— choose —"), cos.map(c => h("option", { value: c.id }, c.name + " (" + c.code + ")" + (c.old_code ? " · old site " + c.old_code : ""))));
              sel.value = ui.siteMap[x.site] || "";
              return h("tr", {}, h("td", {}, x.site), h("td", {}, sel), h("td", { class: "n" }, x.heads || ""), h("td", { class: "n" }, x.kids || ""),
                h("td", { class: "n" }, x.amt ? M(x.amt) : ""), h("td", { class: "n" }, x.coll ? M(x.coll) : ""), h("td", { class: "n" }, x.rc || "")); })))),

        h("div", { class: "card" }, h("h3", {}, "2. Checks"),
          !a.block.length && !a.warn.length && h("div", { class: "ok" }, "No problems found."),
          a.block.length > 0 && h("div", { class: "err" }, "These must be fixed (in the old program, or by choosing the companies above) before importing:"),
          a.block.map(g => group(g, true)),
          a.warn.length > 0 && h("div", { class: "s", style: "margin:8px 0 4px" }, "For your information (the import goes ahead; open each to see the loans):"),
          a.warn.map(g => group(g, false))),

        h("div", { class: "card" }, h("h3", {}, "3. Where the bank receipts go"),
          needBank ? [h("div", { class: "s" }, a.bankRc + " receipts were paid into the bank (PMODE 3). The old files do not say which bank: choose the bank book they go to."),
            (() => { const sel = h("select", { onchange: e => { ui.bank = e.target.value; render(); } }, h("option", { value: "" }, "— choose Cash or a bank book —"), h("option", { value: "cash" }, "Cash (put every receipt in the Cash book)"), ui.banks.map(b => h("option", { value: b.id }, b.name)));
              sel.value = ui.bank || ""; return sel; })()]
            : h("div", { class: "s" }, "All receipts were paid in cash.")),

        h("div", { class: "card imp-danger" }, h("h3", {}, "4. Import"),
          h("div", {}, h("b", {}, "An earlier loans import is removed first "), "(its loans and collections; customers are kept and updated). Loans and collections typed in the app stay. Imported loans and their collection days are read only in the app, because their accounts entries are already in the books."),
          h("label", {}, "Type IMPORT LOANS to confirm"),
          h("input", { value: ui.confirm || "", style: "max-width:240px", oninput: e => { const was = ui.confirm === "IMPORT LOANS"; ui.confirm = e.target.value.trim(); if (was !== (ui.confirm === "IMPORT LOANS")) render(); } }),
          h("div", { class: "row", style: "margin-top:12px" }, h("button", { class: "btn danger-btn", disabled: !canRun, onclick: () => run(ui) }, ui.busy ? "Importing..." : "Import loans and collections")),
          ui.log.length > 0 && h("div", { class: "imp-log" }, ui.log.map(t => h("div", {}, t)))),

        ui.cmp && (() => { const c = ui.cmp, bad = c.list.filter(r => r.diff.length);
          const tot = k => c.list.reduce((t, r) => t + N(r.n && r.n[k]), 0);
          return h("div", { class: "card" }, h("h3", {}, "Result: every loan, old files vs the app"),
            h("div", { class: bad.length ? "err" : "ok" }, c.ok + " of " + c.list.length + " loans match in every figure" + (bad.length ? " · " + bad.length + " differ" : " ✓")),
            h("table", { class: "lr-t imp-sum" }, h("thead", {}, h("tr", {}, ["", "Loans", "Loan amount", "Collected", "Balance", "Receipts"].map(t => h("th", { class: t ? "n" : "" }, t)))),
              h("tbody", {},
                h("tr", {}, h("td", {}, "Old files"), h("td", { class: "n" }, a.loans.length), h("td", { class: "n" }, M(a.loans.reduce((t, x) => t + x.l.amt, 0))), h("td", { class: "n" }, M(a.collTot)),
                  h("td", { class: "n" }, M(a.loans.reduce((t, x) => t + x.l.amt, 0) - a.collTot)), h("td", { class: "n" }, a.nRc)),
                h("tr", {}, h("td", {}, "The app"), h("td", { class: "n" }, c.list.filter(r => r.n).length), h("td", { class: "n" }, M(tot("loan_amount"))), h("td", { class: "n" }, M(tot("collected"))),
                  h("td", { class: "n" }, M(tot("loan_amount") - tot("collected"))), h("td", { class: "n" }, tot("receipts"))))),
            c.extra.length > 0 && h("div", { class: "warn" }, c.extra.length + " imported loans in the app are not in these files (an import from other files?)."),
            bad.length > 0 && h("div", { class: "imp-items" }, bad.slice(0, 100).map(r => h("div", {}, "Loan " + r.x.old_no + (r.x.p ? " · " + r.x.p.name : "") + ": " + r.diff.join(", ")))),
            h("div", { class: "row", style: "margin-top:8px" }, h("button", { class: "btn", onclick: () => csv(a, c) }, "Download the full list (CSV)"),
              h("span", { class: "s" }, "One line per loan with the old and the app figures side by side, to check in Excel.")),
            h("div", { class: "s", style: "margin-top:6px" }, "Then open Work > Loan reports (Loan status, Collections) and compare with the old program's reports. Search a loan in Loans by its old number."));
        })()]);
  };
}
