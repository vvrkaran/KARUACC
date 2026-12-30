// AMOUNT HELP (owner: "the system involves entering 6, 7, 8 digits; how can we help the user see he is typing correctly";
// chose "live words under the box" and "short keys L, K, C"). Works on EVERY money box of every screen without changes
// to the screens: a document-level listener finds money boxes by MONEY (add a class there, or data-money on the input).
//   - While a money box has the cursor, a small line under it shows the figure with commas and in words:
//     "1,50,000 · One lakh fifty thousand".
//   - K / L / C typed right after a number multiply it: 50K = 50,000 · 1.5L = 1,50,000 · 2C = 2,00,00,000
//     (a whole-rupee box rounds). A grid cell (Cash / Bank book, Collections) converts only while typing in it.
//   - THE THOUSAND LETTER is a workspace setting (owner: "50T instead of K"; App setting `thou` k (default) / t,
//     Settings > Figures > "Thousand key"): only the chosen letter means thousand. amtKeyRows() = the lines for "⌨ Keys".
import { nf, getDisplay } from "./display.js";

const MONEY = 'input.amt, input.c-amt, input.ln2-shamt, input.ln2-pamt, input.le-amt, input[data-money], ' +
  'input[data-k="amount"], input[data-k="interest"], input[data-k="documents"], input[data-k="medamt"]';
const thouKey = () => getDisplay().thou === "t" ? "t" : "k";
const multOf = key => { const k = String(key).toLowerCase(); return k === thouKey() ? 1e3 : k === "l" ? 1e5 : k === "c" ? 1e7 : 0; };
export function amtKeyRows() { const t = thouKey().toUpperCase();
  return [["Amounts"], [t + " / L / C", "Right after a number: 50" + t + " = 50,000 · 1.5L = 1,50,000 · 2C = 2,00,00,000 (the thousand letter is set in Settings > Figures)"]]; }
const ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
  "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const two = n => n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : "");
const three = n => (n >= 100 ? ONES[Math.floor(n / 100)] + " hundred" + (n % 100 ? " " : "") : "") + (n % 100 ? two(n % 100) : "");
// Indian words: 1,23,45,678 = one crore twenty three lakh forty five thousand six hundred seventy eight
export function inWords(v) {
  let n = Math.floor(Math.abs(v)); const p = Math.round((Math.abs(v) - n) * 100);
  if (!n && !p) return "zero";
  const out = [];
  const cr = Math.floor(n / 1e7); n %= 1e7;
  if (cr) out.push((cr >= 1000 ? inWords(cr) : cr >= 100 ? three(cr) : two(cr)) + " crore");
  const lk = Math.floor(n / 1e5); n %= 1e5; if (lk) out.push(two(lk) + " lakh");
  const th = Math.floor(n / 1e3); n %= 1e3; if (th) out.push(two(th) + " thousand");
  if (n) out.push(three(n));
  let s = out.join(" ");
  if (p) s += (s ? " and " : "") + two(p) + " paise";
  return (v < 0 ? "minus " : "") + s;
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const numOf = t => { const s = String(t || "").replace(/,/g, "").trim(); return /^-?\d*\.?\d+$/.test(s) ? Number(s) : null; };
const isMoney = el => el && el.tagName === "INPUT" && !el.disabled && !el.readOnly && el.matches(MONEY);
const whole = el => el.getAttribute("inputmode") === "numeric";

let tip = null, cur = null;
function show(el) {
  if (el.dataset.notip) { hide(); return; }   // the screen shows the words itself
  const v = numOf(el.value);
  if (v == null || Math.abs(v) < 1000) { hide(); return; }   // small figures need no help
  if (!tip) { tip = document.createElement("div"); tip.className = "amt-tip"; tip.setAttribute("role", "status"); document.body.appendChild(tip); }
  tip.textContent = nf(v, { count: true, maximumFractionDigits: 2 }) + " · " + cap(inWords(v));
  // the page is zoomed (Aa text size): the box's rectangle is in screen pixels, the line's left / top are in zoomed pixels
  const r = el.getBoundingClientRect(), z = parseFloat(getComputedStyle(document.body).zoom) || 1;
  tip.style.display = "block";
  const w = tip.offsetWidth * z, hgt = tip.offsetHeight * z;
  let x = r.right - w, y = r.bottom + 3;                    // under the box, right edges lined up (amounts are right aligned)
  if (x < 4) x = Math.max(4, r.left);
  const lim = pad && pad.style.display !== "none" ? pad.getBoundingClientRect().top : window.innerHeight;   // the number pad covers the bottom
  if (y + hgt > lim - 4 || el.dataset.tip === "up") y = r.top - hgt - 3;   // no room below (or the box asks, data-tip=up: buttons sit under it): above the box
  tip.style.left = x / z + "px"; tip.style.top = y / z + "px";
}
function hide() { if (tip) tip.style.display = "none"; }

export function initAmountHelp() {
  document.addEventListener("focusin", e => { if (isMoney(e.target)) { cur = e.target; show(cur); } }, true);
  document.addEventListener("click", e => { const el = e.target; if (el === padEl && document.activeElement === el && !padOff()) openPad(el); }, true);
  document.addEventListener("focusout", e => { if (e.target === cur) { cur = null; hide(); } }, true);
  document.addEventListener("input", e => { if (e.target === cur) show(cur); }, true);
  window.addEventListener("scroll", () => { if (cur) show(cur); }, true);
  window.addEventListener("resize", () => { if (cur) show(cur); });
  // K / L / C after a number
  document.addEventListener("keydown", e => {
    const el = e.target, m = e.key && e.key.length === 1 ? multOf(e.key) : 0;
    if (!m || e.ctrlKey || e.altKey || e.metaKey || !isMoney(el)) return;
    if (el.dataset.c && !el.dataset.edit) return;                 // a grid cell not being typed in: the screen's own keys
    if (el.selectionStart !== el.value.length || el.selectionEnd !== el.value.length) return;   // only right after the number
    const v = numOf(el.value); if (v == null || v === 0) return;
    e.preventDefault(); e.stopImmediatePropagation();
    applyMult(el, v, m);
  }, true);
  // PHONE KEYBOARDS send no key for a letter (Android: "Unidentified"): a letter that arrives in the box is read here
  document.addEventListener("input", e => {
    const el = e.target; if (!isMoney(el) || (el.dataset.c && !el.dataset.edit)) return;
    const mm = /^(-?\d*\.?\d+)([a-z])$/i.exec(String(el.value).replace(/,/g, "").trim());
    if (!mm) return; const m = multOf(mm[2]);
    if (!m) { el.value = mm[1]; return; }
    const v = Number(mm[1]); if (v) applyMult(el, v, m);
  }, true);
  initPad();
}

// the number times the letter (50K = 50,000), told to the screen as typing, and as a change when the cursor leaves
function applyMult(el, v, m) {
    const r = whole(el) ? Math.round(v * m) : Math.round(v * m * 100) / 100;
    el.value = String(r);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    // screens that save on "change" (the loan form) get it when the cursor leaves, if the browser does not send one
    let changed = false; const onCh = () => { changed = true; };
    el.addEventListener("change", onCh, { once: true });
    el.addEventListener("blur", () => { el.removeEventListener("change", onCh); if (!changed) el.dispatchEvent(new Event("change", { bubbles: true })); }, { once: true });
    show(el);
}

// THE APP'S OWN NUMBER PAD ON A PHONE (owner, 30/12/2026: "try some advanced numeric (I couldn't enter 20L or 10T-K in the
// number areas) Apple phone showing number key pad. Try customized key pad show"): a money box on a phone opens this pad in
// place of the phone's keyboard (inputmode none): 0-9, 00, ., ⌫, the thousand letter (T or K, Settings > Figures), L
// (lakh), C (crore), ABC (the phone's own keyboard for this box; remembered on the device) and Next (= Enter: the screen's
// next box) / Done. The letters work right after a number, as on a laptop: 20L = 20,00,000, 10T = 10,000.
const PADKEY = "amtpad:off";
const padOff = () => { try { return localStorage.getItem(PADKEY) === "1"; } catch (e) { return false; } };
const isPhone = () => window.innerWidth < 761 && (window.matchMedia ? window.matchMedia("(pointer: coarse)").matches : true);
let pad = null, padEl = null;
function initPad() {
  document.addEventListener("focusin", e => { const el = e.target;
    const txt = el.tagName === "INPUT" && el.dataset.pad === "text";
    if ((!isMoney(el) && !txt) || !isPhone() || padOff() || (el.dataset.c && !el.dataset.edit)) return;
    if (!el.dataset.im0) el.dataset.im0 = el.getAttribute("inputmode") || "-";
    el.setAttribute("inputmode", "none"); openPad(el); }, true);
  document.addEventListener("focusout", e => { if (e.target === padEl) setTimeout(() => { if (document.activeElement !== padEl) closePad(); }, 0); }, true);
}
function key(t, cls, fn, tip) {
  const b = document.createElement("button"); b.type = "button"; b.className = "ap-k" + (cls ? " " + cls : ""); b.textContent = t; if (tip) b.title = tip;
  b.addEventListener("pointerdown", e => e.preventDefault());   // the box keeps the cursor
  b.addEventListener("mousedown", e => e.preventDefault());
  b.addEventListener("click", e => { e.preventDefault(); if (padEl) fn(padEl); }); return b;
}
// FRESH (owner, 30/12/2026: the filled-in amount showed selected, "looks not good"): a figure already in the box when the
// pad opens shows in grey; the first digit replaces it (a calculator's way), ⌫ / a letter / Next keep it
function fresh(el, on) { el.classList.toggle("ap-fresh", !!on); }
function put(el, t) {
  if (el.classList.contains("ap-fresh")) { fresh(el, false); if (el.dataset.pad !== "text") { el.value = ""; } }
  const v = el.value, a = el.selectionStart ?? v.length, b = el.selectionEnd ?? v.length;
  if (t === "." && (whole(el) || v.includes("."))) return;
  el.value = v.slice(0, a) + t + v.slice(b); const p = a + t.length; try { el.setSelectionRange(p, p); } catch (e) {}
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
function back(el) {
  fresh(el, false);
  const v = el.value, a = el.selectionStart ?? v.length, b = el.selectionEnd ?? v.length;
  if (a === b && a === 0) return;
  const s = a === b ? a - 1 : a; el.value = v.slice(0, s) + v.slice(b); try { el.setSelectionRange(s, s); } catch (e) {}
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
function mult(el, m) { fresh(el, false); el.setSelectionRange && el.setSelectionRange(el.value.length, el.value.length); const v = numOf(el.value); if (v) applyMult(el, v, m); }
function nextBox(el) {
  fresh(el, false);
  if (el.dataset.padEnter !== "0") {   // data-pad-enter=0: Enter on that box would do more (save), Next only moves on
    const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }); el.dispatchEvent(ev);
    if (ev.defaultPrevented || document.activeElement !== el) return;   // the screen moved on itself (loan, collections ...)
  }
  el.dispatchEvent(new Event("change", { bubbles: true }));
  const all = [...document.querySelectorAll("input:not([type=hidden]):not([type=checkbox]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled])")].filter(x => x.offsetParent);
  const i = all.indexOf(el), n = all[i + 1];
  if (n) n.focus(); else el.blur();
}
function openPad(el) {
  if (el.dataset.pad === "text") return openTextPad(el);
  if (tpad) tpad.style.display = "none";
  padEl = el; fresh(el, String(el.value).trim() !== "");
  try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) {}
  if (!pad) {
    const t = thouKey().toUpperCase();
    pad = document.createElement("div"); pad.className = "ap-pad noprint"; pad.setAttribute("role", "group"); pad.setAttribute("aria-label", "Number pad");
    const rows = [[["1"], ["2"], ["3"], ["\u232B", "fn", back, "Delete"]],
      [["4"], ["5"], ["6"], [t, "mul", x => mult(x, 1e3), "Thousand: 10" + t + " = 10,000"]],
      [["7"], ["8"], ["9"], ["L", "mul", x => mult(x, 1e5), "Lakh: 20L = 20,00,000"]],
      [["00"], ["0"], ["."], ["C", "mul", x => mult(x, 1e7), "Crore: 2C = 2,00,00,000"]],
      [["ABC", "fn", x => { try { localStorage.setItem(PADKEY, "1"); } catch (e) {} x.setAttribute("inputmode", x.dataset.im0 === "-" ? "decimal" : x.dataset.im0); closePad(); x.blur(); setTimeout(() => x.focus(), 60); }, "Use the phone's own keyboard (☰ menu > Number pad brings this pad back)"],
       ["Done", "fn", x => { x.dispatchEvent(new Event("change", { bubbles: true })); x.blur(); }], ["Next \u203A", "go", nextBox]]];
    rows.forEach(r => { const row = document.createElement("div"); row.className = "ap-row";
      r.forEach(([k, c, fn, tip]) => row.appendChild(key(k, c, fn || (x => put(x, k)), tip))); pad.appendChild(row); });
    document.body.appendChild(pad);
  }
  const dot = [...pad.querySelectorAll(".ap-k")].find(b => b.textContent === "."); if (dot) dot.disabled = whole(el);
  pad.style.display = ""; document.body.classList.add("ap-open");
  setTimeout(() => { const r = el.getBoundingClientRect(), top = pad.getBoundingClientRect().top; if (r.bottom > top - 8) window.scrollBy(0, r.bottom - top + 60); if (cur === el) show(el); }, 30);
}
function closePad() { if (padEl) fresh(padEl, false); padEl = null; if (pad) pad.style.display = "none"; if (tpad) tpad.style.display = "none"; document.body.classList.remove("ap-open"); }

// THE APP'S LETTER PAD FOR SEARCH BOXES ON A PHONE (owner, 30/12/2026: "Party selection, use our own key board as iphone
// showing 4 symbols"): a box with data-pad="text" (the customer / account search of the pick lists) opens letters A-Z, digits,
// Space, ⌫, ABC (the phone's keyboard), Hide (the list stays, tap the box to bring the pad back) and Go (= Enter: takes the
// highlighted one). Letters go in as small letters (the search does not mind the case).
let tpad = null;
function openTextPad(el) {
  if (pad) pad.style.display = "none";
  padEl = el;
  if (!tpad) {
    tpad = document.createElement("div"); tpad.className = "ap-pad ap-text noprint"; tpad.setAttribute("role", "group"); tpad.setAttribute("aria-label", "Letter pad");
    const rows = ["1234567890", "QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"].map(r => r.split("").map(c => [c, "", x => put(x, c.toLowerCase())]));
    rows[3].push(["\u232B", "fn", back, "Delete"]);
    rows.push([["ABC", "fn", x => { try { localStorage.setItem(PADKEY, "1"); } catch (e) {} x.setAttribute("inputmode", "text"); closePad(); x.blur(); setTimeout(() => x.focus(), 60); }, "Use the phone's own keyboard (☰ menu > Number pad brings the app's pads back)"],
      ["Space", "sp", x => put(x, " ")], ["Hide", "fn", () => { if (tpad) tpad.style.display = "none"; document.body.classList.remove("ap-open"); }, "Hide the pad (tap the box to bring it back)"],
      ["Go \u203A", "go", x => x.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))]]);
    rows.forEach(r => { const row = document.createElement("div"); row.className = "ap-row";
      r.forEach(([k, c, fn, tip]) => row.appendChild(key(k, c, fn, tip))); tpad.appendChild(row); });
    document.body.appendChild(tpad);
  }
  tpad.style.display = ""; document.body.classList.add("ap-open");
}
// Settings > Figures: bring the pad back after ABC
export const padIsOff = padOff;
export function setPadOff(v) { try { if (v) localStorage.setItem(PADKEY, "1"); else localStorage.removeItem(PADKEY); } catch (e) {} }
