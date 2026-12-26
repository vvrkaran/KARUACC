// Settings > Workspaces (the owner of the service only, migration 028): every customer's workspace,
// add one, rename, open it to set it up (until it is handed over), hand over, switch off / on.
// Opening a workspace makes the owner its administrator until "Back to my workspace"; each visit is recorded.
import { settingsPage, nf, setSettingsCopy } from "./display.js";

export function makeWorkspaces({ h, sb, state, render, toast, niceError, switchTo, logins, hideable, openOwnSettings }) {
  const fmtD = s => (s ? String(s).slice(0, 10).split("-").reverse().join("/") : "");
  const num = n => nf(Number(n || 0), { count: true });
  // "Copy settings from…" on the Settings screen (owner only): the workspaces and their stored settings
  // ADMINISTRATOR TOO (owner: "Keep a button to copy settings from workspaces for admin"; migration 126): an administrator
  // (not the owner) copies from the other workspaces where they are administrator too (my_admin_ws_settings, one call)
  const isOwner = () => !!(state.ws && state.ws.owner);
  let adminSets = new Map();
  setSettingsCopy({ ok: () => isOwner() || !!(state.me && state.me.role === "admin"), current: () => state.ws && state.ws.id,
    none: () => isOwner() ? "No other workspace." : "No other workspace where you are administrator.",
    list: async () => {
      if (!isOwner()) { const { data, error } = await sb.rpc("my_admin_ws_settings"); if (error) throw new Error(niceError(error));
        adminSets = new Map((data || []).map(r => [r.id, r.settings || {}])); return (data || []).map(r => ({ id: r.id, name: r.name })); }
      const { data, error } = await sb.rpc("owner_workspaces"); if (error) throw new Error(niceError(error)); return (data || []).map(r => ({ id: r.id, name: r.name })); },
    get: async id => { if (!isOwner()) return adminSets.get(id) || {};
      const { data, error } = await sb.rpc("owner_app_settings", { p_ws: id }); if (error) throw new Error(niceError(error)); return data || {}; } });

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
      inp.addEventListener("keydown", e => { if (e.key === "Enter") ok(); if (e.key === "Escape") { e.preventDefault(); done(null); } });
      box.append(h("div", { class: "sheet" }, h("h2", {}, title), h("label", {}, "Name"), inp,
        note && h("div", { class: "s", style: "font-size:13px;color:var(--muted);margin-top:8px" }, note),
        h("div", { class: "row", style: "margin-top:16px;justify-content:flex-end" },
          h("button", { class: "btn sec", onclick: () => done(null) }, "Cancel"), h("button", { class: "btn", onclick: ok }, "Save"))));
      box.addEventListener("click", e => { if (e.target === box) done(null); });
      document.body.append(box); setTimeout(() => { inp.focus(); inp.select(); }, 0);
    });
  }

  // tick the menu items this workspace should not see (owner only; everyone in the workspace stops seeing them)
  function hideBox(r, ui) {
    const hidden = new Set(r.hidden_pages || []);
    const box = h("div", { class: "modal" });
    const close = () => box.remove();
    const items = hideable();
    const lists = ["Work", "Settings"].map(g => {
      const ps = items.filter(p => p.group === g);
      if (!ps.length) return null;
      return h("div", {}, h("div", { class: "s", style: "font-weight:600;margin:10px 0 4px" }, g),
        ps.map(p => {
          const cb = h("input", { type: "checkbox", style: "width:22px;height:22px", checked: hidden.has(p.id),
            onchange: e => { e.target.checked ? hidden.add(p.id) : hidden.delete(p.id); } });
          return h("label", { style: "display:flex;gap:10px;align-items:center;margin:6px 0;font-weight:normal" }, cb, p.label);
        }));
    });
    const save = async () => { close(); call("owner_set_hidden_pages", { p_ws: r.id, p_pages: [...hidden] }, ui, hidden.size ? "Saved: " + hidden.size + " hidden" : "Nothing hidden now"); };
    box.append(h("div", { class: "sheet", style: "max-height:90vh;overflow:auto" },
      h("h2", {}, "Hide menu items · " + r.name),
      h("div", { class: "s", style: "font-size:13px;color:var(--muted)" }, "Ticked items are hidden for everyone in this workspace. Only you can change this. While you set up a workspace you still see everything."),
      ...lists,
      h("div", { class: "row", style: "margin-top:16px;justify-content:space-between;gap:8px;flex-wrap:wrap" },
        h("button", { class: "btn sec", onclick: () => { hidden.clear(); box.querySelectorAll("input").forEach(c => { c.checked = false; }); } }, "Show all"),
        h("div", { class: "row", style: "gap:8px" },
          h("button", { class: "btn sec", onclick: close }, "Cancel"), h("button", { class: "btn", onclick: save }, "Save")))));
    box.addEventListener("click", e => { if (e.target === box) close(); });
    document.body.append(box);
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

  // App settings of a customer's workspace (any time, also after hand-over): the same Settings screen, for that workspace
  async function openSettings(ui, r) {
    if (r.is_home) { openOwnSettings(); return; }   // your own workspace: the normal Settings screen
    const { data, error } = await sb.rpc("owner_app_settings", { p_ws: r.id });
    if (error) { toast(niceError(error)); return; }
    ui.setWs = { id: r.id, name: r.name, settings: data || {},
      save: patch => sb.rpc("owner_set_app_settings", { p_ws: r.id, p_settings: patch }).then(({ data, error }) => {
        if (error) throw new Error(niceError(error));
        if (ui.setWs && ui.setWs.id === r.id && data) ui.setWs.settings = data;
      }) };
    render();
  }

  function page() {
    const ui = (state.ui.workspaces ||= { rows: null, error: "" });
    if (ui.setWs) return settingsPage(h, render, null, null, () => { ui.setWs = null; render(); }, ui.setWs);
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
            num(r.entries) + " entries" + (r.last_entry ? " · last entry " + fmtD(r.last_entry) : "") + " · made " + fmtD(r.created_at)),
          (r.hidden_pages || []).length ? h("div", { class: "s" }, "Hidden: " + r.hidden_pages.map(id => (hideable().find(p => p.id === id) || { label: id }).label).join(", ")) : null),
        h("div", { class: "row", style: "gap:6px;flex-wrap:wrap" },
          !r.is_home && !r.handed_over_at && btn("Open", () => switchTo(r.id), false),
          btn("Logins", () => logins.ownerList(r)),
          btn("Hide menu items", () => hideBox(r, ui)),
          btn("App settings", () => openSettings(ui, r)),
          btn("Rename", async () => { const n = await askName("Rename workspace", r.name); if (n && n !== r.name) call("owner_rename_workspace", { p_ws: r.id, p_name: n }, ui, "Renamed"); }),
          !r.is_home && !r.handed_over_at && btn("Hand over", () => {
            if (confirm("Hand over \"" + r.name + "\" to the customer?\n\nAfter this you can no longer open it. Only the customer and the people they add work in it. (Later, the customer can give you Support access when they need help.)"))
              call("owner_hand_over", { p_ws: r.id }, ui, "Handed over");
          }),
          !r.is_home && btn(r.active ? "Switch off" : "Switch on", () => {
            if (!r.active || confirm("Switch off \"" + r.name + "\"?\n\nIts users can no longer sign in to it. Nothing is deleted; you can switch it on again."))
              call("owner_set_workspace_active", { p_ws: r.id, p_active: !r.active }, ui, r.active ? "Switched off" : "Switched on");
          }))))),
      h("div", { class: "s pg-desc" },
        "Logins: make the customer's administrator login (user name or mobile number + a first password), then Hand over. You can reset a forgotten password later too; that is recorded for the customer to see. App settings: the customer's Settings screen (words, Dashboard, Cash / Bank book ...), also after hand-over."));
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
