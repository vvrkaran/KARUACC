// MENU & DASHBOARD LAYOUT (migration 045, owner only, Settings > Menu & Dashboard): ONE layout for EVERY workspace.
//   menu  { page id: "work" | "masters" | "settings" | "dev" }  the menu group of each screen
//   order [ page ids ]                                          the order of the screens in the menu
//   dash  [ "cal" | page id ]                                   the Dashboard tabs, in order (the first one opens)
// "dev" = UNDER DEV: those screens (and Dashboard tabs) show ONLY to the owner, in every workspace.
// Nothing saved = the standard layout below. A workspace's "Hide menu items" (owner, per workspace) still applies on top.
// (owner: no Masters menu any more; a layout saved with "masters" puts those screens under Settings)
export const GROUPS = [["work", "Work"], ["settings", "Settings"], ["dev", "Under Dev"]];
const MASTER_IDS = new Set(["parties", "lines", "groups", "ledgers", "standing"]);
const STD_MENU = { statements: "dev" };                    // standard: each screen in its own group; Statements under Under Dev
export const STD_DASH = ["cal", "recent", "ledgeredit", "statements"];
// screens that can never go to Under Dev (customers always need them; the same list that can never be hidden)
const FIXED = new Set(["dashboard", "vouchers", "reports", "ledgers", "heads", "companies", "prefs", "users", "workspaces", "layout"]);
// screens that cannot be a Dashboard tab: the Dashboard itself, the test table, and Settings screens
const NO_TAB = new Set(["dashboard", "vouchers_dos"]);

export function makeLayout(env) {
  const { h, sb, state, render, toast, niceError, pages } = env;
  const L = () => state.layout || {};
  const isOwner = () => !!(state.ws && state.ws.owner);
  const groupOf = (p, lay = L()) => {
    let g = (lay.menu && lay.menu[p.id]) || STD_MENU[p.id] || p.group.toLowerCase();
    if (g === "masters") g = "settings";
    return g === "dev" && FIXED.has(p.id) ? p.group.toLowerCase() : g;
  };
  const devOk = p => groupOf(p) !== "dev" || isOwner();
  const pos = (lay = L()) => { const o = lay.order || [], all = pages().map(p => p.id);
    return id => { const i = o.indexOf(id); return i < 0 ? 1000 + all.indexOf(id) : i; }; };
  const sorted = (list, lay = L()) => { const ix = pos(lay); return list.slice().sort((a, b) => ix(a.id) - ix(b.id)); };
  const dashIds = (lay = L()) => (Array.isArray(lay.dash) ? lay.dash : STD_DASH);
  const tabOptions = () => [{ id: "cal", label: "Calendar" },
    ...pages().filter(p => !NO_TAB.has(p.id) && (p.group === "Work" || MASTER_IDS.has(p.id))).map(p => ({ id: p.id, label: p.label, page: p }))];
  const labelOf = id => (tabOptions().find(o => o.id === id) || { label: id }).label;

  // the layout with every screen in it (what the screen edits and saves)
  const full = lay => ({ menu: Object.fromEntries(pages().map(p => [p.id, groupOf(p, lay)])),
    order: sorted(pages(), lay).map(p => p.id),
    dash: dashIds(lay).filter(id => tabOptions().some(o => o.id === id)),
    rail: env.rail().arrange(lay), pick: lay.pick || undefined });   // pick: the search box columns (Developer settings), kept as they are

  // ---------- the screen ----------
  function page() {
    const ui = (state.ui.layout ||= { draft: null, saving: false });
    const saved = full(L());
    if (!ui.draft) ui.draft = full(L());
    const d = ui.draft, dirty = JSON.stringify(d) !== JSON.stringify(saved);
    const byId = Object.fromEntries(pages().map(p => [p.id, p]));
    const inGroup = g => d.order.filter(id => byId[id] && d.menu[id] === g);
    const move = (id, step) => {                                  // up / down inside its group
      const list = inGroup(d.menu[id]), i = list.indexOf(id), j = i + step;
      if (j < 0 || j >= list.length) return;
      const a = d.order.indexOf(id), b = d.order.indexOf(list[j]);
      [d.order[a], d.order[b]] = [d.order[b], d.order[a]]; render();
    };
    const setGroup = (id, g) => {                                 // to another group: last in that group
      d.menu[id] = g; d.order = d.order.filter(x => x !== id); d.order.push(id); render();
    };
    const note = p => p.owner ? "only you" : d.menu[p.id] === "dev" ? "" : p.roles && !p.roles.includes("agent") ? p.roles.join(", ") : "";

    // MENU: four columns, one per group
    const item = p => h("div", { class: "lay-it" + (d.menu[p.id] === "dev" ? " dev" : "") },
      h("span", { class: "nm" }, p.label, note(p) && h("span", { class: "s" }, " · " + note(p))),
      h("button", { class: "mini", title: "Up", "aria-label": "Move " + p.label + " up", onclick: () => move(p.id, -1) }, "▲"),
      h("button", { class: "mini", title: "Down", "aria-label": "Move " + p.label + " down", onclick: () => move(p.id, 1) }, "▼"),
      h("select", { class: "mini lay-g", title: "Move to another group", "aria-label": "Menu group of " + p.label, onchange: e => { if (e.target.value) setGroup(p.id, e.target.value); } },
        h("option", { value: "", selected: true }, "⇄"),
        GROUPS.filter(([g]) => g !== d.menu[p.id]).map(([g, label]) => h("option", { value: g, disabled: g === "dev" && FIXED.has(p.id) }, "Move to " + label + (g === "dev" && FIXED.has(p.id) ? " (not this one)" : "")))));
    const menu = h("div", { class: "card lay-card" }, h("div", { class: "lay-h" }, h("b", {}, "Menu"), h("span", { class: "s" }, "▲ ▼ order inside a group · ⇄ moves a screen to another group")),
      h("div", { class: "lay-cols" }, GROUPS.map(([g, label]) => h("div", { class: "lay-col" + (g === "dev" ? " dev" : "") },
        h("div", { class: "lay-gh" }, label, g === "dev" && h("span", { class: "lay-only" }, "only you")),
        inGroup(g).filter(id => byId[id] && byId[id].menu !== false).length ? inGroup(g).filter(id => byId[id] && byId[id].menu !== false).map(id => item(byId[id])) : h("div", { class: "s lay-empty" }, "—")))));

    // LAPTOP MENU (owner: "sub divisions like a line in each pop up menu and give me option to arrange on my own"; rail.js,
    // migration 095): one column per pop-up list; ▲ ▼ order, ⇄ another list, "+ Line" below an item, ✕ removes a line
    const R = env.rail(), cat = R.catalog(), RM = R.meta();
    const rl = d.rail;
    const rMove = (g, i, step) => { const l = rl[g], j = i + step; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; render(); };
    const rItem = (g, k, i) => k === "-"
      ? h("div", { class: "lay-it lay-ln" }, h("span", { class: "nm" }, h("span", { class: "lay-rule" }), "line"),
          h("button", { class: "mini", title: "Up", "aria-label": "Move the line up", onclick: () => rMove(g, i, -1) }, "▲"),
          h("button", { class: "mini", title: "Down", "aria-label": "Move the line down", onclick: () => rMove(g, i, 1) }, "▼"),
          h("button", { class: "mini", title: "Remove this line", "aria-label": "Remove the line", onclick: () => { rl[g].splice(i, 1); render(); } }, "✕"))
      : h("div", { class: "lay-it" }, h("span", { class: "nm" }, (cat.get(k) || { label: k }).label),
          h("button", { class: "mini", title: "Up", "aria-label": "Move up", onclick: () => rMove(g, i, -1) }, "▲"),
          h("button", { class: "mini", title: "Down", "aria-label": "Move down", onclick: () => rMove(g, i, 1) }, "▼"),
          h("button", { class: "mini", title: "Add a line under this one", "aria-label": "Add a line under " + (cat.get(k) || { label: k }).label, onclick: () => { rl[g].splice(i + 1, 0, "-"); render(); } }, "—"),
          h("select", { class: "mini lay-g", title: "Move to another list", "aria-label": "Move to another list", onchange: e => { const t = e.target.value; if (!t) return; rl[g].splice(i, 1); rl[t].push(k); render(); } },
            h("option", { value: "", selected: true }, "⇄"), RM.filter(m => m.k !== g).map(m => h("option", { value: m.k }, "Move to " + m.t))));
    const railCard = h("div", { class: "card lay-card" }, h("div", { class: "lay-h" }, h("b", {}, "Laptop menu"),
        h("span", { class: "s" }, "the pop-up lists of the icon rail · ▲ ▼ order · — adds a line under an item · ⇄ moves it to another list")),
      h("div", { class: "lay-cols lay-rcols" }, RM.map(m => h("div", { class: "lay-col" },
        h("div", { class: "lay-gh" }, m.icon + " " + m.t),
        rl[m.k].length ? rl[m.k].map((k, i) => rItem(m.k, k, i)) : h("div", { class: "s lay-empty" }, "—"),
        h("button", { class: "mini lay-addln", onclick: () => { rl[m.k].push("-"); render(); } }, "+ Line at the end")))),
      h("div", { class: "lay-tip" }, "Main menu: Dashboard · Entry / Edit · Reports (Accounts, Loans, Common, Extra) · Settings · Extra. Dashboard, Reports · Common, Under Dev and Recent are fixed; Reports · Extra shows once it has items. Each person sees only the items they may open; a line with nothing under it is not drawn."));

    // DASHBOARD TABS: in order, the first opens; + add any Work / Masters screen
    const opts = tabOptions();
    const isDevTab = id => id !== "cal" && d.menu[id] === "dev";
    const tabRow = (id, i) => h("div", { class: "lay-it" + (isDevTab(id) ? " dev" : "") },
      h("span", { class: "lay-n" }, String(i + 1)),
      h("span", { class: "nm" }, labelOf(id), h("span", { class: "s" }, [i === 0 ? " · opens first" : "", isDevTab(id) ? " · only you (Under Dev)" : ""].join(""))),
      h("button", { class: "mini", title: "Earlier", "aria-label": "Move " + labelOf(id) + " earlier", onclick: () => { if (i) { [d.dash[i - 1], d.dash[i]] = [d.dash[i], d.dash[i - 1]]; render(); } } }, "▲"),
      h("button", { class: "mini", title: "Later", "aria-label": "Move " + labelOf(id) + " later", onclick: () => { if (i < d.dash.length - 1) { [d.dash[i + 1], d.dash[i]] = [d.dash[i], d.dash[i + 1]]; render(); } } }, "▼"),
      h("button", { class: "mini", title: "Remove", "aria-label": "Remove " + labelOf(id), onclick: () => { d.dash.splice(i, 1); render(); } }, "✕"));
    const left = opts.filter(o => !d.dash.includes(o.id));
    const dash = h("div", { class: "card lay-card" }, h("div", { class: "lay-h" }, h("b", {}, "Dashboard tabs")),
      d.dash.length ? d.dash.map(tabRow) : h("div", { class: "s lay-empty" }, "No tabs: the Dashboard shows the Calendar."),
      d.dash.length < 10 && left.length ? h("select", { class: "lay-add", "aria-label": "Add a Dashboard tab", onchange: e => { if (e.target.value) { d.dash.push(e.target.value); render(); } } },
        h("option", { value: "" }, "+ Add a tab…"), left.map(o => h("option", { value: o.id }, o.label + (o.id !== "cal" && d.menu[o.id] === "dev" ? " (Under Dev)" : "")))) : null,
      null);

    // PREVIEW: what you see and what a customer's administrator does NOT see
    const tabsOf = who => { const t = d.dash.filter(id => who === "me" || !isDevTab(id)).map(labelOf); return (t.length ? t : ["Calendar"]).join(" · "); };
    const notSeen = d.order.map(id => byId[id]).filter(p => p && (p.owner || d.menu[p.id] === "dev")).map(p => p.label);
    const line = (k, v) => h("div", { class: "lay-pg" }, h("b", { class: "lay-pgh" }, k), v);
    const prev = h("div", { class: "card lay-card" }, h("div", { class: "lay-h" }, h("b", {}, "Preview")),
      h("div", { class: "lay-pw" }, "You (owner)"), line("Dashboard tabs: ", tabsOf("me")), line("Menu: ", "everything above"),
      h("div", { class: "lay-pw", style: "margin-top:6px" }, "A customer's administrator"), line("Dashboard tabs: ", tabsOf("admin")),
      line("Menu: ", "the same without " + (notSeen.join(" · ") || "—")),
      h("div", { class: "lay-tip" }, "A tab or screen shows only to people who may open it: managers, agents and viewers see less (their role), and each workspace may hide more."));

    const save = async () => {
      if (ui.saving) return; ui.saving = true; render();
      const { data, error } = await sb.rpc("owner_set_ui_layout", { p_layout: d });
      ui.saving = false;
      if (error) { toast(niceError(error)); render(); return; }
      state.layout = data || {}; ui.draft = null; toast("Saved: the menu and Dashboard of every workspace"); render();
    };
    const when = L().saved_at ? "Last saved " + new Date(L().saved_at).toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "Standard layout (never changed)";
    return h("div", { class: "lay" },
      h("div", { class: "lay-top" }, h("h2", {}, "Menu & Dashboard"), h("span", { class: "lay-only" }, "only you · applies to all workspaces"),
        h("span", { class: "grow" + (dirty ? " lay-dirty" : "") }, dirty ? "Changes not saved yet." : when),
        h("button", { class: "btn sec", onclick: () => { ui.draft = full({}); render(); } }, "Standard layout"),
        h("button", { class: "btn sec", disabled: !dirty, onclick: () => { ui.draft = null; render(); } }, "Undo changes"),
        h("button", { class: "btn", disabled: !dirty || ui.saving, onclick: save }, ui.saving ? "Saving…" : "Save")),
      menu, railCard, h("div", { class: "lay-grid" }, dash, prev),
      h("div", { class: "pg-desc" }, "Move screens between Work, Settings and Under Dev, set their order (the phone menu), arrange the laptop menu's lists and their lines, and choose the Dashboard tabs. Under Dev screens show only to you, in every workspace, until you move them back. Each workspace's \"Hide menu items\" still applies."));
  }

  return { groupOf, devOk, sorted, dashIds, tabOptions, labelOf, page, refresh: () => { if (state.ui.layout && state.ui.layout.draft && JSON.stringify(state.ui.layout.draft) === JSON.stringify(full(L()))) state.ui.layout.draft = null; } };
}
