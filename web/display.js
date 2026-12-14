// Display settings, kept on THIS device (each laptop / phone chooses its own):
// text size (Auto / Normal / Large / Extra large), colour theme, and a full-screen button.
// Auto = Large on a laptop (1100px and wider), Normal on phones and tablets.
const KEY = "display";
export const SIZES = [["auto", "Auto", null], ["normal", "Normal", 1], ["large", "Large", 1.15], ["xl", "Extra large", 1.3]];
export const THEMES = [
  { id: "contrast", name: "High contrast", rec: true, desc: "Black text on white, dark lines. Easiest to read for weak eyesight.",
    c: { bg: "#FFFFFF", card: "#FFFFFF", head: "#E6E9EF", ink: "#000000", line: "#3D4552", accent: "#0033A0", on: "#fff" } },
  { id: "ledger", name: "Ledger paper", desc: "Cream pages, brown ink, green buttons. Less glare, feels like a cash book.",
    c: { bg: "#EFE7D6", card: "#FFFBF0", head: "#F3EAD3", ink: "#2B2118", line: "#B9A47A", accent: "#1F6B45", on: "#fff" } },
  { id: "standard", name: "Standard", desc: "The usual light grey and blue.",
    c: { bg: "#F5F6F8", card: "#FFFFFF", head: "#F1F3F6", ink: "#1B2430", line: "#C5CBD6", accent: "#2358D6", on: "#fff" } },
  { id: "dark", name: "Dark", desc: "Light text on dark grey, for night use. Some people with weak eyesight find it harder.",
    c: { bg: "#121418", card: "#1C2026", head: "#262B33", ink: "#EEF1F5", line: "#56606E", accent: "#7FA6FF", on: "#0D1220" } },
];

export function getDisplay() {
  let d = {}; try { d = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) {}
  return { theme: THEMES.some(t => t.id === d.theme) ? d.theme : "standard", size: SIZES.some(s => s[0] === d.size) ? d.size : "auto" };
}
export function zoomOf(d) {
  const s = SIZES.find(x => x[0] === d.size);
  return s && s[2] ? s[2] : (window.innerWidth >= 1100 ? 1.15 : 1);
}
// apply to the page; screens read window.appZoom to pick their layout from the width that is really left
export function applyDisplay() {
  const d = getDisplay(), z = zoomOf(d), t = THEMES.find(x => x.id === d.theme);
  document.documentElement.dataset.theme = d.theme;
  document.documentElement.style.setProperty("--zoom", String(z));
  window.appZoom = z;
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = t.c.accent;
}
export function setDisplay(patch) {
  const d = { ...getDisplay(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) {}
  applyDisplay();
}
// the width the screens can use, after the text size is applied
export const viewWidth = () => window.innerWidth / (window.appZoom || 1);

export function displaySheet(h, close, render) {
  const d = getDisplay();
  const pick = patch => { setDisplay(patch); render(); };
  const fs = !!document.fullscreenElement;
  const canFs = !!document.documentElement.requestFullscreen;
  const preview = c => h("div", { class: "pv", style: `background:${c.bg};color:${c.ink}` },
    h("div", { style: `background:${c.card};border:1px solid ${c.line};border-radius:6px;overflow:hidden` },
      h("div", { class: "pr", style: `background:${c.head};border-color:${c.line};font-weight:700` }, h("span", {}, "Particulars"), h("span", {}, "Dr")),
      h("div", { class: "pr", style: `border-color:${c.line}` }, h("span", {}, "Opening b/d"), h("span", {}, "1,500")),
      h("div", { class: "pr", style: `border-color:transparent` }, h("span", {}, "General Expenses"), h("span", {}, "500"))),
    h("span", { class: "pb", style: `background:${c.accent};color:${c.on}` }, "Save"));
  return h("div", { class: "modal", onclick: e => { if (e.target === e.currentTarget) close(); } },
    h("div", { class: "sheet disp", style: "max-width:760px" },
      h("div", { class: "disp-head" }, h("div", { class: "row", style: "justify-content:space-between" }, h("h2", { style: "margin:0" }, "Display"), h("button", { class: "btn", onclick: close }, "Done")),
        h("div", { class: "s", style: "margin-top:4px" }, "Saved on this device only. Each laptop or phone can have its own setting.")),
      h("h3", {}, "Text size"),
      h("div", { class: "disp-sizes" }, SIZES.map(([id, label, z]) => h("button", { class: d.size === id ? "on" : "", onclick: () => pick({ size: id }) },
        h("span", { style: z ? `font-size:${Math.round(15 * z)}px` : "" }, label), id === "auto" && h("span", { class: "s", style: "display:block;font-size:11px" }, "Large on laptop")))),
      h("h3", {}, "Colours"),
      h("div", { class: "disp-themes" }, THEMES.map(t => h("button", { class: "disp-theme" + (d.theme === t.id ? " on" : ""), onclick: () => pick({ theme: t.id }) },
        preview(t.c), h("b", {}, t.name, t.rec && h("span", { class: "disp-rec" }, "Suggested")), h("span", { class: "s" }, t.desc)))),
      canFs && [h("h3", {}, "Full screen"),
        h("button", { class: "btn sec", onclick: async () => { try { fs ? await document.exitFullscreen() : await document.documentElement.requestFullscreen(); } catch (e) {} render(); } },
          fs ? "Leave full screen" : "Use full screen"),
        h("div", { class: "s", style: "margin-top:6px" }, "Hides the browser bars so the app uses the whole screen. Press Esc (or F11) to leave.")]));
}
