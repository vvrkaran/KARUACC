// CALCULATOR (owner: "provide a calculator in all screens - entries / reports / reconciliation - as an icon; in entries a shortcut key").
// A small floating panel (not a popup over the screen: the figures behind stay visible and scrollable), opened by the 🧮 button
// (focus bar, top bar, the Collections bar) or F9 anywhere. Opened from a number box (an amount in the Cash / Bank book,
// Collections, the loan form ...) it can put the answer back there: Enter works it out, Enter again (or "Use") puts it in the box.
// Typing: 1250*12+500, x and × for times, ÷ or / to divide, ( ), commas are ignored; "a + b%" adds b% of a, "a × b%" = b% of a.
// The tape (last 20 lines) is kept on this device only.
import { nf } from "./display.js";

const TAPE_KEY = "calcTape";
let panel = null, target = null;

// ---------- the arithmetic (no eval): + - * / ( ) %, unary minus ----------
export function calc(src) {
  const s = String(src).replace(/,/g, "").replace(/[x×X]/g, "*").replace(/÷/g, "/").replace(/−/g, "-").replace(/\s+/g, "");
  if (!s) return null;
  let i = 0;
  const peek = () => s[i];
  function primary() {
    let neg = false;
    while (peek() === "+" || peek() === "-") { if (s[i] === "-") neg = !neg; i++; }
    let v;
    if (peek() === "(") { i++; v = expr(); if (peek() !== ")") throw new Error(")"); i++; }
    else { const m = /^\d*\.?\d+|^\d+\./.exec(s.slice(i)); if (!m) throw new Error("number"); v = Number(m[0]); i += m[0].length; }
    let pct = false;
    if (peek() === "%") { i++; pct = true; }
    return { v: neg ? -v : v, pct };
  }
  function term() {
    let a = primary(), v = a.pct ? a.v / 100 : a.v, first = a;
    while (peek() === "*" || peek() === "/") {
      const op = s[i++], b = primary(), bv = b.pct ? b.v / 100 : b.v;
      if (op === "/" && bv === 0) throw new Error("÷0");
      v = op === "*" ? v * bv : v / bv; first = null;
    }
    return { v, pct: !!(first && first.pct), raw: first ? first.v : v };
  }
  function expr() {
    let v = term().v;
    while (peek() === "+" || peek() === "-") {
      const op = s[i++], t = term();
      const tv = t.pct ? v * t.raw / 100 : t.v;     // 1000 + 18% = 1180
      v = op === "+" ? v + tv : v - tv;
    }
    return v;
  }
  const v = expr();
  if (i !== s.length) throw new Error("left");
  return Math.round(v * 1e6) / 1e6;
}
const show = v => nf(v, { count: true, maximumFractionDigits: 4 });   // 15,000 · 1,234.5 (only the decimals it has)
const plainNum = t => /^\s*-?[\d,]*\.?\d+\s*$/.test(t);

// a number box the answer can go back to (found again after a redraw by its data-c / data-k and its line)
function boxOf(el) {
  if (!el || el.tagName !== "INPUT" || el.disabled || el.readOnly) return null;
  const t = (el.type || "text").toLowerCase(), im = el.getAttribute("inputmode") || "";
  if (!(t === "number" || im === "decimal" || im === "numeric" || el.classList.contains("amt"))) return null;
  const row = el.closest("[data-i]");
  const key = el.dataset.c ? '[data-c="' + el.dataset.c + '"]' : el.dataset.k ? '[data-k="' + el.dataset.k + '"]' : null;
  return { el, q: key && (row ? '[data-i="' + row.dataset.i + '"] ' + key : key), whole: im === "numeric", label: el.getAttribute("aria-label") || el.placeholder || "the box" };
}
function findBox() {
  if (!target) return null;
  if (target.el.isConnected) return target.el;
  return target.q ? document.querySelector(".main " + target.q) : null;
}

export function toggleCalc(h) {
  if (panel) { closeCalc(); return; }
  openCalc(h);
}
export function closeCalc(back) {
  if (!panel) return;
  panel.remove(); panel = null;
  const b = back && findBox(); target = null;
  if (b) b.focus();
}

export function openCalc(h) {
  const from = boxOf(document.activeElement);
  if (panel) { if (from) target = from; panel.querySelector(".calc-in").focus(); return; }
  target = from;
  let tape = []; try { tape = JSON.parse(localStorage.getItem(TAPE_KEY) || "[]"); } catch (e) {}
  const inp = h("input", { class: "calc-in", inputmode: "decimal", autocomplete: "off", spellcheck: "false", "aria-label": "Calculation", placeholder: "e.g. 1250 x 12 + 500" });
  if (window.innerWidth < 760) inp.setAttribute("inputmode", "none");   // phone: the keys below, not the phone keyboard over them
  const res = h("div", { class: "calc-res" }, " ");
  const tapeEl = h("div", { class: "calc-tape" });
  const useBtn = h("button", { class: "btn calc-use", title: "Put the answer into the box (Enter twice)" }, "Use ↵");
  const drawTape = () => {
    tapeEl.replaceChildren(...tape.map(t => h("button", { class: "calc-line", title: "Use this answer again", onclick: () => { inp.value = String(t.r); upd(); inp.focus(); } },
      h("span", { class: "s" }, t.e + " ="), " ", h("b", {}, show(t.r)))));
    tapeEl.scrollTop = tapeEl.scrollHeight;
  };
  const answer = () => { try { return calc(inp.value); } catch (e) { return undefined; } };
  const upd = () => {
    const v = answer();
    res.textContent = inp.value.trim() === "" ? " " : v === undefined ? "…" : "= " + show(v);
    res.classList.toggle("bad", v === undefined && inp.value.trim() !== "");
    useBtn.style.display = target ? "" : "none";
    useBtn.textContent = target ? "Use in " + target.label.toLowerCase() + " ↵" : "Use";
  };
  const equals = () => {
    const v = answer(); if (v === undefined || v === null) return false;
    if (!plainNum(inp.value)) { tape.push({ e: inp.value.trim(), r: v }); tape = tape.slice(-20); try { localStorage.setItem(TAPE_KEY, JSON.stringify(tape)); } catch (e) {} drawTape(); }
    inp.value = String(v); upd(); return true;
  };
  const use = () => {
    if (!plainNum(inp.value) && !equals()) return;
    const v = answer(), b = findBox(); if (v == null || !b) return;
    b.value = String(target.whole ? Math.round(v) : Math.round(v * 100) / 100);
    b.dispatchEvent(new Event("input", { bubbles: true })); b.dispatchEvent(new Event("change", { bubbles: true }));
    closeCalc(true);
  };
  useBtn.onclick = use;
  const put = t => { if (t === "C") inp.value = ""; else if (t === "⌫") inp.value = inp.value.slice(0, -1); else if (t === "=") equals(); else inp.value += t; upd(); inp.focus(); };
  const keys = ["7", "8", "9", "÷", "C", "4", "5", "6", "×", "⌫", "1", "2", "3", "−", "(", "0", ".", "%", "+", ")"].map(k =>
    h("button", { class: "calc-k" + (/[÷×−+%()]/.test(k) ? " op" : /[C⌫]/.test(k) ? " clr" : ""), tabindex: "-1", onclick: () => put(k === "−" ? "-" : k === "×" ? "×" : k) }, k));
  inp.addEventListener("input", upd);
  inp.addEventListener("keydown", e => {
    e.stopPropagation();                                   // the screen behind does not see these keys
    if (e.key === "Enter") { e.preventDefault(); if (target && plainNum(inp.value) && inp.value.trim()) use(); else equals(); }
    else if (e.key === "Escape" || e.key === "F9") { e.preventDefault(); closeCalc(true); }
    else if (e.key === "=") { e.preventDefault(); equals(); }
  });
  const head = h("div", { class: "calc-head" }, h("span", { class: "grow" }, "🧮 Calculator"),
    h("button", { class: "calc-x", title: "Clear the tape", onclick: () => { tape = []; try { localStorage.removeItem(TAPE_KEY); } catch (e) {} drawTape(); inp.focus(); } }, "Clear tape"),
    h("button", { class: "calc-x", "aria-label": "Close the calculator", title: "Close (Esc or F9)", onclick: () => closeCalc(true) }, "✕"));
  panel = h("div", { class: "calc", role: "dialog", "aria-label": "Calculator" }, head, tapeEl, inp, res,
    h("div", { class: "calc-keys" }, keys, h("button", { class: "calc-k eq", tabindex: "-1", onclick: () => put("=") }, "=")),
    h("div", { class: "calc-foot" }, h("span", { class: "s grow" }, "Enter = answer · Esc closes"), useBtn));
  // move it by its title bar (laptop)
  head.addEventListener("pointerdown", e => {
    if (e.target.closest("button")) return;
    const r = panel.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    const mv = ev => { panel.style.left = Math.max(0, Math.min(window.innerWidth - r.width, ev.clientX - dx)) + "px"; panel.style.top = Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - dy)) + "px"; panel.style.right = "auto"; panel.style.bottom = "auto"; };
    const up = () => { document.removeEventListener("pointermove", mv); document.removeEventListener("pointerup", up); };
    document.addEventListener("pointermove", mv); document.addEventListener("pointerup", up);
  });
  document.body.append(panel);
  // start with the box's own figure, so "+ 500" can follow it
  if (target && target.el.value && plainNum(target.el.value)) inp.value = target.el.value.replace(/,/g, "");
  drawTape(); upd(); inp.focus(); inp.select();
}
