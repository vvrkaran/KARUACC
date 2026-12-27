import { gate } from "./leave.js";   // the run button says why it cannot run
import { dcWords, nf } from "./display.js";
import { makeLoansImport, fixesCsv } from "./importloans.js";
import { dateBox } from "./datebox.js";
// FULL import from the old DOS program (admin only; owner: one import, not Accounts and Loans apart). ONE pick of every .DBF
// file of one folder, ONE button: everything of the workspace except the companies is cleared (import_full_start, migration 057),
// then the accounts (this file) and the loans and collections (importloans.js runAfterAccounts).
// The .DBF files are read here in the browser; nothing is uploaded anywhere except into the database
// through the import_* functions (migrations 018, 033, 049, 057). Files: NEED below (COMPANY = the year, SITEMAS = the companies)
// and the loans files (importloans.js NEED / OPT; all or none: a folder without loans imports the accounts only).
// LEDGER VTYPE / TRNO = the old link: VTYPE 1 = a loan's lines (TRNO = the loan number), VTYPE 3 = a site's collection day
// total; kept on each line as voucher_lines.old_link ('L:<no>' / 'C:<date>') so a later edit of that loan / day replaces them.
// A file saved as a copy ("ACMAST (2).DBF") is left out, so two copies can never be mixed.
// SITEMAS: CODE = the old site, PARENTCOMP = the site it is a branch of (a site with branches = Common company; "I" or empty
// = a company on its own). New companies get a short code from their name (TANJORE → TANJ; see fromName; else C1, C1B1, I1 ...),
// companies on their own I1, I2 ...; the old site code is kept in companies.old_code.
// Old layout: ACBAL / LEDGER rows carry a SITE = the company. LEDGER: ACCODE = the cash / bank book, ACC = the other account,
// TRTYPE 1 = the other account is debited (money paid out of the book), 2 = credited (money received).
export function makeImportPage(env) {
  const { h, sb, state, render, niceError } = env;

  // ---------- reading a .DBF file ----------
  function readDbf(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf), dec = new TextDecoder("latin1");
    const n = dv.getUint32(4, true), hlen = dv.getUint16(8, true), rlen = dv.getUint16(10, true);
    const fields = []; let pos = 32, off = 1;
    while (pos + 32 <= hlen && u8[pos] !== 0x0d) {
      const name = dec.decode(u8.subarray(pos, pos + 11)).replace(/\0.*$/s, "").trim();
      fields.push({ name, type: String.fromCharCode(u8[pos + 11]), len: u8[pos + 16], dec: u8[pos + 17], off });
      off += u8[pos + 16]; pos += 32;
    }
    const rows = [];
    for (let i = 0; i < n; i++) {
      const base = hlen + i * rlen; if (base + rlen > u8.length) break;
      if (u8[base] === 0x2a) continue;                       // deleted record
      const r = {};
      for (const f of fields) {
        const s = dec.decode(u8.subarray(base + f.off, base + f.off + f.len));
        if (f.type === "N" || f.type === "F") { const t = s.trim(); r[f.name] = t === "" ? null : Number(t); }
        else if (f.type === "D") { const t = s.trim(); r[f.name] = t.length === 8 ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}` : null; }
        else if (f.type === "L") r[f.name] = /[YyTt]/.test(s);
        else r[f.name] = s.replace(/\0/g, "").trimEnd();
      }
      rows.push(r);
    }
    return rows;
  }
  // The old program kept amounts with a zero (or more) cut off: every money field of the old files is multiplied by
  // the factor typed on the Import screen (1 = as in the files). Shared by the Accounts and the Loans tabs.
  const MONEY = { ACBAL: ["ACOPBAL", "CLBAL"], LEDGER: ["TRAMOUNT"], LOAN: ["LAMOUNT", "INTEREST", "DAMT", "CAMOUNT", "MEDAMT", "PAIDAMT"],
    LNDUES: ["DUE"], LNPAY: ["AMOUNT"], LRECP: ["AMOUNT"] };
  const mult = () => { const m = Number((state.ui.import || {}).mult); return m > 0 ? m : 1; };
  const scaleFiles = files => { const k = mult(); if (k === 1) return files;
    return Object.fromEntries(Object.entries(files).map(([n, rows]) => [n, !MONEY[n] ? rows : rows.map(r => { const o = { ...r };
      for (const f of MONEY[n]) if (typeof o[f] === "number") o[f] = Math.round(o[f] * k * 100) / 100; return o; })])); };
  // the name shown for a site: an existing company's own name, else the name typed for the new one
  const coName = site => { const ui = state.ui.import || {}, m = ui.map[site], c = ui.mode !== "add" && m.id && (state.companies || []).find(x => x.id === m.id); return c ? c.name : m.name; };
  const loansImport = makeLoansImport({ h, sb, state, render, niceError, readDbf, scaleFiles, mult });   // the loans part
  const code = v => String(v == null ? "" : v).trim().replace(/^0+(?=\d)/, "");
  const r2 = x => Math.round(x * 100) / 100;
  const fmt = n => (n < 0 ? "-" : "") + nf(Math.abs(n), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtD = iso => iso ? iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) : "";

  // the chart line suggested for each old group (from its name); the admin can change it before importing
  const suggestChart = g => {
    const n = g.name.toUpperCase();
    if (/EXPENS/.test(n)) return "8";
    if (/INCOME|SALES|RECEIPT/.test(n)) return "7";
    if (/CAPITAL|PROFIT/.test(n)) return "5";
    if (/FIXED/.test(n)) return "2";
    if (/DEPOSIT|LONG/.test(n)) return "4";
    if (/LOAN|CREDITOR|PAYABLE/.test(n)) return "3";
    if (g.type === 2) return g.side === "DR" ? "8" : "7";
    return "1";                                            // bank, cash, advances, debtors
  };
  const HEADS = [["cash", /^CASH\b/], ["loan", /^LOAN\b/], ["interest", /^INT/], ["documents", /^DOC/], ["collections", /^COLL/],
    ["mediator_commission", /^MEDIAT/], ["loan_writeoff", /^PENDING|WRITE.?OFF/]];   // the old "Pending loans A/c" IS the write-off account (migration 154)
  const HEAD_LABEL = { cash: "Cash", loan: "Loan", interest: "Interest", documents: "Document charges", collections: "Collections",
    mediator_commission: "Mediator commission", loan_writeoff: "Loan write-off (Pending loans)" };

  // the files this import reads (shown on the screen); the loans files come with the loans import
  const NEED = [["COMPANY", "the financial year"], ["SITEMAS", "companies: Common, its branches, companies on their own"],
    ["GROUP", "account groups"], ["ACMAST", "accounts"], ["ACBAL", "opening and closing balances"], ["LEDGER", "cash and bank book entries"]];
  const TYPE_LABEL = { COMMON: "Common company", BRANCH: "Branch", INDIVIDUAL: "Company on its own" };

  // ---------- understand the files ----------
  function analyse(files, dup = "copy") {
    const need = NEED.map(x => x[0]), miss = need.filter(k => !files[k]);
    if (miss.length) return { error: "Choose these files too: " + miss.map(m => m + ".DBF").join(", ") };
    const groups = files.GROUP.map(g => ({ code: code(g.CODE), name: (g.G_NAME || "").trim(), side: g.CR === 1 && g.DR !== 1 ? "CR" : "DR",
      type: g.TYPE, schedule: g.SCHEDULE === 1, address: g.WADD === 1 })).filter(g => g.code && g.name);
    groups.forEach(g => { g.chart = suggestChart(g); });
    const accounts = files.ACMAST.map(a => ({ code: code(a.CODE), name: (a.NAME || "").trim(), group: code(a.GROUP),
      kind: (a.TNGST || "").toUpperCase().includes("BANK") ? "Bank" : "Normal",
      add1: a.ADD1, add2: a.ADD2, add3: a.ADD3, phone: a.PHONE, cell: a.CELL, pincode: a.PINCODE })).filter(a => a.code && a.name);
    const acc = Object.fromEntries(accounts.map(a => [a.code, a]));
    const heads = {};
    for (const [k, re] of HEADS) { const a = accounts.filter(x => Number(x.code) <= 8).find(x => re.test(x.name.toUpperCase())); if (a) heads[k] = a.code; }
    const problems = [], fixes = [];   // fixes: entries left out (importloans.js fixesCsv)
    const badGroup = accounts.filter(a => !groups.some(g => g.code === a.group));
    if (badGroup.length) problems.push(badGroup.length + " account(s) have a group that is not in GROUP.DBF: " + badGroup.map(a => a.name).join(", "));
    // SAME NAME TWICE (owner: "Urgent.. In Import -> suggest alternate actions (like adding text as copy) instead of stopping
    // it"): account names must be unique in the app, so the LATER account (by its place in ACMAST) gets a new name, chosen on
    // the screen (ui.dup): "copy" NAME (2), (3) … (DEFAULT) · "code" NAME (old code) · "stop" refuse as before. Both accounts
    // are imported with their own code, balances and entries; each rename is in the "skip or correct" list (download).
    const dupName = accounts.filter((a, i) => accounts.findIndex(b => b.name.toLowerCase() === a.name.toLowerCase()) !== i);
    if (dupName.length && dup === "stop") problems.push("Two accounts have the same name: " + dupName.map(a => a.name).join(", "));
    else if (dupName.length) {
      const taken = new Set(accounts.map(a => a.name.toLowerCase()));
      for (const a of dupName) {
        let nn = a.name + " (" + a.code + ")";
        if (dup !== "code" || taken.has(nn.toLowerCase())) { let k = 2; while (taken.has((a.name + " (" + k + ")").toLowerCase())) k++; nn = a.name + " (" + k + ")"; }
        taken.add(nn.toLowerCase());
        fixes.push({ file: "ACMAST", rec: "Account " + a.code, what: "Renamed: another account has the same name", detail: a.name + " → " + nn });
        a.oldName = a.name; a.name = nn;
      }
    }

    // entries and balances per site (= company)
    const sites = {};
    const site = s => (sites[s] ||= { site: s, opening: {}, closing: {}, moves: {}, entries: [] });
    for (const b of files.ACBAL) { const s = site(String(b.SITE).trim()), c = code(b.CODE); s.opening[c] = r2((s.opening[c] || 0) + (b.ACOPBAL || 0)); s.closing[c] = r2((s.closing[c] || 0) + (b.CLBAL || 0)); }
    let minD = null, maxD = null;
    files.LEDGER.forEach((r, i) => {
      const s = site(String(r.SITE).trim()), book = code(r.ACCODE), other = code(r.ACC), amt = r2(r.TRAMOUNT || 0);
      const nar = [r.TRDESC, r.TRDESC1].map(x => (x || "").trim()).filter(Boolean).join(" ");
      const vt = String(r.VTYPE == null ? "" : r.VTYPE).trim(), trno = String(r.TRNO == null ? "" : r.TRNO).trim();
      const link = vt === "1" && trno ? "L:" + trno : vt === "3" && r.TRDATE ? "C:" + r.TRDATE : null;
      const sno = String(r.SNO == null ? "" : r.SNO).trim();
      // an entry with NO AMOUNT changes nothing (owner: "it should ignore those records, keep a log"): left out, in the log
      if (!(amt > 0)) { fixes.push({ file: "LEDGER", rec: "Entry " + (i + 1), what: "Left out: no amount",
        detail: ["Site " + String(r.SITE).trim(), r.TRDATE ? fmtD(r.TRDATE) : "no date", (acc[book] || {}).name || book, (acc[other] || {}).name || other, nar].filter(Boolean).join(" · ") }); return; }
      s.entries.push({ i, date: r.TRDATE, book, other, dir: r.TRTYPE === 1 ? "OUT" : "IN", amt, nar, link, vt, trno, sno });
      const sg = r.TRTYPE === 1 ? 1 : -1;
      s.moves[other] = r2((s.moves[other] || 0) + sg * amt); s.moves[book] = r2((s.moves[book] || 0) - sg * amt);
      if (!acc[book] || !acc[other]) problems.push("Entry " + (i + 1) + " uses an account code that is not in ACMAST.DBF");
      if (book === other) problems.push("Entry " + (i + 1) + " has the same account on both sides");
      if (!r.TRDATE) problems.push("Entry " + (i + 1) + " has no date");
      if (r.TRDATE && (!minD || r.TRDATE < minD)) minD = r.TRDATE;
      if (r.TRDATE && (!maxD || r.TRDATE > maxD)) maxD = r.TRDATE;
    });
    // companies from SITEMAS: a site with branches is COMMON, a site whose PARENTCOMP is another site is its BRANCH
    const sm = files.SITEMAS.map(x => ({ site: String(x.CODE || "").trim(), name: (x.NAME || "").trim(), parent: String(x.PARENTCOMP || "").trim(), ord: x.ORD || 0 })).filter(x => x.site);
    const smap = Object.fromEntries(sm.map(x => [x.site, x]));
    for (const x of Object.keys(sites)) if (!smap[x]) problems.push("Site " + x + " has entries or balances but is not in SITEMAS.DBF");
    for (const x of sm) {
      const s = site(x.site); s.name = x.name; s.ord = x.ord;
      s.parentSite = x.parent && x.parent !== x.site && smap[x.parent] ? x.parent : "";
    }
    for (const s of Object.values(sites)) {
      s.ord = s.ord || 0;
      s.type = s.parentSite ? "BRANCH" : Object.values(sites).some(b => b.parentSite === s.site) ? "COMMON" : "INDIVIDUAL";
      if (s.parentSite && smap[s.parentSite].parent && smap[smap[s.parentSite].parent]) problems.push("Site " + s.site + " is a branch of site " + s.parentSite + ", which is itself a branch");
    }
    const bySite = (a, b) => (a.ord - b.ord) || (a.site.length - b.site.length) || a.site.localeCompare(b.site);
    const all = Object.values(sites), list = [];
    for (const c of all.filter(s => s.type === "COMMON").sort(bySite)) list.push(c, ...all.filter(s => s.parentSite === c.site).sort(bySite));
    list.push(...all.filter(s => s.type === "INDIVIDUAL").sort(bySite));
    // COMMON VOUCHERS (old menu "Common Vouchers", migration 058): a VTYPE '#' line of a Common site and the VTYPE '+' lines
    // of its branches with the same date, TRNO and SNO (same book) are its branch split; the '#' line takes them as
    // splits (the app then writes the branch lines itself) and the '+' lines are not imported on their own.
    // A split that does not add up to the line is left as it is (both kept as plain lines).
    let nCommon = 0;
    for (const c of list.filter(x => x.type === "COMMON")) {
      const brs = list.filter(x => x.parentSite === c.site), pool = {};
      for (const b of brs) for (const e of b.entries) if (e.vt === "+") (pool[e.date + "|" + e.trno + "|" + e.sno + "|" + e.book] ||= []).push({ b, e });
      for (const e of c.entries) {
        if (e.vt !== "#") continue;
        const m = pool[e.date + "|" + e.trno + "|" + e.sno + "|" + e.book] || [];
        if (!m.length || m.some(x => x.e.dir !== e.dir) || Math.abs(r2(m.reduce((t, x) => t + x.e.amt, 0)) - e.amt) >= 0.005) continue;
        e.splits = m.map(x => ({ site: x.b.site, other: x.e.other, amt: x.e.amt }));
        for (const x of m) x.e.inSplit = true;
        nCommon++;
      }
    }
    for (const s of list) {
      const codes = new Set([...Object.keys(s.closing), ...Object.keys(s.moves)]);
      s.check = [...codes].map(c => ({ code: c, name: acc[c] ? acc[c].name : "?", open: s.opening[c] || 0, moves: s.moves[c] || 0, close: s.closing[c] || 0 }))
        .map(x => ({ ...x, ok: Math.abs(r2(x.open + x.moves) - x.close) < 0.01 }));
      const books = {};
      for (const e of s.entries) {
        if (e.inSplit) continue;
        if (e.book !== heads.cash && (!acc[e.book] || acc[e.book].kind !== "Bank")) problems.push("Site " + s.site + ": " + (acc[e.book] ? acc[e.book].name : e.book) + " is used as a cash/bank book but is not marked BANK VCHER");
        books[e.date + "|" + e.book] = true;
      }
      s.vouchers = Object.keys(books).length;
      s.openTotal = r2(Object.values(s.opening).reduce((x, y) => x + y, 0));
    }
    const co = files.COMPANY && files.COMPANY[0];
    const year = { start: (co && co.DATE1) || "", end: (co && co.DATE2) || "" };
    return { groups, accounts, acc, heads, sites: list, problems: [...new Set(problems)], fixes, year, minD, maxD, nCommon, dupN: dupName.length };
  }

  // ---------- run ----------
  async function run(ui) {
    const a = ui.a; ui.busy = true; ui.err = ""; ui.log = []; ui.result = null;
    const log = t => { ui.log.push(t); render(); };
    try {
      const add = ui.mode === "add";
      log(add ? "Adding the companies, the new groups and accounts and the opening balances (nothing is removed)..."
        : "Clearing all data (except the companies) and creating groups, accounts, companies and opening balances...");
      const companies = a.sites.map(s => { const m = add ? { ...ui.map[s.site], id: "" } : ui.map[s.site];
        // an existing company keeps its own name and short code (the owner may have renamed them for reading)
        const was = m.id && (state.companies || []).find(c => c.id === m.id);
        return { site: s.site, id: m.id || null, name: was ? was.name : m.name, code: was ? was.code : m.code, type: s.type, parent_site: s.parentSite || null,
          business: s.type === "INDIVIDUAL" ? m.business : "LOANS", opening: Object.entries(s.opening).map(([c, v]) => ({ code: c, amount: v })) }; });
      const { data: st, error: e1 } = await sb.rpc(add ? "import_add_start" : "import_full_start", { p: { confirm: ui.confirm.trim(), year: ui.year, heads: a.heads,
        groups: a.groups.map(g => ({ code: g.code, name: g.name, side: g.side, schedule: g.schedule, address: g.address, chart: ui.charts[g.code] })),
        accounts: a.accounts.map(({ code, name, group, kind, add1, add2, add3, phone, cell, pincode }) => ({ code, name, group, kind, add1, add2, add3, phone, cell, pincode })),
        companies } });
      if (e1) throw e1;
      log(add ? `Done: ${a.sites.length} companies added; groups ${st.groups} new, ${st.groups_matched} already there; accounts ${st.accounts} new, ${st.accounts_matched} already there (used as they are); ${st.opening_lines} opening balances.`
        : `Done: ${st.groups} groups, ${st.accounts} accounts, ${st.opening_lines} opening balances.`);
      for (const s of a.sites) {
        const cid = st.companies[s.site], vs = [], by = {};
        for (const e of s.entries) {
          if (e.inSplit) continue;                        // a branch line of a Common voucher: the Common line writes it
          const k = e.date + "|" + e.book;
          if (!by[k]) { by[k] = { date: e.date, header: st.ledgers[e.book], mode: e.book === a.heads.cash ? "CASH" : "BANK", book: a.acc[e.book].name, lines: [] }; vs.push(by[k]); }
          by[k].lines.push({ direction: e.dir, ledger_id: st.ledgers[e.other], amount: e.amt, narration: e.nar || null, old_link: e.link,
            splits: e.splits ? e.splits.map(x => ({ company_id: st.companies[x.site], ledger_id: st.ledgers[x.other], amount: x.amt })) : undefined });
        }
        vs.sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : 0);
        for (let i = 0; i < vs.length; i += 40) {
          const { error } = await sb.rpc("import_accounts_vouchers", { p_company: cid, p_vouchers: vs.slice(i, i + 40) });
          if (error) throw error;
          log(`${coName(s.site)}: ${Math.min(i + 40, vs.length)} of ${vs.length} vouchers saved`);
        }
      }
      log("Checking the balances against the old closing balances...");
      // by account id: when adding, a folder account may be an existing account with another code
      const { data: bal, error: e3 } = await sb.rpc("import_accounts_balances_by_id", { p_companies: Object.values(st.companies) });
      if (e3) throw e3;
      ui.result = a.sites.map(s => {
        const cid = st.companies[s.site], now = {}, old = {};
        for (const b of bal) if (b.company_id === cid) now[b.ledger_id] = r2(Number(b.amount));
        // two folder accounts that went into one account are compared together
        for (const x of s.check) { const id = st.ledgers[x.code]; old[id] = r2((old[id] || 0) + x.close); }
        const seen = new Set();
        const rows = s.check.filter(x => { const id = st.ledgers[x.code]; if (seen.has(id)) return false; seen.add(id); return true; })
          .map(x => { const id = st.ledgers[x.code]; return { ...x, close: old[id], now: now[id] || 0 }; }).map(x => ({ ...x, same: Math.abs(x.now - x.close) < 0.01 }));
        return { name: coName(s.site), rows };
      });
      ui.loans.mode = ui.mode; ui.loans.coIds = Object.values(st.companies);
      if (ui.loans.a) await loansImport.runAfterAccounts(ui.loans, st, virtualCos(ui, st.companies), log);
      // STANDARD POSTING ACCOUNTS (migration 154): any head the old files did not give (Loan write-off, Bad debts recovered ...)
      // is made now, so loans, collections and the Cash book can post at once
      { const { data: nh } = await sb.rpc("ensure_my_heads"); if (nh) log("Standard posting accounts added: " + nh + "."); }
      log("Finished.");
      sb.rpc("log_activity", { p_kind: "import", p_area: "Import", p_title: (add ? "Companies added from the old DOS files: " + a.sites.map(s => coName(s.site)).join(", ") : "Full import from the old DOS files")
        + (ui.loans.a ? " (accounts and loans)" : " (accounts)") }).then(() => {}, () => {});
      ui.confirm = "";                                  // so it is not run twice by accident
      await env.reload();
    } catch (e) { ui.err = niceError(e); }
    ui.busy = false; render();
  }

  // the companies the sites go to: before the import the chosen / new ones ("new:<site>"), after it (ids) the real ones
  function virtualCos(ui, ids) {
    const cos = state.companies || [], idOf = site => ids ? ids[site] : (ui.mode !== "add" && ui.map[site].id || "new:" + site);
    return ui.a.sites.map(s => { const m = ui.map[s.site], was = ui.mode !== "add" && m.id && cos.find(c => c.id === m.id);
      return { id: idOf(s.site), name: was ? was.name : m.name, code: was ? was.code : m.code, company_type: s.type,
        business: s.type === "INDIVIDUAL" ? (was ? was.business : m.business) : "LOANS", parent_id: s.parentSite ? idOf(s.parentSite) : null }; });
  }
  // the loans part follows the companies chosen for the sites
  function relink(ui) {
    ui.loans ||= {};
    if (!ui.a || ui.a.error) { ui.loans.a = null; return; }
    const vc = virtualCos(ui), siteMap = Object.fromEntries(ui.a.sites.map((s, i) => [s.site, vc[i].id]));
    loansImport.prepare(ui.loans, ui.files, siteMap, vc);
  }

  // ---------- page ----------
  return function importPage() {
    const ui = (state.ui.import ||= { files: {}, names: [], skipped: [], a: null, map: {}, charts: {}, year: null, confirm: "", busy: false, log: [], result: null, err: "", mode: "add" });
    if (state.me.role !== "admin") return h("div", { class: "card" }, "Only the administrator can import.");
    // ADD (migration 083): nothing is removed; the folder's companies are added as new companies. The groups and accounts
    // already in the workspace (same name) are used as they are, so they are read once to show what is new.
    const add = ui.mode === "add", word = add ? "ADD" : "CLEAR ALL";
    if (add && !ui.ws) { ui.ws = { groups: new Map(), accounts: new Map(), loading: true };
      Promise.all([sb.from("account_groups").select("name,chart_lines(code,name)"), sb.from("ledger_accounts").select("name")]).then(([g, l]) => {
        ui.ws = { groups: new Map((g.data || []).map(x => [x.name.trim().toLowerCase(), x.chart_lines ? x.chart_lines.code + " · " + x.chart_lines.name : ""])),
          accounts: new Map((l.data || []).map(x => [x.name.trim().toLowerCase(), 1])) }; render(); }); }
    const setMode = m => { if (ui.busy || m === ui.mode) return; ui.mode = m;
      if (m === "add" && ui.a && !ui.a.error) { const ls = new Set((ui.files.LOAN || []).map(r => String(r.COMP == null ? "" : r.COMP).trim()));
        ui.a.sites.forEach(s => { if (s.type === "INDIVIDUAL" && ls.has(s.site)) ui.map[s.site].business = "LOANS"; }); } ui.confirm = ""; ui.result = null; ui.log = []; ui.ws = null; relink(ui); render(); };
    const modeCard = h("div", { class: "card imp-mode" },
      h("div", { class: "row", style: "gap:8px;flex-wrap:wrap;align-items:center" }, h("b", {}, "How "),
        h("button", { class: "seg" + (add ? " on" : ""), disabled: ui.busy, onclick: () => setMode("add") }, "Add companies (keep existing)"),
        h("button", { class: "seg" + (!add ? " on" : ""), disabled: ui.busy, onclick: () => setMode("full") }, "Clear and import everything")),
      h("div", { class: "s", style: "margin-top:4px" }, add
        ? "Every company in the folder is added as a NEW company with its accounts, entries, loans and collections. Nothing that is already in the app is removed or changed."
        : "Everything of this workspace except the companies is removed first, then the folder is imported."));
    const kindTabs = h("div", { class: "row rp-top" }, h("h2", {}, "Import from the old DOS program"));
    const multBox = h("div", { class: "card imp-mult" },
      h("div", { class: "row", style: "gap:8px;flex-wrap:wrap;align-items:center" },
        h("b", {}, "Old amounts × "),
        h("input", { type: "number", min: "1", step: "1", value: ui.mult || 1, style: "width:80px;height:32px;padding:4px 8px", disabled: ui.busy || (ui.loans && ui.loans.busy),
          onchange: e => { const v = Number(e.target.value); ui.mult = v > 0 ? v : 1; render(); } }),
        [1, 10, 100].map(k => h("button", { class: "seg" + (mult() === k ? " on" : ""), disabled: ui.busy || (ui.loans && ui.loans.busy), onclick: () => { ui.mult = k; render(); } }, "× " + k)),
        h("span", { class: "s" }, mult() === 1 ? "Amounts are taken as they are in the old files."
          : "Every amount in the old files is multiplied by " + mult() + " (e.g. 10,000 becomes " + nf((10000 * mult())) + ").")));
    if (ui.a && !ui.a.error && (ui.aMult !== mult() || ui.aDup !== (ui.dup || "copy"))) { ui.a = analyse(scaleFiles(ui.files), ui.dup || "copy"); ui.aMult = mult(); ui.aDup = ui.dup || "copy"; ui.result = null; relink(ui); }
    if (!ui.chart) { ui.chart = []; sb.from("chart_lines").select("code,name,ord").order("ord").then(({ data }) => { ui.chart = data || []; render(); }); }
    const pick = h("input", { type: "file", multiple: true, accept: ".dbf,.DBF", onchange: async e => {
      ui.err = ""; ui.result = null; ui.log = [];
      for (const f of e.target.files) {
        if (/\(\d+\)\.DBF$/i.test(f.name) || /\s/.test(f.name.trim())) { if (!ui.skipped.includes(f.name)) ui.skipped.push(f.name); continue; }   // "LOAN (2).DBF": a copy, left out
        const k = f.name.toUpperCase().replace(/\.DBF$/, "");
        try { ui.files[k] = readDbf(await f.arrayBuffer()); if (!ui.names.includes(f.name)) ui.names.push(f.name); } catch (er) { ui.err = f.name + " could not be read"; }
      }
      ui.a = analyse(scaleFiles(ui.files), ui.dup || "copy"); ui.aMult = mult(); ui.aDup = ui.dup || "copy";
      if (!ui.a.error) {
        ui.year = ui.year || { start: ui.a.year.start || "", end: ui.a.year.end || "" };
        ui.a.groups.forEach(g => { if (!ui.charts[g.code]) ui.charts[g.code] = g.chart; });
        // SHORT CODES FROM THE NAME (owner: "Company make initial letters as company code"): one word = its first 4 letters
        // (TANJORE → TANJ), two words = 2 letters of each (Main Office → MAOF), more = the first letter of each (up to 5);
        // a code already used gets 2, 3 … (at most 6 characters); a name without letters keeps the old C1 / C1B1 / I1 codes
        const used = new Set((state.companies || []).map(c => String(c.code || "").toUpperCase()));
        Object.values(ui.map).forEach(m => used.add(m.code.toUpperCase()));
        const next = pre => { let n = 1; while (used.has(pre + n)) n++; used.add(pre + n); return pre + n; };
        const fromName = name => {
          const w = String(name || "").toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean); if (!w.length || !/[A-Z]/.test(w.join(""))) return "";
          let c = w.length === 1 ? w[0].slice(0, 4) : w.length === 2 ? w[0].slice(0, 2) + w[1].slice(0, 2) : w.slice(0, 5).map(x => x[0]).join("");
          c = c.slice(0, 5);
          if (!used.has(c)) { used.add(c); return c; }
          for (let n = 2; n < 100; n++) { const t = c.slice(0, 6 - String(n).length) + n; if (!used.has(t)) { used.add(t); return t; } }
          return "";
        };
        ui.a.sites.forEach(s => { if (ui.map[s.site]) return;
          const code = fromName(s.name) || (s.type === "COMMON" ? next("C") : s.type === "BRANCH" ? next(ui.map[s.parentSite].code + "B") : next("I"));
          // importing again: the company made by the last import (same old site code) is chosen, so no second company is made
          const was = (state.companies || []).find(c => String(c.old_code || "") === s.site && c.company_type === s.type);
          ui.map[s.site] = { id: was ? was.id : "", name: s.name || "Company " + s.site, code, business: "ACCOUNTS" }; });
        // a company on its own with loans in the files gives loans
        const lsites = new Set(((ui.files.LOAN) || []).map(r => String(r.COMP == null ? "" : r.COMP).trim()));
        ui.a.sites.forEach(s => { if (s.type === "INDIVIDUAL" && lsites.has(s.site) && (!ui.map[s.site].id || ui.mode === "add")) ui.map[s.site].business = "LOANS"; });
      }
      relink(ui);
      render();
    } });
    const a = ui.a && !ui.a.error ? ui.a : null;
    const cos = state.companies || [];
    const badCheck = a ? a.sites.reduce((n, s) => n + s.check.filter(x => !x.ok).length, 0) : 0;
    const mid = s => add ? "" : ui.map[s.site].id;
    const namesOk = a && a.sites.every(s => { const m = ui.map[s.site]; return mid(s) || (m.name.trim() && m.code.trim()); });
    const codesOk = a && new Set(a.sites.map(s => mid(s) || ui.map[s.site].code.trim().toUpperCase())).size === a.sites.length;
    // adding: a short code already used, or the same old site with the same name (imported before) stops it
    const usedCode = s => add && cos.some(c => String(c.code || "").toUpperCase() === ui.map[s.site].code.trim().toUpperCase());
    const sameSite = s => cos.find(c => String(c.old_code || "") === s.site && c.name.trim().toLowerCase() === ui.map[s.site].name.trim().toLowerCase());
    const oldSite = s => cos.find(c => String(c.old_code || "") === s.site);
    const addStop = !a || !add ? null : a.sites.filter(s => sameSite(s)).map(s => "Site " + s.site + " is already in the app as \u201c" + sameSite(s).name + "\u201d: this folder was imported before.")
      .concat(a.sites.filter(usedCode).map(s => "Site " + s.site + ": the short code " + ui.map[s.site].code.trim().toUpperCase() + " is already used by another company.")).join(" ") || null;
    const yearOk = ui.year && ui.year.start && ui.year.end && ui.year.end > ui.year.start;
    const L = ui.loans || {}, lnFiles = [...loansImport.NEED, ...loansImport.OPT];
    const lnMiss = lnFiles.some(([k]) => k !== "PMODE" && ui.files[k]) ? loansImport.NEED.filter(([k]) => !ui.files[k]).map(([k]) => k + ".DBF") : [];
    if (a) L.banksL = a.accounts.filter(x => x.kind === "Bank").map(x => ({ code: x.code, name: x.name }));   // for the receipt modes (Paid in)
    const lnStop = lnMiss.length ? "Choose these loans files too: " + lnMiss.join(", ") : loansImport.blocker(L);
    const canRun = a && !ui.busy && namesOk && codesOk && yearOk && ui.confirm.trim() === word && a.problems.length === 0 && !lnStop && !addStop && !(add && ui.ws && ui.ws.loading);
    // why the run button cannot run, in words (leave.js gate: it stays active and lists these when pressed)
    const runWhy = () => { const w = []; if (!a) return [{ t: "Choose the folder's files first" }];
      if (!namesOk) w.push({ t: "Every company needs a name and a short code (step 2)" });
      if (namesOk && !codesOk) w.push({ t: "Two companies have the same short code (step 2)" });
      if (!yearOk) w.push({ t: "Set the financial year: its end must be after its start" });
      if (a.problems.length) w.push({ t: a.problems.length + " problem(s) in the files must be fixed first (see the list above)" });
      if (lnStop) w.push({ t: lnStop }); if (addStop) w.push({ t: addStop });
      if (add && ui.ws && ui.ws.loading) w.push({ t: "Still reading the workspace, a moment", soft: true });
      if (ui.confirm.trim() !== word) w.push({ t: "Type " + word + " in the box to confirm", go: () => { const x = document.querySelector(".main .imp-danger input"); if (x) x.focus(); } });
      return w; };
    const runBtn = (cls, text) => { const b = h("button", { class: cls, onclick: () => run(ui) }, text); gate(b, runWhy, { busy: ui.busy }); return b; };
    const gOld = g => add && ui.ws && ui.ws.groups.has(g.name.trim().toLowerCase());
    const accOld = x => add && ui.ws && ui.ws.accounts.has(x.name.trim().toLowerCase());

    return h("div", { class: "imp" },
      kindTabs, modeCard, multBox,
      h("div", { class: "card" },
        h("div", {}, "Choose ALL the files of ONE folder of the old program (one year) at once: the accounts and the loans together."),
        h("div", { class: "imp-kv", style: "margin:6px 0" }, [...NEED, ...lnFiles].map(([k, t]) => [h("b", { style: ui.files[k] ? "color:var(--good)" : "" }, (ui.files[k] ? "✓ " : "") + k + ".DBF"), h("span", { class: "s" }, t)])),
        h("div", { class: "s" }, "A folder with no loans files imports the accounts only."),
        h("div", { class: "s" }, "Copies such as \u201cACMAST (2).DBF\u201d are left out. Copy the files after closing the old program."),
        h("div", { class: "s", style: "margin:6px 0 10px" }, "The files are read on this computer only. Nothing is imported until you press the button at the end."),
        pick,
        ui.names.length > 0 && h("div", { class: "s", style: "margin-top:8px" }, "Read: " + ui.names.join(", ")),
        ui.skipped.length > 0 && h("div", { class: "s", style: "margin-top:4px" }, "Left out (copies): " + ui.skipped.join(", ")),
        ui.a && ui.a.error && h("div", { class: "warn" }, ui.a.error),
        ui.err && h("div", { class: "err" }, ui.err)),

      a && [
        h("div", { class: "card" }, h("h3", {}, "What was found"),
          h("div", { class: "imp-kv" },
            h("span", {}, "Account groups"), h("b", {}, String(a.groups.length)),
            h("span", {}, "Accounts"), h("b", {}, String(a.accounts.length) + " (" + a.accounts.filter(x => x.kind === "Bank").length + " cash/bank books)"),
            h("span", {}, "Companies (sites)"), h("b", {}, a.sites.map(s => s.site + " " + (s.type === "COMMON" ? "Common" : s.type === "BRANCH" ? "branch" : "own")).join(", ")),
            h("span", {}, "Entries"), h("b", {}, a.sites.reduce((n, s) => n + s.entries.length, 0) + " lines in " + a.sites.reduce((n, s) => n + s.vouchers, 0) + " day-vouchers, " + fmtD(a.minD) + " to " + fmtD(a.maxD)),
            h("span", {}, "Common vouchers"), h("b", {}, a.nCommon ? a.nCommon + " Common book lines with their branch split" : "none"),
            h("span", {}, "Old balances check"), h("b", { style: badCheck ? "color:var(--bad)" : "color:var(--good)" },
              badCheck ? badCheck + " account balance(s) do not add up in the old files" : "Every opening balance + entries = the old closing balance")),
          a.dupN > 0 && h("div", { class: "warn imp-dup" }, h("b", {}, "Same account name twice (" + a.dupN + "): "),
            "the app needs unique names, so the later account gets a new name. Both keep their own code, balances and entries. Name it: ",
            [["copy", "NAME (2)"], ["code", "NAME (old code)"], ["stop", "Stop: I fix it in the old program"]].map(([k, t]) =>
              h("button", { class: "seg" + ((ui.dup || "copy") === k ? " on" : ""), disabled: ui.busy, onclick: () => { ui.dup = k; render(); } }, t))),
          a.problems.length > 0 && h("div", { class: "err" }, h("b", {}, "Please fix these in the old program first:"), a.problems.slice(0, 15).map(p => h("div", {}, "• " + p))),
          // LEFT OUT OR CHANGED (owner): entries with no amount are left out, dues before their loan are dated on the loan date
          (() => { const fx = [...(a.fixes || []), ...((L.a && L.a.fixes) || [])]; if (!fx.length) return null;
            const nLeft = fx.filter(f => f.file === "LEDGER").length, nAcc = fx.filter(f => f.file === "ACMAST").length, nDue = fx.length - nLeft - nAcc;
            return h("div", { class: "warn imp-fix" }, h("b", {}, "The import will skip or correct these (nothing to fix in the old program): "),
              [nAcc && nAcc + (nAcc === 1 ? " account" : " accounts") + " with the same name as another account renamed", nLeft && nLeft + (nLeft === 1 ? " entry" : " entries") + " with no amount left out", nDue && nDue + (nDue === 1 ? " due" : " dues") + " dated before the loan, dated on the loan date"].filter(Boolean).join(" · ") + ". ",
              h("button", { class: "btn sec", style: "margin-left:6px", onclick: () => fixesCsv(h, fx) }, "⬇ Download the list")); })()),

        h("div", { class: "card" }, h("h3", {}, "1. Companies"),
          h("div", { class: "s" }, add ? "From SITEMAS.DBF: each old SITE is added as a NEW company with the app's own short code (you may change the name and the code). The companies already in the app stay as they are."
            : "From SITEMAS.DBF: each old SITE is one company. New companies get the app's own short codes (you may change them). A Common company's loans are kept in full in its own books and shared by its branches."),
          add && a.sites.map(s => { const m = ui.map[s.site], o = oldSite(s), biz = s.type === "INDIVIDUAL" && h("select", { onchange: e => { m.business = e.target.value; relink(ui); render(); } },
              h("option", { value: "ACCOUNTS" }, "Accounts only"), h("option", { value: "LOANS" }, "Gives loans"));
            if (biz) biz.value = m.business;
            return h("div", { class: "imp-co" + (s.type === "BRANCH" ? " imp-br" : "") }, h("b", {}, "Site " + s.site),
              h("span", { class: "s" }, TYPE_LABEL[s.type] + (s.parentSite ? " of site " + s.parentSite : "") + " · " + s.entries.length + " entries · opening total " + fmt(s.openTotal)),
              h("span", { class: "s" }, "New company"),
              h("input", { placeholder: "Company name", value: m.name, oninput: e => { m.name = e.target.value; }, onchange: () => render() }),
              h("input", { placeholder: "Short code", value: m.code, maxlength: 6, style: "max-width:120px", oninput: e => { m.code = e.target.value; }, onchange: () => render() }),
              biz,
              (sameSite(s) || usedCode(s)) ? h("span", { class: "note-bad" }, sameSite(s) ? "Already in the app: imported before" : "Short code already used")
                : o && h("span", { class: "s" }, "Note: \u201c" + o.name + "\u201d has the same old site code. If it is the same company, do not add it again.")); }),
          !add && a.sites.map(s => { const m = ui.map[s.site], pm = s.parentSite ? ui.map[s.parentSite] : null;
            const choices = cos.filter(c => c.company_type === s.type && (s.type !== "BRANCH" || (pm && pm.id && c.parent_id === pm.id)));
            if (m.id && !choices.some(c => c.id === m.id)) m.id = "";
            const sel = h("select", { onchange: e => { m.id = e.target.value; relink(ui); render(); } }, h("option", { value: "" }, "New company"), choices.map(c => h("option", { value: c.id }, c.name + " (" + c.code + ")")));
            sel.value = m.id;
            const biz = s.type === "INDIVIDUAL" && !m.id && h("select", { onchange: e => { m.business = e.target.value; relink(ui); render(); } },
              h("option", { value: "ACCOUNTS" }, "Accounts only"), h("option", { value: "LOANS" }, "Gives loans"));
            if (biz) biz.value = m.business;
            return h("div", { class: "imp-co" + (s.type === "BRANCH" ? " imp-br" : "") }, h("b", {}, "Site " + s.site),
              h("span", { class: "s" }, TYPE_LABEL[s.type] + (s.parentSite ? " of site " + s.parentSite : "") + " · " + s.entries.length + " entries · opening total " + fmt(s.openTotal)),
              sel,
              h("input", { placeholder: "Company name", value: m.name, oninput: e => { m.name = e.target.value; } , onchange: () => render() }),
              !m.id && h("input", { placeholder: "Short code", value: m.code, maxlength: 6, style: "max-width:120px", oninput: e => { m.code = e.target.value; }, onchange: () => render() }),
              biz); }),
          !codesOk && h("div", { class: "warn" }, "Each company needs its own short code."),
          h("div", { class: "row", style: "margin-top:10px" }, h("span", {}, "Financial year"),
            dateBox(h, { key: "imp-ys", value: ui.year.start, label: "Financial year begins", onChange: v => { ui.year.start = v; render(); } }), h("span", {}, "to"),
            dateBox(h, { key: "imp-ye", value: ui.year.end, label: "Financial year ends", onChange: v => { ui.year.end = v; render(); } }))),

        h("div", { class: "card" }, h("h3", {}, "2. Account groups → chart lines"),
          h("div", { class: "s" }, "Where each old group appears in the reports. Suggested from the group name; change any that are wrong. (Can also be changed later under Account groups.)"),
          add && h("div", { class: "s" }, ui.ws && ui.ws.loading ? "Reading the groups and accounts already in the app..."
            : "Groups and accounts with the SAME NAME as one already in the app are used as they are (not added twice; their chart line stays): "
              + a.groups.filter(gOld).length + " of " + a.groups.length + " groups and " + a.accounts.filter(accOld).length + " of " + a.accounts.length + " accounts are already there. The rest are added."),
          h("div", { class: "imp-g" }, a.groups.map(g => {
            if (gOld(g)) return [h("span", {}, g.name), h("span", { class: "s" }, a.accounts.filter(x => x.group === g.code).length + " accounts"), h("span", { class: "s" }, "Already in the app · " + ui.ws.groups.get(g.name.trim().toLowerCase()))];
            const sel = h("select", { onchange: e => { ui.charts[g.code] = e.target.value; } }, ui.chart.map(c => h("option", { value: c.code }, c.code + " · " + c.name)));
            sel.value = ui.charts[g.code];
            return [h("span", {}, g.name), h("span", { class: "s" }, (g.side === "DR" ? dcWords().dr : dcWords().cr) + " · " + a.accounts.filter(x => x.group === g.code).length + " accounts"), sel]; }))),

        h("div", { class: "card" }, h("h3", {}, "3. Posting Accounts Assignment"),
          add && h("div", { class: "s" }, "Kept as it is in the app: the folder's Cash, Loan, Interest ... accounts go into the app's own Cash, Loan, Interest ... accounts (a head not set in the app yet is set from the folder)."),
          h("div", { class: "imp-kv" }, Object.keys(HEAD_LABEL).map(k => [h("span", {}, HEAD_LABEL[k]), h("b", {}, a.heads[k] ? a.acc[a.heads[k]].name : "— not set (can be chosen later)")]))),

        loansImport.cards(L, a.accounts.filter(x => x.kind === "Bank").map(x => ({ code: x.code, name: x.name }))),

        add ? h("div", { class: "card imp-danger imp-add" }, h("h3", {}, "4. Add these companies"),
          h("div", {}, h("b", {}, "Nothing in the app is removed or changed. "), "The " + a.sites.length + " companies above are added with their opening balances, Cash / Bank book entries, loans, customers and collections; new account groups, accounts and lines are added to the shared lists."),
          addStop && h("div", { class: "err" }, addStop),
          lnStop && a.problems.length === 0 && h("div", { class: "warn" }, lnStop),
          h("label", {}, "Type ADD to confirm"),
          h("input", { value: ui.confirm, style: "max-width:240px", oninput: e => { const was = ui.confirm.trim() === word; ui.confirm = e.target.value; if (was !== (ui.confirm.trim() === word)) render(); } }),
          h("div", { class: "row", style: "margin-top:12px" }, runBtn("btn", ui.busy ? "Adding..." : "Add these companies")),
          ui.log.length > 0 && h("div", { class: "imp-log" }, ui.log.map(t => h("div", {}, t))),
          ui.err && h("div", { class: "err" }, ui.err),
          L.err && h("div", { class: "err" }, L.err)) :
        h("div", { class: "card imp-danger" }, h("h3", {}, "4. Clear and import everything"),
          h("div", {}, h("b", {}, "This removes ALL data of this workspace first, except the companies: "), "every ledger account and group, Cash / Bank book entries, journals, opening balances, loans, collections, customers, lines and standing entries, in every company. Then the accounts, the loans and the collections come in from the files, the old book lines keeping their link to their loan / collection day. Users and settings stay."),
          lnStop && a.problems.length === 0 && h("div", { class: "warn" }, lnStop),
          h("label", {}, "Type CLEAR ALL to confirm"),
          h("input", { value: ui.confirm, style: "max-width:240px", oninput: e => { const was = ui.confirm.trim() === "CLEAR ALL"; ui.confirm = e.target.value; if (was !== (ui.confirm.trim() === "CLEAR ALL")) render(); } }),
          h("div", { class: "row", style: "margin-top:12px" }, runBtn("btn danger-btn", ui.busy ? "Importing..." : "Clear and import everything")),
          ui.log.length > 0 && h("div", { class: "imp-log" }, ui.log.map(t => h("div", {}, t))),
          ui.err && h("div", { class: "err" }, ui.err),
          L.err && h("div", { class: "err" }, L.err)),

        ui.result && h("div", { class: "card" }, h("h3", {}, "Result: closing balances, old program vs new app"),
          ui.result.map(r => { const bad = r.rows.filter(x => !x.same);
            return h("div", { style: "margin-bottom:12px" },
              h("div", { class: bad.length ? "err" : "ok" }, r.name + ": " + (r.rows.length - bad.length) + " of " + r.rows.length + " account balances match" + (bad.length ? "" : " ✓")),
              bad.length > 0 && h("div", { class: "imp-g" }, bad.map(x => [h("span", {}, x.name), h("span", {}, "old " + fmt(x.close)), h("span", {}, "new " + fmt(x.now))]))); }),
          h("div", { class: "s" }, "Open Reports → Ledger or the Vouchers screen to look at the imported entries."))]);
  };
}
