// Settings > Cash / Bank book > Bank book groups (shared by all users; migration 026).
// Every account in a ticked group has its own Bank book; the database sets ledger_accounts.kind from the group.
export function makeBankBooks({ h, sb, state, render, toast, niceError, cache }) {
  function loadBankSet() {
    const bs = state.bankSet ||= { loading: false, groups: null };
    if (bs.groups || bs.loading) return bs;
    bs.loading = true;
    Promise.all([
      sb.from("account_groups").select("id,name").order("name"),
      sb.from("bank_book_groups").select("group_id"),
      sb.from("ledger_accounts").select("id,name,kind,group_id").eq("active", true).order("name"),
    ]).then(([g, b, l]) => {
      bs.loading = false; bs.error = (g.error || b.error || l.error) ? niceError(g.error || b.error || l.error) : "";
      bs.groups = g.data || []; bs.chosen = new Set((b.data || []).map(x => x.group_id)); bs.accounts = l.data || [];
      if (state.page === "prefs") render();
    });
    return bs;
  }
  // after a change: every account list already loaded on a screen gets the new Bank / Normal, the calendar reloads its banks
  function applyBankKinds(bankIds) {
    const ids = new Set(bankIds || []);
    const fix = arr => { if (Array.isArray(arr) && arr.length && arr[0] && typeof arr[0] === "object" && "kind" in arr[0] && "id" in arr[0]) arr.forEach(r => { r.kind = ids.has(r.id) ? "Bank" : "Normal"; }); };
    for (const o of Object.values(state.ui || {})) {
      if (!o || typeof o !== "object") continue;
      if ("calBanks" in o) { o.calBanks = null; o.calBanksStarted = false; }
      Object.values(o).forEach(fix);
    }
    fix(state.dispLedgers); delete cache.ledgers;
  }
  function bankBooksSheet(bs) {
    const pickd = new Set(bs.chosen);
    const box = h("div", { class: "modal" }); const close = () => box.remove();
    const msg = h("div", { class: "err", style: "display:none" });
    const q = h("input", { placeholder: "Search groups", autocomplete: "off", "aria-label": "Search groups" });
    const list = h("div", { class: "bbg-list" });
    const count = gid => bs.accounts.filter(a => a.group_id === gid).length;
    const draw = () => {
      const w = q.value.trim().toLowerCase();
      list.replaceChildren(...bs.groups.filter(g => !w || g.name.toLowerCase().includes(w)).map(g => {
        const cb = h("input", { type: "checkbox", checked: pickd.has(g.id), onchange: () => { cb.checked ? pickd.add(g.id) : pickd.delete(g.id); } });
        const n = count(g.id);
        return h("label", { class: "bbg-row" + (pickd.has(g.id) ? " on" : "") }, cb, h("span", { class: "grow" }, g.name), h("span", { class: "s" }, n + (n === 1 ? " account" : " accounts")));
      }));
    };
    q.addEventListener("input", draw);
    list.addEventListener("change", () => draw());
    const save = h("button", { class: "btn", onclick: async () => {
      save.disabled = true; msg.style.display = "none";
      const { data, error } = await sb.rpc("set_bank_book_groups", { p_groups: [...pickd] });
      save.disabled = false;
      if (error) { msg.textContent = niceError(error); msg.style.display = ""; return; }
      applyBankKinds(data && data.bank_ids);
      state.bankSet = null; close();
      toast("Bank books saved: " + ((data && data.banks && data.banks.length) ? data.banks.join(", ") : "none"));
      render();
    } }, "Save");
    box.append(h("div", { class: "sheet" },
      h("h2", {}, "Bank book groups"),
      h("div", { class: "s", style: "margin:-4px 0 10px" }, "Tick the groups that hold your bank accounts. Every account in a ticked group gets its own Bank book. Shared by all users."),
      q, list, msg,
      h("div", { class: "row", style: "justify-content:flex-end;margin-top:12px;gap:8px" }, h("button", { class: "btn sec", onclick: close }, "Cancel"), save)));
    box.addEventListener("click", e => { if (e.target === box) close(); });
    document.body.append(box); draw(); q.focus();
  }
  function bankBooksRow() {
    const bs = loadBankSet();
    const can = !!state.me && ["admin", "manager"].includes(state.me.role);
    const banks = (bs.accounts || []).filter(a => a.kind === "Bank").map(a => a.name);
    const chosen = (bs.groups || []).filter(g => bs.chosen.has(g.id));
    return h("div", { class: "set-row" },
      h("div", { class: "set-l" }, h("b", {}, "Bank book groups"),
        h("span", { class: "s" }, bs.error ? bs.error : !bs.groups ? "Loading..." :
          "Shared by all users. Every account in these groups has its own Bank book. " + (banks.length ? "Bank books now: " + banks.join(", ") + "." : "No bank books yet."))),
      h("div", { class: "set-r bbg-r" },
        bs.groups && h("div", { class: "bbg-chips" }, chosen.length ? chosen.map(g => h("span", { class: "chip" }, g.name)) : h("span", { class: "s" }, "No group chosen")),
        can && bs.groups && h("button", { class: "btn sec", onclick: () => bankBooksSheet(bs) }, chosen.length ? "Change" : "Choose groups")));
  }

  return { row: bankBooksRow };
}
