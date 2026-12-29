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
  if (y + hgt > window.innerHeight - 4 || el.dataset.tip === "up") y = r.top - hgt - 3;   // no room below (or the box asks, data-tip=up: buttons sit under it): above the box
  tip.style.left = x / z + "px"; tip.style.top = y / z + "px";
}
function hide() { if (tip) tip.style.display = "none"; }

export function initAmountHelp() {
  document.addEventListener("focusin", e => { if (isMoney(e.target)) { cur = e.target; show(cur); } }, true);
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
    const r = whole(el) ? Math.round(v * m) : Math.round(v * m * 100) / 100;
    el.value = String(r);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    // screens that save on "change" (the loan form) get it when the cursor leaves, if the browser does not send one
    let changed = false; const onCh = () => { changed = true; };
    el.addEventListener("change", onCh, { once: true });
    el.addEventListener("blur", () => { el.removeEventListener("change", onCh); if (!changed) el.dispatchEvent(new Event("change", { bubbles: true })); }, { once: true });
    show(el);
  }, true);
}
