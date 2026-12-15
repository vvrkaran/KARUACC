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
  return { theme: THEMES.some(t => t.id === d.theme) ? d.theme : "standard", size: SIZES.some(s => s[0] === d.size) ? d.size : "auto",
    neg: NEG.some(n => n[0] === d.neg) ? d.neg : "brackets",
    books: BOOKS.some(b => b[0] === d.books) ? d.books : "cashbank",
    groups: d.groups === "open" ? "open" : "closed",
    start: ["bs", "wc", "pl"].includes(d.start) ? d.start : "bs",   // the Statements tab's first statement (the Dashboard opens on the Calendar)
    runbal: d.runbal === "hide" ? "hide" : "show",
    calday: CALDAY.some(c => c[0] === d.calday) ? d.calday : "count",
    words: WORDS.some(w => w[0] === d.words) ? d.words : "en",
    calacc: typeof d.calacc === "string" ? d.calacc : "", calaccName: typeof d.calaccName === "string" ? d.calaccName : "" };
}
// Dashboard calendar: what each day shows (calacc = the account whose closing balance is shown; empty = the Cash head)
export const CALDAY = [["count", "Number of entries", "How many cash / bank book entries were made that day."],
  ["balance", "Closing balance", "The chosen account's balance at the end of the day."],
  ["both", "Both", "The number of entries and the closing balance."]];

// Vouchers: one person keeps only a cash book (bank money is a line in it); another keeps cash AND bank books.
export const BOOKS = [["cash", "Cash book only", "Every entry is in the Cash book. Bank money is a line with the bank as Particulars. No cv / bv marks in the ledger."],
  ["cashbank", "Cash and Bank books", "Choose the Cash book or a Bank book. The ledger marks each line cv (cash book) or bv (bank book)."]];
// Cash / Bank book words (only that screen): English Pymt / Rcpt, Dr / Cr, or the traditional Tamil பற்று (paid out) / வரவு (received)
export const WORDS = [["en", "English", "Pymt / Rcpt, Dr / Cr"], ["ta", "தமிழ்", "பற்று / வரவு"], ["tl", "Tamil in English letters", "Patru / Varavu"]];
const WORD_SETS = {
  en: { pay: "Pymt", rcpt: "Rcpt", payS: "P", rcptS: "R", ty: "Pymt / Rcpt", tyS: "P/R", dr: "Dr ₹ (Rcpt)", cr: "Cr ₹ (Pymt)", drS: "Dr", crS: "Cr", payL: "Payment", rcptL: "Receipt" },
  ta: { pay: "பற்று", rcpt: "வரவு", payS: "ப", rcptS: "வ", ty: "பற்று / வரவு", tyS: "ப/வ", dr: "வரவு ₹", cr: "பற்று ₹", drS: "வரவு", crS: "பற்று", payL: "பற்று (Payment)", rcptL: "வரவு (Receipt)" },
  tl: { pay: "Patru", rcpt: "Varavu", payS: "Pa", rcptS: "Va", ty: "Patru / Varavu", tyS: "Pa/Va", dr: "Varavu ₹", cr: "Patru ₹", drS: "Varavu", crS: "Patru", payL: "Patru (Payment)", rcptL: "Varavu (Receipt)" },
};
export const bookWords = () => WORD_SETS[getDisplay().words] || WORD_SETS.en;
// how a ledger line is described: main text (the other account), a small mark (cv / bv / jv 12) and the narration
export function ledgerLine(r) {
  const two = getDisplay().books !== "cash";
  if (r.type === "opening" || r.type === "opening_adj") return { main: r.ref, tag: "" };
  const tag = r.type === "voucher" ? (two ? r.vtype : "")
    : r.type === "journal" ? (two ? "jv " + (r.jno || "") : "Journal " + (r.jno || ""))
    : (r.contra ? r.ref : "");
  return { main: r.contra || r.ref, tag };
}
// a voucher's name: "cv · Cash" / "bv · HDFC" (cash and bank books) or just the book name (cash book only)
export function voucherName(book, isBank) {
  return getDisplay().books === "cash" ? (book || "Cash book") : (isBank ? "bv" : "cv") + " · " + (book || "");
}
// Balance Sheet / Working Capital: a balance on the "wrong" side (e.g. a liability group with a debit balance)
export const NEG = [["brackets", "Keep, in brackets ( )", "Stays on its own side, the figure in brackets."],
  ["group", "Move group to other side", "A group whose total is on the other side moves there as a whole (old DOS way)."],
  ["account", "Move account to other side", "Every account with a balance on the other side moves there, under its group."]];
// left / right: account rows with amt (positive = normal for that side). Returns the two lists after the chosen move.
export function arrangeNegatives(left, right, mode) {
  if (mode !== "group" && mode !== "account") return [left, right];
  const neg = list => { if (mode === "account") return new Set(list.filter(r => r.amt < 0));
    const tot = {}; for (const r of list) tot[r.group_id] = (tot[r.group_id] || 0) + r.amt;
    return new Set(list.filter(r => Math.round((tot[r.group_id] || 0) * 100) < 0)); };
  const nl = neg(left), nr = neg(right);
  // a moved line keeps its own section, named so it is clear why it is on this side
  const flip = word => r => ({ ...r, amt: -r.amt, moved: true, chart_code: r.chart_code + "m", ord: (r.ord || 0) + 0.5, chart_name: r.chart_name + " (" + word + " balance)" });
  return [left.filter(r => !nl.has(r)).concat([...nr].map(flip("credit"))), right.filter(r => !nr.has(r)).concat([...nl].map(flip("debit")))];
}
export function zoomOf(d) {
  const s = SIZES.find(x => x[0] === d.size);
  return s && s[2] ? s[2] : (window.innerWidth >= 1100 ? 1.15 : 1);
}
// apply to the page; screens read window.appZoom to pick their layout from the width that is really left
export function applyDisplay() {
  const d = getDisplay(), z = zoomOf(d), t = THEMES.find(x => x.id === d.theme);
  document.documentElement.dataset.theme = d.theme;
  document.documentElement.dataset.runbal = d.runbal;      // phone ledger: running balance shown or hidden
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

// accountField: a picker for the calendar's balance account (made by app.js, which has the accounts list)
export function displaySheet(h, close, render, accountField) {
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
      h("h3", {}, "Dashboard Statements tab: open with"),
      h("div", { class: "disp-sizes" }, [["bs", "Balance Sheet"], ["wc", "Working Capital"], ["pl", "Profit & Loss"]].map(([id, label]) =>
        h("button", { class: d.start === id ? "on" : "", onclick: () => pick({ start: id }) }, h("span", {}, label)))),
      h("h3", {}, "Dashboard calendar: each day shows"),
      h("div", { class: "disp-neg" }, CALDAY.map(([id, label, desc]) => h("button", { class: d.calday === id ? "on" : "", onclick: () => pick({ calday: id }) },
        h("b", {}, label), h("span", { class: "s", style: "display:block" }, desc)))),
      d.calday !== "count" && h("div", { class: "disp-acc" }, h("span", { class: "s" }, "Closing balance of"), accountField || h("span", {}, d.calaccName || "Cash")),
      h("h3", {}, "Dashboard: groups"),
      h("div", { class: "disp-neg two" }, [["closed", "Show groups closed", "Only the group totals. Tap a group to see its accounts."], ["open", "Show groups open", "Every group shows its accounts. Tap a group to close it."]].map(([id, label, desc]) =>
        h("button", { class: d.groups === id ? "on" : "", onclick: () => pick({ groups: id }) }, h("b", {}, label), h("span", { class: "s", style: "display:block" }, desc)))),
      h("h3", {}, "Ledger on a phone: running balance"),
      h("div", { class: "disp-neg two" }, [["show", "Show running balance", "A small grey \"Bal\" under each amount."], ["hide", "Hide running balance", "Only the amounts; the opening and closing balance still show."]].map(([id, label, desc]) =>
        h("button", { class: d.runbal === id ? "on" : "", onclick: () => pick({ runbal: id }) }, h("b", {}, label), h("span", { class: "s", style: "display:block" }, desc)))),
      h("h3", {}, "Cash / Bank books"),
      h("div", { class: "disp-neg two" }, BOOKS.map(([id, label, desc]) => h("button", { class: d.books === id ? "on" : "", onclick: () => pick({ books: id }) },
        h("b", {}, label), h("span", { class: "s", style: "display:block" }, desc)))),
      h("h3", {}, "Cash / Bank book: words for payment and receipt"),
      h("div", { class: "disp-neg" }, WORDS.map(([id, label, desc]) => h("button", { class: d.words === id ? "on" : "", onclick: () => pick({ words: id }) },
        h("b", { lang: id === "ta" ? "ta" : null }, label), h("span", { class: "s", style: "display:block", lang: id === "ta" ? "ta" : null }, desc)))),
      h("h3", {}, "Balance Sheet and Working Capital: a balance on the other side (Dashboard and Reports)"),
      h("div", { class: "disp-neg" }, NEG.map(([id, label, desc]) => h("button", { class: d.neg === id ? "on" : "", onclick: () => pick({ neg: id }) },
        h("b", {}, label), h("span", { class: "s", style: "display:block" }, desc)))),
      canFs && [h("h3", {}, "Full screen"),
        h("button", { class: "btn sec", onclick: async () => { try { fs ? await document.exitFullscreen() : await document.documentElement.requestFullscreen(); } catch (e) {} render(); } },
          fs ? "Leave full screen" : "Use full screen"),
        h("div", { class: "s", style: "margin-top:6px" }, "Hides the browser bars so the app uses the whole screen. Press Esc (or F11) to leave.")]));
}
