// CHEQUE NUMBERS INTO THE DUES' DESC (owner: "In Loan entry and Due reconciliation, due grid, Desc is used for cheque no
// filling. If we receive a bunch of cheques, how can we help to fill it"; chose "Build both helpers"). Used by the loan form's
// dues (loans.js) and the Dues reconciliation loan screen (duesrecon.js); nothing is saved here, the screen's Save does it.
//   1. "Fill cheques" (Alt+Q): a small sheet: First cheque no., From due (the first without a Desc), How many (the rest),
//      Pr.Name for all (optional), "Also replace Desc already typed" (off); a live preview; "Fill N dues".
//   2. Ctrl+D in a Desc: the number carries on into the EMPTY Descs below (Excel's fill down, counting up).
//   3. An empty Desc shows the next number after the one above in grey; Enter (or Tab) there takes it.
// Only the LAST group of digits counts up; leading zeros and any bank text stay: "IOB-000451" → "IOB-000452", 000999 → 001000.
import { popup } from "./popup.js";

export function nextChq(s, k = 1) {
  const m = /^(.*?)(\d+)(\D*)$/.exec(String(s == null ? "" : s).trim());
  if (!m || m[2].length > 15) return null;
  const n = String(Number(m[2]) + k);
  return n.startsWith("-") ? null : m[1] + n.padStart(m[2].length, "0") + m[3];
}
export const hasNo = s => /\d/.test(String(s == null ? "" : s));

// the plan: dues = [{ desc }], from = index, start = first cheque no., count, replace → [{ i, desc }] in order (the dues
// with a Desc are kept and do not use a number unless replace)
export function chequePlan(dues, from, start, count, replace) {
  const out = []; let k = 0;
  for (let i = from; i < dues.length && k < count; i++) {
    if (!replace && String(dues[i].desc || "").trim()) continue;
    const d = nextChq(start, k); if (d == null) break;
    out.push({ i, desc: d }); k++;
  }
  return out;
}

// Ctrl+D from due i: its Desc carries on into the empty Descs below → [{ i, desc }]
export function fillDown(dues, i) {
  const s = String(dues[i] && dues[i].desc || "").trim();
  if (!hasNo(s)) return [];
  return chequePlan(dues, i + 1, nextChq(s, 1), dues.length, false);
}

// the grey hint of an empty Desc: the next number after the nearest Desc above with a number
export function hintFor(dues, i) {
  for (let j = i - 1; j >= 0; j--) { const s = String(dues[j].desc || "").trim(); if (s) return hasNo(s) ? nextChq(s, 1) : null; }
  return null;
}

// a Desc box: Enter / Tab on an empty box with a grey hint takes it (returns true when taken); Ctrl+D = fill down
export function descKeys(e, { hint, take, down }) {
  if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.target.value.trim() && hint) { e.target.value = hint; take(hint); return true; }
  if ((e.ctrlKey || e.metaKey) && (e.key === "d" || e.key === "D")) { e.preventDefault(); down(e.target.value); return "down"; }
  return false;
}

// the sheet. dues = [{ no, date, desc }] (date as dd/mm/yy text), prList = datalist id, onFill([{ i, desc, pr? }])
export function openChequeFill(h, { dues, prList, onFill, title }) {
  const back = document.activeElement;
  let from = dues.findIndex(d => !String(d.desc || "").trim()); if (from < 0) from = 0;
  const st = { from, start: hintFor(dues, from) || "", count: dues.length - from, pr: "", replace: false };
  let el = null;
  const close = () => { if (el) el.remove(); el = null; document.removeEventListener("keydown", esc, true); if (back && back.isConnected) back.focus({ preventScroll: true }); };
  const esc = e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
  const plan = () => st.start.trim() && hasNo(st.start) ? chequePlan(dues, st.from, st.start.trim(), Math.max(0, st.count), st.replace) : [];
  const fill = () => { const p = plan(); if (!p.length) return; const pr = st.pr.trim();
    close(); onFill(p.map(x => pr ? { ...x, pr } : x)); };
  const prev = h("div", { class: "cf-prev" }), btn = h("button", { class: "btn", onclick: fill }, "Fill");
  const draw = () => {
    const p = plan(), by = new Map(p.map(x => [x.i, x.desc])), last = p.length ? p[p.length - 1].i : st.from - 1;
    const rows = [];
    for (let i = st.from; i <= Math.min(dues.length - 1, Math.max(last, st.from + Math.max(0, st.count) - 1)); i++) {
      const d = dues[i], nw = by.get(i);
      rows.push(h("tr", { class: nw ? null : "done" }, h("td", { class: "n" }, String(d.no)), h("td", {}, d.date || ""),
        h("td", {}, nw ? h("b", {}, nw) : "keeps " + (d.desc || "–")), h("td", { class: "s" }, nw && d.desc ? "was " + d.desc : "")));
    }
    prev.replaceChildren(!st.start.trim() ? h("div", { class: "s" }, "Type the first cheque number.")
      : !hasNo(st.start) ? h("div", { class: "s neg" }, "The cheque number needs digits.")
      : !rows.length ? h("div", { class: "s" }, "No due to fill from due " + dues[st.from].no + ".")
      : h("table", { class: "cp-t" }, h("thead", {}, h("tr", {}, h("th", { class: "n" }, "Due"), h("th", {}, "Date"), h("th", {}, "Desc"), h("th", {}, ""))), h("tbody", {}, rows)));
    btn.textContent = p.length ? "Fill " + p.length + (p.length === 1 ? " due" : " dues") : "Fill";
    btn.disabled = !p.length;
  };
  const enter = e => { if (e.key === "Enter") { e.preventDefault(); fill(); } };
  const num = (v, min, max) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)));
  const startIn = h("input", { class: "cf-in", value: st.start, placeholder: "e.g. 000451", maxlength: 100, autocomplete: "off",
    oninput: e => { st.start = e.target.value; draw(); }, onkeydown: enter });
  const fromSel = h("select", { onchange: e => { st.from = Number(e.target.value); if (!st.start.trim()) { st.start = hintFor(dues, st.from) || ""; startIn.value = st.start; } draw(); } },
    dues.map((d, i) => h("option", { value: String(i), selected: i === st.from }, "Due " + d.no + " · " + (d.date || "") + (d.desc ? " · " + d.desc : ""))));
  const body = h("div", { class: "cf-body" },
    h("div", { class: "cf-grid" },
      h("label", {}, "First cheque no.", startIn),
      h("label", {}, "From due", fromSel),
      h("label", {}, "How many cheques", h("input", { class: "cf-n", type: "number", min: "1", max: "100", value: String(st.count),
        oninput: e => { st.count = num(e.target.value, 0, 100); draw(); }, onkeydown: enter })),
      h("label", {}, "Pr.Name for all (optional)", h("input", { class: "cf-in", list: prList || null, maxlength: 60, autocomplete: "off",
        oninput: e => { st.pr = e.target.value; }, onkeydown: enter }))),
    h("label", { class: "cf-tick" }, h("input", { type: "checkbox", onchange: e => { st.replace = e.target.checked; draw(); } }), " Also replace a Desc already typed"),
    prev,
    h("div", { class: "cf-foot" }, h("span", { class: "s grow" }, "Only the last digits count up; zeros and bank text stay. Nothing is saved until Save."),
      h("button", { class: "btn sec", onclick: close }, "Cancel"), btn));
  el = popup(h, { title: title || "Fill cheques", sub: "Cheque numbers into the dues' Desc, one per due", body, onClose: close, esc: false, cls: "cf-pop" });
  document.body.append(el); document.addEventListener("keydown", esc, true);
  draw(); setTimeout(() => { startIn.focus(); startIn.select(); }, 0);
}
