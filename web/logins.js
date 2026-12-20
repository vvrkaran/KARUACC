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
    name.addEventListener("keydown", e => { if (e.key === "Enter") save(); else if (e.key === "Escape") close(); });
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
    const keys = e => { if (e.key === "Enter") save({ target: e.target }); else if (e.key === "Escape") close(); };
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
    const load = async () => {
      const { data, error } = await sb.rpc("owner_logins", { p_ws: ws.id });
      if (error) return list.replaceChildren(h("div", { class: "err" }, niceError(error)));
      list.replaceChildren(...(data.length ? data.map(r => h("div", { class: "item", style: "flex-wrap:wrap;gap:8px" },
        h("div", { class: "grow", style: "min-width:180px" }, h("div", { class: "t" }, r.name || signInText(r)),
          h("div", { class: "s" }, signInText(r) + " · " + r.role + (r.active ? "" : " · not active") + (r.must_change_pw ? " · has not chosen own password yet" : ""))),
        h("button", { class: "btn sec", style: "height:36px;padding:0 12px", onclick: () => changeName(r, load) }, "Change name"),
        h("button", { class: "btn sec", style: "height:36px;padding:0 12px", onclick: () => changeSignIn(r, load) }, "Change sign-in"),
        h("button", { class: "btn sec", style: "height:36px;padding:0 12px", onclick: () => resetPassword(r, load) }, "Reset password")))
        : [h("div", { class: "s" }, "No logins yet. Make the customer's administrator login first.")]));
    };
    box.append(h("div", { class: "sheet", style: "max-height:90vh;overflow:auto;max-width:640px" },
      h("div", { class: "row", style: "align-items:center;gap:8px" }, h("h2", { class: "grow", style: "margin:0" }, "Logins · " + ws.name),
        h("button", { class: "btn", onclick: () => newLogin(ws.id, load, ws.name) }, "+ New login")),
      h("div", { class: "s", style: "font-size:13px;color:var(--muted);margin:6px 0 10px" }, "Making a login, changing a sign-in and resetting a password are recorded; the customer's administrator can see it."),
      list,
      h("div", { class: "row", style: "margin-top:12px;justify-content:flex-end" }, h("button", { class: "btn sec", onclick: close }, "Close"))));
    box.addEventListener("click", e => { if (e.target === box) close(); });
    document.body.append(box); load();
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

  return { newLogin, resetPassword, changeName, changeSignIn, ownerList, changePasswordPage, signInText, person };
}
