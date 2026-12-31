// TANGLISH TYPING IN A TAMIL BOX (owner, 30/12/2026: "In typing Tamil Name make the keyboard ... a built-in phonetic mode
// directly to that Tamil name field ... simple Tanglish-to-Tamil mapping on Spacebar. That way, you can type Tanglish
// directly in the box on both your laptop and phone without ever switching your OS keyboard"; "Keep this in A/C Master
// also"). Type English letters (amma, murugan, selvam traders); at Space, Enter, Tab, a comma / dot or leaving the box the
// English word just typed becomes Tamil (the app's own rules and the words it learnt: tamil.js toTamil, the same as the
// automatic Tamil name; nothing is sent anywhere). Backspace straight after a change puts the English word back (to keep
// it English). Tamil typed with a Tamil keyboard is left alone. The small அ / A button beside the box turns it on / off
// (kept on this device). Works with the phone's own keyboard too (the input event, not key codes).
import { toTamil } from "./tamil.js";
const KEY = "tanglish:on";
const isOn = () => { try { return localStorage.getItem(KEY) !== "0"; } catch (e) { return true; } };
export function tanglish(h, inp) {
  let last = null;   // the last change: { at, en, ta } (Backspace right after = undo)
  // KEEP IT ENGLISH (owner, 31/12/2026: "I need "FE டெக்" like that"): a word put back to English by Backspace stays English
  // in this box (Space / leaving the box no longer change it again)
  const keep = new Set();
  const conv = (keepEnd) => {
    if (!isOn()) return false;
    const v = inp.value, pos = inp.selectionStart == null ? v.length : inp.selectionStart;
    const before = v.slice(0, pos), m = (keepEnd ? /([A-Za-z]+)([\s.,;:)\/-])$/ : /([A-Za-z]+)$/).exec(before);
    if (!m) return false;
    const en = m[1]; if (keep.has(en)) return false;
    const ta = toTamil(en, true);   // typed: e short, E long (tamil.js word)
    if (!ta || ta === en) return false;
    const start = before.length - m[0].length, tail = keepEnd ? m[2] : "";
    inp.value = v.slice(0, start) + ta + tail + v.slice(pos);
    const np = start + ta.length + tail.length;
    try { inp.setSelectionRange(np, np); } catch (e) { /* not focused */ }
    last = { at: np, en: en + tail, ta: ta + tail };
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  };
  inp.addEventListener("input", e => { if (e.isTrusted && e.inputType !== "deleteContentBackward") { last = null; conv(true); } });
  inp.addEventListener("beforeinput", e => {
    if (e.inputType === "deleteContentBackward" && last && inp.selectionStart === last.at && inp.selectionEnd === last.at
      && inp.value.slice(last.at - last.ta.length, last.at) === last.ta) {
      e.preventDefault();
      const s = last.at - last.ta.length, en = last.en.replace(/[\s.,;:)\/-]$/, ""); keep.add(en);
      inp.value = inp.value.slice(0, s) + en + inp.value.slice(last.at); const np = s + en.length;
      inp.setSelectionRange(np, np); last = null; inp.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  inp.addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === "Tab") && conv(false)) { /* the word changed; Enter / Tab go on */ } });
  inp.addEventListener("blur", () => conv(false));
  inp.setAttribute("lang", "ta");
  const btn = h("button", { type: "button", tabIndex: -1, class: "tg-btn" + (isOn() ? " on" : ""), title: "Tanglish typing: type English letters, Space makes them Tamil (tap to turn on / off)",
    onmousedown: e => e.preventDefault(),
    onclick: () => { const on = !isOn(); try { localStorage.setItem(KEY, on ? "1" : "0"); } catch (e) {} btn.classList.toggle("on", on); btn.textContent = on ? "அ" : "A"; inp.placeholder = hintTxt(); inp.focus(); } }, isOn() ? "அ" : "A");
  const hintTxt = () => isOn() ? "Type in English: amma + Space → அம்மா" : "Tanglish typing off (tap A)";
  if (!inp.placeholder) inp.placeholder = hintTxt();
  return { btn };
}
