// THE REPORT TITLE IS THE REPORT SWITCHER (owner: "Accounts -> then sub reports can be shown in a single line: heading,
// as on and other filters in one line"; chose option A "for all reports: Accounts, Loan, Common"): laptop / tablet, every
// report screen (Reports, Loan reports, Reports > Common) starts its ONE filter line with a button "<Report> ▾ CODE";
// a click or Alt+R opens the list of ALL reports the person may open, under Accounts / Loans / Common (/ Extra), as the
// owner arranged the menu (rail.js reportLists); ↑ ↓ Enter, a letter jumps, Esc / a tap outside closes. A pick opens the
// report like the menu does (the dates chosen stay). No title line and no tab row any more; the phone keeps its tabs.
let env = null;   // { lists: () => [{k, t, icon, items}], go: item => void }
export function setRepSwitch(e) { env = e; }

// key of the report on view: "r:tb", "l:status", "c:tb" (the menu's item keys)
// NO SWITCH ANY MORE (owner: "remove the report link; there is redundancy now, no need for another reports link"): the
// top bar's Reports menu opens every report, so this is only the report's TITLE (plain text, no code, no list, no Alt+R)
export function repSwitch(h, { label }) { return h("span", { class: "rs-title" }, label); }
export function repSwitchOld(h, { label, code, cur }) {
  const btn = h("button", { class: "rs-btn", type: "button", title: "Other reports (Alt+R)", "aria-haspopup": "menu",
    onclick: e => { e.stopPropagation(); open(h, btn, cur); } },
    h("b", {}, label), h("span", { class: "rs-car" }, "▾"), code ? h("span", { class: "rs-co" }, code) : null);
  return btn;
}

function close() { const d = document.querySelector(".rs-dd"); if (d) { d._off(); d.remove(); } }

function open(h, btn, cur) {
  if (document.querySelector(".rs-dd")) { close(); return; }
  if (!env) return;
  const lists = env.lists().filter(g => g.items.some(x => x.key));
  const picks = [];
  const cols = lists.map(g => h("div", { class: "rs-col" }, h("div", { class: "rs-h" }, h("i", {}, g.icon), " ", g.t),
    g.items.map(x => {
      if (x.line) return h("hr");
      if (x.sec) return h("div", { class: "rs-sec" }, x.sec);
      const b = h("button", { class: "rs-i" + (x.key === cur ? " on" : ""), type: "button", role: "menuitem", onclick: () => { close(); env.go(x); } }, x.label);
      picks.push(b); return b;
    })));
  const dd = h("div", { class: "rs-dd", role: "menu" }, cols);
  document.body.append(dd);
  const r = btn.getBoundingClientRect(), z = parseFloat(getComputedStyle(document.body).zoom) || 1;
  dd.style.left = Math.max(4, Math.min(r.left, window.innerWidth - dd.offsetWidth * z - 8) / z) + "px";
  dd.style.top = (r.bottom + 4) / z + "px";
  let i = Math.max(0, picks.findIndex(b => b.classList.contains("on")));
  const mark = () => picks.forEach((b, j) => b.classList.toggle("kb", j === i));
  const key = e => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); btn.focus(); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); i = (i + (e.key === "ArrowDown" ? 1 : -1) + picks.length) % picks.length; mark(); return; }
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {   // the next / previous column
      e.preventDefault(); e.stopPropagation(); const col = c => picks[c].closest(".rs-col"), cs = [...dd.children], at = cs.indexOf(col(i));
      const to = cs[(at + (e.key === "ArrowRight" ? 1 : -1) + cs.length) % cs.length]; const f = picks.findIndex(b => b.closest(".rs-col") === to); if (f >= 0) { i = f; mark(); } return; }
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); picks[i] && picks[i].click(); return; }
    if (e.key.length === 1 && /\S/.test(e.key) && !e.altKey && !e.ctrlKey) {   // a letter: the next report starting with it
      e.preventDefault(); e.stopPropagation(); const c = e.key.toLowerCase();
      for (let n = 1; n <= picks.length; n++) { const j = (i + n) % picks.length; if (picks[j].textContent.trim().toLowerCase().startsWith(c)) { i = j; mark(); break; } } }
  };
  const out = e => { if (!dd.contains(e.target) && !btn.contains(e.target)) close(); };
  document.addEventListener("keydown", key, true); document.addEventListener("mousedown", out, true);
  dd._off = () => { document.removeEventListener("keydown", key, true); document.removeEventListener("mousedown", out, true); };
  mark();
}
// Alt+R on a report screen (app.js)
export function repSwitchKey() { return false; }
export function repSwitchKeyOld() { const b = document.querySelector(".rs-btn"); if (!b || !b.offsetParent) return false; b.click(); return true; }
