// CHART OF ACCOUNTS (owner: "a good UI to manage COA, Group, A/C Head. COA directs only one thing - which book it goes to
// (BS / PL / WC / TPL). Group is just a category. Ignore the old DOS settings like Should come in. Follow the general
// financial rule"). ONE screen, Settings > Chart of accounts:
//   left  = the 9 fixed chart lines under their book (Balance Sheet: Assets / Liabilities, Trading, Profit & Loss), each with
//           its groups (accounts count, 🏦 = a Bank book group) and "+ Group";
//   right = the chosen group: its name and chart line ("Goes to"), Bank book group tick, Switch off, and its ACCOUNTS
//           (tap = the account form, "+ New account" = the form with this group).
// A group's "Should come in" (Dr / Cr side) follows its chart line in the database (migration 066), so it is never asked.
// Search finds groups and accounts. Admin / manager change; others look.
export function makeCoaPage(env) {
  const { h, sb, state, render, toast, niceError, openForm } = env;
  const BOOK = { WC: ["WC", "Working Capital (Balance Sheet)"], BS: ["BS", "Balance Sheet"], TPL: ["TPL", "Trading account"], PL: ["PL", "Profit & Loss"], NPL: ["PL", "Profit & Loss (non-operative)"] };
  // general rule: chart lines 1, 2 assets; 3, 4, 5 liabilities and capital; 6 trading; 7 income; 8 expenses; 9 other income / expenses
  const SECTIONS = [["Balance Sheet · Assets", ["1", "2"]], ["Balance Sheet · Liabilities and capital", ["3", "4", "5"]], ["Trading account", ["6"]], ["Profit & Loss", ["7", "8", "9"]]];
  const canWrite = () => state.me && ["admin", "manager"].includes(state.me.role);
  const phone = () => window.innerWidth / (window.appZoom || 1) < 761;

  async function load(ui) {
    ui.loading = true;
    const [cl, gs, la, bb] = await Promise.all([
      sb.from("chart_lines").select("id,code,name,report_type,subtype,ord").eq("active", true).order("ord"),
      sb.from("account_groups").select("id,name,chart_line_id,active,sort_order,tb_order").order("sort_order", { nullsFirst: false }).order("name").order("id"),
      sb.from("ledger_accounts").select("id,name,group_id,active,kind,phone,cell").order("name").order("id"),
      sb.from("bank_book_groups").select("group_id")]);
    ui.loading = false;
    const err = [cl, gs, la, bb].find(x => x.error);
    if (err) { ui.error = niceError(err.error); render(); return; }
    ui.error = "";
    ui.lines = cl.data || []; ui.groups = gs.data || []; ui.accs = la.data || []; ui.bank = new Set((bb.data || []).map(x => x.group_id));
    if (ui.sel && !ui.groups.some(g => g.id === ui.sel)) ui.sel = null;
    render();
  }
  const reload = ui => load(ui);

  function page() {
    const ui = (state.ui.coa ||= { q: "", sel: null, showOff: false, edit: null });
    if (!ui.lines && !ui.loading && !ui.error) load(ui);
    const can = canWrite();
    const head = h("div", { class: "row coa-top" }, h("h2", {}, "Chart of accounts"),
      h("input", { class: "coa-q", placeholder: "Search a group or an account", value: ui.q, "data-k": "coa-q",
        oninput: e => { ui.q = e.target.value; clearTimeout(ui.t); ui.t = setTimeout(render, 200); } }),
      h("span", { class: "grow" }),
      canWrite() && ui.lines && h("button", { class: "btn sec" + (ui.tbo ? " on" : ""), title: "One order of all the groups for the Trial Balance", onclick: () => { ui.tbo = !ui.tbo; render(); } }, ui.tbo ? "‹ Chart of accounts" : "⇅ Trial Balance order"),
      h("label", { class: "chk s" }, h("input", { type: "checkbox", checked: ui.showOff, onchange: e => { ui.showOff = e.target.checked; render(); } }), "Show switched off"));
    if (ui.error) return h("div", { class: "coa" }, head, h("div", { class: "err" }, ui.error));
    if (!ui.lines) return h("div", { class: "coa" }, head, h("div", { class: "card s" }, "Loading…"));

    if (ui.tbo && canWrite()) return h("div", { class: "coa" }, head, tbOrderView(ui));
    const q = ui.q.trim().toLowerCase();
    const live = x => ui.showOff || x.active;
    const accsOf = gid => ui.accs.filter(a => a.group_id === gid && live(a));
    const hit = g => !q || g.name.toLowerCase().includes(q) || accsOf(g.id).some(a => a.name.toLowerCase().includes(q));
    const groupsOf = lid => ui.groups.filter(g => g.chart_line_id === lid && live(g) && hit(g));
    const lineOf = id => ui.lines.find(l => l.id === id);
    const noLine = ui.groups.filter(g => !g.chart_line_id && live(g) && hit(g));
    // the first group found is opened while searching
    if (q && (!ui.sel || !hit(ui.groups.find(g => g.id === ui.sel) || { name: "", id: "" }))) { const f = ui.groups.find(g => live(g) && hit(g)); ui.sel = f ? f.id : null; }

    const tag = l => { const b = BOOK[l.subtype] || BOOK[l.report_type] || ["", ""]; return h("span", { class: "coa-book b-" + b[0], title: "Goes to: " + b[1] }, b[0]); };
    const grpRow = g => h("button", { class: "coa-g" + (ui.sel === g.id ? " on" : "") + (g.active ? "" : " off"), onclick: () => { ui.sel = g.id; ui.edit = null; render(); } },
      h("span", { class: "nm" }, g.name), ui.bank.has(g.id) && h("span", { class: "coa-bank", title: "Bank book group: each account here has its own Bank book" }, "🏦"),
      h("span", { class: "n" }, String(accsOf(g.id).length)));
    // ORDER MODE of a chart line (owner: "how can the groups be ordered? Provide me a UI"): ▲ ▼ move a group, A–Z puts them
    // back in name order; each move is saved at once (set_group_order) and every report lists the groups in this order
    const ordRow = (g, i, n, l) => h("div", { class: "coa-g coa-ord" + (g.active ? "" : " off") },
      h("span", { class: "coa-no" }, String(i + 1)), h("span", { class: "nm" }, g.name),
      h("button", { class: "mini", title: "Move up", disabled: i === 0 ? true : null, onclick: () => moveGroup(ui, l, g, -1) }, "▲"),
      h("button", { class: "mini", title: "Move down", disabled: i === n - 1 ? true : null, onclick: () => moveGroup(ui, l, g, 1) }, "▼"));
    const lineBox = l => { const ord = ui.ordLine === l.id && !q, gs = ord ? ui.groups.filter(g => g.chart_line_id === l.id && live(g)) : groupsOf(l.id); if (q && !gs.length) return null;
      return h("div", { class: "coa-line" + (ord ? " ordering" : "") },
        h("div", { class: "coa-lh" }, h("b", {}, l.name), tag(l), h("span", { class: "grow" }),
          can && !ord && gs.length > 1 && !q && h("button", { class: "linkbtn", title: "Change the order of the groups under " + l.name + " (the reports follow it)", onclick: () => { ui.ordLine = l.id; render(); } }, "⇅ Order"),
          can && ord && h("button", { class: "linkbtn", title: "Back to name order (A–Z)", onclick: () => sortAZ(ui, l) }, "A–Z"),
          can && ord && h("button", { class: "btn mini", onclick: () => { ui.ordLine = null; render(); } }, "Done"),
          can && !ord && h("button", { class: "linkbtn", title: "A new group under " + l.name, onclick: () => newGroup(ui, l) }, "+ Group")),
        ord && h("div", { class: "s coa-ordh" }, "▲ ▼ move a group. Saved at once; the Trial Balance, P&L and Balance Sheet list the groups in this order."),
        gs.length ? (ord ? gs.map((g, i) => ordRow(g, i, gs.length, l)) : gs.map(grpRow)) : h("div", { class: "s coa-none" }, "No groups"),
        ui.edit && ui.edit.newIn === l.id ? groupEditor(ui, null, l) : null); };
    const left = h("div", { class: "coa-left" },
      SECTIONS.map(([title, codes]) => { const ls = ui.lines.filter(l => codes.includes(l.code)).map(lineBox).filter(Boolean);
        return ls.length ? h("div", { class: "coa-sec" }, h("div", { class: "coa-st" }, title), ls) : null; }),
      noLine.length ? h("div", { class: "coa-sec" }, h("div", { class: "coa-st bad" }, "Not on a chart line (choose one)"), noLine.map(grpRow)) : null);

    const g = ui.groups.find(x => x.id === ui.sel);
    const right = h("div", { class: "coa-right" }, g ? groupPanel(ui, g, lineOf(g.chart_line_id), accsOf(g.id), q, can)
      : h("div", { class: "card s" }, "Choose a group on the left to see and change its accounts."));
    const body = phone() ? (g ? [h("button", { class: "mini back-btn", onclick: () => { ui.sel = null; render(); } }, "‹ All groups"), right] : [left])
      : [h("div", { class: "coa-grid" }, left, right)];
    return h("div", { class: "coa" }, head,
      h("div", { class: "s pg-desc" }, "Chart line = which statement the group goes to (Balance Sheet / Working Capital / Trading / P&L). A group is a category of accounts. The Dr / Cr side follows the chart line."),
      body);
  }

  // the chosen group: name and chart line, Bank book group, its accounts
  function groupPanel(ui, g, l, accs, q, can) {
    const shown = q && !g.name.toLowerCase().includes(q) ? accs.filter(a => a.name.toLowerCase().includes(q)) : accs;
    const editing = ui.edit && ui.edit.id === g.id;
    return h("div", { class: "card coa-panel" },
      editing ? groupEditor(ui, g, l) : h("div", { class: "coa-ph" },
        h("div", { class: "grow" }, h("h3", {}, g.name, g.active ? null : h("span", { class: "s" }, " · switched off")),
          h("div", { class: "s" }, l ? "Goes to " + l.name + " · " + ((BOOK[l.subtype] || BOOK[l.report_type] || ["", ""])[1]) : "Not on a chart line")),
        can && h("button", { class: "btn sec", onclick: () => { ui.edit = { id: g.id }; render(); } }, "✎ Change"),
        can && h("label", { class: "chk s coa-bb", title: "Every account in a Bank book group has its own Bank book" },
          h("input", { type: "checkbox", checked: ui.bank.has(g.id), onchange: e => setBank(ui, g, e.target.checked) }), "Bank book group"),
        can && (g.active ? h("button", { class: "linkbtn danger", onclick: () => setActive(ui, g, false) }, "Switch off")
          : h("button", { class: "linkbtn", onclick: () => setActive(ui, g, true) }, "Switch on"))),
      h("div", { class: "coa-ah" }, h("b", {}, accs.length + (accs.length === 1 ? " account" : " accounts")), h("span", { class: "grow" }),
        can && h("button", { class: "btn", onclick: () => openForm("ledgers", null, { group_id: g.id }, { onDone: () => reload(ui) }) }, "+ New account")),
      shown.length ? h("div", { class: "coa-accs" }, shown.map(a => h("button", { class: "coa-a" + (a.active ? "" : " off"),
          onclick: () => can ? openAcc(ui, a) : null, disabled: can ? null : true },
          h("span", { class: "nm" }, a.name), a.kind === "Bank" && h("span", { class: "coa-bank" }, "Bank"), !a.active && h("span", { class: "s" }, "off"),
          h("span", { class: "s" }, [a.cell, a.phone].filter(Boolean).join(", ")))))
        : h("div", { class: "s", style: "padding:10px 0" }, accs.length ? "No account matches the search." : "No accounts in this group yet."));
  }
  async function openAcc(ui, a) {
    const { data, error } = await sb.from("ledger_accounts").select("*").eq("id", a.id).single();
    if (error) { toast(niceError(error)); return; }
    openForm("ledgers", data, null, { onDone: () => reload(ui) });
  }

  // name + chart line, for a new group (in a chart line) or a group being changed
  function groupEditor(ui, g, l) {
    const name = h("input", { value: g ? g.name : "", placeholder: "Group name", "data-k": "coa-gname" });
    const sel = h("select", {}, ui.lines.map(x => h("option", { value: x.id }, x.name + " · " + (BOOK[x.subtype] || BOOK[x.report_type] || ["", ""])[0])));
    sel.value = (g && g.chart_line_id) || (l && l.id) || ui.lines[0].id;
    const msg = h("div", { class: "err", style: "display:none" });
    const save = async () => {
      const v = { name: name.value.trim(), chart_line_id: sel.value };
      if (!v.name) { msg.textContent = "Type the group name."; msg.style.display = ""; name.focus(); return; }
      const r = g ? await sb.from("account_groups").update(v).eq("id", g.id).select().single() : await sb.from("account_groups").insert(v).select().single();
      if (r.error) { msg.textContent = niceError(r.error); msg.style.display = ""; return; }
      ui.edit = null; ui.sel = r.data.id; toast(g ? "Group saved" : "Group added"); reload(ui);
    };
    const cancel = () => { ui.edit = null; render(); };
    const keys = e => { if (e.key === "Enter") { e.preventDefault(); save(); } else if (e.key === "Escape") { e.preventDefault(); cancel(); } };
    name.addEventListener("keydown", keys); sel.addEventListener("keydown", keys);
    setTimeout(() => { if (name.isConnected && document.activeElement !== sel) name.focus(); }, 0);
    return h("div", { class: "coa-ed" }, h("div", { class: "row" },
        h("div", { class: "grow" }, h("label", {}, g ? "Group name" : "New group"), name),
        h("div", {}, h("label", {}, "Goes to (chart line)"), sel)),
      g && g.chart_line_id && h("div", { class: "s" }, "Changing the chart line moves the group's accounts, past figures too."),
      msg,
      h("div", { class: "row", style: "justify-content:flex-end;gap:8px" }, h("button", { class: "btn sec", onclick: cancel }, "Cancel"), h("button", { class: "btn", onclick: save }, g ? "Save" : "Add group")));
  }
  function newGroup(ui, l) { ui.edit = { newIn: l.id }; render(); }
  // TRIAL BALANCE ORDER (owner: "overall groups order to show in the Trial Balance: how to arrange?"): every group in one
  // list, across the chart lines; ▲ ▼ move (saved at once, set_group_tb_order with the whole list); "Back to chart order"
  // clears it. Only the Trial Balance (Accounts and Common) follows it; the Balance Sheet / P&L keep their chart lines.
  function tbList(ui) {
    const lo = id => { const l = ui.lines.find(x => x.id === id); return l ? l.ord : 99; };
    return ui.groups.slice().sort((a, b) => (a.tb_order == null) - (b.tb_order == null) || (a.tb_order != null && b.tb_order != null ? a.tb_order - b.tb_order : 0)
      || lo(a.chart_line_id) - lo(b.chart_line_id) || (a.sort_order == null) - (b.sort_order == null) || (a.sort_order || 0) - (b.sort_order || 0) || a.name.localeCompare(b.name));
  }
  async function saveTb(ui, list) {
    list.forEach((g, i) => { g.tb_order = list.length ? i + 1 : null; }); render();
    const { error } = await sb.rpc("set_group_tb_order", { p_ids: list.map(g => g.id) });
    if (error) { toast(niceError(error)); reload(ui); }
  }
  function tbOrderView(ui) {
    const all = tbList(ui), shown = all.filter(g => ui.showOff || g.active), set = ui.groups.some(g => g.tb_order != null);
    const lname = id => { const l = ui.lines.find(x => x.id === id); return l ? l.name : "No chart line"; };
    const move = (g, dir) => { const i = shown.indexOf(g), o = shown[i + dir]; if (!o) return; const a = all.indexOf(g), b = all.indexOf(o); all[a] = o; all[b] = g; saveTb(ui, all); };
    return h("div", { class: "card coa-tbo" },
      h("div", { class: "row" }, h("h3", { class: "grow" }, "Trial Balance order"),
        set && h("button", { class: "linkbtn", onclick: () => { if (confirm("Back to the chart order (the groups by chart line, as in the Balance Sheet / P&L)?")) { ui.groups.forEach(g => { g.tb_order = null; }); saveTb(ui, []); } } }, "Back to chart order")),
      h("div", { class: "s" }, "The order of the groups in the Trial Balance (Accounts and Common). ▲ ▼ move a group; saved at once. " + (set ? "" : "Now in the chart order. ") + "The Balance Sheet and P&L keep their chart lines (⇅ Order in each chart line)."),
      h("div", { class: "coa-tbl" }, shown.map((g, i) => h("div", { class: "coa-g coa-ord" + (g.active ? "" : " off") },
        h("span", { class: "coa-no" }, String(i + 1)), h("span", { class: "nm" }, g.name), h("span", { class: "s coa-ln" }, lname(g.chart_line_id)),
        h("button", { class: "mini", title: "Move up", disabled: i === 0 ? true : null, onclick: () => move(g, -1) }, "▲"),
        h("button", { class: "mini", title: "Move down", disabled: i === shown.length - 1 ? true : null, onclick: () => move(g, 1) }, "▼")))));
  }
  // save the order of one chart line's groups (all of them, switched off too: 1, 2, 3 ...)
  async function saveOrder(ui, l, list) {
    const ids = list.map(g => g.id);
    list.forEach((g, i) => { g.sort_order = i + 1; });
    const rest = ui.groups.filter(g => g.chart_line_id !== l.id);
    ui.groups = rest.concat(list); render();
    const { error } = await sb.rpc("set_group_order", { p_ids: ids });
    if (error) { toast(niceError(error)); reload(ui); }
  }
  function moveGroup(ui, l, g, dir) {
    const all = ui.groups.filter(x => x.chart_line_id === l.id), shown = all.filter(x => ui.showOff || x.active);
    const i = shown.indexOf(g), other = shown[i + dir]; if (!other) return;
    const a = all.indexOf(g), b = all.indexOf(other); all[a] = other; all[b] = g;
    saveOrder(ui, l, all);
  }
  function sortAZ(ui, l) {
    if (!confirm("Put the groups under " + l.name + " back in name order (A–Z)?")) return;
    saveOrder(ui, l, ui.groups.filter(x => x.chart_line_id === l.id).sort((a, b) => a.name.localeCompare(b.name)));
  }

  async function setActive(ui, g, on) {
    if (!on && !confirm("Switch off the group " + g.name + "? (Only a group with no active accounts can be switched off.)")) return;
    const { error } = await sb.from("account_groups").update({ active: on }).eq("id", g.id);
    if (error) { toast(niceError(error)); return; }
    toast(on ? "Switched on" : "Switched off"); reload(ui);
  }
  async function setBank(ui, g, on) {
    const ids = new Set(ui.bank); on ? ids.add(g.id) : ids.delete(g.id);
    const { error } = await sb.rpc("set_bank_book_groups", { p_groups: [...ids] });
    if (error) { toast(niceError(error)); render(); return; }
    toast(on ? g.name + " is a Bank book group" : g.name + " is no longer a Bank book group"); reload(ui);
  }

  page.refresh = () => { const u = state.ui.coa; if (u) { u.lines = null; u.error = ""; } };
  return page;
}
