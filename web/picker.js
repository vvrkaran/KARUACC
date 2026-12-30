// Searchable account picker: a field that opens a list with a search box. Used wherever an account is chosen.
// "+ Add new ..." always shown at the top right, next to the title (accounts, customers, groups): app.js registers an adder per kind with setAdder;
// the list says which kind it is (items.add = { kind, src, toItem }). The new row goes into src (the screen's own list),
// so the screen knows its name at once.
import { pickPop, textHas } from "./popup.js";
import { pickCols, PICK_KINDS } from "./pickcols.js";
export function makePicker({ h, layout, counts, figs }) {   // counts(onReady): customer id -> loan counts; figs(date, onReady): account id -> entries / closing (loancounts.js)
  const LIMIT = 60;
  const adders = {};    // kind -> { can(), label, add(text) -> Promise<row|null> }
  const setAdder = (kind, a) => { adders[kind] = a; };

  // query: start with this text in the search box (a key typed on the box); onClose: called whenever the list closes
  function openPicker({ title, items, value, onPick, clearLabel, add, query, onClose }) {
    add = add || items.add;
    const a0 = add && (add.adder || adders[add.kind]);   // an adder registered by kind, or one given with the list
    const adder = a0 && a0.can() ? a0 : null;
    // SEARCH BOX COLUMNS (owner's Developer settings): a list that says its kind (items.kind) opens on laptop / tablet as the
    // pick pop-up TABLE with the columns chosen for that kind; the phone keeps this list
    const wide = window.innerWidth / (window.appZoom || 1) >= 760;
    if (items.kind && PICK_KINDS[items.kind] && wide && !clearLabel) return tablePick();
    function tablePick() {
      const K = PICK_KINDS[items.kind];
      const rows = items.keepOrder ? items.slice() : items.slice().sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
      const again = v => openPicker({ title, items, value: v, onPick, clearLabel, add, onClose });
      // a customer list: the Live / NPA / Total chips (the list's own counts, e.g. Loan detail's, else the company's)
      let pop = null;
      const cm = (items.kind === "cust" || items.kind === "coll") && counts ? counts(() => { if (pop) pop.redraw(); }) : undefined;
      const fm = items.kind === "acct" && figs ? figs(items.asOn, () => { if (pop) pop.redraw(); }) : undefined;
      const getRow = it => { const r = it.row || { name: it.name };
        if (fm !== undefined) { const m = figs(items.asOn); return { ...r, figs: m ? (m.get(it.id) || { entries: 0, closing: 0 }) : null }; }
        if (r.counts !== undefined || cm === undefined) return r;
        const m = counts(); return { ...r, counts: m ? (m.get(it.id) || { total: 0, live: 0, npa: 0, closed: 0 }) : null }; };
      pop = pickPop(h, { title: title || "Select", what: K.what, rows, query: query || "",
        cols: pickCols(items.kind, layout ? layout() : {}, getRow),
        find: it => [it.name, it.code, it.find, it.sub].concat(Object.values(it.row || {}).filter(x => typeof x === "string")).filter(Boolean).join(" "),
        start: value ? it => it.id === value : null, rowCls: it => (it.id === value ? "cur" : null),
        placeholder: "Search " + K.what[1] + " · ↑ ↓ choose · Enter = take it",
        extra: adder ? close => h("button", { class: "btn pk-add", onclick: () => { close(); addNew(again); } }, "+ Add new " + adder.label) : null,
        onClose, onPick: it => { if (onClose) onClose(); onPick(it.id); } });
    }
    async function addNew(again) {
      const row = await adder.add({});   // a clean form
      if (!row) { again(value); return; }   // cancelled: the list again, as it was
      if (add.src && !add.src.some(r => r.id === row.id)) add.src.push(row);   // the screen's own list
      // a list of bank books only: an account whose group is not a Bank book group is saved but not shown here
      const why = add.need && add.need(row);
      if (why) { alert(why); again(value); return; }
      const it = (add.toItem || (r => ({ id: r.id, name: r.name })))(row);
      if (!items.some(x => x.id === it.id)) items.push(it);
      again(it.id);   // the list again, with the new one found and highlighted: tap it (or Enter) to choose it
    }
    // PHONE: A FULL SCREEN LIST ABOVE THE KEYBOARD (owner, 29/12/2026: "selection list going down inside keyboard screen of
    // mobile. So any selection make it clean"): on a phone the list fills the screen from the top, the search box first, and
    // its height follows the part of the screen the keyboard leaves free (visualViewport), so no row hides behind the keyboard
    const box = h("div", { class: "modal" + (wide ? "" : " pk-full") });
    const vv = !wide && window.visualViewport;
    const fit = () => { const z = parseFloat(getComputedStyle(document.body).zoom) || 1; box.style.top = vv.offsetTop / z + "px"; box.style.height = vv.height / z + "px"; };
    if (vv) { vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit); }
    const close = () => { box.remove(); document.removeEventListener("keydown", onKey, true); if (vv) { vv.removeEventListener("resize", fit); vv.removeEventListener("scroll", fit); } if (onClose) onClose(); };
    let hi = 0, shown = [];
    const list = h("div", { class: "pk-list" });
    const hint = h("div", { class: "s", style: "padding:6px 8px" });
    const q = h("input", { placeholder: "Search by name or code", autocomplete: "off", "aria-label": "Search", "data-pad": "text", autocorrect: "off", autocapitalize: "off", spellcheck: false });   // phone: the app's letter pad (amtwords.js)
    // "+ Add new ..." always shows, at the top right next to the title (no need to type or scroll first)
    const addBtn = adder ? h("button", { type: "button", class: "btn pk-add" }, "+ Add new " + adder.label) : null;
    const choose = it => { close(); onPick(it ? it.id : ""); };
    const listAddNew = () => { close(); addNew(v => openPicker({ title, items, value: v, onPick, clearLabel, add, onClose })); };   // back to this list
    const draw = () => {
      const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
      const m = items.filter(it => textHas(it.name + " " + (it.code || "") + " " + (it.find || "") + " " + (it.sub || ""), words.join(" ")));
      const first = words[0] || "";
      if (!items.keepOrder) m.sort((a, b) => (b.name.toLowerCase().startsWith(first) - a.name.toLowerCase().startsWith(first)) || a.name.localeCompare(b.name));   // keepOrder: the list's own order (e.g. running loans first)
      shown = m.slice(0, LIMIT);
      if (hi >= shown.length) hi = Math.max(0, shown.length - 1);
      list.replaceChildren(...[
        clearLabel && !words.length && h("button", { class: "pick", onclick: () => choose(null) }, h("span", { class: "grow s" }, clearLabel)),
        ...shown.map((it, i) => h("button", { class: "pick" + (it.id === value ? " cur" : "") + (i === hi ? " hi" : ""), onclick: () => choose(it) },
          h("span", { class: "grow" }, h("span", { class: "t" }, it.name), it.sub && h("span", { class: "s", style: "display:block" }, it.sub)),
          it.code && h("span", { class: "code" }, it.code))),
      ].filter(Boolean));
      if (addBtn) addBtn.classList.toggle("hi", shown.length === 0);
      hint.textContent = shown.length === 0 ? (adder ? "No match. Use \u201c+ Add new " + adder.label + "\u201d at the top." : "No match") : m.length > LIMIT ? "Showing " + LIMIT + " of " + m.length + ". Type more to narrow." : "";
    };
    const onKey = e => {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); hi = Math.min(hi + 1, shown.length - 1); draw(); const c = list.querySelector(".hi"); c && c.scrollIntoView({ block: "nearest" }); }
      else if (e.key === "ArrowUp") { e.preventDefault(); hi = Math.max(hi - 1, 0); draw(); const c = list.querySelector(".hi"); c && c.scrollIntoView({ block: "nearest" }); }
      else if (e.key === "Enter" && shown[hi]) { e.preventDefault(); choose(shown[hi]); }
    };
    q.addEventListener("input", () => { hi = 0; draw(); });
    document.addEventListener("keydown", onKey, true);
    if (addBtn) addBtn.addEventListener("click", listAddNew);
    const backBtn = !wide ? h("button", { type: "button", class: "pk-back", "aria-label": "Close", onclick: () => close() }, "\u2190") : null;
    box.append(h("div", { class: "sheet" }, h("div", { class: "pk-head" }, backBtn, h("h2", {}, title || "Select"), addBtn), q, hint, list));
    box.addEventListener("click", e => { if (e.target === box) close(); });
    document.body.append(box);
    if (vv) fit();
    // a box that already has a value: the search starts with that value (selected, so typing replaces it)
    const curIt = value && query == null ? items.find(it => it.id === value) : null;
    if (curIt) q.value = curIt.name;
    if (query != null) q.value = query;
    draw();
    if (curIt) { const i = shown.indexOf(curIt); if (i > 0) { hi = i; draw(); } }
    q.focus();
    if (curIt) q.select();
    else if (query != null) q.setSelectionRange(q.value.length, q.value.length);
  }

  // a field that looks like a select; clicking opens the search list
  function pickerField({ items, value, onPick, placeholder, title, disabled, clearLabel, cls }) {
    let cur = value || "";
    const nm = () => { const it = items.find(x => x.id === cur); return it ? it.name : ""; };
    const btn = h("button", { type: "button", class: "pickfld " + (cls || ""), disabled: !!disabled, title: nm() });
    const paint = () => { const n = nm(); btn.replaceChildren(h("span", { class: n ? "" : "ph" }, n || placeholder || "Select..."), h("span", { class: "chev", "aria-hidden": "true" }, "▾")); btn.title = n; };
    // the list closes: the focus goes back to this box (keyboard use), unless a choice moved it on
    const open = query => openPicker({ title: title || placeholder, items, value: cur, clearLabel, add: items.add, query,
      onClose: () => { if (btn.isConnected) btn.focus(); },
      onPick: id => { cur = id; paint(); onPick(id); } });
    btn.addEventListener("click", () => open());
    btn.openSearch = text => open(text);   // a letter typed on the box starts the search with it
    paint();
    btn.setValue = v => { cur = v || ""; paint(); };
    return btn;
  }

  // accounts from the ledger master -> picker items
  const ledgerItem = l => ({ id: l.id, name: l.name, code: "", find: l.code || "", sub: (l.account_groups && l.account_groups.name) || l.nature || "", row: l });
  // all = the screen's full account list when rows is a filtered part of it (a new account goes into the full list);
  // bankOnly = a list of bank books: a new account must be in a Bank book group (Settings) to be chosen there
  const bankNeed = r => r.kind === "Bank" ? "" : "\u201c" + r.name + "\u201d is saved, but it is not a bank book: its group is not a Bank book group. Choose the groups in Settings > Cash / Bank book > Bank book groups.";
  const ledgerItems = (rows, exceptId, all, bankOnly) => { const out = (rows || []).filter(l => l.id !== exceptId).map(ledgerItem);
    if (rows) out.add = { kind: "ledger", src: all || rows, toItem: ledgerItem, need: bankOnly ? bankNeed : null }; out.kind = "acct"; return out; };
  // customers (parties) -> picker items
  const partyItem = p => ({ id: p.id, name: p.name, code: "", find: [p.name_ta, p.code, p.old_id, p.old_code].filter(Boolean).join(" "), sub: [p.line, p.area, p.phone].filter(Boolean).join(" · "), row: p });
  const partyItems = rows => { const out = (rows || []).map(partyItem); if (rows) out.add = { kind: "party", src: rows, toItem: partyItem }; out.kind = "cust"; return out; };

  const getAdder = kind => { const a = adders[kind]; return a && a.can() ? a : null; };   // "+ Add new ..." for a screen's own pop-up (e.g. the loan form's customer pop-up)
  return { openPicker, pickerField, ledgerItems, partyItems, setAdder, bankNeed, getAdder };
}
