// THE MENU RAIL (owner: "prepare Menu with popup style: Dashboard, Master, Transactions, Reports - Accounts, Reports - Loans,
// Reports - Common (with segregation accounts / loans), Settings, Extras"; chose option C of the mock-ups, "no number
// prefix", "different color / style options to set in settings", "one more icon with Recent - last used menu option").
// Laptop / tablet only (the phone keeps the old list menu): a slim rail of icons on the left, always there; tapping an
// icon opens its list as a pop-up panel beside the rail (Esc / a tap outside / a pick closes it; ↑ ↓ Enter, ← → the
// group before / after; Alt+M opens it from the keyboard).
// Dashboard opens at once. A report item opens the report page ON THAT TAB (Reports kind, Loan reports tab, Common
// sub-report). Recent = the last screens / reports picked from the rail on this device (per person, localStorage).
// Every item still obeys pageAllowed (roles, features, hidden menu items); the owner's Under Dev screens get their own icon.
// Colours / labels: App settings railstyle, raillbl (display.js, migration 094; html data-railstyle / data-raillbl).
export function makeRail(env) {
  const { h, state, render } = env;
  // LINE OR NEW COLUMN, PLACED BY THE OWNER (owner: "I don't want new column instead I need line ... I should be able to
  // place line or new column anywhere to design my menu"; migration 148): "-" / "-:Heading" = a line (a new section in
  // the same column), "|" / "|:Heading" = a new column. A list with a "|" anywhere is laid out ONLY by its markers (a
  // leading "|" = such a list with one column); an older list without one keeps the automatic columns until Menu &
  // Dashboard turns its automatic breaks into "|" (explicit(), the same look)
  const isLn = k => typeof k === "string" && (k === "-" || k === "|" || k.startsWith("-:") || k.startsWith("|:"));
  const isCol = k => typeof k === "string" && (k === "|" || k.startsWith("|:"));
  const lnHead = k => k[1] === ":" ? k.slice(2) : undefined;
  const COLG = new Set(["trans", "set", "extra"]);
  const hasCol = items => (items || []).some(x => x && (x.col || isCol(x)));
  const R_KEYS = [["ledger", "Ledger"], ["tb", "Trial Balance"], ["pl", "Profit & Loss"], ["bs", "Balance Sheet"], ["wc", "Working Capital"], ["daybook", "Day book"]];
  const L_TABS = [["status", "Loan status"], ["health", "Loan health"], ["follow", "Follow-up"], ["lines", "Line balances"], ["forecast", "Forecast"], ["npl", "NPA"], ["wo", "Written off"], ["detail", "Loan detail"], ["ledger", "Loan ledger"], ["sum", "Loans & Collections"], ["coll", "Collections"], ["closed", "Closed loans"]];
  const C_ACC = [["tb", "Trial Balance"], ["pl", "Profit & Loss"], ["bs", "Balance Sheet"], ["wc", "Working Capital"], ["cash", "Cash இருப்பு"]];
  const C_LOAN = [["ls", "Loan status"], ["lc", "Collections"], ["lg", "Loans given"], ["ln", "Loans & collections"], ["lac", "Loan A/C check"]];
  // THE LISTS AND THEIR DIVIDING LINES (owner: "I need sub divisions like a line in each pop up menu and give me option
  // to arrange on my own"): the standard arrangement, "-" = a line; the owner rearranges them on Settings > Menu & Dashboard
  // (layout.js, saved in the layout as `rail`, migration 095, the same for every workspace)
  // MAIN MENU (owner: "Entry / Edit, Reports (sub menu Accounts, Loans, Common, Extra), Settings, Extra; I will assign the
  // final items"): Entry / Edit = the old Master and Transactions lists together ("trans"; an older saved "master" list is
  // added to it); Reports opens a small list of its sub menus, each opening its own list beside it; Reports · Extra ("rext",
  // migration 099) starts empty and shows once the owner puts items in it
  const DEF = {
    trans: ["p:vouchers", "v:bank", "p:journals", "p:opening", "-", "p:loans", "p:collections", "p:npawo", "p:agentcoll", "p:agentapprove", "-", "p:bankimport", "p:ledgeredit",
      "-", "p:parties", "p:lines", "-", "p:ledgers", "p:groups", "p:coa", "p:heads", "-", "p:companies", "p:standing"],
    racc: ["r:ledger", "r:daybook", "-", "r:tb", "r:pl", "r:bs", "r:wc"],
    rloan: ["p:thisweek", "-", "l:status", "l:health", "l:lines", "l:detail", "l:ledger", "l:closed", "-", "l:forecast", "l:npl", "l:wo", "p:npawo", "-", "l:sum", "l:coll"],
    rext: [],
    set: ["p:prefs", "p:layout", "p:devset", "-", "p:users", "p:workspaces", "-", "p:lock", "p:import", "p:backup", "p:activity"],
    // the Dues list kept as a BACKUP in Extras (owner, 30/12/2026: "I decided to skip duelist functionality (Keep some where
    // as back up) - throughout going to use A/B/C"): moved out of Entries, also from a saved arrangement
    extra: ["p:recent", "p:stmtan", "p:statements", "-", "p:dueslist", "-", "a:calc", "a:upd"] };
  const ONLY_IN = { "p:dueslist": "extra" };
  const META = [["trans", "\u270D", "Entries"], ["racc", "\uD83D\uDCD2", "Reports \u00B7 Accounts", "Accounts"],
    ["rloan", "\uD83D\uDCB0", "Reports \u00B7 Loans", "Loans"], ["rext", "\uD83D\uDCC8", "Reports \u00B7 Extra", "Extra"],
    ["set", "\u2699", "Settings"], ["extra", "\u2728", "Extras"]];
  const NOT_ITEM = new Set(["dashboard", "reports", "loanrep"]);
  // every item that may be in a list: key -> item; any = the owner's editor (all screens, not only those allowed now)
  function catalog(any) {
    const all = env.allPages(), ok = p => p && !env.isDev(p) && (any || env.allowed(p)), m = new Map();
    for (const p of all) if (!NOT_ITEM.has(p.id) && p.menu !== false && ok(p)) m.set("p:" + p.id, { key: "p:" + p.id, label: p.label, page: p.id });
    const by = id => all.find(p => p.id === id);
    // Bank Voucher: the same screen as Vouchers, opened on the bank books (not with Settings "Cash book only")
    if (ok(by("vouchers")) && (any || !env.bankOn || env.bankOn())) m.set("v:bank", { key: "v:bank", label: "Bank Voucher", page: "vouchers", vmode: "BANK" });
    if (ok(by("reports"))) for (const [k, t] of R_KEYS) m.set("r:" + k, { key: "r:" + k, label: t, page: "reports", rep: { kind: k } });
    if (ok(by("loanrep"))) for (const [k, t] of L_TABS) m.set("l:" + k, { key: "l:" + k, label: t, page: "loanrep", lr: k });
    m.set("a:calc", { key: "a:calc", label: "Calculator (F9)", act: env.calc });
    m.set("a:upd", { key: "a:upd", label: "Get the latest version", act: env.update });
    return m;
  }
  // the arrangement: { group: [key | "-"] } from the saved layout (else the standard), each item once; an item in no list
  // (a new screen) goes to its standard list, else Extras
  function arrange(lay, cat = catalog(true)) {
    const saved = (lay && lay.rail) || {}, placed = new Set(), out = {};
    const src = g => { if (g !== "trans" || !Array.isArray(saved.master) || !saved.master.length) return Array.isArray(saved[g]) ? saved[g] : DEF[g];
      return [...(Array.isArray(saved.trans) ? saved.trans : DEF.trans), "-", ...saved.master]; };   // an older arrangement's Master list
    for (const [g] of META) out[g] = src(g).filter(k => isLn(k) || (cat.has(k) && (!ONLY_IN[k] || ONLY_IN[k] === g) && !placed.has(k) && !!placed.add(k)));
    // a NEW item (not in the saved arrangement) goes next to the item before it in the standard list (Bank Voucher after
    // Vouchers), else at the end of its standard list, else Extras
    for (const k of cat.keys()) if (!placed.has(k)) { const g = (META.find(([g]) => DEF[g].includes(k)) || ["extra"])[0];
      const d = DEF[g] || [], before = d[d.indexOf(k) - 1], at = before && !isLn(before) ? out[g].indexOf(before) : -1;
      if (at >= 0) out[g].splice(at + 1, 0, k); else out[g].push(k); }
    return out;
  }
  const meta = () => META.map(([k, icon, t, short]) => ({ k, icon, t, short: short || t }));
  // for Menu & Dashboard: how a list looks in the top menu. Per section of list g: its heading and whether it starts a new
  // column (Entries: packed; Settings / Extras: every section is a column; Reports: lines only)
  const layoutOf = (g, keys) => { const secs = sections(keys), at = hasCol(keys) ? colsAt(secs) : g === "trans" ? packCols(secs.map(x => x.length)) : secs.map((x, i) => i);
    return secs.map((sec, i) => ({ head: secHead(g, sec), std: stdHead(g, sec), newCol: COLG.has(g) && i > 0 && at[i] !== at[i - 1] })); };
  // an arrangement with the automatic columns written as "|" markers (the menu looks the same; from then on a line is a
  // line and a column starts only at a "|"); a leading "|" marks a list laid out by its markers
  const explicit = arr => { const out = { ...arr };
    for (const g of COLG) { const keys = arr[g]; if (!Array.isArray(keys) || hasCol(keys)) continue;
      const info = layoutOf(g, keys), l = [...keys]; let s = -1, run = [];
      l.forEach((k, i) => { if (isLn(k)) { run.push(i); return; }
        if (s < 0 || run.length) { s++; if (s > 0 && info[s] && info[s].newCol) for (const j of run) l[j] = "|" + l[j].slice(1); }
        run = []; });
      if (l.length && isLn(l[0])) l[0] = "|" + l[0].slice(1); else l.unshift("|");
      out[g] = l; }
    return out; };
  const commonItems = () => [...C_ACC.map(x => x[1]), ...C_LOAN.map(x => x[1])];
  const ui = { open: null, sub: null };
  const recKey = () => "railRecent:" + (state.me ? state.me.id : "");
  const recent = () => { try { return JSON.parse(localStorage.getItem(recKey()) || "[]"); } catch (e) { return []; } };
  const remember = it => { const l = recent().filter(k => k !== it.key); l.unshift(it.key); try { localStorage.setItem(recKey(), JSON.stringify(l.slice(0, 10))); } catch (e) { /* full */ } };

  // the groups with the items the person may open now
  let lastAll = new Map();   // every item of the menus the person may open now (the top bar's Find, topbar.js)
  function groups() {
    const cat = catalog(false), arr = arrange(env.layout(), cat);
    const dev = env.allPages().filter(p => env.isDev(p) && env.allowed(p));
    const list = g => { const l = []; for (const k of arr[g]) { if (isLn(k)) { const hd = lnHead(k), last = l[l.length - 1], col = COLG.has(g) && isCol(k);
        if (last && last.line) { if (hd !== undefined) last.head = hd; if (col) last.col = true; }
        else if (l.length || hd !== undefined || col) { const x = { line: true }; if (hd !== undefined) x.head = hd; if (col) x.col = true; l.push(x); } } else l.push(cat.get(k)); }
      while (l.length && l[l.length - 1].line) l.pop(); return l; };
    // NO DASHBOARD ICON (owner: "Home / Dashboard mean the same thing; remove Dashboard from the menu"): the top bar's
    // ⌂ Home (Alt+H, also in each screen's focus bar) opens the Dashboard
    const rep = cat.has("r:tb");
    const M = k => META.find(m => m[0] === k);
    const sub = (k, items) => { const [, icon, t, short] = M(k); return { k, icon, t, short, items }; };
    const subs = [sub("racc", list("racc")), sub("rloan", list("rloan")),
      { k: "rcom", icon: "\uD83C\uDFE2", t: "Reports \u00B7 Common", short: "Common", items: rep && env.hasCommon() ? [{ sec: "Accounts" }, ...C_ACC.map(([k, t]) => ({ key: "c:" + k, label: t, page: "reports", rep: { kind: "common", sub: k } })),
        { sec: "Loans" }, ...C_LOAN.map(([k, t]) => ({ key: "c:" + k, label: t, grpT: "Common \u00B7 Loans", page: "reports", rep: { kind: "common", sub: k } }))] : [] },
      sub("rext", list("rext"))];
    for (const g of subs) { g.items = g.items.filter(Boolean); if (!g.items.some(x => x.key)) g.items = null; }
    const liveSubs = subs.filter(g => g.items);
    const G = [
      { k: "trans", icon: M("trans")[1], t: "Entries", short: "Entries", items: list("trans") },
      { k: "rep", icon: "\uD83D\uDCCA", t: "Reports", subs: liveSubs, items: liveSubs.length ? liveSubs.map(g => ({ subk: g.k, label: g.short, icon: g.icon })) : null },
      ...["set", "extra"].map(k => { const [, icon, t, short] = M(k); return { k, icon, t, short, items: list(k) }; }),
      { k: "dev", icon: "\uD83E\uDDEA", t: "Under Dev", short: "Under Dev", items: dev.map(p => ({ key: "p:" + p.id, label: p.label, page: p.id })) }];
    for (const g of G) if (g.items && !g.subs) { g.items = g.items.filter(Boolean); if (!g.items.some(x => x.key)) g.items = null; }
    const all = new Map(); for (const g of [...G, ...liveSubs]) for (const x of g.items || []) if (x.key) all.set(x.key, Object.assign({ grpT: g.t }, x));
    lastAll = all;
    const rec = recent().map(k => all.get(k)).filter(Boolean);
    G.push({ k: "recent", icon: "\uD83D\uDD58", t: "Recent", items: rec.length ? rec : [{ sec: "Nothing yet: screens you open from this menu show here" }], rec: true });
    return G.filter(g => g.go || g.items);
  }
  function go(it) {
    ui.open = null; ui.sub = null; remember(it);
    if (it.act) { render(); it.act(); return; }
    if (it.rep) { const r = (state.ui.reports ||= {}); Object.assign(r, { kind: it.rep.kind, back: null, key: "", data: null, cashCo: null, cashBack: null }); if (it.rep.sub) r.sub = it.rep.sub; }
    if (it.lr) { const l = (state.ui.loanrep ||= {}); Object.assign(l, { tab: it.lr, back: null, bucket: null, fcList: null, sumList: null }); }
    if (it.page === "vouchers") {   // Vouchers = the Cash book, Bank Voucher = the bank books
      const m = it.vmode || "CASH", v = state.ui.voucher;
      if (v && v.mode !== m) { if (v.dirty && !confirm("The " + (v.mode === "BANK" ? "Bank Voucher" : "Vouchers") + " screen has changes that are not saved. Leave them?")) return;
        Object.assign(v, { mode: m, dirty: false, key: "" }); }
      if (!v) state.vmodeWant = m; }
    env.open(it.page);
  }
  // which group holds the screen on view (its icon is marked)
  function curGroup(G) {
    const r = state.ui.reports || {}, id = state.page;
    const has = items => (items || []).some(x => x.page === id && (id !== "reports" || (x.rep && (x.rep.kind === "common") === (r.kind === "common"))));
    for (const g of G) { if (g.rec) continue;
      if (g.go && g.go.page === id) return g.k;
      if (g.subs && g.subs.some(s => has(s.items))) return g.k;
      if ((g.items || []).some(x => x.page === id && (id !== "reports" || (x.rep && (x.rep.kind === "common") === (r.kind === "common"))))) return g.k; }
    return null;
  }
  function rail() {
    const G = groups(), cur = curGroup(G), open = G.find(g => g.k === ui.open);
    const btn = g => h("button", { class: "rail-b" + (g.k === "rep" ? " rail-rep" : "") + (g.k === cur ? " on" : "") + (g.k === ui.open ? " open" : "") + (g.k === "recent" ? " rail-rec" : ""), title: g.t + (g.go ? "" : " (Alt+M, then ← →)"), "aria-label": g.t, "data-rail": g.k,
      onclick: () => { if (g.go) { go(g.go); return; } ui.open = ui.open === g.k ? null : g.k; ui.sub = null; render(); } },
      h("i", {}, g.icon), h("span", { class: "rail-t" }, g.short || g.t));
    const panel = (g, cls) => h("div", { class: "rail-fly" + (cls || ""), role: "menu" },
      h("div", { class: "rail-fh" }, g.icon + " " + g.t, h("button", { class: "rail-x", "aria-label": "Close", onclick: () => { if (cls) ui.sub = null; else ui.open = null; render(); } }, "\u2715")),
      g.items.map((x, i) => x.line ? (i ? h("div", { class: "rail-ln", role: "separator" }) : null) : x.sec ? h("div", { class: "rail-sec" }, x.sec)
        : x.subk ? h("button", { class: "rail-i rail-subi" + (ui.sub === x.subk ? " cur" : ""), role: "menuitem", "data-sub": x.subk,
            onclick: () => { ui.sub = ui.sub === x.subk ? null : x.subk; render(); } }, h("span", { class: "rail-si" }, x.icon), x.label, h("span", { class: "rail-arr" }, "\u203A"))
        : h("button", { class: "rail-i" + (x.page === state.page && !x.rep && !x.lr ? " on" : ""), role: "menuitem", onclick: () => go(x) }, x.label, g.rec && h("span", { class: "rail-g" }, x.grpT))));
    const subG = open && open.subs && open.subs.find(s => s.k === ui.sub);
    const fly = open && [panel(open), subG && panel(subG, " rail-sub")];
    // the cursor: into the sub menu when it is open, else the first item of the panel
    if (open) setTimeout(() => { const sel = subG ? ".rail-sub .rail-i" : ".rail-fly .rail-i"; const f = document.querySelector(sel);
      if (f && !document.querySelector((subG ? ".rail-sub" : ".rail-fly") + " :focus")) f.focus(); }, 0);
    // REPORTS LABEL (owner: "I need some label to show it is reports"): a small "REPORTS" heading with a thin line above the
    // first report icon and a line under the last one (Accounts / Loans / Common)
    const REP = new Set(), main = G.filter(g => g.k !== "recent");   // one Reports icon now: no REPORTS label
    const firstR = main.findIndex(g => REP.has(g.k)), lastR = main.map(g => REP.has(g.k)).lastIndexOf(true);
    const icons = main.flatMap((g, i) => [i === firstR && h("span", { class: "rail-grp", "aria-hidden": "true" }, h("span", { class: "rail-grp-t" }, "Reports")),
      btn(g), i === lastR && h("span", { class: "rail-grp-end", "aria-hidden": "true" })]).filter(Boolean);
    return [h("nav", { class: "rail", "aria-label": "Menu" }, icons, h("span", { class: "rail-gap" }), G.filter(g => g.k === "recent").map(btn)),
      fly && h("div", { class: "rail-back", onclick: () => { ui.open = null; ui.sub = null; render(); } }), fly];
  }
  // keys while a panel is open: ↑ ↓ move, Enter picks (a button), Esc closes, ← → the group before / after
  document.addEventListener("keydown", e => {
    // Alt+M (any screen, laptop / tablet): open the menu at the group of the screen on view (else Master); again = close
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === "KeyM") && document.querySelector(".rail") && !document.querySelector(".modal")) {
      e.preventDefault(); e.stopPropagation(); const G = groups().filter(g => g.items); ui.open = ui.open ? null : (curGroup(G) || (G[0] && G[0].k)); render(); return; }
    if (!ui.open || !document.querySelector(".rail-fly")) return;
    const act = document.activeElement, inSub = !!(act && act.closest(".rail-sub"));
    const pane = (act && act.closest(".rail-fly")) || document.querySelector(".rail-fly");
    const items = [...pane.querySelectorAll(".rail-i")], k = items.indexOf(act);
    const backToParent = () => { const was = ui.sub; ui.sub = null; render(); setTimeout(() => { const b = document.querySelector('.rail-fly [data-sub="' + was + '"]'); if (b) b.focus(); }, 0); };
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (ui.sub) backToParent(); else { ui.open = null; render(); } }
    else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length) { e.preventDefault(); e.stopPropagation(); items[(k + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus(); }
    else if (e.key === "ArrowRight" && act && act.classList.contains("rail-subi")) { e.preventDefault(); e.stopPropagation(); ui.sub = act.dataset.sub; render(); }
    else if (e.key === "ArrowLeft" && inSub) { e.preventDefault(); e.stopPropagation(); backToParent(); }
    else if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); e.stopPropagation();
      const G = groups().filter(g => g.items), i = G.findIndex(g => g.k === ui.open); ui.open = G[(i + (e.key === "ArrowRight" ? 1 : G.length - 1)) % G.length].k; ui.sub = null; render(); }
  }, true);
  // THE REPORT SWITCHER (repswitch.js): the Reports sub menus (Accounts, Loans, Common, Extra) with the items the person
  // may open, as arranged by the owner; go() opens one like the menu does
  function reportLists() {
    const G = groups(), rep = G.find(g => g.k === "rep");
    return rep && rep.subs ? rep.subs.map(s => ({ k: s.k, t: s.short, icon: s.icon, items: s.items || [] })) : [];
  }
  // TOP BAR MENUS (owner: "neatly organize buttons at the top banner (a medium bar), keep the existing icons in the same banner";
  // chose sample 2: Entries (Entry | Edit, the SAME list twice), Reports (Accounts | Loans | Common), Settings, Extras
  // (the rest); no Masters button): laptop / tablet, the left rail is gone. The lists are the owner's arrangement
  // (Settings > Menu & Dashboard): Entries = the "Entry / Edit" list, Reports = the report sub menus, Settings and Extras =
  // their lists, cut into columns at the dividing lines; Extras also holds Under Dev (owner) and Recent.
  // Entry = the screen as it opens (a blank new entry / form); Edit = the same screen, then its Edit (masters: the hidden .mf-edit, find and
  // change: masters, loans) or, on a dated screen, the cursor in its date box. One menu open at a time: a click opens it,
  // with one open the mouse over another switches; ↑ ↓ in a column, ← → the column / menu beside, Enter, Esc; Alt+M opens it.
  const HEADS = { "p:prefs": "App", "p:heads": "App", "p:coa": "App", "p:layout": "App", "p:users": "People", "p:workspaces": "People",
    "p:activity": "People", "p:lock": "Year & data", "p:backup": "Year & data", "p:import": "Year & data", "p:devset": "Year & data", "p:journals": "Entries",
    "p:agentcoll": "Entries", "p:agentapprove": "Entries", "p:bankimport": "Entries", "p:ledgeredit": "Entries", "p:recent": "Entries",
    "p:groups": "Lists", "p:standing": "Lists", "p:companies": "Lists", "p:stmtan": "Tools", "p:statements": "Tools", "a:calc": "Tools", "a:upd": "Tools" };
  // THE ENTRIES MENU IN COLUMNS (since the Edit column went, one list of 18 needed a scroll on a laptop): its sections (cut
  // at the lines) are packed into columns of at most ENTRY_MAX items, each section under its heading (TR_HEADS: the first
  // item of the section that has one names it; none = a plain line). Menu & Dashboard shows the same headings and breaks.
  const ENTRY_MAX = 8;
  const TR_HEADS = { "p:vouchers": "Vouchers", "v:bank": "Vouchers", "p:journals": "Vouchers", "p:opening": "Vouchers",
    "p:loans": "Loans", "p:collections": "Loans", "p:dueslist": "Loans", "p:bankimport": "Bank", "p:ledgeredit": "Bank",
    "p:parties": "Customers & lines", "p:lines": "Customers & lines", "p:ledgers": "Accounts", "p:coa": "Accounts", "p:heads": "Accounts",
    "p:companies": "Others", "p:standing": "Others", "p:agentcoll": "Agents", "p:agentapprove": "Agents" };
  // a section's own heading rides on the line above it (owner: "give me option to give heading ... so that I can customize
  // it"; migration 139): "-" = the standard heading, "-:Text" = Text, "-:" = none; a leading one names the first section
  const sections = items => { const out = [[]]; for (const x of items || []) { if (x.line || isLn(x)) { if (out[out.length - 1].length) out.push([]);
        const hd = x.line ? x.head : lnHead(x); if (hd !== undefined) out[out.length - 1].head = hd;
        if (x.line ? x.col : isCol(x)) out[out.length - 1].col = true; } else out[out.length - 1].push(x); }
    return out.filter(c => c.length); };
  const keyOf = x => typeof x === "string" ? x : x.key;
  const stdHead = (g, sec) => secHead(g, sec.filter(() => true));   // the heading without a custom one (a copy has no .head)
  // the heading of a section of list g (keys or items); "" = none
  const secHead = (g, sec) => { if (sec.head !== undefined) return sec.head; const map = g === "trans" ? TR_HEADS : g === "set" || g === "extra" ? HEADS : null;
    const k = map && sec.map(keyOf).find(k => map[k]); return k ? map[k] : ""; };
  // the column (0, 1, ...) of each section of the Entries list
  const packCols = lens => { let col = 0, n = 0; return lens.map((len, i) => { if (i && n + len > ENTRY_MAX) { col++; n = 0; } n += len; return col; }); };
  // the column of each section: where the owner put a "|" (a list with one), else the automatic ones
  const colsAt = secs => { let c = 0; return secs.map((x, i) => (i && x.col ? ++c : c)); };
  const packEntries = items => { const secs = sections(items), at = hasCol(items) ? colsAt(secs) : packCols(secs.map(x => x.length)), cols = [];
    // a section with the same heading as the one above it in the same column shows a line, not the heading again
    secs.forEach((sec, i) => { const c = cols[at[i]] ||= { t: i ? "" : "Entries", items: [], mode: "new" }, t = secHead("trans", sec);
      if (c.items.length) c.items.push(t && t !== c.lastT ? { sec: t } : { line: true }); else if (t) c.items.push({ sec: t }); c.lastT = t;
      c.items.push(...sec); });
    if (cols[0] && cols[0].items[0] && cols[0].items[0].sec) cols[0].t = "";   // the first heading is the section's own
    return cols; };
  // Settings / Extras: every section a column; with the owner's "|" markers, a column holds its sections, each after the
  // first with its heading (or a line), as in Entries
  const cut = items => { const secs = sections(items);
    if (!hasCol(items)) return secs.map(c => ({ t: secHead("set", c), items: c }));
    const cols = []; secs.forEach((sec, i) => { const t = secHead("set", sec);
      if (!i || sec.col) cols.push({ t, items: [...sec], lastT: t }); else { const c = cols[cols.length - 1]; c.items.push(t && t !== c.lastT ? { sec: t } : { line: true }, ...sec); c.lastT = t; } });
    return cols; };
  function menus() {
    const G = groups(), by = k => G.find(g => g.k === k), M = [];
    // NO EDIT COLUMN (owner: "remove the Edit part from the menu lines; keep the style Edit buttons in the entry screen,
    // which should do the Edit menu actions"): one list; each screen's ✎ Edit button (Alt+E) finds a saved one to change
    const tr = by("trans"); if (tr && tr.items) M.push({ k: "trans", icon: "\u270D", t: "Entries", cols: packEntries(tr.items) });
    const rp = by("rep"); if (rp && rp.subs && rp.subs.length) M.push({ k: "rep", icon: "\uD83D\uDCCA", t: "Reports", cols: rp.subs.map(s => ({ t: s.icon + " " + s.short, items: s.items, big: true })) });
    const st = by("set"); if (st && st.items) M.push({ k: "set", icon: "\u2699", t: "Settings", cols: cut(st.items) });
    const ex = by("extra"), dv = by("dev"), xc = [...cut(ex && ex.items)];
    if (dv && dv.items) xc.push({ t: "Under Dev \u00B7 only you", items: dv.items });
    // no "Recent" column (owner: "no need for Recent in the menu"); the Recent entries screen stays an item
    if (xc.length) M.push({ k: "extra", icon: "\u2728", t: "Extras", cols: xc });
    return M;
  }
  const tm = { open: null };
  function goMode(it, mode) {
    tm.open = null; go(it);
    if (mode !== "edit") return;
    let n = 0; const try1 = () => { const b = document.querySelector(".main .mf-edit, .main .ln-edit");
      if (b) { b.click(); return; }
      const d = document.querySelector(".main input.dtb-in, .main input[data-dk]");
      if (d) { d.focus(); if (d.select) d.select(); return; }
      if (++n < 20) setTimeout(try1, 100); };
    setTimeout(try1, 60);
  }
  function topMenus() {
    const M = menus(), G = groups(), cur = curGroup(G), curM = cur === "rep" ? "rep" : cur === "trans" ? "trans" : cur === "set" ? "set" : cur ? "extra" : null;
    const btn = m => h("button", { class: "tm-b" + (tm.open === m.k ? " open" : "") + (curM === m.k ? " on" : ""), "data-tm": m.k, "aria-haspopup": "menu", "aria-expanded": tm.open === m.k ? "true" : "false",
      title: m.t + " (Alt+M)", onclick: () => { tm.open = tm.open === m.k ? null : m.k; render(); },
      onmouseenter: () => { if (tm.open && tm.open !== m.k) { tm.open = m.k; render(); } } },
      h("i", {}, m.icon), h("span", { class: "tm-t" }, " " + m.t), h("small", {}, " \u25BE"));
    const open = M.find(m => m.k === tm.open);
    const item = (x, mode, ci, rec) => x.sec ? h("div", { class: "tm-sec" }, x.sec)
      : h("button", { class: "tm-i" + (x.page === state.page && !x.rep && !x.lr && mode !== "edit" ? " cur" : ""), role: "menuitem", "data-col": ci,
          onclick: () => goMode(x, mode) }, x.label, rec && x.grpT ? h("span", { class: "tm-g" }, x.grpT) : null);
    const panel = open && h("div", { class: "tm-fly", role: "menu", "data-tmk": open.k },
      h("div", { class: "tm-cols" }, open.cols.map((c, ci) => h("div", { class: "tm-col" + (c.big ? " big" : "") },
        h("b", { class: "tm-h" }, c.t), (() => { const out = []; let prevLine = false;
          // the Entries columns keep their lines; the sections carry their headings (packEntries)
          for (const x of c.items || []) {
            if (x.line) { if (out.length && !prevLine) out.push(h("div", { class: "tm-ln" })); prevLine = true; continue; }
            prevLine = false; out.push(item(x, c.mode, ci, c.rec)); }
          return out; })()))));
    if (open) setTimeout(() => { const f = document.querySelector(".tm-fly .tm-i"); if (f && !document.querySelector(".tm-fly :focus")) f.focus(); }, 0);
    return h("span", { class: "tm-bar" }, M.map(btn), panel, open && h("div", { class: "tm-back", onclick: () => { tm.open = null; render(); } }));
  }
  // ONE marked item (owner: "selection appears on more than one item, mouse and keyboard"): the mouse moves the
  // keyboard cursor, so the hovered item and the focused item are always the same one
  document.addEventListener("mouseover", e => {
    const b = e.target.closest && e.target.closest(".tm-fly .tm-i"); if (b && document.activeElement !== b) b.focus({ preventScroll: true }); });
  document.addEventListener("keydown", e => {
    if (!document.querySelector(".tm-bar")) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyM" && !document.querySelector(".modal")) {
      e.preventDefault(); e.stopImmediatePropagation(); const M = menus(); tm.open = tm.open ? null : (M[0] && M[0].k); render(); return; }
    const fly = document.querySelector(".tm-fly"); if (!tm.open || !fly) return;
    const act = document.activeElement, all = [...fly.querySelectorAll(".tm-i")];
    const ci = act && act.dataset && act.dataset.col != null ? +act.dataset.col : 0;
    const colItems = c => all.filter(b => +b.dataset.col === c), mine = colItems(ci), k = mine.indexOf(act);
    const ncol = Math.max(0, ...all.map(b => +b.dataset.col)) + 1;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    const toMenu = d => { const M = menus(), i = M.findIndex(m => m.k === tm.open); tm.open = M[(i + d + M.length) % M.length].k; render(); };
    if (e.key === "Escape") { e.preventDefault(); stop(); tm.open = null; render(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { stop(); if (mine.length) mine[(k + (e.key === "ArrowDown" ? 1 : mine.length - 1)) % mine.length].focus(); }
    else if (e.key === "ArrowRight" || e.key === "ArrowLeft") { stop(); const d = e.key === "ArrowRight" ? 1 : -1, nc = ci + d;
      if (nc < 0 || nc >= ncol) { toMenu(d); return; }
      const t = colItems(nc); if (t.length) t[Math.min(Math.max(0, k), t.length - 1)].focus(); }
  }, true);
  // FIND (topbar.js): every menu item the person may open, without the calculator / update actions (they have buttons)
  // (owner: "for the search show clear heading like Entries, Edit... with submenu indented"): built from the SAME menus as
  // the top bar, in their order, each item with its heading path [menu, column, sub-heading], e.g. Entries,
  // Reports › Loans, Reports › Common › Accounts, Settings › People (no Edit column any more: each screen has ✎ Edit)
  const findItems = () => { const out = [];
    for (const m of menus()) for (const c of m.cols) { let sec = null;
      for (const x of c.items || []) {
        if (x.line) continue;
        if (x.sec) { sec = x.sec; continue; }
        if (!x.key || x.act) continue;
        out.push({ label: x.label, path: [m.t, String(c.t).replace(/^\S+\s(?=\S)/u, s => /\p{L}/u.test(s) ? s : ""), sec].filter(Boolean), go: () => goMode(x, c.mode) }); } }
    return out; };
  // THE PHONE MENU (owner, 30/12/2026: "The menu should be intuitive / grouped. Currently all links / options showing long
  // scroll method"): the SAME groups and order as the laptop's top menus (and the owner's Menu & Dashboard arrangement):
  // a search box, Recent, then one section per group (Entries, Reports · Accounts / Loans / Common / Extra, Settings,
  // Extras, Under Dev) with its items as tiles; a section's lines (headings) become small sub-headings. tail = extra
  // tiles (calculator, update, sign out ...) from app.js. Opened by the top ☰ and the bottom bar's More.
  function phoneMenu(popup, tail) {
    const G = groups(), secs = [];
    for (const g of G) { if (g.k === "rep") { for (const s of g.subs) secs.push({ t: s.t, icon: s.icon, items: s.items }); continue; }
      secs.push({ t: g.t, icon: g.icon, items: g.items, rec: g.rec }); }
    const rec = secs.find(x => x.rec); const order = rec ? [rec, ...secs.filter(x => x !== rec)] : secs;
    let el = null, q = "";
    const close = () => { if (el) el.remove(); };
    const pick = it => { close(); if (it.act) it.act(); else go(it); };
    const box = h("div", { class: "pm-list" });
    const tile = it => h("button", { class: "pm-it", onclick: () => pick(it) }, it.label);
    const draw = () => {
      const f = q.trim().toLowerCase(), out = [];
      for (const s of order.concat(tail && tail.length ? [{ t: "App", icon: "\u2699\uFE0F", items: tail }] : [])) {
        let items = (s.items || []).filter(x => x && (x.key || x.act || x.sec || x.line));
        if (f) items = items.filter(x => (x.key || x.act) && String(x.label).toLowerCase().includes(f));
        if (s.rec && !f) items = items.filter(x => x.key).slice(0, 6);
        if (!items.some(x => x.key || x.act)) continue;
        const kids = []; let run = [];
        const flush = () => { if (run.length) kids.push(h("div", { class: "pm-grid" }, run)); run = []; };
        for (const x of items) { if (x.line || x.sec) { flush(); const hd = x.head || x.sec; if (hd && !f) kids.push(h("div", { class: "pm-sh" }, hd)); } else run.push(tile(x)); }
        flush();
        out.push(h("section", { class: "pm-sec" + (s.rec ? " pm-rec" : "") }, h("div", { class: "pm-h" }, h("span", { class: "pm-ic", "aria-hidden": "true" }, s.icon), s.t), kids)); }
      box.replaceChildren(...(out.length ? out : [h("div", { class: "s", style: "padding:12px" }, "Nothing matches \u201C" + q + "\u201D.")]));
    };
    const inp = h("input", { class: "pm-q", type: "search", placeholder: "Find a screen or report\u2026", "aria-label": "Find a screen or report", oninput: e => { q = e.target.value; draw(); } });
    draw();
    el = popup(h, { title: "Menu", cls: "ph-menu", onClose: close, body: h("div", {}, inp, box) });
    document.body.append(el);
    return el;
  }
  return { rail, topMenus, findItems, phoneMenu, closeTop: () => { tm.open = null; }, reportLists, goItem: it => go(it), close: () => { ui.open = null; ui.sub = null; }, arrange: lay => arrange(lay), explicit, catalog: () => catalog(true), meta, layoutOf, commonItems };
}
