// BACKUP AS A DOWNLOADABLE FILE (owner: "can we have a setting to take a backup as a downloadable file?"; migration 112):
// Settings > Backup (administrator only). Reads every table of the current workspace through backup_tables / backup_rows
// (pages of 2,000 rows) and downloads ONE file, FINyx-backup-<workspace>-<date>.json.gz (gzip; .json where the browser
// has no CompressionStream). The file: { format, version, made_at, made_by, workspace, counts, tables: { name: [rows] } }.
// Each table's row count is checked against the count read at the start: a mismatch (someone saving meanwhile) is shown.
// Passwords (Supabase Auth) and attached files (Storage) are not in it. Restore is not built yet.
export function makeBackup({ h, sb, state, render, toast, niceError }) {
  const fmtN = n => Number(n || 0).toLocaleString("en-IN");
  const z = n => String(n).padStart(2, "0");
  const ui = () => (state.ui.backup ||= { busy: false, step: "", done: 0, total: 0, result: null, error: "" });

  async function run() {
    const u = ui(); if (u.busy) return;
    Object.assign(u, { busy: true, step: "Counting the rows…", done: 0, total: 0, result: null, error: "" }); render();
    try {
      const { data: list, error } = await sb.rpc("backup_tables");
      if (error) throw error;
      const counts = {}, tables = {}, off = [];
      for (const r of list || []) counts[r.tbl] = Number(r.n);
      u.total = Object.values(counts).reduce((a, n) => a + n, 0); render();
      for (const t of Object.keys(counts)) {
        const rows = [];
        for (let o = 0; ; o += 2000) {
          u.step = "Reading " + t.replace(/_/g, " ") + " · " + fmtN(rows.length) + " of " + fmtN(counts[t]); render();
          const { data, error: e } = await sb.rpc("backup_rows", { p_table: t, p_offset: o, p_limit: 2000 });
          if (e) throw e;
          rows.push(...(data || [])); u.done += (data || []).length;
          if (!data || data.length < 2000) break;
        }
        tables[t] = rows;
        if (rows.length !== counts[t]) off.push(t + " (" + fmtN(counts[t]) + " → " + fmtN(rows.length) + ")");
      }
      u.step = "Making the file…"; render();
      const d = new Date(), stamp = d.getFullYear() + "-" + z(d.getMonth() + 1) + "-" + z(d.getDate()) + "_" + z(d.getHours()) + z(d.getMinutes());
      const me = state.me || {}, ws = state.ws || {};
      const doc = { format: "finyx-backup", version: 1, made_at: d.toISOString(),
        made_by: me.login_name || me.mobile || me.name || "", workspace: { id: ws.id || null, name: ws.name || "" },
        counts: Object.fromEntries(Object.keys(tables).map(t => [t, tables[t].length])), tables };
      const json = JSON.stringify(doc);
      let blob = new Blob([json], { type: "application/json" }), ext = "json";
      if (typeof CompressionStream === "function") {
        blob = await new Response(blob.stream().pipeThrough(new CompressionStream("gzip"))).blob(); ext = "json.gz";
      }
      const safe = String(ws.name || "workspace").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "workspace";
      const name = "FINyx-backup-" + safe + "-" + stamp + "." + ext;
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      u.result = { name, size: blob.size, tables: Object.keys(tables).length, rows: u.done, off,
        list: Object.keys(tables).map(t => [t, tables[t].length]).filter(x => x[1] > 0) };
      toast("Backup downloaded");
    } catch (e) { u.error = niceError(e); }
    u.busy = false; u.step = ""; render();
  }

  function page() {
    const u = ui(), ws = state.ws || {}, R = u.result;
    const mb = n => n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
    return h("div", { class: "bk-page" }, h("h2", {}, "Backup"),
      h("div", { class: "card bk-card" },
        h("div", { class: "t" }, "Download a backup of " + (ws.name || "this workspace")),
        h("div", { class: "s" }, "One file with all the data of this workspace: every company, customer, line, loan, dues, collection, voucher, A/C head, setting, the users' names and the activity log."),
        h("ul", { class: "s bk-notes" },
          h("li", {}, "Save it in a safe folder (and a second copy on a pen drive). It holds your customers' data: do not email it or share it."),
          h("li", {}, "Take it when nobody is entering, so every table is from the same moment."),
          h("li", {}, "Not in the file: passwords, and attached files (bills etc.).")),
        h("div", { class: "bk-row" },
          h("button", { class: "btn", disabled: u.busy, onclick: run }, u.busy ? "Taking the backup…" : "⬇ Download backup"),
          u.busy && u.total > 0 && h("progress", { class: "bk-bar", max: u.total, value: u.done }),
          u.busy && h("span", { class: "s" }, u.step)),
        u.error && h("div", { class: "err" }, u.error),
        R && h("div", { class: "bk-done" },
          h("div", {}, h("b", { class: "cp-ok" }, "✓ Downloaded "), h("b", {}, R.name)),
          h("div", { class: "s" }, fmtN(R.rows) + " rows · " + R.tables + " tables · " + mb(R.size) + " · look in your Downloads folder"),
          R.off.length > 0 && h("div", { class: "warn" }, "Some rows changed while the backup was taken: " + R.off.join(", ") + ". Take it again when nobody is entering."),
          h("table", { class: "cp-t bk-t" }, h("thead", {}, h("tr", {}, h("th", {}, "Table"), h("th", { class: "n" }, "Rows"))),
            h("tbody", {}, R.list.map(([t, n]) => h("tr", {}, h("td", {}, t.replace(/_/g, " ")), h("td", { class: "n" }, fmtN(n)))))))));
  }
  return { page };
}
