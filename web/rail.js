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
  const MASTER = ["parties", "ledgers", "groups", "lines", "companies", "standing", "coa", "heads"];
  const TRANS = ["vouchers", "journals", "loans", "collections", "opening", "bankimport", "ledgeredit"];
  const SETTINGS = ["prefs", "users", "workspaces", "layout", "lock", "import", "activity"];
  const EXTRAS = ["recent", "stmtan", "statements"];
  const ui = { open: null };
  const recKey = () => "railRecent:" + (state.me ? state.me.id : "");
  const recent = () => { try { return JSON.parse(localStorage.getItem(recKey()) || "[]"); } catch (e) { return []; } };
  const remember = it => { const l = recent().filter(k => k !== it.key); l.unshift(it.key); try { localStorage.setItem(recKey(), JSON.stringify(l.slice(0, 10))); } catch (e) { /* full */ } };

  // the groups with the items the person may open now
  function groups() {
    const pages = env.pages(), by = id => pages.find(p => p.id === id);
    const dev = pages.filter(p => env.isDev(p));
    const pg = id => { const p = by(id); return p && !env.isDev(p) ? { key: "p:" + id, label: p.label, page: id } : null; };
    const used = new Set([...MASTER, ...TRANS, ...SETTINGS, ...EXTRAS, "dashboard", "reports", "loanrep", "chart"]);
    const extra = pages.filter(p => !used.has(p.id) && p.menu !== false && !env.isDev(p)).map(p => pg(p.id));
    const rep = by("reports") && !env.isDev(by("reports")), lrep = by("loanrep") && !env.isDev(by("loanrep"));
    const G = [
      { k: "dash", icon: "\u2302", t: "Dashboard", go: pg("dashboard") },
      { k: "master", icon: "\uD83D\uDC65", t: "Master", items: MASTER.map(pg) },
      { k: "trans", icon: "\u270D", t: "Transactions", items: TRANS.map(pg) },
      { k: "racc", icon: "\uD83D\uDCD2", t: "Reports - Accounts", short: "Accounts", items: rep ? R_KEYS.map(([k, t]) => ({ key: "r:" + k, label: t, page: "reports", rep: { kind: k } })) : [] },
      { k: "rloan", icon: "\uD83D\uDCB0", t: "Reports - Loans", short: "Loans", items: lrep ? L_TABS.map(([k, t]) => ({ key: "l:" + k, label: t, page: "loanrep", lr: k })) : [] },
      { k: "rcom", icon: "\uD83C\uDFE2", t: "Reports - Common", short: "Common", items: rep && env.hasCommon() ? [{ sec: "Accounts" }, ...C_ACC.map(([k, t]) => ({ key: "c:" + k, label: t, page: "reports", rep: { kind: "common", sub: k } })),
        { sec: "Loans" }, ...C_LOAN.map(([k, t]) => ({ key: "c:" + k, label: t, grpT: "Common · Loans", page: "reports", rep: { kind: "common", sub: k } }))] : [] },
      { k: "set", icon: "\u2699", t: "Settings", items: SETTINGS.map(pg) },
      { k: "extra", icon: "\u2728", t: "Extras", items: [...EXTRAS.map(pg), ...extra,
        { key: "a:calc", label: "Calculator (F9)", act: env.calc }, { key: "a:upd", label: "Get the latest version", act: env.update }] },
      { k: "dev", icon: "\uD83E\uDDEA", t: "Under Dev", short: "Under Dev", items: dev.map(p => ({ key: "p:" + p.id, label: p.label, page: p.id })) }];
    for (const g of G) if (g.items) { g.items = g.items.filter(Boolean); if (!g.items.some(x => !x.sec)) g.items = null; }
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
    const btn = g => h("button", { class: "rail-b" + (g.k === cur ? " on" : "") + (g.k === ui.open ? " open" : "") + (g.k === "recent" ? " rail-rec" : ""), title: g.t + (g.go ? "" : " (Alt+M, then ← →)"), "aria-label": g.t, "data-rail": g.k,
      onclick: () => { if (g.go) { go(g.go); return; } ui.open = ui.open === g.k ? null : g.k; render(); } },
      h("i", {}, g.icon), h("span", { class: "rail-t" }, g.short || g.t));
    const fly = open && h("div", { class: "rail-fly", role: "menu" },
      h("div", { class: "rail-fh" }, open.icon + " " + open.t, h("button", { class: "rail-x", "aria-label": "Close", onclick: () => { ui.open = null; render(); } }, "\u2715")),
      open.items.map(x => x.sec ? h("div", { class: "rail-sec" }, x.sec)
        : h("button", { class: "rail-i" + (x.page === state.page && !x.rep && !x.lr ? " on" : ""), role: "menuitem", onclick: () => go(x) }, x.label, open.rec && h("span", { class: "rail-g" }, x.grpT))));
    if (fly) setTimeout(() => { const f = document.querySelector(".rail-fly .rail-i"); if (f && !document.querySelector(".rail-fly :focus")) f.focus(); }, 0);
    return [h("nav", { class: "rail", "aria-label": "Menu" }, G.filter(g => g.k !== "recent").map(btn), h("span", { class: "rail-gap" }), G.filter(g => g.k === "recent").map(btn)),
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
  return { rail, close: () => { ui.open = null; } };
}
