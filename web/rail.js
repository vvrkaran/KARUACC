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
  const R_KEYS = [["ledger", "Ledger"], ["tb", "Trial Balance"], ["pl", "Profit & Loss"], ["bs", "Balance Sheet"], ["wc", "Working Capital"], ["daybook", "Day book"]];
  const L_TABS = [["status", "Loan status"], ["lines", "Line balances"], ["forecast", "Forecast"], ["npl", "NPA"], ["detail", "Loan detail"], ["sum", "Loans & Collections"], ["coll", "Collections"], ["closed", "Closed loans"]];
  const C_ACC = [["tb", "Trial Balance"], ["pl", "Profit & Loss"], ["bs", "Balance Sheet"], ["wc", "Working Capital"]];
  const C_LOAN = [["ls", "Loan status"], ["lc", "Collections"], ["lg", "Loans given"], ["ln", "Loans & collections"]];
  // THE LISTS AND THEIR DIVIDING LINES (owner: "I need sub divisions like a line in each pop up menu and give me option
  // to arrange on my own"): the standard arrangement, "-" = a line; the owner rearranges them on Settings > Menu & Dashboard
  // (layout.js, saved in the layout as `rail`, migration 095, the same for every workspace)
  const DEF = {
    master: ["p:parties", "p:lines", "-", "p:ledgers", "p:groups", "p:coa", "p:heads", "-", "p:companies", "p:standing"],
    trans: ["p:vouchers", "p:journals", "p:opening", "-", "p:loans", "p:collections", "-", "p:bankimport", "p:ledgeredit"],
    racc: ["r:ledger", "r:daybook", "-", "r:tb", "r:pl", "r:bs", "r:wc"],
    rloan: ["l:status", "l:lines", "l:detail", "l:closed", "-", "l:forecast", "l:npl", "-", "l:sum", "l:coll"],
    set: ["p:prefs", "p:layout", "-", "p:users", "p:workspaces", "-", "p:lock", "p:import", "p:activity"],
    extra: ["p:recent", "p:stmtan", "p:statements", "-", "a:calc", "a:upd"] };
  const META = [["master", "\uD83D\uDC65", "Master"], ["trans", "\u270D", "Transactions"], ["racc", "\uD83D\uDCD2", "Reports - Accounts", "Accounts"],
    ["rloan", "\uD83D\uDCB0", "Reports - Loans", "Loans"], ["set", "\u2699", "Settings"], ["extra", "\u2728", "Extras"]];
  const NOT_ITEM = new Set(["dashboard", "reports", "loanrep"]);
  // every item that may be in a list: key -> item; any = the owner's editor (all screens, not only those allowed now)
  function catalog(any) {
    const all = env.allPages(), ok = p => p && !env.isDev(p) && (any || env.allowed(p)), m = new Map();
    for (const p of all) if (!NOT_ITEM.has(p.id) && p.menu !== false && ok(p)) m.set("p:" + p.id, { key: "p:" + p.id, label: p.label, page: p.id });
    const by = id => all.find(p => p.id === id);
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
    for (const [g] of META) out[g] = (Array.isArray(saved[g]) ? saved[g] : DEF[g]).filter(k => k === "-" || (cat.has(k) && !placed.has(k) && !!placed.add(k)));
    for (const k of cat.keys()) if (!placed.has(k)) { const g = (META.find(([g]) => DEF[g].includes(k)) || ["extra"])[0]; out[g].push(k); }
    return out;
  }
  const meta = () => META.map(([k, icon, t]) => ({ k, icon, t }));
  const ui = { open: null };
  const recKey = () => "railRecent:" + (state.me ? state.me.id : "");
  const recent = () => { try { return JSON.parse(localStorage.getItem(recKey()) || "[]"); } catch (e) { return []; } };
  const remember = it => { const l = recent().filter(k => k !== it.key); l.unshift(it.key); try { localStorage.setItem(recKey(), JSON.stringify(l.slice(0, 10))); } catch (e) { /* full */ } };

  // the groups with the items the person may open now
  function groups() {
    const cat = catalog(false), arr = arrange(env.layout(), cat);
    const dev = env.allPages().filter(p => env.isDev(p) && env.allowed(p));
    const list = g => { const l = []; for (const k of arr[g]) { if (k === "-") { if (l.length && !l[l.length - 1].line) l.push({ line: true }); } else l.push(cat.get(k)); }
      while (l.length && l[l.length - 1].line) l.pop(); return l; };
    const dash = env.allPages().find(p => p.id === "dashboard");
    const rep = cat.has("r:tb");
    const G = [
      { k: "dash", icon: "\u2302", t: "Dashboard", go: dash && env.allowed(dash) ? { key: "p:dashboard", label: dash.label, page: "dashboard" } : null },
      ...META.slice(0, 4).map(([k, icon, t, short]) => ({ k, icon, t, short, items: list(k) })),
      { k: "rcom", icon: "\uD83C\uDFE2", t: "Reports - Common", short: "Common", items: rep && env.hasCommon() ? [{ sec: "Accounts" }, ...C_ACC.map(([k, t]) => ({ key: "c:" + k, label: t, page: "reports", rep: { kind: "common", sub: k } })),
        { sec: "Loans" }, ...C_LOAN.map(([k, t]) => ({ key: "c:" + k, label: t, grpT: "Common · Loans", page: "reports", rep: { kind: "common", sub: k } }))] : [] },
      ...META.slice(4).map(([k, icon, t, short]) => ({ k, icon, t, short, items: list(k) })),
      { k: "dev", icon: "\uD83E\uDDEA", t: "Under Dev", short: "Under Dev", items: dev.map(p => ({ key: "p:" + p.id, label: p.label, page: p.id })) }];
    for (const g of G) if (g.items) { g.items = g.items.filter(Boolean); if (!g.items.some(x => x.key)) g.items = null; }
    const all = new Map(); for (const g of G) for (const x of g.items || []) if (x.key) all.set(x.key, Object.assign({ grpT: g.t }, x));
    const rec = recent().map(k => all.get(k)).filter(Boolean);
    G.push({ k: "recent", icon: "\uD83D\uDD58", t: "Recent", items: rec.length ? rec : [{ sec: "Nothing yet: screens you open from this menu show here" }], rec: true });
    return G.filter(g => g.go || g.items);
  }
  function go(it) {
    ui.open = null; remember(it);
    if (it.act) { render(); it.act(); return; }
    if (it.rep) { const r = (state.ui.reports ||= {}); Object.assign(r, { kind: it.rep.kind, back: null, key: "", data: null }); if (it.rep.sub) r.sub = it.rep.sub; }
    if (it.lr) { const l = (state.ui.loanrep ||= {}); Object.assign(l, { tab: it.lr, back: null, bucket: null, fcList: null, sumList: null }); }
    env.open(it.page);
  }
  // which group holds the screen on view (its icon is marked)
  function curGroup(G) {
    const r = state.ui.reports || {}, id = state.page;
    for (const g of G) { if (g.rec) continue;
      if (g.go && g.go.page === id) return g.k;
      if ((g.items || []).some(x => x.page === id && (id !== "reports" || (x.rep && (x.rep.kind === "common") === (r.kind === "common"))))) return g.k; }
    return null;
  }
  function rail() {
    const G = groups(), cur = curGroup(G), open = G.find(g => g.k === ui.open);
    const btn = g => h("button", { class: "rail-b" + (["racc", "rloan", "rcom"].includes(g.k) ? " rail-rep" : "") + (g.k === cur ? " on" : "") + (g.k === ui.open ? " open" : "") + (g.k === "recent" ? " rail-rec" : ""), title: g.t + (g.go ? "" : " (Alt+M, then ← →)"), "aria-label": g.t, "data-rail": g.k,
      onclick: () => { if (g.go) { go(g.go); return; } ui.open = ui.open === g.k ? null : g.k; render(); } },
      h("i", {}, g.icon), h("span", { class: "rail-t" }, g.short || g.t));
    const fly = open && h("div", { class: "rail-fly", role: "menu" },
      h("div", { class: "rail-fh" }, open.icon + " " + open.t, h("button", { class: "rail-x", "aria-label": "Close", onclick: () => { ui.open = null; render(); } }, "\u2715")),
      open.items.map(x => x.line ? h("div", { class: "rail-ln", role: "separator" }) : x.sec ? h("div", { class: "rail-sec" }, x.sec)
        : h("button", { class: "rail-i" + (x.page === state.page && !x.rep && !x.lr ? " on" : ""), role: "menuitem", onclick: () => go(x) }, x.label, open.rec && h("span", { class: "rail-g" }, x.grpT))));
    if (fly) setTimeout(() => { const f = document.querySelector(".rail-fly .rail-i"); if (f && !document.querySelector(".rail-fly :focus")) f.focus(); }, 0);
    // REPORTS LABEL (owner: "I need some label to show it is reports"): a small "REPORTS" heading with a thin line above the
    // first report icon and a line under the last one (Accounts / Loans / Common)
    const REP = new Set(["racc", "rloan", "rcom"]), main = G.filter(g => g.k !== "recent");
    const firstR = main.findIndex(g => REP.has(g.k)), lastR = main.map(g => REP.has(g.k)).lastIndexOf(true);
    const icons = main.flatMap((g, i) => [i === firstR && h("span", { class: "rail-grp", "aria-hidden": "true" }, h("span", { class: "rail-grp-t" }, "Reports")),
      btn(g), i === lastR && h("span", { class: "rail-grp-end", "aria-hidden": "true" })]).filter(Boolean);
    return [h("nav", { class: "rail", "aria-label": "Menu" }, icons, h("span", { class: "rail-gap" }), G.filter(g => g.k === "recent").map(btn)),
      fly && h("div", { class: "rail-back", onclick: () => { ui.open = null; render(); } }), fly];
  }
  // keys while a panel is open: ↑ ↓ move, Enter picks (a button), Esc closes, ← → the group before / after
  document.addEventListener("keydown", e => {
    // Alt+M (any screen, laptop / tablet): open the menu at the group of the screen on view (else Master); again = close
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === "KeyM") && document.querySelector(".rail") && !document.querySelector(".modal")) {
      e.preventDefault(); e.stopPropagation(); const G = groups().filter(g => g.items); ui.open = ui.open ? null : (curGroup(G) || (G[0] && G[0].k)); render(); return; }
    if (!ui.open || !document.querySelector(".rail-fly")) return;
    const items = [...document.querySelectorAll(".rail-fly .rail-i")], k = items.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); ui.open = null; render(); }
    else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length) { e.preventDefault(); e.stopPropagation(); items[(k + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus(); }
    else if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); e.stopPropagation();
      const G = groups().filter(g => g.items), i = G.findIndex(g => g.k === ui.open); ui.open = G[(i + (e.key === "ArrowRight" ? 1 : G.length - 1)) % G.length].k; render(); }
  }, true);
  return { rail, close: () => { ui.open = null; }, arrange: lay => arrange(lay), catalog: () => catalog(true), meta };
}
