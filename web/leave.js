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

// the buttons of an entry screen's footer, in this order: [the ⚠ / ✓ chip] · Close · Save & close · Save. With why (a list of
// reasons, see gate) Save stays active and explains itself; without it the old way (canSave: greyed out).
export function footButtons(h, { canSave, saving, saveText, onSave, onSaveClose, onClose, refs, why }) {
  const s = h("button", { class: "btn", disabled: why ? !!saving : !canSave || saving, onclick: onSave, title: "Save and go on working (Ctrl+S or F10)" }, saving ? "Saving..." : saveText || WORDS.save);
  const sc = h("button", { class: "btn sec leave-sc", disabled: why ? !!saving : !canSave || saving, onclick: onSaveClose, title: "Save and close this screen (Shift+F10)" }, WORDS.saveClose);
  const c = h("button", { class: "btn sec", onclick: onClose, title: "Close this screen (Esc twice = Home)" }, WORDS.close);
  const chip = why ? h("span", { class: "why-chip", role: "status" }) : null;
  if (why) { gate(s, why, { busy: saving, chip }); gate(sc, why, { busy: saving }); }
  if (refs) { refs.save = s; refs.saveClose = sc; refs.chip = chip; }
  return [chip, c, sc, s].filter(Boolean);
}

// SAVE THAT EXPLAINS ITSELF (owner: "if any mistake or mandatory fields missing, Save / Apply is not enabled; clicking it should
// show the reasons, or near Save some indicator; one client not reading the red indicators complains Save is not working;
// they all used the old DOS"; GOV.UK / NN/g: never grey out the submit button for a missing field): Save / Apply / Post stays
// ACTIVE (blocked only while it works); pressed (click, Enter on it, Ctrl+S / F10 through blocked()) with something to fix,
// it does not save: a box "Can't save yet" next to it lists every reason in words (one with a place goes there when clicked)
// and the cursor goes to the first such place. The chip before it: "⚠ N to fix" (click = the box) / "✓ Ready".
// why() -> [{ t: text, go?: () => focus the place, soft?: true = "nothing changed / nothing to save" (no ⚠, no red) }]
export function gate(btn, why, { busy = false, chip = null } = {}) {
  if (!btn) return;
  btn.disabled = !!busy; btn._why = why;
  const l = (why && why()) || [], hard = l.filter(x => !x.soft);
  btn.classList.toggle("blk", l.length > 0);
  if (chip) {
    chip.className = "why-chip" + (hard.length ? " bad" : l.length ? " none" : " ok");
    chip.textContent = hard.length ? "\u26A0 " + hard.length + " to fix" : l.length ? "" : "\u2713 Ready";
    chip.title = hard.length ? hard.map(x => x.t).join("\n") + "\n(click for the list)" : "";
    chip.onclick = hard.length ? () => showWhy(btn, why()) : null;
  }
  if (!btn._gated) { btn._gated = true;
    btn.addEventListener("click", e => { const w = (btn._why && btn._why()) || []; if (w.length) { e.preventDefault(); e.stopImmediatePropagation(); showWhy(btn, w); } }, true); }
}
// for a key that saves (Ctrl+S, F10): true = there is something to fix (the box is shown), do not save
export function blocked(btn, why) {
  const w = (why ? why() : btn && btn._why && btn._why()) || [];
  if (!w.length) return false; showWhy(btn, w); return true;
}
export function showWhy(btn, list) {
  document.querySelectorAll(".why-pop").forEach(x => x._close ? x._close() : x.remove());
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const hard = list.filter(x => !x.soft);
  const pop = el("div", "why-pop" + (hard.length ? "" : " soft")); pop.setAttribute("role", "alert");
  pop.append(el("b", "why-h", hard.length ? "Can't save yet" + (hard.length > 1 ? " · " + hard.length + " things to fix" : "") : "Nothing to save"));
  const ol = el("div", "why-l");
  for (const x of list) { const b = el(x.go ? "button" : "div", "why-i" + (x.go ? " go" : ""), (x.soft ? "" : "\u2022 ") + x.t);
    if (x.go) { b.type = "button"; b.title = "Go there"; b.onclick = () => { close(); x.go(); }; } ol.append(b); }
  pop.append(ol);
  const z = window.appZoom || 1, r = btn && btn.isConnected ? btn.getBoundingClientRect() : null;
  if (r) { pop.style.right = Math.max(8, Math.round((window.innerWidth - r.right) / z)) + "px";
    if (r.top > 160) pop.style.bottom = Math.round((window.innerHeight - r.top) / z + 8) + "px"; else pop.style.top = Math.round(r.bottom / z + 8) + "px"; }
  else { pop.style.right = "16px"; pop.style.bottom = "70px"; }
  let t = 0;
  const onKey = e => { if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); } close(); };
  const out = e => { if (!pop.contains(e.target)) close(); };
  const close = () => { clearTimeout(t); pop.remove(); document.removeEventListener("keydown", onKey, true); document.removeEventListener("mousedown", out, true); };
  pop._close = close;
  document.body.append(pop);
  setTimeout(() => { document.addEventListener("keydown", onKey, true); document.addEventListener("mousedown", out, true); }, 0);
  t = setTimeout(close, 12000);
  const first = list.find(x => x.go); if (first) setTimeout(() => first.go(), 0);
}
