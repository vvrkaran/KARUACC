// Settings > Workspaces (the owner of the service only, migration 028): every customer's workspace,
// add one, rename, open it to set it up (until it is handed over), hand over, switch off / on.
// Opening a workspace makes the owner its administrator until "Back to my workspace"; each visit is recorded.
export function makeWorkspaces({ h, sb, state, render, toast, niceError, switchTo }) {
  const fmtD = s => (s ? String(s).slice(0, 10).split("-").reverse().join("/") : "");
  const num = n => Number(n || 0).toLocaleString("en-IN");

  async function load(ui) {
    const { data, error } = await sb.rpc("owner_workspaces");
    ui.error = error ? niceError(error) : ""; ui.rows = data || []; render();
  }

  // a small box asking for a name; resolves with the text, or null on Cancel
  function askName(title, value, note) {
    return new Promise(resolve => {
      const box = h("div", { class: "modal" });
      const inp = h("input", { value: value || "", placeholder: "Customer or business name", maxlength: 80 });
      const done = v => { box.remove(); resolve(v); };
      const ok = () => { const v = inp.value.trim(); if (v.length >= 2) done(v); else inp.focus(); };
      inp.addEventListener("keydown", e => { if (e.key === "Enter") ok(); if (e.key === "Escape") done(null); });
      box.append(h("div", { class: "sheet" }, h("h2", {}, title), h("label", {}, "Name"), inp,
        note && h("div", { class: "s", style: "font-size:13px;color:var(--muted);margin-top:8px" }, note),
        h("div", { class: "row", style: "margin-top:16px;justify-content:flex-end" },
          h("button", { class: "btn sec", onclick: () => done(null) }, "Cancel"), h("button", { class: "btn", onclick: ok }, "Save"))));
      box.addEventListener("click", e => { if (e.target === box) done(null); });
      document.body.append(box); setTimeout(() => { inp.focus(); inp.select(); }, 0);
    });
  }

  async function call(fn, args, ui, okText) {
    const { error } = await sb.rpc(fn, args);
    if (error) { toast(niceError(error)); return false; }
    if (okText) toast(okText);
    ui.rows = null; ui.started = false; render();
    return true;
  }

  async function addNew(ui) {
    const name = await askName("New workspace", "", "It starts with basic account groups, a Cash account and a \"Bank Accounts\" group for bank books. Open it to add the customer's companies and accounts, or to import their old DOS files.");
    if (!name) return;
    const { data, error } = await sb.rpc("owner_create_workspace", { p_name: name });
    if (error) return toast(niceError(error));
    ui.rows = null; ui.started = false; render();
    if (confirm("Workspace \"" + name + "\" is ready. Open it now to set it up?")) switchTo(data);
  }

  function statusOf(r) {
    if (r.is_home) return h("span", { class: "tag head" }, "Your own");
    if (!r.active) return h("span", { class: "tag off" }, "Switched off");
    if (r.handed_over_at) return h("span", { class: "tag" }, "Handed over " + fmtD(r.handed_over_at));
    return h("span", { class: "tag warnt" }, "Setting up");
  }

  function page() {
    const ui = (state.ui.workspaces ||= { rows: null, error: "" });
    if (!ui.rows && !ui.started) { ui.started = true; load(ui); }
    const btn = (text, onclick, sec = true) => h("button", { class: sec ? "btn sec" : "btn", style: "height:36px;padding:0 12px", onclick }, text);
    return h("div", {},
      h("div", { class: "row", style: "align-items:center;flex-wrap:wrap;gap:8px" }, h("h2", { class: "grow", style: "margin:0" }, "Workspaces"),
        h("button", { class: "btn", onclick: () => addNew(ui) }, "+ New workspace")),
      h("div", { class: "s", style: "font-size:13px;color:var(--muted);margin:6px 0 10px" },
        "One workspace per customer: their own companies, accounts and users. Until you hand it over you can open it to set it up; every visit is recorded and the customer's administrator can see the list."),
      ui.error && h("div", { class: "err" }, ui.error),
      h("div", { class: "card" }, !ui.rows ? "Loading..." : ui.rows.map(r => h("div", { class: "item", style: "flex-wrap:wrap;gap:8px" },
        h("div", { class: "grow", style: "min-width:200px" },
          h("div", { class: "t" }, r.name, " ", statusOf(r)),
          h("div", { class: "s" }, num(r.companies) + (r.companies === 1 ? " company" : " companies") + " · " + num(r.users) + (r.users === 1 ? " user" : " users") + " · " +
            num(r.entries) + " entries" + (r.last_entry ? " · last entry " + fmtD(r.last_entry) : "") + " · made " + fmtD(r.created_at))),
        h("div", { class: "row", style: "gap:6px;flex-wrap:wrap" },
          !r.is_home && !r.handed_over_at && btn("Open", () => switchTo(r.id), false),
          btn("Rename", async () => { const n = await askName("Rename workspace", r.name); if (n && n !== r.name) call("owner_rename_workspace", { p_ws: r.id, p_name: n }, ui, "Renamed"); }),
          !r.is_home && !r.handed_over_at && btn("Hand over", () => {
            if (confirm("Hand over \"" + r.name + "\" to the customer?\n\nAfter this you can no longer open it. Only the customer and the people they add work in it. (Later, the customer can give you Support access when they need help.)"))
              call("owner_hand_over", { p_ws: r.id }, ui, "Handed over");
          }),
          !r.is_home && btn(r.active ? "Switch off" : "Switch on", () => {
            if (!r.active || confirm("Switch off \"" + r.name + "\"?\n\nIts users can no longer sign in to it. Nothing is deleted; you can switch it on again."))
              call("owner_set_workspace_active", { p_ws: r.id, p_active: !r.active }, ui, r.active ? "Switched off" : "Switched on");
          }))))),
      h("div", { class: "s", style: "font-size:13px;color:var(--muted)" },
        "A workspace can be handed over once it has the customer's administrator login. Logins by user name or mobile number come in the next update."));
  }

  // the line at the very top while the owner works inside a customer's workspace
  function banner() {
    const w = state.ws;
    if (!w || !w.acting) return null;
    return h("div", { class: "warn", style: "margin:0;border-radius:0;display:flex;gap:10px;align-items:center;flex-wrap:wrap" },
      h("span", { class: "grow" }, "Setting up \"" + w.name + "\" as its administrator. This visit is recorded."),
      h("button", { class: "btn sec", style: "height:32px;padding:0 12px", onclick: () => switchTo(null) }, "‹ Back to my workspace"));
  }

  return { page, banner };
}
