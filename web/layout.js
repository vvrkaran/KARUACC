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
    rail: env.rail().explicit(env.rail().arrange(lay)), pick: lay.pick || undefined });   // pick: the search box columns (Developer settings), kept as they are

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
    // PHONE MENU & UNDER DEV: the phone's menu groups and order; Under Dev = only the owner sees the screen (phone and laptop)
    const menu = h("div", { class: "card lay-card" }, h("div", { class: "lay-h" }, h("b", {}, "Phone menu & Under Dev"), h("span", { class: "s" }, "the phone's menu \u00B7 ▲ ▼ order inside a group · ⇄ moves a screen to another group \u00B7 Under Dev screens show only to you, on the phone and the laptop")),
      h("div", { class: "lay-cols" }, GROUPS.map(([g, label]) => h("div", { class: "lay-col" + (g === "dev" ? " dev" : "") },
        h("div", { class: "lay-gh" }, label, g === "dev" && h("span", { class: "lay-only" }, "only you")),
        inGroup(g).filter(id => byId[id] && byId[id].menu !== false).length ? inGroup(g).filter(id => byId[id] && byId[id].menu !== false).map(id => item(byId[id])) : h("div", { class: "s lay-empty" }, "—")))));

    // TOP MENU (LAPTOP) (owner: "sub divisions like a line in each pop up menu and give me option to arrange on my own"; then
    // "do full review of Menu & Dashboard to match the laptop top menu"; rail.js, migration 095): laid out as the top bar:
    // Entries · Settings · Extras (with Under Dev), then Reports with its Accounts · Loans · Common · Extra lists. Each list
    // shows the headings and column breaks the menu will show (rail.layoutOf); ▲ ▼ order, — a line under an item (a new
    // section), ⇄ another list, ✕ removes a line. The top bar itself shows the draft while this screen is open (app.js).
    const R = env.rail(), cat = R.catalog(), RM = R.meta();
    const rl = d.rail;
    const NAME = { trans: "Entries", racc: "Reports \u203A Accounts", rloan: "Reports \u203A Loans", rext: "Reports \u203A Extra", set: "Settings", extra: "Extras" };
    const rMove = (g, i, step) => { const l = rl[g], j = i + step; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; render(); };
    const lblOf = k => (cat.get(k) || { label: k }).label;
    // LINE OR NEW COLUMN (owner: "I don't want new column instead I need line; if I select under line, it is again showing
    // Column; I should be able to place line or new column anywhere"; rail.js "-" / "|", migration 148): each marker says
    // what it is, ⇆ turns a line into a new column and back; — adds a line, ‖ a new column under an item
    const isLn = k => /^[-|](:|$)/.test(String(k)), isCol = k => String(k)[0] === "|";
    const colG = g => g === "trans" || g === "set" || g === "extra";
    const flip = (g, i) => { const k = rl[g][i]; rl[g][i] = (isCol(k) ? "-" : "|") + k.slice(1); render(); };
    const rItem = (g, k, i, newCol) => isLn(k)
      ? h("div", { class: "lay-it lay-ln" + (newCol ? " col" : "") }, h("span", { class: "nm" }, h("span", { class: "lay-rule" }), newCol ? "new column" : "line"),
          colG(g) && h("button", { class: "mini lay-flip", title: newCol ? "Make it a line (same column)" : "Make it a new column", "aria-label": newCol ? "Make it a line" : "Make it a new column", onclick: () => flip(g, i) }, newCol ? "\u21C6 make it a line" : "\u21C6 make it a column"),
          h("button", { class: "mini", title: "Up", "aria-label": "Move it up", onclick: () => rMove(g, i, -1) }, "\u25B2"),
          h("button", { class: "mini", title: "Down", "aria-label": "Move it down", onclick: () => rMove(g, i, 1) }, "\u25BC"),
          h("button", { class: "mini", title: newCol ? "Remove this column break" : "Remove this line", "aria-label": "Remove it", onclick: () => { rl[g].splice(i, 1); render(); } }, "\u2715"))
      : h("div", { class: "lay-it" }, h("span", { class: "nm", title: lblOf(k) }, lblOf(k)),
          h("button", { class: "mini", title: "Up", "aria-label": "Move " + lblOf(k) + " up", onclick: () => rMove(g, i, -1) }, "\u25B2"),
          h("button", { class: "mini", title: "Down", "aria-label": "Move " + lblOf(k) + " down", onclick: () => rMove(g, i, 1) }, "\u25BC"),
          h("button", { class: "mini", title: "Add a line under this one (a new section, same column)", "aria-label": "Add a line under " + lblOf(k), onclick: () => { rl[g].splice(i + 1, 0, "-"); render(); } }, "\u2014"),
          colG(g) && h("button", { class: "mini", title: "Start a new column under this one", "aria-label": "Start a new column under " + lblOf(k), onclick: () => { rl[g].splice(i + 1, 0, "|"); render(); } }, "\u2016"),
          h("select", { class: "mini lay-g", title: "Move to another list", "aria-label": "Move " + lblOf(k) + " to another list", onchange: e => { const t = e.target.value; if (!t) return; rl[g].splice(i, 1); rl[t].push(k); render(); } },
            h("option", { value: "", selected: true }, "\u21C4"), RM.filter(m => m.k !== g).map(m => h("option", { value: m.k }, "Move to " + NAME[m.k]))));
    // one list, with the headings the menu shows over its sections
    // SECTION HEADINGS YOU TYPE (owner: "Vouchers coming two times and confusing. Give me option to give heading (like
    // People, Voucher)"; migration 139): in Entries, Settings and Extras each section's heading is a box; what is typed
    // rides on the line above the section ("-:Text"; empty = no heading; the first section gets a leading "-:Text");
    // ↺ = the standard heading again
    const named = g => g === "trans" || g === "set" || g === "extra";
    const setHead = (g, i, v, std) => { const l = rl[g], at = i > 0 && isLn(l[i - 1]) ? i - 1 : -1;   // the line just above the section
      const pre = at >= 0 && isCol(l[at]) ? "|" : "-";   // a heading keeps the marker a line or a new column
      const val = v === null || v.trim() === (std || "") ? pre : pre + ":" + v.trim().replace(/[<>"\\]/g, "").slice(0, 30);
      if (at >= 0) l[at] = val; else if (val !== "-") l.splice(i, 0, val);
      render(); };
    const headBox = (g, i, inf) => { const cur = inf ? inf.head : "", std = inf ? inf.std : "", own = cur !== std;
      return h("div", { class: "lay-sh lay-she" }, h("input", { class: "lay-shin", value: cur || "", maxlength: "30", placeholder: std ? "no heading (standard: " + std + ")" : "+ heading",
          title: "The heading over this section in the menu; empty = none", "aria-label": "Heading of this section",
          onchange: e => setHead(g, i, e.target.value, std), onkeydown: e => { if (e.key === "Enter") e.target.blur(); } }),
        own ? h("button", { class: "mini", title: "Back to the standard heading" + (std ? " (" + std + ")" : " (none)"), "aria-label": "Standard heading", onclick: () => setHead(g, i, null, std) }, "\u21BA") : null); };
    const rList = g => { const keys = rl[g], info = R.layoutOf(g, keys), out = []; let sec = -1, prevLine = true, seen = false;
      keys.forEach((k, i) => {
        if (isLn(k)) { if (seen) out.push(rItem(g, k, i, colG(g) && isCol(k))); prevLine = true; return; }
        if (prevLine) { sec++; const inf = info[sec];
          if (named(g)) out.push(headBox(g, i, inf)); else if (inf && inf.head) out.push(h("div", { class: "lay-sh" }, inf.head)); }
        seen = true; prevLine = false; out.push(rItem(g, k, i)); });
      return out.length ? out : [h("div", { class: "s lay-empty" }, g === "rext" ? "Empty: not in the menu until it has an item" : "\u2014")]; };
    const addLn = g => h("div", { class: "lay-addrow" }, h("button", { class: "mini lay-addln", onclick: () => { rl[g].push("-"); render(); } }, "+ Line"),
      colG(g) && h("button", { class: "mini lay-addln", onclick: () => { rl[g].push("|"); render(); } }, "+ New column"));
    const col = (t, g, extra) => h("div", { class: "lay-col" }, h("div", { class: "lay-gh" }, t), rList(g), addLn(g), extra || null);
    const fixedCol = (t, names, note, dev) => h("div", { class: "lay-col lay-fixed" + (dev ? " dev" : "") }, h("div", { class: "lay-gh" }, t, h("span", { class: "lay-only" }, dev ? "only you" : "fixed")),
      names.length ? names.map(n => h("div", { class: "lay-it" }, h("span", { class: "nm", title: n }, n))) : h("div", { class: "s lay-empty" }, "\u2014"),
      h("div", { class: "lay-tip" }, note));
    const devNames = d.order.filter(id => byId[id] && d.menu[id] === "dev" && byId[id].menu !== false).map(id => byId[id].label);
    const railCard = h("div", { class: "card lay-card" }, h("div", { class: "lay-h" }, h("b", {}, "Top menu (laptop)"),
        h("span", { class: "s" }, "laid out as the menus at the top \u00B7 \u25B2 \u25BC order \u00B7 \u2014 a line under an item (same column) \u00B7 \u2016 a new column under an item \u00B7 \u21C6 turns a line into a column and back \u00B7 \u21C4 moves it to another menu \u00B7 the top menu shows your changes at once; Save keeps them")),
      h("div", { class: "lay-tm" },
        h("div", { class: "lay-blk" }, h("div", { class: "lay-bh" }, "\u270D Entries"), col("Entries", "trans")),
        h("div", { class: "lay-blk" }, h("div", { class: "lay-bh" }, "\u2699 Settings"), col("Settings", "set")),
        h("div", { class: "lay-blk" }, h("div", { class: "lay-bh" }, "\u2728 Extras"), col("Extras", "extra"),
          fixedCol("Under Dev", devNames, "Set in \u201CPhone menu & Under Dev\u201D below", true))),
      h("div", { class: "lay-blk lay-rep" }, h("div", { class: "lay-bh" }, "\uD83D\uDCCA Reports"),
        h("div", { class: "lay-tm4" }, col("\uD83D\uDCD2 Accounts", "racc"), col("\uD83D\uDCB0 Loans", "rloan"),
          fixedCol("\uD83C\uDFE2 Common", R.commonItems(), "Shows when the workspace has a Common company"), col("\uD83D\uDCC8 Extra", "rext"))),
      h("div", { class: "lay-tip" }, "The top bar: Entries \u00B7 Reports \u00B7 Settings \u00B7 Extras, and \u2302 Home for the Dashboard. A new column starts only where you put one. Each person sees only the items they may open; a line or heading with nothing under it is not drawn."));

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
      railCard, h("div", { class: "lay-grid" }, dash, prev), menu,
      h("div", { class: "pg-desc" }, "Arrange the top menu of the laptop (its lists, sections and lines), choose the Dashboard tabs, and set the phone menu: its groups, order and Under Dev. Under Dev screens show only to you, in every workspace, until you move them back. Each workspace's \"Hide menu items\" still applies."));
  }

  return { groupOf, devOk, sorted, dashIds, tabOptions, labelOf, page, refresh: () => { if (state.ui.layout && state.ui.layout.draft && JSON.stringify(state.ui.layout.draft) === JSON.stringify(full(L()))) state.ui.layout.draft = null; } };
}
