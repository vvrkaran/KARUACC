// Logins by user name and / or mobile number + password (migration 030, Edge Function manage-login).
// Used by Settings > Users (the workspace administrator, or the owner setting a workspace up) and by
// Settings > Workspaces > Logins (the owner, any workspace, also after hand-over).
import { pwBox } from "./pwbox.js";
export function makeLogins({ h, sb, toast, niceError }) {
  const ROLES = ["admin", "manager", "agent", "viewer"];

  // a readable password: 3 letters + 4 digits + 1 letter, no look-alike letters (l, o, i)
  function newPassword() {
    const L = "abcdefghjkmnpqrstuvwxyz", r = n => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };
    let s = ""; for (let i = 0; i < 3; i++) s += L[r(L.length)];
    s = s[0].toUpperCase() + s.slice(1);
    for (let i = 0; i < 4; i++) s += String(r(10));
    return s + L[r(L.length)];
  }

  async function call(body) {
    const { data, error } = await sb.functions.invoke("manage-login", { body });
    if (error) {
      let m = error.message;
      try { const j = await error.context.json(); if (j && j.error) m = j.error; } catch (e) {}
      if (/Failed to send a request|Failed to fetch/i.test(m)) m = "The login service is not reachable. It is published by the GitHub Action \"Apply database migrations\"; check that it ran.";
      throw new Error(m);
    }
    return data;
  }

  // what to tell the person: shown once, so it can be written down or copied
  function handOut(title, lines, onClose) {
    const box = h("div", { class: "modal" });
    const text = lines.map(([k, v]) => k + ": " + v).join("\n");
    const close = () => { box.remove(); onClose && onClose(); };
    box.append(h("div", { class: "sheet" }, h("h2", {}, title),
      h("div", { class: "card", style: "font-size:18px;line-height:1.7;margin:8px 0" },
        lines.map(([k, v]) => h("div", {}, h("span", { style: "color:var(--muted)" }, k + ": "), h("b", { style: "user-select:all" }, v)))),
      h("div", { class: "s", style: "font-size:13px;color:var(--muted)" }, "Give these to the person. At the first sign-in they must choose their own password. This password is not shown again."),
      h("div", { class: "row", style: "margin-top:16px;justify-content:flex-end;gap:8px" },
        h("button", { class: "btn sec", onclick: async () => { try { await navigator.clipboard.writeText(text); toast("Copied"); } catch (e) { toast("Could not copy"); } } }, "Copy"),
        h("button", { class: "btn", onclick: close }, "Done"))));
    document.body.append(box);
  }

  // "+ New login" for a workspace (wsId null = the workspace you are in)
  function newLogin(wsId, onDone, wsName) {
    const box = h("div", { class: "modal" });
    const close = () => box.remove();
    const name = h("input", { placeholder: "Person's name", maxlength: 60 });
    const login = h("input", { placeholder: "e.g. ravi or ravi.k", maxlength: 30, autocapitalize: "off", autocomplete: "off", spellcheck: false });
    const mobile = h("input", { type: "tel", placeholder: "10-digit mobile", maxlength: 16, autocomplete: "off" });
    const role = h("select", {}, ROLES.map(r => h("option", { value: r, selected: r === "admin" && !!wsName }, r)));
    const pass = h("input", { value: newPassword(), autocomplete: "off", spellcheck: false });
    const msg = h("div");
    const save = async e => {
      msg.replaceChildren();
      if (!login.value.trim() && !mobile.value.trim()) return msg.replaceChildren(h("div", { class: "err" }, "Give a user name or a mobile number (or both)."));
      if (pass.value.length < 8) return msg.replaceChildren(h("div", { class: "err" }, "The password must have at least 8 characters."));
      e.target.disabled = true;
      try {
        await call({ action: "create", workspace_id: wsId, name: name.value.trim(), login_name: login.value.trim(), mobile: mobile.value.trim(), role: role.value, password: pass.value });
        close();
        const lines = [];
        if (login.value.trim()) lines.push(["User name", login.value.trim().toLowerCase()]);
        if (mobile.value.trim()) lines.push(["Mobile", mobile.value.trim()]);
        lines.push(["Password", pass.value]);
        handOut("Login made" + (name.value.trim() ? " for " + name.value.trim() : ""), lines, onDone);
      } catch (err) { e.target.disabled = false; msg.replaceChildren(h("div", { class: "err" }, err.message)); }
    };
    box.append(h("div", { class: "sheet", style: "max-height:90vh;overflow:auto" },
      h("h2", {}, "New login" + (wsName ? " · " + wsName : "")),
      h("div", { class: "s", style: "font-size:13px;color:var(--muted)" }, "No email needed. The person signs in with the user name OR the mobile number, and the password."),
      h("label", {}, "Name"), name, h("label", {}, "User name"), login, h("label", {}, "Mobile number"), mobile,
      h("label", {}, "Role"), role,
      h("label", {}, "First password (they change it at the first sign-in)"),
      h("div", { class: "row", style: "gap:8px" }, h("div", { class: "grow" }, pass), h("button", { class: "btn sec", onclick: () => { pass.value = newPassword(); } }, "New")),
      msg,
      h("div", { class: "row", style: "margin-top:16px;justify-content:flex-end;gap:8px" },
        h("button", { class: "btn sec", onclick: close }, "Cancel"), h("button", { class: "btn", onclick: save }, "Make login"))));
    document.body.append(box); setTimeout(() => name.focus(), 0);
  }

  // "Reset password" for one person
  async function resetPassword(r, onDone) {
    const who = r.login_name || r.mobile || r.email;   // the internal address only for old email logins
    if (!confirm("Give " + (r.name || who) + " a new password?\n\nThe old one stops working at once. They must choose their own at the next sign-in.")) return;
    const pw = newPassword();
    try {
      await call({ action: "reset", user_id: r.user_id, password: pw });
      handOut("New password for " + (r.name || who), [[r.login_name ? "User name" : r.mobile ? "Mobile" : "Email", who], ["Password", pw]], onDone);
    } catch (err) { toast(err.message); }
  }

  // "Change name" (owner: "the descriptive name is wrong; change the name text only, not the user name"; migration 073
  // login_set_name): the name the screens show; sign-in and password stay.
  function changeName(r, onDone) {
    const box = h("div", { class: "modal" });
    const close = () => box.remove();
    const name = h("input", { value: r.name || "", maxlength: 60, autocomplete: "off", placeholder: "e.g. Ravi Kumar" });
    const msg = h("div");
    const save = async () => {
      msg.replaceChildren();
      const { data, error } = await sb.rpc("login_set_name", { p_user: r.user_id, p_name: name.value });
      if (error) return msg.replaceChildren(h("div", { class: "err" }, niceError(error)));
      close(); toast("Name changed to " + data); if (onDone) onDone();
    };
    name.addEventListener("keydown", e => { if (e.key === "Enter") save(); else if (e.key === "Escape") { e.preventDefault(); close(); } });
    box.append(h("div", { class: "sheet", style: "max-width:420px" },
      h("h2", {}, "Change name"),
      h("div", { class: "s", style: "font-size:13px;color:var(--muted)" }, "The name shown on the screens. How they sign in (" + (signInText(r) || "-") + ") and the password stay the same."),
      h("label", {}, "Name"), name, msg,
      h("div", { class: "row", style: "margin-top:16px;justify-content:flex-end;gap:8px" },
        h("button", { class: "btn sec", onclick: close }, "Cancel"), h("button", { class: "btn", onclick: save }, "Save"))));
    box.addEventListener("click", e => { if (e.target === box) close(); });
    document.body.append(box); setTimeout(() => { name.focus(); name.select(); }, 0);
  }

  // "Change sign-in": a new user name and / or mobile for an existing login (migration 072 login_change); the password stays.
  // User names sign in without a workspace, so they are unique across ALL workspaces: when one is taken, the owner is told by
  // whom and where (change that one first), an administrator only that it is taken.
  function changeSignIn(r, onDone) {
    const box = h("div", { class: "modal" });
    const close = () => box.remove();
    const login = h("input", { value: r.login_name || "", autocomplete: "off", placeholder: "e.g. ravi" });
    const mobile = h("input", { value: r.mobile || "", inputmode: "numeric", autocomplete: "off", placeholder: "10 digits" });
    const msg = h("div");
    const save = async e => {
      msg.replaceChildren(); e.target.disabled = true;
      const { data, error } = await sb.rpc("login_change", { p_user: r.user_id, p_login: login.value, p_mobile: mobile.value });
      e.target.disabled = false;
      if (error) return msg.replaceChildren(h("div", { class: "err" }, niceError(error)));
      close();
      toast((r.name || "The person") + " now signs in with " + [data && data.login_name, data && data.mobile].filter(Boolean).join(" or ") + " (same password)");
      if (onDone) onDone();
    };
    const keys = e => { if (e.key === "Enter") save({ target: e.target }); else if (e.key === "Escape") { e.preventDefault(); close(); } };
    login.addEventListener("keydown", keys); mobile.addEventListener("keydown", keys);
    box.append(h("div", { class: "sheet", style: "max-width:460px" },
      h("h2", {}, "Change sign-in · " + person(r)),
      h("div", { class: "s", style: "font-size:13px;color:var(--muted)" }, "The password stays the same. Tell the person their new user name. A user name is used by one login only, in all workspaces."),
      h("label", {}, "User name"), login, h("label", {}, "Mobile number"), mobile,
      msg,
      h("div", { class: "row", style: "margin-top:16px;justify-content:flex-end;gap:8px" },
        h("button", { class: "btn sec", onclick: close }, "Cancel"), h("button", { class: "btn", onclick: save }, "Save"))));
    box.addEventListener("click", e => { if (e.target === box) close(); });
    document.body.append(box); setTimeout(() => { login.focus(); login.select(); }, 0);
  }

  // a person's name for the screen (never the internal ...@login.invalid address)
  const person = r => r.name || r.login_name || r.mobile || (r.email && !/@login\.invalid$/.test(r.email) ? r.email : "") || "user";

  // how a person signs in, for lists
  const signInText = r => [r.login_name, r.mobile].filter(Boolean).join(" · ") || (r.email && !/@login\.invalid$/.test(r.email) ? r.email : "");

  // the owner: the logins of one workspace (Settings > Workspaces > Logins)
  function ownerList(ws) {
    const box = h("div", { class: "modal" });
    const close = () => box.remove();
    const list = h("div", { class: "card" }, "Loading...");
    const sbtn = (t, on) => h("button", { class: "btn sec", style: "height:36px;padding:0 12px", onclick: on }, t);
    const load = async () => {
      const [r1, r2, r3] = await Promise.all([sb.rpc("owner_logins", { p_ws: ws.id }), sb.rpc("owner_login_workspaces", { p_ws: ws.id }), sb.rpc("owner_ws_members", { p_ws: ws.id })]);
      const error = r1.error; if (error) return list.replaceChildren(h("div", { class: "err" }, niceError(error)));
      const data = r1.data || [], also = r2.error ? [] : r2.data || [], members = r3.error ? [] : r3.data || [];
      const remove = async (userId, wsId, wsName, who) => {
        if (!confirm("Take " + who + " out of \"" + wsName + "\"?\n\nThey can no longer switch to it. Their own workspace and login stay.")) return;
        const { error } = await sb.rpc("owner_remove_member", { p_user: userId, p_ws: wsId });
        if (error) return toast(niceError(error));
        toast("Taken out of " + wsName); load();
      };
      const rows = data.map(r => {
        const mine = also.filter(a => a.user_id === r.user_id), who = r.name || signInText(r);
        return h("div", { class: "item", style: "flex-wrap:wrap;gap:8px" },
          h("div", { class: "grow", style: "min-width:180px" }, h("div", { class: "t" }, who),
            h("div", { class: "s" }, signInText(r) + " · " + r.role + (r.active ? "" : " · not active") + (r.must_change_pw ? " · has not chosen own password yet" : "")),
            mine.length ? h("div", { class: "s" }, "Also works in: ", mine.map(a => h("span", { class: "tag", style: "margin-right:4px" }, a.workspace + " · " + a.role + " ",
              h("button", { class: "mini", title: "Take out of " + a.workspace, "aria-label": "Take out of " + a.workspace, onclick: () => remove(r.user_id, a.workspace_id, a.workspace, who) }, "✕")))) : null),
          sbtn("Change name", () => changeName(r, load)),
          sbtn("Change sign-in", () => changeSignIn(r, load)),
          sbtn("Reset password", () => resetPassword(r, load)),
          sbtn("+ Another workspace", () => addToWorkspace(r, ws, mine, load)));
      });
      const others = members.length ? [h("h3", { style: "margin:14px 0 6px" }, "From other workspaces"),
        ...members.map(m => h("div", { class: "item", style: "flex-wrap:wrap;gap:8px" },
          h("div", { class: "grow", style: "min-width:180px" }, h("div", { class: "t" }, m.name || signInText(m)),
            h("div", { class: "s" }, signInText(m) + " · " + m.role + " here · own workspace " + m.home + (m.active ? "" : " · not active"))),
          sbtn("Take out", () => remove(m.user_id, ws.id, ws.name, m.name || signInText(m)))))] : [];
      list.replaceChildren(...(data.length ? rows : [h("div", { class: "s" }, "No logins yet. Make the customer's administrator login first.")]), ...others);
    };
    box.append(h("div", { class: "sheet", style: "max-height:90vh;overflow:auto;max-width:640px" },
      h("div", { class: "row", style: "align-items:center;gap:8px" }, h("h2", { class: "grow", style: "margin:0" }, "Logins · " + ws.name),
        h("button", { class: "btn sec", title: "Let a login of another workspace also work here", onclick: () => addFromOther(ws, load) }, "+ Add from another workspace"),
        h("button", { class: "btn", onclick: () => newLogin(ws.id, load, ws.name) }, "+ New login")),
      h("div", { class: "s", style: "font-size:13px;color:var(--muted);margin:6px 0 10px" }, "Making a login, changing a sign-in and resetting a password are recorded; the customer's administrator can see it."),
      list,
      h("div", { class: "row", style: "margin-top:12px;justify-content:flex-end" }, h("button", { class: "btn sec", onclick: close }, "Close"))));
    box.addEventListener("click", e => { if (e.target === box) close(); });
    document.body.append(box); load();
  }

  // THE OTHER WAY ROUND (owner: "in this workspace one login is not coming; from the other workspace I can assign him"): in a
  // workspace's Logins, "+ Add from another workspace" lists the logins of every OTHER workspace (owner_logins of each, read
  // together; the ones already in this workspace are left out), grouped by their own workspace; choose one and the role here
  // (owner_add_member, migration 088; recorded in this workspace's Activity log)
  async function addFromOther(ws, onDone) {
    const { data: wss, error } = await sb.rpc("owner_workspaces");
    if (error) return toast(niceError(error));
    const others = (wss || []).filter(w => w.id !== ws.id);
    if (!others.length) return toast("There is no other workspace yet.");
    const [lists, here] = await Promise.all([Promise.all(others.map(w => sb.rpc("owner_logins", { p_ws: w.id }).then(x => ({ w, rows: x.data || [] })))),
      sb.rpc("owner_ws_members", { p_ws: ws.id })]);
    const inHere = new Set((here.data || []).map(m => m.user_id));
    const groups = lists.map(g => ({ w: g.w, rows: g.rows.filter(r => !inHere.has(r.user_id)) })).filter(g => g.rows.length);
    if (!groups.length) return toast("Every login of the other workspaces already works in " + ws.name + ".");
    const box = h("div", { class: "modal" }), close = () => box.remove(), msg = h("div");
    const userSel = h("select", { size: "8", style: "height:auto;min-height:180px" }, groups.map(g => h("optgroup", { label: g.w.name + (g.w.active === false ? " (switched off)" : "") },
      g.rows.map(r => h("option", { value: r.user_id }, (r.name || signInText(r)) + " · " + (signInText(r) || "") + " · " + r.role + (r.active ? "" : " · not active"))))));
    userSel.selectedIndex = 0;
    const roleSel = h("select", {}, ["admin", "manager", "agent", "viewer"].map(x => h("option", { value: x, selected: x === "manager" }, x)));
    const save = async () => {
      if (!userSel.value) { msg.replaceChildren(h("div", { class: "err" }, "Choose the login")); userSel.focus(); return; }
      const { error } = await sb.rpc("owner_add_member", { p_user: userSel.value, p_ws: ws.id, p_role: roleSel.value });
      if (error) { msg.replaceChildren(h("div", { class: "err" }, niceError(error))); return; }
      close(); toast("Added to " + ws.name); onDone && onDone();
    };
    userSel.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); roleSel.focus(); } });
    roleSel.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); save(); } });
    box.append(h("div", { class: "sheet", style: "max-width:520px" }, h("h2", {}, "Add to " + ws.name + " from another workspace"),
      h("div", { class: "s", style: "margin:-4px 0 8px" }, "The person keeps their own login and password, and can switch (\u21C4) to " + ws.name + ". Not admin: its administrator then chooses the companies in Settings > Users."),
      h("label", {}, "Login (by their own workspace)"), userSel, h("label", {}, "Role in " + ws.name), roleSel, msg,
      h("div", { class: "row", style: "margin-top:14px;justify-content:flex-end;gap:8px" },
        h("button", { class: "btn sec", onclick: close }, "Cancel"), h("button", { class: "btn", onclick: save }, "Add"))));
    box.addEventListener("click", e => { if (e.target === box) close(); });
    document.body.append(box); setTimeout(() => userSel.focus(), 0);
  }

  // the owner: let a login also work in another workspace (migration 088): the workspace and its role there
  async function addToWorkspace(r, homeWs, already, onDone) {
    const { data, error } = await sb.rpc("owner_workspaces");
    if (error) return toast(niceError(error));
    const choices = (data || []).filter(w => w.id !== homeWs.id);
    if (!choices.length) return toast("There is no other workspace yet. Make one first (+ New workspace).");
    const box = h("div", { class: "modal" }), close = () => box.remove(), msg = h("div");
    const wsSel = h("select", {}, choices.map(w => h("option", { value: w.id }, w.name + (already.some(a => a.workspace_id === w.id) ? " (already in: change the role)" : "") + (w.active ? "" : " (switched off)"))));
    const roleSel = h("select", {}, ["admin", "manager", "agent", "viewer"].map(x => h("option", { value: x, selected: x === "manager" }, x)));
    const save = async () => {
      const { error } = await sb.rpc("owner_add_member", { p_user: r.user_id, p_ws: wsSel.value, p_role: roleSel.value });
      if (error) { msg.replaceChildren(h("div", { class: "err" }, niceError(error))); return; }
      close(); toast("Added"); onDone && onDone();
    };
    box.append(h("div", { class: "sheet", style: "max-width:460px" }, h("h2", {}, "Also work in another workspace"),
      h("div", { class: "s", style: "margin:-4px 0 8px" }, (r.name || signInText(r)) + " keeps this login and password, and can switch (⇄) to the workspace chosen here. Each workspace keeps its own companies, A/C Master and settings. Recorded in that workspace's Activity log."),
      h("label", {}, "Workspace"), wsSel, h("label", {}, "Role there"), roleSel,
      h("div", { class: "s" }, "Not admin: its administrator then chooses the companies in Settings > Users."),
      msg,
      h("div", { class: "row", style: "justify-content:flex-end;gap:8px;margin-top:12px" }, h("button", { class: "btn sec", onclick: close }, "Cancel"), h("button", { class: "btn", onclick: save }, "Add"))));
    box.addEventListener("click", e => { if (e.target === box) close(); });
    document.body.append(box); wsSel.focus();
  }

  // the first sign-in (or after a reset): choose your own password
  function changePasswordPage(onDone) {
    const p1 = h("input", { type: "password", autocomplete: "new-password", placeholder: "At least 8 characters" });
    const p2 = h("input", { type: "password", autocomplete: "new-password", placeholder: "Type it again" });
    const msg = h("div");
    const save = async e => {
      msg.replaceChildren();
      if (p1.value.length < 8) return msg.replaceChildren(h("div", { class: "err" }, "The password must have at least 8 characters."));
      if (p1.value !== p2.value) return msg.replaceChildren(h("div", { class: "err" }, "The two passwords are not the same."));
      e.target.disabled = true;
      const { error } = await sb.auth.updateUser({ password: p1.value });
      if (error) { e.target.disabled = false; return msg.replaceChildren(h("div", { class: "err" }, niceError(error))); }
      const r = await sb.rpc("password_changed");
      if (r.error) { e.target.disabled = false; return msg.replaceChildren(h("div", { class: "err" }, niceError(r.error))); }
      toast("Password saved"); onDone();
    };
    return h("div", { class: "login" }, h("h2", {}, "Choose your password"),
      h("div", { class: "card" },
        h("div", { class: "s", style: "margin-bottom:8px" }, "You signed in with a password someone gave you. Choose your own now; only you will know it."),
        h("label", {}, "New password"), pwBox(h, p1), h("label", {}, "Again"), pwBox(h, p2), msg,
        h("div", { class: "row", style: "margin-top:14px" },
          h("button", { class: "btn grow", onclick: save }, "Save password"),
          h("button", { class: "btn sec", onclick: () => sb.auth.signOut() }, "Sign out"))));
  }

  // the Users form's New login (app.js userForm): makes the login, gives back { user_id }
  const createLogin = body => call(Object.assign({ action: "create" }, body));
  return { newLogin, createLogin, handOut, newPassword, resetPassword, changeName, changeSignIn, ownerList, changePasswordPage, signInText, person };
}
