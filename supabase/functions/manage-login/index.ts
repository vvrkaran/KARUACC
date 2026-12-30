// Supabase Edge Function "manage-login": makes a login (user name and / or mobile number + password, no email)
// and resets a forgotten password. Called from the app (Users screen, Settings > Workspaces > Logins) with the
// caller's own sign-in. Who may do it is checked in the database (login_prepare / login_prepare_reset,
// migration 030); only the steps that need the secret key run here. The secret key is given to the function
// by Supabase itself; it is never in the app or the repository.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-finyx-ws",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Supabase gives either the older key names or the newer ones (a JSON list of keys)
function key(oldName: string, newName: string): string {
  const v = Deno.env.get(oldName);
  if (v) return v;
  try { const o = JSON.parse(Deno.env.get(newName) || "{}"); return o.default || Object.values(o)[0] as string || ""; }
  catch { return ""; }
}
const URL_ = Deno.env.get("SUPABASE_URL") || "";
const PUBLIC_KEY = key("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS");
const SECRET_KEY = key("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS");

function hiddenEmail(): string {
  const b = new Uint8Array(16); crypto.getRandomValues(b);
  return "x" + Array.from(b, x => x.toString(16).padStart(2, "0")).join("") + "@login.invalid";
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Use POST" }, 405);
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return reply({ error: "Please sign in again" }, 401);

  // the caller, with their own rights (the database checks what they may do)
  // and in the workspace of the caller's tab (header x-finyx-ws, migration 127; owner, 30/12/2026: "Administrator but can't
  // make login ? why": without it the database judged by the last workspace the login chose, perhaps in another tab)
  const ws = req.headers.get("x-finyx-ws") || "";
  const hdrs: Record<string, string> = { Authorization: auth };
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ws)) hdrs["x-finyx-ws"] = ws;
  const asCaller = createClient(URL_, PUBLIC_KEY, { global: { headers: hdrs }, auth: { persistSession: false } });
  const { data: who, error: whoErr } = await asCaller.auth.getUser(auth.slice(7));
  if (whoErr || !who?.user) return reply({ error: "Please sign in again" }, 401);
  const admin = createClient(URL_, SECRET_KEY, { auth: { persistSession: false } });

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { return reply({ error: "Bad request" }, 400); }
  const password = String(body.password || "");
  if (password.length < 8) return reply({ error: "The password must have at least 8 characters" }, 400);

  if (body.action === "create") {
    const role = String(body.role || "");
    const { data: ok, error: e1 } = await asCaller.rpc("login_prepare", {
      p_ws: body.workspace_id || null, p_login: body.login_name || null, p_mobile: body.mobile || null, p_role: role });
    if (e1) return reply({ error: e1.message }, 400);
    const { data: made, error: e2 } = await admin.auth.admin.createUser({
      email: hiddenEmail(), password, email_confirm: true,
      app_metadata: { workspace_id: ok.workspace_id }, user_metadata: { name: body.name || null } });
    if (e2 || !made?.user) return reply({ error: "Could not make the login: " + (e2?.message || "unknown") }, 400);
    const { error: e3 } = await admin.rpc("login_setup", {
      p_user: made.user.id, p_ws: ok.workspace_id, p_role: role, p_name: body.name || null,
      p_login: ok.login_name, p_mobile: ok.mobile, p_by: who.user.id });
    if (e3) { await admin.auth.admin.deleteUser(made.user.id); return reply({ error: e3.message }, 400); }
    return reply({ user_id: made.user.id });
  }

  if (body.action === "reset") {
    const userId = String(body.user_id || "");
    const { error: e1 } = await asCaller.rpc("login_prepare_reset", { p_user: userId });
    if (e1) return reply({ error: e1.message }, 400);
    const { error: e2 } = await admin.auth.admin.updateUserById(userId, { password });
    if (e2) return reply({ error: "Could not set the password: " + e2.message }, 400);
    const { error: e3 } = await admin.rpc("login_reset_done", { p_user: userId, p_by: who.user.id });
    if (e3) return reply({ error: e3.message }, 400);
    return reply({ ok: true });
  }

  return reply({ error: "Unknown action" }, 400);
});
