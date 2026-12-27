// The app's own DATE BOX (laptop / tablet) and the small "⌨ Keys" help button.
// Why: the browser's date box reports a date after almost every digit; the screen redraws each time and the typing
// is scrambled (05/11/2026 became 18/05/2026). This box is always dd/mm/yyyy and uses the date only on Enter / Tab /
// leaving the box, so nothing redraws while typing. Short forms: 5 = the 5th of the month in the box, 0511 or 5/11 =
// 5 Nov of the year in the box, 05112026 / 5/11/26 / 5-11-2026, t = today, +7 / -1 = days from the date in the box.
// Up / Down one day, PgUp / PgDn one month, Esc puts the old date back; 📅 opens the calendar for the mouse.
// Phone (< 761px): the normal phone date picker (easier with a finger).
import { amtKeyRows } from "./amtwords.js";
const pad = n => String(n).padStart(2, "0");
const iso = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const toD = s => new Date(s + "T12:00:00");
export const showDate = s => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "");
const longDate = s => toD(s).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
const addDays = (s, n) => { const d = toD(s); d.setDate(d.getDate() + n); return iso(d); };
const addMonths = (s, n) => { const d = toD(s), day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); return iso(d); };
const make = (y, m, d) => { const x = new Date(y, m - 1, d, 12); return x.getFullYear() === y && x.getMonth() === m - 1 && x.getDate() === d ? iso(x) : null; };
const year4 = y => (y < 100 ? 2000 + y : y);

// typed text -> "yyyy-mm-dd" or null; base = the date in the box (its month / year fill a short date)
export function parseDate(text, base) {
  const t = String(text || "").trim().toLowerCase(), b = toD(base || iso(new Date()));
  if (!t) return null;
  if (t === "t") return iso(new Date());
  if (/^[+-]\d{1,3}$/.test(t)) return addDays(iso(b), Number(t));
  let d, m, y;
  if (/^\d+$/.test(t)) {
    if (t.length <= 2) { d = +t; m = b.getMonth() + 1; y = b.getFullYear(); }
    else if (t.length === 4) { d = +t.slice(0, 2); m = +t.slice(2, 4); y = b.getFullYear(); }
    else if (t.length === 6) { d = +t.slice(0, 2); m = +t.slice(2, 4); y = year4(+t.slice(4)); }
    else if (t.length === 8) { d = +t.slice(0, 2); m = +t.slice(2, 4); y = +t.slice(4); }
    else return null;
  } else {
    const p = t.split(/[\/\-. ]+/).filter(Boolean);
    if (p.length < 2 || p.length > 3 || p.some(x => !/^\d+$/.test(x))) return null;
    d = +p[0]; m = +p[1]; y = p[2] ? year4(+p[2]) : b.getFullYear();
  }
  if (y < 1900 || y > 2100) return null;
  return make(y, m, d);
}

// the browser's own value of an input (dateField puts its own .value on a phone date input)
const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
// what is being typed survives a redraw of the screen (a list loading in the background rebuilds the page)
let live = null;   // { key, text }
// true while a date is being typed (not yet accepted with Enter / Tab): screens must not move the cursor away then
export const dateTyping = () => !!live;

// dateBox(h, { key, value, onChange(iso), onEnter(), disabled, label, cls, empty, self })
// key: a name unique on the screen (data-dk); onChange runs only with a real, changed date; onEnter after Enter.
// empty: the box may be left empty (an optional date such as an end date; onChange("") when it is cleared).
// self: the box shows the new date itself (a form that is not redrawn; the master forms keep the date in a hidden input).
// STANDARD (owner: "wherever dates / date ranges are used in reports or entries, the date entry is the same as in the
// Cash book / Collections; make it standard in all future development"): EVERY date on every screen and form uses dateBox
// (a From - To: two date boxes + periodQuick); never a plain <input type="date">.
export function dateBox(h, o) {
  let value = o.empty ? (o.value || "") : (o.value || iso(new Date()));
  if (window.innerWidth < 761) {                     // phone: the normal date picker
    return h("input", { type: "date", class: "dateinp " + (o.cls || ""), "data-dk": o.key, value, disabled: !!o.disabled, "aria-label": o.label || "Date",
      onchange: e => { const v = nativeValue.get.call(e.target); if ((v || o.empty) && v !== value) { if (o.self) value = v; o.onChange(v); } } });
  }
  const base = () => value || iso(new Date());
  // self: show the new date in this box (nothing redraws it)
  const took = v => { if (!o.self) return; value = v; inp.value = showDate(v); native.value = v; box.classList.remove("bad"); tip.hidden = true; };
  const typed = live && live.key === o.key ? live.text : null;
  const inp = h("input", { class: "dtb-in", "data-dk": o.key, value: typed !== null ? typed : showDate(value), disabled: !!o.disabled, autocomplete: "off", spellcheck: "false",
    "aria-label": (o.label || "Date") + " (dd/mm/yyyy)", placeholder: "dd/mm/yyyy", title: "Type the date: 5 · 5/11 · 05112026 · t = today · ↑ ↓ a day · PgUp PgDn a month" });
  const tip = h("span", { class: "dtb-tip", hidden: true });
  const native = h("input", { type: "date", class: "dtb-native", tabindex: "-1", "aria-hidden": "true", value, disabled: !!o.disabled,
    onclick: () => { if (!native.value) native.value = base(); },   // a tap on a touch screen lands here (styles.css, pointer: coarse)
    onchange: e => { if (e.target.value && e.target.value !== value) { const v = e.target.value; o.onChange(v); took(v); } } });
  const box = h("span", { class: "dtb " + (o.cls || "") }, inp,
    h("button", { type: "button", class: "dtb-cal", tabindex: "-1", title: "Pick from a calendar", disabled: !!o.disabled,
      onclick: () => { native.value = base(); try { native.showPicker(); } catch (e) { native.focus(); native.click(); } } }, "📅"),
    native, tip);
  box.setDate = v => { value = v; inp.value = showDate(v); native.value = v; box.classList.remove("bad"); tip.hidden = true; };
  const preview = () => {
    const txt = inp.value;
    if (txt === showDate(value)) { tip.hidden = true; box.classList.remove("bad"); live = null; return; }
    live = { key: o.key, text: txt };
    const v = parseDate(txt, base());
    tip.hidden = !txt.trim(); tip.className = "dtb-tip" + (v ? "" : " bad"); tip.textContent = v ? "→ " + longDate(v) : "Not a date";
    box.classList.toggle("bad", !v && !!txt.trim());
  };
  // use the date (or refuse a wrong one); returns false when the text is not a date
  const commit = () => {
    const txt = inp.value; live = null;
    if (txt === showDate(value)) return true;
    if (o.empty && !txt.trim()) { tip.hidden = true; box.classList.remove("bad"); if (value) { o.onChange(""); took(""); } return true; }
    const v = parseDate(txt, base());
    if (!v) { box.classList.add("bad"); tip.hidden = false; tip.className = "dtb-tip bad"; tip.textContent = "Not a date"; inp.select(); return false; }
    tip.hidden = true;
    if (v !== value) { o.onChange(v); took(v); }
    else { inp.value = showDate(value); box.classList.remove("bad"); }   // the same date typed short ("1008"): show it in full
    return true;
  };
  // a date changed by a key while staying in the box (Up / Down / PgUp / PgDn): the screen redraws, the box keeps the cursor
  const stepTo = v => { live = null; o.onChange(v);
    if (o.self) { took(v); inp.select(); return; }
    setTimeout(() => { const n = document.querySelector('.dtb-in[data-dk="' + o.key + '"]'); if (n) { n.focus(); n.select(); } }, 0); };
  inp.addEventListener("focus", () => { inp.select(); setTimeout(() => { if (document.activeElement === inp && inp.value === showDate(value)) inp.select(); }, 0); });   // (select() would pull the cursor back)
  inp.addEventListener("input", preview);
  inp.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (commit() && o.onEnter) setTimeout(o.onEnter, 0); }
    else if (e.key === "Tab") { if (!commit()) e.preventDefault(); }
    else if (e.key === "Escape") { if (inp.value !== showDate(value)) { e.preventDefault(); e.stopPropagation(); live = null; inp.value = showDate(value); preview(); inp.select(); } }
    else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.altKey) { e.preventDefault(); stepTo(addDays(parseDate(inp.value, base()) || base(), e.key === "ArrowUp" ? 1 : -1)); }
    else if (e.key === "PageUp" || e.key === "PageDown") { e.preventDefault(); stepTo(addMonths(parseDate(inp.value, base()) || base(), e.key === "PageUp" ? 1 : -1)); }
  });
  inp.addEventListener("blur", () => { if (!inp.isConnected) return;     // removed by a redraw: the typed text is kept in `live`
    if (inp.value !== showDate(value) && !(o.empty && !inp.value.trim()) && !parseDate(inp.value, base())) { live = null; inp.value = showDate(value); preview(); } else commit(); });
  if (typed !== null) setTimeout(() => {                                   // the screen was redrawn while typing: carry on
    if (inp.isConnected && (!document.activeElement || document.activeElement === document.body)) { inp.focus(); const n = inp.value.length; inp.setSelectionRange(n, n); preview(); } }, 0);
  return box;
}

// dateField(h, { value, empty, label, key, disabled, cls, onChange }): a dateBox for a FORM that is not redrawn (journal,
// financial year, period lock, master forms). The element has .value (yyyy-mm-dd, "" when empty) to read and to set, and
// fires "change" when the date changes, like a plain input.
let dfN = 0;
export function dateField(h, o = {}) {
  let cur = o.empty ? (o.value || "") : (o.value || iso(new Date()));
  const box = dateBox(h, { key: o.key || "df" + (++dfN), value: cur, empty: o.empty, self: true, disabled: o.disabled, label: o.label, cls: o.cls,
    onChange: v => { cur = v; if (o.onChange) o.onChange(v); if (box.tagName !== "INPUT") box.dispatchEvent(new Event("change")); } });
  Object.defineProperty(box, "value", { configurable: true, get: () => cur,
    set: v => { cur = v || ""; if (box.setDate) box.setDate(cur); else nativeValue.set.call(box, cur); } });
  return box;
}

// Alt+D: to the screen's (first) date box, date selected so typing replaces it
export function focusDateBox() {
  const n = document.querySelector(".main .dtb-in:not([disabled]), .main input.dateinp[data-dk]:not([disabled])");
  if (n) { n.focus(); if (n.select) n.select(); return true; }
  return false;
}

// "⌨ Keys" button: a small list of the screen's keys (laptop / tablet only; phones have no keyboard)
// rows: [[keys, what], ...] (alternatives in keys separated by " / ", " or ", " · "); open state kept in ui.keysOpen
// amounts (default true): the amount short keys (K or T / L / C, amtwords.js) are added at the end
export function keysButton(h, ui, render, title, rows, amounts = true) {
  if (window.innerWidth < 761) return null;
  if (amounts) rows = [...rows, ...amtKeyRows()];
  const close = () => { ui.keysOpen = false; render(); };
  return h("span", { class: "kh noprint" },
    h("button", { type: "button", class: "mini kh-btn" + (ui.keysOpen ? " on" : ""), title: "Keyboard keys of this screen", "aria-expanded": ui.keysOpen ? "true" : "false",
      onclick: () => { ui.keysOpen = !ui.keysOpen; render(); } }, "⌨ Keys"),
    ui.keysOpen && h("div", { class: "kh-pop", role: "dialog", "aria-label": title, onkeydown: e => { if (e.key === "Escape") { e.stopPropagation(); close(); } } },
      h("div", { class: "kh-head" }, h("b", {}, title), h("button", { type: "button", class: "mini", "aria-label": "Close", onclick: close }, "✕")),
      h("table", { class: "kh-t" }, rows.map(r => r[1] === undefined
        ? h("tr", { class: "kh-sec" }, h("td", { colspan: "2" }, r[0]))
        : h("tr", {}, h("td", {}, String(r[0]).split(/ (\/|or|·) /).map((k, j) => j % 2 ? h("span", { class: "kh-j" }, " " + k + " ") : h("kbd", {}, k))), h("td", {}, r[1]))))));
}

// QUICK PERIODS (owner: "wherever From - To date: give the options current month / last month / last three months"):
// a small row of buttons next to every From - To; a tap sets both dates. Current month = the 1st .. today,
// Last month = that whole month, Last 3 months = the 1st of the month two months back .. today.
// The button whose dates are on screen is marked. NEW From - To screens must add it: periodQuick(h, from, to, (f, t) => ...).
const isoQ = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
export function quickPeriods(today) {
  const t = today ? new Date(today + "T00:00:00") : new Date(), y = t.getFullYear(), m = t.getMonth();
  return [["cur", "Current month", isoQ(new Date(y, m, 1)), isoQ(t)],
    ["last", "Last month", isoQ(new Date(y, m - 1, 1)), isoQ(new Date(y, m, 0))],
    ["3m", "Last 3 months", isoQ(new Date(y, m - 2, 1)), isoQ(t)]];
}
export function periodQuick(h, from, to, onPick) {
  return h("div", { class: "pq", role: "group", "aria-label": "Quick period" }, quickPeriods().map(([id, label, f, t]) =>
    h("button", { type: "button", class: "pq-b" + (from === f && to === t ? " on" : ""), title: showDate(f) + " – " + showDate(t),
      onclick: () => onPick(f, t) }, label)));
}

// COMPANY WEEK START (owner: "Due list - Collection - Loan Eff. date - Weekly reports to match this company level start
// day"; Companies > Week start day, companies.week_start_day, a branch follows its Common company): every "week" of the
// app (Dues list, Collections "Dues this week", the 🔔 dues alert, Loan reports Forecast / Week totals, the Calendar's
// week and month) starts on that day. app.js tells which company is open (setWeekDay).
export const WEEK_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
let weekDayFn = () => "Monday";
export function setWeekDay(fn) { weekDayFn = fn; }
export const weekDay = () => { const d = weekDayFn(); return WEEK_DAYS.includes(d) ? d : "Monday"; };
export const weekDayNo = () => WEEK_DAYS.indexOf(weekDay());          // 0 = Sunday ... 6 = Saturday
// the first day of the company week holding the date (yyyy-mm-dd, worked out in UTC so no time zone moves it)
export function weekStartOf(iso, day) {
  const s = WEEK_DAYS.indexOf(day || weekDay()), [y, m, d] = iso.split("-").map(Number);
  const x = new Date(Date.UTC(y, m - 1, d)); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() - (s < 0 ? 1 : s) + 7) % 7));
  return x.toISOString().slice(0, 10);
}
// short day names in the company's week order (Mon Tue ... Sun for a Monday week)
export const weekDayNames = () => { const n = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], s = weekDayNo(); return n.slice(s).concat(n.slice(0, s)); };
