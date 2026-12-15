// Searchable account picker: a field that opens a list with a search box. Used wherever an account is chosen.
export function makePicker({ h }) {
  const LIMIT = 60;

  function openPicker({ title, items, value, onPick, clearLabel }) {
    const box = h("div", { class: "modal" });
    const close = () => { box.remove(); document.removeEventListener("keydown", onKey, true); };
    let hi = 0, shown = [];
    const list = h("div", { class: "pk-list" });
    const hint = h("div", { class: "s", style: "padding:6px 8px" });
    const q = h("input", { placeholder: "Search by name or code", autocomplete: "off", "aria-label": "Search" });
    const choose = it => { close(); onPick(it ? it.id : ""); };
    const draw = () => {
      const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
      const m = items.filter(it => { const t = (it.name + " " + (it.code || "") + " " + (it.find || "") + " " + (it.sub || "")).toLowerCase(); return words.every(w => t.includes(w)); });
      const first = words[0] || "";
      m.sort((a, b) => (b.name.toLowerCase().startsWith(first) - a.name.toLowerCase().startsWith(first)) || a.name.localeCompare(b.name));
      shown = m.slice(0, LIMIT);
      if (hi >= shown.length) hi = Math.max(0, shown.length - 1);
      list.replaceChildren(...[
        clearLabel && !words.length && h("button", { class: "pick", onclick: () => choose(null) }, h("span", { class: "grow s" }, clearLabel)),
        ...shown.map((it, i) => h("button", { class: "pick" + (it.id === value ? " cur" : "") + (i === hi ? " hi" : ""), onclick: () => choose(it) },
          h("span", { class: "grow" }, h("span", { class: "t" }, it.name), it.sub && h("span", { class: "s", style: "display:block" }, it.sub)),
          it.code && h("span", { class: "code" }, it.code)))].filter(Boolean));
      hint.textContent = shown.length === 0 ? "No match" : m.length > LIMIT ? "Showing " + LIMIT + " of " + m.length + ". Type more to narrow." : "";
    };
    const onKey = e => {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); hi = Math.min(hi + 1, shown.length - 1); draw(); const c = list.querySelector(".hi"); c && c.scrollIntoView({ block: "nearest" }); }
      else if (e.key === "ArrowUp") { e.preventDefault(); hi = Math.max(hi - 1, 0); draw(); const c = list.querySelector(".hi"); c && c.scrollIntoView({ block: "nearest" }); }
      else if (e.key === "Enter" && shown[hi]) { e.preventDefault(); choose(shown[hi]); }
    };
    q.addEventListener("input", () => { hi = 0; draw(); });
    document.addEventListener("keydown", onKey, true);
    box.append(h("div", { class: "sheet" }, h("h2", {}, title || "Select"), q, hint, list));
    box.addEventListener("click", e => { if (e.target === box) close(); });
    document.body.append(box);
    // a box that already has a value: the search starts with that value (selected, so typing replaces it)
    const curIt = value ? items.find(it => it.id === value) : null;
    if (curIt) q.value = curIt.name;
    draw();
    if (curIt) { const i = shown.indexOf(curIt); if (i > 0) { hi = i; draw(); } }
    q.focus();
    if (curIt) q.select();
  }

  // a field that looks like a select; clicking opens the search list
  function pickerField({ items, value, onPick, placeholder, title, disabled, clearLabel, cls }) {
    let cur = value || "";
    const nm = () => { const it = items.find(x => x.id === cur); return it ? it.name : ""; };
    const btn = h("button", { type: "button", class: "pickfld " + (cls || ""), disabled: !!disabled, title: nm() });
    const paint = () => { const n = nm(); btn.replaceChildren(h("span", { class: n ? "" : "ph" }, n || placeholder || "Select..."), h("span", { class: "chev", "aria-hidden": "true" }, "▾")); btn.title = n; };
    btn.addEventListener("click", () => openPicker({ title: title || placeholder, items, value: cur, clearLabel,
      onPick: id => { cur = id; paint(); onPick(id); } }));
    paint();
    btn.setValue = v => { cur = v || ""; paint(); };
    return btn;
  }

  // accounts from the ledger master -> picker items
  const ledgerItems = (rows, exceptId) => (rows || []).filter(l => l.id !== exceptId).map(l => ({
    id: l.id, name: l.name, code: "", find: l.code || "", sub: (l.account_groups && l.account_groups.name) || l.nature || "" }));

  return { openPicker, pickerField, ledgerItems };
}
