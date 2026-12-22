// PRINT WITHOUT PRIVATE DETAILS (owner: "activity log, Rate given, Rate now should not go into PRINT; give a checkbox
// like remove sensitive information before printing"): elements with class `sens` (a loan's rates, the activity on a
// loan, who entered a collection) are left off the paper while the tick is on. printAsk() asks first when the screen
// has such details (the tick, kept on this device, ON by default), then prints; a screen without them prints at once.
// Ctrl+P follows the last choice (html data-privprint). A NEW private figure in a report gets class "sens".
const KEY = "printPrivate";
const leaveOut = () => { try { return localStorage.getItem(KEY) !== "show"; } catch { return true; } };
export function applyPriv() { document.documentElement.dataset.privprint = leaveOut() ? "hide" : "show"; }
applyPriv();
export function printAsk(h) {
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
