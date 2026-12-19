// Leaving an entry screen (owner: "Save & Exit, Save & continue, Cancel & Close ... suggest wordings"; "a Home button: close all
// active windows, refresh, go home"). The SAME words on the Cash / Bank book, Collections and Loans:
//   Save          (Ctrl+S / F10)  saves and stays on the screen to go on working
//   Save & close  (Shift+F10)     saves and closes the screen (back to where it was opened from, else Home)
//   Close                         closes it; with unsaved changes it asks: Keep working / Close without saving / Save & close
// Home (⌂ in the top bar, Alt+H): asks the same about every screen with unsaved changes, then closes everything and opens the
// Dashboard with fresh figures. app.js sets nav.home; the screens call it to close to Home.
export const WORDS = { save: "Save", saveClose: "Save & close", close: "Close", keep: "Keep working", discard: "Close without saving" };
export const nav = { home: null };

// the question when unsaved changes would be lost: resolves "save" | "discard" | "stay". Built straight in the page (not
// through render) so it works from any screen, also from Home.
export function askLeave({ title = "Changes not saved", text, canSave = true }) {
  return new Promise(resolve => {
    const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
    const box = el("div", "modal leave-modal"), sheet = el("div", "sheet leave-sheet");
    const done = v => { document.removeEventListener("keydown", onKey, true); box.remove(); resolve(v); };
    const btn = (cls, txt, v) => { const b = el("button", cls, txt); b.onclick = () => done(v); return b; };
    const keep = btn("btn sec", WORDS.keep, "stay"), drop = btn("btn sec leave-drop", WORDS.discard, "discard");
    const save = canSave ? btn("btn", WORDS.saveClose, "save") : null;
    const row = el("div", "row leave-row"); row.append(keep, drop); if (save) row.append(save);
    sheet.append(el("h2", null, title), el("div", "leave-text", text), row);
    box.append(sheet);
    box.onclick = e => { if (e.target === box) done("stay"); };
    const onKey = e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done("stay"); } };
    document.addEventListener("keydown", onKey, true);
    document.body.append(box);
    setTimeout(() => (save || keep).focus(), 0);
  });
}

// the three buttons of an entry screen's footer, in this order: Close · Save & close · Save
export function footButtons(h, { canSave, saving, saveText, onSave, onSaveClose, onClose, refs }) {
  const s = h("button", { class: "btn", disabled: !canSave || saving, onclick: onSave, title: "Save and go on working (Ctrl+S or F10)" }, saving ? "Saving..." : saveText || WORDS.save);
  const sc = h("button", { class: "btn sec leave-sc", disabled: !canSave || saving, onclick: onSaveClose, title: "Save and close this screen (Shift+F10)" }, WORDS.saveClose);
  const c = h("button", { class: "btn sec", onclick: onClose, title: "Close this screen (asks first if something is not saved)" }, WORDS.close);
  if (refs) { refs.save = s; refs.saveClose = sc; }
  return [c, sc, s];
}
