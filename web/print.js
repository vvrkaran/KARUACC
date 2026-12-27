// PRINT WITHOUT PRIVATE DETAILS (owner: "activity log, Rate given, Rate now should not go into PRINT; give a checkbox
// like remove sensitive information before printing"): elements with class `sens` (a loan's rates, the activity on a
// loan, who entered a collection) are left off the paper while the tick is on. printAsk() asks first when the screen
// has such details (the tick, kept on this device, ON by default), then prints; a screen without them prints at once.
// Ctrl+P follows the last choice (html data-privprint). A NEW private figure in a report gets class "sens".
const KEY = "printPrivate";
const leaveOut = () => { try { return localStorage.getItem(KEY) !== "show"; } catch { return true; } };
export const leaveOutPrivate = leaveOut;
// PRINT / EXCEL ALLOWED PER LOGIN (owner: "make setting = Print / Excel allowed at user level"; migration 149
// app_users.can_print / can_excel, Settings > Users): the app hides the Print / Excel buttons, Ctrl+P and Alt+X say so
// and a browser print shows only a note. An administrator and the owner are always allowed. (In the app only: what is
// on the screen can still be photographed or copied.)
export const allow = { print: true, excel: true };
const NO_PRINT = "Printing is turned off for your login. Ask your administrator (Settings > Users).";
const say = t => { if (window.appToast) window.appToast(t); else alert(t); };
export function setAllow(print, excel) {
  allow.print = print !== false; allow.excel = excel !== false;
  const d = document.documentElement.dataset;
  if (allow.print) delete d.noprint; else d.noprint = "1";
  if (allow.excel) delete d.noexcel; else d.noexcel = "1";
}
document.addEventListener("keydown", e => {
  if (!allow.print && (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "p") { e.preventDefault(); e.stopImmediatePropagation(); say(NO_PRINT); } }, true);
export function applyPriv() { document.documentElement.dataset.privprint = leaveOut() ? "hide" : "show"; }
applyPriv();
export function printAsk(h) {
  if (!allow.print) return say(NO_PRINT);
  if (!document.querySelector(".main .sens")) { window.print(); return; }
  const tick = h("input", { type: "checkbox", id: "pp-tick" }); tick.checked = leaveOut();
  const close = () => box.remove();
  const go = () => { try { localStorage.setItem(KEY, tick.checked ? "hide" : "show"); } catch { /* private mode */ }
    applyPriv(); close(); setTimeout(() => window.print(), 60); };
  const box = h("div", { class: "modal", onclick: e => { if (e.target === e.currentTarget) close(); },
      onkeydown: e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } if (e.key === "Enter" && e.target.tagName !== "BUTTON") { e.preventDefault(); go(); } } },
    h("div", { class: "sheet cpop" },
      h("div", { class: "cp-hd" }, h("b", {}, "Print"), h("span", { class: "grow" }), h("button", { class: "mini", onclick: close, title: "Close (Esc)" }, "✕")),
      h("label", { class: "pp-row", for: "pp-tick" }, tick, h("span", {}, h("b", {}, "Leave out private details"),
        h("div", { class: "s" }, "Rates (Rate given, Rate now, Rate if no more), the activity on a loan and who entered each collection stay on the screen only."))),
      h("div", { class: "row", style: "justify-content:flex-end;gap:8px;margin-top:10px" },
        h("button", { class: "btn sec", onclick: close }, "Cancel"), h("button", { class: "btn", onclick: go }, "Print"))));
  document.body.append(box);
  setTimeout(() => box.querySelector(".btn:not(.sec)").focus(), 0);
}
